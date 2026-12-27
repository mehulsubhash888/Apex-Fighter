import { describe, expect, it } from 'vitest';
import { JetAudioEngine } from '../src/audio/jetAudio';
import { quatNorm } from '../src/math/quat';
import { buildFighterJetMesh } from '../src/render/sceneGeometry';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { SimulationWorld } from '../src/sim/world';
import { generateErodedTerrainChunk } from '../src/terrain/erosion';

describe('Phase 4 plateau flattening, AI patrol, missiles, volumetric jet, and audio', () => {
  it('flattens the WFC airbase plateau cleanly with periodic seamless borders', () => {
    const t = generateErodedTerrainChunk({
      id: 'plateau-test',
      seed: 20261228,
      revision: 1,
      size: 64,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: 4096,
      erosion: {
        iterations: 1000,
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
      airbasePlateau: {
        centerX: 0,
        centerZ: -680,
        halfWidthMeters: 220,
        halfDepthMeters: 220,
        blendMarginMeters: 200,
        heightMeters: 96,
      },
    });

    // Inside plateau -> flat 96 m.
    expect(t.sampleHeight(0, -680)).toBeCloseTo(96, 1);
    expect(t.sampleHeight(120, -620)).toBeCloseTo(96, 1);

    // Opposite tile borders match exactly for seamless infinite clipmap wrapping.
    for (let z = 0; z < t.size; z++) {
      expect(t.heights[z * t.size]).toBeCloseTo(t.heights[z * t.size + t.size - 1] ?? 0, 5);
    }
    for (let x = 0; x < t.size; x++) {
      expect(t.heights[x]).toBeCloseTo(t.heights[(t.size - 1) * t.size + x] ?? 0, 5);
    }
  });

  it('runs deterministic AI patrol drones, lock-on targeting, and missile lifecycle', () => {
    const world = new SimulationWorld({
      id: 'combat-test',
      seed: 777,
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 16.5,
      humidity: 0.78,
      turbidity: 2.8,
      spawnAiCount: 3,
    });

    for (let i = 0; i < 10; i++) {
      world.stepFixed({ seq: i + 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
    }
    expect(world.aiAgents.length).toBe(3);
    expect(world.lockedTargetId).not.toBeNull();
    for (const a of world.aiAgents) {
      expect(Math.abs(quatNorm([a.entity.orientation.x, a.entity.orientation.y, a.entity.orientation.z, a.entity.orientation.w]) - 1)).toBeLessThan(1e-5);
    }

    expect(world.fireMissile()).toBe(true);
    expect(world.missiles.length).toBe(1);
    // Cooldown prevents instant duplicate spam.
    expect(world.fireMissile()).toBe(false);

    for (let i = 0; i < 180; i++) {
      world.stepFixed({ seq: 20 + i, pitch: 0, roll: 0, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
    }
    expect(world.hits >= 1 || world.createSnapshot().entities.length >= 4).toBe(true);
  });

  it('builds a volumetric solid jet mesh with thicker wings and twin nozzles', () => {
    const jet = buildFighterJetMesh();
    let maxY = -Infinity;
    let minY = Infinity;
    for (let i = 1; i < jet.vertices.length; i += 9) {
      const y = jet.vertices[i] ?? 0;
      if (y > maxY) maxY = y;
      if (y < minY) minY = y;
    }
    expect(maxY - minY).toBeGreaterThan(3.0);
    // Larger triangle count due to solid closed wing slabs + twin nacelles.
    expect(jet.indices.length / 3).toBeGreaterThan(100);
  });

  it('keeps JetAudioEngine safe in headless Node runtime', () => {
    const audio = new JetAudioEngine();
    audio.unlock();
    audio.update(0.8, true, 1.05);
    audio.playBoomThump();
    audio.playCannonShot();
    audio.playMissileLaunch();
    audio.playExplosion();
    audio.playGateChime();
    audio.playFlarePop();
    audio.muted = true;
    audio.update(0.2, false, 0.5);
    audio.dispose();
    expect(audio.muted).toBe(true);
  });

  it('supports cannon fire, flares, sky gates, and positive-pitch climb (W/Up = UP)', () => {
    const world = new SimulationWorld({
      id: 'climb-test',
      seed: 123,
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 16.8,
      humidity: 0.8,
      turbidity: 3.0,
      spawnAiCount: 3,
    });
    const y0 = world.player.position.y;
    for (let i = 0; i < 30; i++) {
      world.stepFixed({ seq: i + 1, pitch: 1, roll: 0, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
    }
    expect(world.player.position.y).toBeGreaterThan(y0 + 10);
    expect(world.fireCannon()).toBe(true);
    expect(world.tracers.length).toBe(1);
    expect(world.deployFlares()).toBe(true);
    expect(world.ammoFlares).toBe(11);
    expect(world.gates.length).toBeGreaterThanOrEqual(4);
  });
});
