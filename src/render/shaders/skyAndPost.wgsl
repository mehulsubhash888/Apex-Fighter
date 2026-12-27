struct SceneUniforms {
  viewProj : mat4x4<f32>,
  camWorldPos : vec4<f32>,
  sunDir : vec4<f32>,
  atmoParams : vec4<f32>,
  camQuat : vec4<f32>,
  terrainParams : vec4<f32>,
  sunScreen : vec4<f32>,
  vfxParams : vec4<f32>,
  clipParams : vec4<f32>,
};

@group(0) @binding(0) var<uniform> u : SceneUniforms;

struct VsOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) uv : vec2<f32>,
};

@vertex
fn vsFullscreen(@builtin(vertex_index) idx : u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let p = positions[idx];
  var out : VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = p * vec2<f32>(0.5, -0.5) + vec2<f32>(0.5, 0.5);
  return out;
}

fn rotateByQuat(q : vec4<f32>, v : vec3<f32>) -> vec3<f32> {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn hash21(p : vec2<f32>) -> f32 {
  let q = fract(p * vec2<f32>(127.1, 311.7));
  let d = dot(q, q + 34.23);
  return fract((q.x + q.y) * d);
}

fn cloudNoise(p : vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(hash21(i + vec2<f32>(0.0, 1.0)), hash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y,
  );
}

@fragment
fn fsSkyHdr(in : VsOut) -> @location(0) vec4<f32> {
  let ndc = vec2<f32>(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let aspect = max(u.atmoParams.z, 0.1);
  // Dynamically matches current FOV kick passed in clipParams.z? Keep fixed wide sky ray tan(fov/2).
  let localDir = normalize(vec3<f32>(ndc.x * aspect * 0.62, ndc.y * 0.62, -1.0));
  let ray = normalize(rotateByQuat(u.camQuat, localDir));
  let sunDir = normalize(u.sunDir.xyz);

  let elev = clamp(ray.y, -1.0, 1.0);
  let sunElev = clamp(sunDir.y, -1.0, 1.0);
  let cosTheta = clamp(dot(ray, sunDir), -1.0, 1.0);

  let rayleighPhase = 0.0596831 * (1.0 + cosTheta * cosTheta);
  let g = 0.78;
  let g2 = g * g;
  let mieDenom = pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  let miePhase = ((1.0 - g2) / (4.0 * 3.14159265)) / mieDenom;

  let dayFactor = smoothstep(-0.18, 0.25, sunElev);
  let twilight = smoothstep(-0.22, 0.05, sunElev) * (1.0 - smoothstep(0.05, 0.35, sunElev));
  let horizonOpt = exp(-max(elev, 0.0) * 4.8);

  let sunsetTint = mix(vec3<f32>(1.0, 0.96, 0.9), vec3<f32>(1.42, 0.50, 0.18), twilight);
  let mieStrength = clamp(0.075 * u.atmoParams.x * (0.65 + 0.35 * u.atmoParams.y), 0.02, 0.9);

  var sky = vec3<f32>(0.16, 0.42, 1.0) * (0.32 + 1.35 * horizonOpt) * (0.52 + rayleighPhase * 4.5) * dayFactor * sunsetTint;
  sky += vec3<f32>(1.0, 0.80, 0.58) * miePhase * mieStrength * (0.30 + 0.70 * horizonOpt) * dayFactor;
  let sunDisc = smoothstep(0.9991, 0.99982, cosTheta) * step(-0.02, sunElev);
  sky += vec3<f32>(22.0, 16.0, 11.0) * sunDisc;

  if (elev > 0.03) {
    let cloudUv = ray.xz / max(elev + 0.12, 0.14) * 1.45 + vec2<f32>(u.camWorldPos.w * 0.004, 0.0);
    let c1 = cloudNoise(cloudUv);
    let c2 = cloudNoise(cloudUv * 2.4 + vec2<f32>(5.2, 1.3));
    let density = smoothstep(0.45, 0.78, c1 * 0.66 + c2 * 0.34) * smoothstep(0.03, 0.22, elev) * (1.0 - smoothstep(0.62, 0.96, elev));
    let cloudCol = mix(vec3<f32>(0.55, 0.64, 0.78), vec3<f32>(1.55, 1.34, 1.08), clamp(pow(max(cosTheta, 0.0), 3.0) + 0.25, 0.0, 1.0)) * (0.14 + 0.86 * dayFactor) * sunsetTint;
    sky = mix(sky, cloudCol, density * 0.46);
  }

  // Faint night stars when sun drops below horizon.
  if (dayFactor < 0.35 && elev > 0.06) {
    let starCell = floor(ray.xz / max(elev, 0.12) * 90.0);
    let star = step(0.994, hash21(starCell)) * (1.0 - dayFactor / 0.35);
    sky += vec3<f32>(0.9, 0.95, 1.1) * star * 1.2;
  }

  let groundMask = smoothstep(0.02, -0.05, elev);
  let groundCol = mix(vec3<f32>(0.14, 0.20, 0.26), vec3<f32>(0.04, 0.06, 0.09), clamp(-elev * 2.5, 0.0, 1.0)) * (0.12 + 0.88 * dayFactor);
  let colorHdr = mix(sky, groundCol, groundMask) + vec3<f32>(0.008, 0.015, 0.035) * (1.0 - dayFactor);
  return vec4<f32>(colorHdr, 1.0);
}

// ---------- Composite: Depth-Masked Crepuscular Rays + ACES + Subtle Vignette ----------
@group(0) @binding(1) var hdrScene : texture_2d<f32>;
@group(0) @binding(2) var hdrSampler : sampler;
@group(0) @binding(3) var sceneDepth : texture_depth_2d;

fn acesFilm(x : vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fsCompositePost(in : VsOut) -> @location(0) vec4<f32> {
  var hdr = textureSampleLevel(hdrScene, hdrSampler, in.uv, 0.0).rgb;
  let texDims = vec2<f32>(textureDimensions(sceneDepth));

  let steps = i32(clamp(u.atmoParams.w, 0.0, 24.0));
  let sunVis = clamp(u.sunScreen.z, 0.0, 1.0);
  if (steps > 0 && sunVis > 0.01 && u.sunDir.y > -0.05) {
    let sunUv = vec2<f32>(u.sunScreen.x * 0.5 + 0.5, 0.5 - u.sunScreen.y * 0.5);
    let radial = (sunUv - in.uv) * (0.86 / f32(steps));
    let jitter = hash21(in.pos.xy);
    var sampleUv = in.uv + radial * jitter;
    var illumDecay = 1.0;
    var shafts = vec3<f32>(0.0);
    for (var i = 0; i < 24; i = i + 1) {
      if (i >= steps) { break; }
      sampleUv = clamp(sampleUv + radial, vec2<f32>(0.001), vec2<f32>(0.999));
      let px = vec2<i32>(clamp(sampleUv * texDims, vec2<f32>(0.0), texDims - vec2<f32>(1.0)));
      let depthVal = textureLoad(sceneDepth, px, 0);
      if (depthVal >= 0.9999) {
        let s = textureSampleLevel(hdrScene, hdrSampler, sampleUv, 0.0).rgb;
        let lum = dot(s, vec3<f32>(0.2126, 0.7152, 0.0722));
        let mask = smoothstep(1.15, 3.4, lum);
        shafts += min(s, vec3<f32>(6.0)) * mask * illumDecay;
      }
      illumDecay *= 0.93;
    }
    let offScreenFade = 1.0 - smoothstep(0.85, 1.65, length(sunUv - vec2<f32>(0.5, 0.5)));
    let sunGlowFade = smoothstep(-0.05, 0.12, u.sunDir.y);
    hdr += (shafts / f32(steps)) * 0.34 * sunVis * offScreenFade * sunGlowFade;
  }

  // Subtle high-speed / cinematic lens vignette.
  let vigDist = length(in.uv - vec2<f32>(0.5, 0.5));
  let vig = 1.0 - smoothstep(0.55, 0.98, vigDist) * 0.24;
  let exposed = max(hdr * max(u.sunScreen.w, 0.25) * vig, vec3<f32>(0.0));
  let mapped = acesFilm(exposed);
  let srgb = pow(max(mapped, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
