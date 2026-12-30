#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aMatId;
layout(location = 4) in vec4 aInstPosYaw;
layout(location = 5) in vec4 aInstSizeKind;
layout(location = 6) in vec4 aInstTint;

uniform mat4 uViewProj;
uniform vec4 uCamWorldPos;
uniform float uIsShip;

out vec3 vWorldPos;
out vec3 vWorldNrm;
out vec2 vUv;
out float vMatId;
out float vInteriorFlag;
out vec4 vTint;

void main() {
  vec3 scaled = aPos * aInstSizeKind.xyz;
  vec3 pLocal = scaled;
  vec3 nLocal = aNrm;
  if (uIsShip > 0.5) {
    float roll = aInstTint.x;
    float pitch = aInstTint.y;
    float cr = cos(roll); float sr = sin(roll);
    float cp = cos(pitch); float sp = sin(pitch);
    vec3 pRoll = vec3(pLocal.x * cr - pLocal.y * sr, pLocal.x * sr + pLocal.y * cr, pLocal.z);
    vec3 nRoll = vec3(nLocal.x * cr - nLocal.y * sr, nLocal.x * sr + nLocal.y * cr, nLocal.z);
    pLocal = vec3(pRoll.x, pRoll.y * cp - pRoll.z * sp, pRoll.y * sp + pRoll.z * cp);
    nLocal = vec3(nRoll.x, nRoll.y * cp - nRoll.z * sp, nRoll.y * sp + nRoll.z * cp);
  }
  float c = cos(aInstPosYaw.w);
  float s = sin(aInstPosYaw.w);
  vec3 rotPos = vec3(pLocal.x * c + pLocal.z * s, pLocal.y, -pLocal.x * s + pLocal.z * c);
  vec3 rotNrm = normalize(vec3(nLocal.x * c + nLocal.z * s, nLocal.y, -nLocal.x * s + nLocal.z * c));
  vec3 wp = aInstPosYaw.xyz + rotPos;
  gl_Position = uViewProj * vec4(wp - uCamWorldPos.xyz, 1.0);
  vWorldPos = wp;
  vWorldNrm = rotNrm;
  vUv = aUv;
  vMatId = aMatId;
  vInteriorFlag = aInstSizeKind.w;
  vTint = aInstTint;
}
