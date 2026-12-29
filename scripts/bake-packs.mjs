import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const WORLD_SEED = 20261228;
const WORLD_EXTENT_METERS = 4096;
const TERRAIN_SIZE = 256;
const ENV_W = 128;
const ENV_H = 64;
const ENV_MIPS = 5;
const BRDF_SIZE = 64;
const BRDF_SAMPLES = 24;

const outDir = path.resolve('public/packs');
fs.mkdirSync(outDir, { recursive: true });

const vite = await createServer({
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
});

try {
  const erosionMod = await vite.ssrLoadModule('/src/terrain/erosion.ts');
  const iblMod = await vite.ssrLoadModule('/src/render/ibl.ts');
  const worldMod = await vite.ssrLoadModule('/src/sim/world.ts');
  const worldEventsMod = await vite.ssrLoadModule('/src/sim/worldEvents.ts');

  const terrains = [];
  for (const spec of [
    {
      key: 'ocean',
      file: 'terrain-ocean.bin',
      id: 'm1-ocean-strike-0-0',
      biome: 'ocean',
      seed: WORLD_SEED + 7,
      revision: 1,
      iterations: 26000,
      plateau: { centerX: -1280, centerZ: -680, halfWidthMeters: 200, halfDepthMeters: 200, blendMarginMeters: 150, heightMeters: 128 },
    },
    {
      key: 'canyon',
      file: 'terrain-canyon.bin',
      id: 'm2-valley-intercept-0-0',
      biome: 'canyon',
      seed: WORLD_SEED,
      revision: 1,
      iterations: 48000,
      plateau: { centerX: 0, centerZ: -480, halfWidthMeters: 200, halfDepthMeters: 200, blendMarginMeters: 150, heightMeters: 96 },
    },
  ]) {
    const res = erosionMod.generateErodedTerrainChunk({
      id: spec.id,
      seed: spec.seed,
      revision: spec.revision,
      size: TERRAIN_SIZE,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: WORLD_EXTENT_METERS,
      biome: spec.biome,
      erosion: {
        iterations: spec.iterations,
        inertia: 0.08,
        sedimentCapacityFactor: 4.0,
        minSedimentCapacity: 0.01,
        erodeSpeed: 0.3,
        depositSpeed: 0.3,
        evaporateSpeed: 0.02,
        gravityMps2: 9.80665,
        dropletRadius: 3,
        maxLifetimeSteps: 48,
      },
      airbasePlateau: spec.plateau,
    });
    const rawBuf = Buffer.from(res.heights.buffer, res.heights.byteOffset, res.heights.byteLength);
    fs.writeFileSync(path.join(outDir, spec.file), rawBuf);
    terrains.push({
      key: spec.key,
      file: spec.file,
      biome: spec.biome,
      seed: spec.seed,
      revision: spec.revision,
      size: res.size,
      worldExtentMeters: WORLD_EXTENT_METERS,
      heightfieldHash: res.meta.heightfieldHash,
      meta: res.meta,
    });
    console.log(`Baked ${spec.file}: ${rawBuf.byteLength} B hash=${res.meta.heightfieldHash}`);
  }

  // Deduplicate default IBL mip chains across missions by biome + timeOfDayHours.
  const ibl = [];
  const seenIbl = new Set();
  for (const m of worldEventsMod.MISSION_PRESETS) {
    const isOcean = m.biome === 'ocean';
    const key = `${isOcean ? 'ocean' : 'canyon'}-${m.timeOfDayHours.toFixed(2)}`;
    if (seenIbl.has(key)) continue;
    seenIbl.add(key);
    const file = `ibl-${isOcean ? 'ocean' : 'canyon'}-${m.timeOfDayHours.toFixed(2).replace('.', 'p')}.bin`;
    const turbidity = isOcean ? 2.4 : 3.4;
    const humidity = isOcean ? 0.62 : 0.85;
    const atmo = {
      sunDirection: worldMod.computeSunDirection(m.timeOfDayHours),
      timeOfDayHours: m.timeOfDayHours,
      turbidity,
      humidity,
    };
    const mips = iblMod.bakeIblRadianceMipChain(atmo, ENV_W, ENV_H, ENV_MIPS, isOcean);
    const packed = Buffer.concat(mips.map((lvl) => Buffer.from(lvl.rgba8)));
    fs.writeFileSync(path.join(outDir, file), packed);
    ibl.push({
      key,
      file,
      isOcean,
      timeOfDayHours: m.timeOfDayHours,
      turbidity,
      humidity,
      baseWidth: ENV_W,
      baseHeight: ENV_H,
      mipLevels: ENV_MIPS,
      byteLength: packed.byteLength,
    });
    console.log(`Baked ${file}: ${packed.byteLength} B (${mips.length} mips)`);
  }

  const brdf = iblMod.bakeBrdfLut(BRDF_SIZE, BRDF_SAMPLES);
  const brdfBuf = Buffer.from(brdf);
  fs.writeFileSync(path.join(outDir, 'brdf-lut.bin'), brdfBuf);
  console.log(`Baked brdf-lut.bin: ${brdfBuf.byteLength} B`);

  const manifest = {
    schemaVersion: 1,
    generatedFrom: 'apex-fighter-bake-script',
    terrains,
    ibl,
    brdf: {
      file: 'brdf-lut.bin',
      size: BRDF_SIZE,
      sampleCount: BRDF_SAMPLES,
      byteLength: brdfBuf.byteLength,
    },
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Wrote manifest.json`);
} finally {
  await vite.close();
}
