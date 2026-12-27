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

/** Shared CPU atmosphere function matching WGSL Rayleigh + Mie sky so IBL matches sky dome. */
export function evaluateAtmosphereColorLinear(
  dirX: number,
  dirY: number,
  dirZ: number,
  atmosphere: AtmosphereState,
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

  const rayleighPhase = 0.0596831 * (1 + cosTheta * cosTheta);
  const g = 0.76;
  const g2 = g * g;
  const mieDenom = Math.pow(Math.max(1 + g2 - 2 * g * cosTheta, 1e-4), 1.5);
  const miePhase = ((1 - g2) / (4 * Math.PI)) / mieDenom;

  const dayFactor = smoothstep(-0.18, 0.25, sunElev);
  const twilight = smoothstep(-0.22, 0.05, sunElev) * (1 - smoothstep(0.05, 0.35, sunElev));
  const horizonOpt = Math.exp(-Math.max(elev, 0) * 5.2);

  const tintR = 1.0 + (1.25 - 1.0) * twilight;
  const tintG = 0.96 + (0.48 - 0.96) * twilight;
  const tintB = 0.9 + (0.18 - 0.9) * twilight;
  const mieStrength = clamp(0.06 * atmosphere.turbidity * (0.65 + 0.35 * atmosphere.humidity), 0.02, 0.8);

  const skyBase = (0.32 + 1.15 * horizonOpt) * (0.55 + rayleighPhase * 4.2) * dayFactor;
  let r = 0.19 * skyBase * tintR + 1.0 * miePhase * mieStrength * (0.25 + 0.75 * horizonOpt) * dayFactor;
  let gr = 0.44 * skyBase * tintG + 0.82 * miePhase * mieStrength * (0.25 + 0.75 * horizonOpt) * dayFactor;
  let b = 0.96 * skyBase * tintB + 0.62 * miePhase * mieStrength * (0.25 + 0.75 * horizonOpt) * dayFactor;

  const sunDisc = sunElev > -0.02 ? smoothstep(0.9985, 0.9997, cosTheta) : 0;
  r += 6.0 * sunDisc;
  gr += 4.8 * sunDisc;
  b += 3.2 * sunDisc;

  const groundMask = smoothstep(0.02, -0.06, elev);
  const gMul = 0.12 + 0.88 * dayFactor;
  const gT = clamp(-elev * 2.5, 0, 1);
  const gR = (0.14 + (0.04 - 0.14) * gT) * gMul;
  const gG = (0.2 + (0.06 - 0.2) * gT) * gMul;
  const gB = (0.26 + (0.09 - 0.26) * gT) * gMul;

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
 * Bakes an equirectangular environment radiance map from the active Rayleigh/Mie sky
 * (packed RGB * 0.25 into RGBA8 so values up to 4.0 HDR survive without optional float filtering).
 */
export function bakeIblEnvironment(
  atmosphere: AtmosphereState,
  width = 128,
  height = 64,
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
      const [r, g, b] = evaluateAtmosphereColorLinear(dx, dy, dz, atmosphere);
      const dst = (y * width + x) * 4;
      out[dst + 0] = Math.round(clamp(r * 0.25, 0, 1) * 255);
      out[dst + 1] = Math.round(clamp(g * 0.25, 0, 1) * 255);
      out[dst + 2] = Math.round(clamp(b * 0.25, 0, 1) * 255);
      out[dst + 3] = 255;
    }
  }
  return out;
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
