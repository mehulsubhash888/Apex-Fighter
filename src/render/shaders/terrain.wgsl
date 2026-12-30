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
  postParams : vec4<f32>,    // x = bloomEnabled, y = shaftStrength, z = isOcean, w = interiorParallax
};

@group(0) @binding(0) var<uniform> u : SceneUniforms;
@group(0) @binding(1) var terrainField : texture_2d<f32>;
@group(0) @binding(2) var normalTex : texture_2d<f32>;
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

fn sampleDetailTriplanar(wp : vec3<f32>, nrm : vec3<f32>, scale : f32) -> vec4<f32> {
  let b = pow(max(abs(nrm), vec3<f32>(1e-4)), vec3<f32>(4.0));
  let bw = b / max(b.x + b.y + b.z, 1e-4);
  let tx = textureSampleLevel(detailTex, envSampler, wp.yz * scale, 0.0);
  let ty = textureSampleLevel(detailTex, envSampler, wp.xz * scale, 0.0);
  let tz = textureSampleLevel(detailTex, envSampler, wp.xy * scale, 0.0);
  return tx * bw.x + ty * bw.y + tz * bw.z;
}

fn sampleNormalAoTriplanar(wp : vec3<f32>, nrm : vec3<f32>, scale : f32) -> vec4<f32> {
  // Whiteout triplanar normal blend: maps each projection's tangent slope cleanly to world XYZ
  // so steep vertical granite cliffs preserve physically oriented micro-facets!
  let b = pow(max(abs(nrm), vec3<f32>(1e-4)), vec3<f32>(4.0));
  let bw = b / max(b.x + b.y + b.z, 1e-4);
  let tx = textureSampleLevel(normalTex, envSampler, wp.yz * scale, 0.0);
  let ty = textureSampleLevel(normalTex, envSampler, wp.xz * scale, 0.0);
  let tz = textureSampleLevel(normalTex, envSampler, wp.xy * scale, 0.0);
  let sx = vec2<f32>(tx.r - 0.5, tx.g - 0.5) * 2.0;
  let sy = vec2<f32>(ty.r - 0.5, ty.g - 0.5) * 2.0;
  let sz = vec2<f32>(tz.r - 0.5, tz.g - 0.5) * 2.0;
  let wx = vec3<f32>(0.0, sx.y, sx.x) * bw.x;
  let wy = vec3<f32>(sy.x, 0.0, sy.y) * bw.y;
  let wz = vec3<f32>(sz.x, sz.y, 0.0) * bw.z;
  let pert = wx + wy + wz;
  let ao = tx.b * bw.x + ty.b * bw.y + tz.b * bw.z;
  let rough = tx.a * bw.x + ty.a * bw.y + tz.a * bw.z;
  return vec4<f32>(pert, ao * 0.85 + rough * 0.15);
}

fn perturbTriplanarNormal(wp : vec3<f32>, nrm : vec3<f32>, scale : f32, strength : f32) -> vec4<f32> {
  let b = pow(max(abs(nrm), vec3<f32>(1e-4)), vec3<f32>(4.0));
  let bw = b / max(b.x + b.y + b.z, 1e-4);
  let tx = textureSampleLevel(normalTex, envSampler, wp.yz * scale, 0.0);
  let ty = textureSampleLevel(normalTex, envSampler, wp.xz * scale, 0.0);
  let tz = textureSampleLevel(normalTex, envSampler, wp.xy * scale, 0.0);
  let sx = vec2<f32>(tx.r - 0.5, tx.g - 0.5) * strength;
  let sy = vec2<f32>(ty.r - 0.5, ty.g - 0.5) * strength;
  let sz = vec2<f32>(tz.r - 0.5, tz.g - 0.5) * strength;
  let pert = vec3<f32>(0.0, sx.y, sx.x) * bw.x + vec3<f32>(sy.x, 0.0, sy.y) * bw.y + vec3<f32>(sz.x, sz.y, 0.0) * bw.z;
  let ao = tx.b * bw.x + ty.b * bw.y + tz.b * bw.z;
  let rough = tx.a * bw.x + ty.a * bw.y + tz.a * bw.z;
  return vec4<f32>(normalize(nrm + pert), ao + rough * 0.0);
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

  // ---------- Ocean Strike Mode: Multi-Scale Normal-Mapped Sea + Beer-Lambert Shallows ----------
  let styleId = i32(round(u.postParams.z));
  if (waterLevel > 0.0) {
    var skyHorizon = vec3<f32>(0.48, 0.72, 1.02) * dayFactor;
    var skyZenith = vec3<f32>(0.04, 0.22, 0.78) * dayFactor;
    var deepCol = vec3<f32>(0.004, 0.044, 0.18);
    var midCol = vec3<f32>(0.010, 0.14, 0.36);
    var shallowCol = vec3<f32>(0.03, 0.44, 0.50);
    var glintTint = vec3<f32>(3.0, 3.05, 3.1);
    if (styleId == 1) {
      skyHorizon = vec3<f32>(0.64, 0.84, 1.08) * dayFactor;
      skyZenith = vec3<f32>(0.04, 0.26, 0.84) * dayFactor;
      shallowCol = vec3<f32>(0.06, 0.48, 0.56);
    } else if (styleId == 2) {
      skyHorizon = vec3<f32>(0.42, 0.90, 1.02) * dayFactor;
      skyZenith = vec3<f32>(0.02, 0.32, 0.80) * dayFactor;
      deepCol = vec3<f32>(0.006, 0.08, 0.24);
      midCol = vec3<f32>(0.015, 0.28, 0.44);
      shallowCol = vec3<f32>(0.05, 0.72, 0.66);
    } else if (styleId == 4) {
      skyHorizon = vec3<f32>(1.04, 0.76, 0.48) * dayFactor;
      skyZenith = vec3<f32>(0.02, 0.11, 0.44) * dayFactor;
      deepCol = vec3<f32>(0.002, 0.022, 0.12);
      midCol = vec3<f32>(0.006, 0.07, 0.24);
      shallowCol = vec3<f32>(0.02, 0.24, 0.38);
      glintTint = vec3<f32>(3.8, 2.55, 1.35);
    }
    let fogDist = 1.0 - exp(-max(in.dist - 700.0, 0.0) * 0.000135);

    if (in.rawAlt <= waterLevel + 0.4) {
      let depth = max(waterLevel - in.rawAlt, 0.0);
      let xz = in.worldPos.xz;
      let rotUv = vec2<f32>(xz.x * 0.78 - xz.y * 0.62, xz.x * 0.62 + xz.y * 0.78);
      // 3 opposing drifting normal-map octaves prevent repeating wave wallpaper!
      let n1 = textureSampleLevel(normalTex, envSampler, xz * 0.012 + vec2<f32>(t * 0.016, t * 0.011), 0.0);
      let n2 = textureSampleLevel(normalTex, envSampler, rotUv * 0.029 + vec2<f32>(-t * 0.021, t * 0.014), 0.0);
      let n3 = textureSampleLevel(normalTex, envSampler, xz * 0.0031 + vec2<f32>(t * 0.006, -t * 0.005), 0.0);
      let d1 = textureSampleLevel(detailTex, envSampler, xz * 0.014 + vec2<f32>(t * 0.012, -t * 0.008), 0.0);
      let waveFade = 1.0 - smoothstep(1400.0, 4800.0, in.dist);
      let nxW = ((n1.r - 0.5) * 0.24 + (n2.r - 0.5) * 0.16 + (n3.r - 0.5) * 0.14) * (0.28 + 0.72 * waveFade);
      let nzW = ((n1.g - 0.5) * 0.24 + (n2.g - 0.5) * 0.16 + (n3.g - 0.5) * 0.14) * (0.28 + 0.72 * waveFade);
      let swell = sin(xz.x * 0.032 + xz.y * 0.022 + t * 1.25) * 0.03 * waveFade;
      let wNrm = normalize(vec3<f32>(nxW + swell, 1.0, nzW - swell * 0.7));

      let ndotv = clamp(dot(wNrm, viewDir), 0.001, 1.0);
      let fresnel = 0.04 + 0.96 * pow(max(1.0 - ndotv, 0.0), 4.2);
      // Beer-Lambert depth tint: crystal aquamarine shallows -> deep emerald-teal -> sapphire-navy sea!
      let absorb = exp(-depth * vec3<f32>(0.24, 0.085, 0.042));
      var waterBase = mix(deepCol, midCol, smoothstep(0.0, 0.65, n3.b) * 0.6 + 0.2);
      waterBase = mix(waterBase, shallowCol, clamp(absorb.g, 0.0, 0.88));

      // Subtle aquamarine subsurface scattering through sunlit wave crests!
      let crestHeight = clamp((n1.b + n2.b) * 0.5, 0.0, 1.0);
      let sss = pow(max(dot(viewDir, -sunDir + wNrm * 0.35), 0.0), 3.0) * (1.0 - crestHeight) * 0.18 * dayFactor;
      waterBase += vec3<f32>(0.03, 0.28, 0.34) * sss;

      let reflDir = reflect(-viewDir, wNrm);
      let skyRefl = mix(skyHorizon, skyZenith, clamp(reflDir.y * 1.8, 0.0, 1.0));
      var col = mix(waterBase * (0.56 + 0.86 * max(dot(wNrm, sunDir), 0.0)), skyRefl * 0.68, fresnel * 0.46);

      // Tight diamond sun glitter path across crisp cross-waves!
      let hVec = normalize(sunDir + viewDir);
      let ndoth = max(dot(wNrm, hVec), 0.0);
      col += glintTint * pow(ndoth, 580.0) * 1.75 * dayFactor;
      col += vec3<f32>(0.55, 0.72, 0.95) * pow(ndoth, 52.0) * 0.20 * dayFactor;

      // Whitecaps on steep crests + layered animated shoreline surf break around islands!
      let cap = smoothstep(0.76, 0.94, d1.r * 0.55 + (1.0 - n2.b) * 0.45) * waveFade * 0.24;
      let surfRing1 = (1.0 - smoothstep(0.0, 10.0, depth)) * (0.55 + 0.45 * sin(depth * 0.95 - t * 2.9 + d1.g * 4.0));
      let surfRing2 = (1.0 - smoothstep(4.0, 16.0, depth)) * smoothstep(2.0, 6.0, depth) * (0.4 + 0.6 * sin(depth * 1.3 - t * 2.4 + n1.r * 6.0)) * 0.45;
      col = mix(col, vec3<f32>(0.90, 0.96, 1.0) * dayFactor, clamp(cap + surfRing1 * 0.90 + surfRing2, 0.0, 0.92));

      let shadow = sampleShadowPcf(relPos, max(dot(wNrm, sunDir), 0.0));
      col *= mix(0.60, 1.0, shadow);
      return vec4<f32>(mix(col, skyHorizon, clamp(fogDist, 0.0, 0.86)), 1.0);
    }

    // Volcanic rocky archipelago islands with triplanar micro-normal relief & crevice AO!
    let altI = in.rawAlt - waterLevel;
    let slopeI = acos(clamp(nrm.y, 0.0, 1.0));
    let dNear = sampleDetailTriplanar(in.worldPos, nrm, 0.024);
    let dFar = sampleDetailTriplanar(in.worldPos, nrm, 0.0042);
    let det = mix(dNear, dFar, smoothstep(420.0, 2200.0, in.dist));
    let naNear = sampleNormalAoTriplanar(in.worldPos, nrm, 0.028);
    let naFar = sampleNormalAoTriplanar(in.worldPos, nrm, 0.006);
    let na = mix(naNear, naFar, smoothstep(480.0, 2400.0, in.dist));

    let bumpScale = 0.52 * (1.0 - smoothstep(1000.0, 3200.0, in.dist));
    let nNearW = perturbTriplanarNormal(in.worldPos, nrm, 0.028, bumpScale);
    let nFarW = perturbTriplanarNormal(in.worldPos, nrm, 0.006, bumpScale * 0.65);
    let wMix = smoothstep(480.0, 2400.0, in.dist);
    let effNrmI = normalize(mix(nNearW.xyz, nFarW.xyz, wMix));
    let aoI = mix(nNearW.w, nFarW.w, wMix);
    let roughI = mix(naNear.w, naFar.w, wMix);
    let wSand = (1.0 - smoothstep(2.0, 12.0, altI)) * (1.0 - smoothstep(0.30, 0.52, slopeI));
    let wFlora = smoothstep(6.0, 20.0, altI) * (1.0 - smoothstep(130.0, 210.0, altI)) * (1.0 - smoothstep(0.34, 0.64, slopeI));
    let wBasalt = smoothstep(0.34, 0.66, slopeI) + smoothstep(115.0, 230.0, altI) * 0.52 + max(in.curvature * 0.25, 0.0);
    let wSumI = max(wSand + wFlora + wBasalt, 1e-4);
    let cSand = select(
      mix(vec3<f32>(0.42, 0.37, 0.25), vec3<f32>(0.62, 0.55, 0.40), det.b),
      mix(vec3<f32>(0.64, 0.58, 0.44), vec3<f32>(0.88, 0.82, 0.68), det.b),
      styleId == 2,
    );
    let cFlora = select(
      mix(vec3<f32>(0.04, 0.13, 0.03), vec3<f32>(0.16, 0.25, 0.06), det.g),
      mix(vec3<f32>(0.02, 0.22, 0.05), vec3<f32>(0.12, 0.36, 0.08), det.g),
      styleId == 2,
    );
    let cBasalt = mix(vec3<f32>(0.06, 0.06, 0.07), vec3<f32>(0.21, 0.18, 0.16), det.r);
    let wetShore = 1.0 - smoothstep(0.0, 4.5, altI);
    let albedoI = ((cSand * wSand + cFlora * wFlora + cBasalt * wBasalt) / wSumI) * mix(0.68, 1.06, aoI) * mix(1.0, 0.62, wetShore) * clamp(1.0 + in.curvature * 0.14, 0.80, 1.12);
    let ndotlI = max(dot(effNrmI, sunDir), 0.0);
    let shadowI = sampleShadowPcf(relPos, ndotlI);
    let specWet = pow(max(dot(effNrmI, normalize(sunDir + viewDir)), 0.0), mix(95.0, 14.0, roughI * (1.0 - wetShore * 0.65))) * (wSand * 0.35 + wetShore * 0.42 + (1.0 - wFlora) * 0.06) * dayFactor * shadowI;
    let litI = albedoI * (vec3<f32>(0.12, 0.18, 0.28) * aoI + vec3<f32>(2.18, 2.10, 1.98) * ndotlI * shadowI * dayFactor) + vec3<f32>(specWet);
    return vec4<f32>(mix(litI, skyHorizon, clamp(fogDist, 0.0, 0.84)), 1.0);
  }

  // ---------- Sunset Canyon Mode: Normal-Mapped Golden-Hour Alpine Valley ----------
  let alt = in.worldPos.y;
  let slopeRad = acos(clamp(nrm.y, 0.0, 1.0));
  let dNear = sampleDetailTriplanar(in.worldPos, nrm, 0.020);
  let dFar = sampleDetailTriplanar(in.worldPos, nrm, 0.0036);
  let det = mix(dNear, dFar, smoothstep(420.0, 2600.0, in.dist));
  let naNear = sampleNormalAoTriplanar(in.worldPos, nrm, 0.026);
  let naFar = sampleNormalAoTriplanar(in.worldPos, nrm, 0.005);
  let na = mix(naNear, naFar, smoothstep(480.0, 2600.0, in.dist));

  // Rich alpine biomes: sunlit meadow floor -> dark scree -> towering jagged granite -> sunlit snow peaks.
  let snowLow = select(560.0, 320.0, styleId == 3);
  let snowHigh = select(720.0, 480.0, styleId == 3);
  let wGrass = (1.0 - smoothstep(210.0, 350.0, alt)) * (1.0 - smoothstep(0.32, 0.58, slopeRad));
  let wScree = smoothstep(0.28, 0.52, slopeRad) * (1.0 - smoothstep(0.76, 1.10, slopeRad)) * smoothstep(105.0, 220.0, alt);
  let wRock = smoothstep(0.46, 0.80, slopeRad) + 0.18 * smoothstep(260.0, 560.0, alt) + max(in.curvature * 0.20, 0.0);
  let wSnow = smoothstep(snowLow, snowHigh, alt + (det.g - 0.5) * 90.0) * (1.0 - smoothstep(0.46, 0.78, slopeRad)) * select(1.0, 0.25, styleId == 5 || styleId == 6);
  let wSum = max(wGrass + wScree + wRock + wSnow, 1e-4);

  var cGrass = mix(vec3<f32>(0.08, 0.16, 0.04), vec3<f32>(0.29, 0.34, 0.10), det.g);
  var cScree = mix(vec3<f32>(0.15, 0.13, 0.11), vec3<f32>(0.32, 0.27, 0.22), det.b);
  var cRock = mix(vec3<f32>(0.10, 0.09, 0.09), vec3<f32>(0.26, 0.22, 0.19), det.r);
  var cSnow = mix(vec3<f32>(0.72, 0.78, 0.88), vec3<f32>(0.98, 0.96, 0.94), det.a);
  if (styleId == 3) {
    cGrass = mix(vec3<f32>(0.10, 0.16, 0.14), vec3<f32>(0.24, 0.30, 0.24), det.g);
    cRock = mix(vec3<f32>(0.11, 0.13, 0.19), vec3<f32>(0.28, 0.31, 0.38), det.r);
    cSnow = mix(vec3<f32>(0.80, 0.88, 0.98), vec3<f32>(1.0, 1.0, 1.02), det.a);
  } else if (styleId == 5) {
    cGrass = mix(vec3<f32>(0.08, 0.10, 0.04), vec3<f32>(0.18, 0.20, 0.08), det.g);
    cScree = mix(vec3<f32>(0.07, 0.07, 0.08), vec3<f32>(0.16, 0.15, 0.14), det.b);
    cRock = mix(vec3<f32>(0.04, 0.05, 0.06), vec3<f32>(0.14, 0.15, 0.17), det.r);
  } else if (styleId == 6) {
    cGrass = mix(vec3<f32>(0.06, 0.07, 0.13), vec3<f32>(0.14, 0.12, 0.24), det.g);
    cScree = mix(vec3<f32>(0.08, 0.07, 0.14), vec3<f32>(0.18, 0.12, 0.26), det.b);
    cRock = mix(vec3<f32>(0.05, 0.05, 0.10), vec3<f32>(0.16, 0.14, 0.28), det.r);
  }

  let bumpStr = 0.58 * (1.0 - smoothstep(950.0, 3200.0, in.dist));
  let cnNear = perturbTriplanarNormal(in.worldPos, nrm, 0.026, bumpStr);
  let cnFar = perturbTriplanarNormal(in.worldPos, nrm, 0.005, bumpStr * 0.65);
  let cnMix = smoothstep(480.0, 2600.0, in.dist);
  let effNrm = normalize(mix(cnNear.xyz, cnFar.xyz, cnMix));
  let aoC = mix(cnNear.w, cnFar.w, cnMix);
  var albedo = ((cGrass * wGrass + cScree * wScree + cRock * wRock + cSnow * wSnow) / wSum) * mix(0.68, 1.08, aoC);
  albedo *= clamp(1.0 + in.curvature * 0.16, 0.76, 1.14);

  let ndotl = max(dot(effNrm, sunDir), 0.0);
  let shadow = sampleShadowPcf(relPos, ndotl);
  let sunCol = select(
    mix(vec3<f32>(2.55, 1.48, 0.58), vec3<f32>(2.95, 2.42, 1.88), smoothstep(0.08, 0.42, sunElev)) * dayFactor,
    select(vec3<f32>(2.45, 2.55, 2.85), select(vec3<f32>(1.45, 1.18, 0.96), vec3<f32>(2.35, 1.12, 1.48), styleId == 6), styleId != 3) * dayFactor,
    styleId == 3 || styleId == 5 || styleId == 6,
  );
  let shadowTint = mix(vec3<f32>(0.05, 0.08, 0.14), vec3<f32>(0.11, 0.16, 0.26), clamp(effNrm.y * 0.5 + 0.5, 0.0, 1.0)) * (0.25 + 0.75 * dayFactor) * aoC;
  let snowSpec = pow(max(dot(effNrm, normalize(sunDir + viewDir)), 0.0), 80.0) * wSnow * det.a * 0.65 * dayFactor * shadow;
  let lit = albedo * (shadowTint * 0.92 + sunCol * ndotl * shadow * 1.25) + vec3<f32>(snowSpec);

  // Height-exponential golden-hour valley mist kept crisp in foreground, blazing amber in distance!
  let cosTheta = max(dot(normalize(relPos), sunDir), 0.0);
  let valleyFactor = exp(-max(alt - 80.0, 0.0) * 0.0024);
  let fogDist = 1.0 - exp(-max(in.dist - 220.0, 0.0) * (0.00014 + 0.00022 * valleyFactor));
  let goldenMistBase = mix(vec3<f32>(0.36, 0.46, 0.62), vec3<f32>(1.52, 0.98, 0.42), clamp(goldenFactor * 0.85 + pow(cosTheta, 4.0) * 0.68, 0.0, 1.0)) * dayFactor;
  var goldenMist = goldenMistBase;
  if (styleId == 3) {
    goldenMist = vec3<f32>(0.74, 0.84, 1.04) * dayFactor;
  } else if (styleId == 5) {
    goldenMist = vec3<f32>(0.54, 0.44, 0.36) * dayFactor;
  } else if (styleId == 6) {
    goldenMist = vec3<f32>(1.08, 0.44, 0.68) * dayFactor;
  }
  let farSunGlow = select(vec3<f32>(2.6, 1.68, 0.78), vec3<f32>(1.65, 1.85, 2.25), styleId == 3) * pow(cosTheta, 8.0) * dayFactor * smoothstep(320.0, 2000.0, in.dist);
  let outColor = mix(lit, goldenMist + farSunGlow * 0.62, clamp(fogDist, 0.0, 0.92));
  return vec4<f32>(outColor, 1.0);
}
