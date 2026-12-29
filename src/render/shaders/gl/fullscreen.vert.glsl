#version 300 es
precision highp float;

out vec2 vUv;
out vec2 vFboUv;

void main() {
  vec2 positions[3] = vec2[3](
    vec2(-1.0, -1.0),
    vec2(3.0, -1.0),
    vec2(-1.0, 3.0)
  );
  vec2 p = positions[gl_VertexID];
  gl_Position = vec4(p, 0.0, 1.0);
  vUv = p * vec2(0.5, -0.5) + vec2(0.5, 0.5);
  vFboUv = p * 0.5 + vec2(0.5, 0.5);
}
