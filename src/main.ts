import { renderHudOverlay } from './render/fallbackHud';
import { tryCreateWebGpuSkyRenderer } from './render/webgpuSky';
import type { PilotInput } from './sim/flight';
import { SimulationWorld } from './sim/world';
import { generateErodedTerrainChunk } from './terrain/erosion';
import { solveWfcAirbase } from './wfc/solver';

const WORLD_SEED = 20261228;

async function boot(): Promise<void> {
  const gpuCanvas = document.getElementById('gpu-canvas') as HTMLCanvasElement | null;
  const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement | null;
  if (!gpuCanvas || !hudCanvas) return;

  const hudCtx = hudCanvas.getContext('2d');
  if (!hudCtx) return;

  // Phase 1 startup bakes deterministic terrain erosion + WFC airbase manifest.
  // Phase 2 moves these bakes into dedicated Web Workers for full-resolution worlds.
  const terrain = generateErodedTerrainChunk({
    id: 'chunk-0-0',
    seed: WORLD_SEED,
    revision: 1,
    size: 64,
    chunkX: 0,
    chunkZ: 0,
    worldExtentMeters: 4096,
    erosion: {
      iterations: 2500,
      inertia: 0.08,
      sedimentCapacityFactor: 4.0,
      minSedimentCapacity: 0.01,
      erodeSpeed: 0.3,
      depositSpeed: 0.3,
      evaporateSpeed: 0.02,
      gravityMps2: 9.80665,
      dropletRadius: 3,
      maxLifetimeSteps: 32,
    },
  });

  const wfcManifest = solveWfcAirbase({
    id: 'base-alpha',
    seed: WORLD_SEED,
    revision: 1,
    baseName: 'APEX-ALPHA',
    gridWidth: 6,
    gridDepth: 6,
    cellSizeMeters: 48,
    worldOriginMeters: [0, 0, -600],
  });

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
    terrainHeightAt: terrain.sampleHeight,
  });

  const skyRenderer = await tryCreateWebGpuSkyRenderer(gpuCanvas);
  const backend: 'webgpu' | 'canvas2d-fallback' = skyRenderer ? 'webgpu' : 'canvas2d-fallback';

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
      throttle = world.player.throttle;
      afterburner = false;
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
    if (skyRenderer && playerSnap) {
      skyRenderer.render(
        playerSnap.orientationQuat,
        snapshot.atmosphere,
        gpuCanvas.width,
        gpuCanvas.height,
      );
    }
    renderHudOverlay(hudCtx, hudCanvas.width, hudCanvas.height, snapshot, {
      backend,
      terrainMeta: terrain.meta,
      wfcManifest,
      fps: smoothedFps,
    });

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void boot();
