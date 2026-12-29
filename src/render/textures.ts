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
 * High-resolution 512px tileable terrain micro-detail RGBA8 texture:
 * R = layered basalt/granite fissures, G = organic grass/moss grain,
 * B = fine sand/scree pebbles, A = snow sparkle & mineral flecks.
 */
export function bakeTerrainDetailTexture(size = 512): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Multi-scale organic rock fractures + fine mineral grit (zero artificial stripes).
      const cracks = 1 - Math.abs(2 * periodicFbm(u, v, 8, 4, 29) - 1);
      const cracksFine = 1 - Math.abs(2 * periodicFbm(u, v, 24, 3, 41) - 1);
      const granite = periodicFbm(u, v, 16, 4, 11);
      const rock = clamp(granite * 0.52 + cracks * 0.30 + cracksFine * 0.18, 0, 1);

      const turfMacro = periodicFbm(u, v, 10, 4, 53);
      const turfMicro = periodicNoise(u, v, 48, 67);
      const grass = clamp(turfMacro * 0.65 + turfMicro * 0.35, 0, 1);

      const pebbleMacro = Math.pow(periodicFbm(u, v, 18, 3, 97), 1.2);
      const pebbleFine = periodicNoise(u, v, 64, 131);
      const pebble = clamp(pebbleMacro * 0.72 + pebbleFine * 0.28, 0, 1);

      const sparkle = hash2Periodic(x, y, size, 211) > 0.988
        ? 1.0
        : periodicFbm(u, v, 12, 2, 179) * 0.72;

      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(rock * 255);
      out[dst + 1] = Math.round(grass * 255);
      out[dst + 2] = Math.round(pebble * 255);
      out[dst + 3] = Math.round(sparkle * 255);
    }
  }
  return out;
}

/**
 * Tileable 512px terrain & ocean micro-normal / AO / roughness map:
 * R = tangent normal X [0..1], G = tangent normal Z [0..1],
 * B = crevice Ambient Occlusion [0..1], A = roughness [0..1].
 * Drives crisp sunlit rock crevices, cliff ledges, and opposing multi-scale ocean ripples!
 */
export function bakeTerrainNormalTexture(size = 512): Uint8Array {
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const swell = periodicFbm(u, v, 6, 3, 701);
      const ridge = 1 - Math.abs(2 * periodicFbm(u, v, 14, 3, 733) - 1);
      const ripple = periodicNoise(u, v, 36, 769) * 0.25 + periodicNoise(u, v, 72, 797) * 0.12;
      height[y * size + x] = swell * 0.45 + ridge * ridge * 0.35 + ripple;
    }
  }

  const out = new Uint8Array(size * size * 4);
  const strength = 4.6;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const hL = height[y * size + xm] ?? 0.5;
      const hR = height[y * size + xp] ?? 0.5;
      const hD = height[ym * size + x] ?? 0.5;
      const hU = height[yp * size + x] ?? 0.5;
      const hC = height[y * size + x] ?? 0.5;

      let nx = (hL - hR) * strength;
      let nz = (hD - hU) * strength;
      const ny = 1.0;
      const len = Math.max(Math.hypot(nx, ny, nz), 1e-5);
      nx /= len;
      nz /= len;

      // Local concavity -> crevice Ambient Occlusion (darkens rock cracks & troughs).
      const avg = (hL + hR + hD + hU) * 0.25;
      const ao = clamp(0.84 + (hC - avg) * 2.8, 0.35, 1.0);
      const rough = clamp(0.55 + (1 - hC) * 0.38, 0.22, 0.96);

      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(clamp(nx * 0.5 + 0.5, 0, 1) * 255);
      out[dst + 1] = Math.round(clamp(nz * 0.5 + 0.5, 0, 1) * 255);
      out[dst + 2] = Math.round(ao * 255);
      out[dst + 3] = Math.round(rough * 255);
    }
  }
  return out;
}

/**
 * High-detail 512px tactical matte fighter skin:
 * RGB = subtle asymmetric aerospace panel tonal shifts, fine recessed hairline seams,
 * micro-rivets, and aft engine oil/exhaust weathering (NO noisy checkerboard or chalk stripes!).
 * A   = satin-matte composite paint roughness [0.48..0.74] so jets look painted, not plastic.
 */
export function bakeJetSkinTexture(size = 512): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = periodicFbm(u, v, 4, 4, 307);
      const cellX = Math.floor(u * 6);
      const cellY = Math.floor(v * 6);
      // Subtle realistic per-panel matte tonal variation (±5.5% rather than noisy contrast).
      const panelVar = (hash2Periodic(cellX, cellY, 24, 353) - 0.5) * 0.11;
      let shade = 0.84 + (macro - 0.5) * 0.12 + panelVar;
      let rough = 0.56 + (macro - 0.5) * 0.14;

      // Delicate staggered aerospace panel seams + recessed access hatch lines.
      const stagger = cellY % 2 === 0 ? 0 : 0.42;
      const fx = ((u * 6) + stagger) % 1;
      const fy = (v * 6) % 1;
      const seamPrimary = fx < 0.012 || fx > 0.988 || fy < 0.012 || fy > 0.988;
      // Subtle angled stealth saw-tooth access panel near midsection.
      const hatch =
        Math.abs(((u * 8 + Math.abs(fy - 0.5) * 0.55) % 1) - 0.5) < 0.010 &&
        v > 0.28 && v < 0.72;
      if (seamPrimary || hatch) {
        shade *= 0.72;
        rough = 0.72;
      }

      // Very fine micro-fastener dots flanking primary panel lines.
      const nearBorder = (fx > 0.024 && fx < 0.042) || (fx > 0.958 && fx < 0.976);
      const rivetPulse = Math.abs(((v * 48) % 1) - 0.5) < 0.15;
      if (nearBorder && rivetPulse) shade *= 0.90;

      // Soft aerodynamic exhaust grime / hydraulic streaking toward aft (+v).
      const streakNoise = periodicNoise(u, v * 0.30, 18, 419);
      const soot = Math.max(0, streakNoise - 0.58) * Math.max(0, v - 0.25) * 0.42;
      shade = Math.max(0.32, shade - soot);

      // Subtle micro surface grain keeps matte paint from looking flat/plastic up close.
      const grain = (hash2Periodic(x, y, size, 401) - 0.5) * 0.035;
      const val = clamp(shade + grain, 0.26, 0.96);

      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(val * 244);
      out[dst + 1] = Math.round(val * 247);
      out[dst + 2] = Math.round(val * 252);
      out[dst + 3] = Math.round(clamp(rough, 0.46, 0.76) * 255);
    }
  }
  return out;
}

/**
 * Detailed 512px non-skid asphalt flight deck / runway texture:
 * weathered grit, rubber tire skids, yellow foul lines, white angled centerline dashes,
 * arresting wire bands, and elevator safety hazard stripes.
 */
export function bakeRunwayTexture(size = 512): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grit = periodicFbm(u, v, 24, 4, 509);
      const micro = (hash2Periodic(x, y, size, 541) - 0.5) * 0.06;
      let r = 0.13 + (grit - 0.5) * 0.09 + micro;
      let g = 0.14 + (grit - 0.5) * 0.09 + micro;
      let b = 0.16 + (grit - 0.5) * 0.09 + micro;

      // Twin touchdown rubber tire skid tracks + soot darkening mid-deck.
      const skid =
        Math.exp(-Math.pow((u - 0.42) * 18, 2)) +
        Math.exp(-Math.pow((u - 0.58) * 18, 2)) +
        0.5 * Math.exp(-Math.pow((u - 0.50) * 9, 2)) * Math.exp(-Math.pow((v - 0.55) * 3, 2));
      const dark = 1 - clamp(skid * 0.34, 0, 0.48);
      r *= dark; g *= dark; b *= dark;

      // Transverse arresting wires near aft end.
      const wire =
        Math.abs(v - 0.72) < 0.004 ||
        Math.abs(v - 0.76) < 0.004 ||
        Math.abs(v - 0.80) < 0.004 ||
        Math.abs(v - 0.84) < 0.004;
      // Catapult launcher tracks forward.
      const catTrack = (Math.abs(u - 0.32) < 0.009 || Math.abs(u - 0.68) < 0.009) && v > 0.08 && v < 0.46;

      // Crisp white edge lines + dashed centerline.
      const edgeLine = Math.abs(u - 0.08) < 0.016 || Math.abs(u - 0.92) < 0.016;
      const centerDash = Math.abs(u - 0.5) < 0.020 && (v * 5) % 1 > 0.24 && (v * 5) % 1 < 0.78;
      // Double yellow deck edge foul lines + red/white threshold hazard blocks.
      const yellowEdge = Math.abs(u - 0.03) < 0.012 || Math.abs(u - 0.97) < 0.012;
      const foulRedWhite = v > 0.93 && Math.floor(u * 12) % 2 === 0;
      const foulWhite = v > 0.93 && Math.floor(u * 12) % 2 === 1;

      if (wire) {
        r = 0.06; g = 0.06; b = 0.07;
      } else if (catTrack) {
        r = 0.28; g = 0.29; b = 0.31;
      } else if (foulRedWhite) {
        r = 0.78; g = 0.16; b = 0.14;
      } else if (foulWhite || edgeLine || centerDash) {
        r = 0.92; g = 0.91; b = 0.86;
      } else if (yellowEdge) {
        r = 0.88; g = 0.70; b = 0.14;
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

/**
 * Weathered 512px naval steel hull plating & corrugated hangar metal texture:
 * weld seams, subtle rust streaks, rivet lines, and vertical AO grime.
 */
export function bakeBuildingTexture(size = 512): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const ribs = 0.5 + 0.5 * Math.sin(u * 40 * Math.PI * 2);
      const grime = periodicFbm(u, v, 10, 4, 601);
      const rustNoise = periodicFbm(u * 2.0, v * 0.5, 10, 3, 631);
      const panelH = Math.abs(((v * 8) % 1) - 0.5) < 0.016;
      const panelV = Math.abs(((u * 6) % 1) - 0.5) < 0.012;
      let val = 0.72 + ribs * 0.10 + (grime - 0.5) * 0.22;
      if (panelH || panelV) val *= 0.60;
      // Subtle vertical salt-water & rust staining.
      const rust = clamp((rustNoise - 0.56) * 1.45 * (1 - v * 0.65), 0, 0.45);
      // Ground/waterline AO darkening near bottom edge.
      val *= 0.72 + 0.28 * clamp(v * 2.4, 0, 1);

      const r = clamp(val * (0.94 + rust * 0.35), 0.1, 1);
      const g = clamp(val * (0.96 - rust * 0.25), 0.1, 1);
      const b = clamp(val * (1.0 - rust * 0.48), 0.1, 1);

      const dst = (y * size + x) * 4;
      out[dst + 0] = Math.round(r * 255);
      out[dst + 1] = Math.round(g * 255);
      out[dst + 2] = Math.round(b * 255);
      out[dst + 3] = 255;
    }
  }
  return out;
}

export interface ProceduralTextureSet {
  readonly size: number;
  readonly terrainDetail: Uint8Array;
  readonly terrainNormal: Uint8Array;
  readonly jetSkin: Uint8Array;
  readonly building: Uint8Array;
  readonly runway: Uint8Array;
}

let cachedTextures: ProceduralTextureSet | null = null;
let textureBakeCount = 0;

/**
 * Returns process-cached 512px procedural PBR textures so switching missions
 * never re-bakes 5 MiB synchronously on the main thread.
 */
export function getCachedProceduralTextures(size = 512): ProceduralTextureSet {
  if (cachedTextures && cachedTextures.size === size) return cachedTextures;
  textureBakeCount += 1;
  cachedTextures = {
    size,
    terrainDetail: bakeTerrainDetailTexture(size),
    terrainNormal: bakeTerrainNormalTexture(size),
    jetSkin: bakeJetSkinTexture(size),
    building: bakeBuildingTexture(size),
    runway: bakeRunwayTexture(size),
  };
  return cachedTextures;
}

export function getProceduralTextureBakeCount(): number {
  return textureBakeCount;
}

export function clearProceduralTextureCache(): void {
  cachedTextures = null;
  textureBakeCount = 0;
}
