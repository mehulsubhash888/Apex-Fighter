import { JetAudioEngine } from './audio/jetAudio';
import { LoopbackShardTransport, PredictionClient } from './net/predictionClient';
import { SpatialShardServer } from './net/shardServer';
import { createTerrainHeightSampler } from './render/clipmapMesh';
import { renderHudOverlay } from './render/fallbackHud';
import { tryCreateApexWebGpuRenderer, type QualityTier } from './render/renderer';
import { WingtipVortexPool } from './render/vfxBuffers';
import { FIXED_DT_SEC } from './sim/constants';
import type { PilotInput } from './sim/flight';
import { SimulationWorld } from './sim/world';
import { WorldBakeClient } from './workers/bakeClient';

const WORLD_SEED = 20261228;
const WORLD_EXTENT_METERS = 4096;
const AIRBASE_CENTER_X = 0;
const AIRBASE_CENTER_Z = -680;
const AIRBASE_PLATEAU_HEIGHT = 96;

async function boot(): Promise<void> {
  const gpuCanvas = document.getElementById('gpu-canvas') as HTMLCanvasElement | null;
  const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement | null;
  if (!gpuCanvas || !hudCanvas) return;

  const hudCtx = hudCanvas.getContext('2d');
  if (!hudCtx) return;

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
      airbasePlateau: {
        centerX: AIRBASE_CENTER_X,
        centerZ: AIRBASE_CENTER_Z,
        halfWidthMeters: 220,
        halfDepthMeters: 220,
        blendMarginMeters: 200,
        heightMeters: AIRBASE_PLATEAU_HEIGHT,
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
      worldOriginMeters: [AIRBASE_CENTER_X, AIRBASE_PLATEAU_HEIGHT, AIRBASE_CENTER_Z],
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
    timeOfDayHours: 16.7,
    humidity: 0.78,
    turbidity: 2.9,
    terrainHeightAt,
    spawnAiCount: 3,
  });

  // Simulated authoritative spatial shard server (zero external network!) toggled live via N.
  const shardServer = new SpatialShardServer({
    seed: WORLD_SEED,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: 16.7,
    humidity: 0.78,
    turbidity: 2.9,
    terrainHeightAt,
  });
  shardServer.addClient('player-1', 'local', [0, 340, 120], 'jet');
  shardServer.addClient('wingman-2', 'peer-2', [240, 360, -450], 'jet');
  shardServer.addClient('bandit-3', 'peer-3', [-380, 390, -760], 'drone');
  shardServer.addClient('bandit-4', 'peer-4', [3400, 400, -3200], 'drone'); // Outside AOI initially.

  const loopback = new LoopbackShardTransport({
    server: shardServer,
    clientId: 'player-1',
    rttMs: 60,
    jitterMs: 12,
    dropRate: 0.05,
    seed: WORLD_SEED,
  });
  const predictor = new PredictionClient('player-1', 0.78, terrainHeightAt);
  let shardLoopbackActive = false;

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
  const audio = new JetAudioEngine();
  let quality: QualityTier = renderer?.quality ?? 'high';

  const keys = new Set<string>();
  let throttle = world.player.throttle;
  let afterburner = false;
  let seq = 0;

  window.addEventListener('keydown', (e) => {
    audio.unlock();
    if (e.code === 'KeyF' && !e.repeat) {
      afterburner = !afterburner;
    }
    if (e.code === 'KeyM' && !e.repeat) {
      audio.muted = !audio.muted;
    }
    if (e.code === 'KeyN' && !e.repeat) {
      shardLoopbackActive = !shardLoopbackActive;
      world.mode = shardLoopbackActive ? 'multiplayer-shard' : 'solo-offline';
      world.shardId = shardLoopbackActive ? shardServer.getClientShard('player-1') : null;
      predictor.clear();
    }
    if ((e.code === 'KeyJ' || e.code === 'Enter') && !e.repeat) {
      if (world.fireMissile()) audio.playMissileLaunch();
    }
    if (e.code === 'Space' && !e.repeat) {
      world.resetPlayer();
      vortices.clear();
      throttle = world.player.throttle;
      afterburner = false;
      predictor.clear();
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
  window.addEventListener('pointerdown', () => {
    audio.unlock();
    if (world.fireMissile()) audio.playMissileLaunch();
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
    loopback.dispose();
    audio.dispose();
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
      world.advanceTimeOfDay(clampedFrameDt * 3.0);
    }

    const input: PilotInput = {
      seq: ++seq,
      pitch: (keys.has('KeyS') ? 1 : 0) - (keys.has('KeyW') ? 1 : 0),
      roll: (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0),
      yaw: (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0),
      throttle,
      afterburner,
    };

    const steps = world.advanceFrame(rawDt, input);
    if (shardLoopbackActive) {
      predictor.recordPredictedInput(input);
      loopback.sendInput(input);
      for (let s = 0; s < steps; s++) loopback.tickNetwork(FIXED_DT_SEC);
      const serverSnap = loopback.pollSnapshot();
      if (serverSnap) {
        predictor.reconcileLocal(world.player, serverSnap);
        predictor.ingestRemoteEntities(serverSnap);
        world.shardId = serverSnap.shardId;
      }
    }

    const remoteEntities = shardLoopbackActive
      ? predictor.sampleRemoteEntities(world.simTimeSec)
      : undefined;
    const snapshot = world.createSnapshot(remoteEntities);
    const playerSnap = snapshot.entities[0];
    if (playerSnap) {
      vortices.update(
        playerSnap.positionMeters,
        playerSnap.orientationQuat,
        playerSnap.vfx.wingtipVortexIntensity,
        clampedFrameDt,
      );
      audio.update(playerSnap.throttle, playerSnap.vfx.afterburner, playerSnap.vfx.mach);
    }

    if (renderer) {
      renderer.render(snapshot, terrain.meta, vortices, gpuCanvas.width, gpuCanvas.height);
    }

    const netStats = loopback.getStats();
    renderHudOverlay(hudCtx, hudCanvas.width, hudCanvas.height, snapshot, {
      backend,
      terrainMeta: terrain.meta,
      wfcManifest,
      fps: smoothedFps,
      quality,
      bakeMode,
      score: world.score,
      hits: world.hits,
      lockedTargetId: world.lockedTargetId,
      rttMs: shardLoopbackActive ? netStats.rttMs : 0,
      packetsRx: shardLoopbackActive ? netStats.packetsReceived : 0,
      handoffs: shardLoopbackActive ? shardServer.handoffCount : 0,
      muted: audio.muted,
    });

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void boot();
