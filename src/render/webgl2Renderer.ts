import { QUALITY_TIER_BUDGETS } from '../../shared/QualityTier';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { quatRotateVec3Into, type MutableQuat, type MutableVec3 } from '../math/quat';
import type { DepartureSurfaceSpec } from '../sim/world';
import { LIVERY_PRESETS } from '../sim/worldEvents';
import { buildGeometryClipmapMesh, packTerrainFieldTexture } from './clipmapMesh';
import { getCachedBakedBrdfLut, getCachedBakedIblMips } from './bakedPackLoader';
import { bakeBrdfLut, bakeIblRadianceMipChain, shouldRebakeIbl } from './ibl';
import { projectDirectionToNdc, writeCameraRelativeViewProj, writeSunOrthoViewProj } from './mat4';
import type { ApexRenderer } from './renderTypes';
import {
  buildBoulderInstances,
  buildBuildingInstances,
  buildCloudInstances,
  buildForestInstances,
  createPackedFleetBuffers,
  getOrdnanceLocalOffsets,
  MAX_ORDNANCE_SLOTS,
  MAX_RENDER_ENTITIES,
  MAX_VORTEX_TRAILS,
  packFleetAndGates,
  projectWorldPoint,
  SharedCameraRig,
} from './sceneData';
import {
  AIRCRAFT_VFX_ANCHORS,
  buildAlpineTreeMesh,
  buildBillboardQuad,
  buildBoulderMesh,
  buildCarrierMesh,
  buildDagger47Mesh,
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
  type ProceduralMesh,
} from './sceneGeometry';
import bldgFragSrc from './shaders/gl/bldg.frag.glsl?raw';
import coneFragSrc from './shaders/gl/cone.frag.glsl?raw';
import coneVertSrc from './shaders/gl/cone.vert.glsl?raw';
import fullscreenVertSrc from './shaders/gl/fullscreen.vert.glsl?raw';
import instBldgVertSrc from './shaders/gl/instBldg.vert.glsl?raw';
import instSimpleFragSrc from './shaders/gl/instSimple.frag.glsl?raw';
import instSimpleVertSrc from './shaders/gl/instSimple.vert.glsl?raw';
import jetFragSrc from './shaders/gl/jet.frag.glsl?raw';
import jetVertSrc from './shaders/gl/jet.vert.glsl?raw';
import postFragSrc from './shaders/gl/post.frag.glsl?raw';
import projectileFragSrc from './shaders/gl/projectile.frag.glsl?raw';
import projectileVertSrc from './shaders/gl/projectile.vert.glsl?raw';
import shipFragSrc from './shaders/gl/ship.frag.glsl?raw';
import skyFragSrc from './shaders/gl/sky.frag.glsl?raw';
import terrainFragSrc from './shaders/gl/terrain.frag.glsl?raw';
import terrainVertSrc from './shaders/gl/terrain.vert.glsl?raw';
import vortexFragSrc from './shaders/gl/vortex.frag.glsl?raw';
import vortexVertSrc from './shaders/gl/vortex.vert.glsl?raw';
import {
  getMissileScale,
  getMissileStyle,
  MISSILE_TAIL_LOCAL_Z,
  PROJECTILE_FLOATS_PER_VERT,
  PROJECTILE_MAX_VERTS,
  ProjectileVfxPool,
  writeMissileRenderQuat,
} from './projectileVfx';
import { getCachedProceduralTextures } from './textures';

interface GlProgramWrap {
  readonly program: WebGLProgram;
  loc(name: string): WebGLUniformLocation | null;
}

function compileProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
  label: string,
): GlProgramWrap {
  const compile = (type: number, src: string): WebGLShader => {
    const sh = gl.createShader(type);
    if (!sh) throw new Error(`Failed to allocate WebGL2 shader (${label})`);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) ?? 'unknown shader error';
      gl.deleteShader(sh);
      throw new Error(`WebGL2 compile error (${label}): ${log}`);
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vertSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error(`Failed to allocate WebGL2 program (${label})`);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`WebGL2 link error (${label}): ${log}`);
  }
  const cache = new Map<string, WebGLUniformLocation | null>();
  return {
    program: prog,
    loc(name: string) {
      if (cache.has(name)) return cache.get(name) ?? null;
      const u = gl.getUniformLocation(prog, name);
      cache.set(name, u);
      return u;
    },
  };
}

interface MeshGpu {
  readonly vao: WebGLVertexArrayObject;
  readonly vb: WebGLBuffer;
  readonly ib: WebGLBuffer;
  readonly indexCount: number;
}

function bindMeshAttribs(gl: WebGL2RenderingContext, stride: number): void {
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 32);
}

function uploadMesh(gl: WebGL2RenderingContext, mesh: ProceduralMesh): MeshGpu {
  const vao = gl.createVertexArray();
  const vb = gl.createBuffer();
  const ib = gl.createBuffer();
  if (!vao || !vb || !ib) throw new Error('WebGL2 mesh buffer allocation failed');
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  bindMeshAttribs(gl, mesh.floatStride * 4);
  gl.bindVertexArray(null);
  return { vao, vb, ib, indexCount: mesh.indices.length };
}

function uploadInstancedMesh(
  gl: WebGL2RenderingContext,
  mesh: ProceduralMesh,
  instData: Float32Array | number,
  floatsPerInstance: 8 | 12,
  dynamic: boolean,
): MeshGpu & { readonly instBuf: WebGLBuffer } {
  const vao = gl.createVertexArray();
  const vb = gl.createBuffer();
  const ib = gl.createBuffer();
  const instBuf = gl.createBuffer();
  if (!vao || !vb || !ib || !instBuf) throw new Error('WebGL2 instanced buffer allocation failed');
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vb);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  bindMeshAttribs(gl, mesh.floatStride * 4);

  gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
  if (typeof instData === 'number') {
    gl.bufferData(gl.ARRAY_BUFFER, Math.max(48, instData), dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
  } else {
    const safeData = instData.byteLength > 0 ? instData : new Float32Array(floatsPerInstance);
    gl.bufferData(gl.ARRAY_BUFFER, safeData, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
  }
  const instStride = floatsPerInstance * 4;
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 4, gl.FLOAT, false, instStride, 0);
  gl.vertexAttribDivisor(4, 1);
  gl.enableVertexAttribArray(5);
  gl.vertexAttribPointer(5, 4, gl.FLOAT, false, instStride, 16);
  gl.vertexAttribDivisor(5, 1);
  if (floatsPerInstance === 12) {
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 4, gl.FLOAT, false, instStride, 32);
    gl.vertexAttribDivisor(6, 1);
  }
  gl.bindVertexArray(null);
  return { vao, vb, ib, instBuf, indexCount: mesh.indices.length };
}

function uploadRgba8(
  gl: WebGL2RenderingContext,
  bytes: Uint8Array,
  size: number,
  wrapMode: number,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('WebGL2 texture allocation failed');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

export function tryCreateApexWebGl2Renderer(
  canvas: HTMLCanvasElement,
  initialHeights: Float32Array,
  initialSize: number,
  initialMeta: TerrainChunkMeta,
  initialManifest: WfcSeedManifest,
  terrainHeightAt: (x: number, z: number) => number,
  departureSurface?: DepartureSurfaceSpec | null,
): ApexRenderer | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
  } catch {
    return null;
  }
  if (!gl) return null;

  let lost = false;
  const onLost = (ev: Event) => {
    ev.preventDefault();
    lost = true;
  };
  const onRestored = () => {
    lost = false;
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  const programs: GlProgramWrap[] = [];
  const buffers: WebGLBuffer[] = [];
  const vaos: WebGLVertexArrayObject[] = [];
  const textures: WebGLTexture[] = [];

  let hdrFbo: WebGLFramebuffer | null = null;
  let hdrColorTex: WebGLTexture | null = null;
  let hdrDepthTex: WebGLTexture | null = null;
  let hdrW = 0;
  let hdrH = 0;
  let hdrCapable = false;
  const destroyHdrTargets = () => {
    if (!gl) return;
    if (hdrFbo) gl.deleteFramebuffer(hdrFbo);
    if (hdrColorTex) gl.deleteTexture(hdrColorTex);
    if (hdrDepthTex) gl.deleteTexture(hdrDepthTex);
    hdrFbo = null;
    hdrColorTex = null;
    hdrDepthTex = null;
    hdrW = 0;
    hdrH = 0;
  };

  try {
    const glCtx = gl;
    glCtx.pixelStorei(glCtx.UNPACK_FLIP_Y_WEBGL, false);
    glCtx.depthRange(0, 1);

    // Probe optional float-buffer extension for HDR bloom + depth-masked crepuscular rays.
    hdrCapable = Boolean(glCtx.getExtension('EXT_color_buffer_float'));

    const skyProg = compileProgram(glCtx, fullscreenVertSrc, skyFragSrc, 'gl-sky');
    const terrainProg = compileProgram(glCtx, terrainVertSrc, terrainFragSrc, 'gl-terrain');
    const jetProg = compileProgram(glCtx, jetVertSrc, jetFragSrc, 'gl-jet');
    const bldgProg = compileProgram(glCtx, instBldgVertSrc, bldgFragSrc, 'gl-bldg');
    const shipProg = compileProgram(glCtx, instBldgVertSrc, shipFragSrc, 'gl-ship');
    const instSimpleProg = compileProgram(glCtx, instSimpleVertSrc, instSimpleFragSrc, 'gl-inst');
    const coneProg = compileProgram(glCtx, coneVertSrc, coneFragSrc, 'gl-cone');
    const vortexProg = compileProgram(glCtx, vortexVertSrc, vortexFragSrc, 'gl-vortex');
    const projProg = compileProgram(glCtx, projectileVertSrc, projectileFragSrc, 'gl-projectile');
    const postProg = compileProgram(glCtx, fullscreenVertSrc, postFragSrc, 'gl-post');
    programs.push(skyProg, terrainProg, jetProg, bldgProg, shipProg, instSimpleProg, coneProg, vortexProg, projProg, postProg);

    const emptyVao = glCtx.createVertexArray();
    if (!emptyVao) throw new Error('Failed to create fullscreen VAO');
    vaos.push(emptyVao);

    const procTex = getCachedProceduralTextures(512);
    const detailTex = uploadRgba8(glCtx, procTex.terrainDetail, 512, glCtx.REPEAT);
    const normalTex = uploadRgba8(glCtx, procTex.terrainNormal, 512, glCtx.REPEAT);
    const jetSkinTex = uploadRgba8(glCtx, procTex.jetSkin, 512, glCtx.REPEAT);
    const buildingTex = uploadRgba8(glCtx, procTex.building, 512, glCtx.REPEAT);
    const runwayTex = uploadRgba8(glCtx, procTex.runway, 512, glCtx.REPEAT);
    const brdfTex = uploadRgba8(glCtx, getCachedBakedBrdfLut(64) ?? bakeBrdfLut(64, 24), 64, glCtx.CLAMP_TO_EDGE);
    textures.push(detailTex, normalTex, jetSkinTex, buildingTex, runwayTex, brdfTex);

    const envW = 128; const envH = 64; const envMips = 5;
    const envTex = glCtx.createTexture();
    if (!envTex) throw new Error('Failed to create IBL env texture');
    glCtx.bindTexture(glCtx.TEXTURE_2D, envTex);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MIN_FILTER, glCtx.LINEAR_MIPMAP_LINEAR);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MAG_FILTER, glCtx.LINEAR);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_S, glCtx.REPEAT);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_T, glCtx.CLAMP_TO_EDGE);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MAX_LEVEL, envMips - 1);
    textures.push(envTex);

    const extent0 = Math.max(initialMeta.bounds.maxMeters[0] - initialMeta.bounds.minMeters[0], 1);
    const packedTerrain = packTerrainFieldTexture(initialHeights, initialSize, extent0);
    const terrainTex = glCtx.createTexture();
    if (!terrainTex) throw new Error('Failed to create terrain texture');
    glCtx.bindTexture(glCtx.TEXTURE_2D, terrainTex);
    glCtx.texImage2D(glCtx.TEXTURE_2D, 0, glCtx.RGBA32F, initialSize, initialSize, 0, glCtx.RGBA, glCtx.FLOAT, packedTerrain);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MIN_FILTER, glCtx.NEAREST);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MAG_FILTER, glCtx.NEAREST);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_S, glCtx.CLAMP_TO_EDGE);
    glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_T, glCtx.CLAMP_TO_EDGE);
    textures.push(terrainTex);

    const clipMesh = buildGeometryClipmapMesh(4, 60, 26);
    const clipVao = glCtx.createVertexArray();
    const clipVb = glCtx.createBuffer();
    const clipIb = glCtx.createBuffer();
    if (!clipVao || !clipVb || !clipIb) throw new Error('Failed to allocate clipmap buffers');
    glCtx.bindVertexArray(clipVao);
    glCtx.bindBuffer(glCtx.ARRAY_BUFFER, clipVb);
    glCtx.bufferData(glCtx.ARRAY_BUFFER, clipMesh.vertices, glCtx.STATIC_DRAW);
    glCtx.bindBuffer(glCtx.ELEMENT_ARRAY_BUFFER, clipIb);
    glCtx.bufferData(glCtx.ELEMENT_ARRAY_BUFFER, clipMesh.indices, glCtx.STATIC_DRAW);
    glCtx.enableVertexAttribArray(0);
    glCtx.vertexAttribPointer(0, 4, glCtx.FLOAT, false, 16, 0);
    glCtx.bindVertexArray(null);
    vaos.push(clipVao);
    buffers.push(clipVb, clipIb);

    const jetGpus = [
      uploadMesh(glCtx, buildFighterJetMesh()),
      uploadMesh(glCtx, buildDagger47Mesh()),
      uploadMesh(glCtx, buildStrike10Mesh()),
    ];
    const ordGpu = uploadMesh(glCtx, buildUnderwingMissileMesh());
    const plumeGpu = uploadMesh(glCtx, buildVfxConeMesh(20, 0, 1, 1.0, 0.08));
    const vaporGpu = uploadMesh(glCtx, buildVfxConeMesh(24, 0, 1, 0.25, 1.0));
    for (const m of [...jetGpus, ordGpu, plumeGpu, vaporGpu]) {
      vaos.push(m.vao);
      buffers.push(m.vb, m.ib);
    }

    const fleetBufs = createPackedFleetBuffers();
    const initBldg = buildBuildingInstances(initialManifest, terrainHeightAt, departureSurface);
    const bldgGpu = uploadInstancedMesh(glCtx, buildUnitBuildingBox(), initBldg.data, 12, false);
    const carrierGpu = uploadInstancedMesh(glCtx, buildCarrierMesh(), fleetBufs.carrierInstData.byteLength, 12, true);
    const ddgGpu = uploadInstancedMesh(glCtx, buildDestroyerMesh(), fleetBufs.ddgInstData.byteLength, 12, true);
    const rigGpu = uploadInstancedMesh(glCtx, buildOilRigMesh(), fleetBufs.rigInstData.byteLength, 12, true);
    const radarGpu = uploadInstancedMesh(glCtx, buildRadarDishMesh(), fleetBufs.radarInstData.byteLength, 12, true);
    const wakeGpu = uploadInstancedMesh(glCtx, buildShipWakeMesh(), fleetBufs.wakeInstData.byteLength, 8, true);

    const forest = buildForestInstances(
      initialMeta.seed,
      initialManifest.worldOriginMeters[0],
      initialManifest.worldOriginMeters[2],
      initialMeta.waterLevelMeters,
      terrainHeightAt,
    );
    const treeGpu = uploadInstancedMesh(glCtx, buildAlpineTreeMesh(), forest.data, 8, false);
    const boulders = buildBoulderInstances(
      initialMeta.seed,
      initialManifest.worldOriginMeters[0],
      initialManifest.worldOriginMeters[2],
      initialMeta.waterLevelMeters,
      terrainHeightAt,
    );
    const boulderGpu = uploadInstancedMesh(glCtx, buildBoulderMesh(), boulders.data, 8, false);
    const clouds = buildCloudInstances(initialMeta.seed);
    const cloudGpu = uploadInstancedMesh(glCtx, buildBillboardQuad(), clouds.data, 8, false);
    const gateGpu = uploadInstancedMesh(glCtx, buildRingGateMesh(24, 0.065), fleetBufs.gateInstData.byteLength, 8, true);
    const partGpu = uploadInstancedMesh(glCtx, buildBillboardQuad(), 640 * 8 * 4, 8, true);

    for (const m of [bldgGpu, carrierGpu, ddgGpu, rigGpu, radarGpu, wakeGpu, treeGpu, boulderGpu, cloudGpu, gateGpu, partGpu]) {
      vaos.push(m.vao);
      buffers.push(m.vb, m.ib, m.instBuf);
    }

    const vortexGpus: { vao: WebGLVertexArrayObject; vb: WebGLBuffer }[] = [];
    for (let i = 0; i < MAX_VORTEX_TRAILS; i++) {
      const vao = glCtx.createVertexArray();
      const vb = glCtx.createBuffer();
      if (!vao || !vb) throw new Error('Failed to allocate vortex buffer');
      glCtx.bindVertexArray(vao);
      glCtx.bindBuffer(glCtx.ARRAY_BUFFER, vb);
      glCtx.bufferData(glCtx.ARRAY_BUFFER, 2 * 84 * 6 * 6 * 4, glCtx.DYNAMIC_DRAW);
      glCtx.enableVertexAttribArray(0);
      glCtx.vertexAttribPointer(0, 3, glCtx.FLOAT, false, 24, 0);
      glCtx.enableVertexAttribArray(1);
      glCtx.vertexAttribPointer(1, 1, glCtx.FLOAT, false, 24, 12);
      glCtx.enableVertexAttribArray(2);
      glCtx.vertexAttribPointer(2, 2, glCtx.FLOAT, false, 24, 16);
      glCtx.bindVertexArray(null);
      vaos.push(vao);
      buffers.push(vb);
      vortexGpus.push({ vao, vb });
    }
    const projPool = new ProjectileVfxPool();
    const projVao = glCtx.createVertexArray();
    const projVb = glCtx.createBuffer();
    if (!projVao || !projVb) throw new Error('Failed to allocate projectile VFX buffer');
    glCtx.bindVertexArray(projVao);
    glCtx.bindBuffer(glCtx.ARRAY_BUFFER, projVb);
    glCtx.bufferData(glCtx.ARRAY_BUFFER, PROJECTILE_MAX_VERTS * PROJECTILE_FLOATS_PER_VERT * 4, glCtx.DYNAMIC_DRAW);
    glCtx.enableVertexAttribArray(0);
    glCtx.vertexAttribPointer(0, 3, glCtx.FLOAT, false, PROJECTILE_FLOATS_PER_VERT * 4, 0);
    glCtx.enableVertexAttribArray(1);
    glCtx.vertexAttribPointer(1, 1, glCtx.FLOAT, false, PROJECTILE_FLOATS_PER_VERT * 4, 12);
    glCtx.enableVertexAttribArray(2);
    glCtx.vertexAttribPointer(2, 4, glCtx.FLOAT, false, PROJECTILE_FLOATS_PER_VERT * 4, 16);
    glCtx.bindVertexArray(null);
    vaos.push(projVao);
    buffers.push(projVb);
    const missileQuatTmp: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };

    const ensureHdrTargets = (w: number, h: number): boolean => {
      if (!hdrCapable) return false;
      if (hdrFbo && hdrColorTex && hdrDepthTex && hdrW === w && hdrH === h) return true;
      destroyHdrTargets();
      const fbo = glCtx.createFramebuffer();
      const col = glCtx.createTexture();
      const dep = glCtx.createTexture();
      if (!fbo || !col || !dep) {
        hdrCapable = false;
        return false;
      }
      glCtx.bindTexture(glCtx.TEXTURE_2D, col);
      glCtx.texImage2D(glCtx.TEXTURE_2D, 0, glCtx.RGBA16F, w, h, 0, glCtx.RGBA, glCtx.HALF_FLOAT, null);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MIN_FILTER, glCtx.LINEAR);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MAG_FILTER, glCtx.LINEAR);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_S, glCtx.CLAMP_TO_EDGE);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_T, glCtx.CLAMP_TO_EDGE);

      glCtx.bindTexture(glCtx.TEXTURE_2D, dep);
      glCtx.texImage2D(glCtx.TEXTURE_2D, 0, glCtx.DEPTH_COMPONENT24, w, h, 0, glCtx.DEPTH_COMPONENT, glCtx.UNSIGNED_INT, null);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MIN_FILTER, glCtx.NEAREST);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_MAG_FILTER, glCtx.NEAREST);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_S, glCtx.CLAMP_TO_EDGE);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_WRAP_T, glCtx.CLAMP_TO_EDGE);
      glCtx.texParameteri(glCtx.TEXTURE_2D, glCtx.TEXTURE_COMPARE_MODE, glCtx.NONE);

      glCtx.bindFramebuffer(glCtx.FRAMEBUFFER, fbo);
      glCtx.framebufferTexture2D(glCtx.FRAMEBUFFER, glCtx.COLOR_ATTACHMENT0, glCtx.TEXTURE_2D, col, 0);
      glCtx.framebufferTexture2D(glCtx.FRAMEBUFFER, glCtx.DEPTH_ATTACHMENT, glCtx.TEXTURE_2D, dep, 0);
      const status = glCtx.checkFramebufferStatus(glCtx.FRAMEBUFFER);
      glCtx.bindFramebuffer(glCtx.FRAMEBUFFER, null);
      if (status !== glCtx.FRAMEBUFFER_COMPLETE) {
        glCtx.deleteFramebuffer(fbo);
        glCtx.deleteTexture(col);
        glCtx.deleteTexture(dep);
        hdrCapable = false;
        return false;
      }
      hdrFbo = fbo;
      hdrColorTex = col;
      hdrDepthTex = dep;
      hdrW = w;
      hdrH = h;
      return true;
    };

    const viewProj = new Float32Array(16);
    const sunViewProj = new Float32Array(16);
    const cameraRig = new SharedCameraRig();
    const ordTmp: MutableVec3 = { x: 0, y: 0, z: 0 };
    let lastIblBakeIsOcean: boolean | null = null;

    const renderer: ApexRenderer = {
      backend: 'webgl2',
      quality: 'standard',
      lastIblBakeTod: null,
      get contextLost() { return lost; },
      projectWorld(pos, width, height) {
        return projectWorldPoint(
          pos,
          [cameraRig.lastCamPos.x, cameraRig.lastCamPos.y, cameraRig.lastCamPos.z],
          viewProj,
          width,
          height,
        );
      },
      render(snapshot, terrainMeta, vortexPools, extra, width, height) {
        if (lost) return;
        const player = snapshot.entities[0];
        if (!player) return;

        const isOceanScene = Boolean(terrainMeta.hasWater);
        if (lastIblBakeIsOcean !== isOceanScene || shouldRebakeIbl(renderer.lastIblBakeTod, snapshot.atmosphere.timeOfDayHours, 0.08)) {
          const mips = getCachedBakedIblMips(isOceanScene, snapshot.atmosphere.timeOfDayHours, envW, envH, envMips)
            ?? bakeIblRadianceMipChain(snapshot.atmosphere, envW, envH, envMips, isOceanScene);
          glCtx.bindTexture(glCtx.TEXTURE_2D, envTex);
          for (let m = 0; m < mips.length; m++) {
            const lvl = mips[m];
            if (!lvl) continue;
            glCtx.texImage2D(glCtx.TEXTURE_2D, m, glCtx.RGBA8, lvl.width, lvl.height, 0, glCtx.RGBA, glCtx.UNSIGNED_BYTE, lvl.rgba8);
          }
          renderer.lastIblBakeTod = snapshot.atmosphere.timeOfDayHours;
          lastIblBakeIsOcean = isOceanScene;
        }

        const camRes = cameraRig.update(player, snapshot, extra.cameraMode, extra);
        const camWorldPos = camRes.camWorldPos;
        const renderQT = camRes.renderQuat;
        const aspect = width / Math.max(1, height);
        const qCfg = QUALITY_TIER_BUDGETS[renderer.quality];
        const wantsPost = qCfg.bloomEnabled || qCfg.shaftSteps > 0;
        const useHdrPost = wantsPost && ensureHdrTargets(width, height);
        const inlineToneMap = useHdrPost ? 0.0 : 1.0;

        writeCameraRelativeViewProj(renderQT, (camRes.fovDeg * Math.PI) / 180, aspect, 0.5, 48000, viewProj, 0, 'webgl');
        writeSunOrthoViewProj(snapshot.atmosphere.sunDirection, 2100, 100, 5600, sunViewProj, 0, 'webgl');
        const sunNdc = projectDirectionToNdc(snapshot.atmosphere.sunDirection, viewProj);
        const tExtent = Math.max(terrainMeta.bounds.maxMeters[0] - terrainMeta.bounds.minMeters[0], 1);
        const exposure = terrainMeta.hasWater ? 0.78 : 1.08;
        const waterLevel = terrainMeta.waterLevelMeters ?? -999;
        const interiorParallax = renderer.quality === 'portal-fast' ? 0.0 : 1.0;
        const stageStyle = extra.stageStyleId ?? 0;

        const { carrierCount, ddgCount, rigCount, wakeCount, radarCount, gateCount } =
          packFleetAndGates(extra.groundTargets, extra.gates, snapshot.simTimeSec, fleetBufs);
        if (carrierCount > 0) {
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, carrierGpu.instBuf);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, fleetBufs.carrierInstData.subarray(0, carrierCount * 12));
        }
        if (ddgCount > 0) {
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, ddgGpu.instBuf);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, fleetBufs.ddgInstData.subarray(0, ddgCount * 12));
        }
        if (rigCount > 0) {
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, rigGpu.instBuf);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, fleetBufs.rigInstData.subarray(0, rigCount * 12));
        }
        if (radarCount > 0) {
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, radarGpu.instBuf);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, fleetBufs.radarInstData.subarray(0, radarCount * 12));
        }
        if (wakeCount > 0) {
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, wakeGpu.instBuf);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, fleetBufs.wakeInstData.subarray(0, wakeCount * 8));
        }
        if (gateCount > 0) {
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, gateGpu.instBuf);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, fleetBufs.gateInstData.subarray(0, gateCount * 8));
        }
        const partCount = extra.particles.buildInstances(camWorldPos, extra.tracers, initBldg.beacons, snapshot.simTimeSec);
        if (partCount > 0) {
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, partGpu.instBuf);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, extra.particles.instanceData.subarray(0, partCount * 8));
        }

        // Bind target (linear HDR FBO when available, else backbuffer directly with inline ACES).
        glCtx.bindFramebuffer(glCtx.FRAMEBUFFER, useHdrPost ? hdrFbo : null);
        glCtx.viewport(0, 0, width, height);
        glCtx.depthMask(true); // Required in WebGL2 or clear(DEPTH_BUFFER_BIT) is a no-op!
        glCtx.clearColor(0.02, 0.04, 0.08, 1);
        glCtx.clear(glCtx.COLOR_BUFFER_BIT | glCtx.DEPTH_BUFFER_BIT);
        glCtx.disable(glCtx.BLEND);
        glCtx.disable(glCtx.CULL_FACE);

        // 1) Sky Dome
        glCtx.disable(glCtx.DEPTH_TEST);
        glCtx.depthMask(false);
        glCtx.useProgram(skyProg.program);
        glCtx.uniform4f(skyProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
        glCtx.uniform4f(skyProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
        glCtx.uniform4f(skyProg.loc('uAtmoParams'), snapshot.atmosphere.turbidity, snapshot.atmosphere.humidity, aspect, qCfg.shaftSteps);
        glCtx.uniform4f(skyProg.loc('uCamQuat'), renderQT[0], renderQT[1], renderQT[2], renderQT[3]);
        glCtx.uniform4f(skyProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
        glCtx.uniform4f(skyProg.loc('uSunScreen'), sunNdc[0], sunNdc[1], sunNdc[2], exposure);
        glCtx.uniform1f(skyProg.loc('uStageStyle'), stageStyle);
        glCtx.uniform1f(skyProg.loc('uToneMapInline'), inlineToneMap);
        glCtx.bindVertexArray(emptyVao);
        glCtx.drawArrays(glCtx.TRIANGLES, 0, 3);

        // 2) Geometry Clipmap Terrain + Ocean
        glCtx.enable(glCtx.DEPTH_TEST);
        glCtx.depthFunc(glCtx.LESS);
        glCtx.depthMask(true);
        glCtx.enable(glCtx.CULL_FACE);
        glCtx.cullFace(glCtx.BACK);
        glCtx.useProgram(terrainProg.program);
        glCtx.uniformMatrix4fv(terrainProg.loc('uViewProj'), false, viewProj);
        glCtx.uniform4f(terrainProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
        glCtx.uniform4f(terrainProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
        glCtx.uniform4f(terrainProg.loc('uTerrainParams'), terrainMeta.bounds.minMeters[0], terrainMeta.bounds.minMeters[2], tExtent, initialSize);
        glCtx.uniform4f(terrainProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
        glCtx.uniform4f(terrainProg.loc('uSunScreen'), sunNdc[0], sunNdc[1], sunNdc[2], exposure);
        glCtx.uniform1f(terrainProg.loc('uStageStyle'), stageStyle);
        glCtx.uniform1f(terrainProg.loc('uToneMapInline'), inlineToneMap);
        glCtx.activeTexture(glCtx.TEXTURE0); glCtx.bindTexture(glCtx.TEXTURE_2D, terrainTex); glCtx.uniform1i(terrainProg.loc('uTerrainField'), 0);
        glCtx.activeTexture(glCtx.TEXTURE1); glCtx.bindTexture(glCtx.TEXTURE_2D, detailTex); glCtx.uniform1i(terrainProg.loc('uDetailTex'), 1);
        glCtx.activeTexture(glCtx.TEXTURE2); glCtx.bindTexture(glCtx.TEXTURE_2D, normalTex); glCtx.uniform1i(terrainProg.loc('uNormalTex'), 2);
        const activeRingIdx = Math.max(0, Math.min(qCfg.ringCount, clipMesh.ringCount) - 1);
        const clipDrawCount = clipMesh.ringIndexCounts[activeRingIdx] ?? clipMesh.indices.length;
        glCtx.bindVertexArray(clipVao);
        glCtx.drawElements(glCtx.TRIANGLES, clipDrawCount, glCtx.UNSIGNED_INT, 0);

        // 3) WFC Airbase Buildings + Naval Fleet + Rotating Radars (with Interior Mapping!)
        if (initBldg.count > 0) {
          glCtx.enable(glCtx.CULL_FACE);
          glCtx.useProgram(bldgProg.program);
          glCtx.uniformMatrix4fv(bldgProg.loc('uViewProj'), false, viewProj);
          glCtx.uniform4f(bldgProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
          glCtx.uniform4f(bldgProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
          glCtx.uniform4f(bldgProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
          glCtx.uniform4f(bldgProg.loc('uSunScreen'), sunNdc[0], sunNdc[1], sunNdc[2], exposure);
          glCtx.uniform4f(bldgProg.loc('uPostParams'), qCfg.bloomEnabled ? 1 : 0, 0.44, stageStyle, interiorParallax);
          glCtx.uniform1f(bldgProg.loc('uIsShip'), 0.0);
          glCtx.uniform1f(bldgProg.loc('uToneMapInline'), inlineToneMap);
          glCtx.activeTexture(glCtx.TEXTURE0); glCtx.bindTexture(glCtx.TEXTURE_2D, envTex); glCtx.uniform1i(bldgProg.loc('uEnvTex'), 0);
          glCtx.activeTexture(glCtx.TEXTURE1); glCtx.bindTexture(glCtx.TEXTURE_2D, buildingTex); glCtx.uniform1i(bldgProg.loc('uBuildingTex'), 1);
          glCtx.activeTexture(glCtx.TEXTURE2); glCtx.bindTexture(glCtx.TEXTURE_2D, runwayTex); glCtx.uniform1i(bldgProg.loc('uRunwayTex'), 2);
          glCtx.bindVertexArray(bldgGpu.vao);
          glCtx.drawElementsInstanced(glCtx.TRIANGLES, bldgGpu.indexCount, glCtx.UNSIGNED_INT, 0, initBldg.count);
        }

        if (carrierCount > 0 || ddgCount > 0 || rigCount > 0 || radarCount > 0) {
          glCtx.disable(glCtx.CULL_FACE);
          glCtx.useProgram(shipProg.program);
          glCtx.uniformMatrix4fv(shipProg.loc('uViewProj'), false, viewProj);
          glCtx.uniform4f(shipProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
          glCtx.uniform4f(shipProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
          glCtx.uniform4f(shipProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
          glCtx.uniform4f(shipProg.loc('uSunScreen'), sunNdc[0], sunNdc[1], sunNdc[2], exposure);
          glCtx.uniform4f(shipProg.loc('uPostParams'), qCfg.bloomEnabled ? 1 : 0, 0.44, stageStyle, interiorParallax);
          glCtx.uniform1f(shipProg.loc('uIsShip'), 1.0);
          glCtx.uniform1f(shipProg.loc('uToneMapInline'), inlineToneMap);
          glCtx.activeTexture(glCtx.TEXTURE0); glCtx.bindTexture(glCtx.TEXTURE_2D, envTex); glCtx.uniform1i(shipProg.loc('uEnvTex'), 0);
          glCtx.activeTexture(glCtx.TEXTURE1); glCtx.bindTexture(glCtx.TEXTURE_2D, buildingTex); glCtx.uniform1i(shipProg.loc('uBuildingTex'), 1);
          glCtx.activeTexture(glCtx.TEXTURE2); glCtx.bindTexture(glCtx.TEXTURE_2D, runwayTex); glCtx.uniform1i(shipProg.loc('uRunwayTex'), 2);
          if (carrierCount > 0) { glCtx.bindVertexArray(carrierGpu.vao); glCtx.drawElementsInstanced(glCtx.TRIANGLES, carrierGpu.indexCount, glCtx.UNSIGNED_INT, 0, carrierCount); }
          if (ddgCount > 0) { glCtx.bindVertexArray(ddgGpu.vao); glCtx.drawElementsInstanced(glCtx.TRIANGLES, ddgGpu.indexCount, glCtx.UNSIGNED_INT, 0, ddgCount); }
          if (rigCount > 0) { glCtx.bindVertexArray(rigGpu.vao); glCtx.drawElementsInstanced(glCtx.TRIANGLES, rigGpu.indexCount, glCtx.UNSIGNED_INT, 0, rigCount); }
          if (radarCount > 0) { glCtx.bindVertexArray(radarGpu.vao); glCtx.drawElementsInstanced(glCtx.TRIANGLES, radarGpu.indexCount, glCtx.UNSIGNED_INT, 0, radarCount); }
        }

        // 4) Alpine Trees & Coastal Boulders (opaque)
        const treeDrawCount = Math.min(forest.count, qCfg.maxForestInstances);
        if (treeDrawCount > 0 || boulders.count > 0) {
          glCtx.useProgram(instSimpleProg.program);
          glCtx.uniformMatrix4fv(instSimpleProg.loc('uViewProj'), false, viewProj);
          glCtx.uniform4f(instSimpleProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
          glCtx.uniform4f(instSimpleProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
          glCtx.uniform4f(instSimpleProg.loc('uCamQuat'), renderQT[0], renderQT[1], renderQT[2], renderQT[3]);
          glCtx.uniform4f(instSimpleProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
          glCtx.uniform4f(instSimpleProg.loc('uSunScreen'), sunNdc[0], sunNdc[1], sunNdc[2], exposure);
          glCtx.uniform1f(instSimpleProg.loc('uStageStyle'), stageStyle);
          glCtx.uniform1f(instSimpleProg.loc('uToneMapInline'), inlineToneMap);
          if (treeDrawCount > 0) {
            glCtx.enable(glCtx.CULL_FACE);
            glCtx.uniform1i(instSimpleProg.loc('uMode'), 0);
            glCtx.bindVertexArray(treeGpu.vao);
            glCtx.drawElementsInstanced(glCtx.TRIANGLES, treeGpu.indexCount, glCtx.UNSIGNED_INT, 0, treeDrawCount);
          }
          if (boulders.count > 0) {
            glCtx.disable(glCtx.CULL_FACE);
            glCtx.uniform1i(instSimpleProg.loc('uMode'), 5);
            glCtx.bindVertexArray(boulderGpu.vao);
            glCtx.drawElementsInstanced(glCtx.TRIANGLES, boulderGpu.indexCount, glCtx.UNSIGNED_INT, 0, boulders.count);
          }
        }

        // 5) Fighter Jets & Underwing Ordnance (Phase 1 appearance parity)
        glCtx.disable(glCtx.CULL_FACE);
        const playerLivery = LIVERY_PRESETS[extra.liveryIndex] ?? LIVERY_PRESETS[0]!;
        const playerAirIdx = Math.max(0, Math.min(2, extra.aircraftIndex ?? 0));
        const startIdx = extra.cameraMode === 'cockpit' || extra.cameraMode === 'front' || (extra.cameraMode === 'crash' && !player.alive) ? 1 : 0;
        const drawCount = Math.min(snapshot.entities.length, MAX_RENDER_ENTITIES);

        glCtx.useProgram(jetProg.program);
        glCtx.uniformMatrix4fv(jetProg.loc('uViewProj'), false, viewProj);
        glCtx.uniform4f(jetProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
        glCtx.uniform4f(jetProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
        glCtx.uniform4f(jetProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
        glCtx.uniform4f(jetProg.loc('uSunScreen'), sunNdc[0], sunNdc[1], sunNdc[2], exposure);
        glCtx.uniform1f(jetProg.loc('uToneMapInline'), inlineToneMap);
        glCtx.activeTexture(glCtx.TEXTURE0); glCtx.bindTexture(glCtx.TEXTURE_2D, envTex); glCtx.uniform1i(jetProg.loc('uEnvTex'), 0);
        glCtx.activeTexture(glCtx.TEXTURE1); glCtx.bindTexture(glCtx.TEXTURE_2D, brdfTex); glCtx.uniform1i(jetProg.loc('uBrdfLut'), 1);
        glCtx.activeTexture(glCtx.TEXTURE2); glCtx.bindTexture(glCtx.TEXTURE_2D, jetSkinTex); glCtx.uniform1i(jetProg.loc('uJetSkinTex'), 2);

        for (let i = startIdx; i < drawCount; i++) {
          const e = snapshot.entities[i];
          if (!e) continue;
          const isMissile = e.kind === 'missile';
          if (isMissile) {
            const mStyle = getMissileStyle(e.id);
            writeMissileRenderQuat(e, missileQuatTmp);
            glCtx.uniform4f(jetProg.loc('uEntRelPos'), e.positionMeters[0] - camWorldPos[0], e.positionMeters[1] - camWorldPos[1], e.positionMeters[2] - camWorldPos[2], getMissileScale(mStyle));
            glCtx.uniform4f(jetProg.loc('uEntQuat'), missileQuatTmp.x, missileQuatTmp.y, missileQuatTmp.z, missileQuatTmp.w);
            glCtx.uniform4f(
              jetProg.loc('uEntTintAndFx'),
              mStyle === 4 ? 0.58 : mStyle === 3 ? 0.46 : 0.84,
              mStyle === 4 ? 0.24 : mStyle === 3 ? 0.52 : 0.89,
              mStyle === 4 ? 0.22 : mStyle === 3 ? 0.44 : 0.94,
              mStyle === 4 ? 0 : Math.min(0.65, e.vfx.shockDiamondIntensity),
            );
            glCtx.bindVertexArray(ordGpu.vao);
            glCtx.drawElements(glCtx.TRIANGLES, ordGpu.indexCount, glCtx.UNSIGNED_INT, 0);
            continue;
          }
          const mIdx = i === 0 ? playerAirIdx : e.kind === 'drone' ? 1 : 0;
          const jg = jetGpus[mIdx] ?? jetGpus[0]!;
          glCtx.uniform4f(jetProg.loc('uEntRelPos'), e.positionMeters[0] - camWorldPos[0], e.positionMeters[1] - camWorldPos[1], e.positionMeters[2] - camWorldPos[2], 1.0);
          glCtx.uniform4f(jetProg.loc('uEntQuat'), e.orientationQuat[0], e.orientationQuat[1], e.orientationQuat[2], e.orientationQuat[3]);
          glCtx.uniform4f(
            jetProg.loc('uEntTintAndFx'),
            e.kind === 'drone' ? 0.68 : playerLivery.rgb[0],
            e.kind === 'drone' ? 0.36 : playerLivery.rgb[1],
            e.kind === 'drone' ? 0.34 : playerLivery.rgb[2],
            e.vfx.shockDiamondIntensity,
          );
          glCtx.bindVertexArray(jg.vao);
          glCtx.drawElements(glCtx.TRIANGLES, jg.indexCount, glCtx.UNSIGNED_INT, 0);
        }

        if (player.alive && extra.cameraMode !== 'cockpit' && extra.cameraMode !== 'front') {
          const ordOffsets = getOrdnanceLocalOffsets(playerAirIdx);
          const ordActive = [
            (extra.ammoMissiles ?? 0) >= 1,
            (extra.ammoMissiles ?? 0) >= 2,
            (extra.ammoAgm ?? 0) >= 1,
            (extra.ammoAgm ?? 0) >= 2,
          ];
          glCtx.bindVertexArray(ordGpu.vao);
          for (let oi = 0; oi < MAX_ORDNANCE_SLOTS; oi++) {
            if (!ordActive[oi]) continue;
            const spec = ordOffsets[oi]!;
            quatRotateVec3Into(player.orientationQuat, spec[0], spec[1], spec[2], ordTmp);
            glCtx.uniform4f(jetProg.loc('uEntRelPos'), player.positionMeters[0] - camWorldPos[0] + ordTmp.x, player.positionMeters[1] - camWorldPos[1] + ordTmp.y, player.positionMeters[2] - camWorldPos[2] + ordTmp.z, spec[3] ? 1.25 : 0.85);
            glCtx.uniform4f(jetProg.loc('uEntQuat'), player.orientationQuat[0], player.orientationQuat[1], player.orientationQuat[2], player.orientationQuat[3]);
            glCtx.uniform4f(jetProg.loc('uEntTintAndFx'), spec[3] ? 0.25 : 0.88, spec[3] ? 0.28 : 0.88, spec[3] ? 0.24 : 0.90, 0);
            glCtx.drawElements(glCtx.TRIANGLES, ordGpu.indexCount, glCtx.UNSIGNED_INT, 0);
          }
        }

        // 6) Transparent Pass: Wakes, Sky Gates, Exhaust Flame (Phase 1.1), Vapor Cone, Vortices, Clouds, Particles
        glCtx.enable(glCtx.BLEND);
        glCtx.depthMask(false);
        glCtx.blendFunc(glCtx.ONE, glCtx.ONE_MINUS_SRC_ALPHA);

        if (wakeCount > 0 || gateCount > 0) {
          glCtx.useProgram(instSimpleProg.program);
          glCtx.uniformMatrix4fv(instSimpleProg.loc('uViewProj'), false, viewProj);
          glCtx.uniform4f(instSimpleProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
          glCtx.uniform4f(instSimpleProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
          glCtx.uniform4f(instSimpleProg.loc('uCamQuat'), renderQT[0], renderQT[1], renderQT[2], renderQT[3]);
          glCtx.uniform4f(instSimpleProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
          if (wakeCount > 0) {
            glCtx.uniform1i(instSimpleProg.loc('uMode'), 1);
            glCtx.bindVertexArray(wakeGpu.vao);
            glCtx.drawElementsInstanced(glCtx.TRIANGLES, wakeGpu.indexCount, glCtx.UNSIGNED_INT, 0, wakeCount);
          }
          if (gateCount > 0) {
            glCtx.uniform1i(instSimpleProg.loc('uMode'), 3);
            glCtx.bindVertexArray(gateGpu.vao);
            glCtx.drawElementsInstanced(glCtx.TRIANGLES, gateGpu.indexCount, glCtx.UNSIGNED_INT, 0, gateCount);
          }
        }

        // Continuous Phase 1.1 Exhaust Flame (additive)
        glCtx.blendFunc(glCtx.ONE, glCtx.ONE);
        glCtx.useProgram(coneProg.program);
        glCtx.uniformMatrix4fv(coneProg.loc('uViewProj'), false, viewProj);
        glCtx.uniform4f(coneProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
        glCtx.uniform4f(coneProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
        glCtx.uniform1f(coneProg.loc('uConeMode'), 0.0);
        glCtx.bindVertexArray(plumeGpu.vao);
        for (let i = startIdx; i < drawCount; i++) {
          const e = snapshot.entities[i];
          if (!e || e.vfx.shockDiamondIntensity < 0.02) continue;
          const isMissile = e.kind === 'missile';
          if (isMissile) {
            const mStyle = getMissileStyle(e.id);
            if (mStyle === 4) continue;
            writeMissileRenderQuat(e, missileQuatTmp);
            glCtx.uniform4f(coneProg.loc('uEntRelPos'), e.positionMeters[0] - camWorldPos[0], e.positionMeters[1] - camWorldPos[1], e.positionMeters[2] - camWorldPos[2], getMissileScale(mStyle));
            glCtx.uniform4f(coneProg.loc('uEntQuat'), missileQuatTmp.x, missileQuatTmp.y, missileQuatTmp.z, missileQuatTmp.w);
            glCtx.uniform4f(coneProg.loc('uEntTintAndFx'), 1, 1, 1, Math.min(0.65, e.vfx.shockDiamondIntensity));
            glCtx.uniform4f(coneProg.loc('uEntVfxMeta'), e.vfx.shockDiamondFrequency, 0, 1, 0.35);
            glCtx.uniform4f(coneProg.loc('uEntNozzleAnchor'), 0, 0, MISSILE_TAIL_LOCAL_Z, 0.30);
            glCtx.drawElements(glCtx.TRIANGLES, plumeGpu.indexCount, glCtx.UNSIGNED_INT, 0);
            continue;
          }
          const mIdx = i === 0 ? playerAirIdx : e.kind === 'drone' ? 1 : 0;
          const anchor = AIRCRAFT_VFX_ANCHORS[mIdx] ?? AIRCRAFT_VFX_ANCHORS[0]!;
          glCtx.uniform4f(coneProg.loc('uEntRelPos'), e.positionMeters[0] - camWorldPos[0], e.positionMeters[1] - camWorldPos[1], e.positionMeters[2] - camWorldPos[2], 1.0);
          glCtx.uniform4f(coneProg.loc('uEntQuat'), e.orientationQuat[0], e.orientationQuat[1], e.orientationQuat[2], e.orientationQuat[3]);
          glCtx.uniform4f(coneProg.loc('uEntTintAndFx'), 1, 1, 1, e.vfx.shockDiamondIntensity);
          glCtx.uniform4f(coneProg.loc('uEntVfxMeta'), e.vfx.shockDiamondFrequency, e.vfx.vaporConeIntensity, 0, anchor.vaporScale);
          glCtx.uniform4f(coneProg.loc('uEntNozzleAnchor'), anchor.nozzleLeft[0], anchor.nozzleLeft[1], anchor.nozzleLeft[2], anchor.nozzleRadiusScale);
          glCtx.drawElements(glCtx.TRIANGLES, plumeGpu.indexCount, glCtx.UNSIGNED_INT, 0);
          glCtx.uniform4f(coneProg.loc('uEntNozzleAnchor'), anchor.nozzleRight[0], anchor.nozzleRight[1], anchor.nozzleRight[2], anchor.nozzleRadiusScale);
          glCtx.drawElements(glCtx.TRIANGLES, plumeGpu.indexCount, glCtx.UNSIGNED_INT, 0);
        }

        // Vapor Cone + Wingtip Vortices
        glCtx.blendFunc(glCtx.ONE, glCtx.ONE_MINUS_SRC_ALPHA);
        glCtx.uniform1f(coneProg.loc('uConeMode'), 1.0);
        glCtx.bindVertexArray(vaporGpu.vao);
        for (let i = startIdx; i < drawCount; i++) {
          const e = snapshot.entities[i];
          if (!e || e.vfx.vaporConeIntensity < 0.02) continue;
          const mIdx = i === 0 ? playerAirIdx : e.kind === 'drone' ? 1 : 0;
          const anchor = AIRCRAFT_VFX_ANCHORS[mIdx] ?? AIRCRAFT_VFX_ANCHORS[0]!;
          glCtx.uniform4f(coneProg.loc('uEntRelPos'), e.positionMeters[0] - camWorldPos[0], e.positionMeters[1] - camWorldPos[1], e.positionMeters[2] - camWorldPos[2], e.kind === 'missile' ? 0.30 : 1.0);
          glCtx.uniform4f(coneProg.loc('uEntQuat'), e.orientationQuat[0], e.orientationQuat[1], e.orientationQuat[2], e.orientationQuat[3]);
          glCtx.uniform4f(coneProg.loc('uEntVfxMeta'), e.vfx.shockDiamondFrequency, e.vfx.vaporConeIntensity, 0, anchor.vaporScale);
          glCtx.drawElements(glCtx.TRIANGLES, vaporGpu.indexCount, glCtx.UNSIGNED_INT, 0);
        }

        glCtx.useProgram(vortexProg.program);
        glCtx.uniformMatrix4fv(vortexProg.loc('uViewProj'), false, viewProj);
        glCtx.uniform4f(vortexProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
        for (let i = 0; i < Math.min(vortexPools.length, MAX_VORTEX_TRAILS); i++) {
          const pool = vortexPools[i];
          const vg = vortexGpus[i];
          if (!pool || !vg) continue;
          const count = pool.buildCameraRelativeVertices(camWorldPos, camRes.right);
          if (count <= 0) continue;
          glCtx.bindVertexArray(vg.vao);
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, vg.vb);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, pool.vertexBuffer.subarray(0, count * 6));
          glCtx.drawArrays(glCtx.TRIANGLES, 0, count);
        }

        projPool.update(snapshot.entities, snapshot.simTimeSec, renderer.quality);
        const projVertCount = projPool.buildVertices(camWorldPos, camRes.right, extra.tracers, renderer.quality);
        if (projVertCount > 0) {
          glCtx.useProgram(projProg.program);
          glCtx.uniformMatrix4fv(projProg.loc('uViewProj'), false, viewProj);
          glCtx.uniform4f(projProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
          glCtx.uniform4f(projProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
          glCtx.uniform4f(projProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
          glCtx.bindVertexArray(projVao);
          glCtx.bindBuffer(glCtx.ARRAY_BUFFER, projVb);
          glCtx.bufferSubData(glCtx.ARRAY_BUFFER, 0, projPool.vertexBuffer.subarray(0, projVertCount * PROJECTILE_FLOATS_PER_VERT));
          glCtx.drawArrays(glCtx.TRIANGLES, 0, projVertCount);
        }

        // Clouds + Particles
        if (clouds.count > 0 || partCount > 0) {
          glCtx.useProgram(instSimpleProg.program);
          glCtx.uniformMatrix4fv(instSimpleProg.loc('uViewProj'), false, viewProj);
          glCtx.uniform4f(instSimpleProg.loc('uCamWorldPos'), camWorldPos[0], camWorldPos[1], camWorldPos[2], snapshot.simTimeSec);
          glCtx.uniform4f(instSimpleProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
          glCtx.uniform4f(instSimpleProg.loc('uCamQuat'), renderQT[0], renderQT[1], renderQT[2], renderQT[3]);
          glCtx.uniform4f(instSimpleProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
          glCtx.uniform1f(instSimpleProg.loc('uStageStyle'), stageStyle);
          if (clouds.count > 0) {
            glCtx.uniform1i(instSimpleProg.loc('uMode'), 2);
            glCtx.bindVertexArray(cloudGpu.vao);
            glCtx.drawElementsInstanced(glCtx.TRIANGLES, cloudGpu.indexCount, glCtx.UNSIGNED_INT, 0, clouds.count);
          }
          if (partCount > 0) {
            glCtx.uniform1i(instSimpleProg.loc('uMode'), 4);
            glCtx.bindVertexArray(partGpu.vao);
            glCtx.drawElementsInstanced(glCtx.TRIANGLES, partGpu.indexCount, glCtx.UNSIGNED_INT, 0, partCount);
          }
        }
        glCtx.depthMask(true);
        glCtx.disable(glCtx.BLEND);

        // 7) Optional HDR Bloom + Depth-Masked Crepuscular Rays + Filmic ACES Composite
        if (useHdrPost && hdrColorTex && hdrDepthTex) {
          glCtx.bindFramebuffer(glCtx.FRAMEBUFFER, null);
          glCtx.viewport(0, 0, width, height);
          glCtx.disable(glCtx.DEPTH_TEST);
          glCtx.depthMask(false);
          glCtx.useProgram(postProg.program);
          glCtx.uniform4f(postProg.loc('uSunDir'), snapshot.atmosphere.sunDirection[0], snapshot.atmosphere.sunDirection[1], snapshot.atmosphere.sunDirection[2], snapshot.atmosphere.timeOfDayHours);
          glCtx.uniform4f(postProg.loc('uAtmoParams'), snapshot.atmosphere.turbidity, snapshot.atmosphere.humidity, aspect, qCfg.shaftSteps);
          glCtx.uniform4f(postProg.loc('uSunScreen'), sunNdc[0], sunNdc[1], sunNdc[2], exposure);
          glCtx.uniform4f(postProg.loc('uClipParams'), qCfg.ringCount, clipMesh.gridN, 26, waterLevel);
          glCtx.uniform4f(postProg.loc('uPostParams'), qCfg.bloomEnabled ? 1 : 0, 0.44, isOceanScene ? 1 : 0, interiorParallax);
          glCtx.uniform2f(postProg.loc('uTexDims'), width, height);
          glCtx.activeTexture(glCtx.TEXTURE0); glCtx.bindTexture(glCtx.TEXTURE_2D, hdrColorTex); glCtx.uniform1i(postProg.loc('uHdrScene'), 0);
          glCtx.activeTexture(glCtx.TEXTURE1); glCtx.bindTexture(glCtx.TEXTURE_2D, hdrDepthTex); glCtx.uniform1i(postProg.loc('uSceneDepth'), 1);
          glCtx.bindVertexArray(emptyVao);
          glCtx.drawArrays(glCtx.TRIANGLES, 0, 3);
          glCtx.depthMask(true);
        }
      },
      dispose() {
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', onRestored);
        destroyHdrTargets();
        for (const p of programs) glCtx.deleteProgram(p.program);
        for (const t of textures) glCtx.deleteTexture(t);
        for (const b of buffers) glCtx.deleteBuffer(b);
        for (const v of vaos) glCtx.deleteVertexArray(v);
      },
    };
    return renderer;
  } catch (err) {
    console.warn('WEBGL2_INIT_FAILED:', err instanceof Error ? err.message : err);
    destroyHdrTargets();
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    return null;
  }
}
