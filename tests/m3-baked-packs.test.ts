import { describe, expect, it } from 'vitest';
import {
  BAKED_PACK_SCHEMA_VERSION,
  sliceIblPackMips,
  validateTerrainPackBuffer,
  type BakedPacksManifest,
} from '../src/render/bakedPackLoader';
import { bakeBrdfLut, bakeIblRadianceMipChain } from '../src/render/ibl';
import { computeSunDirection } from '../src/sim/world';
import { generateErodedTerrainChunk } from '../src/terrain/erosion';

interface NodeFsSubset {
  readFileSync(path: string): Uint8Array;
  readFileSync(path: string, enc: 'utf8'): string;
}

async function loadNodeFs(): Promise<NodeFsSubset> {
  const fsMod = 'node:fs';
  return (await import(/* @vite-ignore */ fsMod)) as unknown as NodeFsSubset;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

describe('M3.4 offline-baked erosion, IBL, and BRDF packs', () => {
  it('ships a compact versioned manifest with exact terrain hash parity and rejects corruption', async () => {
    const fs = await loadNodeFs();
    const packsDir = 'public/packs';
    const manifest = JSON.parse(fs.readFileSync(`${packsDir}/manifest.json`, 'utf8')) as BakedPacksManifest;
    expect(manifest.schemaVersion).toBe(BAKED_PACK_SCHEMA_VERSION);
    expect(manifest.terrains.length).toBe(2);

    for (const entry of manifest.terrains) {
      const raw = fs.readFileSync(`${packsDir}/${entry.file}`);
      const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
      const valid = validateTerrainPackBuffer(buf, entry, {
        biome: entry.biome,
        seed: entry.seed,
        revision: entry.revision,
        size: entry.size,
        worldExtentMeters: entry.worldExtentMeters,
      });
      expect(valid).not.toBeNull();

      const isOcean = entry.biome === 'ocean';
      const live = generateErodedTerrainChunk({
        id: entry.meta.id,
        seed: entry.seed,
        revision: entry.revision,
        size: entry.size,
        chunkX: 0,
        chunkZ: 0,
        worldExtentMeters: entry.worldExtentMeters,
        biome: entry.biome,
        erosion: entry.meta.erosion,
        airbasePlateau: {
          centerX: isOcean ? -1280 : 0,
          centerZ: isOcean ? -680 : -480,
          halfWidthMeters: 200,
          halfDepthMeters: 200,
          blendMarginMeters: 150,
          heightMeters: isOcean ? 128 : 96,
        },
      });
      expect(valid!.meta.heightfieldHash).toBe(live.meta.heightfieldHash);

      const tampered = buf.slice(0);
      new Float32Array(tampered)[100] = 999.25;
      expect(validateTerrainPackBuffer(tampered, entry, {
        biome: entry.biome,
        seed: entry.seed,
        revision: entry.revision,
        size: entry.size,
        worldExtentMeters: entry.worldExtentMeters,
      })).toBeNull();

      expect(validateTerrainPackBuffer(buf, entry, {
        biome: entry.biome,
        seed: entry.seed + 1,
        revision: entry.revision,
        size: entry.size,
        worldExtentMeters: entry.worldExtentMeters,
      })).toBeNull();
    }
  }, 15_000);

  it('matches runtime-baked IBL mip chains and BRDF LUT bytes exactly', async () => {
    const fs = await loadNodeFs();
    const packsDir = 'public/packs';
    const manifest = JSON.parse(fs.readFileSync(`${packsDir}/manifest.json`, 'utf8')) as BakedPacksManifest;

    for (const entry of manifest.ibl) {
      const raw = new Uint8Array(fs.readFileSync(`${packsDir}/${entry.file}`));
      const sliced = sliceIblPackMips(raw, entry);
      expect(sliced).not.toBeNull();

      const live = bakeIblRadianceMipChain(
        {
          sunDirection: computeSunDirection(entry.timeOfDayHours),
          timeOfDayHours: entry.timeOfDayHours,
          turbidity: entry.turbidity,
          humidity: entry.humidity,
        },
        entry.baseWidth,
        entry.baseHeight,
        entry.mipLevels,
        entry.isOcean,
      );
      expect(sliced!.length).toBe(live.length);
      for (let m = 0; m < live.length; m++) {
        expect(bytesEqual(sliced![m]!.rgba8, live[m]!.rgba8)).toBe(true);
      }

      expect(sliceIblPackMips(raw.subarray(0, raw.byteLength - 4), entry)).toBeNull();
    }

    const brdfRaw = new Uint8Array(fs.readFileSync(`${packsDir}/${manifest.brdf.file}`));
    const brdfLive = bakeBrdfLut(manifest.brdf.size, manifest.brdf.sampleCount);
    expect(bytesEqual(brdfRaw, brdfLive)).toBe(true);
  });
});
