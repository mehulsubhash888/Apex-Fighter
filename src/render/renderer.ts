import { QUALITY_TIER_BUDGETS, type QualityTier } from '../../shared/QualityTier';
import type { StateSnapshot, Vec3Tuple } from '../../shared/StateSnapshot';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { createSeededRng } from '../math/prng';
import {
  quatRotateVec3Into,
  type MutableQuat,
  type MutableVec3,
} from '../math/quat';
import { LIVERY_PRESETS } from '../sim/worldEvents';
import type { DepartureSurfaceSpec } from '../sim/world';
import { buildGeometryClipmapMesh, packTerrainFieldTexture } from './clipmapMesh';
import { getCachedBakedBrdfLut, getCachedBakedIblMips } from './bakedPackLoader';
import { bakeBrdfLut, bakeIblRadianceMipChain, shouldRebakeIbl } from './ibl';
import { projectDirectionToNdc, writeCameraRelativeViewProj, writeSunOrthoViewProj } from './mat4';
import {
  buildBoulderInstances,
  buildBuildingInstances,
  buildCloudInstances,
  buildForestInstances,
  createPackedFleetBuffers,
  ENTITY_UNIFORM_BYTES,
  getOrdnanceLocalOffsets,
  MAX_GATE_INSTANCES,
  MAX_ORDNANCE_SLOTS,
  MAX_RENDER_ENTITIES,
  MAX_VORTEX_TRAILS,
  packFleetAndGates,
  projectWorldPoint,
  SCENE_UNIFORM_BYTES,
  SharedCameraRig,
} from './sceneData';
import type { ApexRenderer, CameraViewMode, ProjectedPoint, RenderFrameExtra } from './renderTypes';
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
  buildDagger47Mesh,
} from './sceneGeometry';
import entitiesAndVfxWgsl from './shaders/entitiesAndVfx.wgsl?raw';
import skyAndPostWgsl from './shaders/skyAndPost.wgsl?raw';
import terrainWgsl from './shaders/terrain.wgsl?raw';
import { getCachedProceduralTextures } from './textures';
import {
  getMissileScale,
  getMissileStyle,
  MISSILE_TAIL_LOCAL_Z,
  PROJECTILE_FLOATS_PER_VERT,
  PROJECTILE_MAX_VERTS,
  ProjectileVfxPool,
  writeMissileRenderQuat,
} from './projectileVfx';
import { WingtipVortexPool } from './vfxBuffers';
import {
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  type GpuBufferLike,
  type GpuCanvasContextLike,
  type GpuTextureLike,
  type NavigatorGpuLike,
} from './webgpuTypes';

export type { QualityTier } from '../../shared/QualityTier';
export type { CameraViewMode, ProjectedPoint, RenderFrameExtra };
export type ApexWebGpuRenderer = ApexRenderer & { readonly backend: 'webgpu' };

export async function tryCreateApexWebGpuRenderer(
  canvas: HTMLCanvasElement,
  initialHeights: Float32Array,
  initialSize: number,
  initialMeta: TerrainChunkMeta,
  initialManifest: WfcSeedManifest,
  terrainHeightAt: (x: number, z: number) => number,
  departureSurface?: DepartureSurfaceSpec | null,
): Promise<ApexWebGpuRenderer | null> {
  const gpu = (navigator as unknown as { gpu?: NavigatorGpuLike }).gpu;
  if (!gpu) return null;

  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    let isDeviceLost = false;
    let isDisposed = false;
    (device as unknown as { lost?: Promise<unknown> }).lost?.then(() => {
      isDeviceLost = true;
    }).catch(() => {
      isDeviceLost = true;
    });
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

    const procTex = getCachedProceduralTextures(512);
    const detailTex = uploadRgba8Tex(procTex.terrainDetail, 512, 'terrain-detail');
    const terrainNormalTex = uploadRgba8Tex(procTex.terrainNormal, 512, 'terrain-normal');
    const jetSkinTex = uploadRgba8Tex(procTex.jetSkin, 512, 'jet-skin');
    const buildingTex = uploadRgba8Tex(procTex.building, 512, 'building-tex');
    const runwayTex = uploadRgba8Tex(procTex.runway, 512, 'runway-tex');
    const brdfTex = uploadRgba8Tex(getCachedBakedBrdfLut(64) ?? bakeBrdfLut(64, 24), 64, 'brdf-lut');

    const envW = 128; const envH = 64; const envMips = 5;
    const envTex = device.createTexture({
      label: 'ibl-env',
      size: { width: envW, height: envH },
      format: 'rgba8unorm',
      mipLevelCount: envMips,
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    });

    // Tier-sized Directional Sun Shadow Map (1x1 cleared dummy when shadowMapSize === 0!).
    let currentShadowSize = 0;
    let shadowTex: GpuTextureLike = device.createTexture({
      label: 'sun-shadow-dummy',
      size: { width: 1, height: 1 },
      format: 'depth32float',
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    let shadowView: unknown = shadowTex.createView();

    const extent0 = Math.max(initialMeta.bounds.maxMeters[0] - initialMeta.bounds.minMeters[0], 1);
    const packedTerrain = packTerrainFieldTexture(initialHeights, initialSize, extent0);
    const terrainTex = device.createTexture({ label: 'terrain-field', size: { width: initialSize, height: initialSize }, format: 'rgba32float', usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST });
    device.queue.writeTexture({ texture: terrainTex }, packedTerrain, { bytesPerRow: initialSize * 16 }, { width: initialSize, height: initialSize });

    const clipMesh = buildGeometryClipmapMesh(4, 60, 26);
    const clipVB = createBufferWith(clipMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'clip-vb');
    const clipIB = createBufferWith(clipMesh.indices, GPU_BUFFER_USAGE.INDEX, 'clip-ib');

    const jetMeshes = [buildFighterJetMesh(), buildDagger47Mesh(), buildStrike10Mesh()];
    const jetVBs = jetMeshes.map((jm, idx) => createBufferWith(jm.vertices, GPU_BUFFER_USAGE.VERTEX, `jet-vb-${idx}`));
    const jetIBs = jetMeshes.map((jm, idx) => createBufferWith(jm.indices, GPU_BUFFER_USAGE.INDEX, `jet-ib-${idx}`));

    const bldgMesh = buildUnitBuildingBox();
    const bldgVB = createBufferWith(bldgMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'bldg-vb');
    const bldgIB = createBufferWith(bldgMesh.indices, GPU_BUFFER_USAGE.INDEX, 'bldg-ib');
    const initBldg = buildBuildingInstances(initialManifest, terrainHeightAt, departureSurface);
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
    const fleetBufs = createPackedFleetBuffers();
    const carrierInstData = fleetBufs.carrierInstData;
    const carrierInstBuf = device.createBuffer({ label: 'carrier-inst', size: carrierInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const ddgMesh = buildDestroyerMesh();
    const ddgVB = createBufferWith(ddgMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'ddg-vb');
    const ddgIB = createBufferWith(ddgMesh.indices, GPU_BUFFER_USAGE.INDEX, 'ddg-ib');
    const ddgInstData = fleetBufs.ddgInstData;
    const ddgInstBuf = device.createBuffer({ label: 'ddg-inst', size: ddgInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const rigMesh = buildOilRigMesh();
    const rigVB = createBufferWith(rigMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'rig-vb');
    const rigIB = createBufferWith(rigMesh.indices, GPU_BUFFER_USAGE.INDEX, 'rig-ib');
    const rigInstData = fleetBufs.rigInstData;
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
    const radarInstData = fleetBufs.radarInstData;
    const radarInstBuf = device.createBuffer({ label: 'radar-inst', size: radarInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const ordMesh = buildUnderwingMissileMesh();
    const ordVB = createBufferWith(ordMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'ord-vb');
    const ordIB = createBufferWith(ordMesh.indices, GPU_BUFFER_USAGE.INDEX, 'ord-ib');

    const wakeMesh = buildShipWakeMesh();
    const wakeVB = createBufferWith(wakeMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'wake-vb');
    const wakeIB = createBufferWith(wakeMesh.indices, GPU_BUFFER_USAGE.INDEX, 'wake-ib');
    const wakeInstData = fleetBufs.wakeInstData;
    const wakeInstBuf = device.createBuffer({ label: 'wake-inst', size: wakeInstData.byteLength, usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST });

    const cloudMesh = buildBillboardQuad();
    const cloudVB = createBufferWith(cloudMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'cloud-vb');
    const cloudIB = createBufferWith(cloudMesh.indices, GPU_BUFFER_USAGE.INDEX, 'cloud-ib');
    const clouds = buildCloudInstances(initialMeta.seed);
    const cloudInstBuf = createBufferWith(clouds.data, GPU_BUFFER_USAGE.VERTEX, 'cloud-inst');

    const gateMesh = buildRingGateMesh(24, 0.065);
    const gateVB = createBufferWith(gateMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'gate-vb');
    const gateIB = createBufferWith(gateMesh.indices, GPU_BUFFER_USAGE.INDEX, 'gate-ib');
    const gateInstData = fleetBufs.gateInstData;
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
    const projPool = new ProjectileVfxPool();
    const projVB = device.createBuffer({
      label: 'projectile-vfx-vb',
      size: PROJECTILE_MAX_VERTS * PROJECTILE_FLOATS_PER_VERT * 4,
      usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
    });
    const missileQuatTmp: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };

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
    const projPipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: entMod,
        entryPoint: 'vsProjectileVfx',
        buffers: [{
          arrayStride: PROJECTILE_FLOATS_PER_VERT * 4,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32' },
            { shaderLocation: 2, offset: 16, format: 'float32x4' },
          ],
        }],
      },
      fragment: { module: entMod, entryPoint: 'fsProjectileVfx', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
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
    let terrainBG: unknown = null;
    let bldgBG0: unknown = null;
    let shipBG0: unknown = null;
    let treeBG0: unknown = null;
    let boulderBG0: unknown = null;
    const rebuildShadowBindGroups = () => {
      terrainBG = device.createBindGroup({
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
      bldgBG0 = device.createBindGroup({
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
      shipBG0 = device.createBindGroup({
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
      treeBG0 = device.createBindGroup({
        layout: treePipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: sceneUniformBuf } },
          { binding: 6, resource: shadowView },
        ],
      });
      boulderBG0 = device.createBindGroup({
        layout: boulderPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: sceneUniformBuf } },
          { binding: 6, resource: shadowView },
        ],
      });
    };
    const ensureShadowMap = (requestedSize: 0 | 1024 | 2048) => {
      const targetDim = requestedSize === 0 ? 1 : requestedSize;
      if (currentShadowSize === requestedSize && terrainBG) return;
      shadowTex.destroy();
      currentShadowSize = requestedSize;
      shadowTex = device.createTexture({
        label: requestedSize === 0 ? 'sun-shadow-dummy' : `sun-shadow-${requestedSize}`,
        size: { width: targetDim, height: targetDim },
        format: 'depth32float',
        usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
      });
      shadowView = shadowTex.createView();
      rebuildShadowBindGroups();
    };
    rebuildShadowBindGroups();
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
    const wakeBG0 = uOnlyBG(wakePipe);
    const ordBG1 = ordnanceUniformBufs.map((buf) => device.createBindGroup({ layout: jetPipe.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: buf } }] }));
    const cloudBG0 = uOnlyBG(cloudPipe);
    const gateBG0 = uOnlyBG(gatePipe);
    const partBG0 = uOnlyBG(partPipe);
    const shockBG0 = uOnlyBG(shockPipe);
    const vaporBG0 = uOnlyBG(vaporPipe);
    const vortexBG0 = uOnlyBG(vortexPipe);
    const projBG0 = uOnlyBG(projPipe);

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
    const cameraRig = new SharedCameraRig();

    const renderer: ApexWebGpuRenderer = {
      backend: 'webgpu',
      quality: 'cinema',
      lastIblBakeTod: null,
      get contextLost() { return isDeviceLost; },
      projectWorld(pos, width, height) {
        return projectWorldPoint(
          pos,
          [cameraRig.lastCamPos.x, cameraRig.lastCamPos.y, cameraRig.lastCamPos.z],
          sceneData,
          width,
          height,
        );
      },
      render(snapshot, terrainMeta, vortexPools, extra, width, height) {
        if (isDeviceLost || isDisposed) return;
        const player = snapshot.entities[0];
        if (!player) return;

        ensureTargets(width, height);
        const qCfg = QUALITY_TIER_BUDGETS[renderer.quality];
        ensureShadowMap(qCfg.shadowMapSize);
        if (!hdrTex || !depthTex || !postBG) return;

        const isOceanScene = Boolean(terrainMeta.hasWater);
        if (lastIblBakeIsOcean !== isOceanScene || shouldRebakeIbl(renderer.lastIblBakeTod, snapshot.atmosphere.timeOfDayHours, 0.08)) {
          const mips = getCachedBakedIblMips(isOceanScene, snapshot.atmosphere.timeOfDayHours, envW, envH, envMips)
            ?? bakeIblRadianceMipChain(snapshot.atmosphere, envW, envH, envMips, isOceanScene);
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

        const camRes = cameraRig.update(player, snapshot, extra.cameraMode, extra);
        const camWorldPos = camRes.camWorldPos;
        const renderQT = camRes.renderQuat;
        const aspect = width / Math.max(1, height);

        writeCameraRelativeViewProj(renderQT, (camRes.fovDeg * Math.PI) / 180, aspect, 0.5, 48000, sceneData, 0);
        writeSunOrthoViewProj(snapshot.atmosphere.sunDirection, 2100, 100, 5600, sceneData, 16);
        const sunNdc = projectDirectionToNdc(snapshot.atmosphere.sunDirection, sceneData);

        sceneData[32] = camWorldPos[0]; sceneData[33] = camWorldPos[1]; sceneData[34] = camWorldPos[2]; sceneData[35] = snapshot.simTimeSec;
        sceneData[36] = snapshot.atmosphere.sunDirection[0]; sceneData[37] = snapshot.atmosphere.sunDirection[1]; sceneData[38] = snapshot.atmosphere.sunDirection[2]; sceneData[39] = snapshot.atmosphere.timeOfDayHours;
        sceneData[40] = snapshot.atmosphere.turbidity; sceneData[41] = snapshot.atmosphere.humidity; sceneData[42] = aspect; sceneData[43] = qCfg.shaftSteps;
        sceneData[44] = renderQT[0]; sceneData[45] = renderQT[1]; sceneData[46] = renderQT[2]; sceneData[47] = renderQT[3];
        const tExtent = Math.max(terrainMeta.bounds.maxMeters[0] - terrainMeta.bounds.minMeters[0], 1);
        sceneData[48] = terrainMeta.bounds.minMeters[0]; sceneData[49] = terrainMeta.bounds.minMeters[2]; sceneData[50] = tExtent; sceneData[51] = initialSize;
        sceneData[52] = sunNdc[0]; sceneData[53] = sunNdc[1]; sceneData[54] = sunNdc[2]; sceneData[55] = terrainMeta.hasWater ? 0.78 : 1.08;
        sceneData[56] = qCfg.ringCount; sceneData[57] = clipMesh.gridN; sceneData[58] = 26; sceneData[59] = terrainMeta.waterLevelMeters ?? -999;
        sceneData[60] = qCfg.bloomEnabled ? 1 : 0; sceneData[61] = 0.44; sceneData[62] = extra.stageStyleId ?? 0; sceneData[63] = renderer.quality === 'portal-fast' ? 0 : 1;
        device.queue.writeBuffer(sceneUniformBuf, 0, sceneData);

        const packedFleet = packFleetAndGates(extra.groundTargets, extra.gates, snapshot.simTimeSec, fleetBufs);
        const { carrierCount, ddgCount, rigCount, wakeCount, radarCount, gateCount } = packedFleet;
        if (carrierCount > 0) device.queue.writeBuffer(carrierInstBuf, 0, carrierInstData, 0, carrierCount * 12);
        if (ddgCount > 0) device.queue.writeBuffer(ddgInstBuf, 0, ddgInstData, 0, ddgCount * 12);
        if (rigCount > 0) device.queue.writeBuffer(rigInstBuf, 0, rigInstData, 0, rigCount * 12);
        if (wakeCount > 0) device.queue.writeBuffer(wakeInstBuf, 0, wakeInstData, 0, wakeCount * 8);
        if (radarCount > 0) device.queue.writeBuffer(radarInstBuf, 0, radarInstData, 0, radarCount * 12);

        // Update visible underwing AAM / ASM hardpoint ordnance (disappears when fired!).
        const playerAirIdx = Math.max(0, Math.min(2, extra.aircraftIndex ?? 0));
        const ordLocalOffsets = getOrdnanceLocalOffsets(playerAirIdx);
        const ordActive: boolean[] = [
          (extra.ammoMissiles ?? 0) >= 1,
          (extra.ammoMissiles ?? 0) >= 2,
          (extra.ammoAgm ?? 0) >= 1,
          (extra.ammoAgm ?? 0) >= 2,
        ];
        const ordTmp: MutableVec3 = { x: 0, y: 0, z: 0 };
        if (player.alive && extra.cameraMode !== 'cockpit' && extra.cameraMode !== 'front') {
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
        if (gateCount > 0) device.queue.writeBuffer(gateInstBuf, 0, gateInstData, 0, gateCount * 8);

        const playerLivery = LIVERY_PRESETS[extra.liveryIndex] ?? LIVERY_PRESETS[0]!;
        const startIdx = extra.cameraMode === 'cockpit' || extra.cameraMode === 'front' || (extra.cameraMode === 'crash' && !player.alive) ? 1 : 0;
        const drawCount = Math.min(snapshot.entities.length, MAX_RENDER_ENTITIES);
        for (let i = startIdx; i < drawCount; i++) {
          const e = snapshot.entities[i];
          const uBuf = entityUniformBufs[i]; const prBuf = plumeRightUniformBufs[i];
          if (!e || !uBuf || !prBuf) continue;
          const isMissile = e.kind === 'missile';
          const mIdx = i === 0 ? playerAirIdx : e.kind === 'drone' ? 1 : 0;
          const anchor = AIRCRAFT_VFX_ANCHORS[mIdx] ?? AIRCRAFT_VFX_ANCHORS[0]!;
          if (isMissile) {
            const mStyle = getMissileStyle(e.id);
            writeMissileRenderQuat(e, missileQuatTmp);
            entData[0] = e.positionMeters[0] - camWorldPos[0]; entData[1] = e.positionMeters[1] - camWorldPos[1]; entData[2] = e.positionMeters[2] - camWorldPos[2];
            entData[3] = getMissileScale(mStyle);
            entData[4] = missileQuatTmp.x; entData[5] = missileQuatTmp.y; entData[6] = missileQuatTmp.z; entData[7] = missileQuatTmp.w;
            entData[8] = mStyle === 4 ? 0.58 : mStyle === 3 ? 0.46 : 0.84;
            entData[9] = mStyle === 4 ? 0.24 : mStyle === 3 ? 0.52 : 0.89;
            entData[10] = mStyle === 4 ? 0.22 : mStyle === 3 ? 0.44 : 0.94;
            entData[11] = mStyle === 4 ? 0 : Math.min(0.65, e.vfx.shockDiamondIntensity);
            entData[12] = e.vfx.shockDiamondFrequency; entData[13] = 0;
            entData[14] = 1; entData[15] = 0.35;
            entData[16] = 0; entData[17] = 0; entData[18] = MISSILE_TAIL_LOCAL_Z; entData[19] = 0.30;
          } else {
            entData[0] = e.positionMeters[0] - camWorldPos[0]; entData[1] = e.positionMeters[1] - camWorldPos[1]; entData[2] = e.positionMeters[2] - camWorldPos[2]; entData[3] = 1.0;
            entData[4] = e.orientationQuat[0]; entData[5] = e.orientationQuat[1]; entData[6] = e.orientationQuat[2]; entData[7] = e.orientationQuat[3];
            entData[8] = e.kind === 'drone' ? 0.68 : playerLivery.rgb[0];
            entData[9] = e.kind === 'drone' ? 0.36 : playerLivery.rgb[1];
            entData[10] = e.kind === 'drone' ? 0.34 : playerLivery.rgb[2];
            entData[11] = e.vfx.shockDiamondIntensity; entData[12] = e.vfx.shockDiamondFrequency; entData[13] = e.vfx.vaporConeIntensity;
            entData[14] = 0; entData[15] = anchor.vaporScale;
            entData[16] = anchor.nozzleLeft[0]; entData[17] = anchor.nozzleLeft[1];
            entData[18] = anchor.nozzleLeft[2]; entData[19] = anchor.nozzleRadiusScale;
          }
          device.queue.writeBuffer(uBuf, 0, entData);
          if (!isMissile) {
            entData[16] = anchor.nozzleRight[0]; entData[17] = anchor.nozzleRight[1];
            entData[18] = anchor.nozzleRight[2]; entData[19] = anchor.nozzleRadiusScale;
            device.queue.writeBuffer(prBuf, 0, entData);
          }
        }

        // Upload sweeping wingtip vortex ribbons for player + ALL AI wingmen!
        const vortexCounts: number[] = [];
        const numVortices = Math.min(vortexPools.length, MAX_VORTEX_TRAILS);
        for (let i = 0; i < numVortices; i++) {
          const pool = vortexPools[i];
          const vBuf = vortexVBs[i];
          if (!pool || !vBuf) { vortexCounts.push(0); continue; }
          const count = pool.buildCameraRelativeVertices(camWorldPos, camRes.right);
          if (count > 0) device.queue.writeBuffer(vBuf, 0, pool.vertexBuffer, 0, count * 6);
          vortexCounts.push(count);
        }

        const partCount = extra.particles.buildInstances(camWorldPos, extra.tracers, initBldg.beacons, snapshot.simTimeSec);
        if (partCount > 0) device.queue.writeBuffer(partInstBuf, 0, extra.particles.instanceData, 0, partCount * 8);

        projPool.update(snapshot.entities, snapshot.simTimeSec, renderer.quality);
        const projVertCount = projPool.buildVertices(camWorldPos, camRes.right, extra.tracers, renderer.quality);
        if (projVertCount > 0) {
          device.queue.writeBuffer(projVB, 0, projPool.vertexBuffer, 0, projVertCount * PROJECTILE_FLOATS_PER_VERT);
        }

        const activeRingIdx = Math.max(0, Math.min(qCfg.ringCount, clipMesh.ringCount) - 1);
        const clipDrawCount = clipMesh.ringIndexCounts[activeRingIdx] ?? clipMesh.indices.length;
        const treeDrawCount = Math.min(forest.count, qCfg.maxForestInstances);

        const encoder = device.createCommandEncoder();

        // PASS 1: Tier-sized Directional Sun Shadow Map (skipped on 'portal-fast' when shadowMapSize === 0!).
        const shadowPass = encoder.beginRenderPass({
          colorAttachments: [],
          depthStencilAttachment: { view: shadowView, depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store' },
        });
        if (qCfg.shadowMapSize > 0) {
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
          if (e?.kind === 'missile') {
            hdrPass.setVertexBuffer(0, ordVB);
            hdrPass.setIndexBuffer(ordIB, 'uint32');
            hdrPass.setBindGroup(1, jetBG1[i]);
            hdrPass.drawIndexed(ordMesh.indices.length);
            continue;
          }
          // Player uses selected aircraft class (AF-22 Kestrel / VF-47 Dagger forward-swept / ST-10 Titan heavy);
          // Enemy AI rivals use distinct forward-swept VF-47 silhouette so they never look like clones!
          const mIdx = i === 0 ? playerAirIdx : e?.kind === 'drone' ? 1 : 0;
          const vb = jetVBs[mIdx] ?? jetVBs[0]!;
          const ib = jetIBs[mIdx] ?? jetIBs[0]!;
          const jm = jetMeshes[mIdx] ?? jetMeshes[0]!;
          hdrPass.setVertexBuffer(0, vb);
          hdrPass.setIndexBuffer(ib, 'uint32');
          hdrPass.setBindGroup(1, jetBG1[i]);
          hdrPass.drawIndexed(jm.indices.length);
        }
        if (player.alive && extra.cameraMode !== 'cockpit' && extra.cameraMode !== 'front') {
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
          if (e.kind === 'missile' && getMissileStyle(e.id) === 4) continue;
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
        if (projVertCount > 0) {
          hdrPass.setPipeline(projPipe);
          hdrPass.setBindGroup(0, projBG0);
          hdrPass.setVertexBuffer(0, projVB);
          hdrPass.draw(projVertCount);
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
        if (isDisposed) return;
        isDisposed = true;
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
        projVB.destroy();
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
