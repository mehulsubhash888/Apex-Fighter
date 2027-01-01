import type { Vec3Tuple } from '../../shared/StateSnapshot';
import { createSeededRng } from '../math/prng';
import type { TracerBolt } from '../sim/worldEvents';

/**
 * Fixed-capacity zero-allocation GPU particle pool for fireballs, billowing smoke,
 * cannon tracers, defensive flares, wind speed streaks, and glowing runway beacons.
 * Outputs instance buffer rows: [relX, relY, relZ, size, r, g, b, alpha] (8 floats).
 */
export const MAX_PARTICLES = 640;

export class ParticlePool {
  public readonly capacity = MAX_PARTICLES;
  public readonly instanceData = new Float32Array(MAX_PARTICLES * 8);
  public activeInstanceCount = 0;

  private readonly px = new Float32Array(MAX_PARTICLES);
  private readonly py = new Float32Array(MAX_PARTICLES);
  private readonly pz = new Float32Array(MAX_PARTICLES);
  private readonly vx = new Float32Array(MAX_PARTICLES);
  private readonly vy = new Float32Array(MAX_PARTICLES);
  private readonly vz = new Float32Array(MAX_PARTICLES);
  private readonly size = new Float32Array(MAX_PARTICLES);
  private readonly grow = new Float32Array(MAX_PARTICLES);
  private readonly age = new Float32Array(MAX_PARTICLES);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly cr = new Float32Array(MAX_PARTICLES);
  private readonly cg = new Float32Array(MAX_PARTICLES);
  private readonly cb = new Float32Array(MAX_PARTICLES);
  private readonly alphaBase = new Float32Array(MAX_PARTICLES);
  private head = 0;
  private readonly rng = createSeededRng(88421);

  private push(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    size: number, grow: number, life: number,
    r: number, g: number, b: number, alpha: number,
  ): void {
    const i = this.head;
    this.head = (this.head + 1) % MAX_PARTICLES;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.size[i] = size; this.grow[i] = grow;
    this.age[i] = 0; this.life[i] = Math.max(0.05, life);
    this.cr[i] = r; this.cg[i] = g; this.cb[i] = b; this.alphaBase[i] = alpha;
  }

  public spawnExplosion(pos: Vec3Tuple, intensity = 1.0): void {
    const count = Math.round(18 * intensity);
    for (let i = 0; i < count; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const e = this.rng.range(-0.3, 1.1);
      const sp = this.rng.range(18, 85) * intensity;
      this.push(
        pos[0], pos[1], pos[2],
        Math.cos(a) * sp, Math.sin(e) * sp + 15, Math.sin(a) * sp,
        this.rng.range(5, 14) * intensity, 24 * intensity, this.rng.range(0.45, 0.95),
        this.rng.range(1.8, 3.2), this.rng.range(0.7, 1.4), this.rng.range(0.1, 0.35), 0.95,
      );
    }
    // Billowing dark smoke column.
    for (let i = 0; i < 14; i++) {
      this.push(
        pos[0] + this.rng.range(-8, 8), pos[1] + this.rng.range(0, 10), pos[2] + this.rng.range(-8, 8),
        this.rng.range(-12, 12), this.rng.range(18, 42), this.rng.range(-12, 12),
        this.rng.range(10, 18) * intensity, 16, this.rng.range(2.2, 4.4),
        0.12, 0.11, 0.10, 0.72,
      );
    }
  }

  public spawnSmokePuff(pos: Vec3Tuple): void {
    this.push(
      pos[0] + this.rng.range(-6, 6), pos[1] + 8, pos[2] + this.rng.range(-6, 6),
      this.rng.range(-8, 8), this.rng.range(24, 46), this.rng.range(-8, 8),
      18, 22, this.rng.range(2.6, 4.8),
      0.08, 0.08, 0.09, 0.78,
    );
  }

  /** Dramatic towering HDR orange-gold fire + billowing dark black smoke column for burning ships/rigs! */
  public spawnShipFirePlume(pos: Vec3Tuple, scale = 1.0, lifeScale = 1.0): void {
    this.push(
      pos[0] + this.rng.range(-14, 14) * scale,
      pos[1] + this.rng.range(10, 26) * scale,
      pos[2] + this.rng.range(-14, 14) * scale,
      this.rng.range(-6, 6),
      this.rng.range(28, 56) * scale,
      this.rng.range(-6, 6),
      this.rng.range(30, 46) * scale,
      34 * scale,
      this.rng.range(0.85, 1.45) * lifeScale,
      this.rng.range(3.8, 5.8),
      this.rng.range(1.1, 1.7),
      this.rng.range(0.08, 0.18),
      0.98,
    );
    this.push(
      pos[0] + this.rng.range(-18, 18) * scale,
      pos[1] + this.rng.range(34, 58) * scale,
      pos[2] + this.rng.range(-18, 18) * scale,
      this.rng.range(-14, 8),
      this.rng.range(42, 74) * scale,
      this.rng.range(-14, 8),
      this.rng.range(40, 62) * scale,
      44 * scale,
      this.rng.range(3.6, 6.2) * lifeScale,
      0.025,
      0.025,
      0.03,
      0.94,
    );
  }

  /** Lightweight sea-foam ripple, bubbles, and steam wisps scaled for the ~2.33 s sink sequence. */
  public spawnWaterSinkPuff(pos: Vec3Tuple, scale = 1.0): void {
    for (let i = 0; i < 6; i++) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(8, 34) * scale;
      this.push(
        pos[0] + Math.cos(a) * r,
        pos[1] + 1.4,
        pos[2] + Math.sin(a) * r,
        Math.cos(a) * this.rng.range(6, 16),
        this.rng.range(4, 14),
        Math.sin(a) * this.rng.range(6, 16),
        this.rng.range(4.5, 9.0) * scale,
        7.5 * scale,
        this.rng.range(0.22, 0.40),
        0.78, 0.92, 0.99, 0.46,
      );
    }
    this.push(
      pos[0] + this.rng.range(-10, 10) * scale,
      pos[1] + 3.5,
      pos[2] + this.rng.range(-10, 10) * scale,
      this.rng.range(-5, 5),
      this.rng.range(10, 20),
      this.rng.range(-5, 5),
      this.rng.range(7.5, 13.0) * scale,
      9.0 * scale,
      this.rng.range(0.32, 0.50),
      0.56, 0.62, 0.68, 0.28,
    );
  }

  public spawnFlares(pos: Vec3Tuple): void {
    for (let i = 0; i < 12; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      this.push(
        pos[0], pos[1], pos[2],
        side * this.rng.range(24, 58), this.rng.range(-25, 18), this.rng.range(-20, 40),
        this.rng.range(3.5, 6.5), 2.5, this.rng.range(1.4, 2.3),
        3.5, 2.8, 1.3, 1.0,
      );
    }
  }

  /** Restrained 3-puff launch burst reused from the existing particle ring buffer. */
  public spawnMissileLaunchPuff(pos: Vec3Tuple, isAgm = false): void {
    const r = isAgm ? 0.92 : 0.78;
    const g = isAgm ? 0.78 : 0.90;
    const b = isAgm ? 0.62 : 0.98;
    for (let i = 0; i < 3; i++) {
      this.push(
        pos[0] + this.rng.range(-1.8, 1.8),
        pos[1] + this.rng.range(-1.2, 1.2),
        pos[2] + this.rng.range(-1.8, 1.8),
        this.rng.range(-9, 9),
        this.rng.range(-4, 6),
        this.rng.range(-9, 9),
        this.rng.range(3.2, 4.8) * (isAgm ? 1.2 : 1.0),
        8.5,
        this.rng.range(0.38, 0.62),
        i === 0 ? (isAgm ? 1.45 : 1.25) : r,
        i === 0 ? (isAgm ? 1.05 : 1.42) : g,
        i === 0 ? (isAgm ? 0.52 : 1.55) : b,
        i === 0 ? 0.62 : 0.42,
      );
    }
  }

  public update(dtSec: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const l = this.life[i] ?? 0;
      if (l <= 0) continue;
      const a = (this.age[i] ?? 0) + dtSec;
      this.age[i] = a;
      if (a >= l) {
        this.life[i] = 0;
        continue;
      }
      this.px[i] = (this.px[i] ?? 0) + (this.vx[i] ?? 0) * dtSec;
      this.py[i] = (this.py[i] ?? 0) + (this.vy[i] ?? 0) * dtSec;
      this.pz[i] = (this.pz[i] ?? 0) + (this.vz[i] ?? 0) * dtSec;
      this.size[i] = (this.size[i] ?? 0) + (this.grow[i] ?? 0) * dtSec;
    }
  }

  public clear(): void {
    this.life.fill(0);
    this.activeInstanceCount = 0;
  }

  public buildInstances(
    camPos: Vec3Tuple,
    tracers: readonly TracerBolt[],
    beaconPositions: readonly Vec3Tuple[],
    simTimeSec: number,
  ): number {
    let w = 0;
    const write = (x: number, y: number, z: number, sz: number, r: number, g: number, b: number, a: number) => {
      if (w >= MAX_PARTICLES * 8) return;
      this.instanceData[w++] = x - camPos[0];
      this.instanceData[w++] = y - camPos[1];
      this.instanceData[w++] = z - camPos[2];
      this.instanceData[w++] = sz;
      this.instanceData[w++] = r;
      this.instanceData[w++] = g;
      this.instanceData[w++] = b;
      this.instanceData[w++] = a;
    };

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const l = this.life[i] ?? 0;
      if (l <= 0) continue;
      const t = (this.age[i] ?? 0) / l;
      const fade = (1 - t) * Math.min(1, t * 8);
      write(
        this.px[i] ?? 0, this.py[i] ?? 0, this.pz[i] ?? 0,
        this.size[i] ?? 1, this.cr[i] ?? 1, this.cg[i] ?? 1, this.cb[i] ?? 1,
        (this.alphaBase[i] ?? 1) * fade,
      );
    }

    // Rapid-fire cannon and AA tracers are rendered as velocity-aligned tapered streaks by ProjectileVfxPool.
    void tracers;

    // Blinking glowing runway edge beacons guiding approach line-up.
    const strobe = 0.55 + 0.45 * Math.sin(simTimeSec * 6.5);
    for (let i = 0; i < beaconPositions.length; i++) {
      const bp = beaconPositions[i];
      if (!bp) continue;
      const isThreshold = i < 4;
      const r = isThreshold ? 2.6 : 2.2;
      const g = isThreshold ? 0.55 : 1.75;
      const b = isThreshold ? 0.25 : 0.72;
      const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(simTimeSec * 5.0 - i * 0.7));
      write(bp[0], bp[1], bp[2], 6.5, r, g, b, pulse * strobe + 0.25);
    }

    this.activeInstanceCount = w / 8;
    return this.activeInstanceCount;
  }
}
