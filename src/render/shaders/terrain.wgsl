// Geometry Clipmaps + smooth Texture Splatting + Rayleigh aerial perspective + IBL ambient.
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
@group(0) @binding(1) var terrainField : texture_2d<f32>;
@group(0) @binding(2) var envTex : texture_2d<f32>;
@group(0) @binding(3) var envSampler : sampler;

struct VsIn {
  @location(0) cellAndLevel : vec4<f32>,
};

struct VsOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) normal : vec3<f32>,
  @location(2) curvature : f32,
  @location(3) dist : f32,
};

fn loadTerrainTexel(ix : i32, iz : i32, texSize : i32) -> vec4<f32> {
  let wx = ((ix % texSize) + texSize) % texSize;
  let wz = ((iz % texSize) + texSize) % texSize;
  return textureLoad(terrainField, vec2<i32>(wx, wz), 0);
}

fn sampleTerrainBilinear(worldXZ : vec2<f32>) -> vec4<f32> {
  let extent = max(u.terrainParams.z, 1.0);
  let texSizeF = max(u.terrainParams.w, 2.0);
  let texSize = i32(texSizeF);
  let uv = (worldXZ - u.terrainParams.xy) / extent;
  let wrapped = fract(uv);
  let fCoord = wrapped * (texSizeF - 1.0);
  let base = floor(fCoord);
  let fracPart = fCoord - base;
  let x0 = i32(base.x);
  let z0 = i32(base.y);
  let t00 = loadTerrainTexel(x0, z0, texSize);
  let t10 = loadTerrainTexel(x0 + 1, z0, texSize);
  let t01 = loadTerrainTexel(x0, z0 + 1, texSize);
  let t11 = loadTerrainTexel(x0 + 1, z0 + 1, texSize);
  let a = mix(t00, t10, fracPart.x);
  let b = mix(t01, t11, fracPart.x);
  return mix(a, b, fracPart.y);
}

@vertex
fn vsMain(in : VsIn) -> VsOut {
  let spacing = max(in.cellAndLevel.w, 0.5);
  let snapStep = 2.0 * spacing;
  let snappedCenter = round(u.camWorldPos.xz / snapStep) * snapStep;
  let worldXZ = snappedCenter + in.cellAndLevel.xy * spacing;

  let fineSample = sampleTerrainBilinear(worldXZ);
  let coarseGrid = round(worldXZ / snapStep) * snapStep;
  let coarseSample = sampleTerrainBilinear(coarseGrid);

  let halfExtent = max(u.clipParams.y * 0.5 * spacing, 1.0);
  let ringDist = max(abs(worldXZ.x - snappedCenter.x), abs(worldXZ.y - snappedCenter.y));
  let morph = smoothstep(halfExtent * 0.72, halfExtent * 0.96, ringDist);

  let height = mix(fineSample.x, coarseSample.x, morph) - in.cellAndLevel.z * 0.12;
  let nx = mix(fineSample.y, coarseSample.y, morph);
  let nz = mix(fineSample.z, coarseSample.z, morph);
  let ny = sqrt(max(1.0 - nx * nx - nz * nz, 0.04));
  let nrm = normalize(vec3<f32>(nx, ny, nz));

  let worldPos = vec3<f32>(worldXZ.x, height, worldXZ.y);
  let relPos = worldPos - u.camWorldPos.xyz;

  var out : VsOut;
  out.clipPos = u.viewProj * vec4<f32>(relPos, 1.0);
  out.worldPos = worldPos;
  out.normal = nrm;
  out.curvature = fineSample.w;
  out.dist = length(relPos);
  return out;
}

fn hash21(p : vec2<f32>) -> f32 {
  let q = fract(p * vec2<f32>(123.34, 456.21));
  let d = dot(q, q + 45.32);
  return fract((q.x + q.y) * d);
}

/** Smooth bilinear value noise (eliminates blocky nearest-neighbor terrain squares). */
fn smoothNoise2D(p : vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn smoothFbm2D(p : vec2<f32>) -> f32 {
  var sum = 0.0;
  var amp = 0.52;
  var q = p;
  for (var i = 0; i < 3; i = i + 1) {
    sum += smoothNoise2D(q) * amp;
    q = q * 2.07 + vec2<f32>(17.3, 9.2);
    amp *= 0.48;
  }
  return sum;
}

fn triplanarDetail(wp : vec3<f32>, nrm : vec3<f32>, scale : f32) -> f32 {
  let blend = pow(max(abs(nrm), vec3<f32>(1e-4)), vec3<f32>(4.0));
  let bNorm = blend / max(blend.x + blend.y + blend.z, 1e-4);
  let nx = smoothFbm2D(wp.yz * scale);
  let ny = smoothFbm2D(wp.xz * scale);
  let nz = smoothFbm2D(wp.xy * scale);
  return nx * bNorm.x + ny * bNorm.y + nz * bNorm.z;
}

fn sampleEnv(dir : vec3<f32>) -> vec3<f32> {
  let d = normalize(dir);
  let theta = atan2(d.z, d.x);
  let uCoord = fract(theta / (2.0 * 3.14159265) + 1.0);
  let vCoord = clamp(0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.14159265, 0.01, 0.99);
  return textureSampleLevel(envTex, envSampler, vec2<f32>(uCoord, vCoord), 0.0).rgb * 4.0;
}

@fragment
fn fsMain(in : VsOut) -> @location(0) vec4<f32> {
  let nrm = normalize(in.normal);
  let sunDir = normalize(u.sunDir.xyz);
  let viewDir = normalize(u.camWorldPos.xyz - in.worldPos);
  let sunElev = clamp(sunDir.y, -1.0, 1.0);
  let dayFactor = smoothstep(-0.15, 0.25, sunElev);

  let alt = in.worldPos.y;
  let slopeRad = acos(clamp(nrm.y, 0.0, 1.0));
  let macroVar = smoothFbm2D(in.worldPos.xz * 0.008);
  let microVar = triplanarDetail(in.worldPos, nrm, 0.045);
  let strata = 0.5 + 0.5 * sin(alt * 0.22 + macroVar * 3.5);

  let wSand = (1.0 - smoothstep(14.0, 44.0, alt)) * (1.0 - smoothstep(0.28, 0.50, slopeRad));
  let wGrass = smoothstep(8.0, 42.0, alt) * (1.0 - smoothstep(170.0, 255.0, alt)) * (1.0 - smoothstep(0.32, 0.62, slopeRad));
  let wScree = smoothstep(0.32, 0.56, slopeRad) * (1.0 - smoothstep(0.75, 1.08, slopeRad)) * smoothstep(32.0, 110.0, alt);
  let wRock = smoothstep(0.52, 0.86, slopeRad) + 0.09 * smoothstep(130.0, 310.0, alt) + max(in.curvature * 0.16, 0.0);
  let wSnow = smoothstep(235.0, 305.0, alt + (macroVar - 0.5) * 38.0) * (1.0 - smoothstep(0.52, 0.82, slopeRad));
  let wSum = max(wSand + wGrass + wScree + wRock + wSnow, 1e-4);

  let cSand = mix(vec3<f32>(0.42, 0.35, 0.24), vec3<f32>(0.54, 0.45, 0.31), microVar);
  let cGrass = mix(vec3<f32>(0.09, 0.19, 0.07), vec3<f32>(0.21, 0.29, 0.12), macroVar * 0.7 + microVar * 0.3);
  let cScree = mix(vec3<f32>(0.18, 0.17, 0.15), vec3<f32>(0.30, 0.28, 0.25), microVar);
  let cRock = mix(vec3<f32>(0.12, 0.12, 0.13), vec3<f32>(0.27, 0.24, 0.21), strata * 0.5 + microVar * 0.5);
  let cSnow = mix(vec3<f32>(0.68, 0.74, 0.84), vec3<f32>(0.88, 0.91, 0.95), microVar);

  var albedo = (cSand * wSand + cGrass * wGrass + cScree * wScree + cRock * wRock + cSnow * wSnow) / wSum;
  // Subtle ambient occlusion in eroded valley channels.
  let cavityAo = clamp(1.0 + in.curvature * 0.18, 0.72, 1.08);
  albedo *= cavityAo;

  let isWater = step(alt, u.clipParams.w);
  let shoreFoam = (1.0 - smoothstep(0.0, 4.5, abs(alt - u.clipParams.w))) * isWater * smoothFbm2D(in.worldPos.xz * 0.08);
  let waterCol = mix(vec3<f32>(0.02, 0.07, 0.15), vec3<f32>(0.05, 0.16, 0.24), smoothstep(-30.0, 0.0, alt)) + vec3<f32>(0.42, 0.48, 0.52) * shoreFoam;
  let effNrm = normalize(mix(nrm, vec3<f32>(0.0, 1.0, 0.0), isWater));
  albedo = mix(albedo, waterCol, isWater * 0.92);

  let ndotl = max(dot(effNrm, sunDir), 0.0);
  let sunCol = mix(vec3<f32>(1.25, 0.54, 0.22), vec3<f32>(2.5, 2.32, 2.05), smoothstep(0.0, 0.35, sunElev)) * dayFactor;
  let iblIrr = sampleEnv(effNrm) * 0.52;
  let halfVec = normalize(sunDir + viewDir);
  let spec = pow(max(dot(effNrm, halfVec), 0.0), mix(18.0, 140.0, isWater)) * mix(0.03, 0.65, isWater) * dayFactor;
  let waterRefl = sampleEnv(reflect(-viewDir, effNrm)) * isWater * 0.38;

  var lit = albedo * (iblIrr + sunCol * ndotl) + sunCol * spec + waterRefl;

  // Rayleigh aerial perspective haze fading cleanly into the sky dome.
  let fogDensity = 0.00014 * (0.7 + 0.3 * u.atmoParams.x);
  let fogAmount = 1.0 - exp(-in.dist * fogDensity);
  let hazeCol = sampleEnv(normalize(in.worldPos - u.camWorldPos.xyz));
  lit = mix(lit, hazeCol, clamp(fogAmount, 0.0, 0.90));
  return vec4<f32>(lit, 1.0);
}
