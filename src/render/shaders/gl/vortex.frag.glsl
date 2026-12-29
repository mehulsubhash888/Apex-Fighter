#version 300 es
precision highp float;

in float vAlpha;
in vec2 vUv;
out vec4 fragColor;

uniform vec4 uClipParams;

void main() {
  float edge = pow(max(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265), 1e-4), 1.25);
  bool isOcean = uClipParams.w > 0.0;
  float alpha = clamp(vAlpha * edge * (isOcean ? 0.90 : 0.82), 0.0, 0.92);
  vec3 col = isOcean ? vec3(1.42, 1.48, 1.56) : vec3(1.35, 1.28, 1.16);
  fragColor = vec4(col * alpha, alpha);
}
