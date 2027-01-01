import type { QualityTier } from '../../shared/QualityTier';
import type { StateSnapshot, Vec3Tuple } from '../../shared/StateSnapshot';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { ShowcaseCameraDirective } from '../sim/homeShowcase';
import type { GroundTarget, SkyGate, TracerBolt } from '../sim/worldEvents';
import type { ParticlePool } from './particlePool';
import type { WingtipVortexPool } from './vfxBuffers';

export type { QualityTier } from '../../shared/QualityTier';
export type RendererBackend = 'webgpu' | 'webgl2' | 'canvas2d-fallback';
export type CameraViewMode = 'chase' | 'cockpit' | 'front' | 'target' | 'orbit' | 'crash';

export const GAMEPLAY_CAMERA_ORDER: readonly CameraViewMode[] = ['chase', 'cockpit', 'front', 'target'] as const;

export function nextGameplayCameraMode(current: CameraViewMode): CameraViewMode {
  const idx = GAMEPLAY_CAMERA_ORDER.indexOf(current);
  return GAMEPLAY_CAMERA_ORDER[(idx + 1) % GAMEPLAY_CAMERA_ORDER.length] ?? 'chase';
}

export function getCameraModeLabel(mode: CameraViewMode): string {
  switch (mode) {
    case 'cockpit': return 'COCKPIT';
    case 'front': return 'FRONT';
    case 'target': return 'LOCK';
    default: return 'CHASE';
  }
}

export interface ProjectedPoint {
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
}

export interface RenderFrameExtra {
  readonly gates: readonly SkyGate[];
  readonly groundTargets: readonly GroundTarget[];
  readonly tracers: readonly TracerBolt[];
  readonly particles: ParticlePool;
  readonly cameraMode: CameraViewMode;
  readonly screenShake: number;
  readonly liveryIndex: number;
  readonly aircraftIndex?: number | undefined;
  readonly lockedTargetPos: Vec3Tuple | null;
  readonly crashPos: Vec3Tuple | null;
  readonly crashTimerSec: number;
  readonly ammoMissiles?: number | undefined;
  readonly ammoAgm?: number | undefined;
  /** 0 = default Quick Play biome look; 1..6 = distinct Career Stage palette. */
  readonly stageStyleId?: number | undefined;
  /** Home-screen cinematic camera director state (strictly null/undefined during active gameplay). */
  readonly showcaseCamera?: ShowcaseCameraDirective | null | undefined;
  /** Optional obstacle-floor sampler for keeping Home cinematic camera clear of terrain/structures. */
  readonly sampleObstacleFloor?: ((x: number, z: number) => number) | undefined;
}

export interface ApexRenderer {
  readonly backend: 'webgpu' | 'webgl2';
  quality: QualityTier;
  lastIblBakeTod: number | null;
  /** True if GPU device/context was permanently lost and caller should fall back. */
  readonly contextLost?: boolean;
  projectWorld(pos: Vec3Tuple, width: number, height: number): ProjectedPoint;
  render(
    snapshot: StateSnapshot,
    terrainMeta: TerrainChunkMeta,
    vortexPools: readonly WingtipVortexPool[],
    extra: RenderFrameExtra,
    width: number,
    height: number,
  ): void;
  dispose(): void;
}
