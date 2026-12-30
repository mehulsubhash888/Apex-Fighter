#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in float vCurvature;
in float vDist;
in float vRawAlt;
out vec4 fragColor;

uniform vec4 uCamWorldPos;
uniform vec4 uSunDir;
uniform vec4 uClipParams;
uniform vec4 uSunScreen;
uniform sampler2D uDetailTex;
uniform sampler2D uNormalTex;
uniform float uStageStyle;
uniform float uToneMapInline;

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

vec4 sampleDetailTriplanar(vec3 wp, vec3 nrm, float scale) {
  vec3 b = pow(max(abs(nrm), vec3(1e-4)), vec3(4.0));
  vec3 bw = b / max(b.x + b.y + b.z, 1e-4);
  return texture(uDetailTex, wp.yz * scale) * bw.x
       + texture(uDetailTex, wp.xz * scale) * bw.y
       + texture(uDetailTex, wp.xy * scale) * bw.z;
}

vec4 sampleNormalAoTriplanar(vec3 wp, vec3 nrm, float scale) {
  vec3 b = pow(max(abs(nrm), vec3(1e-4)), vec3(4.0));
  vec3 bw = b / max(b.x + b.y + b.z, 1e-4);
  vec4 tx = texture(uNormalTex, wp.yz * scale);
  vec4 ty = texture(uNormalTex, wp.xz * scale);
  vec4 tz = texture(uNormalTex, wp.xy * scale);
  float ao = tx.b * bw.x + ty.b * bw.y + tz.b * bw.z;
  float rough = tx.a * bw.x + ty.a * bw.y + tz.a * bw.z;
  return vec4(0.0, 0.0, 0.0, ao * 0.85 + rough * 0.15);
}

vec4 perturbTriplanarNormal(vec3 wp, vec3 nrm, float scale, float strength) {
  vec3 b = pow(max(abs(nrm), vec3(1e-4)), vec3(4.0));
  vec3 bw = b / max(b.x + b.y + b.z, 1e-4);
  vec4 tx = texture(uNormalTex, wp.yz * scale);
  vec4 ty = texture(uNormalTex, wp.xz * scale);
  vec4 tz = texture(uNormalTex, wp.xy * scale);
  vec2 sx = (tx.rg - 0.5) * strength;
  vec2 sy = (ty.rg - 0.5) * strength;
  vec2 sz = (tz.rg - 0.5) * strength;
  vec3 pert = vec3(0.0, sx.y, sx.x) * bw.x + vec3(sy.x, 0.0, sy.y) * bw.y + vec3(sz.x, sz.y, 0.0) * bw.z;
  float ao = tx.b * bw.x + ty.b * bw.y + tz.b * bw.z;
  return vec4(normalize(nrm + pert), ao);
}

vec3 finish(vec3 col) {
  if (uToneMapInline > 0.5) {
    vec3 mapped = acesFilm(max(col * max(uSunScreen.w, 0.25), vec3(0.0)));
    return pow(max(mapped, vec3(1e-5)), vec3(1.0 / 2.2));
  }
  return col;
}

void main() {
  vec3 nrm = normalize(vNormal);
  vec3 sunDir = normalize(uSunDir.xyz);
  vec3 relPos = vWorldPos - uCamWorldPos.xyz;
  vec3 viewDir = normalize(-relPos);
  float sunElev = clamp(sunDir.y, -1.0, 1.0);
  float dayFactor = smoothstep(-0.15, 0.22, sunElev);
  float goldenFactor = smoothstep(-0.08, 0.14, sunElev) * (1.0 - smoothstep(0.28, 0.62, sunElev));
  float waterLevel = uClipParams.w;
  float t = uCamWorldPos.w;

  int styleId = int(floor(uStageStyle + 0.5));
  if (waterLevel > 0.0) {
    vec3 skyHorizon = vec3(0.48, 0.72, 1.02) * dayFactor;
    vec3 skyZenith = vec3(0.04, 0.22, 0.78) * dayFactor;
    vec3 deepCol = vec3(0.004, 0.044, 0.18);
    vec3 midCol = vec3(0.010, 0.14, 0.36);
    vec3 shallowCol = vec3(0.03, 0.44, 0.50);
    vec3 glintTint = vec3(3.0, 3.05, 3.1);
    if (styleId == 1) {
      skyHorizon = vec3(0.64, 0.84, 1.08) * dayFactor;
      skyZenith = vec3(0.04, 0.26, 0.84) * dayFactor;
      shallowCol = vec3(0.06, 0.48, 0.56);
    } else if (styleId == 2) {
      skyHorizon = vec3(0.42, 0.90, 1.02) * dayFactor;
      skyZenith = vec3(0.02, 0.32, 0.80) * dayFactor;
      deepCol = vec3(0.006, 0.08, 0.24);
      midCol = vec3(0.015, 0.28, 0.44);
      shallowCol = vec3(0.05, 0.72, 0.66);
    } else if (styleId == 4) {
      skyHorizon = vec3(1.04, 0.76, 0.48) * dayFactor;
      skyZenith = vec3(0.02, 0.11, 0.44) * dayFactor;
      deepCol = vec3(0.002, 0.022, 0.12);
      midCol = vec3(0.006, 0.07, 0.24);
      shallowCol = vec3(0.02, 0.24, 0.38);
      glintTint = vec3(3.8, 2.55, 1.35);
    }
    float fogDist = 1.0 - exp(-max(vDist - 700.0, 0.0) * 0.000135);

    if (vRawAlt <= waterLevel + 0.4) {
      float depth = max(waterLevel - vRawAlt, 0.0);
      vec2 xz = vWorldPos.xz;
      vec2 rotUv = vec2(xz.x * 0.78 - xz.y * 0.62, xz.x * 0.62 + xz.y * 0.78);
      vec4 n1 = texture(uNormalTex, xz * 0.012 + vec2(t * 0.016, t * 0.011));
      vec4 n2 = texture(uNormalTex, rotUv * 0.029 + vec2(-t * 0.021, t * 0.014));
      vec4 n3 = texture(uNormalTex, xz * 0.0031 + vec2(t * 0.006, -t * 0.005));
      vec4 d1 = texture(uDetailTex, xz * 0.014 + vec2(t * 0.012, -t * 0.008));
      float waveFade = 1.0 - smoothstep(1400.0, 4800.0, vDist);
      float nxW = ((n1.r - 0.5) * 0.24 + (n2.r - 0.5) * 0.16 + (n3.r - 0.5) * 0.14) * (0.28 + 0.72 * waveFade);
      float nzW = ((n1.g - 0.5) * 0.24 + (n2.g - 0.5) * 0.16 + (n3.g - 0.5) * 0.14) * (0.28 + 0.72 * waveFade);
      float swell = sin(xz.x * 0.032 + xz.y * 0.022 + t * 1.25) * 0.03 * waveFade;
      vec3 wNrm = normalize(vec3(nxW + swell, 1.0, nzW - swell * 0.7));

      float ndotv = clamp(dot(wNrm, viewDir), 0.001, 1.0);
      float fresnel = 0.04 + 0.96 * pow(max(1.0 - ndotv, 1e-4), 4.2);
      vec3 absorb = exp(-depth * vec3(0.24, 0.085, 0.042));
      vec3 waterBase = mix(deepCol, midCol, smoothstep(0.0, 0.65, n3.b) * 0.6 + 0.2);
      waterBase = mix(waterBase, shallowCol, clamp(absorb.g, 0.0, 0.88));
      float sss = pow(max(dot(viewDir, -sunDir + wNrm * 0.35), 1e-4), 3.0) * (1.0 - clamp((n1.b + n2.b) * 0.5, 0.0, 1.0)) * 0.18 * dayFactor;
      waterBase += vec3(0.03, 0.28, 0.34) * sss;

      vec3 reflDir = reflect(-viewDir, wNrm);
      vec3 skyRefl = mix(skyHorizon, skyZenith, clamp(reflDir.y * 1.8, 0.0, 1.0));
      vec3 col = mix(waterBase * (0.56 + 0.86 * max(dot(wNrm, sunDir), 0.0)), skyRefl * 0.68, fresnel * 0.46);
      float ndoth = max(dot(wNrm, normalize(sunDir + viewDir)), 1e-4);
      col += glintTint * pow(ndoth, 580.0) * 1.75 * dayFactor;
      col += vec3(0.55, 0.72, 0.95) * pow(ndoth, 52.0) * 0.20 * dayFactor;

      float cap = smoothstep(0.76, 0.94, d1.r * 0.55 + (1.0 - n2.b) * 0.45) * waveFade * 0.24;
      float surfRing1 = (1.0 - smoothstep(0.0, 10.0, depth)) * (0.55 + 0.45 * sin(depth * 0.95 - t * 2.9 + d1.g * 4.0));
      float surfRing2 = (1.0 - smoothstep(4.0, 16.0, depth)) * smoothstep(2.0, 6.0, depth) * (0.4 + 0.6 * sin(depth * 1.3 - t * 2.4 + n1.r * 6.0)) * 0.45;
      col = mix(col, vec3(0.90, 0.96, 1.0) * dayFactor, clamp(cap + surfRing1 * 0.90 + surfRing2, 0.0, 0.92));
      fragColor = vec4(finish(mix(col, skyHorizon, clamp(fogDist, 0.0, 0.86))), 1.0);
      return;
    }

    float altI = vRawAlt - waterLevel;
    float slopeI = acos(clamp(nrm.y, 0.0, 1.0));
    vec4 det = mix(sampleDetailTriplanar(vWorldPos, nrm, 0.024), sampleDetailTriplanar(vWorldPos, nrm, 0.0042), smoothstep(420.0, 2200.0, vDist));
    float wMix = smoothstep(480.0, 2400.0, vDist);
    vec4 na = mix(sampleNormalAoTriplanar(vWorldPos, nrm, 0.028), sampleNormalAoTriplanar(vWorldPos, nrm, 0.006), wMix);
    float bumpScale = 0.52 * (1.0 - smoothstep(1000.0, 3200.0, vDist));
    vec4 nw = mix(perturbTriplanarNormal(vWorldPos, nrm, 0.028, bumpScale), perturbTriplanarNormal(vWorldPos, nrm, 0.006, bumpScale * 0.65), wMix);
    vec3 effNrmI = normalize(nw.xyz);
    float aoI = nw.w;
    float roughI = na.w;
    float wSand = (1.0 - smoothstep(2.0, 12.0, altI)) * (1.0 - smoothstep(0.30, 0.52, slopeI));
    float wFlora = smoothstep(6.0, 20.0, altI) * (1.0 - smoothstep(130.0, 210.0, altI)) * (1.0 - smoothstep(0.34, 0.64, slopeI));
    float wBasalt = smoothstep(0.34, 0.66, slopeI) + smoothstep(115.0, 230.0, altI) * 0.52 + max(vCurvature * 0.25, 0.0);
    float wSumI = max(wSand + wFlora + wBasalt, 1e-4);
    vec3 cSand = styleId == 2
      ? mix(vec3(0.64, 0.58, 0.44), vec3(0.88, 0.82, 0.68), det.b)
      : mix(vec3(0.42, 0.37, 0.25), vec3(0.62, 0.55, 0.40), det.b);
    vec3 cFlora = styleId == 2
      ? mix(vec3(0.02, 0.22, 0.05), vec3(0.12, 0.36, 0.08), det.g)
      : mix(vec3(0.04, 0.13, 0.03), vec3(0.16, 0.25, 0.06), det.g);
    vec3 cBasalt = mix(vec3(0.06, 0.06, 0.07), vec3(0.21, 0.18, 0.16), det.r);
    float wetShore = 1.0 - smoothstep(0.0, 4.5, altI);
    vec3 albedoI = ((cSand * wSand + cFlora * wFlora + cBasalt * wBasalt) / wSumI) * mix(0.68, 1.06, aoI) * mix(1.0, 0.62, wetShore) * clamp(1.0 + vCurvature * 0.14, 0.80, 1.12);
    float ndotlI = max(dot(effNrmI, sunDir), 0.0);
    float specWet = pow(max(dot(effNrmI, normalize(sunDir + viewDir)), 1e-4), mix(95.0, 14.0, roughI * (1.0 - wetShore * 0.65))) * (wSand * 0.35 + wetShore * 0.42 + (1.0 - wFlora) * 0.06) * dayFactor;
    vec3 litI = albedoI * (vec3(0.12, 0.18, 0.28) * aoI + vec3(2.18, 2.10, 1.98) * ndotlI * dayFactor) + vec3(specWet);
    fragColor = vec4(finish(mix(litI, skyHorizon, clamp(fogDist, 0.0, 0.84))), 1.0);
    return;
  }

  float alt = vWorldPos.y;
  float slopeRad = acos(clamp(nrm.y, 0.0, 1.0));
  vec4 det = mix(sampleDetailTriplanar(vWorldPos, nrm, 0.020), sampleDetailTriplanar(vWorldPos, nrm, 0.0036), smoothstep(420.0, 2600.0, vDist));
  float snowLow = styleId == 3 ? 320.0 : 560.0;
  float snowHigh = styleId == 3 ? 480.0 : 720.0;
  float wGrass = (1.0 - smoothstep(210.0, 350.0, alt)) * (1.0 - smoothstep(0.32, 0.58, slopeRad));
  float wScree = smoothstep(0.28, 0.52, slopeRad) * (1.0 - smoothstep(0.76, 1.10, slopeRad)) * smoothstep(105.0, 220.0, alt);
  float wRock = smoothstep(0.46, 0.80, slopeRad) + 0.18 * smoothstep(260.0, 560.0, alt) + max(vCurvature * 0.20, 0.0);
  float wSnow = smoothstep(snowLow, snowHigh, alt + (det.g - 0.5) * 90.0) * (1.0 - smoothstep(0.46, 0.78, slopeRad)) * ((styleId == 5 || styleId == 6) ? 0.25 : 1.0);
  float wSum = max(wGrass + wScree + wRock + wSnow, 1e-4);

  vec3 cGrass = mix(vec3(0.08, 0.16, 0.04), vec3(0.29, 0.34, 0.10), det.g);
  vec3 cScree = mix(vec3(0.15, 0.13, 0.11), vec3(0.32, 0.27, 0.22), det.b);
  vec3 cRock = mix(vec3(0.10, 0.09, 0.09), vec3(0.26, 0.22, 0.19), det.r);
  vec3 cSnow = mix(vec3(0.72, 0.78, 0.88), vec3(0.98, 0.96, 0.94), det.a);
  if (styleId == 3) {
    cGrass = mix(vec3(0.10, 0.16, 0.14), vec3(0.24, 0.30, 0.24), det.g);
    cRock = mix(vec3(0.11, 0.13, 0.19), vec3(0.28, 0.31, 0.38), det.r);
    cSnow = mix(vec3(0.80, 0.88, 0.98), vec3(1.0, 1.0, 1.02), det.a);
  } else if (styleId == 5) {
    cGrass = mix(vec3(0.08, 0.10, 0.04), vec3(0.18, 0.20, 0.08), det.g);
    cScree = mix(vec3(0.07, 0.07, 0.08), vec3(0.16, 0.15, 0.14), det.b);
    cRock = mix(vec3(0.04, 0.05, 0.06), vec3(0.14, 0.15, 0.17), det.r);
  } else if (styleId == 6) {
    cGrass = mix(vec3(0.06, 0.07, 0.13), vec3(0.14, 0.12, 0.24), det.g);
    cScree = mix(vec3(0.08, 0.07, 0.14), vec3(0.18, 0.12, 0.26), det.b);
    cRock = mix(vec3(0.05, 0.05, 0.10), vec3(0.16, 0.14, 0.28), det.r);
  }

  float bumpStr = 0.58 * (1.0 - smoothstep(950.0, 3200.0, vDist));
  float cnMix = smoothstep(480.0, 2600.0, vDist);
  vec4 cn = mix(perturbTriplanarNormal(vWorldPos, nrm, 0.026, bumpStr), perturbTriplanarNormal(vWorldPos, nrm, 0.005, bumpStr * 0.65), cnMix);
  vec3 effNrm = normalize(cn.xyz);
  float aoC = cn.w;
  vec3 albedo = ((cGrass * wGrass + cScree * wScree + cRock * wRock + cSnow * wSnow) / wSum) * mix(0.68, 1.08, aoC);
  albedo *= clamp(1.0 + vCurvature * 0.16, 0.76, 1.14);

  float ndotl = max(dot(effNrm, sunDir), 0.0);
  vec3 sunCol = mix(vec3(2.55, 1.48, 0.58), vec3(2.95, 2.42, 1.88), smoothstep(0.08, 0.42, sunElev)) * dayFactor;
  if (styleId == 3) sunCol = vec3(2.45, 2.55, 2.85) * dayFactor;
  else if (styleId == 5) sunCol = vec3(1.45, 1.18, 0.96) * dayFactor;
  else if (styleId == 6) sunCol = vec3(2.35, 1.12, 1.48) * dayFactor;
  vec3 shadowTint = mix(vec3(0.05, 0.08, 0.14), vec3(0.11, 0.16, 0.26), clamp(effNrm.y * 0.5 + 0.5, 0.0, 1.0)) * (0.25 + 0.75 * dayFactor) * aoC;
  float snowSpec = pow(max(dot(effNrm, normalize(sunDir + viewDir)), 1e-4), 80.0) * wSnow * det.a * 0.65 * dayFactor;
  vec3 lit = albedo * (shadowTint * 0.92 + sunCol * ndotl * 1.25) + vec3(snowSpec);

  float cosTheta = max(dot(normalize(relPos), sunDir), 0.0);
  float valleyFactor = exp(-max(alt - 80.0, 0.0) * 0.0024);
  float fogDist = 1.0 - exp(-max(vDist - 220.0, 0.0) * (0.00014 + 0.00022 * valleyFactor));
  vec3 goldenMist = mix(vec3(0.36, 0.46, 0.62), vec3(1.52, 0.98, 0.42), clamp(goldenFactor * 0.85 + pow(max(cosTheta, 1e-4), 4.0) * 0.68, 0.0, 1.0)) * dayFactor;
  if (styleId == 3) goldenMist = vec3(0.74, 0.84, 1.04) * dayFactor;
  else if (styleId == 5) goldenMist = vec3(0.54, 0.44, 0.36) * dayFactor;
  else if (styleId == 6) goldenMist = vec3(1.08, 0.44, 0.68) * dayFactor;
  vec3 farSunGlow = (styleId == 3 ? vec3(1.65, 1.85, 2.25) : vec3(2.6, 1.68, 0.78)) * pow(max(cosTheta, 1e-4), 8.0) * dayFactor * smoothstep(320.0, 2000.0, vDist);
  fragColor = vec4(finish(mix(lit, goldenMist + farSunGlow * 0.62, clamp(fogDist, 0.0, 0.92))), 1.0);
}
