import { QUALITY_TIER_BUDGETS, type QualityTier } from '../../shared/QualityTier';
import type { StateSnapshot, Vec3Tuple } from '../../shared/StateSnapshot';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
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
import { LIVERY_PRESETS, type GroundTarget, type SkyGate, type TracerBolt } from '../sim/worldEvents';
import { buildGeometryClipmapMesh, packTerrainFieldTexture } from './clipmapMesh';
import { bakeBrdfLut, bakeIblRadianceMipChain, shouldRebakeIbl } from './ibl';
import { projectDirectionToNdc, writeCameraRelativeViewProj, writeSunOrthoViewProj } from './mat4';
import type { ParticlePool } from './particlePool';
import {
  AIRCRAFT_VFX_ANCHORS,
  buildAlpineTreeMesh,
  buildBillboardQuad,
  buildBoulderMesh,
  buildCarrierMesh,
  buildDestroyerMesh,
  buildFighterJetMesh,
  buildOilRigMesh,
  buildRadarDishMesh,
  buildRingGateMesh,
  buildShipWakeMesh,
  buildStrike10Mesh,
  buildUnderwingMissileMesh,
  buildUnitBuildingBox,
  buildVfxConeMesh,
  buildViper47Mesh,
} from './sceneGeometry';
import entitiesAndVfxWgsl from './shaders/entitiesAndVfx.wgsl?raw';
import skyAndPostWgsl from './shaders/skyAndPost.wgsl?raw';
import terrainWgsl from './shaders/terrain.wgsl?raw';
import {
  bakeBuildingTexture,
  bakeJetSkinTexture,
  bakeRunwayTexture,
  bakeTerrainDetailTexture,
  bakeTerrainNormalTexture,
} from './textures';
import { WingtipVortexPool } from './vfxBuffers';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuBufferLike,
  type GpuCanvasContextLike,
  type GpuDeviceLike,
  type GpuTextureLike,
  type NavigatorGpuLike,
} from './webgpuTypes';

export type { QualityTier } from '../../shared/QualityTier';
export type CameraViewMode = 'chase' | 'cockpit' | 'target' | 'orbit' | 'crash';

function writeLookAtQuat(
  eye: Vec3Tuple,
  target: Vec3Tuple,
  upHint: readonly [number, number, number],
  out: MutableQuat,
): void {
  // RH Y-up camera looks along -Z, so local +Z points from target toward eye.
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

  // Rotation matrix columns: right(r), up(u), back(z) -> unit quaternion [x, y, z, w].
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

const SCENE_UNIFORM_BYTES = 256; // 64 floats (includes shadowViewProj + postParams)
const ENTITY_UNIFORM_BYTES = 80; // 20 floats (includes per-aircraft nozzleAnchor)
const SHADOW_MAP_SIZE = 2048;
const MAX_RENDER_ENTITIES = 18;
const MAX_TREE_INSTANCES = 5200;
const MAX_BOULDER_INSTANCES = 420;
const MAX_RADAR_INSTANCES = 16;
const MAX_ORDNANCE_SLOTS = 4;
const MAX_CLOUD_INSTANCES = 36;
const MAX_GATE_INSTANCES = 12;
const MAX_VORTEX_TRAILS = 4;
const MAX_CARRIER_INSTANCES = 4;
const MAX_DESTROYER_INSTANCES = 12;
const MAX_RIG_INSTANCES = 8;
const MAX_WAKE_INSTANCES = 16;

export interface ProjectedPoint {
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
}

function projectWorldPoint(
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

function buildBuildingInstances(
  manifest: WfcSeedManifest,
  terrainHeightAt: (x: number, z: number) => number,
): { readonly data: Float32Array; readonly count: number; readonly beacons: Vec3Tuple[] } {
  const rows: number[] = [];
  const beacons: Vec3Tuple[] = [];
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

/** Dense 5,200-tree Pacific Northwest / Alpine conifer forest carpeting the sunlit valley floor & slopes! */
function buildForestInstances(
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
    // Keep airbase plateau clear.
    if (Math.abs(wx - airbaseX) < 270 && Math.abs(wz - airbaseZ) < 270) continue;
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

function buildBoulderInstances(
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
    const h = terrainHeightAt(wx, wz);
    if (h < minH || h > maxH) continue;
    const scale = rng.range(4.5, 14.5);
    const shade = rng.range(0.68, 1.18);
    rows.push(wx, h - scale * 0.18, wz, scale, shade * 0.96, shade * 0.92, shade * 0.88, rng.range(0, Math.PI * 2));
  }
  return { data: new Float32Array(rows), count: rows.length / 8 };
}

function buildCloudInstances(seed: number): { readonly data: Float32Array; readonly count: number } {
  const rng = createSeededRng(seed ^ 0x77c0de);
  const rows: number[] = [];
  for (let i = 0; i < MAX_CLOUD_INSTANCES; i++) {
    rows.push(rng.range(-3200, 3200), rng.range(920, 1450), rng.range(-3400, 1600), rng.range(115, 250), 1, 1, 1, rng.range(0, 1));
  }
  return { data: new Float32Array(rows), count: rows.length / 8 };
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
  readonly stallActive: boolean;
  readonly crashPos: Vec3Tuple | null;
  readonly crashTimerSec: number;
  readonly ammoMissiles?: number | undefined;
  readonly ammoAgm?: number | undefined;
}

export interface ApexWebGpuRenderer {
  readonly backend: 'webgpu';
  quality: QualityTier;
  lastIblBakeTod: number | null;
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

export async function tryCreateApexWebGpuRenderer(
  canvas: HTMLCanvasElement,
  initialHeights: Float32Array,
  initialSize: number,
  initialMeta: TerrainChunkMeta,
  initialManifest: WfcSeedManifest,
  terrainHeightAt: (x: number, z: number) => number,
): Promise<ApexWebGpuRenderer | null> {
  const gpu = (navigator as unknown as { gpu?: NavigatorGpuLike }).gpu;
  if (!gpu) return null;

  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    device.addEventListener?.('uncapturederror', (ev) => {
      console.error('WEBGPU_UNCAPTURED:', ev.error?.message ?? 'unknown');
    });

    const ctx = canvas.getContext('webgpu') as unknown as GpuCanvasContextLike | null;
    if (!ctx) return null;
    const swapFormat = gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format: swapFormat, alphaMode: 'opaque' });

    const createBufferWith = (data: ArrayBufferView, usage: number, label: string): GpuBufferLike => {
      const byteSize = Math.max(16, Math.ceil(data.byteLength / 4) * 4);
      const buf = device.createBuffer({ label, size: byteSize, usage: usage | GPU_BUFFER_USAGE.COPY_DST });
      device.queue.writeBuffer(buf, 0, data);
      return buf;
    };
    const uploadRgba8Tex = (bytes: Uint8Array, size: number, label: string): GpuTextureLike => {
      const tex = device.createTexture({ label, size: { width: size, height: size }, format: 'rgba8unorm', usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST });
      device.queue.writeTexture({ texture: tex }, bytes, { bytesPerRow: size * 4 }, { width: size, height: size });
      return tex;
    };

    const sceneUniformBuf = device.createBuffer({ label: 'scene-u', size: SCENE_UNIFORM_BYTES, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST });
    const entityUniformBufs: GpuBufferLike[] = [];
    const plumeRightUniformBufs: GpuBufferLike[] = [];
    for (let i = 0; i < MAX_RENDER_ENTITIES; i++) {
      entityUniformBufs.push(device.createBuffer({ label: `eu-${i}`, size: ENTITY_UNIFORM_BYTES, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST }));
      plumeRightUniformBufs.push(device.createBuffer({ label: `epr-${i}`, size: ENTITY_UNIFORM_BYTES, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST }));
    }

    const linSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    const envSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge' });
    const clampSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

    const detailTex = uploadRgba8Tex(bakeTerrainDetailTexture(512), 512, 'terrain-detail');
    const terrainNormalTex = uploadRgba8Tex(bakeTerrainNormalTexture(512), 512, 'terrain-normal');
    const jetSkinTex = uploadRgba8Tex(bakeJetSkinTexture(512), 512, 'jet-skin');
    const buildingTex = uploadRgba8Tex(bakeBuildingTexture(512), 512, 'building-tex');
    const runwayTex = uploadRgba8Tex(bakeRunwayTexture(512), 512, 'runway-tex');
    const brdfTex = uploadRgba8Tex(bakeBrdfLut(64, 24), 64, 'brdf-lut');

    const envW = 128; const envH = 64; const envMips = 5;
    const envTex = device.createTexture({
      label: 'ibl-env',
      size: { width: envW, height: envH },
      format: 'rgba8unorm',
      mipLevelCount: envMips,
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    });

    // Real 2048x2048 Directional Sun Shadow Map!
    const shadowTex = device.createTexture({
      label: 'sun-shadow-map',
      size: { width: SHADOW_MAP_SIZE, height: SHADOW_MAP_SIZE },
      format: 'depth32float',
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    const shadowView = shadowTex.createView();

    const extent0 = Math.max(initialMeta.bounds.maxMeters[0] - initialMeta.bounds.minMeters[0], 1);
    const packedTerrain = packTerrainFieldTexture(initialHeights, initialSize, extent0);
    const terrainTex = device.createTexture({ label: 'terrain-field', size: { width: initialSize, height: initialSize }, format: 'rgba32float', usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST });
    device.queue.writeTexture({ texture: terrainTex }, packedTerrain, { bytesPerRow: initialSize * 16 }, { width: initialSize, height: initialSize });

    const clipMesh = buildGeometryClipmapMesh(4, 60, 26);
    const clipVB = createBufferWith(clipMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'clip-vb');
    const clipIB = createBufferWith(clipMesh.indices, GPU_BUFFER_USAGE.INDEX, 'clip-ib');

    const jetMeshes = [buildFighterJetMesh(), buildViper47Mesh(), buildStrike10Mesh()];
    const jetVBs = jetMeshes.map((jm, idx) => createBufferWith(jm.vertices, GPU_BUFFER_USAGE.VERTEX, `jet-vb-${idx}`));
    const jetIBs = jetMeshes.map((jm, idx) => createBufferWith(jm.indices, GPU_BUFFER_USAGE.INDEX, `jet-ib-${idx}`));

    const bldgMesh = buildUnitBuildingBox();
    const bldgVB = createBufferWith(bldgMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'bldg-vb');
    const bldgIB = createBufferWith(bldgMesh.indices, GPU_BUFFER_USAGE.INDEX, 'bldg-ib');
    const initBldg = buildBuildingInstances(initialManifest, terrainHeightAt);
    const bldgInstBuf = createBufferWith(initBldg.data.byteLength > 0 ? initBldg.data : new Float32Array(12), GPU_BUFFER_USAGE.VERTEX, 'bldg-inst');

    const treeMesh = buildAlpineTreeMesh();
    const treeVB = createBufferWith(treeMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'tree-vb');
    const treeIB = createBufferWith(treeMesh.indices, GPU_BUFFER_USAGE.INDEX, 'tree-ib');
    const forest = buildForestInstances(
      initialMeta.seed,
      initialManifest.worldOriginMeters[0],
      initialManifest.worldOriginMeters[2],
      initialMeta.waterLevelMeters,
      terrainHeightAt,
    );
    const treeInstBuf = createBufferWith(forest.data.byteLength > 0 ? forest.data : new Float32Array(8), GPU_BUFFER_USAGE.VERTEX, 'tree-inst');

    const carrierMesh = buildCarrierMesh();
    const carrierVB = createBufferWith(carrierMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'carrier-vb');
    const carrierIB = createBufferWith(carrierMesh.indices, GPU_BUFFER_USAGE.INDEX, 'carrier-ib');
    const carrierInstData = new Float32Array(MAX_CARRIER_INSTANCES * 12);
    const carrierInstBuf = device.createBuffer({ label: 'carrier-inst', size: carrierInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const ddgMesh = buildDestroyerMesh();
    const ddgVB = createBufferWith(ddgMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'ddg-vb');
    const ddgIB = createBufferWith(ddgMesh.indices, GPU_BUFFER_USAGE.INDEX, 'ddg-ib');
    const ddgInstData = new Float32Array(MAX_DESTROYER_INSTANCES * 12);
    const ddgInstBuf = device.createBuffer({ label: 'ddg-inst', size: ddgInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const rigMesh = buildOilRigMesh();
    const rigVB = createBufferWith(rigMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'rig-vb');
    const rigIB = createBufferWith(rigMesh.indices, GPU_BUFFER_USAGE.INDEX, 'rig-ib');
    const rigInstData = new Float32Array(MAX_RIG_INSTANCES * 12);
    const rigInstBuf = device.createBuffer({ label: 'rig-inst', size: rigInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const ordnanceUniformBufs: GpuBufferLike[] = [];
    for (let i = 0; i < MAX_ORDNANCE_SLOTS; i++) {
      ordnanceUniformBufs.push(device.createBuffer({ label: `ord-${i}`, size: ENTITY_UNIFORM_BYTES, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST }));
    }

    const boulderMesh = buildBoulderMesh();
    const boulderVB = createBufferWith(boulderMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'boulder-vb');
    const boulderIB = createBufferWith(boulderMesh.indices, GPU_BUFFER_USAGE.INDEX, 'boulder-ib');
    const boulders = buildBoulderInstances(
      initialMeta.seed,
      initialManifest.worldOriginMeters[0],
      initialManifest.worldOriginMeters[2],
      initialMeta.waterLevelMeters,
      terrainHeightAt,
    );
    const boulderInstBuf = createBufferWith(boulders.data.byteLength > 0 ? boulders.data : new Float32Array(8), GPU_BUFFER_USAGE.VERTEX, 'boulder-inst');

    const radarMesh = buildRadarDishMesh();
    const radarVB = createBufferWith(radarMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'radar-vb');
    const radarIB = createBufferWith(radarMesh.indices, GPU_BUFFER_USAGE.INDEX, 'radar-ib');
    const radarInstData = new Float32Array(MAX_RADAR_INSTANCES * 12);
    const radarInstBuf = device.createBuffer({ label: 'radar-inst', size: radarInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const ordMesh = buildUnderwingMissileMesh();
    const ordVB = createBufferWith(ordMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'ord-vb');
    const ordIB = createBufferWith(ordMesh.indices, GPU_BUFFER_USAGE.INDEX, 'ord-ib');

    const wakeMesh = buildShipWakeMesh();
    const wakeVB = createBufferWith(wakeMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'wake-vb');
    const wakeIB = createBufferWith(wakeMesh.indices, GPU_BUFFER_USAGE.INDEX, 'wake-ib');
    const wakeInstData = new Float32Array(MAX_WAKE_INSTANCES * 8);
    const wakeInstBuf = device.createBuffer({ label: 'wake-inst', size: wakeInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const cloudMesh = buildBillboardQuad();
    const cloudVB = createBufferWith(cloudMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'cloud-vb');
    const cloudIB = createBufferWith(cloudMesh.indices, GPU_BUFFER_USAGE.INDEX, 'cloud-ib');
    const clouds = buildCloudInstances(initialMeta.seed);
    const cloudInstBuf = createBufferWith(clouds.data, GPU_BUFFER_USAGE.VERTEX, 'cloud-inst');

    const gateMesh = buildRingGateMesh(24, 0.065);
    const gateVB = createBufferWith(gateMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'gate-vb');
    const gateIB = createBufferWith(gateMesh.indices, GPU_BUFFER_USAGE.INDEX, 'gate-ib');
    const gateInstData = new Float32Array(MAX_GATE_INSTANCES * 8);
    const gateInstBuf = device.createBuffer({ label: 'gate-inst', size: gateInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const quadMesh = buildBillboardQuad();
    const quadVB = createBufferWith(quadMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'quad-vb');
    const quadIB = createBufferWith(quadMesh.indices, GPU_BUFFER_USAGE.INDEX, 'quad-ib');
    const partInstBuf = device.createBuffer({ label: 'part-inst', size: 640 * 8 * 4, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const plumeMesh = buildVfxConeMesh(20, 0, 1, 1.0, 0.08);
    const plumeVB = createBufferWith(plumeMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'plume-vb');
    const plumeIB = createBufferWith(plumeMesh.indices, GPU_BUFFER_USAGE.INDEX, 'plume-ib');

    const vaporMesh = buildVfxConeMesh(24, 0, 1, 0.25, 1.0);
    const vaporVB = createBufferWith(vaporMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'vapor-vb');
    const vaporIB = createBufferWith(vaporMesh.indices, GPU_BUFFER_USAGE.INDEX, 'vapor-ib');

    const vortexVBs: GpuBufferLike[] = [];
    for (let i = 0; i < MAX_VORTEX_TRAILS; i++) {
      vortexVBs.push(device.createBuffer({ label: `vortex-vb-${i}`, size: 2 * 84 * 6 * 6 * 4, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST }));
    }

    const skyPostMod = device.createShaderModule({ label: 'sky-post', code: skyAndPostWgsl });
    const terrainMod = device.createShaderModule({ label: 'terrain', code: terrainWgsl });
    const entMod = device.createShaderModule({ label: 'ent-vfx', code: entitiesAndVfxWgsl });

    const HDR_FORMAT = 'rgba16float';
    const DEPTH_FORMAT = 'depth24plus';

    const meshLayout = {
      arrayStride: 9 * 4,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x2' },
        { shaderLocation: 3, offset: 32, format: 'float32' },
      ],
    };
    const instSimpleLayout = {
      arrayStride: 8 * 4, stepMode: 'instance',
      attributes: [
        { shaderLocation: 4, offset: 0, format: 'float32x4' },
        { shaderLocation: 5, offset: 16, format: 'float32x4' },
      ],
    };
    const alphaBlend = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };
    const addBlend = {
      color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    };

    // Depth-only shadow pipelines!
    const terrainShadowPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: terrainMod, entryPoint: 'vsShadow', buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    const bldgShadowPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: entMod, entryPoint: 'vsBuildingShadow',
        buffers: [meshLayout, { arrayStride: 12 * 4, stepMode: 'instance', attributes: [{ shaderLocation: 4, offset: 0, format: 'float32x4' }, { shaderLocation: 5, offset: 16, format: 'float32x4' }, { shaderLocation: 6, offset: 32, format: 'float32x4' }] }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });

    const skyPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: skyPostMod, entryPoint: 'vsFullscreen' },
      fragment: { module: skyPostMod, entryPoint: 'fsSkyHdr', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'always' },
    });
    const terrainPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: terrainMod, entryPoint: 'vsMain', buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }] },
      fragment: { module: terrainMod, entryPoint: 'fsMain', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });
    const jetPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsJet', buffers: [meshLayout] },
      fragment: { module: entMod, entryPoint: 'fsJet', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });
    const bldgPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: entMod, entryPoint: 'vsBuilding',
        buffers: [meshLayout, { arrayStride: 12 * 4, stepMode: 'instance', attributes: [{ shaderLocation: 4, offset: 0, format: 'float32x4' }, { shaderLocation: 5, offset: 16, format: 'float32x4' }, { shaderLocation: 6, offset: 32, format: 'float32x4' }] }],
      },
      fragment: { module: entMod, entryPoint: 'fsBuilding', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });
    const shipPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: entMod, entryPoint: 'vsShip',
        buffers: [meshLayout, { arrayStride: 12 * 4, stepMode: 'instance', attributes: [{ shaderLocation: 4, offset: 0, format: 'float32x4' }, { shaderLocation: 5, offset: 16, format: 'float32x4' }, { shaderLocation: 6, offset: 32, format: 'float32x4' }] }],
      },
      fragment: { module: entMod, entryPoint: 'fsShip', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });
    const wakePipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsWake', buffers: [meshLayout, instSimpleLayout] },
      fragment: { module: entMod, entryPoint: 'fsWake', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });
    const treePipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsTree', buffers: [meshLayout, instSimpleLayout] },
      fragment: { module: entMod, entryPoint: 'fsTree', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });
    const boulderPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsTree', buffers: [meshLayout, instSimpleLayout] },
      fragment: { module: entMod, entryPoint: 'fsBoulder', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });
    const cloudPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsCloud', buffers: [meshLayout, instSimpleLayout] },
      fragment: { module: entMod, entryPoint: 'fsCloud', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });
    const gatePipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsGate', buffers: [meshLayout, instSimpleLayout] },
      fragment: { module: entMod, entryPoint: 'fsGate', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });
    const partPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsParticle', buffers: [meshLayout, instSimpleLayout] },
      fragment: { module: entMod, entryPoint: 'fsParticle', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });
    const shockPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsShockDiamonds', buffers: [meshLayout] },
      fragment: { module: entMod, entryPoint: 'fsShockDiamonds', targets: [{ format: HDR_FORMAT, blend: addBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });
    const vaporPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsVaporCone', buffers: [meshLayout] },
      fragment: { module: entMod, entryPoint: 'fsVaporCone', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });
    const vortexPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entMod, entryPoint: 'vsVortex', buffers: [{ arrayStride: 6 * 4, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32' }, { shaderLocation: 2, offset: 16, format: 'float32x2' }] }] },
      fragment: { module: entMod, entryPoint: 'fsVortex', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });
    const postPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: skyPostMod, entryPoint: 'vsFullscreen' },
      fragment: { module: skyPostMod, entryPoint: 'fsCompositePost', targets: [{ format: swapFormat }] },
      primitive: { topology: 'triangle-list' },
    });

    const uOnlyBG = (p: { getBindGroupLayout(i: number): unknown }) =>
      device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: sceneUniformBuf } }] });

    const terrainShadowBG = device.createBindGroup({
      layout: terrainShadowPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sceneUniformBuf } },
        { binding: 1, resource: terrainTex.createView() },
      ],
    });
    const bldgShadowBG = uOnlyBG(bldgShadowPipe);
    const skyBG = uOnlyBG(skyPipe);
    const terrainBG = device.createBindGroup({
      layout: terrainPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sceneUniformBuf } },
        { binding: 1, resource: terrainTex.createView() },
        { binding: 2, resource: terrainNormalTex.createView() },
        { binding: 3, resource: envSampler },
        { binding: 4, resource: detailTex.createView() },
        { binding: 5, resource: shadowView },
      ],
    });
    const jetBG0 = device.createBindGroup({
      layout: jetPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sceneUniformBuf } },
        { binding: 1, resource: envTex.createView() },
        { binding: 2, resource: brdfTex.createView() },
        { binding: 3, resource: linSampler },
        { binding: 4, resource: jetSkinTex.createView() },
      ],
    });
    const bldgBG0 = device.createBindGroup({
      layout: bldgPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sceneUniformBuf } },
        { binding: 1, resource: envTex.createView() },
        { binding: 3, resource: linSampler },
        { binding: 4, resource: buildingTex.createView() },
        { binding: 5, resource: runwayTex.createView() },
        { binding: 6, resource: shadowView },
      ],
    });
    const shipBG0 = device.createBindGroup({
      layout: shipPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sceneUniformBuf } },
        { binding: 1, resource: envTex.createView() },
        { binding: 3, resource: linSampler },
        { binding: 4, resource: buildingTex.createView() },
        { binding: 5, resource: runwayTex.createView() },
        { binding: 6, resource: shadowView },
      ],
    });
    const wakeBG0 = uOnlyBG(wakePipe);
    const treeBG0 = device.createBindGroup({
      layout: treePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sceneUniformBuf } },
        { binding: 6, resource: shadowView },
      ],
    });
    const boulderBG0 = device.createBindGroup({
      layout: boulderPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sceneUniformBuf } },
        { binding: 6, resource: shadowView },
      ],
    });
    const ordBG1 = ordnanceUniformBufs.map((buf) => device.createBindGroup({ layout: jetPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: buf } }] }));
    const cloudBG0 = uOnlyBG(cloudPipe);
    const gateBG0 = uOnlyBG(gatePipe);
    const partBG0 = uOnlyBG(partPipe);
    const shockBG0 = uOnlyBG(shockPipe);
    const vaporBG0 = uOnlyBG(vaporPipe);
    const vortexBG0 = uOnlyBG(vortexPipe);

    const jetBG1 = entityUniformBufs.map((buf) => device.createBindGroup({ layout: jetPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: buf } }] }));
    const shockBG1L = entityUniformBufs.map((buf) => device.createBindGroup({ layout: shockPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: buf } }] }));
    const shockBG1R = plumeRightUniformBufs.map((buf) => device.createBindGroup({ layout: shockPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: buf } }] }));
    const vaporBG1 = entityUniformBufs.map((buf) => device.createBindGroup({ layout: vaporPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: buf } }] }));

    let targetW = 0; let targetH = 0;
    let hdrTex: GpuTextureLike | null = null;
    let depthTex: GpuTextureLike | null = null;
    let postBG: unknown = null;

    const ensureTargets = (w: number, h: number) => {
      if (targetW === w && targetH === h && hdrTex && depthTex) return;
      hdrTex?.destroy(); depthTex?.destroy();
      targetW = w; targetH = h;
      hdrTex = device.createTexture({ label: 'hdr', size: { width: w, height: h }, format: HDR_FORMAT, usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING });
      depthTex = device.createTexture({ label: 'depth', size: { width: w, height: h }, format: DEPTH_FORMAT, usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING });
      postBG = device.createBindGroup({
        layout: postPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: sceneUniformBuf } },
          { binding: 1, resource: hdrTex.createView() },
          { binding: 2, resource: clampSampler },
          { binding: 3, resource: depthTex.createView() },
        ],
      });
    };

    const sceneData = new Float32Array(64);
    const entData = new Float32Array(20);
    let lastIblBakeIsOcean: boolean | null = null;
    const camQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    const camRenderQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    const lastCamPos: MutableVec3 = { x: 0, y: 315, z: 650 };
    const camSmoothedQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    const camTargetQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    const camPitchDown: MutableQuat = { x: Math.sin(-0.08 * 0.5), y: 0, z: 0, w: Math.cos(-0.08 * 0.5) };
    let smoothDistBack = 21.5;
    let smoothFovDeg = 60;
    let camInitialized = false;
    const tmpRight: MutableVec3 = { x: 1, y: 0, z: 0 };
    const tmpBack: MutableVec3 = { x: 0, y: 0, z: 1 };
    const tmpUp: MutableVec3 = { x: 0, y: 1, z: 0 };

    const renderer: ApexWebGpuRenderer = {
      backend: 'webgpu',
      quality: 'cinema',
      lastIblBakeTod: null,
      projectWorld(pos, width, height) {
        return projectWorldPoint(pos, [lastCamPos.x, lastCamPos.y, lastCamPos.z], sceneData, width, height);
      },
      render(snapshot, terrainMeta, vortexPools, extra, width, height) {
        const player = snapshot.entities[0];
        if (!player) return;

        ensureTargets(width, height);
        if (!hdrTex || !depthTex || !postBG) return;

        const isOceanScene = Boolean(terrainMeta.hasWater);
        if (lastIblBakeIsOcean !== isOceanScene || shouldRebakeIbl(renderer.lastIblBakeTod, snapshot.atmosphere.timeOfDayHours, 0.08)) {
          const mips = bakeIblRadianceMipChain(snapshot.atmosphere, envW, envH, envMips, isOceanScene);
          for (let m = 0; m < mips.length; m++) {
            const lvl = mips[m];
            if (!lvl) continue;
            device.queue.writeTexture(
              { texture: envTex, mipLevel: m },
              lvl.rgba8,
              { bytesPerRow: lvl.width * 4 },
              { width: lvl.width, height: lvl.height },
            );
          }
          renderer.lastIblBakeTod = snapshot.atmosphere.timeOfDayHours;
          lastIblBakeIsOcean = isOceanScene;
        }

        let camWorldPos: Vec3Tuple;
        let renderQT: [number, number, number, number];
        const speedMps = Math.hypot(player.velocityMps[0], player.velocityMps[1], player.velocityMps[2]);
        let desiredFovDeg = 60;

        if (extra.cameraMode === 'crash' && extra.crashPos) {
          // Dramatic orbiting Death / Crash Cam circling the blazing wreckage!
          const ang = extra.crashTimerSec * 0.42 + 0.5;
          const rad = 52 + Math.min(28, extra.crashTimerSec * 8);
          camWorldPos = [
            extra.crashPos[0] + Math.sin(ang) * rad,
            extra.crashPos[1] + 24 + Math.min(18, extra.crashTimerSec * 4),
            extra.crashPos[2] + Math.cos(ang) * rad,
          ];
          writeLookAtQuat(camWorldPos, [extra.crashPos[0], extra.crashPos[1] + 6, extra.crashPos[2]], [0, 1, 0], camTargetQuat);
          renderQT = [camTargetQuat.x, camTargetQuat.y, camTargetQuat.z, camTargetQuat.w];
          desiredFovDeg = 58;
          camInitialized = false;
        } else if (extra.cameraMode === 'orbit') {
          // Title Screen hero flyover camera framed cleanly down the battle arena.
          camWorldPos = [player.positionMeters[0] - 8.5, player.positionMeters[1] + 2.4, player.positionMeters[2] + 25];
          const yaw = Math.atan2(-8.5, 25) * 0.5;
          const pitch = -0.10;
          const cy = Math.cos(yaw * 0.5); const sy = Math.sin(yaw * 0.5);
          const cp = Math.cos(pitch * 0.5); const sp = Math.sin(pitch * 0.5);
          renderQT = [cy * sp, sy * cp, -sy * sp, cy * cp];
          desiredFovDeg = 60;
          camInitialized = false;
        } else if (extra.cameraMode === 'cockpit') {
          renderQT = [player.orientationQuat[0], player.orientationQuat[1], player.orientationQuat[2], player.orientationQuat[3]];
          quatRotateVec3Into(renderQT, 0, 1.55, -2.0, tmpUp);
          camWorldPos = [player.positionMeters[0] + tmpUp.x, player.positionMeters[1] + tmpUp.y, player.positionMeters[2] + tmpUp.z];
          desiredFovDeg = clamp(62 + (speedMps - 180) * 0.048 + (player.vfx.afterburner ? 3.5 : 0), 60, 78);
          camInitialized = false;
        } else if (extra.cameraMode === 'target' && extra.lockedTargetPos) {
          // Ace Combat-style Target Tracking Camera!
          camQuat.x = player.orientationQuat[0]; camQuat.y = player.orientationQuat[1];
          camQuat.z = player.orientationQuat[2]; camQuat.w = player.orientationQuat[3];
          quatRotateVec3Into([camQuat.x, camQuat.y, camQuat.z, camQuat.w], 0, 0, 1, tmpBack);
          quatRotateVec3Into([camQuat.x, camQuat.y, camQuat.z, camQuat.w], 0, 1, 0, tmpUp);
          // Target Track Camera anchored relative to player (ZERO runaway world-position lag!)
          const desiredEye: Vec3Tuple = [
            player.positionMeters[0] + tmpBack.x * 22 + tmpUp.x * 5.6,
            player.positionMeters[1] + tmpBack.y * 22 + tmpUp.y * 5.6,
            player.positionMeters[2] + tmpBack.z * 22 + tmpUp.z * 5.6,
          ];
          writeLookAtQuat(desiredEye, extra.lockedTargetPos, [tmpUp.x, tmpUp.y, tmpUp.z], camTargetQuat);
          if (!camInitialized) {
            camSmoothedQuat.x = camTargetQuat.x; camSmoothedQuat.y = camTargetQuat.y; camSmoothedQuat.z = camTargetQuat.z; camSmoothedQuat.w = camTargetQuat.w;
            camInitialized = true;
          } else {
            quatSlerpInto([camSmoothedQuat.x, camSmoothedQuat.y, camSmoothedQuat.z, camSmoothedQuat.w], [camTargetQuat.x, camTargetQuat.y, camTargetQuat.z, camTargetQuat.w], 0.22, camSmoothedQuat);
          }
          camWorldPos = desiredEye;
          renderQT = [camSmoothedQuat.x, camSmoothedQuat.y, camSmoothedQuat.z, camSmoothedQuat.w];
          desiredFovDeg = 60;
        } else {
          // Researched Ace Combat / Sky Fighter 3D Spring-Arm Chase Camera:
          // Anchored to aircraft-relative offset (ZERO framerate-dependent runaway distance lag!)
          // while smoothly SLERPing attitude & subtle pullback kick under afterburner + speed-scaled FOV!
          camQuat.x = player.orientationQuat[0];
          camQuat.y = player.orientationQuat[1];
          camQuat.z = player.orientationQuat[2];
          camQuat.w = player.orientationQuat[3];
          quatMultiplyInto(camQuat, camPitchDown, camRenderQuat);
          const camQT: [number, number, number, number] = [camQuat.x, camQuat.y, camQuat.z, camQuat.w];
          quatRotateVec3Into(camQT, 0, 0, 1, tmpBack);
          quatRotateVec3Into(camQT, 0, 1, 0, tmpUp);
          quatRotateVec3Into(camQT, 1, 0, 0, tmpRight);
          // Smooth local pullback kick (bounded 20.5..26.8m at ANY framerate!) selling thrust rush.
          const targetDistBack = 20.8 + clamp((speedMps - 220) * 0.022, -0.8, 4.4) + (player.vfx.afterburner ? 1.6 : 0);
          smoothDistBack += (targetDistBack - smoothDistBack) * 0.14;
          const desiredEye: Vec3Tuple = [
            player.positionMeters[0] + tmpBack.x * smoothDistBack + tmpUp.x * 5.2,
            player.positionMeters[1] + tmpBack.y * smoothDistBack + tmpUp.y * 5.2,
            player.positionMeters[2] + tmpBack.z * smoothDistBack + tmpUp.z * 5.2,
          ];
          if (!camInitialized) {
            camSmoothedQuat.x = camRenderQuat.x; camSmoothedQuat.y = camRenderQuat.y; camSmoothedQuat.z = camRenderQuat.z; camSmoothedQuat.w = camRenderQuat.w;
            camInitialized = true;
          } else {
            quatSlerpInto([camSmoothedQuat.x, camSmoothedQuat.y, camSmoothedQuat.z, camSmoothedQuat.w], [camRenderQuat.x, camRenderQuat.y, camRenderQuat.z, camRenderQuat.w], 0.28, camSmoothedQuat);
          }
          // Aerodynamic buffet during stall/crash, plus subtle high-speed afterburner air-rush vibration.
          const abShake = player.vfx.afterburner && speedMps > 240 ? 0.055 : 0;
          const buffet = extra.stallActive ? 0.24 : extra.screenShake > 0.45 ? 0.18 : abShake;
          const bx = buffet > 0 ? Math.sin(snapshot.simTimeSec * 61.3) * buffet : 0;
          const by = buffet > 0 ? Math.cos(snapshot.simTimeSec * 73.7) * buffet : 0;
          camWorldPos = [desiredEye[0] + bx, desiredEye[1] + by, desiredEye[2]];
          renderQT = [camSmoothedQuat.x, camSmoothedQuat.y, camSmoothedQuat.z, camSmoothedQuat.w];
          // Dynamic Sense-of-Speed FOV stretch (peripheral flow accelerates visually without rushing sim physics!).
          desiredFovDeg = clamp(61 + (speedMps - 180) * 0.068 + (player.vfx.afterburner ? 5.5 : 0), 59, 84);
        }

        smoothFovDeg += (desiredFovDeg - smoothFovDeg) * 0.12;
        lastCamPos.x = camWorldPos[0]; lastCamPos.y = camWorldPos[1]; lastCamPos.z = camWorldPos[2];
        const aspect = width / Math.max(1, height);

        writeCameraRelativeViewProj(renderQT, (smoothFovDeg * Math.PI) / 180, aspect, 0.5, 48000, sceneData, 0);
        writeSunOrthoViewProj(snapshot.atmosphere.sunDirection, 2100, 100, 5600, sceneData, 16);
        const sunNdc = projectDirectionToNdc(snapshot.atmosphere.sunDirection, sceneData);
        const qCfg = QUALITY_TIER_BUDGETS[renderer.quality];

        sceneData[32] = camWorldPos[0]; sceneData[33] = camWorldPos[1]; sceneData[34] = camWorldPos[2]; sceneData[35] = snapshot.simTimeSec;
        sceneData[36] = snapshot.atmosphere.sunDirection[0]; sceneData[37] = snapshot.atmosphere.sunDirection[1]; sceneData[38] = snapshot.atmosphere.sunDirection[2]; sceneData[39] = snapshot.atmosphere.timeOfDayHours;
        sceneData[40] = snapshot.atmosphere.turbidity; sceneData[41] = snapshot.atmosphere.humidity; sceneData[42] = aspect; sceneData[43] = qCfg.shaftSteps;
        sceneData[44] = renderQT[0]; sceneData[45] = renderQT[1]; sceneData[46] = renderQT[2]; sceneData[47] = renderQT[3];
        const tExtent = Math.max(terrainMeta.bounds.maxMeters[0] - terrainMeta.bounds.minMeters[0], 1);
        sceneData[48] = terrainMeta.bounds.minMeters[0]; sceneData[49] = terrainMeta.bounds.minMeters[2]; sceneData[50] = tExtent; sceneData[51] = initialSize;
        sceneData[52] = sunNdc[0]; sceneData[53] = sunNdc[1]; sceneData[54] = sunNdc[2]; sceneData[55] = terrainMeta.hasWater ? 0.78 : 1.08;
        sceneData[56] = qCfg.ringCount; sceneData[57] = clipMesh.gridN; sceneData[58] = 26; sceneData[59] = terrainMeta.waterLevelMeters ?? -999;
        sceneData[60] = qCfg.bloomEnabled ? 1 : 0; sceneData[61] = 0.44; sceneData[62] = isOceanScene ? 1 : 0; sceneData[63] = renderer.quality === 'portal-fast' ? 0 : 1;
        device.queue.writeBuffer(sceneUniformBuf, 0, sceneData);

        let carrierCount = 0;
        let ddgCount = 0;
        let rigCount = 0;
        let wakeCount = 0;
        let radarCount = 0;
        for (const gt of extra.groundTargets) {
          const hp = Math.max(0, gt.health / Math.max(1, gt.maxHealth));
          if (gt.kind === 'carrier' && carrierCount < MAX_CARRIER_INSTANCES) {
            const off = carrierCount * 12;
            carrierInstData[off + 0] = gt.position[0]; carrierInstData[off + 1] = gt.position[1]; carrierInstData[off + 2] = gt.position[2]; carrierInstData[off + 3] = gt.headingRad;
            carrierInstData[off + 4] = 1; carrierInstData[off + 5] = 1; carrierInstData[off + 6] = 1; carrierInstData[off + 7] = 0;
            carrierInstData[off + 8] = 0.28; carrierInstData[off + 9] = 0.31; carrierInstData[off + 10] = 0.36; carrierInstData[off + 11] = hp;
            carrierCount += 1;
            if (radarCount < MAX_RADAR_INSTANCES) {
              const c = Math.cos(gt.headingRad); const s = Math.sin(gt.headingRad);
              const mx = 22.5 * c + (-1.0) * s; const mz = -22.5 * s + (-1.0) * c;
              const ro = radarCount * 12;
              radarInstData[ro + 0] = gt.position[0] + mx; radarInstData[ro + 1] = gt.position[1] + 57.5; radarInstData[ro + 2] = gt.position[2] + mz; radarInstData[ro + 3] = gt.headingRad + snapshot.simTimeSec * 2.1;
              radarInstData[ro + 4] = 1.25; radarInstData[ro + 5] = 1.1; radarInstData[ro + 6] = 1.1; radarInstData[ro + 7] = 0;
              radarInstData[ro + 8] = 0.65; radarInstData[ro + 9] = 0.68; radarInstData[ro + 10] = 0.72; radarInstData[ro + 11] = hp;
              radarCount += 1;
            }
            if (wakeCount < MAX_WAKE_INSTANCES && gt.speedMps > 0.5) {
              const wo = wakeCount * 8;
              wakeInstData[wo + 0] = gt.position[0]; wakeInstData[wo + 1] = gt.position[1]; wakeInstData[wo + 2] = gt.position[2]; wakeInstData[wo + 3] = gt.headingRad;
              wakeInstData[wo + 4] = 1.45; wakeInstData[wo + 5] = 1.5; wakeInstData[wo + 6] = 1.0; wakeInstData[wo + 7] = 0.85;
              wakeCount += 1;
            }
          } else if (gt.kind === 'destroyer' && ddgCount < MAX_DESTROYER_INSTANCES) {
            const off = ddgCount * 12;
            ddgInstData[off + 0] = gt.position[0]; ddgInstData[off + 1] = gt.position[1]; ddgInstData[off + 2] = gt.position[2]; ddgInstData[off + 3] = gt.headingRad;
            ddgInstData[off + 4] = 1; ddgInstData[off + 5] = 1; ddgInstData[off + 6] = 1; ddgInstData[off + 7] = 1;
            ddgInstData[off + 8] = 0.32; ddgInstData[off + 9] = 0.36; ddgInstData[off + 10] = 0.41; ddgInstData[off + 11] = hp;
            ddgCount += 1;
            if (radarCount < MAX_RADAR_INSTANCES) {
              const c = Math.cos(gt.headingRad); const s = Math.sin(gt.headingRad);
              const mz = -7.5 * c; const mx = -7.5 * s;
              const ro = radarCount * 12;
              radarInstData[ro + 0] = gt.position[0] + mx; radarInstData[ro + 1] = gt.position[1] + 42.2; radarInstData[ro + 2] = gt.position[2] + mz; radarInstData[ro + 3] = gt.headingRad + snapshot.simTimeSec * 2.6 + ddgCount;
              radarInstData[ro + 4] = 0.9; radarInstData[ro + 5] = 0.9; radarInstData[ro + 6] = 0.9; radarInstData[ro + 7] = 0;
              radarInstData[ro + 8] = 0.65; radarInstData[ro + 9] = 0.68; radarInstData[ro + 10] = 0.72; radarInstData[ro + 11] = hp;
              radarCount += 1;
            }
            if (wakeCount < MAX_WAKE_INSTANCES && gt.speedMps > 0.5) {
              const wo = wakeCount * 8;
              wakeInstData[wo + 0] = gt.position[0]; wakeInstData[wo + 1] = gt.position[1]; wakeInstData[wo + 2] = gt.position[2]; wakeInstData[wo + 3] = gt.headingRad;
              wakeInstData[wo + 4] = 0.95; wakeInstData[wo + 5] = 1.25; wakeInstData[wo + 6] = 1.0; wakeInstData[wo + 7] = 0.78;
              wakeCount += 1;
            }
          } else if (gt.kind === 'oilrig' && rigCount < MAX_RIG_INSTANCES) {
            const off = rigCount * 12;
            rigInstData[off + 0] = gt.position[0]; rigInstData[off + 1] = gt.position[1]; rigInstData[off + 2] = gt.position[2]; rigInstData[off + 3] = gt.headingRad;
            rigInstData[off + 4] = 1; rigInstData[off + 5] = 1; rigInstData[off + 6] = 1; rigInstData[off + 7] = 2;
            rigInstData[off + 8] = 0.48; rigInstData[off + 9] = 0.36; rigInstData[off + 10] = 0.28; rigInstData[off + 11] = hp;
            rigCount += 1;
          }
        }
        if (carrierCount > 0) device.queue.writeBuffer(carrierInstBuf, 0, carrierInstData, 0, carrierCount * 12);
        if (ddgCount > 0) device.queue.writeBuffer(ddgInstBuf, 0, ddgInstData, 0, ddgCount * 12);
        if (rigCount > 0) device.queue.writeBuffer(rigInstBuf, 0, rigInstData, 0, rigCount * 12);
        if (wakeCount > 0) device.queue.writeBuffer(wakeInstBuf, 0, wakeInstData, 0, wakeCount * 8);
        if (radarCount > 0) device.queue.writeBuffer(radarInstBuf, 0, radarInstData, 0, radarCount * 12);

        // Update visible underwing AIM-9 / AGM-65 hardpoint ordnance (disappears when fired!).
        const playerAirIdx = Math.max(0, Math.min(2, extra.aircraftIndex ?? 0));
        const ordLocalOffsets: readonly [number, number, number, boolean][] = playerAirIdx === 2
          ? [
              [-6.3, -0.62, 0.85, false],
              [6.3, -0.62, 0.85, false],
              [-4.6, -0.65, 0.85, true],
              [4.6, -0.65, 0.85, true],
            ]
          : playerAirIdx === 1
            ? [
                [-5.0, -0.45, -0.1, false],
                [5.0, -0.45, -0.1, false],
                [-3.4, -0.48, 0.7, true],
                [3.4, -0.48, 0.7, true],
              ]
            : [
                [-4.6, -0.52, 2.8, false],
                [4.6, -0.52, 2.8, false],
                [-3.2, -0.54, 1.5, true],
                [3.2, -0.54, 1.5, true],
              ];
        const ordActive: boolean[] = [
          (extra.ammoMissiles ?? 0) >= 1,
          (extra.ammoMissiles ?? 0) >= 2,
          (extra.ammoAgm ?? 0) >= 1,
          (extra.ammoAgm ?? 0) >= 2,
        ];
        const ordTmp: MutableVec3 = { x: 0, y: 0, z: 0 };
        if (player.alive && extra.cameraMode !== 'cockpit') {
          for (let oi = 0; oi < MAX_ORDNANCE_SLOTS; oi++) {
            const spec = ordLocalOffsets[oi]!;
            const buf = ordnanceUniformBufs[oi]!;
            quatRotateVec3Into(player.orientationQuat, spec[0], spec[1], spec[2], ordTmp);
            entData[0] = player.positionMeters[0] - camWorldPos[0] + ordTmp.x;
            entData[1] = player.positionMeters[1] - camWorldPos[1] + ordTmp.y;
            entData[2] = player.positionMeters[2] - camWorldPos[2] + ordTmp.z;
            entData[3] = spec[3] ? 1.25 : 0.85;
            entData[4] = player.orientationQuat[0]; entData[5] = player.orientationQuat[1]; entData[6] = player.orientationQuat[2]; entData[7] = player.orientationQuat[3];
            entData[8] = spec[3] ? 0.25 : 0.88; entData[9] = spec[3] ? 0.28 : 0.88; entData[10] = spec[3] ? 0.24 : 0.90; entData[11] = 0;
            entData[12] = 0; entData[13] = 0; entData[14] = 0; entData[15] = 0;
            entData[16] = 0; entData[17] = 0; entData[18] = 0; entData[19] = 1;
            device.queue.writeBuffer(buf, 0, entData);
          }
        }

        let gateCount = 0;
        for (const g of extra.gates) {
          if (gateCount >= MAX_GATE_INSTANCES) break;
          const off = gateCount * 8;
          gateInstData[off + 0] = g.position[0]; gateInstData[off + 1] = g.position[1]; gateInstData[off + 2] = g.position[2]; gateInstData[off + 3] = g.radiusMeters;
          if (g.cleared) { gateInstData[off + 4] = 0.25; gateInstData[off + 5] = 0.95; gateInstData[off + 6] = 0.55; }
          else { gateInstData[off + 4] = 0.15; gateInstData[off + 5] = 0.88; gateInstData[off + 6] = 1.4; }
          gateInstData[off + 7] = g.yawRad;
          gateCount += 1;
        }
        if (gateCount > 0) device.queue.writeBuffer(gateInstBuf, 0, gateInstData, 0, gateCount * 8);

        const playerLivery = LIVERY_PRESETS[extra.liveryIndex] ?? LIVERY_PRESETS[0]!;
        const startIdx = extra.cameraMode === 'cockpit' || (extra.cameraMode === 'crash' && !player.alive) ? 1 : 0;
        const drawCount = Math.min(snapshot.entities.length, MAX_RENDER_ENTITIES);
        for (let i = startIdx; i < drawCount; i++) {
          const e = snapshot.entities[i];
          const uBuf = entityUniformBufs[i]; const prBuf = plumeRightUniformBufs[i];
          if (!e || !uBuf || !prBuf) continue;
          const isMissile = e.kind === 'missile';
          const mIdx = i === 0 ? playerAirIdx : e.kind === 'drone' ? 1 : 0;
          const anchor = AIRCRAFT_VFX_ANCHORS[mIdx] ?? AIRCRAFT_VFX_ANCHORS[0]!;
          entData[0] = e.positionMeters[0] - camWorldPos[0]; entData[1] = e.positionMeters[1] - camWorldPos[1]; entData[2] = e.positionMeters[2] - camWorldPos[2]; entData[3] = isMissile ? 0.30 : 1.0;
          entData[4] = e.orientationQuat[0]; entData[5] = e.orientationQuat[1]; entData[6] = e.orientationQuat[2]; entData[7] = e.orientationQuat[3];
          entData[8] = e.kind === 'drone' ? 0.68 : isMissile ? 0.92 : playerLivery.rgb[0];
          entData[9] = e.kind === 'drone' ? 0.36 : isMissile ? 0.88 : playerLivery.rgb[1];
          entData[10] = e.kind === 'drone' ? 0.34 : isMissile ? 0.78 : playerLivery.rgb[2];
          entData[11] = e.vfx.shockDiamondIntensity; entData[12] = e.vfx.shockDiamondFrequency; entData[13] = e.vfx.vaporConeIntensity;
          entData[14] = isMissile ? 1 : 0; entData[15] = isMissile ? 0.35 : anchor.vaporScale;
          entData[16] = isMissile ? 0 : anchor.nozzleLeft[0]; entData[17] = isMissile ? 0 : anchor.nozzleLeft[1];
          entData[18] = isMissile ? 6.2 : anchor.nozzleLeft[2]; entData[19] = isMissile ? 0.7 : anchor.nozzleRadiusScale;
          device.queue.writeBuffer(uBuf, 0, entData);
          entData[16] = anchor.nozzleRight[0]; entData[17] = anchor.nozzleRight[1];
          entData[18] = anchor.nozzleRight[2]; entData[19] = anchor.nozzleRadiusScale;
          device.queue.writeBuffer(prBuf, 0, entData);
        }

        // Upload sweeping wingtip vortex ribbons for player + ALL AI wingmen!
        const vortexCounts: number[] = [];
        const numVortices = Math.min(vortexPools.length, MAX_VORTEX_TRAILS);
        for (let i = 0; i < numVortices; i++) {
          const pool = vortexPools[i];
          const vBuf = vortexVBs[i];
          if (!pool || !vBuf) { vortexCounts.push(0); continue; }
          const count = pool.buildCameraRelativeVertices(camWorldPos, [tmpRight.x, tmpRight.y, tmpRight.z]);
          if (count > 0) device.queue.writeBuffer(vBuf, 0, pool.vertexBuffer, 0, count * 6);
          vortexCounts.push(count);
        }

        const partCount = extra.particles.buildInstances(camWorldPos, extra.tracers, initBldg.beacons, snapshot.simTimeSec);
        if (partCount > 0) device.queue.writeBuffer(partInstBuf, 0, extra.particles.instanceData, 0, partCount * 8);

        const activeRingIdx = Math.max(0, Math.min(qCfg.ringCount, clipMesh.ringCount) - 1);
        const clipDrawCount = clipMesh.ringIndexCounts[activeRingIdx] ?? clipMesh.indices.length;
        const treeDrawCount = Math.min(forest.count, qCfg.maxForestInstances);

        const encoder = device.createCommandEncoder();

        // PASS 1: 2048x2048 Directional Sun Shadow Map!
        const shadowPass = encoder.beginRenderPass({
          colorAttachments: [],
          depthStencilAttachment: { view: shadowView, depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store' },
        });
        shadowPass.setPipeline(terrainShadowPipe);
        shadowPass.setBindGroup(0, terrainShadowBG);
        shadowPass.setVertexBuffer(0, clipVB);
        shadowPass.setIndexBuffer(clipIB, 'uint32');
        shadowPass.drawIndexed(clipDrawCount);
        if (initBldg.count > 0) {
          shadowPass.setPipeline(bldgShadowPipe);
          shadowPass.setBindGroup(0, bldgShadowBG);
          shadowPass.setVertexBuffer(0, bldgVB);
          shadowPass.setVertexBuffer(1, bldgInstBuf);
          shadowPass.setIndexBuffer(bldgIB, 'uint32');
          shadowPass.drawIndexed(bldgMesh.indices.length, initBldg.count);
        }
        if (carrierCount > 0) {
          shadowPass.setPipeline(bldgShadowPipe);
          shadowPass.setBindGroup(0, bldgShadowBG);
          shadowPass.setVertexBuffer(0, carrierVB);
          shadowPass.setVertexBuffer(1, carrierInstBuf);
          shadowPass.setIndexBuffer(carrierIB, 'uint32');
          shadowPass.drawIndexed(carrierMesh.indices.length, carrierCount);
        }
        if (ddgCount > 0) {
          shadowPass.setPipeline(bldgShadowPipe);
          shadowPass.setBindGroup(0, bldgShadowBG);
          shadowPass.setVertexBuffer(0, ddgVB);
          shadowPass.setVertexBuffer(1, ddgInstBuf);
          shadowPass.setIndexBuffer(ddgIB, 'uint32');
          shadowPass.drawIndexed(ddgMesh.indices.length, ddgCount);
        }
        shadowPass.end();

        // PASS 2: Linear HDR Scene Pass (sky -> shadow-mapped canyon -> airbase -> 5,200 pines -> jets -> gates -> VFX -> clouds -> particles)!
        const hdrPass = encoder.beginRenderPass({
          colorAttachments: [{ view: hdrTex.createView(), clearValue: { r: 0.02, g: 0.04, b: 0.08, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
          depthStencilAttachment: { view: depthTex.createView(), depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store' },
        });
        hdrPass.setPipeline(skyPipe); hdrPass.setBindGroup(0, skyBG); hdrPass.draw(3);
        hdrPass.setPipeline(terrainPipe); hdrPass.setBindGroup(0, terrainBG); hdrPass.setVertexBuffer(0, clipVB); hdrPass.setIndexBuffer(clipIB, 'uint32'); hdrPass.drawIndexed(clipDrawCount);
        if (wakeCount > 0) {
          hdrPass.setPipeline(wakePipe); hdrPass.setBindGroup(0, wakeBG0);
          hdrPass.setVertexBuffer(0, wakeVB); hdrPass.setVertexBuffer(1, wakeInstBuf); hdrPass.setIndexBuffer(wakeIB, 'uint32');
          hdrPass.drawIndexed(wakeMesh.indices.length, wakeCount);
        }
        if (initBldg.count > 0) {
          hdrPass.setPipeline(bldgPipe); hdrPass.setBindGroup(0, bldgBG0);
          hdrPass.setVertexBuffer(0, bldgVB); hdrPass.setVertexBuffer(1, bldgInstBuf); hdrPass.setIndexBuffer(bldgIB, 'uint32');
          hdrPass.drawIndexed(bldgMesh.indices.length, initBldg.count);
        }
        if (carrierCount > 0) {
          hdrPass.setPipeline(shipPipe); hdrPass.setBindGroup(0, shipBG0);
          hdrPass.setVertexBuffer(0, carrierVB); hdrPass.setVertexBuffer(1, carrierInstBuf); hdrPass.setIndexBuffer(carrierIB, 'uint32');
          hdrPass.drawIndexed(carrierMesh.indices.length, carrierCount);
        }
        if (ddgCount > 0) {
          hdrPass.setPipeline(shipPipe); hdrPass.setBindGroup(0, shipBG0);
          hdrPass.setVertexBuffer(0, ddgVB); hdrPass.setVertexBuffer(1, ddgInstBuf); hdrPass.setIndexBuffer(ddgIB, 'uint32');
          hdrPass.drawIndexed(ddgMesh.indices.length, ddgCount);
        }
        if (rigCount > 0) {
          hdrPass.setPipeline(shipPipe); hdrPass.setBindGroup(0, shipBG0);
          hdrPass.setVertexBuffer(0, rigVB); hdrPass.setVertexBuffer(1, rigInstBuf); hdrPass.setIndexBuffer(rigIB, 'uint32');
          hdrPass.drawIndexed(rigMesh.indices.length, rigCount);
        }
        if (radarCount > 0) {
          hdrPass.setPipeline(shipPipe); hdrPass.setBindGroup(0, shipBG0);
          hdrPass.setVertexBuffer(0, radarVB); hdrPass.setVertexBuffer(1, radarInstBuf); hdrPass.setIndexBuffer(radarIB, 'uint32');
          hdrPass.drawIndexed(radarMesh.indices.length, radarCount);
        }
        if (treeDrawCount > 0) {
          hdrPass.setPipeline(treePipe); hdrPass.setBindGroup(0, treeBG0);
          hdrPass.setVertexBuffer(0, treeVB); hdrPass.setVertexBuffer(1, treeInstBuf); hdrPass.setIndexBuffer(treeIB, 'uint32');
          hdrPass.drawIndexed(treeMesh.indices.length, treeDrawCount);
        }
        if (boulders.count > 0) {
          hdrPass.setPipeline(boulderPipe); hdrPass.setBindGroup(0, boulderBG0);
          hdrPass.setVertexBuffer(0, boulderVB); hdrPass.setVertexBuffer(1, boulderInstBuf); hdrPass.setIndexBuffer(boulderIB, 'uint32');
          hdrPass.drawIndexed(boulderMesh.indices.length, boulders.count);
        }
        hdrPass.setPipeline(jetPipe); hdrPass.setBindGroup(0, jetBG0);
        for (let i = startIdx; i < drawCount; i++) {
          const e = snapshot.entities[i];
          // Player uses selected aircraft class (Raptor / Viper-47 forward-swept / Strike-10 heavy twin-boom);
          // Enemy AI rivals use distinct forward-swept Viper-47 silhouette so they never look like clones!
          const mIdx = i === 0 ? playerAirIdx : e?.kind === 'drone' ? 1 : 0;
          const vb = jetVBs[mIdx] ?? jetVBs[0]!;
          const ib = jetIBs[mIdx] ?? jetIBs[0]!;
          const jm = jetMeshes[mIdx] ?? jetMeshes[0]!;
          hdrPass.setVertexBuffer(0, vb);
          hdrPass.setIndexBuffer(ib, 'uint32');
          hdrPass.setBindGroup(1, jetBG1[i]);
          hdrPass.drawIndexed(jm.indices.length);
        }
        if (player.alive && extra.cameraMode !== 'cockpit') {
          hdrPass.setVertexBuffer(0, ordVB); hdrPass.setIndexBuffer(ordIB, 'uint32');
          for (let oi = 0; oi < MAX_ORDNANCE_SLOTS; oi++) {
            if (!ordActive[oi]) continue;
            hdrPass.setBindGroup(1, ordBG1[oi]);
            hdrPass.drawIndexed(ordMesh.indices.length);
          }
        }
        if (gateCount > 0) {
          hdrPass.setPipeline(gatePipe); hdrPass.setBindGroup(0, gateBG0);
          hdrPass.setVertexBuffer(0, gateVB); hdrPass.setVertexBuffer(1, gateInstBuf); hdrPass.setIndexBuffer(gateIB, 'uint32');
          hdrPass.drawIndexed(gateMesh.indices.length, gateCount);
        }
        hdrPass.setPipeline(shockPipe); hdrPass.setBindGroup(0, shockBG0); hdrPass.setVertexBuffer(0, plumeVB); hdrPass.setIndexBuffer(plumeIB, 'uint32');
        for (let i = startIdx; i < drawCount; i++) {
          const e = snapshot.entities[i];
          if (!e || e.vfx.shockDiamondIntensity < 0.02) continue;
          hdrPass.setBindGroup(1, shockBG1L[i]); hdrPass.drawIndexed(plumeMesh.indices.length);
          if (e.kind !== 'missile') { hdrPass.setBindGroup(1, shockBG1R[i]); hdrPass.drawIndexed(plumeMesh.indices.length); }
        }
        hdrPass.setPipeline(vaporPipe); hdrPass.setBindGroup(0, vaporBG0); hdrPass.setVertexBuffer(0, vaporVB); hdrPass.setIndexBuffer(vaporIB, 'uint32');
        for (let i = startIdx; i < drawCount; i++) {
          const e = snapshot.entities[i];
          if (!e || e.vfx.vaporConeIntensity < 0.02) continue;
          hdrPass.setBindGroup(1, vaporBG1[i]); hdrPass.drawIndexed(vaporMesh.indices.length);
        }
        hdrPass.setPipeline(vortexPipe); hdrPass.setBindGroup(0, vortexBG0);
        for (let i = 0; i < vortexCounts.length; i++) {
          const vc = vortexCounts[i] ?? 0;
          const vb = vortexVBs[i];
          if (vc > 0 && vb) { hdrPass.setVertexBuffer(0, vb); hdrPass.draw(vc); }
        }
        if (clouds.count > 0) {
          hdrPass.setPipeline(cloudPipe); hdrPass.setBindGroup(0, cloudBG0);
          hdrPass.setVertexBuffer(0, cloudVB); hdrPass.setVertexBuffer(1, cloudInstBuf); hdrPass.setIndexBuffer(cloudIB, 'uint32');
          hdrPass.drawIndexed(cloudMesh.indices.length, clouds.count);
        }
        if (partCount > 0) {
          hdrPass.setPipeline(partPipe); hdrPass.setBindGroup(0, partBG0);
          hdrPass.setVertexBuffer(0, quadVB); hdrPass.setVertexBuffer(1, partInstBuf); hdrPass.setIndexBuffer(quadIB, 'uint32');
          hdrPass.drawIndexed(quadMesh.indices.length, partCount);
        }
        hdrPass.end();

        // PASS 3: Radial HDR Bloom + Depth-Masked Crepuscular Rays + Filmic ACES Composite!
        const postPass = encoder.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
        postPass.setPipeline(postPipe); postPass.setBindGroup(0, postBG); postPass.draw(3); postPass.end();
        device.queue.submit([encoder.finish()]);
      },
      dispose() {
        hdrTex?.destroy(); depthTex?.destroy(); shadowTex.destroy(); terrainTex.destroy(); envTex.destroy(); brdfTex.destroy();
        detailTex.destroy(); terrainNormalTex.destroy(); jetSkinTex.destroy(); buildingTex.destroy(); runwayTex.destroy();
        clipVB.destroy(); clipIB.destroy();
        for (const b of jetVBs) b.destroy();
        for (const b of jetIBs) b.destroy();
        ordVB.destroy(); ordIB.destroy();
        bldgVB.destroy(); bldgIB.destroy(); bldgInstBuf.destroy();
        carrierVB.destroy(); carrierIB.destroy(); carrierInstBuf.destroy();
        ddgVB.destroy(); ddgIB.destroy(); ddgInstBuf.destroy();
        rigVB.destroy(); rigIB.destroy(); rigInstBuf.destroy();
        radarVB.destroy(); radarIB.destroy(); radarInstBuf.destroy();
        wakeVB.destroy(); wakeIB.destroy(); wakeInstBuf.destroy();
        treeVB.destroy(); treeIB.destroy(); treeInstBuf.destroy();
        boulderVB.destroy(); boulderIB.destroy(); boulderInstBuf.destroy();
        for (const b of ordnanceUniformBufs) b.destroy();
        cloudVB.destroy(); cloudIB.destroy(); cloudInstBuf.destroy();
        gateVB.destroy(); gateIB.destroy(); gateInstBuf.destroy();
        quadVB.destroy(); quadIB.destroy(); partInstBuf.destroy();
        plumeVB.destroy(); plumeIB.destroy(); vaporVB.destroy(); vaporIB.destroy();
        for (const vb of vortexVBs) vb.destroy();
        sceneUniformBuf.destroy();
        for (const b of entityUniformBufs) b.destroy();
        for (const b of plumeRightUniformBufs) b.destroy();
      },
    };
    return renderer;
  } catch {
    return null;
  }
}
