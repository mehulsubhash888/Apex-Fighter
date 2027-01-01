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
  postParams : vec4<f32>,
};

@group(0) @binding(0) var<uniform> u : SceneUniforms;
@group(0) @binding(1) var envTex : texture_2d<f32>;
@group(0) @binding(2) var brdfLut : texture_2d<f32>;
@group(0) @binding(3) var linSampler : sampler;
@group(0) @binding(4) var surfaceTex : texture_2d<f32>;
@group(0) @binding(5) var surfaceTex2 : texture_2d<f32>;
@group(0) @binding(6) var shadowMap : texture_depth_2d;

fn rotateByQuat(q : vec4<f32>, v : vec3<f32>) -> vec3<f32> {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn sampleEnvMip(dir : vec3<f32>, roughness : f32) -> vec3<f32> {
  let d = normalize(dir);
  let theta = atan2(d.z, d.x);
  let uCoord = fract(theta / (2.0 * 3.14159265) + 1.0);
  let vCoord = clamp(0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.14159265, 0.01, 0.99);
  let mip = clamp(roughness * 4.0, 0.0, 4.0);
  return textureSampleLevel(envTex, linSampler, vec2<f32>(uCoord, vCoord), mip).rgb * 4.0;
}

fn sampleEnv(dir : vec3<f32>) -> vec3<f32> {
  return sampleEnvMip(dir, 0.12);
}

fn sampleShadowSimple(relPos : vec3<f32>) -> f32 {
  let lc = u.shadowViewProj * vec4<f32>(relPos, 1.0);
  if (lc.w <= 0.001) { return 1.0; }
  let ndc = lc.xyz / lc.w;
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99 || ndc.z < 0.0 || ndc.z > 1.0) { return 1.0; }
  let dims = vec2<f32>(textureDimensions(shadowMap));
  let px = vec2<i32>(clamp(uv * dims, vec2<f32>(0.0), dims - vec2<f32>(1.0)));
  let depth = textureLoad(shadowMap, px, 0);
  return select(0.22, 1.0, ndc.z - 0.0022 <= depth);
}

fn applyAtmosphereFog(color : vec3<f32>, relPos : vec3<f32>, alt : f32) -> vec3<f32> {
  let sunDir = normalize(u.sunDir.xyz);
  let dist = length(relPos);
  let dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  let styleId = i32(round(u.postParams.z));
  if (u.clipParams.w > 0.0) {
    let fogDist = 1.0 - exp(-max(dist - 680.0, 0.0) * 0.00014);
    var skyHorizon = vec3<f32>(0.48, 0.72, 1.02) * dayFactor;
    if (styleId == 1) { skyHorizon = vec3<f32>(0.64, 0.84, 1.08) * dayFactor; }
    else if (styleId == 2) { skyHorizon = vec3<f32>(0.42, 0.90, 1.02) * dayFactor; }
    else if (styleId == 4) { skyHorizon = vec3<f32>(1.04, 0.76, 0.48) * dayFactor; }
    return mix(color, skyHorizon, clamp(fogDist, 0.0, 0.84));
  }
  let goldenFactor = smoothstep(-0.08, 0.14, sunDir.y) * (1.0 - smoothstep(0.28, 0.62, sunDir.y));
  let cosTheta = max(dot(normalize(relPos), sunDir), 0.0);
  let valleyFactor = exp(-max(alt - 80.0, 0.0) * 0.0022);
  let fogDist = 1.0 - exp(-max(dist - 220.0, 0.0) * (0.00014 + 0.00022 * valleyFactor));
  var mist = mix(vec3<f32>(0.36, 0.46, 0.62), vec3<f32>(1.52, 0.98, 0.42), clamp(goldenFactor * 0.85 + pow(cosTheta, 4.0) * 0.68, 0.0, 1.0)) * dayFactor;
  if (styleId == 3) { mist = vec3<f32>(0.74, 0.84, 1.04) * dayFactor; }
  else if (styleId == 5) { mist = vec3<f32>(0.54, 0.44, 0.36) * dayFactor; }
  else if (styleId == 6) { mist = vec3<f32>(1.08, 0.44, 0.68) * dayFactor; }
  return mix(color, mist, clamp(fogDist, 0.0, 0.90));
}

// ---------- Multi-Entity Fighter Jet / Drone / Missile ----------
struct EntityUniform {
  relPos : vec4<f32>,
  quat : vec4<f32>,
  tintAndFx : vec4<f32>,
  vfxMeta : vec4<f32>,      // x = shockFreq, y = vaporIntensity, z = isMissile, w = vaporScale
  nozzleAnchor : vec4<f32>, // xyz = local engine nozzle anchor, w = nozzleRadiusScale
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
  // Navigation strobes (port red matId=3, starboard green matId=4).
  if (in.matId >= 2.5 && in.matId < 4.5) {
    let blink = 0.45 + 0.55 * step(0.18, fract(u.camWorldPos.w * 1.6));
    let navCol = select(vec3<f32>(3.2, 0.20, 0.15), vec3<f32>(0.20, 3.2, 0.42), in.matId >= 3.5);
    return vec4<f32>(navCol * (0.45 + 0.75 * blink), 1.0);
  }
  let nrm = normalize(in.worldNrm);
  let viewDir = normalize(-in.relPos);
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  let ndotv = clamp(dot(nrm, viewDir), 0.001, 1.0);
  let ndotl = max(dot(nrm, sunDir), 0.0);

  let skinTex = textureSampleLevel(surfaceTex, linSampler, in.uv * 1.6, 0.0);
  // Default (matId=0): realistic satin-matte tactical aircraft paint (NOT shiny chrome/plastic!).
  var baseColor = ent.tintAndFx.rgb * (0.74 + 0.36 * skinTex.rgb);
  var roughness = clamp(skinTex.a, 0.46, 0.74);
  var metalness = 0.16;
  var isCanopyGlass = false;

  if (in.matId > 0.5 && in.matId < 1.5) {
    // Smoked tinted glass canopy with crisp sky Fresnel & subtle amber-gold sheen ONLY at shallow angles!
    baseColor = vec3<f32>(0.035, 0.052, 0.072);
    roughness = 0.06;
    metalness = 0.08;
    isCanopyGlass = true;
  } else if (in.matId >= 1.5 && in.matId < 2.5) {
    // Heat-treated bare titanium exhaust petals, intake lips, rails & cannon barrels.
    let heatTint = mix(vec3<f32>(0.11, 0.12, 0.15), vec3<f32>(0.24, 0.17, 0.26), smoothstep(0.20, 0.92, in.uv.y));
    baseColor = heatTint;
    roughness = 0.30;
    metalness = 0.88;
  } else if (in.matId >= 4.5 && in.matId < 5.5) {
    // Matte charcoal radar nose cone (radome), RAM leading edges & anti-glare tactical trim!
    baseColor = vec3<f32>(0.11, 0.125, 0.145) * (0.86 + 0.22 * skinTex.rgb);
    roughness = 0.74;
    metalness = 0.08;
  } else if (in.matId >= 5.5) {
    // Deep recessed cockpit tub, hollow exhaust throat & dark intake ducts (zero shine!).
    baseColor = vec3<f32>(0.022, 0.026, 0.034);
    roughness = 0.92;
    metalness = 0.03;
  }

  let ventralAo = 0.68 + 0.32 * clamp(nrm.y * 0.5 + 0.5, 0.0, 1.0);
  let envSpec = sampleEnvMip(reflect(-viewDir, nrm), roughness);
  let envDiff = sampleEnvMip(nrm, 1.0) * 0.55 + vec3<f32>(0.07, 0.10, 0.15);
  let brdf = textureSampleLevel(brdfLut, linSampler, vec2<f32>(ndotv, roughness), 0.0).rg;
  let f0 = select(mix(vec3<f32>(0.04), baseColor, metalness), vec3<f32>(0.06, 0.06, 0.07), isCanopyGlass);
  let oceanScale = select(0.78, 0.42, u.clipParams.w > 0.0);
  let h = normalize(sunDir + viewDir);

  if (isCanopyGlass) {
    // Glass physics: dark straight-in looking into cockpit tub; sky + subtle stealth amber glint at grazing angles!
    let fresnel = 0.06 + 0.94 * pow(max(1.0 - ndotv, 0.0), 3.6);
    let amberSheen = vec3<f32>(0.55, 0.38, 0.12) * pow(max(1.0 - ndotv, 0.0), 2.4) * 0.34;
    let sunGlint = vec3<f32>(2.4, 2.25, 2.0) * pow(max(dot(nrm, h), 0.0), 220.0) * dayFactor * 0.92;
    let glassCol = baseColor + (envSpec * 0.42 * oceanScale + amberSheen) * fresnel + sunGlint;
    return vec4<f32>(glassCol, 1.0);
  }

  let specIbl = envSpec * (f0 * brdf.x + vec3<f32>(brdf.y)) * oceanScale * 0.58;
  let diffIbl = envDiff * baseColor * (1.0 - metalness * 0.72) * select(0.42, 0.28, u.clipParams.w > 0.0) * ventralAo;
  let directSpec = pow(max(dot(nrm, h), 0.0), mix(140.0, 10.0, roughness)) * f0 * dayFactor * select(1.45, 1.05, u.clipParams.w > 0.0);
  let directDiff = baseColor * (1.0 - metalness * 0.75) * ndotl * dayFactor * select(1.58, 1.18, u.clipParams.w > 0.0) * ventralAo;
  // Restrained silhouette rim so rear chase view separates cleanly against ocean/sky/cliffs without glowing!
  let rimCol = select(vec3<f32>(0.95, 0.72, 0.46), vec3<f32>(0.55, 0.74, 0.96), u.clipParams.w > 0.0);
  let rim = pow(max(1.0 - ndotv, 0.0), 3.6) * rimCol * dayFactor * select(0.24, 0.16, u.clipParams.w > 0.0);
  return vec4<f32>(diffIbl + specIbl + directDiff + directSpec + rim, 1.0);
}

// ---------- Instanced WFC Airbase w/ Interior Mapping & Real Shadows ----------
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
fn vsBuildingShadow(in : BldgIn) -> @builtin(position) vec4<f32> {
  let scaled = in.pos * in.instSizeKind.xyz;
  let c = cos(in.instPosScale.w); let s = sin(in.instPosScale.w);
  let wp = in.instPosScale.xyz + vec3<f32>(scaled.x * c + scaled.z * s, scaled.y, -scaled.x * s + scaled.z * c);
  return u.shadowViewProj * vec4<f32>(wp - u.camWorldPos.xyz, 1.0);
}

@vertex
fn vsBuilding(in : BldgIn) -> BldgOut {
  let scaled = in.pos * in.instSizeKind.xyz;
  let c = cos(in.instPosScale.w); let s = sin(in.instPosScale.w);
  let rotPos = vec3<f32>(scaled.x * c + scaled.z * s, scaled.y, -scaled.x * s + scaled.z * c);
  let rotNrm = normalize(vec3<f32>(in.nrm.x * c + in.nrm.z * s, in.nrm.y, -in.nrm.x * s + in.nrm.z * c));
  let wp = in.instPosScale.xyz + rotPos;
  var out : BldgOut;
  out.clipPos = u.viewProj * vec4<f32>(wp - u.camWorldPos.xyz, 1.0);
  out.worldPos = wp; out.worldNrm = rotNrm; out.uv = in.uv; out.matId = in.matId;
  out.interiorFlag = in.instSizeKind.w; out.tint = in.instTint;
  return out;
}

@fragment
fn fsBuilding(in : BldgOut) -> @location(0) vec4<f32> {
  let nrm = normalize(in.worldNrm);
  let relPos = in.worldPos - u.camWorldPos.xyz;
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  let nightFactor = 1.0 - dayFactor;
  let viewDir = normalize(-relPos);
  let ndotl = max(dot(nrm, sunDir), 0.0);
  let shadow = sampleShadowSimple(relPos);

  var albedo = in.tint.rgb * textureSampleLevel(surfaceTex, linSampler, in.uv, 0.0).rgb * 1.3;
  if (in.tint.r < 0.26 && in.interiorFlag < 0.5) {
    albedo = textureSampleLevel(surfaceTex2, linSampler, in.uv, 0.0).rgb;
  }
  var color = albedo * (vec3<f32>(0.15, 0.20, 0.30) + vec3<f32>(2.4, 1.95, 1.55) * ndotl * shadow * dayFactor);

  if (in.interiorFlag > 0.5 && in.matId < 0.5) {
    let roomTiling = vec2<f32>(3.0, 2.0);
    let cellUv = fract(in.uv * roomTiling);
    let frameMask = step(0.08, cellUv.x) * step(cellUv.x, 0.92) * step(0.12, cellUv.y) * step(cellUv.y, 0.88);
    if (frameMask > 0.5) {
      let glassRefl = sampleEnvMip(reflect(-viewDir, nrm), 0.08) * 0.35;
      if (u.postParams.w < 0.5) {
        // Fast portal-tier non-parallax window fallback.
        let flatTint = vec3<f32>(0.18, 0.24, 0.30) + vec3<f32>(1.5, 1.05, 0.48) * (0.28 + 0.85 * nightFactor) * max(in.tint.w, 0.25);
        color = mix(color, flatTint + glassRefl, 0.90);
      } else {
        let roomUv = (cellUv - vec2<f32>(0.08, 0.12)) / vec2<f32>(0.84, 0.76);
        let rawTan = cross(vec3<f32>(0.0, 1.0, 0.0), nrm);
        let tangent = rawTan / max(length(rawTan), 1e-4);
        let bitangent = normalize(cross(nrm, tangent));
        let rayIn = vec3<f32>(dot(-viewDir, tangent), dot(-viewDir, bitangent), dot(-viewDir, -nrm));
        let safeRay = vec3<f32>(
          select(1.0, -1.0, rayIn.x < 0.0) * max(abs(rayIn.x), 1e-5),
          select(1.0, -1.0, rayIn.y < 0.0) * max(abs(rayIn.y), 1e-5),
          max(abs(rayIn.z), 1e-5),
        );
        let roomPos = vec3<f32>(roomUv.x * 2.0 - 1.0, roomUv.y * 2.0 - 1.0, 0.0);
        let targetPlanes = vec3<f32>(select(-1.0, 1.0, safeRay.x > 0.0), select(-1.0, 1.0, safeRay.y > 0.0), 1.0);
        let tWall = (targetPlanes - roomPos) / safeRay;
        let tHit = min(min(tWall.x, tWall.y), tWall.z);
        let hit = roomPos + safeRay * tHit;
        let isCeil = tWall.y <= tWall.x && tWall.y <= tWall.z && safeRay.y > 0.0;
        let isFloor = tWall.y <= tWall.x && tWall.y <= tWall.z && safeRay.y < 0.0;
        let isBack = tWall.z <= tWall.x && tWall.z <= tWall.y;
        let rib = step(0.92, abs(sin(hit.z * 7.5))) * 0.25;
        let depthAo = 1.0 - smoothstep(0.0, 1.0, hit.z) * 0.42;
        var roomCol = vec3<f32>(0.22, 0.28, 0.36) * depthAo;
        if (isFloor) {
          let tile = step(0.90, fract(hit.x * 2.0)) + step(0.90, fract(hit.z * 2.0));
          roomCol = mix(vec3<f32>(0.14, 0.16, 0.18), vec3<f32>(0.24, 0.26, 0.28), clamp(tile, 0.0, 1.0)) * depthAo;
        } else if (isCeil) {
          let strip = step(abs(hit.x), 0.35) * step(0.15, fract(hit.z * 1.5)) * step(fract(hit.z * 1.5), 0.65);
          roomCol = mix(vec3<f32>(0.16, 0.18, 0.22), vec3<f32>(2.4, 1.85, 1.05) * (0.5 + 1.4 * nightFactor), strip);
        } else if (isBack) {
          let bay = smoothstep(0.0, 1.0, hit.y * 0.5 + 0.5);
          roomCol = vec3<f32>(0.18, 0.24, 0.32) * (0.45 + 0.55 * bay) * (1.0 - rib);
        }
        let warmLamp = vec3<f32>(2.2, 1.55, 0.72) * (0.28 + 1.65 * nightFactor) * max(in.tint.w, 0.28);
        color = mix(color, roomCol * (0.35 + 0.75 * dayFactor) + warmLamp * (0.35 + 0.65 * depthAo) + glassRefl, 0.94);
      }
    }
  }
  return vec4<f32>(applyAtmosphereFog(color, relPos, in.worldPos.y), 1.0);
}

// ---------- Naval Fleet: Carrier, Destroyers, Oil Rigs + White V-Foam Wakes ----------
@vertex
fn vsShip(in : BldgIn) -> BldgOut {
  let scaled = in.pos * in.instSizeKind.xyz;
  // Local capsize roll (instTint.x) and bow pitch (instTint.y) during sinking sequences!
  let roll = in.instTint.x;
  let pitch = in.instTint.y;
  let cr = cos(roll); let sr = sin(roll);
  let cp = cos(pitch); let sp = sin(pitch);
  let pRoll = vec3<f32>(scaled.x * cr - scaled.y * sr, scaled.x * sr + scaled.y * cr, scaled.z);
  let nRoll = vec3<f32>(in.nrm.x * cr - in.nrm.y * sr, in.nrm.x * sr + in.nrm.y * cr, in.nrm.z);
  let pPitch = vec3<f32>(pRoll.x, pRoll.y * cp - pRoll.z * sp, pRoll.y * sp + pRoll.z * cp);
  let nPitch = vec3<f32>(nRoll.x, nRoll.y * cp - nRoll.z * sp, nRoll.y * sp + nRoll.z * cp);
  let c = cos(in.instPosScale.w); let s = sin(in.instPosScale.w);
  let rotPos = vec3<f32>(pPitch.x * c + pPitch.z * s, pPitch.y, -pPitch.x * s + pPitch.z * c);
  let rotNrm = normalize(vec3<f32>(nPitch.x * c + nPitch.z * s, nPitch.y, -nPitch.x * s + nPitch.z * c));
  let wp = in.instPosScale.xyz + rotPos;
  var out : BldgOut;
  out.clipPos = u.viewProj * vec4<f32>(wp - u.camWorldPos.xyz, 1.0);
  out.worldPos = wp; out.worldNrm = rotNrm; out.uv = in.uv; out.matId = in.matId;
  out.interiorFlag = in.instSizeKind.w; out.tint = in.instTint;
  return out;
}

@fragment
fn fsShip(in : BldgOut) -> @location(0) vec4<f32> {
  let nrm = normalize(in.worldNrm);
  let relPos = in.worldPos - u.camWorldPos.xyz;
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  let ndotl = max(dot(nrm, sunDir), 0.0);
  let shadow = sampleShadowSimple(relPos);
  let tex = textureSampleLevel(surfaceTex, linSampler, in.uv * 2.0, 0.0).rgb;

  var albedo = vec3<f32>(0.18, 0.21, 0.26) * (0.65 + 0.55 * tex);
  if (in.matId > 0.5 && in.matId < 1.5) {
    if (in.interiorFlag > 1.5) {
      // Oil-rig steel derrick spire.
      albedo = vec3<f32>(0.58, 0.28, 0.16) * (0.7 + 0.5 * tex);
    } else {
      // Aircraft carrier painted flight deck.
      albedo = textureSampleLevel(surfaceTex2, linSampler, in.uv, 0.0).rgb * 1.15;
    }
  } else if (in.matId >= 1.5) {
    albedo = vec3<f32>(0.38, 0.42, 0.47) * (0.7 + 0.5 * tex);
  }
  // Subtle hull darkening & warm ember bounce if damaged/burning.
  // Waterline salt-spray wetness darkening & bridge Interior Mapping lit windows!
  let waterY = u.clipParams.w;
  if (waterY > 0.0 && in.interiorFlag < 1.5) {
    let wet = 1.0 - smoothstep(waterY, waterY + 6.5, in.worldPos.y);
    albedo *= mix(1.0, 0.48, wet);
  }
  let health01 = clamp(in.tint.w, 0.0, 1.0);
  let burnGlow = (1.0 - health01) * vec3<f32>(1.15, 0.36, 0.08) * (0.65 + 0.35 * sin(u.camWorldPos.w * 7.0));
  albedo *= mix(0.45, 1.0, health01);
  let viewDir = normalize(-relPos);
  let envRefl = sampleEnv(reflect(-viewDir, nrm)) * 0.16 * dayFactor;
  var lit = albedo * (vec3<f32>(0.22, 0.28, 0.38) + vec3<f32>(2.4, 2.32, 2.15) * ndotl * shadow * dayFactor) + envRefl + burnGlow * 0.42;
  // Single-pass tangent-space ray-box Interior Mapping on carrier/destroyer bridge windows!
  if (in.matId >= 1.5 && abs(nrm.y) < 0.35 && in.interiorFlag < 1.5 && in.worldPos.y > max(waterY, 0.0) + 18.0) {
    let winUv = fract(in.uv * vec2<f32>(6.0, 3.0));
    let pane = step(0.14, winUv.x) * step(winUv.x, 0.86) * step(0.28, winUv.y) * step(winUv.y, 0.72);
    if (pane > 0.5) {
      let glassRefl = sampleEnvMip(reflect(-viewDir, nrm), 0.08) * 0.45;
      if (u.postParams.w < 0.5) {
        let warmBridge = vec3<f32>(1.45, 1.05, 0.52) * (0.35 + 0.65 * (1.0 - dayFactor));
        lit = mix(lit, vec3<f32>(0.08, 0.16, 0.24) + glassRefl + warmBridge, 0.85);
      } else {
        let roomUv = (winUv - vec2<f32>(0.14, 0.28)) / vec2<f32>(0.72, 0.44);
        let rawTan = cross(vec3<f32>(0.0, 1.0, 0.0), nrm);
        let tangent = rawTan / max(length(rawTan), 1e-4);
        let bitangent = normalize(cross(nrm, tangent));
        let rayIn = vec3<f32>(dot(-viewDir, tangent), dot(-viewDir, bitangent), dot(-viewDir, -nrm));
        let safeRay = vec3<f32>(
          select(1.0, -1.0, rayIn.x < 0.0) * max(abs(rayIn.x), 1e-5),
          select(1.0, -1.0, rayIn.y < 0.0) * max(abs(rayIn.y), 1e-5),
          max(abs(rayIn.z), 1e-5),
        );
        let roomPos = vec3<f32>(roomUv.x * 2.0 - 1.0, roomUv.y * 2.0 - 1.0, 0.0);
        let targetPlanes = vec3<f32>(select(-1.0, 1.0, safeRay.x > 0.0), select(-1.0, 1.0, safeRay.y > 0.0), 1.0);
        let tWall = (targetPlanes - roomPos) / safeRay;
        let hit = roomPos + safeRay * min(min(tWall.x, tWall.y), tWall.z);
        let consoleGlow = step(hit.y, -0.35) * step(0.55, hit.z) * vec3<f32>(0.12, 0.95, 1.15) * (0.45 + 0.55 * step(0.3, fract(hit.x * 3.0)));
        let overhead = step(0.75, hit.y) * step(0.3, hit.z) * vec3<f32>(1.45, 1.05, 0.52) * (0.35 + 0.75 * (1.0 - dayFactor));
        let interior = vec3<f32>(0.06, 0.12, 0.20) * (1.1 - hit.z * 0.45) + consoleGlow + overhead;
        lit = mix(lit, interior + glassRefl, 0.88);
      }
    }
  }
  return vec4<f32>(applyAtmosphereFog(lit, relPos, in.worldPos.y), 1.0);
}

@vertex
fn vsWake(in : InstSimpleIn) -> SimpleOut {
  let c = cos(in.instPosScale.w); let s = sin(in.instPosScale.w);
  let sp = vec3<f32>(in.pos.x * in.instTint.x, in.pos.y, in.pos.z * in.instTint.y);
  let wp = in.instPosScale.xyz + vec3<f32>(sp.x * c + sp.z * s, sp.y, -sp.x * s + sp.z * c);
  var out : SimpleOut;
  out.clipPos = u.viewProj * vec4<f32>(wp - u.camWorldPos.xyz, 1.0);
  out.worldPos = wp; out.worldNrm = vec3<f32>(0.0, 1.0, 0.0);
  out.tint = vec3<f32>(in.uv.x, in.uv.y, in.instTint.z);
  out.matId = in.instTint.w;
  return out;
}

@fragment
fn fsWake(in : SimpleOut) -> @location(0) vec4<f32> {
  let uCoord = in.tint.x;
  let vCoord = in.tint.y;
  let edgeDist = abs(uCoord - 0.5) * 2.0;
  let bowMask = smoothstep(0.0, 0.08, vCoord);
  let tailFade = pow(max(1.0 - vCoord, 0.0), 1.35);
  let vArms = exp(-pow((edgeDist - (0.28 + 0.58 * vCoord)) * 7.5, 2.0));
  let centerWash = (1.0 - smoothstep(0.0, 0.42, edgeDist)) * 0.58;
  let churn = 0.65 + 0.35 * sin(vCoord * 36.0 - u.camWorldPos.w * 7.2 + uCoord * 12.0);
  let alpha = clamp((vArms * 0.85 + centerWash) * bowMask * tailFade * churn * in.matId, 0.0, 0.85);
  if (alpha < 0.02) { discard; }
  return vec4<f32>(vec3<f32>(0.90, 0.96, 1.0) * alpha * 1.15, alpha);
}

// ---------- Dense Instanced Alpine Conifer Forest (with Real Mountain Shadows!) ----------
struct InstSimpleIn {
  @location(0) pos : vec3<f32>,
  @location(1) nrm : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) matId : f32,
  @location(4) instPosScale : vec4<f32>,
  @location(5) instTint : vec4<f32>,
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
  let c = cos(in.instTint.w); let s = sin(in.instTint.w);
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
  let relPos = in.worldPos - u.camWorldPos.xyz;
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  let shadow = sampleShadowSimple(relPos);
  var col = vec3<f32>(0.20, 0.13, 0.08);
  if (in.matId > 0.5) {
    col = mix(vec3<f32>(0.04, 0.12, 0.04), vec3<f32>(0.12, 0.23, 0.06), clamp(in.matId - 1.0, 0.0, 1.0)) * in.tint;
  }
  let ndotl = max(dot(nrm, sunDir), 0.12);
  let lit = col * (vec3<f32>(0.08, 0.12, 0.19) + vec3<f32>(2.4, 1.85, 1.25) * ndotl * shadow * dayFactor);
  return vec4<f32>(applyAtmosphereFog(lit, relPos, in.worldPos.y), 1.0);
}

// ---------- Instanced Coastal Boulders & Scree Rocks ----------
@fragment
fn fsBoulder(in : SimpleOut) -> @location(0) vec4<f32> {
  let nrm = normalize(in.worldNrm);
  let relPos = in.worldPos - u.camWorldPos.xyz;
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  let shadow = sampleShadowSimple(relPos);
  let col = vec3<f32>(0.22, 0.20, 0.18) * in.tint;
  let ndotl = max(dot(nrm, sunDir), 0.08);
  let lit = col * (vec3<f32>(0.11, 0.15, 0.22) + vec3<f32>(2.25, 2.15, 1.98) * ndotl * shadow * dayFactor);
  return vec4<f32>(applyAtmosphereFog(lit, relPos, in.worldPos.y), 1.0);
}

// ---------- Soft Volumetric-Feel Cumulus Clouds ----------
fn hash21c(p : vec2<f32>) -> f32 {
  let q = fract(p * vec2<f32>(127.1, 311.7));
  return fract((q.x + q.y) * dot(q, q + 34.23));
}
fn noise2c(p : vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p); let u2 = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21c(i), hash21c(i + vec2<f32>(1.0, 0.0)), u2.x), mix(hash21c(i + vec2<f32>(0.0, 1.0)), hash21c(i + vec2<f32>(1.0, 1.0)), u2.x), u2.y);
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
  let rel = vec3<f32>(wrappedX, in.instPosScale.y, in.instPosScale.z) - u.camWorldPos.xyz + (right * in.pos.x * 2.5 + up * in.pos.y * 0.9) * in.instPosScale.w;
  var out : CloudOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.worldPos = u.camWorldPos.xyz + rel; out.uv = in.uv; out.seed = in.instTint.w * 17.3;
  return out;
}
@fragment
fn fsCloud(in : CloudOut) -> @location(0) vec4<f32> {
  let r = length((in.uv - vec2<f32>(0.5, 0.5)) * 2.0);
  if (r >= 1.0) { discard; }
  let wisp = noise2c(in.uv * 4.2 + vec2<f32>(in.seed, in.seed * 0.7)) * 0.65 + noise2c(in.uv * 8.5 + vec2<f32>(3.1, in.seed * 1.4)) * 0.35;
  let density = smoothstep(0.18, 0.72, pow(max(1.0 - r, 0.0), 1.65) * (0.65 + 0.75 * wisp));
  if (density < 0.02) { discard; }
  let sunDir = normalize(u.sunDir.xyz);
  let dayFactor = smoothstep(-0.18, 0.22, sunDir.y);
  let isOcean = u.clipParams.w > 0.0;
  let styleId = i32(round(u.postParams.z));
  var cDark = select(vec3<f32>(0.38, 0.44, 0.56), vec3<f32>(0.68, 0.78, 0.92), isOcean);
  var cLight = select(vec3<f32>(1.75, 1.18, 0.66), vec3<f32>(1.38, 1.44, 1.52), isOcean);
  if (styleId == 5) { cDark = vec3<f32>(0.14, 0.16, 0.21); cLight = vec3<f32>(0.86, 0.66, 0.48); }
  else if (styleId == 6) { cDark = vec3<f32>(0.22, 0.14, 0.36); cLight = vec3<f32>(1.82, 0.88, 1.16); }
  else if (styleId == 4) { cDark = vec3<f32>(0.26, 0.34, 0.52); cLight = vec3<f32>(1.76, 1.28, 0.80); }
  let col = mix(cDark, cLight, clamp(in.uv.y * 0.65 + wisp * 0.45, 0.2, 1.0)) * (0.14 + 0.86 * dayFactor);
  let alphaMul = select(select(0.58, 0.72, isOcean), 0.82, styleId == 5);
  let alpha = clamp(density * (1.0 - smoothstep(2800.0, 5800.0, length(u.camWorldPos.xyz - in.worldPos))) * alphaMul, 0.0, 0.78);
  return vec4<f32>(col * alpha, alpha);
}

// ---------- High-Contrast Colorblind-Safe Checkpoint Sky Gates ----------
// Solid Amber = next active gate, Dashed Cyan (12) = upcoming, Ticked Purple (16) = cleared.
struct GateOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) worldNrm : vec3<f32>,
  @location(2) tint : vec3<f32>,
  @location(3) localXY : vec2<f32>,
};
@vertex
fn vsGate(in : InstSimpleIn) -> GateOut {
  let c = cos(in.instTint.w); let s = sin(in.instTint.w);
  let sp = in.pos * in.instPosScale.w;
  let wp = in.instPosScale.xyz + vec3<f32>(sp.x * c + sp.z * s, sp.y, -sp.x * s + sp.z * c);
  var out : GateOut;
  out.clipPos = u.viewProj * vec4<f32>(wp - u.camWorldPos.xyz, 1.0);
  out.worldPos = wp;
  out.worldNrm = normalize(vec3<f32>(in.nrm.x * c + in.nrm.z * s, in.nrm.y, -in.nrm.x * s + in.nrm.z * c));
  out.tint = in.instTint.rgb;
  out.localXY = in.pos.xy;
  return out;
}
@fragment
fn fsGate(in : GateOut) -> @location(0) vec4<f32> {
  let viewDir = normalize(u.camWorldPos.xyz - in.worldPos);
  let ndv = abs(dot(normalize(in.worldNrm), viewDir));
  // Dark outer contour rim keeps rings legible against bright skies, sunlight, snow, and water.
  let rimCore = smoothstep(0.32, 0.62, ndv);
  let ang = atan2(in.localXY.y, in.localXY.x);
  let darkOutline = vec3<f32>(0.015, 0.025, 0.05);

  // Classify state from linear HUD_RING_PALETTE color signature.
  // Deeper saturation factor compensates for ACES filmic HDR highlight desaturation on WebGPU
  // so Amber / Cyan / Purple rings match WebGL2 punch identically against bright daytime skies.
  let isNext = in.tint.r > 0.75 && in.tint.b < 0.25;
  let isCleared = in.tint.b > 0.65 && in.tint.g < 0.45;
  if (isNext) {
    // Solid bold Amber ring with subtle 4-cardinal white-gold alignment markers (steady, no harsh strobe).
    let tick = smoothstep(0.955, 0.99, abs(cos(ang * 2.0)));
    let pulse = 0.78 + 0.08 * sin(u.camWorldPos.w * 2.2);
    let richAmber = vec3<f32>(in.tint.r, in.tint.g * 0.56, in.tint.b * 0.25) * pulse;
    let inner = mix(richAmber, vec3<f32>(1.15, 0.92, 0.45), tick * 0.58);
    let col = mix(darkOutline, inner, rimCore);
    let a = 0.96;
    return vec4<f32>(col * a, a);
  }
  if (isCleared) {
    // Muted Royal Purple 16-tick ring (reads "done" clearly without competing with active targets).
    let seg = step(0.18, sin(ang * 16.0));
    let richPurple = vec3<f32>(in.tint.r * 0.65, in.tint.g * 0.35, in.tint.b * 0.95);
    let col = mix(darkOutline, richPurple * 0.78, rimCore * mix(0.24, 1.0, seg));
    let a = mix(0.34, 0.76, seg);
    return vec4<f32>(col * a, a);
  }
  // Upcoming future gate: vivid calm Cyan 12-segment dashed ring with dark rim backing.
  let seg = smoothstep(-0.18, 0.12, sin(ang * 12.0));
  let richCyan = vec3<f32>(in.tint.r * 0.25, in.tint.g * 0.66, in.tint.b * 0.96);
  let col = mix(darkOutline, richCyan, rimCore * mix(0.18, 1.0, seg));
  let a = mix(0.46, 0.92, seg);
  return vec4<f32>(col * a, a);
}

// ---------- Billboard Particles (Explosions, Smoke, Tracers, Flares, Beacons) ----------
struct PartIn {
  @location(0) pos : vec3<f32>, @location(1) nrm : vec3<f32>, @location(2) uv : vec2<f32>, @location(3) matId : f32,
  @location(4) instPosSize : vec4<f32>, @location(5) instColor : vec4<f32>,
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
  out.uv = in.uv; out.col = in.instColor;
  return out;
}
@fragment
fn fsParticle(in : PartOut) -> @location(0) vec4<f32> {
  let d = length(in.uv - vec2<f32>(0.5, 0.5)) * 2.0;
  let alpha = pow(max(1.0 - d, 0.0), 1.8) * in.col.a;
  if (alpha < 0.01) { discard; }
  return vec4<f32>(in.col.rgb * alpha, alpha);
}

// ---------- Continuous Cinematic Afterburner Exhaust Plume (Option A: White-Amber -> Orange-Blue) ----------
struct ConeOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) uv : vec2<f32>,
  @location(1) viewNrm : vec3<f32>,
  @location(2) relPos : vec3<f32>,
};
@vertex
fn vsShockDiamonds(in : MeshIn) -> ConeOut {
  let intensity = ent.tintAndFx.w;
  let isOcean = u.clipParams.w > 0.0;
  let isMissile = ent.vfxMeta.z > 0.5;
  let plumeLen = select(
    mix(0.2, select(11.8, 8.8, isOcean), intensity) * max(ent.nozzleAnchor.w, 0.3),
    mix(0.6, 2.2, intensity),
    isMissile,
  );
  let radScale = select(
    select(0.42, 0.38, isOcean) * max(ent.nozzleAnchor.w, 0.3),
    0.16,
    isMissile,
  );
  // Start slightly inside hollow exhaust throat (-0.18m) so plume emerges seamlessly from inside nozzle!
  let local = vec3<f32>(
    ent.nozzleAnchor.x + in.pos.x * radScale,
    ent.nozzleAnchor.y + in.pos.y * radScale,
    (ent.nozzleAnchor.z - 0.18) + in.pos.z * plumeLen,
  ) * max(ent.relPos.w, 0.1);
  let rel = ent.relPos.xyz + rotateByQuat(ent.quat, local);
  var out : ConeOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.uv = in.uv; out.viewNrm = normalize(rotateByQuat(ent.quat, in.nrm)); out.relPos = rel;
  return out;
}
@fragment
fn fsShockDiamonds(in : ConeOut) -> @location(0) vec4<f32> {
  let intensity = ent.tintAndFx.w;
  if (intensity < 0.02) { discard; }
  let isOcean = u.clipParams.w > 0.0;
  let t = u.camWorldPos.w;
  let viewDir = normalize(-in.relPos);
  // Soft radial edge feathering eliminates stiff plastic cone outlines!
  let edgeFeather = pow(max(abs(dot(normalize(in.viewNrm), viewDir)), 0.0), 1.35);
  let v = clamp(in.uv.y, 0.0, 1.0);
  // Continuous smooth axial falloff (zero disconnected floating rings!).
  let tailFade = exp(-v * 2.15) * (1.0 - smoothstep(0.76, 1.0, v)) * smoothstep(0.0, 0.04, v);
  // Subtle turbulent flicker + gentle pressure ripple *inside* the solid gas stream (never drops to gaps!).
  let turb = noise2c(vec2<f32>(in.uv.x * 6.0, v * 5.0 - t * 18.0));
  let gentleRipple = 0.86 + 0.14 * cos(v * 22.0 - t * 38.0);
  let coreStrength = clamp(pow(max(1.0 - v, 0.0), 1.25) * (0.72 + 0.28 * turb) * gentleRipple, 0.0, 1.0);

  if (isOcean) {
    let outerBlue = vec3<f32>(0.08, 0.44, 1.55);
    let innerWhite = vec3<f32>(1.65, 2.25, 2.85);
    let col = mix(outerBlue, innerWhite, clamp(edgeFeather * coreStrength * 1.15, 0.0, 1.0));
    let alpha = clamp(tailFade * (0.35 + 0.65 * edgeFeather) * intensity * 0.78, 0.0, 0.88);
    return vec4<f32>(col * alpha * 1.15, alpha);
  }

  // Option A Sunset Canyon: continuous warm white-amber core -> soft orange -> translucent blue tip!
  let rootWhiteAmber = vec3<f32>(2.45, 1.98, 1.18);
  let midOrange = vec3<f32>(1.65, 0.68, 0.18);
  let tailBlue = vec3<f32>(0.24, 0.46, 1.15);
  let bodyCol = mix(midOrange, tailBlue, smoothstep(0.28, 0.85, v));
  let coreMask = clamp(exp(-v * 3.1) * edgeFeather * (0.75 + 0.25 * turb), 0.0, 1.0);
  let col = mix(bodyCol, rootWhiteAmber, coreMask) * (0.85 + 0.20 * gentleRipple);
  let alpha = clamp(tailFade * (0.28 + 0.72 * edgeFeather) * intensity * 0.76, 0.0, 0.86);
  return vec4<f32>(col * alpha * 1.08, alpha);
}

// ---------- Transonic Prandtl-Glauert Vapor Cone ----------
@vertex
fn vsVaporCone(in : MeshIn) -> ConeOut {
  let vScale = max(ent.vfxMeta.w, 0.5);
  let local = vec3<f32>(in.pos.x * 6.2 * vScale, in.pos.y * 6.2 * vScale, -0.8 + in.pos.z * 6.4 * vScale) * max(ent.relPos.w, 0.1);
  let rel = ent.relPos.xyz + rotateByQuat(ent.quat, local);
  var out : ConeOut;
  out.clipPos = u.viewProj * vec4<f32>(rel, 1.0);
  out.uv = in.uv; out.viewNrm = normalize(rotateByQuat(ent.quat, in.nrm)); out.relPos = rel;
  return out;
}
@fragment
fn fsVaporCone(in : ConeOut) -> @location(0) vec4<f32> {
  let intensity = ent.vfxMeta.y;
  if (intensity < 0.02) { discard; }
  let fresnel = pow(max(1.0 - abs(dot(normalize(in.viewNrm), normalize(-in.relPos))), 0.0), 1.4);
  let wisp = 0.72 + 0.28 * noise2c(vec2<f32>(in.uv.x * 12.0, in.uv.y * 5.0 - u.camWorldPos.w * 4.5));
  let axial = smoothstep(0.0, 0.18, in.uv.y) * (1.0 - smoothstep(0.55, 1.0, in.uv.y));
  let alpha = clamp(axial * (0.32 + 0.68 * fresnel) * wisp * intensity * 0.74, 0.0, 0.85);
  return vec4<f32>(vec3<f32>(0.96, 0.97, 1.0) * alpha * 1.5, alpha);
}

// ---------- Crisp Sunlit Wingtip Vortices Ribbons ----------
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
  out.alpha = in.alpha; out.uv = in.uv;
  return out;
}
@fragment
fn fsVortex(in : VortexOut) -> @location(0) vec4<f32> {
  let edge = pow(max(sin(clamp(in.uv.x, 0.0, 1.0) * 3.14159265), 0.0), 1.25);
  let isOcean = u.clipParams.w > 0.0;
  let alpha = clamp(in.alpha * edge * select(0.82, 0.90, isOcean), 0.0, 0.92);
  let col = select(vec3<f32>(1.35, 1.28, 1.16), vec3<f32>(1.42, 1.48, 1.56), isOcean);
  return vec4<f32>(col * alpha, alpha);
}

// ---------- Batched Projectile VFX: Tapered Tracer Streaks & Guided Missile Exhaust Trails ----------
struct ProjIn {
  @location(0) relPos : vec3<f32>,
  @location(1) alpha : f32,
  @location(2) uvStyle : vec4<f32>, // xy = uv (u across, v tail->head), z = styleId, w = detailTier
};
struct ProjOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) alpha : f32,
  @location(1) uvStyle : vec4<f32>,
};
@vertex
fn vsProjectileVfx(in : ProjIn) -> ProjOut {
  var out : ProjOut;
  out.clipPos = u.viewProj * vec4<f32>(in.relPos, 1.0);
  out.alpha = in.alpha;
  out.uvStyle = in.uvStyle;
  return out;
}
@fragment
fn fsProjectileVfx(in : ProjOut) -> @location(0) vec4<f32> {
  let uCoord = clamp(in.uvStyle.x, 0.0, 1.0);
  let vCoord = clamp(in.uvStyle.y, 0.0, 1.0);
  let styleId = in.uvStyle.z;
  let detail = in.uvStyle.w;
  let edgeDist = abs(uCoord - 0.5) * 2.0;
  let dayFactor = smoothstep(-0.18, 0.25, normalize(u.sunDir.xyz).y);

  // Style 0: Player 30mm rapid-fire tapered light streak (ice-white tip -> HUD cyan tail + dark contrast rim)
  if (styleId < 0.5) {
    let taper = mix(0.14, 1.0, smoothstep(0.0, 0.84, vCoord)) * (1.0 - smoothstep(0.90, 1.0, vCoord) * 0.28);
    let core = 1.0 - smoothstep(0.0, max(taper * 0.52, 0.04), edgeDist);
    let body = 1.0 - smoothstep(0.0, max(taper * 0.92, 0.06), edgeDist);
    let halo = (1.0 - smoothstep(max(taper * 0.65, 0.05), min(taper + 0.32, 1.0), edgeDist)) * detail;
    let axial = pow(max(vCoord, 1e-4), 1.25) * (1.0 - smoothstep(0.95, 1.0, vCoord));
    let tipCol = mix(vec3<f32>(0.18, 0.90, 1.15), vec3<f32>(1.45, 1.58, 1.68), smoothstep(0.55, 0.95, vCoord));
    let col = mix(vec3<f32>(0.02, 0.055, 0.12), tipCol, clamp(body * 0.84 + core * 0.52, 0.0, 1.0));
    let alpha = clamp((body * 0.90 + halo * 0.52) * axial * in.alpha, 0.0, 0.94);
    if (alpha < 0.015) { discard; }
    return vec4<f32>(col * alpha, alpha);
  }

  // Style 1: Enemy AA flak dart (pale amber tip -> HUD signal-red tail + dark charcoal rim)
  if (styleId < 1.5) {
    let taper = mix(0.18, 1.0, smoothstep(0.0, 0.78, vCoord)) * (1.0 - smoothstep(0.88, 1.0, vCoord) * 0.25);
    let core = 1.0 - smoothstep(0.0, max(taper * 0.50, 0.05), edgeDist);
    let body = 1.0 - smoothstep(0.0, max(taper * 0.95, 0.07), edgeDist);
    let halo = (1.0 - smoothstep(max(taper * 0.62, 0.06), min(taper + 0.36, 1.0), edgeDist)) * detail;
    let axial = pow(max(vCoord, 1e-4), 1.05) * (1.0 - smoothstep(0.95, 1.0, vCoord));
    let tipCol = mix(vec3<f32>(1.12, 0.18, 0.14), vec3<f32>(1.56, 0.88, 0.42), smoothstep(0.58, 0.94, vCoord));
    let col = mix(vec3<f32>(0.07, 0.025, 0.025), tipCol, clamp(body * 0.80 + core * 0.58, 0.0, 1.0));
    let alpha = clamp((body * 0.90 + halo * 0.46) * axial * in.alpha, 0.0, 0.94);
    if (alpha < 0.015) { discard; }
    return vec4<f32>(col * alpha, alpha);
  }

  // Styles 2/3/4: Guided missile exhaust ribbons (high-contrast rimmed vapor smoke + restrained ignition neck)
  let isAgm = styleId > 2.5 && styleId < 3.5;
  let isEnemy = styleId > 3.5;
  var wisp = 1.0;
  if (detail > 0.5) {
    let waveA = 0.5 + 0.5 * sin(vCoord * 26.0 - u.camWorldPos.w * 8.5 + uCoord * 3.14159);
    let waveB = 0.5 + 0.5 * sin(vCoord * 15.0 - u.camWorldPos.w * 4.2 - uCoord * 2.2);
    wisp = 0.86 + 0.14 * (waveA * 0.6 + waveB * 0.4);
  }
  let neck = smoothstep(0.80, 0.97, vCoord);
  let inner = exp(-pow(edgeDist * select(2.35, 2.5, isEnemy), 2.0));
  let outerRim = (1.0 - smoothstep(0.45, 0.98, edgeDist)) * (0.55 + 0.45 * detail);
  let smokeLight = 0.42 + 0.58 * dayFactor;

  let smokeCore = select(
    select(vec3<f32>(0.82, 0.91, 0.98), vec3<f32>(0.88, 0.84, 0.76), isAgm) * smokeLight,
    vec3<f32>(0.32, 0.14, 0.13),
    isEnemy,
  );
  let smokeEdge = select(
    select(vec3<f32>(0.11, 0.16, 0.23), vec3<f32>(0.14, 0.12, 0.10), isAgm),
    vec3<f32>(0.06, 0.05, 0.06),
    isEnemy,
  );
  let neckCol = select(
    select(vec3<f32>(1.48, 1.68, 1.82), vec3<f32>(1.68, 1.18, 0.52), isAgm),
    vec3<f32>(1.58, 0.34, 0.20),
    isEnemy,
  );

  let skyContrast = select(0.64, 0.78, u.clipParams.w > 0.0);
  let baseTrail = mix(smokeEdge, smokeCore, clamp(inner * select(1.02, 0.78, isEnemy), 0.0, 1.0));
  let col = mix(baseTrail, neckCol, neck * inner);
  let axial = smoothstep(0.0, 0.10, vCoord) * (1.0 - smoothstep(0.985, 1.0, vCoord) * 0.2);
  let alpha = clamp((inner * 0.76 + outerRim * skyContrast + neck * inner * 0.32) * axial * wisp * in.alpha, 0.0, 0.90);
  if (alpha < 0.015) { discard; }
  return vec4<f32>(col * alpha, alpha);
}
