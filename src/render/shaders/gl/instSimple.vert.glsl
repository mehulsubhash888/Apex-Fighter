#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aMatId;
layout(location = 4) in vec4 aInstPosScale;
layout(location = 5) in vec4 aInstTint;

uniform mat4 uViewProj;
uniform vec4 uCamWorldPos;
uniform vec4 uCamQuat;
uniform int uMode; // 0=tree/boulder, 1=wake, 2=cloud, 3=gate, 4=particle

out vec3 vWorldPos;
out vec3 vWorldNrm;
out vec2 vUv;
out vec4 vTint;
out float vMatId;
out float vSeed;

vec3 rotateByQuat(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

void main() {
  if (uMode == 1) {
    float c = cos(aInstPosScale.w); float s = sin(aInstPosScale.w);
    vec3 sp = vec3(aPos.x * aInstTint.x, aPos.y, aPos.z * aInstTint.y);
    vec3 wp = aInstPosScale.xyz + vec3(sp.x * c + sp.z * s, sp.y, -sp.x * s + sp.z * c);
    gl_Position = uViewProj * vec4(wp - uCamWorldPos.xyz, 1.0);
    vWorldPos = wp; vWorldNrm = vec3(0.0, 1.0, 0.0); vUv = aUv; vTint = aInstTint; vMatId = aInstTint.w; vSeed = 0.0;
    return;
  }
  if (uMode == 2) {
    float drift = uCamWorldPos.w * 7.5;
    float wrappedX = mod(aInstPosScale.x + drift + 36000.0, 7200.0) - 3600.0;
    vec3 right = rotateByQuat(uCamQuat, vec3(1.0, 0.0, 0.0));
    vec3 up = rotateByQuat(uCamQuat, vec3(0.0, 1.0, 0.0));
    vec3 rel = vec3(wrappedX, aInstPosScale.y, aInstPosScale.z) - uCamWorldPos.xyz + (right * aPos.x * 2.5 + up * aPos.y * 0.9) * aInstPosScale.w;
    gl_Position = uViewProj * vec4(rel, 1.0);
    vWorldPos = uCamWorldPos.xyz + rel; vWorldNrm = vec3(0.0, 1.0, 0.0); vUv = aUv; vTint = aInstTint; vMatId = 0.0; vSeed = aInstTint.w * 17.3;
    return;
  }
  if (uMode == 4) {
    vec3 right = rotateByQuat(uCamQuat, vec3(1.0, 0.0, 0.0));
    vec3 up = rotateByQuat(uCamQuat, vec3(0.0, 1.0, 0.0));
    vec3 rel = aInstPosScale.xyz + (right * aPos.x + up * aPos.y) * aInstPosScale.w;
    gl_Position = uViewProj * vec4(rel, 1.0);
    vWorldPos = uCamWorldPos.xyz + rel; vWorldNrm = vec3(0.0, 1.0, 0.0); vUv = aUv; vTint = aInstTint; vMatId = 0.0; vSeed = 0.0;
    return;
  }
  // mode 0 (tree / boulder) or mode 3 (gate)
  float c = cos(aInstTint.w); float s = sin(aInstTint.w);
  vec3 sp = aPos * aInstPosScale.w;
  vec3 wp = aInstPosScale.xyz + vec3(sp.x * c + sp.z * s, sp.y, -sp.x * s + sp.z * c);
  gl_Position = uViewProj * vec4(wp - uCamWorldPos.xyz, 1.0);
  vWorldPos = wp;
  vWorldNrm = normalize(vec3(aNrm.x * c + aNrm.z * s, aNrm.y, -aNrm.x * s + aNrm.z * c));
  vUv = uMode == 3 ? aPos.xy : aUv;
  vTint = aInstTint;
  vMatId = aMatId;
  vSeed = 0.0;
}
