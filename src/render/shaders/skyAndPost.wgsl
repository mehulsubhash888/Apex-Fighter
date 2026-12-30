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
  postParams : vec4<f32>, // x = bloomEnabled, y = shaftStrength, z = isOcean, w = interiorParallax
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

fn interleavedGradientNoise(px : vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(px, vec2<f32>(0.06711056, 0.00583715))));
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
  let isOcean = u.clipParams.w > 0.0;

  // Spectral Rayleigh scattering coefficients (5.8e-6, 13.5e-6, 33.1e-6 normalized to blue = 1.0)
  // paired with optical air-mass transmittance so low sun reddens naturally & zenith glows deep cobalt!
  let betaR = vec3<f32>(0.175, 0.408, 1.0);
  let viewAirMass = 1.0 / (max(elev, 0.0) + 0.14);
  let sunAirMass = 1.0 / (max(sunElev, 0.0) + 0.12);
  let sunTrans = exp(-betaR * sunAirMass * select(0.34, 0.24, isOcean));
  let scatterDepth = 1.0 - exp(-viewAirMass * 0.26);

  let rayleighPhase = 0.0596831 * (1.0 + cosTheta * cosTheta);
  let g = select(0.80, 0.78, isOcean);
  let g2 = g * g;
  let mieDenom = pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  let miePhase = ((1.0 - g2) / (4.0 * 3.14159265)) / mieDenom;

  let dayFactor = smoothstep(-0.18, 0.22, sunElev);
  let horizonOpt = exp(-max(elev, 0.0) * select(4.2, 3.8, isOcean));
  let turb = clamp(u.atmoParams.x, 1.0, 10.0);
  let hum = clamp(u.atmoParams.y, 0.0, 1.0);
  let mieStrength = clamp(0.055 * turb * (0.55 + 0.45 * hum), 0.02, 0.65);

  let zenithColBase = select(vec3<f32>(0.18, 0.30, 0.56), vec3<f32>(0.03, 0.20, 0.78), isOcean);
  let horizonColBase = select(vec3<f32>(1.45, 0.98, 0.52), vec3<f32>(0.50, 0.76, 1.06), isOcean);
  let styleId = i32(round(u.postParams.z));
  var zenithCol = zenithColBase;
  var horizonCol = horizonColBase;
  var cloudThresh = select(0.46, 0.44, isOcean);
  var cloudOpacity = select(0.48, 0.64, isOcean);
  var cShad = select(vec3<f32>(0.36, 0.40, 0.48), vec3<f32>(0.38, 0.54, 0.76), isOcean);
  var cLit = select(vec3<f32>(1.95, 1.38, 0.78), vec3<f32>(1.45, 1.50, 1.56), isOcean);
  if (styleId == 1) {
    zenithCol = vec3<f32>(0.04, 0.26, 0.84);
    horizonCol = vec3<f32>(0.64, 0.84, 1.08);
    cloudOpacity = 0.46;
  } else if (styleId == 2) {
    zenithCol = vec3<f32>(0.02, 0.32, 0.80);
    horizonCol = vec3<f32>(0.42, 0.90, 1.02);
    cLit = vec3<f32>(1.52, 1.58, 1.60);
    cloudOpacity = 0.56;
  } else if (styleId == 3) {
    zenithCol = vec3<f32>(0.07, 0.20, 0.58);
    horizonCol = vec3<f32>(0.76, 0.86, 1.05);
    cShad = vec3<f32>(0.48, 0.56, 0.70);
    cLit = vec3<f32>(1.65, 1.72, 1.85);
  } else if (styleId == 4) {
    zenithCol = vec3<f32>(0.02, 0.11, 0.44);
    horizonCol = vec3<f32>(1.08, 0.78, 0.50);
    cShad = vec3<f32>(0.24, 0.30, 0.46);
    cLit = vec3<f32>(1.78, 1.30, 0.82);
  } else if (styleId == 5) {
    zenithCol = vec3<f32>(0.10, 0.14, 0.21);
    horizonCol = vec3<f32>(0.68, 0.52, 0.38);
    cloudThresh = 0.26;
    cloudOpacity = 0.84;
    cShad = vec3<f32>(0.14, 0.16, 0.21);
    cLit = vec3<f32>(0.92, 0.70, 0.48);
  } else if (styleId == 6) {
    zenithCol = vec3<f32>(0.11, 0.08, 0.36);
    horizonCol = vec3<f32>(1.28, 0.50, 0.72);
    cShad = vec3<f32>(0.20, 0.14, 0.36);
    cLit = vec3<f32>(1.85, 0.92, 1.18);
  }
  let rayScatter = (vec3<f32>(betaR.x * 2.1, betaR.y * 1.45, betaR.z * 0.95) * sunTrans + zenithCol) * (0.55 + rayleighPhase * 2.6);
  let hBlend = clamp(horizonOpt * 0.82 * (0.75 + 0.25 * scatterDepth), 0.0, 0.90);
  var sky = mix(rayScatter, horizonCol, hBlend) * dayFactor;
  let mieCol = select(vec3<f32>(1.65, 1.08, 0.48), vec3<f32>(1.35, 1.42, 1.54), isOcean) * sunTrans;
  sky += mieCol * miePhase * mieStrength * (0.35 + 0.65 * horizonOpt) * dayFactor;
  let sunDisc = smoothstep(0.9980, 0.9997, cosTheta) * step(-0.02, sunElev);
  let sunHalo = pow(max(cosTheta, 0.0), 18.0) * select(2.4, 1.65, isOcean) * dayFactor;
  let discCol = select(vec3<f32>(18.0, 13.0, 7.5), vec3<f32>(16.0, 15.8, 14.8), isOcean) * mix(vec3<f32>(1.0), sunTrans, 0.45);
  let haloCol = select(vec3<f32>(1.6, 1.05, 0.42), vec3<f32>(1.25, 1.36, 1.48), isOcean) * mix(vec3<f32>(1.0), sunTrans, 0.35);
  sky += discCol * sunDisc + haloCol * sunHalo;

  if (elev > 0.02) {
    let cloudUv = ray.xz / max(elev + 0.16, 0.16) * 1.15 + vec2<f32>(u.camWorldPos.w * 0.003, 0.0);
    let c = cloudNoise(cloudUv) * 0.62 + cloudNoise(cloudUv * 2.3 + vec2<f32>(4.1, 1.7)) * 0.38;
    let density = smoothstep(cloudThresh, 0.78, c) * smoothstep(0.02, 0.18, elev) * (1.0 - smoothstep(0.65, 0.98, elev));
    let cloudCol = mix(cShad, cLit, clamp(pow(max(cosTheta, 0.0), 2.2) + 0.34, 0.0, 1.0)) * dayFactor;
    sky = mix(sky, cloudCol, density * cloudOpacity);
  }

  let groundMask = smoothstep(0.02, -0.05, elev);
  let groundCol = select(vec3<f32>(0.09, 0.11, 0.14), vec3<f32>(0.08, 0.24, 0.48), isOcean) * (0.14 + 0.86 * dayFactor);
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

  // QualityTier-gated 12-tap radial HDR bloom around sun, shock diamonds, explosions & gates!
  if (u.postParams.x > 0.5) {
    let invDims = vec2<f32>(1.0) / max(texDims, vec2<f32>(1.0));
    let bThresh = select(1.15, 1.75, u.clipParams.w > 0.0);
    var bloom = vec3<f32>(0.0);
    for (var i = 0; i < 8; i = i + 1) {
      let ang = f32(i) * 0.785398;
      let dir = vec2<f32>(cos(ang), sin(ang));
      let s1 = textureSampleLevel(hdrScene, hdrSampler, clamp(in.uv + dir * invDims * 6.0, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).rgb;
      let s2 = textureSampleLevel(hdrScene, hdrSampler, clamp(in.uv + dir * invDims * 16.0, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).rgb;
      bloom += max(s1 - vec3<f32>(bThresh), vec3<f32>(0.0)) * 0.7 + max(s2 - vec3<f32>(bThresh + 0.35), vec3<f32>(0.0)) * 0.4;
    }
    hdr += (bloom / 8.0) * select(0.36, 0.26, u.clipParams.w > 0.0);
  }

  // Depth-masked Crepuscular Rays with smooth Interleaved Gradient Noise jitter!
  let steps = i32(clamp(u.atmoParams.w, 0.0, 24.0));
  let sunVis = clamp(u.sunScreen.z, 0.0, 1.0);
  if (steps > 0 && sunVis > 0.01 && u.sunDir.y > -0.05) {
    let sunUv = vec2<f32>(u.sunScreen.x * 0.5 + 0.5, 0.5 - u.sunScreen.y * 0.5);
    let radial = (sunUv - in.uv) * (0.86 / f32(steps));
    var sampleUv = in.uv + radial * interleavedGradientNoise(in.pos.xy);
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
    hdr += (shafts / f32(steps)) * max(u.postParams.y, 0.42) * sunVis * offFade * smoothstep(-0.05, 0.12, u.sunDir.y);
  }

  let vig = 1.0 - smoothstep(0.55, 0.98, length(in.uv - vec2<f32>(0.5, 0.5))) * 0.22;
  let exposed = max(hdr * max(u.sunScreen.w, 0.25) * vig, vec3<f32>(0.0));
  let mapped = acesFilm(exposed);
  let srgb = pow(max(mapped, vec3<f32>(1e-5)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(srgb, 1.0);
}
