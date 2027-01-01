import type { QualityTier } from '../../shared/QualityTier';
import type { EntityState, Vec3Tuple } from '../../shared/StateSnapshot';
import { clamp, quatNormalizeInPlace, type MutableQuat } from '../math/quat';
import type { TracerBolt } from '../sim/worldEvents';

/**
 * Fixed-capacity, zero-allocation cosmetic projectile VFX pool.
 * Renders guided missile exhaust ribbons (AAM, AGM, enemy incoming) and
 * velocity-aligned tapered cannon/AA tracer streaks in a single batched draw call.
 *
 * Vertex layout (8 floats = 32 bytes):
 *   [relX, relY, relZ, alpha, u, v, styleId, detailTier]
 *   - styleId: 0 = player 30mm bolt, 1 = enemy AA dart, 2 = AAM trail, 3 = AGM trail, 4 = enemy missile trail
 *   - detailTier: 0 = portal-fast (cheaper single-pass), 1 = standard/cinema (contrast halo + subtle wisp)
 */
export const MAX_MISSILE_TRAILS = 10;
export const MAX_MISSILE_SEGMENTS = 44;
export const MAX_TRACER_STREAKS = 72;
export const PROJECTILE_FLOATS_PER_VERT = 8;
export const PROJECTILE_MAX_VERTS =
  (MAX_MISSILE_TRAILS * (MAX_MISSILE_SEGMENTS - 1) + MAX_TRACER_STREAKS) * 6;

export const MISSILE_TAIL_LOCAL_Z = 1.4;

export interface ProjectileVfxBudget {
  readonly maxTracers: number;
  readonly maxTrails: number;
  readonly maxSegments: number;
  readonly minSegmentMeters: number;
  readonly tracerLenScale: number;
  readonly detailTier: 0 | 1;
}

export function getProjectileVfxBudget(quality: QualityTier): ProjectileVfxBudget {
  switch (quality) {
    case 'portal-fast':
      return {
        maxTracers: 36,
        maxTrails: 6,
        maxSegments: 18,
        minSegmentMeters: 7.0,
        tracerLenScale: 0.78,
        detailTier: 0,
      };
    case 'standard':
      return {
        maxTracers: 56,
        maxTrails: MAX_MISSILE_TRAILS,
        maxSegments: 30,
        minSegmentMeters: 5.5,
        tracerLenScale: 1.0,
        detailTier: 1,
      };
    default:
      return {
        maxTracers: MAX_TRACER_STREAKS,
        maxTrails: MAX_MISSILE_TRAILS,
        maxSegments: MAX_MISSILE_SEGMENTS,
        minSegmentMeters: 5.0,
        tracerLenScale: 1.1,
        detailTier: 1,
      };
  }
}

export type MissileVisualStyle = 2 | 3 | 4;

export function getMissileStyle(entityId: string): MissileVisualStyle {
  if (entityId.startsWith('emsl-')) return 4;
  if (entityId.startsWith('agm-')) return 3;
  return 2;
}

export function getMissileScale(style: MissileVisualStyle): number {
  if (style === 3) return 2.15; // Heavy strike AGM
  if (style === 4) return 1.75; // Incoming enemy missile
  return 1.85; // Sleek player AAM
}

/**
 * Purely cosmetic unit quaternion aligning local -Z forward along velocity.
 * Safely guards tiny velocities and near-vertical flight paths against NaN/Inf.
 */
export function writeMissileRenderQuat(
  entity: Pick<EntityState, 'velocityMps' | 'orientationQuat'>,
  out: MutableQuat,
): void {
  const vx = entity.velocityMps[0];
  const vy = entity.velocityMps[1];
  const vz = entity.velocityMps[2];
  const spd = Math.hypot(vx, vy, vz);
  if (!Number.isFinite(spd) || spd < 1.0) {
    out.x = entity.orientationQuat[0];
    out.y = entity.orientationQuat[1];
    out.z = entity.orientationQuat[2];
    out.w = entity.orientationQuat[3];
    quatNormalizeInPlace(out);
    return;
  }

  // Forward axis (local -Z) points along +velocity, so local +Z points along -velocity.
  const inv = 1 / spd;
  const zx = -vx * inv;
  const zy = -vy * inv;
  const zz = -vz * inv;

  const upX = 0;
  const upY = Math.abs(zy) > 0.96 ? 0 : 1;
  const upZ = Math.abs(zy) > 0.96 ? 1 : 0;

  let xx = upY * zz - upZ * zy;
  let xy = upZ * zx - upX * zz;
  let xz = upX * zy - upY * zx;
  const xLen = Math.hypot(xx, xy, xz);
  if (xLen < 1e-5) {
    out.x = entity.orientationQuat[0];
    out.y = entity.orientationQuat[1];
    out.z = entity.orientationQuat[2];
    out.w = entity.orientationQuat[3];
    quatNormalizeInPlace(out);
    return;
  }
  xx /= xLen; xy /= xLen; xz /= xLen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  // Orthonormal rotation matrix [X Y Z] -> scalar-last unit quaternion [x, y, z, w].
  const trace = xx + yy + zz;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1.0) * 2;
    out.w = 0.25 * s;
    out.x = (yz - zy) / s;
    out.y = (zx - xz) / s;
    out.z = (xy - yx) / s;
  } else if (xx > yy && xx > zz) {
    const s = Math.sqrt(Math.max(1e-6, 1.0 + xx - yy - zz)) * 2;
    out.w = (yz - zy) / s;
    out.x = 0.25 * s;
    out.y = (xy + yx) / s;
    out.z = (zx + xz) / s;
  } else if (yy > zz) {
    const s = Math.sqrt(Math.max(1e-6, 1.0 + yy - xx - zz)) * 2;
    out.w = (zx - xz) / s;
    out.x = (xy + yx) / s;
    out.y = 0.25 * s;
    out.z = (yz + zy) / s;
  } else {
    const s = Math.sqrt(Math.max(1e-6, 1.0 + zz - xx - yy)) * 2;
    out.w = (xy - yx) / s;
    out.x = (zx + xz) / s;
    out.y = (yz + zy) / s;
    out.z = 0.25 * s;
  }
  quatNormalizeInPlace(out);
}

interface TrailSlot {
  id: string;
  style: MissileVisualStyle;
  active: boolean;
  head: number;
  count: number;
  xs: Float32Array;
  ys: Float32Array;
  zs: Float32Array;
  alphas: Float32Array;
  lastX: number;
  lastY: number;
  lastZ: number;
}

export class ProjectileVfxPool {
  public readonly vertexBuffer = new Float32Array(PROJECTILE_MAX_VERTS * PROJECTILE_FLOATS_PER_VERT);
  public vertexCount = 0;

  private readonly slots: TrailSlot[];
  private lastSimTimeSec = -1;
  private readonly tmpQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };

  constructor() {
    this.slots = [];
    for (let i = 0; i < MAX_MISSILE_TRAILS; i++) {
      this.slots.push({
        id: '',
        style: 2,
        active: false,
        head: 0,
        count: 0,
        xs: new Float32Array(MAX_MISSILE_SEGMENTS),
        ys: new Float32Array(MAX_MISSILE_SEGMENTS),
        zs: new Float32Array(MAX_MISSILE_SEGMENTS),
        alphas: new Float32Array(MAX_MISSILE_SEGMENTS),
        lastX: 0,
        lastY: 0,
        lastZ: 0,
      });
    }
  }

  public clear(): void {
    for (const s of this.slots) {
      s.id = '';
      s.active = false;
      s.head = 0;
      s.count = 0;
    }
    this.lastSimTimeSec = -1;
    this.vertexCount = 0;
  }

  /** Returns number of trail slots currently holding visible samples (useful for tests/diagnostics). */
  public get activeTrailSlotCount(): number {
    let n = 0;
    for (const s of this.slots) if (s.count > 0) n += 1;
    return n;
  }

  public update(
    entities: readonly EntityState[],
    simTimeSec: number,
    quality: QualityTier,
  ): void {
    if (!Number.isFinite(simTimeSec)) return;
    if (this.lastSimTimeSec >= 0 && simTimeSec < this.lastSimTimeSec - 0.05) {
      this.clear();
    }
    const dt = this.lastSimTimeSec < 0 ? 0 : clamp(simTimeSec - this.lastSimTimeSec, 0, 0.25);
    this.lastSimTimeSec = simTimeSec;

    const budget = getProjectileVfxBudget(quality);
    const minSegSq = budget.minSegmentMeters * budget.minSegmentMeters;
    const activeFade = Math.exp(-dt * 1.15);
    const orphanFade = Math.exp(-dt * 1.55);

    for (const s of this.slots) {
      if (s.count > 0) {
        const fade = s.active ? activeFade : orphanFade;
        let maxAlpha = 0;
        for (let i = 0; i < MAX_MISSILE_SEGMENTS; i++) {
          const a = (s.alphas[i] ?? 0) * fade;
          s.alphas[i] = a;
          if (a > maxAlpha) maxAlpha = a;
        }
        if (maxAlpha < 0.025) {
          s.id = '';
          s.count = 0;
          s.head = 0;
        }
      }
      s.active = false;
    }

    let matched = 0;
    for (let ei = 0; ei < entities.length && matched < budget.maxTrails; ei++) {
      const e = entities[ei];
      if (!e || e.kind !== 'missile') continue;
      matched += 1;

      const style = getMissileStyle(e.id);
      let slot = this.findSlotById(e.id);
      if (!slot) {
        slot = this.acquireSlot(budget.maxTrails);
        if (!slot) break;
        slot.id = e.id;
        slot.style = style;
        slot.head = 0;
        slot.count = 0;
      }
      slot.active = true;
      slot.style = style;

      // Tail nozzle world position derived from cosmetic velocity heading.
      const spd = Math.hypot(e.velocityMps[0], e.velocityMps[1], e.velocityMps[2]);
      const tailDist = MISSILE_TAIL_LOCAL_Z * getMissileScale(style);
      let fx = 0;
      let fy = 0;
      let fz = -1;
      if (spd > 1.0) {
        const inv = 1 / spd;
        fx = e.velocityMps[0] * inv;
        fy = e.velocityMps[1] * inv;
        fz = e.velocityMps[2] * inv;
      } else {
        writeMissileRenderQuat(e, this.tmpQuat);
        const q = this.tmpQuat;
        fx = -(2 * (q.x * q.z + q.w * q.y));
        fy = -(2 * (q.y * q.z - q.w * q.x));
        fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
      }
      const tx = e.positionMeters[0] - fx * tailDist;
      const ty = e.positionMeters[1] - fy * tailDist;
      const tz = e.positionMeters[2] - fz * tailDist;

      // Break trail cleanly on huge teleport / respawn jumps.
      if (slot.count > 0) {
        const jdx = tx - slot.lastX;
        const jdy = ty - slot.lastY;
        const jdz = tz - slot.lastZ;
        if (jdx * jdx + jdy * jdy + jdz * jdz > 260 * 260) {
          slot.count = 0;
          slot.head = 0;
        }
      }

      slot.lastX = tx;
      slot.lastY = ty;
      slot.lastZ = tz;

      let shouldPush = slot.count === 0;
      if (!shouldPush) {
        const prevIdx = (slot.head - 1 + MAX_MISSILE_SEGMENTS) % MAX_MISSILE_SEGMENTS;
        const dx = tx - (slot.xs[prevIdx] ?? 0);
        const dy = ty - (slot.ys[prevIdx] ?? 0);
        const dz = tz - (slot.zs[prevIdx] ?? 0);
        shouldPush = dx * dx + dy * dy + dz * dz >= minSegSq;
      }

      if (shouldPush) {
        slot.xs[slot.head] = tx;
        slot.ys[slot.head] = ty;
        slot.zs[slot.head] = tz;
        slot.alphas[slot.head] = 1.0;
        slot.head = (slot.head + 1) % MAX_MISSILE_SEGMENTS;
        slot.count = Math.min(budget.maxSegments, slot.count + 1);
      } else {
        // Keep newest sample pinned flush to moving nozzle between segments.
        const newestIdx = (slot.head - 1 + MAX_MISSILE_SEGMENTS) % MAX_MISSILE_SEGMENTS;
        slot.xs[newestIdx] = tx;
        slot.ys[newestIdx] = ty;
        slot.zs[newestIdx] = tz;
        slot.alphas[newestIdx] = 1.0;
      }
    }
  }

  private findSlotById(id: string): TrailSlot | null {
    for (const s of this.slots) {
      if (s.id === id) return s;
    }
    return null;
  }

  private acquireSlot(maxTrails: number): TrailSlot | null {
    let best: TrailSlot | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < Math.min(maxTrails, this.slots.length); i++) {
      const s = this.slots[i]!;
      if (s.count === 0) return s;
      if (s.active) continue;
      const prevIdx = (s.head - 1 + MAX_MISSILE_SEGMENTS) % MAX_MISSILE_SEGMENTS;
      const score = s.alphas[prevIdx] ?? 0;
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  public buildVertices(
    camPos: Vec3Tuple,
    camRight: Vec3Tuple,
    tracers: readonly TracerBolt[],
    quality: QualityTier,
  ): number {
    const budget = getProjectileVfxBudget(quality);
    const detail = budget.detailTier;
    const vb = this.vertexBuffer;
    const maxFloats = vb.length;
    let w = 0;

    const pushVert = (
      x: number, y: number, z: number,
      alpha: number, u: number, v: number,
      styleId: number,
    ) => {
      vb[w++] = x;
      vb[w++] = y;
      vb[w++] = z;
      vb[w++] = alpha;
      vb[w++] = u;
      vb[w++] = v;
      vb[w++] = styleId;
      vb[w++] = detail;
    };

    const emitQuad = (
      p0x: number, p0y: number, p0z: number, s0x: number, s0y: number, s0z: number, a0: number, v0: number,
      p1x: number, p1y: number, p1z: number, s1x: number, s1y: number, s1z: number, a1: number, v1: number,
      styleId: number,
    ) => {
      if (w + 6 * PROJECTILE_FLOATS_PER_VERT > maxFloats) return;
      pushVert(p0x - s0x, p0y - s0y, p0z - s0z, a0, 0, v0, styleId);
      pushVert(p0x + s0x, p0y + s0y, p0z + s0z, a0, 1, v0, styleId);
      pushVert(p1x - s1x, p1y - s1y, p1z - s1z, a1, 0, v1, styleId);

      pushVert(p0x + s0x, p0y + s0y, p0z + s0z, a0, 1, v0, styleId);
      pushVert(p1x + s1x, p1y + s1y, p1z + s1z, a1, 1, v1, styleId);
      pushVert(p1x - s1x, p1y - s1y, p1z - s1z, a1, 0, v1, styleId);
    };

    // Helper: stable camera-facing side vector perpendicular to segment tangent & view direction.
    const writeSide = (tx: number, ty: number, tz: number, mx: number, my: number, mz: number): [number, number, number] => {
      let sx = ty * mz - tz * my;
      let sy = tz * mx - tx * mz;
      let sz = tx * my - ty * mx;
      const len = Math.hypot(sx, sy, sz);
      if (len > 1e-4) {
        const inv = 1 / len;
        return [sx * inv, sy * inv, sz * inv];
      }
      return [camRight[0], camRight[1], camRight[2]];
    };

    // 1) Guided missile exhaust trail ribbons (camera-facing, expanding smoke wake + bright motor neck).
    for (let si = 0; si < Math.min(budget.maxTrails, this.slots.length); si++) {
      const s = this.slots[si]!;
      const segCount = Math.min(s.count, budget.maxSegments);
      if (segCount < 2) continue;
      const baseHeadW = s.style === 3 ? 0.92 : s.style === 4 ? 0.78 : 0.72;
      const baseTailW = s.style === 3 ? 3.35 : s.style === 4 ? 2.75 : 2.55;

      for (let i = 0; i < segCount - 1; i++) {
        const i0 = (s.head - segCount + i + MAX_MISSILE_SEGMENTS) % MAX_MISSILE_SEGMENTS;
        const i1 = (i0 + 1) % MAX_MISSILE_SEGMENTS;
        const a0 = s.alphas[i0] ?? 0;
        const a1 = s.alphas[i1] ?? 0;
        if (a0 < 0.02 && a1 < 0.02) continue;

        const p0x = (s.xs[i0] ?? 0) - camPos[0];
        const p0y = (s.ys[i0] ?? 0) - camPos[1];
        const p0z = (s.zs[i0] ?? 0) - camPos[2];
        const p1x = (s.xs[i1] ?? 0) - camPos[0];
        const p1y = (s.ys[i1] ?? 0) - camPos[1];
        const p1z = (s.zs[i1] ?? 0) - camPos[2];

        const tx = p1x - p0x;
        const ty = p1y - p0y;
        const tz = p1z - p0z;
        if (Math.hypot(tx, ty, tz) < 0.05) continue;

        const v0 = i / Math.max(1, segCount - 1);
        const v1 = (i + 1) / Math.max(1, segCount - 1);
        const midX = (p0x + p1x) * 0.5;
        const midY = (p0y + p1y) * 0.5;
        const midZ = (p0z + p1z) * 0.5;
        const dist = Math.hypot(midX, midY, midZ);
        const nearFade = clamp((dist - 5) / 14, 0.25, 1);

        const w0 = baseTailW + (baseHeadW - baseTailW) * v0;
        const w1 = baseTailW + (baseHeadW - baseTailW) * v1;
        const distBoost = clamp(dist * 0.0012, 0, 1.35);
        const hw0 = w0 + distBoost;
        const hw1 = w1 + distBoost;

        const [sx, sy, sz] = writeSide(tx, ty, tz, midX, midY, midZ);
        const tailFade0 = Math.min(1, v0 * 5.0);
        const tailFade1 = Math.min(1, v1 * 5.0);
        emitQuad(
          p0x, p0y, p0z, sx * hw0, sy * hw0, sz * hw0, a0 * tailFade0 * nearFade, v0,
          p1x, p1y, p1z, sx * hw1, sy * hw1, sz * hw1, a1 * tailFade1 * nearFade, v1,
          s.style,
        );
      }
    }

    // 2) Rapid-fire cannon & enemy AA flak tapered light streaks (prefer newest bolts up to tier cap).
    const startIdx = Math.max(0, tracers.length - budget.maxTracers);
    for (let i = startIdx; i < tracers.length; i++) {
      const tr = tracers[i];
      if (!tr) continue;
      const spd = Math.hypot(tr.vx, tr.vy, tr.vz);
      if (spd < 1.0) continue;
      const invSpd = 1 / spd;
      const dx = tr.vx * invSpd;
      const dy = tr.vy * invSpd;
      const dz = tr.vz * invSpd;

      const isPlayer = tr.fromPlayer;
      const baseLen = (isPlayer ? 28.0 : 20.0) * budget.tracerLenScale;
      // Clamp brand-new player cannon bolts to distance traveled since spawn (lifeSec starts at 2.2s)
      // so fresh streaks emerge forward out of the muzzles instead of extending behind the aircraft tail.
      const streakLen = isPlayer && tr.lifeSec > 2.12
        ? Math.min(baseLen, Math.max(4.0, (2.2 - tr.lifeSec) * spd))
        : baseLen;

      const headX = tr.x - camPos[0];
      const headY = tr.y - camPos[1];
      const headZ = tr.z - camPos[2];
      const tailX = headX - dx * streakLen;
      const tailY = headY - dy * streakLen;
      const tailZ = headZ - dz * streakLen;

      const midX = (headX + tailX) * 0.5;
      const midY = (headY + tailY) * 0.5;
      const midZ = (headZ + tailZ) * 0.5;
      const dist = Math.hypot(midX, midY, midZ);
      const nearFade = clamp((dist - 4) / 10, 0.3, 1);
      const lifeFade = clamp(tr.lifeSec / 0.35, 0, 1);
      const alpha = lifeFade * nearFade;
      if (alpha < 0.02) continue;

      // Distance-clamped half-width prevents subpixel flicker at range and giant planks at the muzzle.
      const hwHead = isPlayer
        ? clamp(0.54 + dist * 0.0023, 0.54, 3.0)
        : clamp(0.76 + dist * 0.0026, 0.76, 3.4);
      const hwTail = hwHead * (isPlayer ? 0.30 : 0.40);
      const [sx, sy, sz] = writeSide(dx, dy, dz, midX, midY, midZ);

      emitQuad(
        tailX, tailY, tailZ, sx * hwTail, sy * hwTail, sz * hwTail, alpha * 0.92, 0.0,
        headX, headY, headZ, sx * hwHead, sy * hwHead, sz * hwHead, alpha, 1.0,
        isPlayer ? 0 : 1,
      );
    }

    this.vertexCount = w / PROJECTILE_FLOATS_PER_VERT;
    return this.vertexCount;
  }
}
