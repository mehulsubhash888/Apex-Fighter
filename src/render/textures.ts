import { clamp } from '../math/quat';

function hash2Periodic(x: number, y: number, period: number, seed: number): number {
  const px = ((x % period) + period) % period;
  const py = ((y % period) + period) % period;
  let h = (Math.imul(px, 374761393) + Math.imul(py, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2Periodic(x0, y0, period, seed);
  const b = hash2Periodic(x0 + 1, y0, period, seed);
  const c = hash2Periodic(x0, y0 + 1, period, seed);
  const d = hash2Periodic(x0 + 1, y0 + 1, period, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise(u, v, p, seed + i * 71) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / Math.max(norm, 1e-5);
}

/**
 * High-frequency tileable terrain micro-detail RGBA8 texture:
 * R = rock strata & fissures, G = grass/soil grain, B = fine scree/pebble, A = snow sparkle.
 */
export function bakeTerrainDetailTexture(size = 256): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Pure organic isotropic rock fissures & granite grain (no horizontal sine zebra stripes!).
      const cracks = 1 - Math.abs(2 * periodicFbm(u, v, 6, 4, 29) - 1);
      const granite = periodicFbm(u, v, 14, 4, 11);
      const rock = clamp(granite * 0.62 + cracks * 0.38, 0, 1);

      const grass = clamp(
        periodicFbm(u, v, 10, 4, 53) * 0.68 + periodicNoise(u, v, 36, 67) * 0.32,
        0,
        1,
      );
      const pebble = clamp(
        Math.pow(periodicFbm(u, v, 14, 3, 97), 1.25) * 0.78 + periodicNoise(u, v, 48, 131) * 0.22,
        0,
        1,
      );
      const snowSparkle = hash2Periodic(x, y, size, 211) > 0.985 ? 1.0 : periodicFbm(u, v, 8, 2, 179) * 0.7;

      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(rock * 255);
      out[dst + 1] = Math.round(grass * 255);
      out[dst + 2] = Math.round(pebble * 255);
      out[dst + 3] = Math.round(snowSparkle * 255);
    }
  }
  return out;
}

/** Weathered tactical fighter skin with stealth panel seams, rivets, and subtle grime. */
export function bakeJetSkinTexture(size = 256): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const camo = periodicFbm(u, v, 4, 3, 307);
      let shade = 0.72 + (camo - 0.5) * 0.3;

      // Sawtooth stealth panel seams.
      const seamX = Math.abs(((u * 8) % 1) - 0.5) < 0.018;
      const seamY = Math.abs(((v * 6) % 1) - 0.5) < 0.02;
      if (seamX || seamY) shade *= 0.58;

      // Subtle darker rivet dots along panel borders.
      const nearSeam = Math.abs(((u * 8) % 1) - 0.5) < 0.05 && Math.abs(((v * 24) % 1) - 0.5) < 0.1;
      if (nearSeam) shade *= 0.88;

      // Tactical low-vis dark wingtip & intake trim band.
      const edgeTrim = v < 0.06 || v > 0.94;
      const grain = (hash2Periodic(x, y, size, 401) - 0.5) * 0.06;
      const val = clamp((edgeTrim ? shade * 0.55 : shade) + grain, 0.18, 0.98);

      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(val * 245);
      out[dst + 1] = Math.round(val * 250);
      out[dst + 2] = Math.round(val * 255);
      out[dst + 3] = 255;
    }
  }
  return out;
}

/** Realistic weathered asphalt runway texture with piano keys, tire skids, and centerline dashes. */
export function bakeRunwayTexture(size = 256): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = periodicFbm(u, v, 16, 3, 509);
      let r = 0.14 + (grain - 0.5) * 0.08;
      let g = 0.15 + (grain - 0.5) * 0.08;
      let b = 0.16 + (grain - 0.5) * 0.08;

      // Rubber tire skid marks around centerline.
      const skid = Math.exp(-Math.pow((u - 0.42) * 14, 2)) + Math.exp(-Math.pow((u - 0.58) * 14, 2));
      r *= 1 - skid * 0.25;
      g *= 1 - skid * 0.25;
      b *= 1 - skid * 0.25;

      // White edge lines.
      const edgeLine = Math.abs(u - 0.06) < 0.018 || Math.abs(u - 0.94) < 0.018;
      // Dashed centerline.
      const centerDash = Math.abs(u - 0.5) < 0.022 && (v * 4) % 1 > 0.22 && (v * 4) % 1 < 0.78;
      // Subtle yellow taxi trim.
      const yellowEdge = Math.abs(u - 0.025) < 0.012 || Math.abs(u - 0.975) < 0.012;

      if (edgeLine || centerDash) {
        r = 0.92; g = 0.91; b = 0.86;
      } else if (yellowEdge) {
        r = 0.86; g = 0.68; b = 0.18;
      }

      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(clamp(r, 0, 1) * 255);
      out[dst + 1] = Math.round(clamp(g, 0, 1) * 255);
      out[dst + 2] = Math.round(clamp(b, 0, 1) * 255);
      out[dst + 3] = 255;
    }
  }
  return out;
}

/** Corrugated hangar metal / concrete panel texture for WFC airbase buildings. */
export function bakeBuildingTexture(size = 256): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const ribs = 0.5 + 0.5 * Math.sin(u * 32 * Math.PI * 2);
      const grime = periodicFbm(u, v, 8, 3, 601);
      const panelH = Math.abs(((v * 6) % 1) - 0.5) < 0.02;
      let val = 0.68 + ribs * 0.14 + (grime - 0.5) * 0.2;
      if (panelH) val *= 0.64;
      // Ground-level subtle AO grime darkening.
      val *= 0.78 + 0.22 * clamp(v * 2.2, 0, 1);

      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(clamp(val, 0.1, 1) * 245);
      out[dst + 1] = Math.round(clamp(val, 0.1, 1) * 248);
      out[dst + 2] = Math.round(clamp(val, 0.1, 1) * 255);
      out[dst + 3] = 255;
    }
  }
  return out;
}
