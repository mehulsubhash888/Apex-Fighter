import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import { hashFloat32Array } from '../math/prng';
import type { IblMipLevel } from './ibl';

export const BAKED_PACK_SCHEMA_VERSION = 1 as const;

export interface BakedTerrainPackEntry {
  readonly key: string;
  readonly file: string;
  readonly biome: 'ocean' | 'canyon';
  readonly seed: number;
  readonly revision: number;
  readonly size: number;
  readonly worldExtentMeters: number;
  readonly heightfieldHash: string;
  readonly meta: TerrainChunkMeta;
}

export interface BakedIblPackEntry {
  readonly key: string;
  readonly file: string;
  readonly isOcean: boolean;
  readonly timeOfDayHours: number;
  readonly turbidity: number;
  readonly humidity: number;
  readonly baseWidth: number;
  readonly baseHeight: number;
  readonly mipLevels: number;
  readonly byteLength: number;
}

export interface BakedBrdfPackEntry {
  readonly file: string;
  readonly size: number;
  readonly sampleCount: number;
  readonly byteLength: number;
}

export interface BakedPacksManifest {
  readonly schemaVersion: typeof BAKED_PACK_SCHEMA_VERSION;
  readonly generatedFrom: 'apex-fighter-bake-script';
  readonly terrains: readonly BakedTerrainPackEntry[];
  readonly ibl: readonly BakedIblPackEntry[];
  readonly brdf: BakedBrdfPackEntry;
}

export interface ValidatedTerrainPack {
  readonly size: number;
  readonly heights: Float32Array;
  readonly meta: TerrainChunkMeta;
}

export interface ValidatedIblPack {
  readonly isOcean: boolean;
  readonly timeOfDayHours: number;
  readonly mips: readonly IblMipLevel[];
}

export function computeExpectedIblPackBytes(
  baseWidth: number,
  baseHeight: number,
  mipLevels: number,
): number {
  let w = baseWidth;
  let h = baseHeight;
  let total = 0;
  for (let m = 0; m < mipLevels; m++) {
    total += w * h * 4;
    w = Math.max(4, w >> 1);
    h = Math.max(2, h >> 1);
  }
  return total;
}

export function sliceIblPackMips(
  raw: Uint8Array,
  entry: BakedIblPackEntry,
): readonly IblMipLevel[] | null {
  const expected = computeExpectedIblPackBytes(entry.baseWidth, entry.baseHeight, entry.mipLevels);
  if (raw.byteLength !== expected || entry.byteLength !== expected) return null;
  const levels: IblMipLevel[] = [];
  let offset = 0;
  let w = entry.baseWidth;
  let h = entry.baseHeight;
  for (let m = 0; m < entry.mipLevels; m++) {
    const len = w * h * 4;
    levels.push({ width: w, height: h, rgba8: raw.slice(offset, offset + len) });
    offset += len;
    w = Math.max(4, w >> 1);
    h = Math.max(2, h >> 1);
  }
  return levels;
}

export function validateTerrainPackBuffer(
  buffer: ArrayBuffer,
  entry: BakedTerrainPackEntry,
  expected: {
    readonly biome: 'ocean' | 'canyon';
    readonly seed: number;
    readonly revision: number;
    readonly size: number;
    readonly worldExtentMeters: number;
  },
): ValidatedTerrainPack | null {
  if (
    entry.biome !== expected.biome ||
    entry.seed !== expected.seed ||
    entry.revision !== expected.revision ||
    entry.size !== expected.size ||
    entry.worldExtentMeters !== expected.worldExtentMeters
  ) {
    return null;
  }
  const expectedBytes = entry.size * entry.size * 4;
  if (buffer.byteLength !== expectedBytes) return null;
  const heights = new Float32Array(buffer.slice(0));
  for (let i = 0; i < heights.length; i++) {
    if (!Number.isFinite(heights[i] ?? NaN)) return null;
  }
  const actualHash = hashFloat32Array(heights);
  if (actualHash !== entry.heightfieldHash || actualHash !== entry.meta.heightfieldHash) {
    return null;
  }
  return { size: entry.size, heights, meta: entry.meta };
}

let manifestPromise: Promise<BakedPacksManifest | null> | null = null;
const iblCache = new Map<string, readonly IblMipLevel[]>();
let brdfCache: Uint8Array | null = null;

function canFetchRelative(): boolean {
  return typeof fetch === 'function' && typeof window !== 'undefined' && window.location.protocol !== 'file:';
}

export async function loadBakedPacksManifest(basePath = './packs'): Promise<BakedPacksManifest | null> {
  if (!canFetchRelative()) return null;
  if (!manifestPromise) {
    manifestPromise = (async () => {
      try {
        const res = await fetch(`${basePath}/manifest.json`, { cache: 'force-cache' });
        if (!res.ok) return null;
        const parsed = (await res.json()) as BakedPacksManifest;
        if (parsed?.schemaVersion !== BAKED_PACK_SCHEMA_VERSION) return null;
        if (!Array.isArray(parsed.terrains) || !Array.isArray(parsed.ibl) || !parsed.brdf) return null;
        return parsed;
      } catch {
        return null;
      }
    })();
  }
  return manifestPromise;
}

export async function tryLoadBakedTerrainPack(
  expected: {
    readonly biome: 'ocean' | 'canyon';
    readonly seed: number;
    readonly revision: number;
    readonly size: number;
    readonly worldExtentMeters: number;
  },
  basePath = './packs',
): Promise<ValidatedTerrainPack | null> {
  const manifest = await loadBakedPacksManifest(basePath);
  if (!manifest) return null;
  const entry = manifest.terrains.find(
    (t) =>
      t.biome === expected.biome &&
      t.seed === expected.seed &&
      t.revision === expected.revision &&
      t.size === expected.size &&
      t.worldExtentMeters === expected.worldExtentMeters,
  );
  if (!entry) return null;
  try {
    const res = await fetch(`${basePath}/${entry.file}`, { cache: 'force-cache' });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return validateTerrainPackBuffer(buf, entry, expected);
  } catch {
    return null;
  }
}

export async function preloadBakedLightingPacks(basePath = './packs'): Promise<void> {
  const manifest = await loadBakedPacksManifest(basePath);
  if (!manifest) return;
  try {
    if (!brdfCache && manifest.brdf.size === 64) {
      const brdfRes = await fetch(`${basePath}/${manifest.brdf.file}`, { cache: 'force-cache' });
      if (brdfRes.ok) {
        const bytes = new Uint8Array(await brdfRes.arrayBuffer());
        if (bytes.byteLength === manifest.brdf.byteLength && bytes.byteLength === 64 * 64 * 4) {
          brdfCache = bytes;
        }
      }
    }
    await Promise.all(
      manifest.ibl.map(async (entry) => {
        if (iblCache.has(entry.key)) return;
        const res = await fetch(`${basePath}/${entry.file}`, { cache: 'force-cache' });
        if (!res.ok) return;
        const bytes = new Uint8Array(await res.arrayBuffer());
        const mips = sliceIblPackMips(bytes, entry);
        if (mips) iblCache.set(entry.key, mips);
      }),
    );
  } catch {
    // Missing or corrupt optional lighting packs fall back cleanly to runtime baking.
  }
}

export function getCachedBakedBrdfLut(size = 64): Uint8Array | null {
  if (!brdfCache || brdfCache.byteLength !== size * size * 4) return null;
  return brdfCache;
}

export function getCachedBakedIblMips(
  isOcean: boolean,
  timeOfDayHours: number,
  baseWidth = 128,
  baseHeight = 64,
  mipLevels = 5,
): readonly IblMipLevel[] | null {
  const key = `${isOcean ? 'ocean' : 'canyon'}-${timeOfDayHours.toFixed(2)}`;
  const hit = iblCache.get(key);
  if (!hit || hit.length !== mipLevels) return null;
  if (hit[0]?.width !== baseWidth || hit[0]?.height !== baseHeight) return null;
  return hit;
}

export function resetBakedPackCaches(): void {
  manifestPromise = null;
  iblCache.clear();
  brdfCache = null;
}
