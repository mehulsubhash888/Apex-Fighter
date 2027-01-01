#version 300 es
precision highp float;

in float vAlpha;
in vec4 vUvStyle;
out vec4 fragColor;

uniform vec4 uCamWorldPos;
uniform vec4 uSunDir;
uniform vec4 uClipParams;

void main() {
  float u = clamp(vUvStyle.x, 0.0, 1.0);
  float v = clamp(vUvStyle.y, 0.0, 1.0);
  float styleId = vUvStyle.z;
  float detail = vUvStyle.w;
  float edgeDist = abs(u - 0.5) * 2.0;
  float dayFactor = smoothstep(-0.18, 0.25, normalize(uSunDir.xyz).y);

  // Style 0: Player 30mm rapid-fire tapered light streak (ice-white tip -> HUD cyan tail + dark contrast rim)
  if (styleId < 0.5) {
    float taper = mix(0.14, 1.0, smoothstep(0.0, 0.84, v)) * (1.0 - smoothstep(0.90, 1.0, v) * 0.28);
    float core = 1.0 - smoothstep(0.0, max(taper * 0.52, 0.04), edgeDist);
    float body = 1.0 - smoothstep(0.0, max(taper * 0.92, 0.06), edgeDist);
    float halo = (1.0 - smoothstep(max(taper * 0.65, 0.05), min(taper + 0.32, 1.0), edgeDist)) * detail;
    float axial = pow(max(v, 1e-4), 1.25) * (1.0 - smoothstep(0.95, 1.0, v));
    vec3 tipCol = mix(vec3(0.18, 0.90, 1.15), vec3(1.45, 1.58, 1.68), smoothstep(0.55, 0.95, v));
    vec3 col = mix(vec3(0.02, 0.055, 0.12), tipCol, clamp(body * 0.84 + core * 0.52, 0.0, 1.0));
    float alpha = clamp((body * 0.90 + halo * 0.52) * axial * vAlpha, 0.0, 0.94);
    if (alpha < 0.015) discard;
    fragColor = vec4(col * alpha, alpha);
    return;
  }

  // Style 1: Enemy AA flak dart (pale amber tip -> HUD signal-red tail + dark charcoal rim)
  if (styleId < 1.5) {
    float taper = mix(0.18, 1.0, smoothstep(0.0, 0.78, v)) * (1.0 - smoothstep(0.88, 1.0, v) * 0.25);
    float core = 1.0 - smoothstep(0.0, max(taper * 0.50, 0.05), edgeDist);
    float body = 1.0 - smoothstep(0.0, max(taper * 0.95, 0.07), edgeDist);
    float halo = (1.0 - smoothstep(max(taper * 0.62, 0.06), min(taper + 0.36, 1.0), edgeDist)) * detail;
    float axial = pow(max(v, 1e-4), 1.05) * (1.0 - smoothstep(0.95, 1.0, v));
    vec3 tipCol = mix(vec3(1.12, 0.18, 0.14), vec3(1.56, 0.88, 0.42), smoothstep(0.58, 0.94, v));
    vec3 col = mix(vec3(0.07, 0.025, 0.025), tipCol, clamp(body * 0.80 + core * 0.58, 0.0, 1.0));
    float alpha = clamp((body * 0.90 + halo * 0.46) * axial * vAlpha, 0.0, 0.94);
    if (alpha < 0.015) discard;
    fragColor = vec4(col * alpha, alpha);
    return;
  }

  // Styles 2/3/4: Guided missile exhaust ribbons (high-contrast rimmed vapor smoke + restrained ignition neck)
  bool isAgm = styleId > 2.5 && styleId < 3.5;
  bool isEnemy = styleId > 3.5;
  float wisp = 1.0;
  if (detail > 0.5) {
    float waveA = 0.5 + 0.5 * sin(v * 26.0 - uCamWorldPos.w * 8.5 + u * 3.14159);
    float waveB = 0.5 + 0.5 * sin(v * 15.0 - uCamWorldPos.w * 4.2 - u * 2.2);
    wisp = 0.86 + 0.14 * (waveA * 0.6 + waveB * 0.4);
  }
  float neck = smoothstep(0.80, 0.97, v);
  float inner = exp(-pow(edgeDist * (isEnemy ? 2.5 : 2.35), 2.0));
  float outerRim = (1.0 - smoothstep(0.45, 0.98, edgeDist)) * (0.55 + 0.45 * detail);
  float smokeLight = 0.42 + 0.58 * dayFactor;

  vec3 smokeCore = isEnemy
    ? vec3(0.32, 0.14, 0.13)
    : isAgm
      ? vec3(0.88, 0.84, 0.76) * smokeLight
      : vec3(0.82, 0.91, 0.98) * smokeLight;
  vec3 smokeEdge = isEnemy
    ? vec3(0.06, 0.05, 0.06)
    : isAgm
      ? vec3(0.14, 0.12, 0.10)
      : vec3(0.11, 0.16, 0.23);
  vec3 neckCol = isEnemy
    ? vec3(1.58, 0.34, 0.20)
    : isAgm
      ? vec3(1.68, 1.18, 0.52)
      : vec3(1.48, 1.68, 1.82);

  // Subtle sky-contrast boost on bright daytime ocean scenes so plumes never wash out.
  float skyContrast = uClipParams.w > 0.0 ? 0.78 : 0.64;
  vec3 baseTrail = mix(smokeEdge, smokeCore, clamp(inner * (isEnemy ? 0.78 : 1.02), 0.0, 1.0));
  vec3 col = mix(baseTrail, neckCol, neck * inner);
  float axial = smoothstep(0.0, 0.10, v) * (1.0 - smoothstep(0.985, 1.0, v) * 0.2);
  float alpha = clamp((inner * 0.76 + outerRim * skyContrast + neck * inner * 0.32) * axial * wisp * vAlpha, 0.0, 0.90);
  if (alpha < 0.015) discard;
  fragColor = vec4(col * alpha, alpha);
}
