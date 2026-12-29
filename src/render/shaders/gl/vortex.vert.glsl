#version 300 es
precision highp float;

layout(location = 0) in vec3 aRelPos;
layout(location = 1) in float aAlpha;
layout(location = 2) in vec2 aUv;

uniform mat4 uViewProj;
out float vAlpha;
out vec2 vUv;

void main() {
  gl_Position = uViewProj * vec4(aRelPos, 1.0);
  vAlpha = aAlpha;
  vUv = aUv;
}
