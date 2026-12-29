#version 300 es
precision highp float;

in vec2 vUv;
in vec3 vViewNrm;
in vec3 vRelPos;
out vec4 fragColor;

uniform vec4 uCamWorldPos;
uniform vec4 uClipParams;
uniform vec4 uEntTintAndFx;
uniform vec4 uEntVfxMeta;
uniform float uConeMode; // 0 = continuous Phase 1.1 flame, 1 = vapor cone

float hash21c(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  return fract((q.x + q.y) * dot(q, q + 34.23));
}

float noise2c(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u2 = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21c(i), hash21c(i + vec2(1.0, 0.0)), u2.x),
    mix(hash21c(i + vec2(0.0, 1.0)), hash21c(i + vec2(1.0, 1.0)), u2.x),
    u2.y
  );
}

void main() {
  if (uConeMode > 0.5) {
    float intensity = uEntVfxMeta.y;
    if (intensity < 0.02) discard;
    float fresnel = pow(max(1.0 - abs(dot(normalize(vViewNrm), normalize(-vRelPos))), 1e-4), 1.4);
    float wisp = 0.72 + 0.28 * noise2c(vec2(vUv.x * 12.0, vUv.y * 5.0 - uCamWorldPos.w * 4.5));
    float axial = smoothstep(0.0, 0.18, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
    float alpha = clamp(axial * (0.32 + 0.68 * fresnel) * wisp * intensity * 0.74, 0.0, 0.85);
    fragColor = vec4(vec3(0.96, 0.97, 1.0) * alpha * 1.5, alpha);
    return;
  }

  float intensity = uEntTintAndFx.w;
  if (intensity < 0.02) discard;
  bool isOcean = uClipParams.w > 0.0;
  float t = uCamWorldPos.w;
  vec3 viewDir = normalize(-vRelPos);
  float edgeFeather = pow(max(abs(dot(normalize(vViewNrm), viewDir)), 1e-4), 1.35);
  float v = clamp(vUv.y, 0.0, 1.0);
  float tailFade = exp(-v * 2.15) * (1.0 - smoothstep(0.76, 1.0, v)) * smoothstep(0.0, 0.04, v);
  float turb = noise2c(vec2(vUv.x * 6.0, v * 5.0 - t * 18.0));
  float gentleRipple = 0.86 + 0.14 * cos(v * 22.0 - t * 38.0);
  float coreStrength = clamp(pow(max(1.0 - v, 1e-4), 1.25) * (0.72 + 0.28 * turb) * gentleRipple, 0.0, 1.0);

  if (isOcean) {
    vec3 outerBlue = vec3(0.08, 0.44, 1.55);
    vec3 innerWhite = vec3(1.65, 2.25, 2.85);
    vec3 col = mix(outerBlue, innerWhite, clamp(edgeFeather * coreStrength * 1.15, 0.0, 1.0));
    float alpha = clamp(tailFade * (0.35 + 0.65 * edgeFeather) * intensity * 0.78, 0.0, 0.88);
    fragColor = vec4(col * alpha * 1.15, alpha);
    return;
  }

  // Exact Phase 1.1 Option A Sunset Canyon continuous white-amber -> soft orange -> translucent blue flame.
  vec3 rootWhiteAmber = vec3(2.45, 1.98, 1.18);
  vec3 midOrange = vec3(1.65, 0.68, 0.18);
  vec3 tailBlue = vec3(0.24, 0.46, 1.15);
  vec3 bodyCol = mix(midOrange, tailBlue, smoothstep(0.28, 0.85, v));
  float coreMask = clamp(exp(-v * 3.1) * edgeFeather * (0.75 + 0.25 * turb), 0.0, 1.0);
  vec3 col = mix(bodyCol, rootWhiteAmber, coreMask) * (0.85 + 0.20 * gentleRipple);
  float alpha = clamp(tailFade * (0.28 + 0.72 * edgeFeather) * intensity * 0.76, 0.0, 0.86);
  fragColor = vec4(col * alpha * 1.08, alpha);
}
