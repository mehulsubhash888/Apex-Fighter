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
@group(0) @binding(4) var detailTex : texture_2d<f32>;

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
  return mix(mix(t00, t10, fracPart.x), mix(t01, t11, fracPart.x), fracPart.y);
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

  let height = mix(fineSample.x, coarseSample.x, morph) - in.cellAndLevel.z * 0.14;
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

fn sampleEnv(dir : vec3<f32>) -> vec3<f32> {
  let d = normalize(dir);
  let theta = atan2(d.z, d.x);
  let uCoord = fract(theta / (2.0 * 3.14159265) + 1.0);
  let vCoord = clamp(0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.14159265, 0.01, 0.99);
  return textureSampleLevel(envTex, envSampler, vec2<f32>(uCoord, vCoord), 0.0).rgb * 4.0;
}

fn sampleDetailTriplanar(wp : vec3<f32>, nrm : vec3<f32>, scale : f32) -> vec4<f32> {
  let b = pow(max(abs(nrm), vec3<f32>(1e-4)), vec3<f32>(4.0));
  let bw = b / max(b.x + b.y + b.z, 1e-4);
  let tx = textureSampleLevel(detailTex, envSampler, wp.yz * scale, 0.0);
  let ty = textureSampleLevel(detailTex, envSampler, wp.xz * scale, 0.0);
  let tz = textureSampleLevel(detailTex, envSampler, wp.xy * scale, 0.0);
  return tx * bw.x + ty * bw.y + tz * bw.z;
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
  // Combine near crisp detail + far macro breakup to eliminate visible tiling.
  let dNear = sampleDetailTriplanar(in.worldPos, nrm, 0.014);
  let dFar = sampleDetailTriplanar(in.worldPos, nrm, 0.0028);
  let det = mix(dNear, dFar, smoothstep(500.0, 3200.0, in.dist));

  let wSand = (1.0 - smoothstep(14.0, 44.0, alt)) * (1.0 - smoothstep(0.28, 0.50, slopeRad));
  let wGrass = smoothstep(8.0, 40.0, alt) * (1.0 - smoothstep(185.0, 265.0, alt)) * (1.0 - smoothstep(0.32, 0.62, slopeRad));
  let wScree = smoothstep(0.30, 0.55, slopeRad) * (1.0 - smoothstep(0.75, 1.08, slopeRad)) * smoothstep(28.0, 105.0, alt);
  let wRock = smoothstep(0.50, 0.85, slopeRad) + 0.12 * smoothstep(120.0, 300.0, alt) + max(in.curvature * 0.18, 0.0);
  let wSnow = smoothstep(235.0, 300.0, alt + (det.r - 0.5) * 42.0) * (1.0 - smoothstep(0.52, 0.82, slopeRad));
  let wSum = max(wSand + wGrass + wScree + wRock + wSnow, 1e-4);

  let cSand = mix(vec3<f32>(0.44, 0.36, 0.23), vec3<f32>(0.58, 0.48, 0.32), det.b);
  let cGrass = mix(vec3<f32>(0.07, 0.16, 0.05), vec3<f32>(0.22, 0.30, 0.10), det.g);
  let cScree = mix(vec3<f32>(0.17, 0.15, 0.13), vec3<f32>(0.33, 0.30, 0.26), det.b);
  let cRock = mix(vec3<f32>(0.13, 0.12, 0.12), vec3<f32>(0.30, 0.27, 0.24), det.r);
  let cSnow = mix(vec3<f32>(0.72, 0.78, 0.88), vec3<f32>(0.95, 0.97, 1.0), det.a);

  var albedo = (cSand * wSand + cGrass * wGrass + cScree * wScree + cRock * wRock + cSnow * wSnow) / wSum;
  let bump = (det.r - 0.5) * 0.16 * (1.0 - smoothstep(1000.0, 3500.0, in.dist));
  var effNrm = normalize(nrm + vec3<f32>(bump, 0.0, -bump * 0.8));

  // Cool blue hemisphere sky fill so shadowed canyon slopes look alpine & crisp, never muddy black!
  let cavityAo = clamp(1.0 + in.curvature * 0.14, 0.80, 1.08);
  albedo *= cavityAo;

  // Animated alpine lake / ocean water with Fresnel sky reflection & wave sparkle.
  let isWater = step(alt, u.clipParams.w);
  if (isWater > 0.5) {
    let t = u.camWorldPos.w;
    let w1 = sin(in.worldPos.x * 0.075 + t * 1.4) * cos(in.worldPos.z * 0.065 + t * 1.1);
    let w2 = sin(in.worldPos.x * 0.14 - t * 1.8) * 0.5;
    effNrm = normalize(vec3<f32>((w1 + w2) * 0.08, 1.0, (w1 - w2) * 0.08));
    let foam = (1.0 - smoothstep(0.0, 4.0, abs(alt - u.clipParams.w))) * det.g;
    let deepWater = mix(vec3<f32>(0.015, 0.065, 0.14), vec3<f32>(0.04, 0.18, 0.25), smoothstep(-32.0, 0.0, alt));
    albedo = deepWater + vec3<f32>(0.45, 0.52, 0.58) * foam;
  }

  let ndotl = max(dot(effNrm, sunDir), 0.0);
  let sunCol = mix(vec3<f32>(1.45, 0.62, 0.26), vec3<f32>(2.55, 2.38, 2.12), smoothstep(0.0, 0.35, sunElev)) * dayFactor;
  // Brighter cool-blue ambient sky bounce lifts dark slopes dramatically.
  let skyHemisphere = mix(vec3<f32>(0.16, 0.21, 0.30), vec3<f32>(0.36, 0.46, 0.64), clamp(effNrm.y * 0.5 + 0.5, 0.0, 1.0)) * (0.25 + 0.75 * dayFactor);
  let iblIrr = sampleEnv(effNrm) * 0.42 + skyHemisphere * 0.85;
  let halfVec = normalize(sunDir + viewDir);
  let spec = pow(max(dot(effNrm, halfVec), 0.0), mix(24.0, 160.0, isWater)) * mix(0.03, 0.85, isWater) * dayFactor;
  let waterFresnel = pow(max(1.0 - dot(effNrm, viewDir), 0.0), 4.0) * isWater;
  let waterRefl = sampleEnv(reflect(-viewDir, effNrm)) * (0.18 + 0.65 * waterFresnel);

  var lit = albedo * (iblIrr + sunCol * ndotl) + sunCol * spec + waterRefl;

  // Rayleigh aerial perspective horizon haze.
  let fogDensity = 0.00013 * (0.7 + 0.3 * u.atmoParams.x);
  let fogAmount = 1.0 - exp(-in.dist * fogDensity);
  let hazeCol = sampleEnv(normalize(in.worldPos - u.camWorldPos.xyz));
  lit = mix(lit, hazeCol, clamp(fogAmount, 0.0, 0.88));
  return vec4<f32>(lit, 1.0);
}
