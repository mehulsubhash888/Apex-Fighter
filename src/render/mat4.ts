import type { QuatTuple } from '../../shared/StateSnapshot';
import { quatRotateVec3Into, type MutableVec3 } from '../math/quat';

const _fwd: MutableVec3 = { x: 0, y: 0, z: -1 };
const _right: MutableVec3 = { x: 1, y: 0, z: 0 };
const _up: MutableVec3 = { x: 0, y: 1, z: 0 };

/**
 * Builds a camera-relative WebGPU View-Projection matrix (column-major, RH Y-up, Z in [0, 1])
 * where the camera sits at the origin [0, 0, 0] to prevent float32 jitter at supersonic speeds.
 */
export function writeCameraRelativeViewProj(
  camQuat: QuatTuple,
  fovYRad: number,
  aspect: number,
  near: number,
  far: number,
  out: Float32Array,
  offset = 0,
): void {
  quatRotateVec3Into(camQuat, 1, 0, 0, _right);
  quatRotateVec3Into(camQuat, 0, 1, 0, _up);
  quatRotateVec3Into(camQuat, 0, 0, -1, _fwd);

  const safeAspect = Math.max(aspect, 0.1);
  const f = 1 / Math.tan(Math.max(fovYRad, 0.1) * 0.5);
  const rangeInv = 1 / (near - far);

  // Perspective matrix (column-major, WebGPU clip depth [0, 1]).
  const p00 = f / safeAspect;
  const p11 = f;
  const p22 = far * rangeInv;
  const p32 = far * near * rangeInv;

  // View matrix rows = right, up, -fwd (pure rotation since camera sits at origin).
  const v00 = _right.x;
  const v01 = _right.y;
  const v02 = _right.z;
  const v10 = _up.x;
  const v11 = _up.y;
  const v12 = _up.z;
  const v20 = -_fwd.x;
  const v21 = -_fwd.y;
  const v22 = -_fwd.z;

  // Column 0
  out[offset + 0] = p00 * v00;
  out[offset + 1] = p11 * v10;
  out[offset + 2] = p22 * v20;
  out[offset + 3] = -v20;
  // Column 1
  out[offset + 4] = p00 * v01;
  out[offset + 5] = p11 * v11;
  out[offset + 6] = p22 * v21;
  out[offset + 7] = -v21;
  // Column 2
  out[offset + 8] = p00 * v02;
  out[offset + 9] = p11 * v12;
  out[offset + 10] = p22 * v22;
  out[offset + 11] = -v22;
  // Column 3
  out[offset + 12] = 0;
  out[offset + 13] = 0;
  out[offset + 14] = p32;
  out[offset + 15] = 0;
}

/** Projects a normalized world direction into clip NDC [-1, 1] and visibility flag (>0 in front). */
export function projectDirectionToNdc(
  dir: readonly [number, number, number],
  viewProj: Float32Array,
): readonly [number, number, number] {
  const x = dir[0];
  const y = dir[1];
  const z = dir[2];
  const cx = (viewProj[0] ?? 0) * x + (viewProj[4] ?? 0) * y + (viewProj[8] ?? 0) * z;
  const cy = (viewProj[1] ?? 0) * x + (viewProj[5] ?? 0) * y + (viewProj[9] ?? 0) * z;
  const cw = (viewProj[3] ?? 0) * x + (viewProj[7] ?? 0) * y + (viewProj[11] ?? 0) * z;
  if (cw <= 0.001) return [0, 0, 0];
  return [cx / cw, cy / cw, 1];
}
