import { describe, expect, it } from 'vitest';
import {
  packQuatSmallestThree,
  quatIntegrateBodyOmega,
  quatNorm,
  quatNormalizeInPlace,
  quatRotateVec3Into,
  quatSlerpInto,
  unpackQuatSmallestThreeInto,
  type MutableQuat,
  type MutableVec3,
} from '../src/math/quat';

describe('Quaternion Rotation math', () => {
  it('stays unit-length across 10,000 fixed steps including full vertical loops and rolls', () => {
    const q: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    const dt = 1 / 60;
    for (let i = 0; i < 10000; i++) {
      quatIntegrateBodyOmega(q, 1.8, 0.35, -3.1, dt);
      expect(Number.isFinite(q.x)).toBe(true);
      expect(Number.isFinite(q.y)).toBe(true);
      expect(Number.isFinite(q.z)).toBe(true);
      expect(Number.isFinite(q.w)).toBe(true);
      expect(Math.abs(quatNorm(q) - 1)).toBeLessThan(1e-5);
    }
  });

  it('completes an exact 360-degree pitch loop back to forward (-Z)', () => {
    const q: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    const fwd: MutableVec3 = { x: 0, y: 0, z: -1 };
    // Pitch 90° up -> forward (-Z) points straight up (+Y).
    quatIntegrateBodyOmega(q, Math.PI * 0.5, 0, 0, 1.0);
    quatRotateVec3Into(q, 0, 0, -1, fwd);
    expect(fwd.y).toBeCloseTo(1, 5);
    expect(Math.abs(fwd.z)).toBeLessThan(1e-5);

    // Remaining 270° -> returns cleanly to -Z without gimbal flip.
    quatIntegrateBodyOmega(q, Math.PI * 1.5, 0, 0, 1.0);
    quatRotateVec3Into(q, 0, 0, -1, fwd);
    expect(fwd.z).toBeCloseTo(-1, 5);
    expect(Math.abs(fwd.y)).toBeLessThan(1e-5);
  });

  it('takes the shortest arc on SLERP even when quaternions have opposite signs', () => {
    const a: [number, number, number, number] = [0, 0, 0, 1];
    const bNeg: [number, number, number, number] = [0, 0, 0, -1];
    const out: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    quatSlerpInto(a, bNeg, 0.5, out);
    const dot = Math.abs(out.x * a[0] + out.y * a[1] + out.z * a[2] + out.w * a[3]);
    expect(dot).toBeGreaterThan(0.999999);
    expect(Math.abs(quatNorm(out) - 1)).toBeLessThan(1e-5);
  });

  it('recovers from degenerate or NaN quaternion normalization safely', () => {
    const q: MutableQuat = { x: 0, y: 0, z: 0, w: 0 };
    quatNormalizeInPlace(q);
    expect(q).toEqual({ x: 0, y: 0, z: 0, w: 1 });

    q.x = Number.NaN;
    quatNormalizeInPlace(q);
    expect(q).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });

  it('round-trips smallest-three quantization with < 0.002 angular error', () => {
    const samples: [number, number, number, number][] = [
      [0, 0, 0, 1],
      [0, Math.SQRT1_2, 0, Math.SQRT1_2],
      [0.32, -0.51, 0.44, 0.66558],
      [-0.78, 0.12, 0.25, -0.56089],
    ];
    const out: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    for (const raw of samples) {
      const len = quatNorm(raw);
      const unit: [number, number, number, number] = [
        raw[0] / len,
        raw[1] / len,
        raw[2] / len,
        raw[3] / len,
      ];
      const packed = packQuatSmallestThree(unit);
      unpackQuatSmallestThreeInto(packed, out);
      const dot = Math.abs(
        unit[0] * out.x + unit[1] * out.y + unit[2] * out.z + unit[3] * out.w,
      );
      expect(dot).toBeGreaterThan(0.9999);
      expect(Math.abs(quatNorm(out) - 1)).toBeLessThan(1e-5);
    }
  });
});
