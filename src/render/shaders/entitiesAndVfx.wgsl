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

// ---------- Multi-Entity Fighter Jet / Drone / Missile (PBR + IBL) ----------
struct EntityUniform {
  relPos : vec4<f32>,     // xyz = camera-relative position, w = scale
  quat : vec4<f32>,       // scalar-last unit quaternion
  tintAndFx : vec4<f32>,  // rgb = airframe tint, w = shockDiamondIntensity
  vfxMeta : vec4<f32>,    // x = shockFreq, y = vaporIntensity, z = isMissile, w = unused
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
  @location(2) matId : f32,
};

@vertex
fn vsJet(in : MeshIn) -> JetOut {
  let s = max(ent.relPos.w, 0.1);
  let rel = ent.relPos.xyz + rotateByQuat(ent.quat, in.pos * s);
  var out : JetOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.relPos = rel;
  out.worldNrm = normalize(rotateByQuat(ent.quat, in.nrm));
  out.matId = in.matId;
  return out;
}

@fragment
fn fsJet(in : JetOut) -> @location(0) vec4<f32> {
  let nrm = normalize(in.worldNrm);
  let viewDir = normalize(-in.relPos);
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.25, sunDir.y);

  var baseColor = ent.tintAndFx.rgb;
  var roughness = 0.30;
  var metalness = 0.68;
  if (in.matId > 0.5 && in.matId < 1.5) {
    baseColor = vec3<f32>(0.90, 0.72, 0.30);
    roughness = 0.05;
    metalness = 0.94;
  } else if (in.matId >= 1.5) {
    baseColor = vec3<f32>(0.10, 0.10, 0.13);
    roughness = 0.44;
    metalness = 0.88;
  }

  let ndotv = clamp(dot(nrm, viewDir), 0.001, 1.0);
  let ndotl = max(dot(nrm, sunDir), 0.0);
  let refl = reflect(-viewDir, nrm);
  let envSpec = sampleEnv(refl);
  let envDiff = sampleEnv(nrm);
  let brdf = textureSampleLevel(brdfLut, linSampler, vec2<f32>(ndotv, roughness), 0.0).rg;
  let f0 = mix(vec3<f32>(0.04), baseColor, metalness);
  let specIbl = envSpec * (f0 * brdf.x + vec3<f32>(brdf.y));
  let diffIbl = envDiff * baseColor * (1.0 - metalness * 0.5) * 0.45;

  let h = normalize(sunDir + viewDir);
  let specPow = mix(140.0, 14.0, roughness);
  let directSpec = pow(max(dot(nrm, h), 0.0), specPow) * f0 * dayFactor * 2.4;
  let directDiff = baseColor * (1.0 - metalness * 0.45) * ndotl * dayFactor * 2.0;

  return vec4<f32>(diffIbl + specIbl + directDiff + directSpec, 1.0);
}

// ---------- Instanced WFC Airbase w/ Single-Pass Ray-Box Interior Mapping ----------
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
  var color = in.tint.rgb * (sampleEnv(nrm) * 0.45 + vec3<f32>(2.0, 1.9, 1.72) * ndotl * dayFactor);

  // Subtle runway/road centerline markings on flat dark slabs.
  if (in.matId > 0.5 && in.tint.r < 0.25 && in.interiorFlag < 0.5) {
    let centerStripe = step(abs(in.uv.x - 0.5), 0.035) * step(0.18, fract(in.uv.y * 4.0));
    color = mix(color, vec3<f32>(0.92, 0.90, 0.80), centerStripe * 0.85);
  }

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

      let roomLit = 0.28 + 0.72 * smoothstep(0.0, 1.0, hit.y * 0.5 + 0.5);
      let backCol = vec3<f32>(0.24, 0.29, 0.36) * roomLit;
      let warmLamp = vec3<f32>(1.9, 1.38, 0.68) * (0.35 + 1.65 * nightFactor) * max(in.tint.w, 0.25);
      let glassRefl = sampleEnv(reflect(-viewDir, nrm)) * 0.35;
      color = mix(color, backCol * (0.3 + 0.7 * dayFactor) + warmLamp + glassRefl, 0.94);
    }
  }

  let dist = length(u.camWorldPos.xyz - in.worldPos);
  let fog = 1.0 - exp(-dist * 0.00014);
  color = mix(color, sampleEnv(normalize(in.worldPos - u.camWorldPos.xyz)), clamp(fog, 0.0, 0.85));
  return vec4<f32>(color, 1.0);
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
  let plumeLen = mix(0.2, 16.5, intensity);
  let offsetX = select(0.0, select(-0.82, 0.82, ent.vfxMeta.w > 0.5), ent.vfxMeta.z < 0.5);
  let local = vec3<f32>(offsetX + in.pos.x * 0.48, in.pos.y * 0.48, 6.2 + in.pos.z * plumeLen) * max(ent.relPos.w, 0.1);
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
  let wave = pow(max(0.5 + 0.5 * cos(in.uv.y * freq * 6.2831853), 0.0), 3.2);
  let tailFade = (1.0 - smoothstep(0.12, 1.0, in.uv.y)) * smoothstep(0.0, 0.05, in.uv.y);
  let col = mix(vec3<f32>(1.45, 0.48, 0.10), vec3<f32>(1.9, 2.5, 4.8), wave);
  let alpha = clamp((0.36 + 0.64 * wave) * tailFade * intensity * pulse, 0.0, 1.0);
  return vec4<f32>(col * alpha * 3.4, alpha);
}

// ---------- Transonic Prandtl-Glauert Vapor Cone ----------
@vertex
fn vsVaporCone(in : MeshIn) -> ConeOut {
  let local = vec3<f32>(in.pos.x * 5.6, in.pos.y * 5.6, -0.8 + in.pos.z * 5.8) * max(ent.relPos.w, 0.1);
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
  let alpha = clamp(axial * (0.30 + 0.70 * fresnel) * intensity * 0.66, 0.0, 0.85);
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
  let alpha = clamp(in.alpha * edge * 0.58, 0.0, 0.72);
  return vec4<f32>(vec3<f32>(0.92, 0.96, 1.0) * alpha * 1.25, alpha);
}
