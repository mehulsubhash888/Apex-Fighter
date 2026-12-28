import type { AtmosphereState } from '../../shared/StateSnapshot';
import { clamp, smoothstep } from '../math/quat';

export interface IblBakeBuffers {
  readonly width: number;
  readonly height: number;
  /** RGBA8 linear-ish packed HDR radiance (equirectangular, scaled by 0.25 exposure) for IBL sky reflections. */
  readonly radianceRgba8: Uint8Array;
  /** Pre-baked Split-Sum GGX BRDF LUT (R=scale, G=bias) size x size RGBA8. */
  readonly brdfLutRgba8: Uint8Array;
  readonly brdfSize: number;
  readonly bakedTimeOfDayHours: number;
}

export interface IblMipLevel {
  readonly width: number;
  readonly height: number;
  readonly rgba8: Uint8Array;
}

/** Shared CPU spectral Rayleigh + Mie sky function matching WGSL sky dome so IBL matches scene. */
export function evaluateAtmosphereColorLinear(
  dirX: number,
  dirY: number,
  dirZ: number,
  atmosphere: AtmosphereState,
  isOcean = false,
): readonly [number, number, number] {
  const dLen = Math.max(Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ), 1e-5);
  const rx = dirX / dLen;
  const ry = dirY / dLen;
  const rz = dirZ / dLen;
  const sx = atmosphere.sunDirection[0];
  const sy = atmosphere.sunDirection[1];
  const sz = atmosphere.sunDirection[2];
  const sLen = Math.max(Math.sqrt(sx * sx + sy * sy + sz * sz), 1e-5);
  const sunX = sx / sLen;
  const sunY = sy / sLen;
  const sunZ = sz / sLen;

  const elev = clamp(ry, -1, 1);
  const sunElev = clamp(sunY, -1, 1);
  const cosTheta = clamp(rx * sunX + ry * sunY + rz * sunZ, -1, 1);

  // Wavelength-dependent Rayleigh scattering (5.8e-6, 13.5e-6, 33.1e-6 normalized to blue = 1.0).
  const betaR0 = 0.175;
  const betaR1 = 0.408;
  const betaR2 = 1.0;
  const viewAirMass = 1 / (Math.max(elev, 0) + 0.14);
  const sunAirMass = 1 / (Math.max(sunElev, 0) + 0.12);
  const tauScale = isOcean ? 0.24 : 0.34;
  const sunTransR = Math.exp(-betaR0 * sunAirMass * tauScale);
  const sunTransG = Math.exp(-betaR1 * sunAirMass * tauScale);
  const sunTransB = Math.exp(-betaR2 * sunAirMass * tauScale);

  const rayleighPhase = 0.0596831 * (1 + cosTheta * cosTheta);
  const g = isOcean ? 0.78 : 0.80;
  const g2 = g * g;
  const mieDenom = Math.pow(Math.max(1 + g2 - 2 * g * cosTheta, 1e-4), 1.5);
  const miePhase = ((1 - g2) / (4 * Math.PI)) / mieDenom;

  const dayFactor = smoothstep(-0.18, 0.22, sunElev);
  const horizonOpt = Math.exp(-Math.max(elev, 0) * (isOcean ? 3.8 : 4.2));
  const scatterDepth = 1 - Math.exp(-viewAirMass * 0.26);
  const turb = clamp(atmosphere.turbidity, 1, 10);
  const hum = clamp(atmosphere.humidity, 0, 1);
  const mieStrength = clamp(0.055 * turb * (0.55 + 0.45 * hum), 0.02, 0.65);

  const zenithR = isOcean ? 0.03 : 0.18;
  const zenithG = isOcean ? 0.20 : 0.30;
  const zenithB = isOcean ? 0.78 : 0.56;
  const horR = isOcean ? 0.50 : 1.45;
  const horG = isOcean ? 0.76 : 0.98;
  const horB = isOcean ? 1.06 : 0.52;

  const rayR = (betaR0 * 2.1 * sunTransR + zenithR) * (0.55 + rayleighPhase * 2.6);
  const rayG = (betaR1 * 1.45 * sunTransG + zenithG) * (0.55 + rayleighPhase * 2.6);
  const rayB = (betaR2 * 0.95 * sunTransB + zenithB) * (0.55 + rayleighPhase * 2.6);

  const hBlend = clamp(horizonOpt * 0.82 * (0.75 + 0.25 * scatterDepth), 0, 0.9);
  let r = (rayR * (1 - hBlend) + horR * hBlend) * dayFactor;
  let gr = (rayG * (1 - hBlend) + horG * hBlend) * dayFactor;
  let b = (rayB * (1 - hBlend) + horB * hBlend) * dayFactor;

  const mieMul = miePhase * mieStrength * (0.35 + 0.65 * horizonOpt) * dayFactor;
  r += (isOcean ? 1.35 : 1.65) * sunTransR * mieMul;
  gr += (isOcean ? 1.42 : 1.08) * sunTransG * mieMul;
  b += (isOcean ? 1.54 : 0.48) * sunTransB * mieMul;

  const sunDisc = sunElev > -0.02 ? smoothstep(0.9985, 0.9997, cosTheta) : 0;
  r += (isOcean ? 14.0 : 16.0) * sunDisc * sunTransR;
  gr += (isOcean ? 13.8 : 11.5) * sunDisc * sunTransG;
  b += (isOcean ? 13.0 : 6.8) * sunDisc * sunTransB;

  const groundMask = smoothstep(0.02, -0.06, elev);
  const gMul = 0.14 + 0.86 * dayFactor;
  const gR = (isOcean ? 0.08 : 0.09) * gMul;
  const gG = (isOcean ? 0.24 : 0.11) * gMul;
  const gB = (isOcean ? 0.48 : 0.14) * gMul;

  const night = 1 - dayFactor;
  return [
    r * (1 - groundMask) + gR * groundMask + 0.008 * night,
    gr * (1 - groundMask) + gG * groundMask + 0.015 * night,
    b * (1 - groundMask) + gB * groundMask + 0.032 * night,
  ];
}

function radicalInverseVdC(bitsIn: number): number {
  let bits = bitsIn >>> 0;
  bits = ((bits << 16) | (bits >>> 16)) >>> 0;
  bits = (((bits & 0x55555555) << 1) | ((bits & 0xaaaaaaaa) >>> 1)) >>> 0;
  bits = (((bits & 0x33333333) << 2) | ((bits & 0xcccccccc) >>> 2)) >>> 0;
  bits = (((bits & 0x0f0f0f0f) << 4) | ((bits & 0xf0f0f0f0) >>> 4)) >>> 0;
  bits = (((bits & 0x00ff00ff) << 8) | ((bits & 0xff00ff00) >>> 8)) >>> 0;
  return bits * 2.3283064365386963e-10;
}

/** Deterministic split-sum GGX BRDF integration LUT (R = scale, G = bias) in RGBA8. */
export function bakeBrdfLut(size = 64, sampleCount = 32): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const roughness = Math.max((y + 0.5) / size, 0.04);
    const a = roughness * roughness;
    const k = (a * 0.5);
    for (let x = 0; x < size; x++) {
      const ndotv = Math.max((x + 0.5) / size, 0.001);
      const vx = Math.sqrt(Math.max(0, 1 - ndotv * ndotv));
      const vz = ndotv;

      let scale = 0;
      let bias = 0;
      for (let i = 0; i < sampleCount; i++) {
        const xi1 = i / sampleCount;
        const xi2 = radicalInverseVdC(i);
        const phi = 2 * Math.PI * xi1;
        const cosTheta = Math.sqrt(
          Math.max(0, (1 - xi2) / Math.max(1e-5, 1 + (a * a - 1) * xi2)),
        );
        const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
        const hx = Math.cos(phi) * sinTheta;
        const hy = Math.sin(phi) * sinTheta;
        const hz = cosTheta;

        const vdotH = Math.max(vx * hx + vz * hz, 0);
        const lz = 2 * vdotH * hz - vz;
        if (lz > 0) {
          const gV = ndotv / Math.max(ndotv * (1 - k) + k, 1e-5);
          const gL = lz / Math.max(lz * (1 - k) + k, 1e-5);
          const g = gV * gL;
          const gVis = (g * vdotH) / Math.max(hz * ndotv, 1e-5);
          const fc = Math.pow(Math.max(0, 1 - vdotH), 5);
          scale += (1 - fc) * gVis;
          bias += fc * gVis;
        }
      }
      scale /= sampleCount;
      bias /= sampleCount;
      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(clamp(scale, 0, 1) * 255);
      out[dst + 1] = Math.round(clamp(bias, 0, 1) * 255);
      out[dst + 2] = 0;
      out[dst + 3] = 255;
    }
  }
  return out;
}

/**
 * Bakes an equirectangular environment radiance map from the active spectral Rayleigh/Mie sky
 * (packed RGB * 0.25 into RGBA8 so values up to 4.0 HDR survive without optional float filtering).
 */
export function bakeIblEnvironment(
  atmosphere: AtmosphereState,
  width = 128,
  height = 64,
  isOcean = false,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = (v - 0.5) * Math.PI; // -pi/2 (nadir) to +pi/2 (zenith)
    const cosPhi = Math.cos(phi);
    const dy = -Math.sin(phi); // top row = zenith (+Y)
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      const dx = Math.cos(theta) * cosPhi;
      const dz = Math.sin(theta) * cosPhi;
      const [r, g, b] = evaluateAtmosphereColorLinear(dx, dy, dz, atmosphere, isOcean);
      const dst = (y * width + x) * 4;
      out[dst + 0] = Math.round(clamp(r * 0.25, 0, 1) * 255);
      out[dst + 1] = Math.round(clamp(g * 0.25, 0, 1) * 255);
      out[dst + 2] = Math.round(clamp(b * 0.25, 0, 1) * 255);
      out[dst + 3] = 255;
    }
  }
  return out;
}

/**
 * Generates a prefiltered roughness-to-mip equirectangular radiance chain (plus irradiance at top mip).
 * Downsamples with horizontal wrap & cosine-latitude weighting so matte metals blur reflections
 * smoothly while low-roughness canopy glass stays razor sharp.
 */
export function bakeIblRadianceMipChain(
  atmosphere: AtmosphereState,
  baseWidth = 128,
  baseHeight = 64,
  mipLevels = 5,
  isOcean = false,
): readonly IblMipLevel[] {
  const levels: IblMipLevel[] = [];
  const mip0 = bakeIblEnvironment(atmosphere, baseWidth, baseHeight, isOcean);
  levels.push({ width: baseWidth, height: baseHeight, rgba8: mip0 });

  for (let m = 1; m < mipLevels; m++) {
    const prev = levels[m - 1]!;
    const w = Math.max(4, prev.width >> 1);
    const h = Math.max(2, prev.height >> 1);
    const dstBuf = new Uint8Array(w * h * 4);
    const rad = m >= 3 ? 2 : 1;

    for (let y = 0; y < h; y++) {
      const pyCenter = Math.min(prev.height - 1, y * 2);
      for (let x = 0; x < w; x++) {
        const pxCenter = Math.min(prev.width - 1, x * 2);
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumW = 0;
        for (let oy = -rad; oy <= rad; oy++) {
          const sy = Math.max(0, Math.min(prev.height - 1, pyCenter + oy));
          const v = (sy + 0.5) / prev.height;
          const cosLat = Math.max(0.15, Math.cos((v - 0.5) * Math.PI));
          const wy = Math.exp(-(oy * oy) / Math.max(0.8, rad * 1.1));
          for (let ox = -rad; ox <= rad; ox++) {
            const sx = ((pxCenter + ox) % prev.width + prev.width) % prev.width;
            const wx = Math.exp(-(ox * ox) / Math.max(0.8, rad * 1.1));
            const wt = cosLat * wy * wx;
            const si = (sy * prev.width + sx) * 4;
            sumR += (prev.rgba8[si + 0] ?? 0) * wt;
            sumG += (prev.rgba8[si + 1] ?? 0) * wt;
            sumB += (prev.rgba8[si + 2] ?? 0) * wt;
            sumW += wt;
          }
        }
        const di = (y * w + x) * 4;
        const inv = 1 / Math.max(sumW, 1e-5);
        dstBuf[di + 0] = Math.round(clamp(sumR * inv, 0, 255));
        dstBuf[di + 1] = Math.round(clamp(sumG * inv, 0, 255));
        dstBuf[di + 2] = Math.round(clamp(sumB * inv, 0, 255));
        dstBuf[di + 3] = 255;
      }
    }
    levels.push({ width: w, height: h, rgba8: dstBuf });
  }

  return levels;
}

/** Dirty check deciding when to cross-fade / regenerate IBL cubemap/equirect buffers. */
export function shouldRebakeIbl(
  lastTimeOfDayHours: number | null,
  currentTimeOfDayHours: number,
  thresholdHours = 0.08,
): boolean {
  if (lastTimeOfDayHours === null) return true;
  const diff = Math.abs(currentTimeOfDayHours - lastTimeOfDayHours);
  const wrappedDiff = Math.min(diff, 24 - diff);
  return wrappedDiff >= thresholdHours;
}
