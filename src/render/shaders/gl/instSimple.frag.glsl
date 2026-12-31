#version 300 es
precision highp float;
precision highp int;

in vec3 vWorldPos;
in vec3 vWorldNrm;
in vec2 vUv;
in vec4 vTint;
in float vMatId;
in float vSeed;
out vec4 fragColor;

uniform vec4 uCamWorldPos;
uniform vec4 uSunDir;
uniform vec4 uClipParams;
uniform vec4 uSunScreen;
uniform int uMode; // 0=tree, 1=wake, 2=cloud, 3=gate, 4=particle, 5=boulder
uniform float uStageStyle;
uniform float uToneMapInline;

float hash21c(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  return fract((q.x + q.y) * dot(q, q + 34.23));
}
float noise2c(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u2 = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21c(i), hash21c(i + vec2(1.0, 0.0)), u2.x), mix(hash21c(i + vec2(0.0, 1.0)), hash21c(i + vec2(1.0, 1.0)), u2.x), u2.y);
}

vec3 applyFog(vec3 color, vec3 relPos, float alt) {
  vec3 sunDir = normalize(uSunDir.xyz);
  float dist = length(relPos);
  float dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  int styleId = int(floor(uStageStyle + 0.5));
  if (uClipParams.w > 0.0) {
    float fogDist = 1.0 - exp(-max(dist - 680.0, 0.0) * 0.00014);
    vec3 skyHorizon = vec3(0.48, 0.72, 1.02) * dayFactor;
    if (styleId == 1) skyHorizon = vec3(0.64, 0.84, 1.08) * dayFactor;
    else if (styleId == 2) skyHorizon = vec3(0.42, 0.90, 1.02) * dayFactor;
    else if (styleId == 4) skyHorizon = vec3(1.04, 0.76, 0.48) * dayFactor;
    return mix(color, skyHorizon, clamp(fogDist, 0.0, 0.84));
  }
  float goldenFactor = smoothstep(-0.08, 0.14, sunDir.y) * (1.0 - smoothstep(0.28, 0.62, sunDir.y));
  float cosTheta = max(dot(normalize(relPos), sunDir), 0.0);
  float valleyFactor = exp(-max(alt - 80.0, 0.0) * 0.0022);
  float fogDist = 1.0 - exp(-max(dist - 220.0, 0.0) * (0.00014 + 0.00022 * valleyFactor));
  vec3 mist = mix(vec3(0.36, 0.46, 0.62), vec3(1.52, 0.98, 0.42), clamp(goldenFactor * 0.85 + pow(max(cosTheta, 1e-4), 4.0) * 0.68, 0.0, 1.0)) * dayFactor;
  if (styleId == 3) mist = vec3(0.74, 0.84, 1.04) * dayFactor;
  else if (styleId == 5) mist = vec3(0.54, 0.44, 0.36) * dayFactor;
  else if (styleId == 6) mist = vec3(1.08, 0.44, 0.68) * dayFactor;
  return mix(color, mist, clamp(fogDist, 0.0, 0.90));
}

vec3 finish(vec3 col) {
  if (uToneMapInline > 0.5) {
    vec3 x = max(col * max(uSunScreen.w, 0.25), vec3(0.0));
    vec3 mapped = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
    return pow(max(mapped, vec3(1e-5)), vec3(1.0 / 2.2));
  }
  return col;
}

void main() {
  if (uMode == 1) {
    float edgeDist = abs(vUv.x - 0.5) * 2.0;
    float bowMask = smoothstep(0.0, 0.08, vUv.y);
    float tailFade = pow(max(1.0 - vUv.y, 1e-4), 1.35);
    float vArms = exp(-pow((edgeDist - (0.28 + 0.58 * vUv.y)) * 7.5, 2.0));
    float centerWash = (1.0 - smoothstep(0.0, 0.42, edgeDist)) * 0.58;
    float churn = 0.65 + 0.35 * sin(vUv.y * 36.0 - uCamWorldPos.w * 7.2 + vUv.x * 12.0);
    float alpha = clamp((vArms * 0.85 + centerWash) * bowMask * tailFade * churn * vMatId, 0.0, 0.85);
    if (alpha < 0.02) discard;
    fragColor = vec4(vec3(0.90, 0.96, 1.0) * alpha * 1.15, alpha);
    return;
  }
  if (uMode == 2) {
    float r = length((vUv - vec2(0.5)) * 2.0);
    if (r >= 1.0) discard;
    float wisp = noise2c(vUv * 4.2 + vec2(vSeed, vSeed * 0.7)) * 0.65 + noise2c(vUv * 8.5 + vec2(3.1, vSeed * 1.4)) * 0.35;
    float density = smoothstep(0.18, 0.72, pow(max(1.0 - r, 1e-4), 1.65) * (0.65 + 0.75 * wisp));
    if (density < 0.02) discard;
    float dayFactor = smoothstep(-0.18, 0.22, normalize(uSunDir.xyz).y);
    bool isOcean = uClipParams.w > 0.0;
    int styleId = int(floor(uStageStyle + 0.5));
    vec3 cDark = isOcean ? vec3(0.68, 0.78, 0.92) : vec3(0.38, 0.44, 0.56);
    vec3 cLight = isOcean ? vec3(1.38, 1.44, 1.52) : vec3(1.75, 1.18, 0.66);
    if (styleId == 5) { cDark = vec3(0.14, 0.16, 0.21); cLight = vec3(0.86, 0.66, 0.48); }
    else if (styleId == 6) { cDark = vec3(0.22, 0.14, 0.36); cLight = vec3(1.82, 0.88, 1.16); }
    else if (styleId == 4) { cDark = vec3(0.26, 0.34, 0.52); cLight = vec3(1.76, 1.28, 0.80); }
    vec3 col = mix(cDark, cLight, clamp(vUv.y * 0.65 + wisp * 0.45, 0.2, 1.0)) * (0.14 + 0.86 * dayFactor);
    float alphaMul = styleId == 5 ? 0.82 : (isOcean ? 0.72 : 0.58);
    float alpha = clamp(density * (1.0 - smoothstep(2800.0, 5800.0, length(uCamWorldPos.xyz - vWorldPos))) * alphaMul, 0.0, 0.78);
    fragColor = vec4(col * alpha, alpha);
    return;
  }
  if (uMode == 3) {
    vec3 viewDir = normalize(uCamWorldPos.xyz - vWorldPos);
    float ndv = abs(dot(normalize(vWorldNrm), viewDir));
    float rimCore = smoothstep(0.24, 0.56, ndv);
    float ang = atan(vUv.y, vUv.x);
    vec3 darkOutline = vec3(0.03, 0.05, 0.09);
    bool isNext = vTint.r > 0.75 && vTint.b < 0.25;
    bool isCleared = vTint.b > 0.65 && vTint.g < 0.45;
    if (isNext) {
      float tick = smoothstep(0.955, 0.99, abs(cos(ang * 2.0)));
      float pulse = 1.08 + 0.12 * sin(uCamWorldPos.w * 2.2);
      vec3 inner = mix(vTint.rgb * pulse, vec3(1.28, 1.12, 0.72), tick * 0.65);
      float a = 0.94;
      fragColor = vec4(mix(darkOutline, inner, rimCore) * a, a);
      return;
    }
    if (isCleared) {
      float seg = step(0.18, sin(ang * 16.0));
      float a = mix(0.32, 0.72, seg);
      fragColor = vec4(mix(darkOutline, vTint.rgb * 0.68, rimCore * mix(0.28, 1.0, seg)) * a, a);
      return;
    }
    float seg = smoothstep(-0.18, 0.12, sin(ang * 12.0));
    float a = mix(0.42, 0.88, seg);
    fragColor = vec4(mix(darkOutline, vTint.rgb * 0.88, rimCore * mix(0.22, 1.0, seg)) * a, a);
    return;
  }
  if (uMode == 4) {
    float d = length(vUv - vec2(0.5)) * 2.0;
    float alpha = pow(max(1.0 - d, 1e-4), 1.8) * vTint.a;
    if (alpha < 0.01) discard;
    fragColor = vec4(vTint.rgb * alpha, alpha);
    return;
  }

  // mode 0 = tree, mode 5 = boulder
  vec3 nrm = normalize(vWorldNrm);
  vec3 relPos = vWorldPos - uCamWorldPos.xyz;
  vec3 sunDir = normalize(uSunDir.xyz);
  float dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  if (uMode == 5) {
    float ndotl = max(dot(nrm, sunDir), 0.08);
    vec3 lit = (vec3(0.22, 0.20, 0.18) * vTint.rgb) * (vec3(0.11, 0.15, 0.22) + vec3(2.25, 2.15, 1.98) * ndotl * dayFactor);
    fragColor = vec4(finish(applyFog(lit, relPos, vWorldPos.y)), 1.0);
    return;
  }
  vec3 col = vec3(0.20, 0.13, 0.08);
  if (vMatId > 0.5) {
    col = mix(vec3(0.04, 0.12, 0.04), vec3(0.12, 0.23, 0.06), clamp(vMatId - 1.0, 0.0, 1.0)) * vTint.rgb;
  }
  float ndotl = max(dot(nrm, sunDir), 0.12);
  vec3 lit = col * (vec3(0.08, 0.12, 0.19) + vec3(2.4, 1.85, 1.25) * ndotl * dayFactor);
  fragColor = vec4(finish(applyFog(lit, relPos, vWorldPos.y)), 1.0);
}
