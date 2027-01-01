import { describe, expect, it } from 'vitest';
import type { EntityState } from '../shared/StateSnapshot';
import { quatRotateVec3Into } from '../src/math/quat';
import { ParticlePool } from '../src/render/particlePool';
import {
  getMissileScale,
  getMissileStyle,
  getProjectileVfxBudget,
  MAX_MISSILE_TRAILS,
  PROJECTILE_FLOATS_PER_VERT,
  ProjectileVfxPool,
  writeMissileRenderQuat,
} from '../src/render/projectileVfx';
import type { TracerBolt } from '../src/sim/worldEvents';

function makeMissile(id: string, pos: [number, number, number], vel: [number, number, number]): EntityState {
  return {
    id,
    ownerId: id.startsWith('emsl-') ? 'ai-1' : 'local',
    kind: 'missile',
    positionMeters: pos,
    velocityMps: vel,
    orientationQuat: [0, 0, 0, 1],
    angularVelocityRadPerSec: [0, 0, 0],
    throttle: 1,
    health: 1,
    alive: true,
    vfx: {
      afterburner: true,
      shockDiamondIntensity: 1,
      shockDiamondFrequency: 5,
      vaporConeIntensity: 0,
      wingtipVortexIntensity: 0,
      mach: 1.5,
      angleOfAttackRad: 0,
    },
  };
}

function makeTracer(x: number, y: number, z: number, fromPlayer: boolean, lifeSec = 1.5): TracerBolt {
  return { x, y, z, vx: 0, vy: 0, vz: fromPlayer ? -940 : 420, lifeSec, fromPlayer };
}

describe('Projectile VFX pool & cosmetic helpers', () => {
  it('excludes rapid-fire tracer dots from ParticlePool billboards and pools launch puffs', () => {
    const pool = new ParticlePool();
    const tracers: TracerBolt[] = [
      makeTracer(0, 100, -50, true),
      makeTracer(10, 100, -80, false),
    ];
    expect(pool.buildInstances([0, 100, 0], tracers, [], 1.0)).toBe(0);

    pool.spawnMissileLaunchPuff([0, 100, -10], false);
    pool.spawnMissileLaunchPuff([0, 100, -10], true);
    pool.update(0.05);
    expect(pool.buildInstances([0, 100, 0], tracers, [], 1.05)).toBe(6);
  });

  it('classifies AAM, AGM, and enemy missile visual styles and scales cleanly', () => {
    expect(getMissileStyle('msl-1')).toBe(2);
    expect(getMissileStyle('agm-2')).toBe(3);
    expect(getMissileStyle('emsl-3')).toBe(4);
    expect(getMissileScale(3)).toBeGreaterThan(getMissileScale(2));
    expect(getMissileScale(2)).toBeGreaterThan(getMissileScale(4));
  });

  it('aligns missile render quaternion along velocity safely including vertical dives and zero speed', () => {
    const q = { x: 0, y: 0, z: 0, w: 1 };
    const fwd = { x: 0, y: 0, z: 0 };

    writeMissileRenderQuat(makeMissile('msl-1', [0, 200, 0], [300, 0, -400]), q);
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 5);
    quatRotateVec3Into(q, 0, 0, -1, fwd);
    expect(fwd.x).toBeCloseTo(0.6, 4);
    expect(fwd.y).toBeCloseTo(0, 4);
    expect(fwd.z).toBeCloseTo(-0.8, 4);

    // Near-vertical flight path guard
    writeMissileRenderQuat(makeMissile('msl-2', [0, 200, 0], [0, -500, 0]), q);
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 5);
    quatRotateVec3Into(q, 0, 0, -1, fwd);
    expect(fwd.y).toBeCloseTo(-1, 4);

    // Zero velocity fallback
    writeMissileRenderQuat(makeMissile('msl-3', [0, 200, 0], [0, 0, 0]), q);
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 5);
  });

  it('caps tracer streaks and missile trail history strictly by QualityTier', () => {
    const pool = new ProjectileVfxPool();
    const tracers = Array.from({ length: 72 }, (_, i) => makeTracer(i * 2, 120, -60 - i, i % 5 !== 0));

    const fastVerts = pool.buildVertices([0, 120, 0], [1, 0, 0], tracers, 'portal-fast');
    expect(pool.vertexBuffer[7]).toBe(0); // portal-fast detailTier
    const stdVerts = pool.buildVertices([0, 120, 0], [1, 0, 0], tracers, 'standard');
    const cinVerts = pool.buildVertices([0, 120, 0], [1, 0, 0], tracers, 'cinema');
    expect(pool.vertexBuffer[7]).toBe(1); // cinema detailTier

    expect(fastVerts).toBe(getProjectileVfxBudget('portal-fast').maxTracers * 6);
    expect(stdVerts).toBe(getProjectileVfxBudget('standard').maxTracers * 6);
    expect(cinVerts).toBe(getProjectileVfxBudget('cinema').maxTracers * 6);

    // Verify all written vertices are finite and style/detail fields stay valid.
    for (let i = 0; i < cinVerts * PROJECTILE_FLOATS_PER_VERT; i++) {
      expect(Number.isFinite(pool.vertexBuffer[i])).toBe(true);
    }
  });

  it('tracks missiles, breaks trails on teleport, fades orphaned slots without buildup, and resets cleanly', () => {
    const pool = new ProjectileVfxPool();
    // Spawn more than MAX_MISSILE_TRAILS missiles to prove strict cap.
    const swarm = Array.from({ length: MAX_MISSILE_TRAILS + 4 }, (_, i) =>
      makeMissile(`msl-${i}`, [i * 15, 200, -50], [0, 0, -400]),
    );
    pool.update(swarm, 1.0, 'cinema');
    expect(pool.activeTrailSlotCount).toBe(MAX_MISSILE_TRAILS);

    // Advance one missile smoothly and build vertices.
    const single = [makeMissile('msl-0', [0, 200, -50], [0, 0, -400])];
    pool.clear();
    for (let t = 0; t < 10; t++) {
      single[0] = makeMissile('msl-0', [0, 200, -50 - t * 25], [0, 0, -400]);
      pool.update(single, 2.0 + t * 0.05, 'standard');
    }
    const vCount = pool.buildVertices([0, 200, 10], [1, 0, 0], [], 'standard');
    expect(vCount).toBeGreaterThan(0);

    // Remove missile and advance time so trail fades and slot is reclaimed cleanly (zero buildup).
    for (let t = 0; t < 30; t++) {
      pool.update([], 2.5 + t * 0.12, 'standard');
    }
    expect(pool.activeTrailSlotCount).toBe(0);

    // Teleport break + simTimeSec rollback clear.
    pool.update([makeMissile('agm-9', [0, 200, -50], [0, 0, -300])], 10.0, 'cinema');
    pool.update([makeMissile('agm-9', [0, 200, -1000], [0, 0, -300])], 10.1, 'cinema');
    expect(pool.buildVertices([0, 200, 0], [1, 0, 0], [], 'cinema')).toBe(0);

    pool.update([makeMissile('emsl-1', [0, 200, -50], [0, 0, 300])], 0.1, 'cinema');
    expect(pool.activeTrailSlotCount).toBe(1);
    pool.update([], 0.0, 'cinema'); // rollback triggers clear()
    expect(pool.activeTrailSlotCount).toBe(0);
  });

  it('clamps brand-new player cannon streak length so tails never protrude behind the muzzle', () => {
    const pool = new ProjectileVfxPool();
    const freshBolt = makeTracer(0, 100, -8, true, 2.2);
    const vCount = pool.buildVertices([0, 100, 0], [1, 0, 0], [freshBolt], 'cinema');
    expect(vCount).toBe(6);
    // Tail vertex z (first vertex relZ at offset 2) stays ahead of jet nose (-8 + 4 = -4) instead of reaching +20.
    expect(pool.vertexBuffer[2]).toBeLessThanOrEqual(-3.9);
    expect(pool.vertexBuffer[2]).toBeGreaterThanOrEqual(-4.1);
  });
});
