import { describe, expect, it } from 'vitest';
import type { WfcSeedManifest } from '../shared/WfcSeedManifest';
import { CAREER_STAGES, getStageLevels } from '../src/career/careerCatalog';
import { TutorialController } from '../src/meta/tutorial';
import { createTerrainHeightSampler } from '../src/render/clipmapMesh';
import { createPackedFleetBuffers, packFleetAndGates } from '../src/render/sceneData';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { resetAfterburnerControl, stepAfterburnerControl, type AfterburnerControlState } from '../src/sim/flight';
import { SimulationWorld } from '../src/sim/world';
import { isWaterBiome } from '../src/sim/worldEvents';
import { generateErodedTerrainChunk } from '../src/terrain/erosion';

const TEST_SEED = 20261228;
const STAGE_OFFSETS = [101, 202, 303, 404, 505, 606] as const;

function makeStageTerrain(stageIndex: number) {
  const st = CAREER_STAGES[stageIndex]!;
  const isOcean = isWaterBiome(st.biome);
  const chunk = generateErodedTerrainChunk({
    id: `reg-${st.id}`,
    seed: TEST_SEED + STAGE_OFFSETS[stageIndex]!,
    revision: 1,
    size: 128,
    chunkX: 0,
    chunkZ: 0,
    worldExtentMeters: 4096,
    biome: st.biome,
    departurePlateau: !isOcean
      ? { centerX: 0, centerZ: 570, heightMeters: 108, halfWidthMeters: 65, halfDepthMeters: 230, blendMarginMeters: 140 }
      : undefined,
    erosion: {
      iterations: 4000,
      inertia: 0.08,
      sedimentCapacityFactor: 4.0,
      minSedimentCapacity: 0.01,
      erodeSpeed: 0.3,
      depositSpeed: 0.3,
      evaporateSpeed: 0.02,
      gravityMps2: 9.80665,
      dropletRadius: 3,
      maxLifetimeSteps: 36,
    },
  });
  return {
    stage: st,
    sampler: createTerrainHeightSampler(chunk.heights, chunk.size, chunk.meta),
  };
}

const TEST_WFC_MANIFEST: WfcSeedManifest = {
  schemaVersion: 1,
  id: 'wfc-obstacle-test',
  seed: 42,
  revision: 1,
  baseName: 'TEST-BASE',
  gridWidth: 3,
  gridHeight: 1,
  gridDepth: 3,
  cellSizeMeters: 48,
  worldOriginMeters: [0, 0, -500],
  maxBacktracks: 64,
  solverAttempts: 1,
  solved: true,
  tileRules: [],
  modules: [
    {
      instanceId: 'tower-inst-1',
      tileId: 'tower-1',
      category: 'tower',
      gridX: 0,
      gridY: 0,
      gridZ: 0,
      rotationStep: 0,
      worldPositionMeters: [380, 0, -500],
      interior: null,
    },
    {
      instanceId: 'hangar-inst-1',
      tileId: 'hangar-1',
      category: 'hangar',
      gridX: 1,
      gridY: 0,
      gridZ: 0,
      rotationStep: 0,
      worldPositionMeters: [0, 0, -500],
      interior: null,
    },
  ],
  manifestHash: 'test-hash',
};

describe('Owner-reported regression fixes', () => {
  it('keeps non-player aircraft clear of terrain, WFC buildings, and naval vessels across all 6 stages and Quick Play', () => {
    // Test every Career stage finale/mid level with active AI drones + WFC structures over 1,200 fixed ticks (20s).
    for (let i = 0; i < CAREER_STAGES.length; i++) {
      const { stage, sampler } = makeStageTerrain(i);
      const lvl = getStageLevels(stage.id)[9]!;
      const world = new SimulationWorld({
        id: `ai-clr-${lvl.id}`,
        seed: TEST_SEED,
        sortie: stage.sortie,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: stage.timeOfDayHours,
        humidity: stage.humidity,
        turbidity: stage.turbidity,
        terrainHeightAt: sampler,
        careerLevel: lvl,
      });
      world.syncGroundTargetsFromManifest(TEST_WFC_MANIFEST);
      expect(world.aiAgents.length).toBeGreaterThan(0);

      // Force an AI agent right above a tall terrain obstacle to verify anti-penetration recovery too.
      const testAi = world.aiAgents[0]!;
      const floorAtTest = world.sampleObstacleFloor(testAi.entity.position.x, testAi.entity.position.z);
      testAi.entity.position.y = floorAtTest - 15;
      testAi.entity.velocity.y = -40;

      for (let t = 0; t < 1200; t++) {
        world.stepFixed({ seq: t + 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.75, afterburner: false }, FIXED_DT_SEC);
        for (const a of world.aiAgents) {
          if (!a.entity.alive) continue;
          const floor = world.sampleObstacleFloor(a.entity.position.x, a.entity.position.z);
          expect(a.entity.position.y).toBeGreaterThanOrEqual(floor + 20);
          const q = a.entity.orientation;
          expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 3);
        }
      }
    }

    // Also verify Quick Play Ocean Strike & Sunset Canyon with naval vessels + WFC buildings.
    const { sampler: oceanSampler } = makeStageTerrain(3);
    const { sampler: canyonSampler } = makeStageTerrain(2);
    for (const [missionId, sortie, sampler] of [
      ['m1-ocean-strike', 'ocean-strike', oceanSampler],
      ['m2-valley-intercept', 'sunset-canyon', canyonSampler],
    ] as const) {
      const world = new SimulationWorld({
        id: `ai-qp-${missionId}`,
        seed: TEST_SEED,
        sortie,
        missionId,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: 16.5,
        humidity: 0.6,
        turbidity: 2.2,
        terrainHeightAt: sampler,
        spawnAiCount: 4,
      });
      world.syncGroundTargetsFromManifest(TEST_WFC_MANIFEST);
      for (let t = 0; t < 900; t++) {
        world.stepFixed({ seq: t + 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
        for (const a of world.aiAgents) {
          if (!a.entity.alive) continue;
          const floor = world.sampleObstacleFloor(a.entity.position.x, a.entity.position.z);
          expect(a.entity.position.y).toBeGreaterThanOrEqual(floor + 20);
        }
      }
    }
  });

  it('starts every Career stage Lv 1 completely stationary on its runway/carrier and lifts off cleanly', () => {
    for (let i = 0; i < CAREER_STAGES.length; i++) {
      const { stage, sampler } = makeStageTerrain(i);
      const depLvl = getStageLevels(stage.id)[0]!;
      const world = new SimulationWorld({
        id: `stat-${depLvl.id}`,
        seed: TEST_SEED,
        sortie: stage.sortie,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: stage.timeOfDayHours,
        humidity: stage.humidity,
        turbidity: stage.turbidity,
        terrainHeightAt: sampler,
        careerLevel: depLvl,
      });

      expect(world.departureActive).toBe(true);
      expect(world.departureSurface).not.toBeNull();
      expect(world.player.throttle).toBe(0);
      expect(world.player.velocity.x).toBe(0);
      expect(world.player.velocity.y).toBe(0);
      expect(world.player.velocity.z).toBe(0);
      expect(world.player.vfx.mach).toBe(0);
      expect(world.player.vfx.afterburner).toBe(false);
      expect(world.player.aglMeters).toBe(0);

      if (stage.number === 4) {
        expect(world.departureSurface!.kind).toBe('carrier');
        expect(world.departureSurface!.deckY).toBeCloseTo(106.2, 2);
        expect(world.player.position.x).toBeCloseTo(-4, 2);
        expect(world.player.position.z).toBeCloseTo(710, 2);
      } else {
        expect(world.departureSurface!.kind).toBe('runway');
        expect(world.player.position.x).toBeCloseTo(0, 2);
        expect(world.player.position.z).toBeCloseTo(720, 2);
      }

      // Resetting afterburner control on stationary departure must keep throttle at 0.
      const ab: AfterburnerControlState = { throttle: 0.82, afterburner: true, afterburnerOverride: null };
      resetAfterburnerControl(ab, world.player.throttle, true);
      expect(ab.throttle).toBe(0);
      expect(ab.afterburner).toBe(false);

      // Sitting idle with zero throttle must keep jet stationary on the surface!
      const startZ = world.player.position.z;
      for (let t = 0; t < 120; t++) {
        stepAfterburnerControl(ab, { boostHeld: false, brakeHeld: false, autoAccel: false, dtSec: FIXED_DT_SEC, allowZeroThrottle: true });
        world.stepFixed({ seq: t + 1, pitch: 0, roll: 0, yaw: 0, throttle: ab.throttle, afterburner: ab.afterburner }, FIXED_DT_SEC);
      }
      expect(world.player.position.z).toBeCloseTo(startZ, 3);
      expect(world.player.vfx.mach).toBe(0);
      expect(world.getDepartureStatus()?.prompt).toContain('STATIONARY ON');

      // Holding boost accelerates down the deck, rotates at V1, and lifts off cleanly into flight.
      let sawRoll = false;
      for (let t = 0; t < 750; t++) {
        stepAfterburnerControl(ab, { boostHeld: true, brakeHeld: false, autoAccel: false, dtSec: FIXED_DT_SEC, allowZeroThrottle: world.departureActive });
        const pullUp = world.player.vfx.mach * 340.29 >= 68 ? 0.55 : 0;
        world.stepFixed({ seq: 121 + t, pitch: pullUp, roll: 0, yaw: 0, throttle: ab.throttle, afterburner: ab.afterburner }, FIXED_DT_SEC);
        if (world.departureActive && world.player.aglMeters === 0 && world.player.vfx.mach > 0.05) sawRoll = true;
        if (!world.departureActive) break;
      }
      expect(sawRoll).toBe(true);
      expect(world.departureActive).toBe(false);
      expect(world.player.position.y).toBeGreaterThan(world.departureSurface!.deckY + 45);
      // Confirm unobstructed climb-out corridor ahead of every stage runway/carrier deck (zero cliff walls!).
      for (let z = 720; z >= -200; z -= 80) {
        const hCenter = sampler(0, z);
        expect(hCenter).toBeLessThan(180);
      }
    }
  });

  it('enforces compulsory first-time tutorial including old skipped-only saves while keeping Replay skippable', () => {
    const fresh = new TutorialController();
    expect(fresh.compulsory).toBe(true);
    expect(fresh.canSkip).toBe(false);
    expect(fresh.skip()).toBe(false);
    expect(fresh.isActive).toBe(true);

    // Old save that recorded skipped=true without completed=true must still be compulsory once.
    const legacySkipped = new TutorialController({ completed: false, skipped: true, currentStepIndex: 2 });
    expect(legacySkipped.compulsory).toBe(true);
    expect(legacySkipped.isActive).toBe(true);
    expect(legacySkipped.canSkip).toBe(false);
    expect(legacySkipped.skip()).toBe(false);

    // Completing all 5 steps clears compulsory & saves completion.
    const progressing = new TutorialController();
    for (let i = 0; i < 5; i++) expect(progressing.advance()).toBe(true);
    expect(progressing.completed).toBe(true);
    expect(progressing.compulsory).toBe(false);
    expect(progressing.isActive).toBe(false);

    // Returning player skips tutorial immediately on launch.
    const returning = new TutorialController({ completed: true, skipped: false, currentStepIndex: 4 });
    expect(returning.compulsory).toBe(false);
    expect(returning.isActive).toBe(false);

    // Settings Replay remains skippable.
    returning.reset();
    expect(returning.isActive).toBe(true);
    expect(returning.compulsory).toBe(false);
    expect(returning.canSkip).toBe(true);
    expect(returning.skip()).toBe(true);
    expect(returning.isActive).toBe(false);
  });

  it('tilts, sinks, emits foam/bubble events, and removes destroyed ships and oil rigs cleanly', () => {
    const world = new SimulationWorld({
      id: 'sink-test',
      seed: TEST_SEED,
      sortie: 'ocean-strike',
      missionId: 'm1-ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 14.5,
      humidity: 0.5,
      turbidity: 2.0,
      terrainHeightAt: () => 50,
      spawnAiCount: 0,
    });
    const targets = world.groundTargets.filter((g) => g.kind === 'carrier' || g.kind === 'destroyer' || g.kind === 'oilrig');
    expect(targets.length).toBeGreaterThanOrEqual(3);

    const carrier = targets.find((g) => g.kind === 'carrier')!;
    const ddg = targets.find((g) => g.kind === 'destroyer')!;
    const rig = targets.find((g) => g.kind === 'oilrig')!;
    const initialScore = world.score;

    // Destroy carrier, destroyer, and oil rig directly via player missile impacts on same tick.
    for (const gt of [carrier, ddg, rig]) {
      gt.health = 10;
      world.tracers.push({
        x: gt.position[0],
        y: gt.position[1] + 12,
        z: gt.position[2],
        vx: 0,
        vy: 0,
        vz: 0,
        lifeSec: 1,
        fromPlayer: true,
      });
    }
    world.stepFixed({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
    expect(carrier.alive).toBe(false);
    expect(ddg.alive).toBe(false);
    expect(rig.alive).toBe(false);
    const scoreAfterKill = world.score;
    expect(scoreAfterKill).toBeGreaterThan(initialScore);

    const bufs = createPackedFleetBuffers();
    let sawSinkEvent = false;
    let sawTiltedDescent = false;
    const baseCarrierY = carrier.position[1];

    // Advance ~1.17s (halfway through ~2.33s 3x sink): confirm tilt + lower drawY + water-sink events + no wake!
    for (let t = 0; t < 70; t++) {
      world.stepFixed({ seq: 2 + t, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
      if (world.drainEvents().some((e) => e.kind === 'water-sink')) sawSinkEvent = true;
    }
    expect(sawSinkEvent).toBe(true);
    expect(carrier.sinkProgress).toBeGreaterThan(0.42);
    expect(carrier.sinkProgress).toBeLessThan(0.58);
    expect(ddg.sinkProgress).toBeCloseTo(carrier.sinkProgress!, 4);
    expect(rig.sinkProgress).toBeCloseTo(carrier.sinkProgress!, 4);

    const midTargets = world.getInterpolatedGroundTargets(1);
    const midPack = packFleetAndGates(midTargets, [], 1.17, bufs);
    expect(midPack.carrierCount).toBe(1);
    expect(midPack.wakeCount).toBeLessThan(targets.length); // Destroyed ships stop producing wakes.
    const drawY = bufs.carrierInstData[1]!;
    const sinkRoll = bufs.carrierInstData[8]!;
    const sinkPitch = bufs.carrierInstData[9]!;
    if (drawY < baseCarrierY - 5 && (Math.abs(sinkRoll) > 0.05 || Math.abs(sinkPitch) > 0.05)) {
      sawTiltedDescent = true;
    }
    expect(sawTiltedDescent).toBe(true);
    // Score must never duplicate while ships continue sinking.
    expect(world.score).toBe(scoreAfterKill);

    // At 2.10s (126 ticks total), hulls are almost submerged and NOT prematurely popped out.
    for (let t = 0; t < 56; t++) {
      world.stepFixed({ seq: 80 + t, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
    }
    expect(carrier.sinkProgress).toBeGreaterThan(0.85);
    expect(carrier.sinkProgress).toBeLessThan(1.0);
    expect(carrier.sunkRemoved).toBeFalsy();
    expect(ddg.sunkRemoved).toBeFalsy();
    expect(rig.sunkRemoved).toBeFalsy();

    // Advance past 2.33s (150 ticks = 2.50s total): all 3 waterborne types removed cleanly.
    for (let t = 0; t < 24; t++) {
      world.stepFixed({ seq: 140 + t, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
    }
    expect(carrier.sunkRemoved).toBe(true);
    expect(ddg.sunkRemoved).toBe(true);
    expect(rig.sunkRemoved).toBe(true);
    const endTargets = world.getInterpolatedGroundTargets(1);
    const aliveDdgs = endTargets.filter((g) => g.kind === 'destroyer' && g.alive).length;
    const aliveRigs = endTargets.filter((g) => g.kind === 'oilrig' && g.alive).length;
    const endPack = packFleetAndGates(endTargets, [], 2.6, bufs);
    expect(endPack.carrierCount).toBe(0);
    expect(endPack.ddgCount).toBe(aliveDdgs);
    expect(endPack.rigCount).toBe(aliveRigs);
    expect(world.score).toBe(scoreAfterKill);
  });

  it('keeps Home showcaseMode loop safe, airborne, and popup-free for over 5.5 minutes', () => {
    const { sampler: oceanSampler } = makeStageTerrain(3);
    const { sampler: canyonSampler } = makeStageTerrain(2);
    for (const [missionId, sortie, sampler] of [
      ['m1-ocean-strike', 'ocean-strike', oceanSampler],
      ['m2-valley-intercept', 'sunset-canyon', canyonSampler],
    ] as const) {
      const world = new SimulationWorld({
        id: `showcase-${missionId}`,
        seed: TEST_SEED,
        sortie,
        missionId,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: 16.5,
        humidity: 0.6,
        turbidity: 2.2,
        terrainHeightAt: sampler,
        spawnAiCount: 4,
      });
      world.syncGroundTargetsFromManifest(TEST_WFC_MANIFEST);
      world.showcaseMode = true;
      // Inject extreme pilot input (full dive + zero throttle) to prove Home background ignores player input.
      for (let t = 0; t < 20000; t++) {
        world.stepFixed({ seq: t + 1, pitch: -1, roll: 1, yaw: 1, throttle: 0, afterburner: false }, FIXED_DT_SEC);
        if (t % 250 === 0) {
          expect(world.player.alive).toBe(true);
          expect(world.player.health).toBe(100);
          expect(world.player.fuel).toBe(100);
          expect(world.player.stallActive).toBe(false);
          expect(world.missionComplete).toBe(false);
          expect(world.crashReason).toBeNull();
          expect(world.activeWarnings).toHaveLength(0);
          expect(world.missiles).toHaveLength(0);
          expect(world.tracers).toHaveLength(0);
          expect(world.drainEvents()).toHaveLength(0);
          expect(world.drainScoreEvents()).toHaveLength(0);
          const p = world.player.position;
          expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
          const floor = world.sampleObstacleFloor(p.x, p.z);
          expect(p.y).toBeGreaterThanOrEqual(floor + 120);
          const q = world.player.orientation;
          expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 3);
          for (const a of world.aiAgents) {
            if (!a.entity.alive) continue;
            const af = world.sampleObstacleFloor(a.entity.position.x, a.entity.position.z);
            expect(a.entity.position.y).toBeGreaterThanOrEqual(af + 140);
          }
          if (sortie === 'ocean-strike') {
            for (const gt of world.groundTargets) {
              if (gt.kind === 'carrier' || gt.kind === 'destroyer') {
                expect(Math.abs(gt.position[0])).toBeLessThanOrEqual(1105);
                expect(gt.position[2]).toBeGreaterThanOrEqual(-1305);
                expect(gt.position[2]).toBeLessThanOrEqual(405);
              }
            }
          }
        }
      }
      expect(world.simTimeSec).toBeGreaterThan(330);
    }
  });
});
