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
  let localDir = normalize(vec3<f32>(ndc.x * aspect * 0.72, ndc.y * 0.72, -1.0));
  let ray = normalize(rotateByQuat(u.camQuat, localDir));
  let sunDir = normalize(u.sunDir.xyz);

  let elev = clamp(ray.y, -1.0, 1.0);
  let sunElev = clamp(sunDir.y, -1.0, 1.0);
  let cosTheta = clamp(dot(ray, sunDir), -1.0, 1.0);

  // Rayleigh phase 3/(16*pi)*(1+cos^2) + anisotropic Mie forward scattering.
  let rayleighPhase = 0.0596831 * (1.0 + cosTheta * cosTheta);
  let g = 0.76;
  let g2 = g * g;
  let mieDenom = pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  let miePhase = ((1.0 - g2) / (4.0 * 3.14159265)) / mieDenom;

  let dayFactor = smoothstep(-0.18, 0.25, sunElev);
  let twilight = smoothstep(-0.22, 0.05, sunElev) * (1.0 - smoothstep(0.05, 0.35, sunElev));
  let horizonOpt = exp(-max(elev, 0.0) * 5.2);

  let sunsetTint = mix(vec3<f32>(1.0, 0.96, 0.9), vec3<f32>(1.32, 0.48, 0.16), twilight);
  let mieStrength = clamp(0.065 * u.atmoParams.x * (0.65 + 0.35 * u.atmoParams.y), 0.02, 0.85);

  var sky = vec3<f32>(0.18, 0.43, 0.98) * (0.30 + 1.25 * horizonOpt) * (0.55 + rayleighPhase * 4.4) * dayFactor * sunsetTint;
  sky += vec3<f32>(1.0, 0.82, 0.62) * miePhase * mieStrength * (0.28 + 0.72 * horizonOpt) * dayFactor;
  let sunDisc = smoothstep(0.9992, 0.99982, cosTheta) * step(-0.02, sunElev);
  sky += vec3<f32>(20.0, 15.0, 10.5) * sunDisc;

  // High-altitude sunlit cloud deck drifting slowly with simulation time.
  if (elev > 0.03) {
    let cloudUv = ray.xz / max(elev + 0.12, 0.14) * 1.45 + vec2<f32>(u.camWorldPos.w * 0.004, 0.0);
    let c1 = cloudNoise(cloudUv);
    let c2 = cloudNoise(cloudUv * 2.3 + vec2<f32>(5.2, 1.3));
    let density = smoothstep(0.46, 0.78, c1 * 0.68 + c2 * 0.32) * smoothstep(0.03, 0.22, elev) * (1.0 - smoothstep(0.62, 0.96, elev));
    let cloudCol = mix(vec3<f32>(0.55, 0.62, 0.74), vec3<f32>(1.45, 1.28, 1.05), clamp(pow(max(cosTheta, 0.0), 3.0) + 0.25, 0.0, 1.0)) * (0.14 + 0.86 * dayFactor) * sunsetTint;
    sky = mix(sky, cloudCol, density * 0.42);
  }

  let groundMask = smoothstep(0.02, -0.05, elev);
  let groundCol = mix(vec3<f32>(0.14, 0.20, 0.26), vec3<f32>(0.04, 0.06, 0.09), clamp(-elev * 2.5, 0.0, 1.0)) * (0.12 + 0.88 * dayFactor);
  let colorHdr = mix(sky, groundCol, groundMask) + vec3<f32>(0.008, 0.015, 0.032) * (1.0 - dayFactor);
  return vec4<f32>(colorHdr, 1.0);
}

// ---------- Composite: Depth-Masked Crepuscular Rays + ACES Filmic Tone Mapping ----------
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

  // Depth-masked radial Crepuscular Rays: sample ONLY unoccluded sky pixels (depth >= 0.9999)
  // so foreground aircraft plumes and bright interior windows never create ghost echo rings.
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
        let mask = smoothstep(1.2, 3.6, lum);
        shafts += min(s, vec3<f32>(6.0)) * mask * illumDecay;
      }
      illumDecay *= 0.93;
    }
    let offScreenFade = 1.0 - smoothstep(0.85, 1.65, length(sunUv - vec2<f32>(0.5, 0.5)));
    let sunGlowFade = smoothstep(-0.05, 0.12, u.sunDir.y);
    hdr += (shafts / f32(steps)) * 0.28 * sunVis * offScreenFade * sunGlowFade;
  }

  let exposed = max(hdr * max(u.sunScreen.w, 0.25), vec3<f32>(0.0));
  let mapped = acesFilm(exposed);
  let srgb = pow(max(mapped, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
