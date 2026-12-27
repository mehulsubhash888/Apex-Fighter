struct SceneUniforms {
  viewProj : mat4x4<f32>,
  shadowViewProj : mat4x4<f32>,
  camWorldPos : vec4<f32>,   // xyz = world cam meters, w = simTimeSec
  sunDir : vec4<f32>,        // xyz = normalized toward sun, w = timeOfDayHours
  atmoParams : vec4<f32>,    // x = turbidity, y = humidity, z = aspect, w = shaftSteps
  camQuat : vec4<f32>,       // camera world quaternion
  terrainParams : vec4<f32>, // x = originX, y = originZ, z = extentMeters, w = texSize
  sunScreen : vec4<f32>,     // x = ndcX, y = ndcY, z = inFront01, w = exposure
  clipParams : vec4<f32>,    // x = ringCount, y = gridN, z = baseSpacing, w = waterLevel
};

@group(0) @binding(0) var<uniform> u : SceneUniforms;
@group(0) @binding(1) var terrainField : texture_2d<f32>;
@group(0) @binding(2) var envTex : texture_2d<f32>;
@group(0) @binding(3) var envSampler : sampler;
@group(0) @binding(4) var detailTex : texture_2d<f32>;
@group(0) @binding(5) var shadowMap : texture_depth_2d;

struct VsIn {
  @location(0) cellAndLevel : vec4<f32>,
};

struct VsOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) normal : vec3<f32>,
  @location(2) curvature : f32,
  @location(3) dist : f32,
  @location(4) rawAlt : f32,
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

fn sampleClipVertex(in : VsIn) -> vec4<f32> {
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
  let height = mix(fineSample.x, coarseSample.x, morph) - in.cellAndLevel.z * 0.16;
  return vec4<f32>(worldXZ.x, height, worldXZ.y, morph);
}

@vertex
fn vsShadow(in : VsIn) -> @builtin(position) vec4<f32> {
  let wp = sampleClipVertex(in);
  let y = select(wp.y, max(wp.y, u.clipParams.w), u.clipParams.w > 0.0);
  return u.shadowViewProj * vec4<f32>(wp.x - u.camWorldPos.x, y - u.camWorldPos.y, wp.z - u.camWorldPos.z, 1.0);
}

@vertex
fn vsMain(in : VsIn) -> VsOut {
  let wpM = sampleClipVertex(in);
  let worldXZ = wpM.xz;
  let fineSample = sampleTerrainBilinear(worldXZ);
  let spacing = max(in.cellAndLevel.w, 0.5);
  let coarseSample = sampleTerrainBilinear(round(worldXZ / (2.0 * spacing)) * (2.0 * spacing));
  let nx = mix(fineSample.y, coarseSample.y, wpM.w);
  let nz = mix(fineSample.z, coarseSample.z, wpM.w);
  let ny = sqrt(max(1.0 - nx * nx - nz * nz, 0.04));
  let waterLevel = u.clipParams.w;
  let clampedY = select(wpM.y, max(wpM.y, waterLevel), waterLevel > 0.0);
  let worldPos = vec3<f32>(wpM.x, clampedY, wpM.z);
  let relPos = worldPos - u.camWorldPos.xyz;

  var out : VsOut;
  out.clipPos = u.viewProj * vec4<f32>(relPos, 1.0);
  out.worldPos = worldPos;
  out.normal = normalize(vec3<f32>(nx, ny, nz));
  out.curvature = fineSample.w;
  out.dist = length(relPos);
  out.rawAlt = wpM.y;
  return out;
}

fn sampleShadowPcf(relPos : vec3<f32>, ndotl : f32) -> f32 {
  let lc = u.shadowViewProj * vec4<f32>(relPos, 1.0);
  if (lc.w <= 0.001) { return 1.0; }
  let ndc = lc.xyz / lc.w;
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99 || ndc.z < 0.0 || ndc.z > 1.0) {
    return 1.0;
  }
  let dims = vec2<f32>(textureDimensions(shadowMap));
  let bias = max(0.0028 * (1.0 - ndotl), 0.0007);
  var lit = 0.0;
  for (var dy = -1; dy <= 1; dy = dy + 1) {
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      let px = vec2<i32>(clamp(uv * dims + vec2<f32>(f32(dx), f32(dy)), vec2<f32>(0.0), dims - vec2<f32>(1.0)));
      let depth = textureLoad(shadowMap, px, 0);
      lit += select(0.0, 1.0, ndc.z - bias <= depth);
    }
  }
  return lit / 9.0;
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
  let relPos = in.worldPos - u.camWorldPos.xyz;
  let viewDir = normalize(-relPos);
  let sunElev = clamp(sunDir.y, -1.0, 1.0);
  let dayFactor = smoothstep(-0.15, 0.22, sunElev);
  let goldenFactor = smoothstep(-0.08, 0.14, sunElev) * (1.0 - smoothstep(0.28, 0.62, sunElev));
  let waterLevel = u.clipParams.w;
  let t = u.camWorldPos.w;

  // ---------- Ocean Strike Mode: Shimmering Cerulean Sea + Volcanic Archipelago ----------
  if (waterLevel > 0.0) {
    let skyHorizon = vec3<f32>(0.48, 0.72, 1.02) * dayFactor;
    let skyZenith = vec3<f32>(0.04, 0.22, 0.78) * dayFactor;
    let fogDist = 1.0 - exp(-max(in.dist - 680.0, 0.0) * 0.00014);

    if (in.rawAlt <= waterLevel + 0.4) {
      let depth = max(waterLevel - in.rawAlt, 0.0);
      let xz = in.worldPos.xz;
      let d1 = textureSampleLevel(detailTex, envSampler, xz * 0.011 + vec2<f32>(t * 0.016, t * 0.010), 0.0);
      let d2 = textureSampleLevel(detailTex, envSampler, xz * 0.028 + vec2<f32>(-t * 0.022, t * 0.014), 0.0);
      let d3 = textureSampleLevel(detailTex, envSampler, xz * 0.0028 + vec2<f32>(t * 0.005, -t * 0.004), 0.0);
      let waveFade = 1.0 - smoothstep(1400.0, 4800.0, in.dist);
      let wX = ((d1.r - 0.5) * 0.16 + (d2.g - 0.5) * 0.12 + (d3.b - 0.5) * 0.09) * (0.28 + 0.72 * waveFade);
      let wZ = ((d1.g - 0.5) * 0.16 + (d2.r - 0.5) * 0.12 - (d3.r - 0.5) * 0.09) * (0.28 + 0.72 * waveFade);
      let swell = sin(xz.x * 0.032 + xz.y * 0.022 + t * 1.25) * 0.03 * waveFade;
      let wNrm = normalize(vec3<f32>(wX + swell, 1.0, wZ - swell * 0.7));

      let ndotv = clamp(dot(wNrm, viewDir), 0.001, 1.0);
      let fresnel = 0.04 + 0.96 * pow(max(1.0 - ndotv, 0.0), 4.2);
      let shallow = 1.0 - smoothstep(0.0, 18.0, depth);
      let deepCol = vec3<f32>(0.005, 0.052, 0.21);
      let midCol = vec3<f32>(0.010, 0.135, 0.36);
      let shallowCol = vec3<f32>(0.025, 0.36, 0.48);
      var waterBase = mix(deepCol, midCol, smoothstep(0.0, 0.65, d3.r) * 0.55 + 0.22);
      waterBase = mix(waterBase, shallowCol, shallow * 0.85);

      let reflDir = reflect(-viewDir, wNrm);
      let skyRefl = mix(skyHorizon, skyZenith, clamp(reflDir.y * 1.8, 0.0, 1.0));
      var col = mix(waterBase * (0.58 + 0.82 * max(dot(wNrm, sunDir), 0.0)), skyRefl * 0.68, fresnel * 0.44);

      // Crisp diamond sun glitter sparkles over deep blue waves!
      let hVec = normalize(sunDir + viewDir);
      let ndoth = max(dot(wNrm, hVec), 0.0);
      col += vec3<f32>(2.8, 2.9, 3.0) * pow(ndoth, 520.0) * 1.65 * dayFactor;
      col += vec3<f32>(0.55, 0.72, 0.95) * pow(ndoth, 48.0) * 0.22 * dayFactor;

      // Subtle whitecaps + animated shoreline surf foam around volcanic islands.
      let cap = smoothstep(0.80, 0.95, d1.r * 0.6 + d2.b * 0.4) * waveFade * 0.22;
      let surfPulse = 0.55 + 0.45 * sin(depth * 0.85 - t * 2.8 + d1.g * 4.0);
      let shoreFoam = (1.0 - smoothstep(0.0, 9.0, depth)) * surfPulse * 0.88;
      col = mix(col, vec3<f32>(0.88, 0.95, 1.0) * dayFactor, clamp(cap + shoreFoam, 0.0, 0.90));

      let shadow = sampleShadowPcf(relPos, max(dot(wNrm, sunDir), 0.0));
      col *= mix(0.62, 1.0, shadow);
      return vec4<f32>(mix(col, skyHorizon, clamp(fogDist, 0.0, 0.86)), 1.0);
    }

    // Volcanic rocky archipelago islands rising above waterLevel.
    let altI = in.rawAlt - waterLevel;
    let slopeI = acos(clamp(nrm.y, 0.0, 1.0));
    let dNear = sampleDetailTriplanar(in.worldPos, nrm, 0.022);
    let dFar = sampleDetailTriplanar(in.worldPos, nrm, 0.004);
    let det = mix(dNear, dFar, smoothstep(420.0, 2200.0, in.dist));
    let wSand = (1.0 - smoothstep(2.0, 12.0, altI)) * (1.0 - smoothstep(0.30, 0.52, slopeI));
    let wFlora = smoothstep(6.0, 20.0, altI) * (1.0 - smoothstep(130.0, 210.0, altI)) * (1.0 - smoothstep(0.34, 0.64, slopeI));
    let wBasalt = smoothstep(0.36, 0.68, slopeI) + smoothstep(115.0, 230.0, altI) * 0.5;
    let wSumI = max(wSand + wFlora + wBasalt, 1e-4);
    let cSand = mix(vec3<f32>(0.42, 0.38, 0.27), vec3<f32>(0.58, 0.52, 0.38), det.b);
    let cFlora = mix(vec3<f32>(0.05, 0.13, 0.03), vec3<f32>(0.15, 0.23, 0.07), det.g);
    let cBasalt = mix(vec3<f32>(0.07, 0.07, 0.08), vec3<f32>(0.19, 0.17, 0.15), det.r);
    let albedoI = (cSand * wSand + cFlora * wFlora + cBasalt * wBasalt) / wSumI;
    let ndotlI = max(dot(nrm, sunDir), 0.0);
    let shadowI = sampleShadowPcf(relPos, ndotlI);
    let litI = albedoI * (vec3<f32>(0.12, 0.18, 0.28) + vec3<f32>(2.15, 2.08, 1.95) * ndotlI * shadowI * dayFactor);
    return vec4<f32>(mix(litI, skyHorizon, clamp(fogDist, 0.0, 0.84)), 1.0);
  }

  // ---------- Sunset Canyon Mode: Golden-Hour Alpine Valley ----------
  let alt = in.worldPos.y;
  let slopeRad = acos(clamp(nrm.y, 0.0, 1.0));
  let dNear = sampleDetailTriplanar(in.worldPos, nrm, 0.018);
  let dFar = sampleDetailTriplanar(in.worldPos, nrm, 0.0032);
  let det = mix(dNear, dFar, smoothstep(420.0, 2600.0, in.dist));

  // Rich alpine biomes: sunlit meadow floor -> dark scree -> towering jagged granite -> sunlit snow peaks.
  let wGrass = (1.0 - smoothstep(210.0, 350.0, alt)) * (1.0 - smoothstep(0.32, 0.58, slopeRad));
  let wScree = smoothstep(0.28, 0.52, slopeRad) * (1.0 - smoothstep(0.76, 1.10, slopeRad)) * smoothstep(105.0, 220.0, alt);
  let wRock = smoothstep(0.46, 0.80, slopeRad) + 0.18 * smoothstep(260.0, 560.0, alt) + max(in.curvature * 0.20, 0.0);
  let wSnow = smoothstep(560.0, 720.0, alt + (det.g - 0.5) * 90.0) * (1.0 - smoothstep(0.46, 0.78, slopeRad));
  let wSum = max(wGrass + wScree + wRock + wSnow, 1e-4);

  let cGrass = mix(vec3<f32>(0.09, 0.17, 0.04), vec3<f32>(0.29, 0.34, 0.10), det.g);
  let cScree = mix(vec3<f32>(0.16, 0.14, 0.12), vec3<f32>(0.31, 0.27, 0.22), det.b);
  let cRock = mix(vec3<f32>(0.11, 0.10, 0.10), vec3<f32>(0.26, 0.22, 0.19), det.r);
  let cSnow = mix(vec3<f32>(0.72, 0.78, 0.88), vec3<f32>(0.98, 0.96, 0.94), det.a);

  var albedo = (cGrass * wGrass + cScree * wScree + cRock * wRock + cSnow * wSnow) / wSum;
  let bump = (det.r - 0.5) * 0.22 * (1.0 - smoothstep(900.0, 3200.0, in.dist));
  let effNrm = normalize(nrm + vec3<f32>(bump, 0.0, -bump * 0.75));
  albedo *= clamp(1.0 + in.curvature * 0.16, 0.78, 1.12);

  let ndotl = max(dot(effNrm, sunDir), 0.0);
  let shadow = sampleShadowPcf(relPos, ndotl);
  let sunCol = mix(vec3<f32>(2.55, 1.48, 0.58), vec3<f32>(2.95, 2.42, 1.88), smoothstep(0.08, 0.42, sunElev)) * dayFactor;
  // Crisp high-contrast cool slate-indigo mountain shadows vs vivid golden sunlit meadows!
  let shadowTint = mix(vec3<f32>(0.05, 0.08, 0.14), vec3<f32>(0.11, 0.16, 0.26), clamp(effNrm.y * 0.5 + 0.5, 0.0, 1.0)) * (0.25 + 0.75 * dayFactor);
  let lit = albedo * (shadowTint * 0.92 + sunCol * ndotl * shadow * 1.25);

  // Height-exponential golden-hour valley mist kept crisp in foreground, blazing amber in distance!
  let cosTheta = max(dot(normalize(relPos), sunDir), 0.0);
  let valleyFactor = exp(-max(alt - 80.0, 0.0) * 0.0024);
  let fogDist = 1.0 - exp(-max(in.dist - 220.0, 0.0) * (0.00014 + 0.00022 * valleyFactor));
  let goldenMist = mix(vec3<f32>(0.36, 0.46, 0.62), vec3<f32>(1.52, 0.98, 0.42), clamp(goldenFactor * 0.85 + pow(cosTheta, 4.0) * 0.68, 0.0, 1.0)) * dayFactor;
  let farSunGlow = vec3<f32>(2.6, 1.68, 0.78) * pow(cosTheta, 8.0) * dayFactor * smoothstep(320.0, 2000.0, in.dist);
  let outColor = mix(lit, goldenMist + farSunGlow * 0.62, clamp(fogDist, 0.0, 0.92));
  return vec4<f32>(outColor, 1.0);
}
