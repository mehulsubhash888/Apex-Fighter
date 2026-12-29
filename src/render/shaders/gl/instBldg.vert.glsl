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

out vec3 vWorldPos;
out vec3 vWorldNrm;
out vec2 vUv;
out float vMatId;
out float vInteriorFlag;
out vec4 vTint;

void main() {
  vec3 scaled = aPos * aInstSizeKind.xyz;
  float c = cos(aInstPosYaw.w);
  float s = sin(aInstPosYaw.w);
  vec3 rotPos = vec3(scaled.x * c + scaled.z * s, scaled.y, -scaled.x * s + scaled.z * c);
  vec3 rotNrm = normalize(vec3(aNrm.x * c + aNrm.z * s, aNrm.y, -aNrm.x * s + aNrm.z * c));
  vec3 wp = aInstPosYaw.xyz + rotPos;
  gl_Position = uViewProj * vec4(wp - uCamWorldPos.xyz, 1.0);
  vWorldPos = wp;
  vWorldNrm = rotNrm;
  vUv = aUv;
  vMatId = aMatId;
  vInteriorFlag = aInstSizeKind.w;
  vTint = aInstTint;
}
