import { beforeAll, describe, expect, it } from 'vitest';
import { quatNorm, quatRotateVec3Into, type MutableVec3 } from '../src/math/quat';
import { SharedCameraRig } from '../src/render/sceneData';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { HomeShowcaseController } from '../src/sim/homeShowcase';
import { SimulationWorld } from '../src/sim/world';

interface NodeFsSubset {
  readFileSync(p: string): Uint8Array;
}

async function loadBakedSampler(file: string, size: number, extent: number, waterLevel: number | null): Promise<(x: number, z: number) => number> {
  const fsMod = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsMod)) as unknown as NodeFsSubset;
  const raw = fs.readFileSync(`public/packs/${file}`);
  const f32 = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const half = extent / 2;
  return (x: number, z: number): number => {
    const u = Math.max(0, Math.min(size - 1, ((x + half) / extent) * (size - 1)));
    const v = Math.max(0, Math.min(size - 1, ((z + half) / extent) * (size - 1)));
    const x0 = Math.floor(u);
    const z0 = Math.floor(v);
    const x1 = Math.min(size - 1, x0 + 1);
    const z1 = Math.min(size - 1, z0 + 1);
    const fx = u - x0;
    const fz = v - z0;
    const h00 = f32[z0 * size + x0] ?? 90;
    const h10 = f32[z0 * size + x1] ?? 90;
    const h01 = f32[z1 * size + x0] ?? 90;
    const h11 = f32[z1 * size + x1] ?? 90;
    const h0 = h00 + (h10 - h00) * fx;
    const h1 = h01 + (h11 - h01) * fx;
    const h = h0 + (h1 - h0) * fz;
    return waterLevel !== null ? Math.max(waterLevel, h) : h;
  };
}

function yawFromVec(x: number, z: number): number {
  return Math.atan2(-x, -z);
}

function wrapDeltaDeg(aRad: number, bRad: number): number {
  let d = ((bRad - aRad) * 180) / Math.PI;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

describe('HomeShowcaseController & cinematic home screen', () => {
  let oceanTerrain: (x: number, z: number) => number;
  let canyonTerrain: (x: number, z: number) => number;

  beforeAll(async () => {
    oceanTerrain = await loadBakedSampler('terrain-ocean.bin', 256, 4096, 90);
    canyonTerrain = await loadBakedSampler('terrain-canyon.bin', 256, 4096, null);
  });

  it('maintains continuous position, heading, unit quaternions, and clearance across all routes in both biomes', () => {
    for (const [biome, terrain] of [
      ['ocean', oceanTerrain],
      ['canyon', canyonTerrain],
    ] as const) {
      const ctrl = new HomeShowcaseController({
        biome,
        seed: 20261235,
        sampleFloor: terrain,
      });
      const dt = 1 / 30;
      let prev = ctrl.step(0, terrain, false);
      let prevPos = { ...prev.position };
      let prevYaw = yawFromVec(prev.velocity.x, prev.velocity.z);
      const seenRoutes = new Set([prev.routeId]);
      const seenShots = new Set([prev.shot]);

      for (let i = 0; i < 4200; i++) {
        const cur = ctrl.step(dt, terrain, false);
        seenRoutes.add(cur.routeId);
        seenShots.add(cur.shot);

        const moveDist = Math.hypot(
          cur.position.x - prevPos.x,
          cur.position.y - prevPos.y,
          cur.position.z - prevPos.z,
        );
        // Zero teleports or sudden stops anywhere (even across route joins!).
        expect(moveDist).toBeGreaterThan(1.0);
        expect(moveDist).toBeLessThan(12.0);

        // Smooth heading continuity (no reversals or snapping).
        const curYaw = yawFromVec(cur.velocity.x, cur.velocity.z);
        expect(Math.abs(wrapDeltaDeg(prevYaw, curYaw))).toBeLessThan(5.0);

        // Unit quaternion & finite values.
        expect(Number.isFinite(cur.position.x) && Number.isFinite(cur.position.y) && Number.isFinite(cur.position.z)).toBe(true);
        expect(quatNorm(cur.orientation)).toBeCloseTo(1, 4);

        // Guaranteed obstacle/terrain clearance across entire flight.
        const floor = terrain(cur.position.x, cur.position.z);
        expect(cur.position.y).toBeGreaterThanOrEqual(floor + 95);

        // Bounded calm airshow bank & pitch.
        expect(Math.abs(cur.bankRad)).toBeLessThanOrEqual(0.58);
        expect(Math.abs(cur.pitchRad)).toBeLessThanOrEqual(0.36);

        prev = cur;
        prevPos = { ...cur.position };
        prevYaw = curYaw;
      }

      // All 4 distinct scenic routes visited and multiple camera shots used.
      expect(seenRoutes.size).toBe(4);
      expect(seenShots.size).toBeGreaterThanOrEqual(4);
    }
  });

  it('produces consistent travel distance across 30 Hz, 60 Hz, and 144 Hz frame rates', () => {
    const runAtFps = (fps: number, durationSec: number) => {
      const ctrl = new HomeShowcaseController({ biome: 'ocean', seed: 77, sampleFloor: oceanTerrain });
      const steps = Math.round(fps * durationSec);
      const dt = durationSec / steps;
      let out = ctrl.step(0, oceanTerrain, false);
      for (let i = 0; i < steps; i++) out = ctrl.step(dt, oceanTerrain, false);
      return {
        routeId: out.routeId,
        dist: ctrl.getDebugState().distAlongMeters,
        x: out.position.x,
        y: out.position.y,
        z: out.position.z,
      };
    };

    const r30 = runAtFps(30, 12);
    const r60 = runAtFps(60, 12);
    const r144 = runAtFps(144, 12);

    expect(r30.routeId).toBe(r60.routeId);
    expect(r60.routeId).toBe(r144.routeId);
    expect(Math.abs(r30.dist - r60.dist)).toBeLessThan(8);
    expect(Math.abs(r60.dist - r144.dist)).toBeLessThan(8);
    expect(Math.hypot(r30.x - r60.x, r30.z - r60.z)).toBeLessThan(10);
    expect(Math.hypot(r60.x - r144.x, r60.z - r144.z)).toBeLessThan(10);
  });

  it('banks in the correct turn direction (RH Y-up) and levels wings smoothly on straight segments', () => {
    const ctrl = new HomeShowcaseController({ biome: 'ocean', seed: 42, sampleFloor: oceanTerrain });
    const rightVec: MutableVec3 = { x: 1, y: 0, z: 0 };
    let prevYaw = yawFromVec(0, -1);
    let sawRightTurnBank = false;
    let sawLeftTurnBank = false;
    let sawStraightLevel = false;

    for (let i = 0; i < 2400; i++) {
      const out = ctrl.step(1 / 30, oceanTerrain, false);
      const yaw = yawFromVec(out.velocity.x, out.velocity.z);
      const dYawDeg = wrapDeltaDeg(prevYaw, yaw);
      quatRotateVec3Into(out.orientation, 1, 0, 0, rightVec);

      // Right turn => heading yaw decreases => negative bank drops right wing (rightVec.y < 0).
      if (dYawDeg < -0.18 && out.bankRad < -0.05 && rightVec.y < -0.04) sawRightTurnBank = true;
      // Left turn => heading yaw increases => positive bank drops left wing (rightVec.y > 0).
      if (dYawDeg > 0.18 && out.bankRad > 0.05 && rightVec.y > 0.04) sawLeftTurnBank = true;
      // Straight segment near hub entry/exit => wings level calmly.
      if (Math.abs(dYawDeg) < 0.02 && Math.abs(out.bankRad) < 0.05) sawStraightLevel = true;
      prevYaw = yaw;
    }

    expect(sawRightTurnBank).toBe(true);
    expect(sawLeftTurnBank).toBe(true);
    expect(sawStraightLevel).toBe(true);
  });

  it('avoids immediate route repeats across many seeded transitions', () => {
    const ctrl = new HomeShowcaseController({ biome: 'ocean', seed: 9090, sampleFloor: oceanTerrain });
    const seenTransitions: string[] = [];
    // Run ~280 s of simulated time so all 4 scenic routes rotate multiple times (~29 s each).
    for (let i = 0; i < 5600; i++) {
      ctrl.step(0.05, oceanTerrain, false);
    }
    const dbg = ctrl.getDebugState();
    expect(dbg.routeHistory.length).toBeGreaterThanOrEqual(8);
    for (let i = 1; i < dbg.routeHistory.length; i++) {
      const prev = dbg.routeHistory[i - 1]!;
      const cur = dbg.routeHistory[i]!;
      seenTransitions.push(`${prev}->${cur}`);
      expect(cur).not.toBe(prev);
    }
    expect(seenTransitions.length).toBeGreaterThanOrEqual(7);
  });

  it('lifts smoothly onto a safe fallback altitude when a route is suddenly obstructed (zero teleport)', () => {
    // Place the new obstruction ~300 m ahead of the jet so lookahead climbs smoothly before arrival.
    let blocked = false;
    const dynamicFloor = (x: number, z: number): number => {
      const base = oceanTerrain(x, z);
      if (blocked && z < 260 && z > -260 && Math.abs(x) < 420) return 520;
      return base;
    };
    const ctrl = new HomeShowcaseController({ biome: 'ocean', seed: 123, sampleFloor: dynamicFloor });
    const start = ctrl.step(0, dynamicFloor, false);
    blocked = true;
    let prevY = start.position.y;
    let maxStepY = 0;
    let maxY = start.position.y;
    let sawFallback = false;

    for (let i = 0; i < 360; i++) {
      const out = ctrl.step(1 / 30, dynamicFloor, false);
      const dy = Math.abs(out.position.y - prevY);
      if (dy > maxStepY) maxStepY = dy;
      if (out.position.y > maxY) maxY = out.position.y;
      if (ctrl.getDebugState().fallbackActive) sawFallback = true;
      expect(out.position.y).toBeGreaterThanOrEqual(dynamicFloor(out.position.x, out.position.z) + 95);
      prevY = out.position.y;
    }

    expect(sawFallback).toBe(true);
    expect(maxY).toBeGreaterThan(620);
    expect(maxStepY).toBeLessThan(18);
  });

  it('keeps camera position clear of terrain and holds a calm stationary frame under reduced motion', () => {
    const world = new SimulationWorld({
      id: 'cam-showcase-test',
      seed: 20261235,
      sortie: 'ocean-strike',
      missionId: 'm1-ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 16.45,
      humidity: 0.6,
      turbidity: 2.2,
      terrainHeightAt: oceanTerrain,
      spawnAiCount: 2,
    });
    world.showcaseMode = true;
    world.showcaseReducedMotion = true;

    const rig = new SharedCameraRig();
    const p0 = world.createSnapshot();
    world.stepFixed({ seq: 1, pitch: -1, roll: 1, yaw: 1, throttle: 0, afterburner: false }, FIXED_DT_SEC);
    const snap1 = world.createSnapshot();
    const e1 = snap1.entities[0]!;
    const cam1 = rig.update(e1, snap1, 'orbit', {
      gates: [], groundTargets: world.groundTargets, tracers: [], particles: {} as never,
      cameraMode: 'orbit', screenShake: 0, liveryIndex: 0, lockedTargetPos: null,
      crashPos: null, crashTimerSec: 0,
      showcaseCamera: world.getHomeShowcaseCamera(),
      sampleObstacleFloor: (x, z) => world.sampleObstacleFloor(x, z),
    });

    for (let i = 0; i < 60; i++) {
      world.stepFixed({ seq: i + 2, pitch: -1, roll: 1, yaw: 1, throttle: 0, afterburner: false }, FIXED_DT_SEC);
    }
    const snap2 = world.createSnapshot();
    const e2 = snap2.entities[0]!;
    expect(Math.hypot(e2.positionMeters[0] - e1.positionMeters[0], e2.positionMeters[1] - e1.positionMeters[1], e2.positionMeters[2] - e1.positionMeters[2])).toBeLessThan(0.01);
    expect(cam1.camWorldPos[1]).toBeGreaterThanOrEqual(world.sampleObstacleFloor(cam1.camWorldPos[0], cam1.camWorldPos[2]) + 29);
    expect(p0.entities[0]!.alive).toBe(true);
    expect(world.getHomeShowcaseCamera()?.reducedMotion).toBe(true);

    // Ensure leaving Home clears showcaseCamera and never alters active player flight.
    world.showcaseMode = false;
    world.showcaseReducedMotion = false;
    world.resetPlayer();
    expect(world.getHomeShowcaseCamera()).toBeNull();
    const startZ = world.player.position.z;
    for (let i = 0; i < 30; i++) {
      world.stepFixed({ seq: 100 + i, pitch: 0.4, roll: -0.5, yaw: 0.5, throttle: 0.9, afterburner: true }, FIXED_DT_SEC);
    }
    expect(world.player.position.z).toBeLessThan(startZ - 50);
    expect(world.player.orientation.z).not.toBe(0);
    expect(world.getHomeShowcaseCamera()).toBeNull();
  });

  it('reports real reducedMotion debug state, resets pose synchronously, and resumes cleanly after ON -> OFF toggle', () => {
    const world = new SimulationWorld({
      id: 'rm-toggle-test',
      seed: 20261235,
      sortie: 'ocean-strike',
      missionId: 'm1-ocean-strike',
      mode: 'solo-offline',
      shardId: null,
      terrainRevision: 1,
      wfcRevision: 1,
      timeOfDayHours: 16.45,
      humidity: 0.6,
      turbidity: 2.2,
      terrainHeightAt: oceanTerrain,
      spawnAiCount: 2,
    });
    world.showcaseMode = true;
    world.showcaseReducedMotion = false;
    world.resetHomeShowcase();
    const initialPos = { ...world.player.position };
    expect(world.getHomeShowcaseDebugState()?.reducedMotion).toBe(false);

    // Fly forward on route.
    for (let i = 0; i < 40; i++) {
      world.stepFixed({ seq: i + 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.72, afterburner: true }, FIXED_DT_SEC);
    }
    const flownPos = { ...world.player.position };
    expect(Math.hypot(flownPos.x - initialPos.x, flownPos.z - initialPos.z)).toBeGreaterThan(30);

    // Toggle Reduced Motion ON -> stationary hero pose & debug state true.
    world.showcaseReducedMotion = true;
    world.stepFixed({ seq: 50, pitch: 0, roll: 0, yaw: 0, throttle: 0, afterburner: false }, FIXED_DT_SEC);
    expect(world.getHomeShowcaseDebugState()?.reducedMotion).toBe(true);
    expect(world.getHomeShowcaseCamera()?.reducedMotion).toBe(true);

    // Toggle Reduced Motion OFF -> clean cutBlend and continuous flight resumes immediately.
    world.showcaseReducedMotion = false;
    world.stepFixed({ seq: 51, pitch: 0, roll: 0, yaw: 0, throttle: 0.72, afterburner: true }, FIXED_DT_SEC);
    expect(world.getHomeShowcaseCamera()?.cutBlend).toBe(true);
    expect(world.getHomeShowcaseDebugState()?.reducedMotion).toBe(false);
    const resumeStart = { ...world.player.position };
    for (let i = 0; i < 40; i++) {
      world.stepFixed({ seq: 52 + i, pitch: 0, roll: 0, yaw: 0, throttle: 0.72, afterburner: true }, FIXED_DT_SEC);
    }
    expect(Math.hypot(world.player.position.x - resumeStart.x, world.player.position.z - resumeStart.z)).toBeGreaterThan(30);

    // Returning Home after moving player far away resets showcase pose & prevPos synchronously (zero smear).
    world.player.position.x = 2400;
    world.player.position.z = -1900;
    world.resetHomeShowcase();
    const snap = world.createRenderSnapshot(0);
    const e0 = snap.entities[0]!;
    expect(Math.hypot(e0.positionMeters[0] - world.player.position.x, e0.positionMeters[2] - world.player.position.z)).toBeLessThan(0.01);
  });
});
