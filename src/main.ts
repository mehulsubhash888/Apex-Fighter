import { createTerrainHeightSampler } from './render/clipmapMesh';
import { renderHudOverlay } from './render/fallbackHud';
import { tryCreateApexWebGpuRenderer, type QualityTier } from './render/renderer';
import { WingtipVortexPool } from './render/vfxBuffers';
import type { PilotInput } from './sim/flight';
import { SimulationWorld } from './sim/world';
import { WorldBakeClient } from './workers/bakeClient';

const WORLD_SEED = 20261228;
const WORLD_EXTENT_METERS = 4096;

async function boot(): Promise<void> {
  const gpuCanvas = document.getElementById('gpu-canvas') as HTMLCanvasElement | null;
  const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement | null;
  if (!gpuCanvas || !hudCanvas) return;

  const hudCtx = hudCanvas.getContext('2d');
  if (!hudCtx) return;

  // Bake eroded heightfield (128x128, 16k droplets) and WFC airbase manifest in a Web Worker
  // with automatic synchronous fallback if Workers are unavailable.
  const baker = new WorldBakeClient();
  const [terrain, wfcManifest] = await Promise.all([
    baker.bakeTerrain({
      id: 'chunk-0-0',
      seed: WORLD_SEED,
      revision: 1,
      size: 128,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: WORLD_EXTENT_METERS,
      erosion: {
        iterations: 16000,
        inertia: 0.08,
        sedimentCapacityFactor: 4.0,
        minSedimentCapacity: 0.01,
        erodeSpeed: 0.3,
        depositSpeed: 0.3,
        evaporateSpeed: 0.02,
        gravityMps2: 9.80665,
        dropletRadius: 3,
        maxLifetimeSteps: 40,
      },
    }),
    baker.bakeWfc({
      id: 'base-alpha',
      seed: WORLD_SEED,
      revision: 1,
      baseName: 'APEX-ALPHA',
      gridWidth: 8,
      gridDepth: 8,
      cellSizeMeters: 48,
      worldOriginMeters: [0, 0, -680],
    }),
  ]);
  const bakeMode = baker.usingWorker ? 'WORKER' : 'SYNC';
  const terrainHeightAt = createTerrainHeightSampler(terrain.heights, terrain.size, terrain.meta);

  const world = new SimulationWorld({
    id: 'apex-solo',
    seed: WORLD_SEED,
    mode: 'solo-offline',
    shardId: null,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: 16.5,
    humidity: 0.72,
    turbidity: 2.8,
    terrainHeightAt,
  });

  const renderer = await tryCreateApexWebGpuRenderer(
    gpuCanvas,
    terrain.heights,
    terrain.size,
    terrain.meta,
    wfcManifest,
    terrainHeightAt,
  );
  const backend: 'webgpu' | 'canvas2d-fallback' = renderer ? 'webgpu' : 'canvas2d-fallback';
  const vortices = new WingtipVortexPool();
  let quality: QualityTier = renderer?.quality ?? 'high';

  const keys = new Set<string>();
  let throttle = world.player.throttle;
  let afterburner = false;
  let seq = 0;

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyF' && !e.repeat) {
      afterburner = !afterburner;
    }
    if (e.code === 'Space' && !e.repeat) {
      world.resetPlayer();
      vortices.clear();
      throttle = world.player.throttle;
      afterburner = false;
    }
    if (e.code === 'Digit1') {
      quality = 'low';
      if (renderer) renderer.quality = quality;
    } else if (e.code === 'Digit2') {
      quality = 'medium';
      if (renderer) renderer.quality = quality;
    } else if (e.code === 'Digit3') {
      quality = 'high';
      if (renderer) renderer.quality = quality;
    }
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (gpuCanvas.width !== w || gpuCanvas.height !== h) {
      gpuCanvas.width = w;
      gpuCanvas.height = h;
    }
    if (hudCanvas.width !== w || hudCanvas.height !== h) {
      hudCanvas.width = w;
      hudCanvas.height = h;
    }
  };
  resize();
  window.addEventListener('resize', resize);

  window.addEventListener('beforeunload', () => {
    renderer?.dispose();
    baker.dispose();
  });

  let prevMs = performance.now();
  let smoothedFps = 60;

  const frame = (nowMs: number) => {
    const rawDt = Math.max(0.001, (nowMs - prevMs) * 0.001);
    prevMs = nowMs;
    smoothedFps = smoothedFps * 0.92 + (1 / rawDt) * 0.08;

    const clampedFrameDt = Math.min(rawDt, 0.05);
    if (keys.has('ShiftLeft') || keys.has('ShiftRight')) {
      throttle = Math.min(1, throttle + 0.45 * clampedFrameDt);
    }
    if (keys.has('ControlLeft') || keys.has('ControlRight')) {
      throttle = Math.max(0, throttle - 0.45 * clampedFrameDt);
    }
    if (keys.has('KeyT')) {
      world.advanceTimeOfDay(clampedFrameDt * 2.5);
    }

    const input: PilotInput = {
      seq: ++seq,
      pitch: (keys.has('KeyS') ? 1 : 0) - (keys.has('KeyW') ? 1 : 0),
      roll: (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0),
      yaw: (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0),
      throttle,
      afterburner,
    };

    world.advanceFrame(rawDt, input);
    const snapshot = world.createSnapshot();
    const playerSnap = snapshot.entities[0];
    if (playerSnap) {
      vortices.update(
        playerSnap.positionMeters,
        playerSnap.orientationQuat,
        playerSnap.vfx.wingtipVortexIntensity,
        clampedFrameDt,
      );
    }
    if (renderer) {
      renderer.render(snapshot, terrain.meta, vortices, gpuCanvas.width, gpuCanvas.height);
    }
    renderHudOverlay(hudCtx, hudCanvas.width, hudCanvas.height, snapshot, {
      backend,
      terrainMeta: terrain.meta,
      wfcManifest,
      fps: smoothedFps,
      quality,
      bakeMode,
    });

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void boot();
