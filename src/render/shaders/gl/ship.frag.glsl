#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vWorldNrm;
in vec2 vUv;
in float vMatId;
in float vInteriorFlag;
in vec4 vTint;
out vec4 fragColor;

uniform vec4 uCamWorldPos;
uniform vec4 uSunDir;
uniform vec4 uClipParams;
uniform vec4 uSunScreen;
uniform vec4 uPostParams;
uniform sampler2D uEnvTex;
uniform sampler2D uBuildingTex;
uniform sampler2D uRunwayTex;
uniform float uToneMapInline;

vec3 sampleEnvMip(vec3 dir, float roughness) {
  vec3 d = normalize(dir);
  float theta = atan(d.z, d.x);
  float uCoord = fract(theta / (2.0 * 3.14159265) + 1.0);
  float vCoord = clamp(0.5 - asin(clamp(d.y, -1.0, 1.0)) / 3.14159265, 0.01, 0.99);
  return textureLod(uEnvTex, vec2(uCoord, vCoord), clamp(roughness * 4.0, 0.0, 4.0)).rgb * 4.0;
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
  vec3 nrm = normalize(vWorldNrm);
  vec3 relPos = vWorldPos - uCamWorldPos.xyz;
  vec3 sunDir = normalize(uSunDir.xyz);
  float dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  float ndotl = max(dot(nrm, sunDir), 0.0);
  vec3 tex = texture(uBuildingTex, vUv * 2.0).rgb;

  vec3 albedo = vec3(0.18, 0.21, 0.26) * (0.65 + 0.55 * tex);
  if (vMatId > 0.5 && vMatId < 1.5) {
    albedo = vInteriorFlag > 1.5
      ? vec3(0.58, 0.28, 0.16) * (0.7 + 0.5 * tex)
      : texture(uRunwayTex, vUv).rgb * 1.15;
  } else if (vMatId >= 1.5) {
    albedo = vec3(0.38, 0.42, 0.47) * (0.7 + 0.5 * tex);
  }
  float waterY = uClipParams.w;
  if (waterY > 0.0 && vInteriorFlag < 1.5) {
    float wet = 1.0 - smoothstep(waterY, waterY + 6.5, vWorldPos.y);
    albedo *= mix(1.0, 0.48, wet);
  }
  float health01 = clamp(vTint.w, 0.0, 1.0);
  vec3 burnGlow = (1.0 - health01) * vec3(1.15, 0.36, 0.08) * (0.65 + 0.35 * sin(uCamWorldPos.w * 7.0));
  albedo *= mix(0.45, 1.0, health01);
  vec3 viewDir = normalize(-relPos);
  vec3 envRefl = sampleEnvMip(reflect(-viewDir, nrm), 0.12) * 0.16 * dayFactor;
  vec3 lit = albedo * (vec3(0.22, 0.28, 0.38) + vec3(2.4, 2.32, 2.15) * ndotl * dayFactor) + envRefl + burnGlow * 0.42;

  if (vMatId >= 1.5 && abs(nrm.y) < 0.35 && vInteriorFlag < 1.5 && vWorldPos.y > max(waterY, 0.0) + 18.0) {
    vec2 winUv = fract(vUv * vec2(6.0, 3.0));
    float pane = step(0.14, winUv.x) * step(winUv.x, 0.86) * step(0.28, winUv.y) * step(winUv.y, 0.72);
    if (pane > 0.5) {
      vec3 glassRefl = sampleEnvMip(reflect(-viewDir, nrm), 0.08) * 0.45;
      if (uPostParams.w < 0.5) {
        vec3 warmBridge = vec3(1.45, 1.05, 0.52) * (0.35 + 0.65 * (1.0 - dayFactor));
        lit = mix(lit, vec3(0.08, 0.16, 0.24) + glassRefl + warmBridge, 0.85);
      } else {
        vec2 roomUv = (winUv - vec2(0.14, 0.28)) / vec2(0.72, 0.44);
        vec3 rawTan = cross(vec3(0.0, 1.0, 0.0), nrm);
        vec3 tangent = rawTan / max(length(rawTan), 1e-4);
        vec3 bitangent = normalize(cross(nrm, tangent));
        vec3 rayIn = vec3(dot(-viewDir, tangent), dot(-viewDir, bitangent), dot(-viewDir, -nrm));
        vec3 safeRay = vec3(
          (rayIn.x < 0.0 ? -1.0 : 1.0) * max(abs(rayIn.x), 1e-5),
          (rayIn.y < 0.0 ? -1.0 : 1.0) * max(abs(rayIn.y), 1e-5),
          max(abs(rayIn.z), 1e-5)
        );
        vec3 roomPos = vec3(roomUv.x * 2.0 - 1.0, roomUv.y * 2.0 - 1.0, 0.0);
        vec3 targetPlanes = vec3(safeRay.x > 0.0 ? 1.0 : -1.0, safeRay.y > 0.0 ? 1.0 : -1.0, 1.0);
        vec3 tWall = (targetPlanes - roomPos) / safeRay;
        vec3 hit = roomPos + safeRay * min(min(tWall.x, tWall.y), tWall.z);
        vec3 consoleGlow = step(hit.y, -0.35) * step(0.55, hit.z) * vec3(0.12, 0.95, 1.15) * (0.45 + 0.55 * step(0.3, fract(hit.x * 3.0)));
        vec3 overhead = step(0.75, hit.y) * step(0.3, hit.z) * vec3(1.45, 1.05, 0.52) * (0.35 + 0.75 * (1.0 - dayFactor));
        lit = mix(lit, vec3(0.06, 0.12, 0.20) * (1.1 - hit.z * 0.45) + consoleGlow + overhead + glassRefl, 0.88);
      }
    }
  }
  float dist = length(relPos);
  int styleId = int(floor(uPostParams.z + 0.5));
  if (uClipParams.w > 0.0) {
    float fogDist = 1.0 - exp(-max(dist - 680.0, 0.0) * 0.00014);
    vec3 skyHorizon = vec3(0.48, 0.72, 1.02) * dayFactor;
    if (styleId == 1) skyHorizon = vec3(0.64, 0.84, 1.08) * dayFactor;
    else if (styleId == 2) skyHorizon = vec3(0.42, 0.90, 1.02) * dayFactor;
    else if (styleId == 4) skyHorizon = vec3(1.04, 0.76, 0.48) * dayFactor;
    lit = mix(lit, skyHorizon, clamp(fogDist, 0.0, 0.84));
  }
  fragColor = vec4(finish(lit), 1.0);
}
