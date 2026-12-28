import type { QuatTuple, Vec3Tuple } from '../../shared/StateSnapshot';
import { clamp, quatRotateVec3Into, vec3Length, type MutableVec3 } from '../math/quat';
import { WINGTIP_LEFT_BODY, WINGTIP_RIGHT_BODY } from './sceneGeometry';

export interface RibbonVertexSpec {
  /** Number of trail history samples kept per wingtip. */
  readonly capacity: number;
  /** Minimum world displacement (meters) before recording a new sample. */
  readonly minSegmentMeters: number;
  /** Base ribbon half-width (meters). */
  readonly halfWidthMeters: number;
}

const DEFAULT_SPEC: RibbonVertexSpec = {
  capacity: 84,
  minSegmentMeters: 4.5,
  halfWidthMeters: 0.42,
};

/**
 * Fixed-capacity, zero-allocation Wingtip Vortex ribbon ring buffer storing two trails
 * (left & right wingtips) and outputting camera-relative triangle strip vertices:
 * [relX, relY, relZ, alpha, u, v] (6 floats per vertex).
 */
export class WingtipVortexPool {
  public readonly capacity: number;
  public readonly vertexBuffer: Float32Array;
  public vertexCount = 0;

  private readonly minSegmentSq: number;
  private readonly halfWidth: number;
  private readonly leftX: Float32Array;
  private readonly leftY: Float32Array;
  private readonly leftZ: Float32Array;
  private readonly leftAlpha: Float32Array;
  private readonly rightX: Float32Array;
  private readonly rightY: Float32Array;
  private readonly rightZ: Float32Array;
  private readonly rightAlpha: Float32Array;
  private head = 0;
  private count = 0;
  private readonly tmpLeft: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly tmpRight: MutableVec3 = { x: 0, y: 0, z: 0 };
  private readonly tmpSide: MutableVec3 = { x: 1, y: 0, z: 0 };

  constructor(spec: RibbonVertexSpec = DEFAULT_SPEC) {
    this.capacity = Math.max(8, spec.capacity);
    this.minSegmentSq = spec.minSegmentMeters * spec.minSegmentMeters;
    this.halfWidth = spec.halfWidthMeters;

    this.leftX = new Float32Array(this.capacity);
    this.leftY = new Float32Array(this.capacity);
    this.leftZ = new Float32Array(this.capacity);
    this.leftAlpha = new Float32Array(this.capacity);
    this.rightX = new Float32Array(this.capacity);
    this.rightY = new Float32Array(this.capacity);
    this.rightZ = new Float32Array(this.capacity);
    this.rightAlpha = new Float32Array(this.capacity);

    // 2 trails * (capacity - 1) quads * 6 vertices/quad * 6 floats/vertex.
    this.vertexBuffer = new Float32Array(2 * (this.capacity - 1) * 6 * 6);
  }

  public clear(): void {
    this.head = 0;
    this.count = 0;
    this.vertexCount = 0;
  }

  public update(
    pos: Vec3Tuple,
    quat: QuatTuple,
    intensity: number,
    dtSec: number,
    leftTipBody: readonly [number, number, number] = WINGTIP_LEFT_BODY,
    rightTipBody: readonly [number, number, number] = WINGTIP_RIGHT_BODY,
  ): void {
    const fade = Math.exp(-dtSec * 0.52);
    for (let i = 0; i < this.capacity; i++) {
      this.leftAlpha[i] = (this.leftAlpha[i] ?? 0) * fade;
      this.rightAlpha[i] = (this.rightAlpha[i] ?? 0) * fade;
    }

    quatRotateVec3Into(
      quat,
      leftTipBody[0],
      leftTipBody[1],
      leftTipBody[2],
      this.tmpLeft,
    );
    quatRotateVec3Into(
      quat,
      rightTipBody[0],
      rightTipBody[1],
      rightTipBody[2],
      this.tmpRight,
    );
    const lx = pos[0] + this.tmpLeft.x;
    const ly = pos[1] + this.tmpLeft.y;
    const lz = pos[2] + this.tmpLeft.z;
    const rx = pos[0] + this.tmpRight.x;
    const ry = pos[1] + this.tmpRight.y;
    const rz = pos[2] + this.tmpRight.z;

    let shouldEmit = this.count === 0;
    if (!shouldEmit) {
      const prev = (this.head - 1 + this.capacity) % this.capacity;
      const dx = lx - (this.leftX[prev] ?? 0);
      const dy = ly - (this.leftY[prev] ?? 0);
      const dz = lz - (this.leftZ[prev] ?? 0);
      shouldEmit = dx * dx + dy * dy + dz * dz >= this.minSegmentSq;
    }

    if (shouldEmit) {
      this.leftX[this.head] = lx;
      this.leftY[this.head] = ly;
      this.leftZ[this.head] = lz;
      this.leftAlpha[this.head] = clamp(intensity, 0, 1);
      this.rightX[this.head] = rx;
      this.rightY[this.head] = ry;
      this.rightZ[this.head] = rz;
      this.rightAlpha[this.head] = clamp(intensity, 0, 1);
      this.head = (this.head + 1) % this.capacity;
      if (this.count < this.capacity) this.count += 1;
    }
  }

  /** Rebuilds camera-relative ribbon triangle list directly into preallocated vertexBuffer. */
  public buildCameraRelativeVertices(camPos: Vec3Tuple, camRight: Vec3Tuple): number {
    this.vertexCount = 0;
    if (this.count < 2) return 0;

    let write = 0;
    const emitTrail = (
      xs: Float32Array,
      ys: Float32Array,
      zs: Float32Array,
      as: Float32Array,
    ): void => {
      for (let i = 0; i < this.count - 1; i++) {
        const i0 = (this.head - this.count + i + this.capacity) % this.capacity;
        const i1 = (i0 + 1) % this.capacity;
        const a0 = as[i0] ?? 0;
        const a1 = as[i1] ?? 0;
        if (a0 < 0.015 && a1 < 0.015) continue;

        const p0x = (xs[i0] ?? 0) - camPos[0];
        const p0y = (ys[i0] ?? 0) - camPos[1];
        const p0z = (zs[i0] ?? 0) - camPos[2];
        const p1x = (xs[i1] ?? 0) - camPos[0];
        const p1y = (ys[i1] ?? 0) - camPos[1];
        const p1z = (zs[i1] ?? 0) - camPos[2];

        const tx = p1x - p0x;
        const ty = p1y - p0y;
        const tz = p1z - p0z;
        if (vec3Length(tx, ty, tz) < 1e-4) continue;

        const age0 = i / Math.max(1, this.count - 1);
        const age1 = (i + 1) / Math.max(1, this.count - 1);
        const w0 = this.halfWidth * (2.6 - 1.75 * age0);
        const w1 = this.halfWidth * (2.6 - 1.75 * age1);

        // Stable side vector perpendicular to camera right/tangent.
        this.tmpSide.x = camRight[0];
        this.tmpSide.y = camRight[1];
        this.tmpSide.z = camRight[2];

        const sx0 = this.tmpSide.x * w0;
        const sy0 = this.tmpSide.y * w0;
        const sz0 = this.tmpSide.z * w0;
        const sx1 = this.tmpSide.x * w1;
        const sy1 = this.tmpSide.y * w1;
        const sz1 = this.tmpSide.z * w1;

        const endFade0 = Math.min(1, age0 * 6);
        const endFade1 = i === this.count - 2 ? 0.35 : 1;
        const alpha0 = a0 * endFade0;
        const alpha1 = a1 * endFade1;

        // Triangle 1: (p0-, p0+, p1-)
        this.vertexBuffer[write++] = p0x - sx0;
        this.vertexBuffer[write++] = p0y - sy0;
        this.vertexBuffer[write++] = p0z - sz0;
        this.vertexBuffer[write++] = alpha0;
        this.vertexBuffer[write++] = 0;
        this.vertexBuffer[write++] = age0;

        this.vertexBuffer[write++] = p0x + sx0;
        this.vertexBuffer[write++] = p0y + sy0;
        this.vertexBuffer[write++] = p0z + sz0;
        this.vertexBuffer[write++] = alpha0;
        this.vertexBuffer[write++] = 1;
        this.vertexBuffer[write++] = age0;

        this.vertexBuffer[write++] = p1x - sx1;
        this.vertexBuffer[write++] = p1y - sy1;
        this.vertexBuffer[write++] = p1z - sz1;
        this.vertexBuffer[write++] = alpha1;
        this.vertexBuffer[write++] = 0;
        this.vertexBuffer[write++] = age1;

        // Triangle 2: (p0+, p1+, p1-)
        this.vertexBuffer[write++] = p0x + sx0;
        this.vertexBuffer[write++] = p0y + sy0;
        this.vertexBuffer[write++] = p0z + sz0;
        this.vertexBuffer[write++] = alpha0;
        this.vertexBuffer[write++] = 1;
        this.vertexBuffer[write++] = age0;

        this.vertexBuffer[write++] = p1x + sx1;
        this.vertexBuffer[write++] = p1y + sy1;
        this.vertexBuffer[write++] = p1z + sz1;
        this.vertexBuffer[write++] = alpha1;
        this.vertexBuffer[write++] = 1;
        this.vertexBuffer[write++] = age1;

        this.vertexBuffer[write++] = p1x - sx1;
        this.vertexBuffer[write++] = p1y - sy1;
        this.vertexBuffer[write++] = p1z - sz1;
        this.vertexBuffer[write++] = alpha1;
        this.vertexBuffer[write++] = 0;
        this.vertexBuffer[write++] = age1;
      }
    };

    emitTrail(this.leftX, this.leftY, this.leftZ, this.leftAlpha);
    emitTrail(this.rightX, this.rightY, this.rightZ, this.rightAlpha);
    this.vertexCount = write / 6;
    return this.vertexCount;
  }
}
