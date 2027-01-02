import type { EntityState, StateSnapshot, Vec3Tuple } from '../../shared/StateSnapshot';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { createSeededRng } from '../math/prng';
import {
  clamp,
  quatMultiplyInto,
  quatRotateVec3Into,
  quatSlerpInto,
  type MutableQuat,
  type MutableVec3,
} from '../math/quat';
import type { DepartureSurfaceSpec } from '../sim/world';
import type { GroundTarget, SkyGate } from '../sim/worldEvents';
import { getGateLinearColor, resolveGateRingState } from './hudPalette';
import type { CameraViewMode, ProjectedPoint, RenderFrameExtra } from './renderTypes';

export const SCENE_UNIFORM_BYTES = 256; // 64 floats
export const ENTITY_UNIFORM_BYTES = 80; // 20 floats
export const MAX_RENDER_ENTITIES = 18;
export const MAX_TREE_INSTANCES = 5200;
export const MAX_BOULDER_INSTANCES = 420;
export const MAX_RADAR_INSTANCES = 16;
export const MAX_ORDNANCE_SLOTS = 4;
export const MAX_CLOUD_INSTANCES = 36;
export const MAX_GATE_INSTANCES = 12;
export const MAX_VORTEX_TRAILS = 4;
export const MAX_CARRIER_INSTANCES = 4;
export const MAX_DESTROYER_INSTANCES = 12;
export const MAX_RIG_INSTANCES = 8;
export const MAX_WAKE_INSTANCES = 16;

export function writeLookAtQuat(
  eye: Vec3Tuple,
  target: Vec3Tuple,
  upHint: readonly [number, number, number],
  out: MutableQuat,
): void {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  const zLen = Math.max(Math.hypot(zx, zy, zz), 1e-5);
  zx /= zLen; zy /= zLen; zz /= zLen;

  let rx = upHint[1] * zz - upHint[2] * zy;
  let ry = upHint[2] * zx - upHint[0] * zz;
  let rz = upHint[0] * zy - upHint[1] * zx;
  let rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-4) {
    rx = 1; ry = 0; rz = 0; rLen = 1;
  }
  rx /= rLen; ry /= rLen; rz /= rLen;

  const ux = zy * rz - zz * ry;
  const uy = zz * rx - zx * rz;
  const uz = zx * ry - zy * rx;

  const m00 = rx; const m01 = ux; const m02 = zx;
  const m10 = ry; const m11 = uy; const m12 = zy;
  const m20 = rz; const m21 = uz; const m22 = zz;
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    out.w = 0.25 / s;
    out.x = (m21 - m12) * s;
    out.y = (m02 - m20) * s;
    out.z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2.0 * Math.sqrt(Math.max(1e-6, 1.0 + m00 - m11 - m22));
    out.w = (m21 - m12) / s;
    out.x = 0.25 * s;
    out.y = (m01 + m10) / s;
    out.z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2.0 * Math.sqrt(Math.max(1e-6, 1.0 + m11 - m00 - m22));
    out.w = (m02 - m20) / s;
    out.x = (m01 + m10) / s;
    out.y = 0.25 * s;
    out.z = (m12 + m21) / s;
  } else {
    const s = 2.0 * Math.sqrt(Math.max(1e-6, 1.0 + m22 - m00 - m11));
    out.w = (m10 - m01) / s;
    out.x = (m02 + m20) / s;
    out.y = (m12 + m21) / s;
    out.z = 0.25 * s;
  }
}

export function projectWorldPoint(
  wp: Vec3Tuple,
  camPos: Vec3Tuple,
  viewProj: Float32Array,
  width: number,
  height: number,
): ProjectedPoint {
  const rx = wp[0] - camPos[0];
  const ry = wp[1] - camPos[1];
  const rz = wp[2] - camPos[2];
  const cx = (viewProj[0] ?? 0) * rx + (viewProj[4] ?? 0) * ry + (viewProj[8] ?? 0) * rz + (viewProj[12] ?? 0);
  const cy = (viewProj[1] ?? 0) * rx + (viewProj[5] ?? 0) * ry + (viewProj[9] ?? 0) * rz + (viewProj[13] ?? 0);
  const cw = (viewProj[3] ?? 0) * rx + (viewProj[7] ?? 0) * ry + (viewProj[11] ?? 0) * rz + (viewProj[15] ?? 0);
  if (cw <= 0.1) return { x: 0, y: 0, visible: false };
  const nx = cx / cw;
  const ny = cy / cw;
  return {
    x: (nx * 0.5 + 0.5) * width,
    y: (0.5 - ny * 0.5) * height,
    visible: nx >= -1.1 && nx <= 1.1 && ny >= -1.1 && ny <= 1.1,
  };
}

export interface CameraRigResult {
  readonly camWorldPos: Vec3Tuple;
  readonly renderQuat: readonly [number, number, number, number];
  readonly fovDeg: number;
  readonly right: readonly [number, number, number];
}

/** Shared camera rig identical across WebGPU and WebGL2 backends. */
export class SharedCameraRig {
  private readonly camQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly camRenderQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly camSmoothedQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly camTargetQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly camPitchDown: MutableQuat = { x: Math.sin(-0.08 * 0.5), y: 0, z: 0, w: Math.cos(-0.08 * 0.5) };
  private readonly tmpRight: MutableVec3 = { x: 1, y: 0, z: 0 };
  private readonly tmpBack: MutableVec3 = { x: 0, y: 0, z: 1 };
  private readonly tmpUp: MutableVec3 = { x: 0, y: 1, z: 0 };
  public readonly lastCamPos: MutableVec3 = { x: 0, y: 315, z: 650 };
  private smoothDistBack = 21.5;
  private smoothFovDeg = 60;
  private initialized = false;
  private showcasePrimed = false;
  private showcaseLastShotSeq = -1;
  private lastShowcaseSimTimeSec = -1;
  private readonly showcaseCamPos: MutableVec3 = { x: 0, y: 315, z: 650 };
  private readonly showcaseLookAt: MutableVec3 = { x: 0, y: 270, z: 0 };
  private readonly showcaseQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly showcaseTargetPos: MutableVec3 = { x: 0, y: 315, z: 650 };
  private readonly showcaseFwd: MutableVec3 = { x: 0, y: 0, z: -1 };

  public update(
    player: EntityState,
    snapshot: StateSnapshot,
    cameraMode: CameraViewMode,
    extra: RenderFrameExtra,
  ): CameraRigResult {
    let camWorldPos: Vec3Tuple;
    let renderQT: [number, number, number, number];
    const speedMps = Math.hypot(player.velocityMps[0], player.velocityMps[1], player.velocityMps[2]);
    let desiredFovDeg = 60;
    if (cameraMode !== 'orbit') {
      this.showcasePrimed = false;
      this.lastShowcaseSimTimeSec = -1;
    }

    if (cameraMode === 'crash' && extra.crashPos) {
      const ang = extra.crashTimerSec * 0.42 + 0.5;
      const rad = 52 + Math.min(28, extra.crashTimerSec * 8);
      camWorldPos = [
        extra.crashPos[0] + Math.sin(ang) * rad,
        extra.crashPos[1] + 24 + Math.min(18, extra.crashTimerSec * 4),
        extra.crashPos[2] + Math.cos(ang) * rad,
      ];
      writeLookAtQuat(camWorldPos, [extra.crashPos[0], extra.crashPos[1] + 6, extra.crashPos[2]], [0, 1, 0], this.camTargetQuat);
      renderQT = [this.camTargetQuat.x, this.camTargetQuat.y, this.camTargetQuat.z, this.camTargetQuat.w];
      desiredFovDeg = 58;
      this.initialized = false;
    } else if (cameraMode === 'orbit') {
      const sc = extra.showcaseCamera;
      if (sc) {
        const px = player.positionMeters[0];
        const py = player.positionMeters[1];
        const pz = player.positionMeters[2];
        const floorFn = extra.sampleObstacleFloor;

        // Horizontal flight heading basis (zero camera roll — horizon stays calm and level).
        quatRotateVec3Into(player.orientationQuat, 0, 0, -1, this.showcaseFwd);
        const hLen = Math.hypot(this.showcaseFwd.x, this.showcaseFwd.z) || 1;
        const fx = this.showcaseFwd.x / hLen;
        const fz = this.showcaseFwd.z / hLen;
        const rx = -fz;
        const rz = fx;

        let desiredX: number;
        let desiredY: number;
        let desiredZ: number;
        if (sc.shot === 'flyby' && sc.anchorWorldPos) {
          desiredX = sc.anchorWorldPos[0];
          desiredY = sc.anchorWorldPos[1];
          desiredZ = sc.anchorWorldPos[2];
        } else {
          const ox = sc.localOffset[0];
          const oy = sc.localOffset[1];
          const oz = sc.localOffset[2];
          desiredX = px + rx * ox - fx * oz;
          desiredY = py + oy;
          desiredZ = pz + rz * ox - fz * oz;
        }

        // Validate camera position against terrain, water, ships, and structures (4-point radius + midpoint LoS).
        if (floorFn) {
          const r = 12;
          let camFloor = floorFn(desiredX, desiredZ);
          camFloor = Math.max(
            camFloor,
            floorFn(desiredX + r, desiredZ),
            floorFn(desiredX - r, desiredZ),
            floorFn(desiredX, desiredZ + r),
            floorFn(desiredX, desiredZ - r),
          );
          if (desiredY < camFloor + 30) desiredY = camFloor + 30;
          const midX = (desiredX + px) * 0.5;
          const midZ = (desiredZ + pz) * 0.5;
          const midFloor = floorFn(midX, midZ);
          const midY = (desiredY + py) * 0.5;
          if (midY < midFloor + 20) {
            desiredY += (midFloor + 20 - midY) * 2.0;
          }
        }

        // Blend look target smoothly: keep jet firmly framed in upper sky band clear of title text.
        let lookX = px + fx * sc.lookAheadMeters * 0.55;
        let lookY = py - (sc.shot === 'distant-scenic' ? 8.8 : sc.shot === 'wide-scenic' ? 8.4 : 7.4);
        let lookZ = pz + fz * sc.lookAheadMeters * 0.55;
        if (sc.focusWorldPos && (sc.shot === 'wide-scenic' || sc.shot === 'distant-scenic')) {
          const w = sc.shot === 'distant-scenic' ? 0.08 : 0.06;
          lookX = lookX * (1 - w) + sc.focusWorldPos[0] * w;
          lookY = lookY * (1 - w) + (sc.focusWorldPos[1] - 28) * w;
          lookZ = lookZ * (1 - w) + sc.focusWorldPos[2] * w;
        }
        if (sc.shot === 'flyby') {
          lookX = px;
          lookY = py - 2.2;
          lookZ = pz;
        }

        // Check whether blending from previous camera would dip through terrain — cut cleanly instead.
        let mustCut = !this.showcasePrimed || sc.cutBlend || sc.reducedMotion;
        if (!mustCut && sc.shotSeq !== this.showcaseLastShotSeq && floorFn) {
          const bx = (this.showcaseCamPos.x + desiredX) * 0.5;
          const bz = (this.showcaseCamPos.z + desiredZ) * 0.5;
          const by = (this.showcaseCamPos.y + desiredY) * 0.5;
          if (by < floorFn(bx, bz) + 22) mustCut = true;
        }

        this.showcaseTargetPos.x = desiredX;
        this.showcaseTargetPos.y = desiredY;
        this.showcaseTargetPos.z = desiredZ;
        writeLookAtQuat([desiredX, desiredY, desiredZ], [lookX, lookY, lookZ], [0, 1, 0], this.camTargetQuat);

        if (mustCut) {
          this.showcaseCamPos.x = desiredX;
          this.showcaseCamPos.y = desiredY;
          this.showcaseCamPos.z = desiredZ;
          this.showcaseLookAt.x = lookX;
          this.showcaseLookAt.y = lookY;
          this.showcaseLookAt.z = lookZ;
          this.showcaseQuat.x = this.camTargetQuat.x;
          this.showcaseQuat.y = this.camTargetQuat.y;
          this.showcaseQuat.z = this.camTargetQuat.z;
          this.showcaseQuat.w = this.camTargetQuat.w;
          this.smoothFovDeg = sc.fovDeg;
          this.showcasePrimed = true;
          this.lastShowcaseSimTimeSec = snapshot.simTimeSec;
        } else {
          // Frame-rate-independent damping gives natural chase inertia across 30/60/144 Hz displays
          // so the jet visibly banks, climbs, and drifts across the frame instead of looking welded to one pixel.
          const rawDt = this.lastShowcaseSimTimeSec < 0 ? 1 / 60 : snapshot.simTimeSec - this.lastShowcaseSimTimeSec;
          const dt = rawDt > 0 ? Math.min(0.05, Math.max(0.004, rawDt)) : 1 / 60;
          this.lastShowcaseSimTimeSec = snapshot.simTimeSec;
          const posRate = sc.shot === 'flyby' ? 8.0 : sc.shot === 'side-tracking' ? 2.4 : 2.6;
          const lookRate = sc.shot === 'flyby' ? 9.5 : 3.2;
          const rotRate = sc.shot === 'flyby' ? 10.0 : 4.2;
          const posAlpha = 1 - Math.exp(-posRate * dt);
          const rotAlpha = 1 - Math.exp(-lookRate * dt);
          const slerpAlpha = 1 - Math.exp(-rotRate * dt);
          this.showcaseCamPos.x += (desiredX - this.showcaseCamPos.x) * posAlpha;
          this.showcaseCamPos.y += (desiredY - this.showcaseCamPos.y) * posAlpha;
          this.showcaseCamPos.z += (desiredZ - this.showcaseCamPos.z) * posAlpha;
          if (floorFn) {
            const sf = floorFn(this.showcaseCamPos.x, this.showcaseCamPos.z);
            if (this.showcaseCamPos.y < sf + 26) this.showcaseCamPos.y = sf + 26;
          }
          this.showcaseLookAt.x += (lookX - this.showcaseLookAt.x) * rotAlpha;
          this.showcaseLookAt.y += (lookY - this.showcaseLookAt.y) * rotAlpha;
          this.showcaseLookAt.z += (lookZ - this.showcaseLookAt.z) * rotAlpha;
          writeLookAtQuat(
            [this.showcaseCamPos.x, this.showcaseCamPos.y, this.showcaseCamPos.z],
            [this.showcaseLookAt.x, this.showcaseLookAt.y, this.showcaseLookAt.z],
            [0, 1, 0],
            this.camTargetQuat,
          );
          quatSlerpInto(
            [this.showcaseQuat.x, this.showcaseQuat.y, this.showcaseQuat.z, this.showcaseQuat.w],
            [this.camTargetQuat.x, this.camTargetQuat.y, this.camTargetQuat.z, this.camTargetQuat.w],
            slerpAlpha,
            this.showcaseQuat,
          );
        }
        this.showcaseLastShotSeq = sc.shotSeq;
        camWorldPos = [this.showcaseCamPos.x, this.showcaseCamPos.y, this.showcaseCamPos.z];
        renderQT = [this.showcaseQuat.x, this.showcaseQuat.y, this.showcaseQuat.z, this.showcaseQuat.w];
        desiredFovDeg = sc.fovDeg;
        this.initialized = false;
      } else {
        this.lastShowcaseSimTimeSec = -1;
        this.showcasePrimed = false;
        // Legacy fallback when orbit mode is called directly without a Home showcase directive.
        const pq: [number, number, number, number] = [player.orientationQuat[0], player.orientationQuat[1], player.orientationQuat[2], player.orientationQuat[3]];
        quatRotateVec3Into(pq, -8.5, 2.4, 25, this.tmpBack);
        camWorldPos = [
          player.positionMeters[0] + this.tmpBack.x,
          player.positionMeters[1] + this.tmpBack.y,
          player.positionMeters[2] + this.tmpBack.z,
        ];
        const yaw = Math.atan2(-8.5, 25) * 0.5;
        const pitch = -0.10;
        const cy = Math.cos(yaw * 0.5); const sy = Math.sin(yaw * 0.5);
        const cp = Math.cos(pitch * 0.5); const sp = Math.sin(pitch * 0.5);
        this.camTargetQuat.x = cy * sp;
        this.camTargetQuat.y = sy * cp;
        this.camTargetQuat.z = -sy * sp;
        this.camTargetQuat.w = cy * cp;
        this.camQuat.x = pq[0]; this.camQuat.y = pq[1]; this.camQuat.z = pq[2]; this.camQuat.w = pq[3];
        quatMultiplyInto(this.camQuat, this.camTargetQuat, this.camRenderQuat);
        renderQT = [this.camRenderQuat.x, this.camRenderQuat.y, this.camRenderQuat.z, this.camRenderQuat.w];
        desiredFovDeg = 60;
        this.initialized = false;
      }
    } else if (cameraMode === 'cockpit') {
      // Exact pilot-head attachment to aircraft unit quaternion: zero lag, 360° roll/inverted with no flips.
      renderQT = [player.orientationQuat[0], player.orientationQuat[1], player.orientationQuat[2], player.orientationQuat[3]];
      quatRotateVec3Into(renderQT, 0, 1.56, -1.65, this.tmpUp);
      const vib = extra.screenShake > 0.35 ? 0.06 : 0;
      const sx = vib > 0 ? Math.sin(snapshot.simTimeSec * 52.7) * vib : 0;
      const sy = vib > 0 ? Math.cos(snapshot.simTimeSec * 61.1) * vib : 0;
      camWorldPos = [
        player.positionMeters[0] + this.tmpUp.x + sx,
        player.positionMeters[1] + this.tmpUp.y + sy,
        player.positionMeters[2] + this.tmpUp.z,
      ];
      desiredFovDeg = clamp(66 + (speedMps - 180) * 0.042 + (player.vfx.afterburner ? 2.5 : 0), 64, 78);
      this.initialized = false;
    } else if (cameraMode === 'front') {
      // Unobstructed exterior nose/front view aligned straight ahead with aircraft quaternion.
      renderQT = [player.orientationQuat[0], player.orientationQuat[1], player.orientationQuat[2], player.orientationQuat[3]];
      quatRotateVec3Into(renderQT, 0, 1.35, -7.8, this.tmpUp);
      camWorldPos = [player.positionMeters[0] + this.tmpUp.x, player.positionMeters[1] + this.tmpUp.y, player.positionMeters[2] + this.tmpUp.z];
      desiredFovDeg = clamp(64 + (speedMps - 180) * 0.045, 62, 76);
      this.initialized = false;
    } else if (cameraMode === 'target' && extra.lockedTargetPos) {
      this.camQuat.x = player.orientationQuat[0]; this.camQuat.y = player.orientationQuat[1];
      this.camQuat.z = player.orientationQuat[2]; this.camQuat.w = player.orientationQuat[3];
      quatRotateVec3Into([this.camQuat.x, this.camQuat.y, this.camQuat.z, this.camQuat.w], 0, 0, 1, this.tmpBack);
      quatRotateVec3Into([this.camQuat.x, this.camQuat.y, this.camQuat.z, this.camQuat.w], 0, 1, 0, this.tmpUp);
      const desiredEye: Vec3Tuple = [
        player.positionMeters[0] + this.tmpBack.x * 22 + this.tmpUp.x * 5.6,
        player.positionMeters[1] + this.tmpBack.y * 22 + this.tmpUp.y * 5.6,
        player.positionMeters[2] + this.tmpBack.z * 22 + this.tmpUp.z * 5.6,
      ];
      writeLookAtQuat(desiredEye, extra.lockedTargetPos, [this.tmpUp.x, this.tmpUp.y, this.tmpUp.z], this.camTargetQuat);
      if (!this.initialized) {
        this.camSmoothedQuat.x = this.camTargetQuat.x; this.camSmoothedQuat.y = this.camTargetQuat.y;
        this.camSmoothedQuat.z = this.camTargetQuat.z; this.camSmoothedQuat.w = this.camTargetQuat.w;
        this.initialized = true;
      } else {
        quatSlerpInto(
          [this.camSmoothedQuat.x, this.camSmoothedQuat.y, this.camSmoothedQuat.z, this.camSmoothedQuat.w],
          [this.camTargetQuat.x, this.camTargetQuat.y, this.camTargetQuat.z, this.camTargetQuat.w],
          0.22,
          this.camSmoothedQuat,
        );
      }
      camWorldPos = desiredEye;
      renderQT = [this.camSmoothedQuat.x, this.camSmoothedQuat.y, this.camSmoothedQuat.z, this.camSmoothedQuat.w];
      desiredFovDeg = 60;
    } else {
      this.camQuat.x = player.orientationQuat[0];
      this.camQuat.y = player.orientationQuat[1];
      this.camQuat.z = player.orientationQuat[2];
      this.camQuat.w = player.orientationQuat[3];
      quatMultiplyInto(this.camQuat, this.camPitchDown, this.camRenderQuat);
      const camQT: [number, number, number, number] = [this.camQuat.x, this.camQuat.y, this.camQuat.z, this.camQuat.w];
      quatRotateVec3Into(camQT, 0, 0, 1, this.tmpBack);
      quatRotateVec3Into(camQT, 0, 1, 0, this.tmpUp);
      quatRotateVec3Into(camQT, 1, 0, 0, this.tmpRight);
      const targetDistBack = 20.8 + clamp((speedMps - 220) * 0.022, -0.8, 4.4) + (player.vfx.afterburner ? 1.6 : 0);
      this.smoothDistBack += (targetDistBack - this.smoothDistBack) * 0.14;
      const desiredEye: Vec3Tuple = [
        player.positionMeters[0] + this.tmpBack.x * this.smoothDistBack + this.tmpUp.x * 5.2,
        player.positionMeters[1] + this.tmpBack.y * this.smoothDistBack + this.tmpUp.y * 5.2,
        player.positionMeters[2] + this.tmpBack.z * this.smoothDistBack + this.tmpUp.z * 5.2,
      ];
      if (!this.initialized) {
        this.camSmoothedQuat.x = this.camRenderQuat.x; this.camSmoothedQuat.y = this.camRenderQuat.y;
        this.camSmoothedQuat.z = this.camRenderQuat.z; this.camSmoothedQuat.w = this.camRenderQuat.w;
        this.initialized = true;
      } else {
        quatSlerpInto(
          [this.camSmoothedQuat.x, this.camSmoothedQuat.y, this.camSmoothedQuat.z, this.camSmoothedQuat.w],
          [this.camRenderQuat.x, this.camRenderQuat.y, this.camRenderQuat.z, this.camRenderQuat.w],
          0.28,
          this.camSmoothedQuat,
        );
      }
      const abShake = player.vfx.afterburner && speedMps > 240 ? 0.055 : 0;
      const buffet = extra.screenShake > 0.45 ? 0.18 : abShake;
      const bx = buffet > 0 ? Math.sin(snapshot.simTimeSec * 61.3) * buffet : 0;
      const by = buffet > 0 ? Math.cos(snapshot.simTimeSec * 73.7) * buffet : 0;
      camWorldPos = [desiredEye[0] + bx, desiredEye[1] + by, desiredEye[2]];
      renderQT = [this.camSmoothedQuat.x, this.camSmoothedQuat.y, this.camSmoothedQuat.z, this.camSmoothedQuat.w];
      desiredFovDeg = clamp(61 + (speedMps - 180) * 0.068 + (player.vfx.afterburner ? 5.5 : 0), 59, 84);
    }

    this.smoothFovDeg += (desiredFovDeg - this.smoothFovDeg) * 0.12;
    this.lastCamPos.x = camWorldPos[0];
    this.lastCamPos.y = camWorldPos[1];
    this.lastCamPos.z = camWorldPos[2];
    quatRotateVec3Into(renderQT, 1, 0, 0, this.tmpRight);
    return {
      camWorldPos,
      renderQuat: renderQT,
      fovDeg: this.smoothFovDeg,
      right: [this.tmpRight.x, this.tmpRight.y, this.tmpRight.z],
    };
  }
}

export function buildBuildingInstances(
  manifest: WfcSeedManifest,
  terrainHeightAt: (x: number, z: number) => number,
  departureSurface?: DepartureSurfaceSpec | null,
): { readonly data: Float32Array; readonly count: number; readonly beacons: Vec3Tuple[] } {
  const rows: number[] = [];
  const beacons: Vec3Tuple[] = [];
  // Dedicated grounded runway strip aligned right beneath Stage 1/2/3/5/6 stationary departures!
  if (departureSurface && departureSurface.kind === 'runway') {
    const ds = departureSurface;
    const baseY = ds.deckY - 1.0;
    const segCount = 6;
    const segLen = ds.lengthMeters / segCount;
    for (let i = 0; i < segCount; i++) {
      const sz = ds.centerZ - ds.lengthMeters * 0.5 + (i + 0.5) * segLen;
      rows.push(ds.centerX, baseY, sz, 0, ds.widthMeters, 1.0, segLen * 0.99, 0, 0.14, 0.15, 0.17, 0);
      beacons.push(
        [ds.centerX - ds.widthMeters * 0.48, ds.deckY + 1.4, sz],
        [ds.centerX + ds.widthMeters * 0.48, ds.deckY + 1.4, sz],
      );
    }
    // Solid concrete pier/embankment underneath runway so seaside/island strips NEVER float above water!
    rows.push(ds.centerX, ds.deckY - 28, ds.centerZ, 0, ds.widthMeters * 1.12, 27, ds.lengthMeters * 1.04, 0, 0.34, 0.37, 0.40, 0);
    // Flanking hangar & control tower each seated on their own grounded concrete apron pier down to deckY - 28!
    const hangarX = ds.centerX - ds.widthMeters * 1.10;
    const hangarZ = ds.centerZ + 40;
    const towerX = ds.centerX + ds.widthMeters * 1.02;
    const towerZ = ds.centerZ - 40;
    rows.push(hangarX, ds.deckY - 28, hangarZ, 0, 44, 27.5, 48, 0, 0.34, 0.37, 0.40, 0);
    rows.push(towerX, ds.deckY - 28, towerZ, 0, 32, 27.5, 32, 0, 0.34, 0.37, 0.40, 0);
    // Bridge taxi connectors tying both apron piers back to the main runway deck.
    rows.push((hangarX + ds.centerX) * 0.5, ds.deckY - 28, hangarZ, 0, Math.abs(hangarX - ds.centerX), 27.2, 24, 0, 0.25, 0.27, 0.30, 0);
    rows.push((towerX + ds.centerX) * 0.5, ds.deckY - 28, towerZ, 0, Math.abs(towerX - ds.centerX), 27.2, 20, 0, 0.25, 0.27, 0.30, 0);
    // Grounded buildings with subtle tinted glass (interior mapping kept active, reduced glare).
    rows.push(hangarX, ds.deckY - 0.6, hangarZ, 0, 24, 12, 30, 1, 0.36, 0.39, 0.44, 0.22);
    rows.push(towerX, ds.deckY - 0.6, towerZ, 0, 12, 24, 12, 1, 0.48, 0.51, 0.55, 0.30);
  }
  for (const m of manifest.modules) {
    if (m.category === 'empty') continue;
    let w = 24; let h = 8; let d = 24;
    let r = 0.58; let g = 0.60; let b = 0.62;
    let interiorFlag = 0; let emissiveRatio = 0;
    const groundY = terrainHeightAt(m.worldPositionMeters[0], m.worldPositionMeters[2]);
    switch (m.category) {
      case 'runway':
        w = manifest.cellSizeMeters * 0.96; h = 1.0; d = manifest.cellSizeMeters * 0.98;
        r = 0.14; g = 0.15; b = 0.17;
        beacons.push(
          [m.worldPositionMeters[0] - w * 0.48, groundY + 2.2, m.worldPositionMeters[2]],
          [m.worldPositionMeters[0] + w * 0.48, groundY + 2.2, m.worldPositionMeters[2]],
        );
        break;
      case 'road':
        w = manifest.cellSizeMeters * 0.44; h = 0.7; d = manifest.cellSizeMeters * 0.98;
        r = 0.20; g = 0.21; b = 0.23;
        break;
      case 'hangar':
        w = 32; h = 16; d = 36; r = 0.46; g = 0.50; b = 0.54;
        interiorFlag = 1; emissiveRatio = m.interior?.emissiveWindowRatio ?? 0.52;
        break;
      case 'tower':
        w = 15; h = 42; d = 15; r = 0.68; g = 0.70; b = 0.74;
        interiorFlag = 1; emissiveRatio = m.interior?.emissiveWindowRatio ?? 0.92;
        break;
      case 'fuel':
        w = 19; h = 11; d = 19; r = 0.80; g = 0.75; b = 0.66;
        break;
      default:
        w = 18; h = 9; d = 18;
        break;
    }
    rows.push(
      m.worldPositionMeters[0], groundY - 0.4, m.worldPositionMeters[2], (m.rotationStep * Math.PI) / 2,
      w, h, d, interiorFlag,
      r, g, b, emissiveRatio,
    );
  }
  return { data: new Float32Array(rows), count: rows.length / 12, beacons };
}

export function buildForestInstances(
  seed: number,
  airbaseX: number,
  airbaseZ: number,
  waterLevelMeters: number | null,
  terrainHeightAt: (x: number, z: number) => number,
): { readonly data: Float32Array; readonly count: number } {
  const rng = createSeededRng(seed ^ 0x51a7b3);
  const rows: number[] = [];
  const minLandH = waterLevelMeters !== null ? waterLevelMeters + 12 : 50;
  for (let attempt = 0; attempt < 22000 && rows.length / 8 < MAX_TREE_INSTANCES; attempt++) {
    const wx = rng.range(-1800, 1800);
    const wz = rng.range(-2400, 1500);
    if (Math.abs(wx - airbaseX) < 270 && Math.abs(wz - airbaseZ) < 270) continue;
    // Keep land-stage departure/approach corridor clear so conifers never clip takeoff cameras or wings.
    if (waterLevelMeters === null && Math.abs(wx) < 130 && wz > -360 && wz < 960) continue;
    if (waterLevelMeters !== null && Math.abs(wx) < 140 && wz > 280 && wz < 980) continue;
    const h = terrainHeightAt(wx, wz);
    if (h < minLandH || h > 390) continue;
    const hx = terrainHeightAt(wx + 8, wz) - h;
    const hz = terrainHeightAt(wx, wz + 8) - h;
    if (Math.sqrt(hx * hx + hz * hz) > 7.8) continue;
    const scale = rng.range(16, 38);
    const shade = rng.range(0.72, 1.25);
    rows.push(wx, h - 1.5, wz, scale, shade * 0.88, shade * 1.08, shade * 0.78, rng.range(0, Math.PI * 2));
  }
  return { data: new Float32Array(rows), count: rows.length / 8 };
}

export function buildBoulderInstances(
  seed: number,
  airbaseX: number,
  airbaseZ: number,
  waterLevelMeters: number | null,
  terrainHeightAt: (x: number, z: number) => number,
): { readonly data: Float32Array; readonly count: number } {
  const rng = createSeededRng(seed ^ 0x91e10d);
  const rows: number[] = [];
  const minH = waterLevelMeters !== null ? waterLevelMeters - 1 : 90;
  const maxH = waterLevelMeters !== null ? waterLevelMeters + 45 : 440;
  for (let attempt = 0; attempt < 9000 && rows.length / 8 < MAX_BOULDER_INSTANCES; attempt++) {
    const wx = rng.range(-1700, 1700);
    const wz = rng.range(-2200, 1200);
    if (Math.abs(wx - airbaseX) < 260 && Math.abs(wz - airbaseZ) < 260) continue;
    if (waterLevelMeters === null && Math.abs(wx) < 130 && wz > -360 && wz < 960) continue;
    if (waterLevelMeters !== null && Math.abs(wx) < 140 && wz > 280 && wz < 980) continue;
    const h = terrainHeightAt(wx, wz);
    if (h < minH || h > maxH) continue;
    const scale = rng.range(4.5, 14.5);
    const shade = rng.range(0.68, 1.18);
    rows.push(wx, h - scale * 0.18, wz, scale, shade * 0.96, shade * 0.92, shade * 0.88, rng.range(0, Math.PI * 2));
  }
  return { data: new Float32Array(rows), count: rows.length / 8 };
}

export function buildCloudInstances(seed: number): { readonly data: Float32Array; readonly count: number } {
  const rng = createSeededRng(seed ^ 0x77c0de);
  const rows: number[] = [];
  for (let i = 0; i < MAX_CLOUD_INSTANCES; i++) {
    rows.push(rng.range(-3200, 3200), rng.range(920, 1450), rng.range(-3400, 1600), rng.range(115, 250), 1, 1, 1, rng.range(0, 1));
  }
  return { data: new Float32Array(rows), count: rows.length / 8 };
}

export interface PackedFleetBuffers {
  readonly carrierInstData: Float32Array;
  readonly ddgInstData: Float32Array;
  readonly rigInstData: Float32Array;
  readonly wakeInstData: Float32Array;
  readonly radarInstData: Float32Array;
  readonly gateInstData: Float32Array;
}

export function createPackedFleetBuffers(): PackedFleetBuffers {
  return {
    carrierInstData: new Float32Array(MAX_CARRIER_INSTANCES * 12),
    ddgInstData: new Float32Array(MAX_DESTROYER_INSTANCES * 12),
    rigInstData: new Float32Array(MAX_RIG_INSTANCES * 12),
    wakeInstData: new Float32Array(MAX_WAKE_INSTANCES * 8),
    radarInstData: new Float32Array(MAX_RADAR_INSTANCES * 12),
    gateInstData: new Float32Array(MAX_GATE_INSTANCES * 8),
  };
}

function rotateShipLocalPoint(
  lx: number,
  ly: number,
  lz: number,
  roll: number,
  pitch: number,
  yaw: number,
): readonly [number, number, number] {
  const cr = Math.cos(roll); const sr = Math.sin(roll);
  const cp = Math.cos(pitch); const sp = Math.sin(pitch);
  const cy = Math.cos(yaw); const sy = Math.sin(yaw);
  const rx = lx * cr - ly * sr;
  const ry = lx * sr + ly * cr;
  const rz = lz;
  const px = rx;
  const py = ry * cp - rz * sp;
  const pz = ry * sp + rz * cp;
  return [px * cy + pz * sy, py, -px * sy + pz * cy];
}

export function packFleetAndGates(
  groundTargets: readonly GroundTarget[],
  gates: readonly SkyGate[],
  simTimeSec: number,
  out: PackedFleetBuffers,
): {
  readonly carrierCount: number;
  readonly ddgCount: number;
  readonly rigCount: number;
  readonly wakeCount: number;
  readonly radarCount: number;
  readonly gateCount: number;
} {
  let carrierCount = 0;
  let ddgCount = 0;
  let rigCount = 0;
  let wakeCount = 0;
  let radarCount = 0;
  for (const gt of groundTargets) {
    if (gt.sunkRemoved) continue;
    const hp = Math.max(0, gt.health / Math.max(1, gt.maxHealth));
    const sinkRaw = clamp(gt.sinkProgress ?? 0, 0, 1);
    const sinkEase = sinkRaw * sinkRaw * (3 - 2 * sinkRaw);
    const tiltDir = gt.sinkTiltDir ?? 1;
    const sinkRoll = sinkEase * 0.48 * tiltDir;
    const sinkPitch = sinkEase * (gt.kind === 'oilrig' ? -0.18 : 0.24);
    const sinkDepth = sinkEase * (gt.kind === 'carrier' ? 72 : gt.kind === 'oilrig' ? 92 : 48);
    const drawY = gt.position[1] - sinkDepth;
    if (gt.kind === 'carrier' && carrierCount < MAX_CARRIER_INSTANCES) {
      const off = carrierCount * 12;
      out.carrierInstData[off + 0] = gt.position[0]; out.carrierInstData[off + 1] = drawY; out.carrierInstData[off + 2] = gt.position[2]; out.carrierInstData[off + 3] = gt.headingRad;
      out.carrierInstData[off + 4] = 1; out.carrierInstData[off + 5] = 1; out.carrierInstData[off + 6] = 1; out.carrierInstData[off + 7] = 0;
      out.carrierInstData[off + 8] = sinkRoll; out.carrierInstData[off + 9] = sinkPitch; out.carrierInstData[off + 10] = 0.36; out.carrierInstData[off + 11] = hp;
      carrierCount += 1;
      if (radarCount < MAX_RADAR_INSTANCES && sinkRaw < 0.55) {
        const [mx, my, mz] = rotateShipLocalPoint(22.5, 57.5, -1.0, sinkRoll, sinkPitch, gt.headingRad);
        const ro = radarCount * 12;
        out.radarInstData[ro + 0] = gt.position[0] + mx; out.radarInstData[ro + 1] = drawY + my; out.radarInstData[ro + 2] = gt.position[2] + mz; out.radarInstData[ro + 3] = gt.headingRad + simTimeSec * 2.1;
        out.radarInstData[ro + 4] = 1.25; out.radarInstData[ro + 5] = 1.1; out.radarInstData[ro + 6] = 1.1; out.radarInstData[ro + 7] = 0;
        out.radarInstData[ro + 8] = sinkRoll; out.radarInstData[ro + 9] = sinkPitch; out.radarInstData[ro + 10] = 0.72; out.radarInstData[ro + 11] = hp;
        radarCount += 1;
      }
      if (wakeCount < MAX_WAKE_INSTANCES && gt.alive && gt.speedMps > 0.5) {
        const wo = wakeCount * 8;
        out.wakeInstData[wo + 0] = gt.position[0]; out.wakeInstData[wo + 1] = gt.position[1]; out.wakeInstData[wo + 2] = gt.position[2]; out.wakeInstData[wo + 3] = gt.headingRad;
        out.wakeInstData[wo + 4] = 1.45; out.wakeInstData[wo + 5] = 1.5; out.wakeInstData[wo + 6] = 1.0; out.wakeInstData[wo + 7] = 0.85;
        wakeCount += 1;
      }
    } else if (gt.kind === 'destroyer' && ddgCount < MAX_DESTROYER_INSTANCES) {
      const off = ddgCount * 12;
      out.ddgInstData[off + 0] = gt.position[0]; out.ddgInstData[off + 1] = drawY; out.ddgInstData[off + 2] = gt.position[2]; out.ddgInstData[off + 3] = gt.headingRad;
      out.ddgInstData[off + 4] = 1; out.ddgInstData[off + 5] = 1; out.ddgInstData[off + 6] = 1; out.ddgInstData[off + 7] = 1;
      out.ddgInstData[off + 8] = sinkRoll; out.ddgInstData[off + 9] = sinkPitch; out.ddgInstData[off + 10] = 0.41; out.ddgInstData[off + 11] = hp;
      ddgCount += 1;
      if (radarCount < MAX_RADAR_INSTANCES && sinkRaw < 0.55) {
        const [mx, my, mz] = rotateShipLocalPoint(0, 42.2, -7.5, sinkRoll, sinkPitch, gt.headingRad);
        const ro = radarCount * 12;
        out.radarInstData[ro + 0] = gt.position[0] + mx; out.radarInstData[ro + 1] = drawY + my; out.radarInstData[ro + 2] = gt.position[2] + mz; out.radarInstData[ro + 3] = gt.headingRad + simTimeSec * 2.6 + ddgCount;
        out.radarInstData[ro + 4] = 0.9; out.radarInstData[ro + 5] = 0.9; out.radarInstData[ro + 6] = 0.9; out.radarInstData[ro + 7] = 0;
        out.radarInstData[ro + 8] = sinkRoll; out.radarInstData[ro + 9] = sinkPitch; out.radarInstData[ro + 10] = 0.72; out.radarInstData[ro + 11] = hp;
        radarCount += 1;
      }
      if (wakeCount < MAX_WAKE_INSTANCES && gt.alive && gt.speedMps > 0.5) {
        const wo = wakeCount * 8;
        out.wakeInstData[wo + 0] = gt.position[0]; out.wakeInstData[wo + 1] = gt.position[1]; out.wakeInstData[wo + 2] = gt.position[2]; out.wakeInstData[wo + 3] = gt.headingRad;
        out.wakeInstData[wo + 4] = 0.95; out.wakeInstData[wo + 5] = 1.25; out.wakeInstData[wo + 6] = 1.0; out.wakeInstData[wo + 7] = 0.78;
        wakeCount += 1;
      }
    } else if (gt.kind === 'oilrig' && rigCount < MAX_RIG_INSTANCES) {
      const off = rigCount * 12;
      out.rigInstData[off + 0] = gt.position[0]; out.rigInstData[off + 1] = drawY; out.rigInstData[off + 2] = gt.position[2]; out.rigInstData[off + 3] = gt.headingRad;
      out.rigInstData[off + 4] = 1; out.rigInstData[off + 5] = 1; out.rigInstData[off + 6] = 1; out.rigInstData[off + 7] = 2;
      out.rigInstData[off + 8] = sinkRoll * 0.7; out.rigInstData[off + 9] = sinkPitch; out.rigInstData[off + 10] = 0.28; out.rigInstData[off + 11] = hp;
      rigCount += 1;
    }
  }

  let nextGateOrder: number | null = null;
  for (const g of gates) {
    if (!g.cleared) {
      nextGateOrder = g.order;
      break;
    }
  }
  let gateCount = 0;
  for (const g of gates) {
    if (gateCount >= MAX_GATE_INSTANCES) break;
    const off = gateCount * 8;
    const rgb = getGateLinearColor(resolveGateRingState(g, nextGateOrder));
    out.gateInstData[off + 0] = g.position[0]; out.gateInstData[off + 1] = g.position[1]; out.gateInstData[off + 2] = g.position[2]; out.gateInstData[off + 3] = g.radiusMeters;
    out.gateInstData[off + 4] = rgb[0]; out.gateInstData[off + 5] = rgb[1]; out.gateInstData[off + 6] = rgb[2];
    out.gateInstData[off + 7] = g.yawRad;
    gateCount += 1;
  }

  return { carrierCount, ddgCount, rigCount, wakeCount, radarCount, gateCount };
}

export function getOrdnanceLocalOffsets(playerAirIdx: number): readonly [number, number, number, boolean][] {
  if (playerAirIdx === 2) {
    return [
      [-6.3, -0.62, 0.85, false],
      [6.3, -0.62, 0.85, false],
      [-4.6, -0.65, 0.85, true],
      [4.6, -0.65, 0.85, true],
    ];
  }
  if (playerAirIdx === 1) {
    return [
      [-5.0, -0.45, -0.1, false],
      [5.0, -0.45, -0.1, false],
      [-3.4, -0.48, 0.7, true],
      [3.4, -0.48, 0.7, true],
    ];
  }
  return [
    [-4.6, -0.52, 2.8, false],
    [4.6, -0.52, 2.8, false],
    [-3.2, -0.54, 1.5, true],
    [3.2, -0.54, 1.5, true],
  ];
}
