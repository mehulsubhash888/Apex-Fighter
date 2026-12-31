import { describe, expect, it } from 'vitest';
import {
  CAREER_STAGE_COUNT,
  CAREER_TOTAL_LEVELS,
  LEVELS_PER_STAGE,
} from '../shared/CareerContracts';
import {
  CAREER_LEVELS,
  CAREER_STAGES,
  getCareerLevelByNumber,
  getStageLevels,
} from '../src/career/careerCatalog';
import {
  CAREER_STORAGE_KEY,
  CareerProgressRepository,
} from '../src/career/careerRepo';
import { MetaProfileRepository } from '../src/meta/storageRepo';
import { createSafeStorage } from '../src/platform/types';
import { createTerrainHeightSampler } from '../src/render/clipmapMesh';
import { buildBoulderInstances, buildForestInstances } from '../src/render/sceneData';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { SimulationWorld } from '../src/sim/world';
import { isWaterBiome } from '../src/sim/worldEvents';
import { generateErodedTerrainChunk } from '../src/terrain/erosion';

function createMemStorage() {
  const map = new Map<string, string>();
  return createSafeStorage({
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(k: string) { return map.get(k) ?? null; },
    key(i: number) { return [...map.keys()][i] ?? null; },
    removeItem(k: string) { map.delete(k); },
    setItem(k: string, v: string) { map.set(k, v); },
  });
}

describe('Career Mode catalog integrity (6 stages × 10 levels = 60)', () => {
  it('defines exactly 6 stages, 10 levels each, 60 unique IDs and names, and 6 departures/bosses', () => {
    expect(CAREER_STAGES.length).toBe(CAREER_STAGE_COUNT);
    expect(CAREER_LEVELS.length).toBe(CAREER_TOTAL_LEVELS);
    const ids = new Set(CAREER_LEVELS.map((l) => l.id));
    const names = new Set(CAREER_LEVELS.map((l) => l.name));
    expect(ids.size).toBe(60);
    expect(names.size).toBe(60);

    for (const stage of CAREER_STAGES) {
      const stageLvls = getStageLevels(stage.id);
      expect(stageLvls.length).toBe(LEVELS_PER_STAGE);
      expect(stageLvls[0]!.departureKind).toBe(stage.departureKind);
      expect(stageLvls[9]!.boss).not.toBeNull();
      expect(stageLvls[9]!.boss!.phaseCount).toBe(stage.number === 6 ? 4 : 3);
      for (const l of stageLvls) {
        expect(l.objectiveText.length).toBeGreaterThan(5);
        expect(l.uniqueDelta.length).toBeGreaterThan(5);
        expect(l.bonusGoalText.length).toBeGreaterThan(3);
      }
    }
  });

  it('maintains smooth intra-stage and inter-stage difficulty transitions', () => {
    for (let s = 0; s < CAREER_STAGES.length; s++) {
      const lvls = getStageLevels(CAREER_STAGES[s]!.id);
      for (let i = 1; i < lvls.length; i++) {
        expect(lvls[i]!.difficulty.index).toBeGreaterThan(lvls[i - 1]!.difficulty.index);
      }
      if (s > 0) {
        const prevLv8 = getStageLevels(CAREER_STAGES[s - 1]!.id)[7]!.difficulty.index;
        const prevBoss = getStageLevels(CAREER_STAGES[s - 1]!.id)[9]!.difficulty.index;
        const curLv1 = lvls[0]!.difficulty.index;
        // Stage N+1 Lv 1 sits near Stage N Lv 8-9 difficulty and below the previous boss peak.
        expect(curLv1).toBeGreaterThanOrEqual(prevLv8 - 0.35);
        expect(curLv1).toBeLessThan(prevBoss);
      }
    }
  });

  it('instantiates and steps every single level 1..60 cleanly with valid objectives', () => {
    for (const lvl of CAREER_LEVELS) {
      const stage = CAREER_STAGES[lvl.stageNumber - 1]!;
      const world = new SimulationWorld({
        id: `test-${lvl.id}`,
        seed: 20261228,
        sortie: stage.sortie,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: stage.timeOfDayHours,
        humidity: stage.humidity,
        turbidity: stage.turbidity,
        terrainHeightAt: () => (stage.biome === 'ocean' ? 60 : 80),
        spawnAiCount: 0,
        careerLevel: lvl,
      });
      const obj = world.getMissionObjective();
      expect(obj.total).toBeGreaterThan(0);
      world.stepFixed({ seq: 1, pitch: 0.1, roll: 0, yaw: 0, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
      expect(Number.isFinite(world.player.position.x)).toBe(true);
      expect(Number.isFinite(world.player.position.y)).toBe(true);
      expect(Number.isFinite(world.player.position.z)).toBe(true);
    }
  });
});

describe('Career departures, bosses, progression, deduplication, and Quick Play isolation', () => {
  it('runs all 6 playable departures (~11.5s) and supports repeat skip + clean retry', () => {
    for (const stage of CAREER_STAGES) {
      const depLvl = getStageLevels(stage.id)[0]!;
      const world = new SimulationWorld({
        id: `dep-${depLvl.id}`,
        seed: 7,
        sortie: stage.sortie,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: stage.timeOfDayHours,
        humidity: stage.humidity,
        turbidity: stage.turbidity,
        terrainHeightAt: () => (stage.biome === 'ocean' ? 60 : 80),
        careerLevel: depLvl,
      });
      expect(world.departureActive).toBe(true);
      expect(world.departureDurationSec).toBeGreaterThanOrEqual(10);
      expect(world.departureDurationSec).toBeLessThanOrEqual(15);

      // Step through departure to transition smoothly into normal flight.
      for (let i = 0; i < 720; i++) {
        world.stepFixed({ seq: i + 1, pitch: 0.25, roll: 0, yaw: 0, throttle: 0.95, afterburner: true }, FIXED_DT_SEC);
        if (!world.departureActive) break;
      }
      expect(world.departureActive).toBe(false);

      // Retry restores departure cleanly and skipDeparture jumps straight airborne.
      world.resetPlayer();
      expect(world.departureActive).toBe(true);
      world.skipDeparture();
      expect(world.departureActive).toBe(false);
      expect(world.player.position.y).toBeGreaterThan(200);
    }
  });

  it('supports all 6 multi-phase bosses and completes Lv 60 Finale', () => {
    for (const stage of CAREER_STAGES) {
      const bossLvl = getStageLevels(stage.id)[9]!;
      const world = new SimulationWorld({
        id: `boss-${bossLvl.id}`,
        seed: 13,
        sortie: stage.sortie,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: stage.timeOfDayHours,
        humidity: stage.humidity,
        turbidity: stage.turbidity,
        terrainHeightAt: () => (stage.biome === 'ocean' ? 60 : 80),
        careerLevel: bossLvl,
      });
      const status0 = world.getBossStatus()!;
      expect(status0.hp).toBe(bossLvl.boss!.maxHealth);
      expect(status0.phase).toBe(1);

      const lead = world.aiAgents.find((a) => a.entity.id === 'boss-lead')!;
      lead.entity.health = bossLvl.boss!.maxHealth * 0.2;
      // Directly place a tracer right on boss-lead to trigger damage + phase shift cleanly.
      world.tracers.push({
        x: lead.entity.position.x,
        y: lead.entity.position.y,
        z: lead.entity.position.z,
        vx: 0,
        vy: 0,
        vz: 0,
        lifeSec: 1,
        fromPlayer: true,
      });
      world.stepFixed({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.85, afterburner: false }, FIXED_DT_SEC);
      expect(world.getBossStatus()!.phase).toBeGreaterThan(1);

      // Defeat boss-lead -> missionComplete triggers immediately.
      lead.entity.health = 1;
      world.tracers.push({
        x: lead.entity.position.x,
        y: lead.entity.position.y,
        z: lead.entity.position.z,
        vx: 0,
        vy: 0,
        vz: 0,
        lifeSec: 1,
        fromPlayer: true,
      });
      world.stepFixed({ seq: 2, pitch: 0, roll: 0, yaw: 0, throttle: 0.85, afterburner: false }, FIXED_DT_SEC);
      expect(world.missionComplete).toBe(true);
      expect(world.missionStars).toBeGreaterThanOrEqual(1);
    }
  });

  it('unlocks all 60 levels sequentially, blocks duplicate rewards, saves safely, and isolates Quick Play', () => {
    const store = createMemStorage();
    const meta = new MetaProfileRepository(store);
    const career = new CareerProgressRepository(store);
    const initialQuickPlayCredits = meta.snapshot.credits;

    expect(career.isStageUnlocked('stage-1')).toBe(true);
    expect(career.isStageUnlocked('stage-2')).toBe(false);

    // Clear all 60 levels sequentially and verify stage unlocks happen on levels 10, 20, 30, 40, 50.
    for (let n = 1; n <= 60; n++) {
      const lvl = getCareerLevelByNumber(n);
      expect(career.isLevelUnlocked(n)).toBe(true);
      const res = career.recordLevelCompletion({ levelId: lvl.id, score: 1000 + n * 50, elapsedSec: 50, stars: 3 });
      expect(res.rewardCredits).toBe(lvl.firstTimeRewardCredits);
      const granted = meta.grantCareerReward(lvl.id, res.rewardCredits);
      expect(granted).toBe(lvl.firstTimeRewardCredits);

      // Replay must NOT grant duplicate credits or lower best stars.
      const replay = career.recordLevelCompletion({ levelId: lvl.id, score: 100, elapsedSec: 90, stars: 1 });
      expect(replay.duplicateRewardBlocked).toBe(true);
      expect(replay.rewardCredits).toBe(0);
      expect(meta.grantCareerReward(lvl.id, lvl.firstTimeRewardCredits)).toBe(0);
      expect(career.snapshot.levelStars[lvl.id]).toBe(3);

      if (n % 10 === 0 && n < 60) {
        expect(res.unlockedNextStageId).toBe(`stage-${n / 10 + 1}`);
      }
      if (n === 60) {
        expect(res.careerCompletedNow).toBe(true);
      }
    }

    expect(career.snapshot.careerCompleted).toBe(true);
    expect(career.getTotalStars()).toBe(180);
    expect(career.getPilotRank().name).toBe('Apex Legend');
    expect(meta.snapshot.credits).toBeGreaterThan(initialQuickPlayCredits);
    // Quick Play mission unlock state remains completely untouched!
    expect(meta.snapshot.unlockedMissionIds).toEqual(['m1-ocean-strike']);

    // Corrupt Career JSON degrades cleanly to safe defaults without crashing.
    store.setItem(CAREER_STORAGE_KEY, '{broken-json');
    const recovered = new CareerProgressRepository(store);
    expect(recovered.snapshot.unlockedMaxLevel).toBe(1);
    expect(recovered.isStageUnlocked('stage-1')).toBe(true);
    expect(recovered.isStageUnlocked('stage-2')).toBe(false);
  });

  it('isolates test-only all-stage unlock mode from normal Career saves', () => {
    const store = createMemStorage();
    const releaseRepo = new CareerProgressRepository(store);
    expect(releaseRepo.snapshot.unlockedMaxLevel).toBe(1);
    expect(releaseRepo.isStageUnlocked('stage-2')).toBe(false);

    const testKey = 'apex_fighter_career_test_v1';
    const testRepo = new CareerProgressRepository(store, { unlockAllStages: true, storageKey: testKey });
    expect(testRepo.snapshot.unlockedMaxLevel).toBe(60);
    for (const st of CAREER_STAGES) expect(testRepo.isStageUnlocked(st.id)).toBe(true);
    for (let n = 1; n <= 60; n++) expect(testRepo.isLevelUnlocked(n)).toBe(true);
    testRepo.recordLevelCompletion({ levelId: 'c-55', score: 900, elapsedSec: 40, stars: 2 });
    expect(store.getItem(testKey)).not.toBeNull();
    expect(store.getItem(CAREER_STORAGE_KEY)).toBeNull();
    expect(new CareerProgressRepository(store).snapshot.unlockedMaxLevel).toBe(1);
  });
});

describe('Distinct stage geography, open-water placement, gate clearances, and departure controls', () => {
  const WORLD_SEED = 20261228;
  const STAGE_OFFSETS = [101, 202, 303, 404, 505, 606] as const;

  it('generates 6 distinct biomes and unique eroded heightfield hashes', () => {
    const biomes = new Set(CAREER_STAGES.map((s) => s.biome));
    expect(biomes.size).toBe(6);

    const hashes = new Set<string>();
    const samplers = new Map<string, (x: number, z: number) => number>();
    const metas = new Map<string, ReturnType<typeof generateErodedTerrainChunk>['meta']>();

    for (let i = 0; i < CAREER_STAGES.length; i++) {
      const st = CAREER_STAGES[i]!;
      const chunk = generateErodedTerrainChunk({
        id: `test-${st.id}`,
        seed: WORLD_SEED + STAGE_OFFSETS[i]!,
        revision: 1,
        size: 128,
        chunkX: 0,
        chunkZ: 0,
        worldExtentMeters: 4096,
        biome: st.biome,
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
      expect(chunk.meta.hasWater).toBe(isWaterBiome(st.biome));
      expect(hashes.has(chunk.meta.heightfieldHash)).toBe(false);
      hashes.add(chunk.meta.heightfieldHash);
      samplers.set(st.id, createTerrainHeightSampler(chunk.heights, chunk.size, chunk.meta));
      metas.set(st.id, chunk.meta);
    }

    expect(hashes.size).toBe(6);
    // Stage 3 Himalayan Passage towers above 1,000 m; Stage 4 Carrier Zone stays deep open ocean at center.
    expect(metas.get('stage-3')!.heightMaxMeters).toBeGreaterThan(1000);
    expect(samplers.get('stage-4')!(0, -280)).toBeLessThan(70);
    expect(samplers.get('stage-4')!(-380, -540)).toBeLessThan(70);
    expect(samplers.get('stage-4')!(400, -490)).toBeLessThan(70);

    // Every single level 1..60 keeps water targets strictly offshore & gates safely above terrain!
    for (const lvl of CAREER_LEVELS) {
      const st = CAREER_STAGES[lvl.stageNumber - 1]!;
      const hAt = samplers.get(st.id)!;
      const world = new SimulationWorld({
        id: `geo-${lvl.id}`,
        seed: WORLD_SEED,
        sortie: st.sortie,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: st.timeOfDayHours,
        humidity: st.humidity,
        turbidity: st.turbidity,
        terrainHeightAt: hAt,
        careerLevel: lvl,
      });
      if (isWaterBiome(st.biome)) {
        for (const gt of world.groundTargets) {
          expect(hAt(gt.position[0], gt.position[2])).toBeLessThan(83);
        }
      }
      for (const g of world.gates) {
        const floor = Math.max(isWaterBiome(st.biome) ? 90 : -999, hAt(g.position[0], g.position[2]));
        expect(g.position[1]).toBeGreaterThanOrEqual(floor + 70);
      }
    }
  });

  it('responds to throttle, pitch, and left/right steering during every stage departure', () => {
    for (const stage of CAREER_STAGES) {
      const depLvl = getStageLevels(stage.id)[0]!;
      const mk = () => new SimulationWorld({
        id: `ctl-${depLvl.id}`,
        seed: 7,
        sortie: stage.sortie,
        mode: 'solo-offline',
        shardId: null,
        terrainRevision: 1,
        wfcRevision: 1,
        timeOfDayHours: stage.timeOfDayHours,
        humidity: stage.humidity,
        turbidity: stage.turbidity,
        terrainHeightAt: () => (isWaterBiome(stage.biome) ? 60 : 80),
        careerLevel: depLvl,
      });

      const climb = mk();
      const fastStraight = mk();
      const level = mk();
      const startZ = climb.player.position.z;
      // Stationary runway / carrier start before applying throttle.
      expect(climb.player.vfx.mach).toBe(0);
      expect(climb.player.aglMeters).toBe(0);
      for (let i = 0; i < 420; i++) {
        // In default manual 360° mode, keep wings level during rollout and apply a gentle yaw turn + climb after liftoff.
        const bankCmd = i >= 240 && i < 252 ? -0.25 : 0.0;
        climb.stepFixed({ seq: i + 1, pitch: 0.32, roll: bankCmd, yaw: 0.45, throttle: 1.0, afterburner: true }, FIXED_DT_SEC);
        fastStraight.stepFixed({ seq: i + 1, pitch: 0.0, roll: 0.0, yaw: 0.0, throttle: 1.0, afterburner: true }, FIXED_DT_SEC);
        level.stepFixed({ seq: i + 1, pitch: 0.0, roll: 0.0, yaw: 0.0, throttle: 0.45, afterburner: false }, FIXED_DT_SEC);
      }
      expect(climb.player.position.y).toBeGreaterThan(level.player.position.y + 8);
      expect(Math.abs(climb.player.position.x - level.player.position.x)).toBeGreaterThan(50);
      expect(startZ - fastStraight.player.position.z).toBeGreaterThan(startZ - level.player.position.z + 40);
      expect(fastStraight.player.vfx.mach).toBeGreaterThan(level.player.vfx.mach);
      const q = climb.player.orientation;
      expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 4);
    }
  });

  it('grants checkpoint hull and ammo recovery when passing a marked checkpoint gate', () => {
    const lvl = getCareerLevelByNumber(1);
    const world = new SimulationWorld({
      id: 'ckpt-test',
      seed: 11,
      sortie: 'ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 14.6,
      humidity: 0.5,
      turbidity: 2.0,
      terrainHeightAt: () => 60,
      careerLevel: lvl,
    });
    world.skipDeparture();
    world.player.health = 50;
    world.ammoCannon = 40;
    const ckGate = world.gates.find((g) => lvl.difficulty.checkpointGates.includes(g.order + 1))!;
    world.player.position.x = ckGate.position[0];
    world.player.position.y = ckGate.position[1];
    world.player.position.z = ckGate.position[2];
    world.stepFixed({ seq: 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false }, FIXED_DT_SEC);
    expect(world.player.health).toBe(70);
    expect(world.ammoCannon).toBeGreaterThanOrEqual(70);
    expect(world.ammoCannon).toBeLessThan(72);
    expect(world.checkpointBannerTimerSec).toBeGreaterThan(0);
  });

  it('keeps land-stage departure corridors clear of trees and boulders', () => {
    const flatLand = () => 110;
    const forest = buildForestInstances(20261228 + 303, 0, -460, null, flatLand);
    const boulders = buildBoulderInstances(20261228 + 303, 0, -460, null, flatLand);
    for (let i = 0; i < forest.count; i++) {
      const wx = forest.data[i * 8]!;
      const wz = forest.data[i * 8 + 2]!;
      expect(Math.abs(wx) < 130 && wz > -360 && wz < 960).toBe(false);
    }
    for (let i = 0; i < boulders.count; i++) {
      const wx = boulders.data[i * 8]!;
      const wz = boulders.data[i * 8 + 2]!;
      expect(Math.abs(wx) < 130 && wz > -360 && wz < 960).toBe(false);
    }
  });
});
