struct SceneUniforms {
  viewProj : mat4x4<f32>,
  shadowViewProj : mat4x4<f32>,
  camWorldPos : vec4<f32>,
  sunDir : vec4<f32>,
  atmoParams : vec4<f32>,
  camQuat : vec4<f32>,
  terrainParams : vec4<f32>,
  sunScreen : vec4<f32>,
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
  return fract((q.x + q.y) * dot(q, q + 34.23));
}

fn cloudNoise(p : vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p); let u2 = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2<f32>(1.0, 0.0)), u2.x), mix(hash21(i + vec2<f32>(0.0, 1.0)), hash21(i + vec2<f32>(1.0, 1.0)), u2.x), u2.y);
}

@fragment
fn fsSkyHdr(in : VsOut) -> @location(0) vec4<f32> {
  let ndc = vec2<f32>(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let aspect = max(u.atmoParams.z, 0.1);
  let localDir = normalize(vec3<f32>(ndc.x * aspect * 0.62, ndc.y * 0.62, -1.0));
  let ray = normalize(rotateByQuat(u.camQuat, localDir));
  let sunDir = normalize(u.sunDir.xyz);

  let elev = clamp(ray.y, -1.0, 1.0);
  let sunElev = clamp(sunDir.y, -1.0, 1.0);
  let cosTheta = clamp(dot(ray, sunDir), -1.0, 1.0);

  let rayleighPhase = 0.0596831 * (1.0 + cosTheta * cosTheta);
  let g = 0.80;
  let g2 = g * g;
  let mieDenom = pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  let miePhase = ((1.0 - g2) / (4.0 * 3.14159265)) / mieDenom;

  let dayFactor = smoothstep(-0.18, 0.22, sunElev);
  let horizonOpt = exp(-max(elev, 0.0) * 4.2);

  // Rich golden-hour alpine sky gradient: slate-blue zenith -> apricot/gold horizon -> blazing sun aureole!
  let zenithCol = vec3<f32>(0.18, 0.30, 0.56);
  let horizonCol = vec3<f32>(1.45, 0.98, 0.52);
  var sky = mix(zenithCol * (0.65 + rayleighPhase * 2.6), horizonCol, horizonOpt * 0.88) * dayFactor;
  sky += vec3<f32>(1.65, 1.08, 0.48) * miePhase * 0.16 * (0.4 + 0.6 * horizonOpt) * dayFactor;
  let sunDisc = smoothstep(0.9980, 0.9997, cosTheta) * step(-0.02, sunElev);
  let sunHalo = pow(max(cosTheta, 0.0), 14.0) * 2.4 * dayFactor;
  sky += vec3<f32>(18.0, 13.0, 7.5) * sunDisc + vec3<f32>(1.6, 1.05, 0.42) * sunHalo;

  if (elev > 0.04) {
    let cloudUv = ray.xz / max(elev + 0.15, 0.16) * 1.15 + vec2<f32>(u.camWorldPos.w * 0.003, 0.0);
    let c = cloudNoise(cloudUv) * 0.62 + cloudNoise(cloudUv * 2.3 + vec2<f32>(4.1, 1.7)) * 0.38;
    let density = smoothstep(0.46, 0.82, c) * smoothstep(0.04, 0.22, elev) * (1.0 - smoothstep(0.60, 0.96, elev));
    let cloudCol = mix(vec3<f32>(0.36, 0.40, 0.48), vec3<f32>(1.95, 1.38, 0.78), clamp(pow(max(cosTheta, 0.0), 2.5) + 0.2, 0.0, 1.0)) * dayFactor;
    sky = mix(sky, cloudCol, density * 0.48);
  }

  let groundMask = smoothstep(0.02, -0.05, elev);
  let groundCol = vec3<f32>(0.09, 0.11, 0.14) * (0.14 + 0.86 * dayFactor);
  let colorHdr = mix(sky, groundCol, groundMask) + vec3<f32>(0.008, 0.015, 0.032) * (1.0 - dayFactor);
  return vec4<f32>(colorHdr, 1.0);
}

// ---------- Composite: Depth-Masked Crepuscular Rays + Fast HDR Bloom + Filmic ACES ----------
@group(0) @binding(1) var hdrScene : texture_2d<f32>;
@group(0) @binding(2) var hdrSampler : sampler;
@group(0) @binding(3) var sceneDepth : texture_depth_2d;

fn acesFilm(x : vec3<f32>) -> vec3<f32> {
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fsCompositePost(in : VsOut) -> @location(0) vec4<f32> {
  var hdr = textureSampleLevel(hdrScene, hdrSampler, in.uv, 0.0).rgb;
  let texDims = vec2<f32>(textureDimensions(sceneDepth));

  // Fast 12-tap radial HDR bloom around blazing sun, violet shock diamonds, explosions & gates!
  let invDims = vec2<f32>(1.0) / max(texDims, vec2<f32>(1.0));
  var bloom = vec3<f32>(0.0);
  for (var i = 0; i < 8; i = i + 1) {
    let ang = f32(i) * 0.785398;
    let dir = vec2<f32>(cos(ang), sin(ang));
    let s1 = textureSampleLevel(hdrScene, hdrSampler, clamp(in.uv + dir * invDims * 6.0, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).rgb;
    let s2 = textureSampleLevel(hdrScene, hdrSampler, clamp(in.uv + dir * invDims * 16.0, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).rgb;
    bloom += max(s1 - vec3<f32>(1.15), vec3<f32>(0.0)) * 0.7 + max(s2 - vec3<f32>(1.45), vec3<f32>(0.0)) * 0.4;
  }
  hdr += (bloom / 8.0) * 0.36;

  // Depth-masked Crepuscular Rays glowing from behind jagged mountain peaks!
  let steps = i32(clamp(u.atmoParams.w, 0.0, 24.0));
  let sunVis = clamp(u.sunScreen.z, 0.0, 1.0);
  if (steps > 0 && sunVis > 0.01 && u.sunDir.y > -0.05) {
    let sunUv = vec2<f32>(u.sunScreen.x * 0.5 + 0.5, 0.5 - u.sunScreen.y * 0.5);
    let radial = (sunUv - in.uv) * (0.86 / f32(steps));
    var sampleUv = in.uv + radial * hash21(in.pos.xy);
    var illumDecay = 1.0;
    var shafts = vec3<f32>(0.0);
    for (var i = 0; i < 24; i = i + 1) {
      if (i >= steps) { break; }
      sampleUv = clamp(sampleUv + radial, vec2<f32>(0.001), vec2<f32>(0.999));
      let px = vec2<i32>(clamp(sampleUv * texDims, vec2<f32>(0.0), texDims - vec2<f32>(1.0)));
      if (textureLoad(sceneDepth, px, 0) >= 0.9999) {
        let s = textureSampleLevel(hdrScene, hdrSampler, sampleUv, 0.0).rgb;
        let lum = dot(s, vec3<f32>(0.2126, 0.7152, 0.0722));
        shafts += min(s, vec3<f32>(6.5)) * smoothstep(1.1, 3.2, lum) * illumDecay;
      }
      illumDecay *= 0.93;
    }
    let offFade = 1.0 - smoothstep(0.95, 1.85, length(sunUv - vec2<f32>(0.5, 0.5)));
    hdr += (shafts / f32(steps)) * 0.42 * sunVis * offFade * smoothstep(-0.05, 0.12, u.sunDir.y);
  }

  let vig = 1.0 - smoothstep(0.55, 0.98, length(in.uv - vec2<f32>(0.5, 0.5))) * 0.22;
  let exposed = max(hdr * max(u.sunScreen.w, 0.25) * vig, vec3<f32>(0.0));
  let mapped = acesFilm(exposed);
  let srgb = pow(max(mapped, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
