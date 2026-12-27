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
@group(0) @binding(1) var envTex : texture_2d<f32>;
@group(0) @binding(2) var brdfLut : texture_2d<f32>;
@group(0) @binding(3) var linSampler : sampler;
@group(0) @binding(4) var surfaceTex : texture_2d<f32>;
@group(0) @binding(5) var surfaceTex2 : texture_2d<f32>;

fn rotateByQuat(q : vec4<f32>, v : vec3<f32>) -> vec3<f32> {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn sampleEnv(dir : vec3<f32>) -> vec3<f32> {
  let d = normalize(dir);
  let theta = atan2(d.z, d.x);
  let uCoord = fract(theta / (2.0 * 3.14159265) + 1.0);
  let vCoord = clamp(0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.14159265, 0.01, 0.99);
  return textureSampleLevel(envTex, linSampler, vec2<f32>(uCoord, vCoord), 0.0).rgb * 4.0;
}

// ---------- Multi-Entity Fighter Jet / Drone / Missile ----------
struct EntityUniform {
  relPos : vec4<f32>,
  quat : vec4<f32>,
  tintAndFx : vec4<f32>,
  vfxMeta : vec4<f32>,
};
@group(1) @binding(0) var<uniform> ent : EntityUniform;

struct MeshIn {
  @location(0) pos : vec3<f32>,
  @location(1) nrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) matId : f32,
};

struct JetOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) relPos : vec3<f32>,
  @location(1) worldNrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) matId : f32,
};

@vertex
fn vsJet(in : MeshIn) -> JetOut {
  let s = max(ent.relPos.w, 0.1);
  let rel = ent.relPos.xyz + rotateByQuat(ent.quat, in.pos * s);
  var out : JetOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.relPos = rel;
  out.worldNrm = normalize(rotateByQuat(ent.quat, in.nrm));
  out.uv = in.uv;
  out.matId = in.matId;
  return out;
}

@fragment
fn fsJet(in : JetOut) -> @location(0) vec4<f32> {
  // Blinking navigation strobes (3 = red port, 4 = green starboard).
  if (in.matId > 2.5) {
    let blink = 0.5 + 0.5 * step(0.15, fract(u.camWorldPos.w * 1.6));
    let navCol = select(vec3<f32>(3.8, 0.25, 0.18), vec3<f32>(0.25, 3.8, 0.48), in.matId > 3.5);
    return vec4<f32>(navCol * (0.45 + 0.9 * blink), 1.0);
  }

  let nrm = normalize(in.worldNrm);
  let viewDir = normalize(-in.relPos);
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.25, sunDir.y);

  let skinTex = textureSampleLevel(surfaceTex, linSampler, in.uv * 2.0, 0.0).rgb;
  var baseColor = ent.tintAndFx.rgb * (0.55 + 0.72 * skinTex);
  var roughness = 0.28;
  var metalness = 0.70;
  if (in.matId > 0.5 && in.matId < 1.5) {
    baseColor = vec3<f32>(0.92, 0.72, 0.28);
    roughness = 0.04;
    metalness = 0.96;
  } else if (in.matId >= 1.5) {
    baseColor = vec3<f32>(0.10, 0.10, 0.13);
    roughness = 0.42;
    metalness = 0.88;
  }

  let ndotv = clamp(dot(nrm, viewDir), 0.001, 1.0);
  let ndotl = max(dot(nrm, sunDir), 0.0);
  let envSpec = sampleEnv(reflect(-viewDir, nrm));
  let envDiff = sampleEnv(nrm) + vec3<f32>(0.12, 0.16, 0.24);
  let brdf = textureSampleLevel(brdfLut, linSampler, vec2<f32>(ndotv, roughness), 0.0).rg;
  let f0 = mix(vec3<f32>(0.04), baseColor, metalness);
  let specIbl = envSpec * (f0 * brdf.x + vec3<f32>(brdf.y));
  let diffIbl = envDiff * baseColor * (1.0 - metalness * 0.45) * 0.48;
  let h = normalize(sunDir + viewDir);
  let directSpec = pow(max(dot(nrm, h), 0.0), mix(160.0, 14.0, roughness)) * f0 * dayFactor * 2.8;
  let directDiff = baseColor * (1.0 - metalness * 0.4) * ndotl * dayFactor * 2.2;
  return vec4<f32>(diffIbl + specIbl + directDiff + directSpec, 1.0);
}

// ---------- Instanced WFC Airbase w/ Textured Surfaces & Interior Mapping ----------
struct BldgIn {
  @location(0) pos : vec3<f32>,
  @location(1) nrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) matId : f32,
  @location(4) instPosScale : vec4<f32>,
  @location(5) instSizeKind : vec4<f32>,
  @location(6) instTint : vec4<f32>,
};

struct BldgOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) worldNrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) matId : f32,
  @location(4) interiorFlag : f32,
  @location(5) tint : vec4<f32>,
};

@vertex
fn vsBuilding(in : BldgIn) -> BldgOut {
  let scaled = in.pos * in.instSizeKind.xyz;
  let c = cos(in.instPosScale.w);
  let s = sin(in.instPosScale.w);
  let rotPos = vec3<f32>(scaled.x * c + scaled.z * s, scaled.y, -scaled.x * s + scaled.z * c);
  let rotNrm = normalize(vec3<f32>(in.nrm.x * c + in.nrm.z * s, in.nrm.y, -in.nrm.x * s + in.nrm.z * c));
  let wp = in.instPosScale.xyz + rotPos;
  let rel = wp - u.camWorldPos.xyz;

  var out : BldgOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.worldPos = wp;
  out.worldNrm = rotNrm;
  out.uv = in.uv;
  out.matId = in.matId;
  out.interiorFlag = in.instSizeKind.w;
  out.tint = in.instTint;
  return out;
}

@fragment
fn fsBuilding(in : BldgOut) -> @location(0) vec4<f32> {
  let nrm = normalize(in.worldNrm);
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.25, sunDir.y);
  let nightFactor = 1.0 - dayFactor;
  let viewDir = normalize(u.camWorldPos.xyz - in.worldPos);
  let ndotl = max(dot(nrm, sunDir), 0.0);

  // Runway / road slab uses crisp procedural weathered asphalt + piano keys + tire skids.
  var albedo = in.tint.rgb * textureSampleLevel(surfaceTex, linSampler, in.uv, 0.0).rgb * 1.3;
  if (in.tint.r < 0.26 && in.interiorFlag < 0.5) {
    albedo = textureSampleLevel(surfaceTex2, linSampler, in.uv, 0.0).rgb;
  }
  var color = albedo * (sampleEnv(nrm) * 0.45 + vec3<f32>(0.16, 0.20, 0.28) + vec3<f32>(2.1, 1.98, 1.78) * ndotl * dayFactor);

  // Single-pass tangent-space ray-box Interior Mapping on hangars/towers.
  if (in.interiorFlag > 0.5 && in.matId < 0.5) {
    let roomTiling = vec2<f32>(3.0, 2.0);
    let cellUv = fract(in.uv * roomTiling);
    let frameMask = step(0.08, cellUv.x) * step(cellUv.x, 0.92) * step(0.12, cellUv.y) * step(cellUv.y, 0.88);
    if (frameMask > 0.5) {
      let roomUv = (cellUv - vec2<f32>(0.08, 0.12)) / vec2<f32>(0.84, 0.76);
      let tangent = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), nrm));
      let bitangent = normalize(cross(nrm, tangent));
      let rayIn = vec3<f32>(dot(-viewDir, tangent), dot(-viewDir, bitangent), dot(-viewDir, -nrm));
      let safeRay = vec3<f32>(
        select(1.0, -1.0, rayIn.x < 0.0) * max(abs(rayIn.x), 1e-4),
        select(1.0, -1.0, rayIn.y < 0.0) * max(abs(rayIn.y), 1e-4),
        max(abs(rayIn.z), 1e-4),
      );
      let roomPos = vec3<f32>(roomUv.x * 2.0 - 1.0, roomUv.y * 2.0 - 1.0, 0.0);
      let targetPlanes = vec3<f32>(select(-1.0, 1.0, safeRay.x > 0.0), select(-1.0, 1.0, safeRay.y > 0.0), 1.0);
      let tWall = (targetPlanes - roomPos) / safeRay;
      let tMin = min(min(tWall.x, tWall.y), tWall.z);
      let hit = roomPos + safeRay * tMin;

      let roomLit = 0.30 + 0.70 * smoothstep(0.0, 1.0, hit.y * 0.5 + 0.5);
      let backCol = vec3<f32>(0.24, 0.30, 0.38) * roomLit;
      let warmLamp = vec3<f32>(2.1, 1.48, 0.68) * (0.4 + 1.8 * nightFactor) * max(in.tint.w, 0.3);
      let glassRefl = sampleEnv(reflect(-viewDir, nrm)) * 0.38;
      color = mix(color, backCol * (0.3 + 0.7 * dayFactor) + warmLamp + glassRefl, 0.94);
    }
  }

  let dist = length(u.camWorldPos.xyz - in.worldPos);
  let fog = 1.0 - exp(-dist * 0.00013);
  color = mix(color, sampleEnv(normalize(in.worldPos - u.camWorldPos.xyz)), clamp(fog, 0.0, 0.85));
  return vec4<f32>(color, 1.0);
}

// ---------- Instanced Alpine Conifer Forest ----------
struct InstSimpleIn {
  @location(0) pos : vec3<f32>,
  @location(1) nrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) matId : f32,
  @location(4) instPosScale : vec4<f32>, // xyz = worldPos, w = uniformScale
  @location(5) instTint : vec4<f32>,     // rgb = color tint, w = phase/rot
};

struct SimpleOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) worldNrm : vec3<f32>,
  @location(2) tint : vec3<f32>,
  @location(3) matId : f32,
};

@vertex
fn vsTree(in : InstSimpleIn) -> SimpleOut {
  let c = cos(in.instTint.w);
  let s = sin(in.instTint.w);
  let sp = in.pos * in.instPosScale.w;
  let wp = in.instPosScale.xyz + vec3<f32>(sp.x * c + sp.z * s, sp.y, -sp.x * s + sp.z * c);
  var out : SimpleOut;
  out.clipPos = u.viewProj * vec4<f32>(wp - u.camWorldPos.xyz, 1.0);
  out.worldPos = wp;
  out.worldNrm = normalize(vec3<f32>(in.nrm.x * c + in.nrm.z * s, in.nrm.y, -in.nrm.x * s + in.nrm.z * c));
  out.tint = in.instTint.rgb;
  out.matId = in.matId;
  return out;
}

@fragment
fn fsTree(in : SimpleOut) -> @location(0) vec4<f32> {
  let nrm = normalize(in.worldNrm);
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.25, sunDir.y);
  var col = vec3<f32>(0.22, 0.14, 0.08); // trunk
  if (in.matId > 0.5) {
    col = mix(vec3<f32>(0.05, 0.14, 0.05), vec3<f32>(0.11, 0.25, 0.09), clamp(in.matId - 1.0, 0.0, 1.0)) * in.tint;
  }
  let ndotl = max(dot(nrm, sunDir), 0.15);
  var lit = col * (vec3<f32>(0.16, 0.22, 0.30) + vec3<f32>(1.9, 1.8, 1.55) * ndotl * dayFactor);
  let dist = length(u.camWorldPos.xyz - in.worldPos);
  let fog = 1.0 - exp(-dist * 0.00013);
  lit = mix(lit, sampleEnv(normalize(in.worldPos - u.camWorldPos.xyz)), clamp(fog, 0.0, 0.88));
  return vec4<f32>(lit, 1.0);
}

// ---------- Soft Volumetric-Feel Cumulus Cloud Billboards (no polygon UFO edges!) ----------
fn hash21c(p : vec2<f32>) -> f32 {
  let q = fract(p * vec2<f32>(127.1, 311.7));
  let d = dot(q, q + 34.23);
  return fract((q.x + q.y) * d);
}
fn noise2c(p : vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21c(i), hash21c(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(hash21c(i + vec2<f32>(0.0, 1.0)), hash21c(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y,
  );
}

struct CloudOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) uv : vec2<f32>,
  @location(2) seed : f32,
};

@vertex
fn vsCloud(in : InstSimpleIn) -> CloudOut {
  let drift = u.camWorldPos.w * 7.5;
  let wrappedX = ((in.instPosScale.x + drift + 36000.0) % 7200.0) - 3600.0;
  let right = rotateByQuat(u.camQuat, vec3<f32>(1.0, 0.0, 0.0));
  let up = rotateByQuat(u.camQuat, vec3<f32>(0.0, 1.0, 0.0));
  let centerRel = vec3<f32>(wrappedX, in.instPosScale.y, in.instPosScale.z) - u.camWorldPos.xyz;
  let rel = centerRel + (right * in.pos.x * 2.2 + up * in.pos.y * 0.95) * in.instPosScale.w;
  var out : CloudOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.worldPos = u.camWorldPos.xyz + rel;
  out.uv = in.uv;
  out.seed = in.instTint.w * 17.3;
  return out;
}

@fragment
fn fsCloud(in : CloudOut) -> @location(0) vec4<f32> {
  let p = (in.uv - vec2<f32>(0.5, 0.5)) * vec2<f32>(2.0, 2.0);
  let r = length(p);
  if (r >= 1.0) { discard; }
  let n1 = noise2c(in.uv * 4.2 + vec2<f32>(in.seed, in.seed * 0.7));
  let n2 = noise2c(in.uv * 8.5 + vec2<f32>(3.1, in.seed * 1.4));
  let wisp = n1 * 0.65 + n2 * 0.35;
  let radialFade = pow(max(1.0 - r, 0.0), 1.65);
  let density = smoothstep(0.18, 0.72, radialFade * (0.65 + 0.75 * wisp));
  if (density < 0.02) { discard; }

  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.18, 0.25, sunDir.y);
  let twilight = smoothstep(-0.22, 0.05, sunDir.y) * (1.0 - smoothstep(0.05, 0.35, sunDir.y));
  let topLight = clamp(in.uv.y * 0.6 + wisp * 0.5, 0.25, 1.0);
  let warm = mix(vec3<f32>(1.04, 1.02, 0.99), vec3<f32>(1.65, 0.78, 0.42), twilight);
  let coolUnder = vec3<f32>(0.42, 0.50, 0.64);
  let col = mix(coolUnder, warm * 1.28, topLight) * (0.14 + 0.86 * dayFactor);
  let distFade = 1.0 - smoothstep(2600.0, 5600.0, length(u.camWorldPos.xyz - in.worldPos));
  let alpha = clamp(density * distFade * 0.62, 0.0, 0.68);
  return vec4<f32>(col * alpha, alpha);
}

// ---------- Glowing Checkpoint Sky Gates ----------
@vertex
fn vsGate(in : InstSimpleIn) -> SimpleOut {
  let c = cos(in.instTint.w);
  let s = sin(in.instTint.w);
  let sp = in.pos * in.instPosScale.w;
  let wp = in.instPosScale.xyz + vec3<f32>(sp.x * c + sp.z * s, sp.y, -sp.x * s + sp.z * c);
  var out : SimpleOut;
  out.clipPos = u.viewProj * vec4<f32>(wp - u.camWorldPos.xyz, 1.0);
  out.worldPos = wp;
  out.worldNrm = normalize(in.nrm);
  out.tint = in.instTint.rgb;
  out.matId = 1.0;
  return out;
}

@fragment
fn fsGate(in : SimpleOut) -> @location(0) vec4<f32> {
  let pulse = 0.72 + 0.28 * sin(u.camWorldPos.w * 5.0);
  return vec4<f32>(in.tint * 2.8 * pulse, 0.92);
}

// ---------- Camera-Facing Billboard Particles (Explosions, Smoke, Tracers, Flares, Beacons) ----------
struct PartIn {
  @location(0) pos : vec3<f32>,
  @location(1) nrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) matId : f32,
  @location(4) instPosSize : vec4<f32>, // xyz = cam-relative pos, w = size
  @location(5) instColor : vec4<f32>,   // rgb = HDR color, a = alpha
};

struct PartOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) uv : vec2<f32>,
  @location(1) col : vec4<f32>,
};

@vertex
fn vsParticle(in : PartIn) -> PartOut {
  let right = rotateByQuat(u.camQuat, vec3<f32>(1.0, 0.0, 0.0));
  let up = rotateByQuat(u.camQuat, vec3<f32>(0.0, 1.0, 0.0));
  let rel = in.instPosSize.xyz + (right * in.pos.x + up * in.pos.y) * in.instPosSize.w;
  var out : PartOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.uv = in.uv;
  out.col = in.instColor;
  return out;
}

@fragment
fn fsParticle(in : PartOut) -> @location(0) vec4<f32> {
  let d = length(in.uv - vec2<f32>(0.5, 0.5)) * 2.0;
  let soft = pow(max(1.0 - d, 0.0), 1.8);
  let alpha = soft * in.col.a;
  if (alpha < 0.01) { discard; }
  return vec4<f32>(in.col.rgb * alpha, alpha);
}

// ---------- Twin Shock Diamonds Exhaust Plume ----------
struct ConeOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) uv : vec2<f32>,
  @location(1) viewNrm : vec3<f32>,
  @location(2) relPos : vec3<f32>,
};

@vertex
fn vsShockDiamonds(in : MeshIn) -> ConeOut {
  let intensity = ent.tintAndFx.w;
  let plumeLen = mix(0.2, 18.0, intensity);
  let offsetX = select(0.0, select(-0.84, 0.84, ent.vfxMeta.w > 0.5), ent.vfxMeta.z < 0.5);
  let local = vec3<f32>(offsetX + in.pos.x * 0.50, in.pos.y * 0.50, 6.3 + in.pos.z * plumeLen) * max(ent.relPos.w, 0.1);
  let rel = ent.relPos.xyz + rotateByQuat(ent.quat, local);
  var out : ConeOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.uv = in.uv;
  out.viewNrm = normalize(rotateByQuat(ent.quat, in.nrm));
  out.relPos = rel;
  return out;
}

@fragment
fn fsShockDiamonds(in : ConeOut) -> @location(0) vec4<f32> {
  let intensity = ent.tintAndFx.w;
  if (intensity < 0.02) { discard; }
  let freq = max(ent.vfxMeta.x, 1.5);
  let pulse = 0.86 + 0.14 * sin(u.camWorldPos.w * 48.0);
  let wave = pow(max(0.5 + 0.5 * cos(in.uv.y * freq * 6.2831853), 0.0), 3.0);
  let tailFade = (1.0 - smoothstep(0.12, 1.0, in.uv.y)) * smoothstep(0.0, 0.05, in.uv.y);
  let col = mix(vec3<f32>(1.5, 0.48, 0.10), vec3<f32>(2.0, 2.6, 5.0), wave);
  let alpha = clamp((0.36 + 0.64 * wave) * tailFade * intensity * pulse, 0.0, 1.0);
  return vec4<f32>(col * alpha * 3.4, alpha);
}

// ---------- Transonic Prandtl-Glauert Vapor Cone ----------
@vertex
fn vsVaporCone(in : MeshIn) -> ConeOut {
  let local = vec3<f32>(in.pos.x * 5.8, in.pos.y * 5.8, -0.8 + in.pos.z * 6.0) * max(ent.relPos.w, 0.1);
  let rel = ent.relPos.xyz + rotateByQuat(ent.quat, local);
  var out : ConeOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.uv = in.uv;
  out.viewNrm = normalize(rotateByQuat(ent.quat, in.nrm));
  out.relPos = rel;
  return out;
}

@fragment
fn fsVaporCone(in : ConeOut) -> @location(0) vec4<f32> {
  let intensity = ent.vfxMeta.y;
  if (intensity < 0.02) { discard; }
  let viewDir = normalize(-in.relPos);
  let fresnel = pow(max(1.0 - abs(dot(normalize(in.viewNrm), viewDir)), 0.0), 1.5);
  let axial = smoothstep(0.0, 0.18, in.uv.y) * (1.0 - smoothstep(0.55, 1.0, in.uv.y));
  let alpha = clamp(axial * (0.30 + 0.70 * fresnel) * intensity * 0.68, 0.0, 0.85);
  return vec4<f32>(vec3<f32>(0.94, 0.97, 1.0) * alpha * 1.45, alpha);
}

// ---------- Wingtip Vortices Ribbon ----------
struct VortexIn {
  @location(0) relPos : vec3<f32>,
  @location(1) alpha : f32,
  @location(2) uv : vec2<f32>,
};

struct VortexOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) alpha : f32,
  @location(1) uv : vec2<f32>,
};

@vertex
fn vsVortex(in : VortexIn) -> VortexOut {
  var out : VortexOut;
  out.clipPos = u.viewProj * vec4<f32>(in.relPos, 1.0);
  out.alpha = in.alpha;
  out.uv = in.uv;
  return out;
}

@fragment
fn fsVortex(in : VortexOut) -> @location(0) vec4<f32> {
  let edge = sin(clamp(in.uv.x, 0.0, 1.0) * 3.14159265);
  let alpha = clamp(in.alpha * edge * 0.62, 0.0, 0.75);
  return vec4<f32>(vec3<f32>(0.92, 0.96, 1.0) * alpha * 1.3, alpha);
}
