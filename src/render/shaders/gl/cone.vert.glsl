#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aMatId;

uniform mat4 uViewProj;
uniform vec4 uCamWorldPos;
uniform vec4 uClipParams;
uniform vec4 uEntRelPos;
uniform vec4 uEntQuat;
uniform vec4 uEntTintAndFx;
uniform vec4 uEntVfxMeta;
uniform vec4 uEntNozzleAnchor;
uniform float uConeMode; // 0 = shock exhaust flame, 1 = transonic vapor cone

out vec2 vUv;
out vec3 vViewNrm;
out vec3 vRelPos;

vec3 rotateByQuat(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

void main() {
  vec3 local;
  if (uConeMode < 0.5) {
    float intensity = uEntTintAndFx.w;
    bool isOcean = uClipParams.w > 0.0;
    bool isMissile = uEntVfxMeta.z > 0.5;
    float plumeLen = isMissile
      ? mix(0.6, 2.2, intensity)
      : mix(0.2, isOcean ? 8.8 : 11.8, intensity) * max(uEntNozzleAnchor.w, 0.3);
    float radScale = isMissile
      ? 0.16
      : (isOcean ? 0.38 : 0.42) * max(uEntNozzleAnchor.w, 0.3);
    local = vec3(
      uEntNozzleAnchor.x + aPos.x * radScale,
      uEntNozzleAnchor.y + aPos.y * radScale,
      (uEntNozzleAnchor.z - 0.18) + aPos.z * plumeLen
    ) * max(uEntRelPos.w, 0.1);
  } else {
    float vScale = max(uEntVfxMeta.w, 0.5);
    local = vec3(aPos.x * 6.2 * vScale, aPos.y * 6.2 * vScale, -0.8 + aPos.z * 6.4 * vScale) * max(uEntRelPos.w, 0.1);
  }
  vec3 rel = uEntRelPos.xyz + rotateByQuat(uEntQuat, local);
  gl_Position = uViewProj * vec4(rel, 1.0);
  vUv = aUv;
  vViewNrm = normalize(rotateByQuat(uEntQuat, aNrm));
  vRelPos = rel;
}
