#version 300 es
precision highp float;

layout(location = 0) in vec4 aCellAndLevel;

uniform mat4 uViewProj;
uniform vec4 uCamWorldPos;
uniform vec4 uTerrainParams;
uniform vec4 uClipParams;
uniform sampler2D uTerrainField;

out vec3 vWorldPos;
out vec3 vNormal;
out float vCurvature;
out float vDist;
out float vRawAlt;

vec4 loadTerrainTexel(int ix, int iz, int texSize) {
  int wx = ((ix % texSize) + texSize) % texSize;
  int wz = ((iz % texSize) + texSize) % texSize;
  return texelFetch(uTerrainField, ivec2(wx, wz), 0);
}

vec4 sampleTerrainBilinear(vec2 worldXZ) {
  float extent = max(uTerrainParams.z, 1.0);
  float texSizeF = max(uTerrainParams.w, 2.0);
  int texSize = int(texSizeF);
  vec2 wrapped = fract((worldXZ - uTerrainParams.xy) / extent);
  vec2 fCoord = wrapped * (texSizeF - 1.0);
  vec2 base = floor(fCoord);
  vec2 fracPart = fCoord - base;
  int x0 = int(base.x);
  int z0 = int(base.y);
  vec4 t00 = loadTerrainTexel(x0, z0, texSize);
  vec4 t10 = loadTerrainTexel(x0 + 1, z0, texSize);
  vec4 t01 = loadTerrainTexel(x0, z0 + 1, texSize);
  vec4 t11 = loadTerrainTexel(x0 + 1, z0 + 1, texSize);
  return mix(mix(t00, t10, fracPart.x), mix(t01, t11, fracPart.x), fracPart.y);
}

void main() {
  float spacing = max(aCellAndLevel.w, 0.5);
  float snapStep = 2.0 * spacing;
  vec2 snappedCenter = round(uCamWorldPos.xz / snapStep) * snapStep;
  vec2 worldXZ = snappedCenter + aCellAndLevel.xy * spacing;
  vec4 fineSample = sampleTerrainBilinear(worldXZ);
  vec2 coarseGrid = round(worldXZ / snapStep) * snapStep;
  vec4 coarseSample = sampleTerrainBilinear(coarseGrid);
  float halfExtent = max(uClipParams.y * 0.5 * spacing, 1.0);
  float ringDist = max(abs(worldXZ.x - snappedCenter.x), abs(worldXZ.y - snappedCenter.y));
  float morph = smoothstep(halfExtent * 0.72, halfExtent * 0.96, ringDist);
  float height = mix(fineSample.x, coarseSample.x, morph) - aCellAndLevel.z * 0.16;

  float nx = mix(fineSample.y, coarseSample.y, morph);
  float nz = mix(fineSample.z, coarseSample.z, morph);
  float ny = sqrt(max(1.0 - nx * nx - nz * nz, 0.04));
  float waterLevel = uClipParams.w;
  float clampedY = waterLevel > 0.0 ? max(height, waterLevel) : height;
  vec3 worldPos = vec3(worldXZ.x, clampedY, worldXZ.y);
  vec3 relPos = worldPos - uCamWorldPos.xyz;

  gl_Position = uViewProj * vec4(relPos, 1.0);
  vWorldPos = worldPos;
  vNormal = normalize(vec3(nx, ny, nz));
  vCurvature = fineSample.w;
  vDist = length(relPos);
  vRawAlt = height;
}
