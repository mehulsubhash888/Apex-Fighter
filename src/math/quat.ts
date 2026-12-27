import type { QuatTuple, Vec3Tuple } from '../../shared/StateSnapshot';

export const EPSILON = 1e-6;
export const QUAT_IDENTITY: QuatTuple = [0, 0, 0, 1];

export interface MutableVec3 {
  x: number;
  y: number;
  z: number;
}

export interface MutableQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (Math.abs(span) < EPSILON) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

export function vec3Length(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}

export function vec3NormalizeInto(
  x: number,
  y: number,
  z: number,
  out: MutableVec3,
  fallbackX = 0,
  fallbackY = 0,
  fallbackZ = -1,
): void {
  const len = vec3Length(x, y, z);
  if (!Number.isFinite(len) || len < EPSILON) {
    out.x = fallbackX;
    out.y = fallbackY;
    out.z = fallbackZ;
    return;
  }
  const inv = 1 / len;
  out.x = x * inv;
  out.y = y * inv;
  out.z = z * inv;
}

function isQuatTuple(q: Readonly<MutableQuat> | QuatTuple): q is QuatTuple {
  return Array.isArray(q);
}

export function quatNorm(q: Readonly<MutableQuat> | QuatTuple): number {
  if (isQuatTuple(q)) {
    const [x, y, z, w] = q;
    return Math.sqrt(x * x + y * y + z * z + w * w);
  }
  return Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
}

/** Normalizes q in place, resetting to identity if degenerate/non-finite. */
export function quatNormalizeInPlace(q: MutableQuat): void {
  const len = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  if (!Number.isFinite(len) || len < EPSILON) {
    q.x = 0;
    q.y = 0;
    q.z = 0;
    q.w = 1;
    return;
  }
  const inv = 1 / len;
  q.x *= inv;
  q.y *= inv;
  q.z *= inv;
  q.w *= inv;
}

/** Multiplies unit quaternions out = a ⊗ b (scalar-last [x, y, z, w]). */
export function quatMultiplyInto(
  a: Readonly<MutableQuat>,
  b: Readonly<MutableQuat>,
  out: MutableQuat,
): void {
  const ax = a.x;
  const ay = a.y;
  const az = a.z;
  const aw = a.w;
  const bx = b.x;
  const by = b.y;
  const bz = b.z;
  const bw = b.w;
  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
}

/**
 * Integrates unit quaternion by body-frame angular velocity (rad/s) over dt (s)
 * using the exact exponential map so large |omega|*dt remains accurate and unit-length.
 */
export function quatIntegrateBodyOmega(
  q: MutableQuat,
  omegaX: number,
  omegaY: number,
  omegaZ: number,
  dt: number,
): void {
  const speed = vec3Length(omegaX, omegaY, omegaZ);
  if (!Number.isFinite(speed) || !Number.isFinite(dt) || dt <= 0) {
    quatNormalizeInPlace(q);
    return;
  }
  const halfAngle = 0.5 * speed * dt;
  let dx = 0;
  let dy = 0;
  let dz = 0;
  let dw = 1;
  if (halfAngle < 1e-4) {
    // First-order Taylor matches q + 0.5 * dt * (q ⊗ [omega, 0]) without 0/0.
    const halfDt = 0.5 * dt;
    dx = omegaX * halfDt;
    dy = omegaY * halfDt;
    dz = omegaZ * halfDt;
  } else {
    const s = Math.sin(halfAngle) / speed;
    dx = omegaX * s;
    dy = omegaY * s;
    dz = omegaZ * s;
    dw = Math.cos(halfAngle);
  }
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;
  // Body-frame angular rate multiplies on the right: q_next = q ⊗ dq.
  q.x = qw * dx + qx * dw + qy * dz - qz * dy;
  q.y = qw * dy - qx * dz + qy * dw + qz * dx;
  q.z = qw * dz + qx * dy - qy * dx + qz * dw;
  q.w = qw * dw - qx * dx - qy * dy - qz * dz;
  quatNormalizeInPlace(q);
}

/** Rotates vector v by unit quaternion q using t = 2 * (q.xyz × v); v' = v + q.w * t + (q.xyz × t). */
export function quatRotateVec3Into(
  q: Readonly<MutableQuat> | QuatTuple,
  vx: number,
  vy: number,
  vz: number,
  out: MutableVec3,
): void {
  let qx: number;
  let qy: number;
  let qz: number;
  let qw: number;
  if (isQuatTuple(q)) {
    qx = q[0];
    qy = q[1];
    qz = q[2];
    qw = q[3];
  } else {
    qx = q.x;
    qy = q.y;
    qz = q.z;
    qw = q.w;
  }
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
}

/** Rotates world-space vector into body frame using conjugate(q). */
export function quatRotateVec3InverseInto(
  q: Readonly<MutableQuat>,
  vx: number,
  vy: number,
  vz: number,
  out: MutableVec3,
): void {
  const qx = -q.x;
  const qy = -q.y;
  const qz = -q.z;
  const qw = q.w;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
}

/** Shortest-arc SLERP between two unit quaternions (scalar-last [x, y, z, w]). */
export function quatSlerpInto(
  a: QuatTuple,
  b: QuatTuple,
  t: number,
  out: MutableQuat,
): void {
  const u = clamp(t, 0, 1);
  let bx = b[0];
  let by = b[1];
  let bz = b[2];
  let bw = b[3];
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  dot = clamp(dot, -1, 1);
  if (dot > 0.9995) {
    out.x = a[0] + (bx - a[0]) * u;
    out.y = a[1] + (by - a[1]) * u;
    out.z = a[2] + (bz - a[2]) * u;
    out.w = a[3] + (bw - a[3]) * u;
    quatNormalizeInPlace(out);
    return;
  }
  const theta = Math.acos(dot);
  const sinTheta = Math.sin(theta);
  const invSin = Math.abs(sinTheta) > EPSILON ? 1 / sinTheta : 0;
  const w0 = Math.sin((1 - u) * theta) * invSin;
  const w1 = Math.sin(u * theta) * invSin;
  out.x = a[0] * w0 + bx * w1;
  out.y = a[1] * w0 + by * w1;
  out.z = a[2] * w0 + bz * w1;
  out.w = a[3] * w0 + bw * w1;
  quatNormalizeInPlace(out);
}

/** Packs a unit quaternion into a compact 32-bit smallest-three representation. */
export function packQuatSmallestThree(q: QuatTuple): number {
  const invSqrt2 = Math.SQRT1_2;
  let largestIdx = 0;
  let largestAbs = Math.abs(q[0]);
  for (let i = 1; i < 4; i++) {
    const val = Math.abs(q[i] ?? 0);
    if (val > largestAbs) {
      largestAbs = val;
      largestIdx = i;
    }
  }
  const sign = (q[largestIdx] ?? 1) < 0 ? -1 : 1;
  let packed = (largestIdx & 0x3) << 30;
  let shift = 20;
  for (let i = 0; i < 4; i++) {
    if (i === largestIdx) continue;
    const comp = clamp((q[i] ?? 0) * sign, -invSqrt2, invSqrt2);
    const norm = (comp + invSqrt2) / (2 * invSqrt2);
    const quant = Math.round(clamp(norm, 0, 1) * 1023) & 0x3ff;
    packed |= quant << shift;
    shift -= 10;
  }
  return packed >>> 0;
}

/** Unpacks a 32-bit smallest-three quaternion back into a unit scalar-last quaternion. */
export function unpackQuatSmallestThreeInto(packed: number, out: MutableQuat): void {
  const invSqrt2 = Math.SQRT1_2;
  const u = packed >>> 0;
  const largestIdx = (u >>> 30) & 0x3;
  const c0 = ((u >>> 20) & 0x3ff) / 1023;
  const c1 = ((u >>> 10) & 0x3ff) / 1023;
  const c2 = (u & 0x3ff) / 1023;
  const vals: [number, number, number] = [
    c0 * 2 * invSqrt2 - invSqrt2,
    c1 * 2 * invSqrt2 - invSqrt2,
    c2 * 2 * invSqrt2 - invSqrt2,
  ];
  const sqSum = vals[0] * vals[0] + vals[1] * vals[1] + vals[2] * vals[2];
  const reconstructed = Math.sqrt(Math.max(0, 1 - sqSum));

  let vi = 0;
  const full: [number, number, number, number] = [0, 0, 0, 1];
  for (let i = 0; i < 4; i++) {
    if (i === largestIdx) {
      full[i] = reconstructed;
    } else {
      full[i] = vals[vi] ?? 0;
      vi++;
    }
  }
  out.x = full[0];
  out.y = full[1];
  out.z = full[2];
  out.w = full[3];
  quatNormalizeInPlace(out);
}

/** Extracts display-only pitch/roll/heading (radians) from unit quaternion. Never used for physics integration! */
export function quatToHudAttitudeRad(q: QuatTuple): {
  readonly pitchRad: number;
  readonly rollRad: number;
  readonly headingRad: number;
} {
  const fwd: MutableVec3 = { x: 0, y: 0, z: -1 };
  const right: MutableVec3 = { x: 1, y: 0, z: 0 };
  const up: MutableVec3 = { x: 0, y: 1, z: 0 };
  quatRotateVec3Into(q, 0, 0, -1, fwd);
  quatRotateVec3Into(q, 1, 0, 0, right);
  quatRotateVec3Into(q, 0, 1, 0, up);
  const pitchRad = Math.asin(clamp(fwd.y, -1, 1));
  const headingRad = Math.atan2(fwd.x, -fwd.z);
  const rollRad = Math.atan2(-right.y, up.y);
  return { pitchRad, rollRad, headingRad };
}

export function vec3ToTuple(v: Readonly<MutableVec3>): Vec3Tuple {
  return [v.x, v.y, v.z];
}

export function quatToTuple(q: Readonly<MutableQuat>): QuatTuple {
  return [q.x, q.y, q.z, q.w];
}
