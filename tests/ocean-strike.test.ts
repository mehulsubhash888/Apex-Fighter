import { describe, expect, it } from 'vitest';
import {
  buildCarrierMesh,
  buildDestroyerMesh,
  buildOilRigMesh,
  buildShipWakeMesh,
} from '../src/render/sceneGeometry';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { SimulationWorld } from '../src/sim/world';
import { AIRCRAFT_CLASSES, LIVERY_PRESETS, MISSION_PRESETS } from '../src/sim/worldEvents';
import { generateErodedTerrainChunk } from '../src/terrain/erosion';

describe('Ocean Strike naval fleet, ASM strike, Hangar upgrades, and meshes', () => {
  it('generates eroded ocean archipelago terrain with waterLevel=90 and islands above sea level', () => {
    const t = generateErodedTerrainChunk({
      id: 'ocean-test',
      seed: 20261235,
      revision: 1,
      size: 64,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: 4096,
      biome: 'ocean',
      erosion: {
        iterations: 800,
        inertia: 0.08,
        sedimentCapacityFactor: 4,
        minSedimentCapacity: 0.01,
        erodeSpeed: 0.3,
        depositSpeed: 0.3,
        evaporateSpeed: 0.02,
        gravityMps2: 9.80665,
        dropletRadius: 3,
        maxLifetimeSteps: 24,
      },
    });
    expect(t.meta.hasWater).toBe(true);
    expect(t.meta.waterLevelMeters).toBe(90);
    expect(t.meta.heightMinMeters).toBeLessThan(90);
    expect(t.meta.heightMaxMeters).toBeGreaterThan(150);
  });

  it('spawns naval fleet, moves warships, launches ASM, and grants credits & upgrades', () => {
    const world = new SimulationWorld({
      id: 'ocean-combat',
      seed: 99,
      sortie: 'ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 15.15,
      humidity: 0.62,
      turbidity: 2.4,
      terrainHeightAt: () => 90,
      spawnAiCount: 2,
    });
    world.applyHangarProgress({
      credits: 0,
      aircraftIndex: 2, // ST-10 TITAN (+2 bonus ASMs!)
      engineLevel: 2,
      armorLevel: 1,
      weaponsLevel: 2,
      liveryIndex: 3,
    });
    expect(world.maxAmmoMissiles).toBe(6);
    expect(world.maxAmmoAgm).toBe(5);
    expect(world.liveryIndex).toBe(3);

    const carrier = world.groundTargets.find((g) => g.kind === 'carrier');
    const destroyers = world.groundTargets.filter((g) => g.kind === 'destroyer');
    const rigs = world.groundTargets.filter((g) => g.kind === 'oilrig');
    expect(carrier).toBeDefined();
    expect(destroyers.length).toBe(3);
    expect(rigs.length).toBe(2);
    expect(rigs.some((r) => r.burning)).toBe(true);

    const cx0 = carrier!.position[0];
    const cz0 = carrier!.position[2];
    expect(world.fireAgm()).toBe(true);
    expect(world.ammoAgm).toBe(4);

    for (let i = 0; i < 180; i++) {
      world.stepFixed({ seq: i + 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
    }
    const moved = Math.hypot(carrier!.position[0] - cx0, carrier!.position[2] - cz0);
    expect(moved).toBeGreaterThan(8);
  });

  it('unlocks all aircraft classes, missions, and liveries for free and triggers missionComplete on clear', () => {
    expect(AIRCRAFT_CLASSES.length).toBe(3);
    expect(MISSION_PRESETS.length).toBe(4);
    expect(LIVERY_PRESETS.length).toBe(5);
    expect(LIVERY_PRESETS.every((l) => l.cost === 0)).toBe(true);

    const world = new SimulationWorld({
      id: 'vic-test',
      seed: 42,
      sortie: 'ocean-strike',
      missionId: 'm1-ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 15.15,
      humidity: 0.62,
      turbidity: 2.4,
      terrainHeightAt: () => 90,
      waterLevelMeters: 90,
    });
    expect(world.getMissionObjective()).toEqual({ label: 'FLEET', done: 0, total: 6 });
    for (const gt of world.groundTargets) {
      gt.alive = false;
      gt.health = 0;
    }
    world.stepFixed({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.85, afterburner: false }, FIXED_DT_SEC);
    expect(world.missionComplete).toBe(true);
    expect(world.missionStars).toBe(3);
    expect(world.drainEvents().some((e) => e.kind === 'mission-complete')).toBe(true);
  });

  it('builds valid naval ship, oil rig, and V-wake procedural meshes', () => {
    for (const mesh of [buildCarrierMesh(), buildDestroyerMesh(), buildOilRigMesh(), buildShipWakeMesh()]) {
      const maxVert = mesh.vertices.length / mesh.floatStride;
      expect(mesh.indices.length).toBeGreaterThan(0);
      expect(mesh.indices.length % 3).toBe(0);
      for (let i = 0; i < mesh.vertices.length; i++) {
        expect(Number.isFinite(mesh.vertices[i] ?? NaN)).toBe(true);
      }
      for (const idx of mesh.indices) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(maxVert);
      }
    }
  });

  it('places both M1/M3 oil rigs cleanly in open water below sea level on the baked ocean terrain', async () => {
    const fsMod = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsMod)) as unknown as {
      readFileSync(path: string): Uint8Array;
      readFileSync(path: string, enc: 'utf8'): string;
    };
    const manifest = JSON.parse(fs.readFileSync('public/packs/manifest.json', 'utf8')) as {
      terrains: Array<{ biome: string; file: string; size: number; worldExtentMeters: number }>;
    };
    const entry = manifest.terrains.find((t) => t.biome === 'ocean')!;
    const raw = fs.readFileSync(`public/packs/${entry.file}`);
    const heights = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    const minC = -entry.worldExtentMeters * 0.5;
    const sample = (x: number, z: number): number => {
      const gx = ((x - minC) / entry.worldExtentMeters) * (entry.size - 1);
      const gz = ((z - minC) / entry.worldExtentMeters) * (entry.size - 1);
      const ix = Math.max(0, Math.min(entry.size - 1, Math.floor(gx)));
      const iz = Math.max(0, Math.min(entry.size - 1, Math.floor(gz)));
      return heights[iz * entry.size + ix] ?? 999;
    };

    const world = new SimulationWorld({
      id: 'rig-water-check',
      seed: 1,
      sortie: 'ocean-strike',
      missionId: 'm1-ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 15.15,
      humidity: 0.56,
      turbidity: 2.2,
      terrainHeightAt: sample,
      spawnAiCount: 3,
    });
    const rigs = world.groundTargets.filter((g) => g.kind === 'oilrig');
    expect(rigs.length).toBe(2);
    for (const rig of rigs) {
      expect(rig.position[1]).toBe(90);
      for (let dx = -60; dx <= 60; dx += 20) {
        for (let dz = -60; dz <= 60; dz += 20) {
          expect(sample(rig.position[0] + dx, rig.position[2] + dz)).toBeLessThan(82);
        }
      }
    }
  });
});
