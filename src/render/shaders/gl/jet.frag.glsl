#version 300 es
precision highp float;

in vec3 vRelPos;
in vec3 vWorldNrm;
in vec2 vUv;
in float vMatId;
out vec4 fragColor;

uniform vec4 uCamWorldPos;
uniform vec4 uSunDir;
uniform vec4 uClipParams;
uniform vec4 uSunScreen;
uniform vec4 uEntTintAndFx;
uniform sampler2D uEnvTex;
uniform sampler2D uBrdfLut;
uniform sampler2D uJetSkinTex;
uniform float uToneMapInline;

vec3 sampleEnvMip(vec3 dir, float roughness) {
  vec3 d = normalize(dir);
  float theta = atan(d.z, d.x);
  float uCoord = fract(theta / (2.0 * 3.14159265) + 1.0);
  float vCoord = clamp(0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.14159265, 0.01, 0.99);
  float mip = clamp(roughness * 4.0, 0.0, 4.0);
  return textureLod(uEnvTex, vec2(uCoord, vCoord), mip).rgb * 4.0;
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
  if (vMatId >= 2.5 && vMatId < 4.5) {
    float blink = 0.45 + 0.55 * step(0.18, fract(uCamWorldPos.w * 1.6));
    vec3 navCol = vMatId >= 3.5 ? vec3(0.20, 3.2, 0.42) : vec3(3.2, 0.20, 0.15);
    fragColor = vec4(finish(navCol * (0.45 + 0.75 * blink)), 1.0);
    return;
  }
  vec3 nrm = normalize(vWorldNrm);
  vec3 viewDir = normalize(-vRelPos);
  vec3 sunDir = normalize(uSunDir.xyz);
  float dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  float ndotv = clamp(dot(nrm, viewDir), 0.001, 1.0);
  float ndotl = max(dot(nrm, sunDir), 0.0);

  vec4 skinTex = texture(uJetSkinTex, vUv * 1.6);
  vec3 baseColor = uEntTintAndFx.rgb * (0.74 + 0.36 * skinTex.rgb);
  float roughness = clamp(skinTex.a, 0.46, 0.74);
  float metalness = 0.16;
  bool isCanopyGlass = false;

  if (vMatId > 0.5 && vMatId < 1.5) {
    baseColor = vec3(0.035, 0.052, 0.072);
    roughness = 0.06;
    metalness = 0.08;
    isCanopyGlass = true;
  } else if (vMatId >= 1.5 && vMatId < 2.5) {
    baseColor = mix(vec3(0.11, 0.12, 0.15), vec3(0.24, 0.17, 0.26), smoothstep(0.20, 0.92, vUv.y));
    roughness = 0.30;
    metalness = 0.88;
  } else if (vMatId >= 4.5 && vMatId < 5.5) {
    baseColor = vec3(0.11, 0.125, 0.145) * (0.86 + 0.22 * skinTex.rgb);
    roughness = 0.74;
    metalness = 0.08;
  } else if (vMatId >= 5.5) {
    baseColor = vec3(0.022, 0.026, 0.034);
    roughness = 0.92;
    metalness = 0.03;
  }

  float ventralAo = 0.68 + 0.32 * clamp(nrm.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 envSpec = sampleEnvMip(reflect(-viewDir, nrm), roughness);
  vec3 envDiff = sampleEnvMip(nrm, 1.0) * 0.55 + vec3(0.07, 0.10, 0.15);
  vec2 brdf = texture(uBrdfLut, vec2(ndotv, roughness)).rg;
  vec3 f0 = isCanopyGlass ? vec3(0.06, 0.06, 0.07) : mix(vec3(0.04), baseColor, metalness);
  float oceanScale = uClipParams.w > 0.0 ? 0.42 : 0.78;
  vec3 h = normalize(sunDir + viewDir);

  if (isCanopyGlass) {
    float fresnel = 0.06 + 0.94 * pow(max(1.0 - ndotv, 1e-4), 3.6);
    vec3 amberSheen = vec3(0.55, 0.38, 0.12) * pow(max(1.0 - ndotv, 1e-4), 2.4) * 0.34;
    vec3 sunGlint = vec3(2.4, 2.25, 2.0) * pow(max(dot(nrm, h), 1e-4), 220.0) * dayFactor * 0.92;
    fragColor = vec4(finish(baseColor + (envSpec * 0.42 * oceanScale + amberSheen) * fresnel + sunGlint), 1.0);
    return;
  }

  vec3 specIbl = envSpec * (f0 * brdf.x + vec3(brdf.y)) * oceanScale * 0.58;
  vec3 diffIbl = envDiff * baseColor * (1.0 - metalness * 0.72) * (uClipParams.w > 0.0 ? 0.28 : 0.42) * ventralAo;
  vec3 directSpec = pow(max(dot(nrm, h), 1e-4), mix(140.0, 10.0, roughness)) * f0 * dayFactor * (uClipParams.w > 0.0 ? 1.05 : 1.45);
  vec3 directDiff = baseColor * (1.0 - metalness * 0.75) * ndotl * dayFactor * (uClipParams.w > 0.0 ? 1.18 : 1.58) * ventralAo;
  vec3 rimCol = uClipParams.w > 0.0 ? vec3(0.55, 0.74, 0.96) : vec3(0.95, 0.72, 0.46);
  vec3 rim = pow(max(1.0 - ndotv, 1e-4), 3.6) * rimCol * dayFactor * (uClipParams.w > 0.0 ? 0.16 : 0.24);
  fragColor = vec4(finish(diffIbl + specIbl + directDiff + directSpec + rim), 1.0);
}
