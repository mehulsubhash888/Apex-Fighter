#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
in vec2 vFboUv;
out vec4 fragColor;

uniform vec4 uSunDir;
uniform vec4 uAtmoParams;
uniform vec4 uSunScreen;
uniform vec4 uClipParams;
uniform vec4 uPostParams;
uniform sampler2D uHdrScene;
uniform sampler2D uSceneDepth;
uniform vec2 uTexDims;

float interleavedGradientNoise(vec2 px) {
  return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
}

vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3(0.0), vec3(1.0));
}

void main() {
  vec2 uv = vFboUv;
  vec3 hdr = texture(uHdrScene, uv).rgb;
  vec2 invDims = vec2(1.0) / max(uTexDims, vec2(1.0));

  if (uPostParams.x > 0.5) {
    float bThresh = uClipParams.w > 0.0 ? 1.85 : 1.75;
    vec3 bloom = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float ang = float(i) * 0.785398;
      vec2 dir = vec2(cos(ang), sin(ang));
      vec3 s1 = texture(uHdrScene, clamp(uv + dir * invDims * 6.0, vec2(0.001), vec2(0.999))).rgb;
      vec3 s2 = texture(uHdrScene, clamp(uv + dir * invDims * 16.0, vec2(0.001), vec2(0.999))).rgb;
      bloom += max(s1 - vec3(bThresh), vec3(0.0)) * 0.7 + max(s2 - vec3(bThresh + 0.35), vec3(0.0)) * 0.4;
    }
    hdr += (bloom / 8.0) * (uClipParams.w > 0.0 ? 0.26 : 0.36);
  }

  int steps = int(clamp(uAtmoParams.w, 0.0, 24.0));
  float sunVis = clamp(uSunScreen.z, 0.0, 1.0);
  if (steps > 0 && sunVis > 0.01 && uSunDir.y > -0.05) {
    vec2 sunUv = vec2(uSunScreen.x * 0.5 + 0.5, uSunScreen.y * 0.5 + 0.5);
    vec2 radial = (sunUv - uv) * (0.86 / float(steps));
    vec2 sampleUv = uv + radial * interleavedGradientNoise(gl_FragCoord.xy);
    float illumDecay = 1.0;
    vec3 shafts = vec3(0.0);
    for (int i = 0; i < 24; i++) {
      if (i >= steps) break;
      sampleUv = clamp(sampleUv + radial, vec2(0.001), vec2(0.999));
      ivec2 px = ivec2(clamp(sampleUv * uTexDims, vec2(0.0), uTexDims - vec2(1.0)));
      if (texelFetch(uSceneDepth, px, 0).r >= 0.9999) {
        vec3 s = texture(uHdrScene, sampleUv).rgb;
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        shafts += min(s, vec3(6.5)) * smoothstep(1.1, 3.2, lum) * illumDecay;
      }
      illumDecay *= 0.93;
    }
    float offFade = 1.0 - smoothstep(0.95, 1.85, length(sunUv - vec2(0.5)));
    hdr += (shafts / float(steps)) * max(uPostParams.y, 0.42) * sunVis * offFade * smoothstep(-0.05, 0.12, uSunDir.y);
  }

  float vig = 1.0 - smoothstep(0.55, 0.98, length(uv - vec2(0.5))) * 0.22;
  vec3 exposed = max(hdr * max(uSunScreen.w, 0.25) * vig, vec3(0.0));
  vec3 mapped = acesFilm(exposed);
  fragColor = vec4(pow(max(mapped, vec3(1e-5)), vec3(1.0 / 2.2)), 1.0);
}
