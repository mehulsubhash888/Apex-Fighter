#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aMatId;

uniform mat4 uViewProj;
uniform vec4 uEntRelPos;
uniform vec4 uEntQuat;

out vec3 vRelPos;
out vec3 vWorldNrm;
out vec2 vUv;
out float vMatId;

vec3 rotateByQuat(vec4 q, vec3 v) {
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

void main() {
  float s = max(uEntRelPos.w, 0.1);
  vec3 rel = uEntRelPos.xyz + rotateByQuat(uEntQuat, aPos * s);
  gl_Position = uViewProj * vec4(rel, 1.0);
  vRelPos = rel;
  vWorldNrm = normalize(rotateByQuat(uEntQuat, aNrm));
  vUv = aUv;
  vMatId = aMatId;
}
