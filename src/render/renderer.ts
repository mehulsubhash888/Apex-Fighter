import type { StateSnapshot, Vec3Tuple } from '../../shared/StateSnapshot';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import {
  quatMultiplyInto,
  quatRotateVec3Into,
  quatSlerpInto,
  type MutableQuat,
  type MutableVec3,
} from '../math/quat';
import { buildGeometryClipmapMesh, packTerrainFieldTexture } from './clipmapMesh';
import { bakeBrdfLut, bakeIblEnvironment, shouldRebakeIbl } from './ibl';
import { projectDirectionToNdc, writeCameraRelativeViewProj } from './mat4';
import {
  buildFighterJetMesh,
  buildUnitBuildingBox,
  buildVfxConeMesh,
} from './sceneGeometry';
import entitiesAndVfxWgsl from './shaders/entitiesAndVfx.wgsl?raw';
import skyAndPostWgsl from './shaders/skyAndPost.wgsl?raw';
import terrainWgsl from './shaders/terrain.wgsl?raw';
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

export type QualityTier = 'low' | 'medium' | 'high';

const QUALITY_CONFIG: Record<QualityTier, { readonly shaftSteps: number; readonly ringCount: number }> = {
  low: { shaftSteps: 0, ringCount: 3 },
  medium: { shaftSteps: 10, ringCount: 4 },
  high: { shaftSteps: 18, ringCount: 4 },
};

const SCENE_UNIFORM_BYTES = 192; // 48 floats
const ENTITY_UNIFORM_BYTES = 64; // 16 floats: relPos+scale, quat, tint+shockInt, vfxMeta
const MAX_RENDER_ENTITIES = 16;

function buildBuildingInstanceBuffer(
  manifest: WfcSeedManifest,
  terrainHeightAt: (x: number, z: number) => number,
): { readonly data: Float32Array; readonly count: number } {
  const floatsPerInst = 12;
  const rows: number[] = [];
  for (const m of manifest.modules) {
    if (m.category === 'empty') continue;
    let w = 24; let h = 8; let d = 24;
    let r = 0.55; let g = 0.56; let b = 0.58;
    let interiorFlag = 0;
    let emissiveRatio = 0;
    switch (m.category) {
      case 'runway':
        w = manifest.cellSizeMeters * 0.96; h = 0.9; d = manifest.cellSizeMeters * 0.98;
        r = 0.14; g = 0.15; b = 0.17;
        break;
      case 'road':
        w = manifest.cellSizeMeters * 0.42; h = 0.65; d = manifest.cellSizeMeters * 0.98;
        r = 0.21; g = 0.22; b = 0.24;
        break;
      case 'hangar':
        w = 30; h = 15; d = 34;
        r = 0.44; g = 0.47; b = 0.50;
        interiorFlag = 1;
        emissiveRatio = m.interior?.emissiveWindowRatio ?? 0.42;
        break;
      case 'tower':
        w = 14; h = 38; d = 14;
        r = 0.64; g = 0.65; b = 0.68;
        interiorFlag = 1;
        emissiveRatio = m.interior?.emissiveWindowRatio ?? 0.85;
        break;
      case 'fuel':
        w = 18; h = 9.5; d = 18;
        r = 0.74; g = 0.70; b = 0.62;
        break;
      default:
        w = 16; h = 7; d = 16;
        break;
    }
    const groundY = terrainHeightAt(m.worldPositionMeters[0], m.worldPositionMeters[2]);
    const rotRad = (m.rotationStep * Math.PI) / 2;
    rows.push(
      m.worldPositionMeters[0], groundY - 0.4, m.worldPositionMeters[2], rotRad,
      w, h, d, interiorFlag,
      r, g, b, emissiveRatio,
    );
  }
  return { data: new Float32Array(rows), count: rows.length / floatsPerInst };
}

export interface ApexWebGpuRenderer {
  readonly backend: 'webgpu';
  quality: QualityTier;
  lastIblBakeTod: number | null;
  updateTerrain(heights: Float32Array, size: number, meta: TerrainChunkMeta): void;
  updateAirbase(manifest: WfcSeedManifest, terrainHeightAt: (x: number, z: number) => number): void;
  render(
    snapshot: StateSnapshot,
    terrainMeta: TerrainChunkMeta,
    vortices: WingtipVortexPool,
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
    device.addEventListener?.('uncapturederror', () => {
      // Keep render loop resilient on transient driver validation warnings.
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

    const sceneUniformBuf = device.createBuffer({
      label: 'scene-uniforms',
      size: SCENE_UNIFORM_BYTES,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });

    const entityUniformBufs: GpuBufferLike[] = [];
    const plumeRightUniformBufs: GpuBufferLike[] = [];
    for (let i = 0; i < MAX_RENDER_ENTITIES; i++) {
      entityUniformBufs.push(
        device.createBuffer({
          label: `ent-u-${i}`,
          size: ENTITY_UNIFORM_BYTES,
          usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
        }),
      );
      plumeRightUniformBufs.push(
        device.createBuffer({
          label: `ent-pr-${i}`,
          size: ENTITY_UNIFORM_BYTES,
          usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
        }),
      );
    }

    const linSampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'clamp-to-edge',
    });
    const clampSampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });

    const brdfSize = 64;
    const brdfData = bakeBrdfLut(brdfSize, 24);
    const brdfTex = device.createTexture({
      label: 'brdf-lut',
      size: { width: brdfSize, height: brdfSize },
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    });
    device.queue.writeTexture(
      { texture: brdfTex },
      brdfData,
      { bytesPerRow: brdfSize * 4 },
      { width: brdfSize, height: brdfSize },
    );

    const envW = 128;
    const envH = 64;
    const envTex = device.createTexture({
      label: 'ibl-env',
      size: { width: envW, height: envH },
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    });

    const uploadTerrainTex = (heights: Float32Array, size: number, meta: TerrainChunkMeta): GpuTextureLike => {
      const extent = Math.max(meta.bounds.maxMeters[0] - meta.bounds.minMeters[0], 1);
      const packed = packTerrainFieldTexture(heights, size, extent);
      const tex = device.createTexture({
        label: 'terrain-field',
        size: { width: size, height: size },
        format: 'rgba32float',
        usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
      });
      device.queue.writeTexture(
        { texture: tex },
        packed,
        { bytesPerRow: size * 16 },
        { width: size, height: size },
      );
      return tex;
    };

    let terrainTex = uploadTerrainTex(initialHeights, initialSize, initialMeta);
    let terrainTexSize = initialSize;

    const clipMesh = buildGeometryClipmapMesh(4, 48, 28);
    const clipVB = createBufferWith(clipMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'clipmap-vb');
    const clipIB = createBufferWith(clipMesh.indices, GPU_BUFFER_USAGE.INDEX, 'clipmap-ib');

    const jetMesh = buildFighterJetMesh();
    const jetVB = createBufferWith(jetMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'jet-vb');
    const jetIB = createBufferWith(jetMesh.indices, GPU_BUFFER_USAGE.INDEX, 'jet-ib');

    const bldgMesh = buildUnitBuildingBox();
    const bldgVB = createBufferWith(bldgMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'bldg-vb');
    const bldgIB = createBufferWith(bldgMesh.indices, GPU_BUFFER_USAGE.INDEX, 'bldg-ib');

    const initInst = buildBuildingInstanceBuffer(initialManifest, terrainHeightAt);
    let bldgInstBuf = createBufferWith(
      initInst.data.byteLength > 0 ? initInst.data : new Float32Array(12),
      GPU_BUFFER_USAGE.VERTEX,
      'bldg-inst',
    );
    let bldgInstCount = initInst.count;

    const plumeMesh = buildVfxConeMesh(20, 0, 1, 1.0, 0.08);
    const plumeVB = createBufferWith(plumeMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'plume-vb');
    const plumeIB = createBufferWith(plumeMesh.indices, GPU_BUFFER_USAGE.INDEX, 'plume-ib');

    const vaporMesh = buildVfxConeMesh(24, 0, 1, 0.25, 1.0);
    const vaporVB = createBufferWith(vaporMesh.vertices, GPU_BUFFER_USAGE.VERTEX, 'vapor-vb');
    const vaporIB = createBufferWith(vaporMesh.indices, GPU_BUFFER_USAGE.INDEX, 'vapor-ib');

    const vortexVB = device.createBuffer({
      label: 'vortex-vb',
      size: 2 * 48 * 6 * 6 * 4,
      usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
    });

    const skyPostModule = device.createShaderModule({ label: 'sky-post', code: skyAndPostWgsl });
    const terrainModule = device.createShaderModule({ label: 'terrain', code: terrainWgsl });
    const entModule = device.createShaderModule({ label: 'entities-vfx', code: entitiesAndVfxWgsl });

    const HDR_FORMAT = 'rgba16float';
    const DEPTH_FORMAT = 'depth24plus';

    const meshBufferLayout = {
      arrayStride: 9 * 4,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x2' },
        { shaderLocation: 3, offset: 32, format: 'float32' },
      ],
    };

    const skyPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: skyPostModule, entryPoint: 'vsFullscreen' },
      fragment: { module: skyPostModule, entryPoint: 'fsSkyHdr', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'always' },
    });

    const terrainPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: terrainModule,
        entryPoint: 'vsMain',
        buffers: [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }] }],
      },
      fragment: { module: terrainModule, entryPoint: 'fsMain', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });

    const jetPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entModule, entryPoint: 'vsJet', buffers: [meshBufferLayout] },
      fragment: { module: entModule, entryPoint: 'fsJet', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });

    const bldgPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: entModule,
        entryPoint: 'vsBuilding',
        buffers: [
          meshBufferLayout,
          {
            arrayStride: 12 * 4,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 4, offset: 0, format: 'float32x4' },
              { shaderLocation: 5, offset: 16, format: 'float32x4' },
              { shaderLocation: 6, offset: 32, format: 'float32x4' },
            ],
          },
        ],
      },
      fragment: { module: entModule, entryPoint: 'fsBuilding', targets: [{ format: HDR_FORMAT }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: 'less' },
    });

    const additiveBlend = {
      color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    };
    const alphaBlend = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    };

    const shockPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entModule, entryPoint: 'vsShockDiamonds', buffers: [meshBufferLayout] },
      fragment: { module: entModule, entryPoint: 'fsShockDiamonds', targets: [{ format: HDR_FORMAT, blend: additiveBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });

    const vaporPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: entModule, entryPoint: 'vsVaporCone', buffers: [meshBufferLayout] },
      fragment: { module: entModule, entryPoint: 'fsVaporCone', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });

    const vortexPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: {
        module: entModule,
        entryPoint: 'vsVortex',
        buffers: [
          {
            arrayStride: 6 * 4,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32' },
              { shaderLocation: 2, offset: 16, format: 'float32x2' },
            ],
          },
        ],
      },
      fragment: { module: entModule, entryPoint: 'fsVortex', targets: [{ format: HDR_FORMAT, blend: alphaBlend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: 'less' },
    });

    const postPipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: skyPostModule, entryPoint: 'vsFullscreen' },
      fragment: { module: skyPostModule, entryPoint: 'fsCompositePost', targets: [{ format: swapFormat }] },
      primitive: { topology: 'triangle-list' },
    });

    const skyBG = device.createBindGroup({
      layout: skyPipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: sceneUniformBuf } }],
    });
    const makeTerrainBG = () =>
      device.createBindGroup({
        layout: terrainPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: sceneUniformBuf } },
          { binding: 1, resource: terrainTex.createView() },
          { binding: 2, resource: envTex.createView() },
          { binding: 3, resource: linSampler },
        ],
      });
    let terrainBG = makeTerrainBG();

    const makeEntBG0 = (p: { getBindGroupLayout(i: number): unknown }) =>
      device.createBindGroup({
        layout: p.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: sceneUniformBuf } },
          { binding: 1, resource: envTex.createView() },
          { binding: 2, resource: brdfTex.createView() },
          { binding: 3, resource: linSampler },
        ],
      });
    const makeUOnlyBG0 = (p: { getBindGroupLayout(i: number): unknown }) =>
      device.createBindGroup({
        layout: p.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: sceneUniformBuf } }],
      });

    const jetBG0 = makeEntBG0(jetPipeline);
    const bldgBG0 = device.createBindGroup({
      layout: bldgPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: sceneUniformBuf } },
        { binding: 1, resource: envTex.createView() },
        { binding: 3, resource: linSampler },
      ],
    });
    const shockBG0 = makeUOnlyBG0(shockPipeline);
    const vaporBG0 = makeUOnlyBG0(vaporPipeline);
    const vortexBG0 = makeUOnlyBG0(vortexPipeline);

    const jetBG1List = entityUniformBufs.map((buf) =>
      device.createBindGroup({
        layout: jetPipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: { buffer: buf } }],
      }),
    );
    const shockBG1Left = entityUniformBufs.map((buf) =>
      device.createBindGroup({
        layout: shockPipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: { buffer: buf } }],
      }),
    );
    const shockBG1Right = plumeRightUniformBufs.map((buf) =>
      device.createBindGroup({
        layout: shockPipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: { buffer: buf } }],
      }),
    );
    const vaporBG1List = entityUniformBufs.map((buf) =>
      device.createBindGroup({
        layout: vaporPipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: { buffer: buf } }],
      }),
    );

    let targetW = 0;
    let targetH = 0;
    let hdrTex: GpuTextureLike | null = null;
    let depthTex: GpuTextureLike | null = null;
    let postBG: unknown = null;

    const ensureTargets = (w: number, h: number) => {
      if (targetW === w && targetH === h && hdrTex && depthTex) return;
      hdrTex?.destroy();
      depthTex?.destroy();
      targetW = w;
      targetH = h;
      hdrTex = device.createTexture({
        label: 'hdr-scene',
        size: { width: w, height: h },
        format: HDR_FORMAT,
        usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
      });
      depthTex = device.createTexture({
        label: 'depth-scene',
        size: { width: w, height: h },
        format: DEPTH_FORMAT,
        usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
      });
      postBG = device.createBindGroup({
        layout: postPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: sceneUniformBuf } },
          { binding: 1, resource: hdrTex.createView() },
          { binding: 2, resource: clampSampler },
          { binding: 3, resource: depthTex.createView() },
        ],
      });
    };

    const sceneData = new Float32Array(48);
    const entData = new Float32Array(16);
    const camQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    const camRenderQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
    // Subtle downward chase camera pitch (~7.5 deg) so full delta wing jet + airbase frame cleanly.
    const camPitchDown: MutableQuat = {
      x: Math.sin(-0.13 * 0.5),
      y: 0,
      z: 0,
      w: Math.cos(-0.13 * 0.5),
    };
    const tmpRight: MutableVec3 = { x: 1, y: 0, z: 0 };
    const tmpBack: MutableVec3 = { x: 0, y: 0, z: 1 };
    const tmpUp: MutableVec3 = { x: 0, y: 1, z: 0 };

    const renderer: ApexWebGpuRenderer = {
      backend: 'webgpu',
      quality: 'high',
      lastIblBakeTod: null,
      updateTerrain(heights, size, meta) {
        const prev = terrainTex;
        terrainTex = uploadTerrainTex(heights, size, meta);
        terrainTexSize = size;
        terrainBG = makeTerrainBG();
        prev.destroy();
      },
      updateAirbase(manifest, heightFn) {
        const built = buildBuildingInstanceBuffer(manifest, heightFn);
        const prev = bldgInstBuf;
        bldgInstBuf = createBufferWith(
          built.data.byteLength > 0 ? built.data : new Float32Array(12),
          GPU_BUFFER_USAGE.VERTEX,
          'bldg-inst',
        );
        bldgInstCount = built.count;
        prev.destroy();
      },
      render(snapshot, terrainMeta, vortices, width, height) {
        const player = snapshot.entities[0];
        if (!player) return;

        ensureTargets(width, height);
        if (!hdrTex || !depthTex || !postBG) return;

        if (shouldRebakeIbl(renderer.lastIblBakeTod, snapshot.atmosphere.timeOfDayHours, 0.08)) {
          const envBytes = bakeIblEnvironment(snapshot.atmosphere, envW, envH);
          device.queue.writeTexture(
            { texture: envTex },
            envBytes,
            { bytesPerRow: envW * 4 },
            { width: envW, height: envH },
          );
          renderer.lastIblBakeTod = snapshot.atmosphere.timeOfDayHours;
        }

        quatSlerpInto(
          [camQuat.x, camQuat.y, camQuat.z, camQuat.w],
          player.orientationQuat,
          0.16,
          camQuat,
        );
        quatMultiplyInto(camQuat, camPitchDown, camRenderQuat);
        const camQT: [number, number, number, number] = [camQuat.x, camQuat.y, camQuat.z, camQuat.w];
        const renderQT: [number, number, number, number] = [
          camRenderQuat.x,
          camRenderQuat.y,
          camRenderQuat.z,
          camRenderQuat.w,
        ];
        quatRotateVec3Into(camQT, 0, 0, 1, tmpBack);
        quatRotateVec3Into(camQT, 0, 1, 0, tmpUp);
        quatRotateVec3Into(camQT, 1, 0, 0, tmpRight);

        const chaseDist = 27.5;
        const chaseLift = 8.4;
        const camWorldPos: Vec3Tuple = [
          player.positionMeters[0] + tmpBack.x * chaseDist + tmpUp.x * chaseLift,
          player.positionMeters[1] + tmpBack.y * chaseDist + tmpUp.y * chaseLift,
          player.positionMeters[2] + tmpBack.z * chaseDist + tmpUp.z * chaseLift,
        ];

        const aspect = width / Math.max(1, height);
        writeCameraRelativeViewProj(renderQT, (60 * Math.PI) / 180, aspect, 0.5, 48000, sceneData, 0);
        const sunNdc = projectDirectionToNdc(snapshot.atmosphere.sunDirection, sceneData);
        const qCfg = QUALITY_CONFIG[renderer.quality];

        sceneData[16] = camWorldPos[0]; sceneData[17] = camWorldPos[1]; sceneData[18] = camWorldPos[2]; sceneData[19] = snapshot.simTimeSec;
        sceneData[20] = snapshot.atmosphere.sunDirection[0]; sceneData[21] = snapshot.atmosphere.sunDirection[1]; sceneData[22] = snapshot.atmosphere.sunDirection[2]; sceneData[23] = snapshot.atmosphere.timeOfDayHours;
        sceneData[24] = snapshot.atmosphere.turbidity; sceneData[25] = snapshot.atmosphere.humidity; sceneData[26] = aspect; sceneData[27] = qCfg.shaftSteps;
        sceneData[28] = renderQT[0]; sceneData[29] = renderQT[1]; sceneData[30] = renderQT[2]; sceneData[31] = renderQT[3];

        const tExtent = Math.max(terrainMeta.bounds.maxMeters[0] - terrainMeta.bounds.minMeters[0], 1);
        sceneData[32] = terrainMeta.bounds.minMeters[0]; sceneData[33] = terrainMeta.bounds.minMeters[2]; sceneData[34] = tExtent; sceneData[35] = terrainTexSize;
        sceneData[36] = sunNdc[0]; sceneData[37] = sunNdc[1]; sceneData[38] = sunNdc[2]; sceneData[39] = 1.05;
        sceneData[40] = player.vfx.shockDiamondIntensity; sceneData[41] = player.vfx.shockDiamondFrequency; sceneData[42] = player.vfx.vaporConeIntensity; sceneData[43] = player.vfx.wingtipVortexIntensity;
        sceneData[44] = qCfg.ringCount; sceneData[45] = clipMesh.gridN; sceneData[46] = 28; sceneData[47] = terrainMeta.waterLevelMeters ?? -999;

        device.queue.writeBuffer(sceneUniformBuf, 0, sceneData);

        const drawCount = Math.min(snapshot.entities.length, MAX_RENDER_ENTITIES);
        for (let i = 0; i < drawCount; i++) {
          const e = snapshot.entities[i];
          const uBuf = entityUniformBufs[i];
          const prBuf = plumeRightUniformBufs[i];
          if (!e || !uBuf || !prBuf) continue;

          const isMissile = e.kind === 'missile';
          const scale = isMissile ? 0.28 : 1.0;
          const tintR = e.kind === 'drone' ? 0.56 : isMissile ? 0.88 : 0.42;
          const tintG = e.kind === 'drone' ? 0.28 : isMissile ? 0.86 : 0.46;
          const tintB = e.kind === 'drone' ? 0.26 : isMissile ? 0.78 : 0.52;

          entData[0] = e.positionMeters[0] - camWorldPos[0];
          entData[1] = e.positionMeters[1] - camWorldPos[1];
          entData[2] = e.positionMeters[2] - camWorldPos[2];
          entData[3] = scale;
          entData[4] = e.orientationQuat[0];
          entData[5] = e.orientationQuat[1];
          entData[6] = e.orientationQuat[2];
          entData[7] = e.orientationQuat[3];
          entData[8] = tintR;
          entData[9] = tintG;
          entData[10] = tintB;
          entData[11] = e.vfx.shockDiamondIntensity;
          entData[12] = e.vfx.shockDiamondFrequency;
          entData[13] = e.vfx.vaporConeIntensity;
          entData[14] = isMissile ? 1 : 0;
          entData[15] = 0; // left nozzle
          device.queue.writeBuffer(uBuf, 0, entData);

          entData[15] = 1; // right nozzle
          device.queue.writeBuffer(prBuf, 0, entData);
        }

        const vortexVerts = vortices.buildCameraRelativeVertices(
          camWorldPos,
          [tmpRight.x, tmpRight.y, tmpRight.z],
        );
        if (vortexVerts > 0) {
          device.queue.writeBuffer(vortexVB, 0, vortices.vertexBuffer, 0, vortexVerts * 6);
        }

        const encoder = device.createCommandEncoder();
        const hdrPass = encoder.beginRenderPass({
          colorAttachments: [
            { view: hdrTex.createView(), clearValue: { r: 0.02, g: 0.04, b: 0.08, a: 1 }, loadOp: 'clear', storeOp: 'store' },
          ],
          depthStencilAttachment: {
            view: depthTex.createView(), depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store',
          },
        });

        hdrPass.setPipeline(skyPipeline);
        hdrPass.setBindGroup(0, skyBG);
        hdrPass.draw(3);

        hdrPass.setPipeline(terrainPipeline);
        hdrPass.setBindGroup(0, terrainBG);
        hdrPass.setVertexBuffer(0, clipVB);
        hdrPass.setIndexBuffer(clipIB, 'uint32');
        hdrPass.drawIndexed(clipMesh.indices.length);

        if (bldgInstCount > 0) {
          hdrPass.setPipeline(bldgPipeline);
          hdrPass.setBindGroup(0, bldgBG0);
          hdrPass.setVertexBuffer(0, bldgVB);
          hdrPass.setVertexBuffer(1, bldgInstBuf);
          hdrPass.setIndexBuffer(bldgIB, 'uint32');
          hdrPass.drawIndexed(bldgMesh.indices.length, bldgInstCount);
        }

        // Render all aircraft / AI drones / missiles.
        hdrPass.setPipeline(jetPipeline);
        hdrPass.setBindGroup(0, jetBG0);
        hdrPass.setVertexBuffer(0, jetVB);
        hdrPass.setIndexBuffer(jetIB, 'uint32');
        for (let i = 0; i < drawCount; i++) {
          hdrPass.setBindGroup(1, jetBG1List[i]);
          hdrPass.drawIndexed(jetMesh.indices.length);
        }

        // Twin Shock Diamonds plumes per entity.
        hdrPass.setPipeline(shockPipeline);
        hdrPass.setBindGroup(0, shockBG0);
        hdrPass.setVertexBuffer(0, plumeVB);
        hdrPass.setIndexBuffer(plumeIB, 'uint32');
        for (let i = 0; i < drawCount; i++) {
          const e = snapshot.entities[i];
          if (!e || e.vfx.shockDiamondIntensity < 0.02) continue;
          hdrPass.setBindGroup(1, shockBG1Left[i]);
          hdrPass.drawIndexed(plumeMesh.indices.length);
          if (e.kind !== 'missile') {
            hdrPass.setBindGroup(1, shockBG1Right[i]);
            hdrPass.drawIndexed(plumeMesh.indices.length);
          }
        }

        // Transonic Prandtl-Glauert Vapor Cones.
        hdrPass.setPipeline(vaporPipeline);
        hdrPass.setBindGroup(0, vaporBG0);
        hdrPass.setVertexBuffer(0, vaporVB);
        hdrPass.setIndexBuffer(vaporIB, 'uint32');
        for (let i = 0; i < drawCount; i++) {
          const e = snapshot.entities[i];
          if (!e || e.vfx.vaporConeIntensity < 0.02) continue;
          hdrPass.setBindGroup(1, vaporBG1List[i]);
          hdrPass.drawIndexed(vaporMesh.indices.length);
        }

        if (vortexVerts > 0) {
          hdrPass.setPipeline(vortexPipeline);
          hdrPass.setBindGroup(0, vortexBG0);
          hdrPass.setVertexBuffer(0, vortexVB);
          hdrPass.draw(vortexVerts);
        }
        hdrPass.end();

        const postPass = encoder.beginRenderPass({
          colorAttachments: [
            { view: ctx.getCurrentTexture().createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' },
          ],
        });
        postPass.setPipeline(postPipeline);
        postPass.setBindGroup(0, postBG);
        postPass.draw(3);
        postPass.end();

        device.queue.submit([encoder.finish()]);
      },
      dispose() {
        hdrTex?.destroy();
        depthTex?.destroy();
        terrainTex.destroy();
        envTex.destroy();
        brdfTex.destroy();
        clipVB.destroy();
        clipIB.destroy();
        jetVB.destroy();
        jetIB.destroy();
        bldgVB.destroy();
        bldgIB.destroy();
        bldgInstBuf.destroy();
        plumeVB.destroy();
        plumeIB.destroy();
        vaporVB.destroy();
        vaporIB.destroy();
        vortexVB.destroy();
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
