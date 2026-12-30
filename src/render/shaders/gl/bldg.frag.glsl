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

vec3 applyFog(vec3 color, vec3 relPos, float alt) {
  vec3 sunDir = normalize(uSunDir.xyz);
  float dist = length(relPos);
  float dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  int styleId = int(floor(uPostParams.z + 0.5));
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
  vec3 nrm = normalize(vWorldNrm);
  vec3 relPos = vWorldPos - uCamWorldPos.xyz;
  vec3 sunDir = normalize(uSunDir.xyz);
  float dayFactor = smoothstep(-0.15, 0.22, sunDir.y);
  float nightFactor = 1.0 - dayFactor;
  vec3 viewDir = normalize(-relPos);
  float ndotl = max(dot(nrm, sunDir), 0.0);

  vec3 albedo = vTint.rgb * texture(uBuildingTex, vUv).rgb * 1.3;
  if (vTint.r < 0.26 && vInteriorFlag < 0.5) {
    albedo = texture(uRunwayTex, vUv).rgb;
  }
  vec3 color = albedo * (vec3(0.15, 0.20, 0.30) + vec3(2.4, 1.95, 1.55) * ndotl * dayFactor);

  if (vInteriorFlag > 0.5 && vMatId < 0.5) {
    vec2 cellUv = fract(vUv * vec2(3.0, 2.0));
    float frameMask = step(0.08, cellUv.x) * step(cellUv.x, 0.92) * step(0.12, cellUv.y) * step(cellUv.y, 0.88);
    if (frameMask > 0.5) {
      vec3 glassRefl = sampleEnvMip(reflect(-viewDir, nrm), 0.08) * 0.35;
      if (uPostParams.w < 0.5) {
        vec3 flatTint = vec3(0.18, 0.24, 0.30) + vec3(1.5, 1.05, 0.48) * (0.28 + 0.85 * nightFactor) * max(vTint.w, 0.25);
        color = mix(color, flatTint + glassRefl, 0.90);
      } else {
        vec2 roomUv = (cellUv - vec2(0.08, 0.12)) / vec2(0.84, 0.76);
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
        float tHit = min(min(tWall.x, tWall.y), tWall.z);
        vec3 hit = roomPos + safeRay * tHit;
        bool isCeil = tWall.y <= tWall.x && tWall.y <= tWall.z && safeRay.y > 0.0;
        bool isFloor = tWall.y <= tWall.x && tWall.y <= tWall.z && safeRay.y < 0.0;
        bool isBack = tWall.z <= tWall.x && tWall.z <= tWall.y;
        float rib = step(0.92, abs(sin(hit.z * 7.5))) * 0.25;
        float depthAo = 1.0 - smoothstep(0.0, 1.0, hit.z) * 0.42;
        vec3 roomCol = vec3(0.22, 0.28, 0.36) * depthAo;
        if (isFloor) {
          float tile = step(0.90, fract(hit.x * 2.0)) + step(0.90, fract(hit.z * 2.0));
          roomCol = mix(vec3(0.14, 0.16, 0.18), vec3(0.24, 0.26, 0.28), clamp(tile, 0.0, 1.0)) * depthAo;
        } else if (isCeil) {
          float strip = step(abs(hit.x), 0.35) * step(0.15, fract(hit.z * 1.5)) * step(fract(hit.z * 1.5), 0.65);
          roomCol = mix(vec3(0.16, 0.18, 0.22), vec3(2.4, 1.85, 1.05) * (0.5 + 1.4 * nightFactor), strip);
        } else if (isBack) {
          float bay = smoothstep(0.0, 1.0, hit.y * 0.5 + 0.5);
          roomCol = vec3(0.18, 0.24, 0.32) * (0.45 + 0.55 * bay) * (1.0 - rib);
        }
        vec3 warmLamp = vec3(2.2, 1.55, 0.72) * (0.28 + 1.65 * nightFactor) * max(vTint.w, 0.28);
        color = mix(color, roomCol * (0.35 + 0.75 * dayFactor) + warmLamp * (0.35 + 0.65 * depthAo) + glassRefl, 0.94);
      }
    }
  }
  fragColor = vec4(finish(applyFog(color, relPos, vWorldPos.y)), 1.0);
}
