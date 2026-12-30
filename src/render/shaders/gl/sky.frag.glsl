#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vFboUv;
out vec4 fragColor;

uniform vec4 uCamWorldPos;
uniform vec4 uSunDir;
uniform vec4 uAtmoParams;
uniform vec4 uCamQuat;
uniform vec4 uClipParams;
uniform vec4 uSunScreen;
uniform float uStageStyle;
uniform float uToneMapInline;

vec3 rotateByQuat(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

float hash21(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  return fract((q.x + q.y) * dot(q, q + 34.23));
}

float cloudNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u2 = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u2.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u2.x),
    u2.y
  );
}

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

void main() {
  vec2 ndc = vec2(vUv.x * 2.0 - 1.0, 1.0 - vUv.y * 2.0);
  float aspect = max(uAtmoParams.z, 0.1);
  vec3 localDir = normalize(vec3(ndc.x * aspect * 0.62, ndc.y * 0.62, -1.0));
  vec3 ray = normalize(rotateByQuat(uCamQuat, localDir));
  vec3 sunDir = normalize(uSunDir.xyz);

  float elev = clamp(ray.y, -1.0, 1.0);
  float sunElev = clamp(sunDir.y, -1.0, 1.0);
  float cosTheta = clamp(dot(ray, sunDir), -1.0, 1.0);
  bool isOcean = uClipParams.w > 0.0;

  vec3 betaR = vec3(0.175, 0.408, 1.0);
  float viewAirMass = 1.0 / (max(elev, 0.0) + 0.14);
  float sunAirMass = 1.0 / (max(sunElev, 0.0) + 0.12);
  vec3 sunTrans = exp(-betaR * sunAirMass * (isOcean ? 0.24 : 0.34));
  float scatterDepth = 1.0 - exp(-viewAirMass * 0.26);

  float rayleighPhase = 0.0596831 * (1.0 + cosTheta * cosTheta);
  float g = isOcean ? 0.78 : 0.80;
  float g2 = g * g;
  float mieDenom = pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  float miePhase = ((1.0 - g2) / (4.0 * 3.14159265)) / mieDenom;

  float dayFactor = smoothstep(-0.18, 0.22, sunElev);
  float horizonOpt = exp(-max(elev, 0.0) * (isOcean ? 3.8 : 4.2));
  float turb = clamp(uAtmoParams.x, 1.0, 10.0);
  float hum = clamp(uAtmoParams.y, 0.0, 1.0);
  float mieStrength = clamp(0.055 * turb * (0.55 + 0.45 * hum), 0.02, 0.65);

  int styleId = int(floor(uStageStyle + 0.5));
  vec3 zenithCol = isOcean ? vec3(0.03, 0.20, 0.78) : vec3(0.18, 0.30, 0.56);
  vec3 horizonCol = isOcean ? vec3(0.50, 0.76, 1.06) : vec3(1.45, 0.98, 0.52);
  float cloudThresh = isOcean ? 0.44 : 0.46;
  float cloudOpacity = isOcean ? 0.64 : 0.48;
  vec3 cShad = isOcean ? vec3(0.38, 0.54, 0.76) : vec3(0.36, 0.40, 0.48);
  vec3 cLit = isOcean ? vec3(1.45, 1.50, 1.56) : vec3(1.95, 1.38, 0.78);
  if (styleId == 1) {
    zenithCol = vec3(0.04, 0.26, 0.84);
    horizonCol = vec3(0.64, 0.84, 1.08);
    cloudOpacity = 0.46;
  } else if (styleId == 2) {
    zenithCol = vec3(0.02, 0.32, 0.80);
    horizonCol = vec3(0.42, 0.90, 1.02);
    cLit = vec3(1.52, 1.58, 1.60);
    cloudOpacity = 0.56;
  } else if (styleId == 3) {
    zenithCol = vec3(0.07, 0.20, 0.58);
    horizonCol = vec3(0.76, 0.86, 1.05);
    cShad = vec3(0.48, 0.56, 0.70);
    cLit = vec3(1.65, 1.72, 1.85);
  } else if (styleId == 4) {
    zenithCol = vec3(0.02, 0.11, 0.44);
    horizonCol = vec3(1.08, 0.78, 0.50);
    cShad = vec3(0.24, 0.30, 0.46);
    cLit = vec3(1.78, 1.30, 0.82);
  } else if (styleId == 5) {
    zenithCol = vec3(0.10, 0.14, 0.21);
    horizonCol = vec3(0.68, 0.52, 0.38);
    cloudThresh = 0.26;
    cloudOpacity = 0.84;
    cShad = vec3(0.14, 0.16, 0.21);
    cLit = vec3(0.92, 0.70, 0.48);
  } else if (styleId == 6) {
    zenithCol = vec3(0.11, 0.08, 0.36);
    horizonCol = vec3(1.28, 0.50, 0.72);
    cShad = vec3(0.20, 0.14, 0.36);
    cLit = vec3(1.85, 0.92, 1.18);
  }
  vec3 rayScatter = (vec3(betaR.x * 2.1, betaR.y * 1.45, betaR.z * 0.95) * sunTrans + zenithCol) * (0.55 + rayleighPhase * 2.6);
  float hBlend = clamp(horizonOpt * 0.82 * (0.75 + 0.25 * scatterDepth), 0.0, 0.90);
  vec3 sky = mix(rayScatter, horizonCol, hBlend) * dayFactor;
  vec3 mieCol = (isOcean ? vec3(1.35, 1.42, 1.54) : vec3(1.65, 1.08, 0.48)) * sunTrans;
  sky += mieCol * miePhase * mieStrength * (0.35 + 0.65 * horizonOpt) * dayFactor;

  float sunDisc = smoothstep(0.9980, 0.9997, cosTheta) * step(-0.02, sunElev);
  float sunHalo = pow(max(cosTheta, 1e-4), 18.0) * (isOcean ? 1.65 : 2.4) * dayFactor;
  vec3 discCol = (isOcean ? vec3(16.0, 15.8, 14.8) : vec3(18.0, 13.0, 7.5)) * mix(vec3(1.0), sunTrans, 0.45);
  vec3 haloCol = (isOcean ? vec3(1.25, 1.36, 1.48) : vec3(1.6, 1.05, 0.42)) * mix(vec3(1.0), sunTrans, 0.35);
  sky += discCol * sunDisc + haloCol * sunHalo;

  if (elev > 0.02) {
    vec2 cloudUv = ray.xz / max(elev + 0.16, 0.16) * 1.15 + vec2(uCamWorldPos.w * 0.003, 0.0);
    float c = cloudNoise(cloudUv) * 0.62 + cloudNoise(cloudUv * 2.3 + vec2(4.1, 1.7)) * 0.38;
    float density = smoothstep(cloudThresh, 0.78, c) * smoothstep(0.02, 0.18, elev) * (1.0 - smoothstep(0.65, 0.98, elev));
    vec3 cloudCol = mix(cShad, cLit, clamp(pow(max(cosTheta, 1e-4), 2.2) + 0.34, 0.0, 1.0)) * dayFactor;
    sky = mix(sky, cloudCol, density * cloudOpacity);
  }

  float groundMask = smoothstep(0.02, -0.05, elev);
  vec3 groundCol = (isOcean ? vec3(0.08, 0.24, 0.48) : vec3(0.09, 0.11, 0.14)) * (0.14 + 0.86 * dayFactor);
  vec3 col = mix(sky, groundCol, groundMask) + vec3(0.008, 0.015, 0.032) * (1.0 - dayFactor);
  if (uToneMapInline > 0.5) {
    vec3 mapped = acesFilm(max(col * max(uSunScreen.w, 0.25), vec3(0.0)));
    col = pow(max(mapped, vec3(1e-5)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, 1.0);
}
