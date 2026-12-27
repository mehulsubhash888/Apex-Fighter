// Geometry Clipmaps + Texture Splatting + Rayleigh aerial perspective + IBL ambient.
struct SceneUniforms {
  viewProj : mat4x4<f32>,
  camWorldPos : vec4<f32>,   // xyz = world cam meters, w = simTimeSec
  sunDir : vec4<f32>,        // xyz = normalized toward sun, w = timeOfDayHours
  atmoParams : vec4<f32>,    // x = turbidity, y = humidity, z = aspect, w = shaftSteps
  camQuat : vec4<f32>,       // camera world quaternion
  terrainParams : vec4<f32>, // x = originX, y = originZ, z = extentMeters, w = texSize
  sunScreen : vec4<f32>,     // x = ndcX, y = ndcY, z = inFront01, w = exposure
  vfxParams : vec4<f32>,     // x = shockInt, y = shockFreq, z = vaporInt, w = vortexInt
  clipParams : vec4<f32>,    // x = ringCount, y = gridN, z = baseSpacing, w = waterLevel
};

@group(0) @binding(0) var<uniform> u : SceneUniforms;
@group(0) @binding(1) var terrainField : texture_2d<f32>;
@group(0) @binding(2) var envTex : texture_2d<f32>;
@group(0) @binding(3) var envSampler : sampler;

struct VsIn {
  @location(0) cellAndLevel : vec4<f32>, // xy = integer grid cell [-N/2..N/2], z = level, w = spacing
};

struct VsOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) normal : vec3<f32>,
  @location(2) curvature : f32,
  @location(3) dist : f32,
};

fn loadTerrainTexel(ix : i32, iz : i32, texSize : i32) -> vec4<f32> {
  // Tile seamlessly with modulo wrap so supersonic flights stay over continuous terrain.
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
  // Snap ring center to coarse grid spacing so vertices never swim during movement.
  let snappedCenter = round(u.camWorldPos.xz / snapStep) * snapStep;
  let worldXZ = snappedCenter + in.cellAndLevel.xy * spacing;

  let fineSample = sampleTerrainBilinear(worldXZ);
  let coarseGrid = round(worldXZ / snapStep) * snapStep;
  let coarseSample = sampleTerrainBilinear(coarseGrid);

  let halfExtent = max(u.clipParams.y * 0.5 * spacing, 1.0);
  let ringDist = max(abs(worldXZ.x - snappedCenter.x), abs(worldXZ.y - snappedCenter.y));
  let morph = smoothstep(halfExtent * 0.72, halfExtent * 0.96, ringDist);

  let height = mix(fineSample.x, coarseSample.x, morph);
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

fn triplanarNoise(wp : vec3<f32>, nrm : vec3<f32>, scale : f32) -> f32 {
  let blend = pow(max(abs(nrm), vec3<f32>(1e-4)), vec3<f32>(4.0));
  let bNorm = blend / max(blend.x + blend.y + blend.z, 1e-4);
  let nx = hash21(floor(wp.yz * scale));
  let ny = hash21(floor(wp.xz * scale));
  let nz = hash21(floor(wp.xy * scale));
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
  let detail = triplanarNoise(in.worldPos, nrm, 0.08) * 0.14 - 0.07;

  // Texture Splatting weights driven by altitude, slope, and curvature (normalized to 1.0).
  let wSand = (1.0 - smoothstep(18.0, 52.0, alt)) * (1.0 - smoothstep(0.28, 0.50, slopeRad));
  let wGrass = smoothstep(10.0, 48.0, alt) * (1.0 - smoothstep(180.0, 265.0, alt)) * (1.0 - smoothstep(0.35, 0.65, slopeRad));
  let wScree = smoothstep(0.35, 0.58, slopeRad) * (1.0 - smoothstep(0.75, 1.05, slopeRad)) * smoothstep(40.0, 120.0, alt);
  let wRock = smoothstep(0.55, 0.88, slopeRad) + 0.08 * smoothstep(140.0, 320.0, alt) + max(in.curvature * 0.15, 0.0);
  let wSnow = smoothstep(255.0, 340.0, alt) * (1.0 - smoothstep(0.50, 0.80, slopeRad));
  let wSum = max(wSand + wGrass + wScree + wRock + wSnow, 1e-4);

  let cSand = vec3<f32>(0.48, 0.41, 0.29);
  let cGrass = vec3<f32>(0.14, 0.24, 0.11);
  let cScree = vec3<f32>(0.24, 0.23, 0.21);
  let cRock = vec3<f32>(0.19, 0.18, 0.17);
  let cSnow = vec3<f32>(0.78, 0.82, 0.88);

  var albedo = (cSand * wSand + cGrass * wGrass + cScree * wScree + cRock * wRock + cSnow * wSnow) / wSum;
  albedo = clamp(albedo + vec3<f32>(detail * 0.6), vec3<f32>(0.02), vec3<f32>(0.95));

  // Water tint below waterLevelMeters for coastal basins.
  let isWater = step(alt, u.clipParams.w);
  let waterCol = vec3<f32>(0.03, 0.09, 0.16);
  let effNrm = normalize(mix(nrm, vec3<f32>(0.0, 1.0, 0.0), isWater));
  albedo = mix(albedo, waterCol, isWater * 0.82);

  let ndotl = max(dot(effNrm, sunDir), 0.0);
  let sunCol = mix(vec3<f32>(1.1, 0.5, 0.25), vec3<f32>(2.4, 2.25, 2.0), smoothstep(0.0, 0.35, sunElev)) * dayFactor;
  let iblIrr = sampleEnv(effNrm) * 0.55;
  let halfVec = normalize(sunDir + viewDir);
  let spec = pow(max(dot(effNrm, halfVec), 0.0), mix(18.0, 96.0, isWater)) * mix(0.04, 0.45, isWater) * dayFactor;

  var lit = albedo * (iblIrr + sunCol * ndotl) + sunCol * spec;

  // Rayleigh aerial perspective haze driven by distance and humidity/turbidity.
  let fogDensity = 0.00018 * (0.7 + 0.3 * u.atmoParams.x);
  let fogAmount = 1.0 - exp(-in.dist * fogDensity);
  let hazeDir = normalize(in.worldPos - u.camWorldPos.xyz);
  let hazeCol = sampleEnv(hazeDir);
  lit = mix(lit, hazeCol, clamp(fogAmount, 0.0, 0.88));
  return vec4<f32>(lit, 1.0);
}
