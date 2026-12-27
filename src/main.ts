import { JetAudioEngine } from './audio/jetAudio';
import { LoopbackShardTransport, PredictionClient } from './net/predictionClient';
import { SpatialShardServer } from './net/shardServer';
import { createTerrainHeightSampler } from './render/clipmapMesh';
import { renderHudOverlay } from './render/fallbackHud';
import { ParticlePool } from './render/particlePool';
import { tryCreateApexWebGpuRenderer, type CameraViewMode, type QualityTier } from './render/renderer';
import { WingtipVortexPool } from './render/vfxBuffers';
import { FIXED_DT_SEC } from './sim/constants';
import type { PilotInput } from './sim/flight';
import { SimulationWorld } from './sim/world';
import { WorldBakeClient } from './workers/bakeClient';

const WORLD_SEED = 20261228;
const WORLD_EXTENT_METERS = 4096;
const AIRBASE_CENTER_X = 0;
const AIRBASE_CENTER_Z = -480;
const AIRBASE_PLATEAU_HEIGHT = 96;

async function boot(): Promise<void> {
  const gpuCanvas = document.getElementById('gpu-canvas') as HTMLCanvasElement | null;
  const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement | null;
  const titleOverlay = document.getElementById('title-overlay') as HTMLDivElement | null;
  const playBtn = document.getElementById('play-btn') as HTMLButtonElement | null;
  if (!gpuCanvas || !hudCanvas) return;

  const hudCtx = hudCanvas.getContext('2d');
  if (!hudCtx) return;

  // High-resolution 256x256 / 48,000-drop hydraulic eroded alpine canyon baked off-thread!
  const baker = new WorldBakeClient();
  const [terrain, wfcManifest] = await Promise.all([
    baker.bakeTerrain({
      id: 'chunk-0-0',
      seed: WORLD_SEED,
      revision: 1,
      size: 256,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: WORLD_EXTENT_METERS,
      erosion: {
        iterations: 48000,
        inertia: 0.08,
        sedimentCapacityFactor: 4.0,
        minSedimentCapacity: 0.01,
        erodeSpeed: 0.3,
        depositSpeed: 0.3,
        evaporateSpeed: 0.02,
        gravityMps2: 9.80665,
        dropletRadius: 3,
        maxLifetimeSteps: 48,
      },
      airbasePlateau: {
        centerX: AIRBASE_CENTER_X,
        centerZ: AIRBASE_CENTER_Z,
        halfWidthMeters: 220,
        halfDepthMeters: 220,
        blendMarginMeters: 160,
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
    timeOfDayHours: 17.28, // Golden-hour sun low straight down the alpine canyon!
    humidity: 0.85,
    turbidity: 3.4,
    terrainHeightAt,
    spawnAiCount: 3,
  });
  world.syncGroundTargetsFromManifest(wfcManifest);

  const shardServer = new SpatialShardServer({
    seed: WORLD_SEED,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: 17.28,
    humidity: 0.85,
    turbidity: 3.4,
    terrainHeightAt,
  });
  shardServer.addClient('player-1', 'local', [0, 310, 620], 'jet');
  shardServer.addClient('wingman-2', 'peer-2', [115, 345, 290], 'jet');
  shardServer.addClient('bandit-3', 'peer-3', [-155, 385, -140], 'drone');
  shardServer.addClient('bandit-4', 'peer-4', [3400, 400, -3200], 'drone');

  const loopback = new LoopbackShardTransport({
    server: shardServer,
    clientId: 'player-1',
    rttMs: 60,
    jitterMs: 12,
    dropRate: 0.05,
    seed: WORLD_SEED,
  });
  const predictor = new PredictionClient('player-1', 0.85, terrainHeightAt);

  const renderer = await tryCreateApexWebGpuRenderer(
    gpuCanvas,
    terrain.heights,
    terrain.size,
    terrain.meta,
    wfcManifest,
    terrainHeightAt,
  );
  const backend: 'webgpu' | 'canvas2d-fallback' = renderer ? 'webgpu' : 'canvas2d-fallback';

  // 4 simultaneous sweeping Wingtip Vortex trails (player + 3 AI formation wingmen!)
  const vortexPools = [
    new WingtipVortexPool(),
    new WingtipVortexPool(),
    new WingtipVortexPool(),
    new WingtipVortexPool(),
  ];
  const particles = new ParticlePool();
  const audio = new JetAudioEngine();

  let quality: QualityTier = renderer?.quality ?? 'high';
  let isPlaying = false;
  let cameraMode: CameraViewMode = 'orbit';
  let preferredCam: CameraViewMode = 'chase';
  let showDebug = false;
  let shardLoopbackActive = false;

  // Mouse steering is opt-in (Tab) so it NEVER fights WASD / Arrow keyboard flight!
  let mouseAimEnabled = false;
  let mouseNormX = 0;
  let mouseNormY = 0;
  let mouseDownLeft = false;

  const keys = new Set<string>();
  let throttle = world.player.throttle;
  let afterburner = true;
  let seq = 0;

  const startPlay = () => {
    audio.unlock();
    if (isPlaying) return;
    isPlaying = true;
    afterburner = true;
    cameraMode = preferredCam;
    titleOverlay?.classList.add('hidden');
  };
  playBtn?.addEventListener('click', startPlay);

  const BLOCK_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']);
  window.addEventListener('keydown', (e) => {
    if (BLOCK_KEYS.has(e.code)) e.preventDefault();
    audio.unlock();
    if (!isPlaying && (e.code === 'Enter' || e.code === 'Space')) { startPlay(); return; }
    if (e.code === 'Tab' && !e.repeat) mouseAimEnabled = !mouseAimEnabled;
    if (e.code === 'KeyF' && !e.repeat) afterburner = !afterburner;
    if (e.code === 'KeyM' && !e.repeat) audio.muted = !audio.muted;
    if (e.code === 'F3' && !e.repeat) { e.preventDefault(); showDebug = !showDebug; }
    if (e.code === 'KeyC' && !e.repeat) {
      preferredCam = preferredCam === 'chase' ? 'cockpit' : 'chase';
      if (isPlaying) cameraMode = preferredCam;
    }
    if (e.code === 'KeyX' && !e.repeat && isPlaying) {
      if (world.deployFlares()) audio.playFlarePop();
    }
    if (e.code === 'KeyN' && !e.repeat) {
      shardLoopbackActive = !shardLoopbackActive;
      world.mode = shardLoopbackActive ? 'multiplayer-shard' : 'solo-offline';
      world.shardId = shardLoopbackActive ? shardServer.getClientShard('player-1') : null;
      predictor.clear();
    }
    if ((e.code === 'KeyJ' || e.code === 'Enter') && !e.repeat && isPlaying) {
      if (world.fireMissile()) audio.playMissileLaunch();
    }
    if (e.code === 'KeyR' && !e.repeat) {
      world.resetPlayer();
      for (const vp of vortexPools) vp.clear();
      particles.clear();
      throttle = world.player.throttle;
      afterburner = true;
      predictor.clear();
    }
    if (e.code === 'Digit1') { quality = 'low'; if (renderer) renderer.quality = quality; }
    else if (e.code === 'Digit2') { quality = 'medium'; if (renderer) renderer.quality = quality; }
    else if (e.code === 'Digit3') { quality = 'high'; if (renderer) renderer.quality = quality; }
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  window.addEventListener('mousemove', (e) => {
    if (!isPlaying || !mouseAimEnabled) return;
    mouseNormX = Math.max(-1, Math.min(1, (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1));
    mouseNormY = Math.max(-1, Math.min(1, (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1));
  });
  window.addEventListener('mouseleave', () => { mouseDownLeft = false; });
  window.addEventListener('mousedown', (e) => {
    if (!isPlaying) return;
    audio.unlock();
    if (e.button === 0) mouseDownLeft = true;
    else if (e.button === 2) { if (world.fireMissile()) audio.playMissileLaunch(); }
  });
  window.addEventListener('mouseup', (e) => { if (e.button === 0) mouseDownLeft = false; });
  window.addEventListener('contextmenu', (e) => { if (isPlaying) e.preventDefault(); });

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));
    if (gpuCanvas.width !== w || gpuCanvas.height !== h) { gpuCanvas.width = w; gpuCanvas.height = h; }
    if (hudCanvas.width !== w || hudCanvas.height !== h) { hudCanvas.width = w; hudCanvas.height = h; }
  };
  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('beforeunload', () => {
    renderer?.dispose(); baker.dispose(); loopback.dispose(); audio.dispose();
  });

  // Pre-seed beautiful sweeping opening trails during boot!
  for (let pre = 0; pre < 18; pre++) {
    world.stepFixed({ seq: pre, pitch: 0.02, roll: 0, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC);
    const s = world.createSnapshot();
    for (let i = 0; i < Math.min(s.entities.length, vortexPools.length); i++) {
      const e = s.entities[i];
      if (e && e.kind !== 'missile') vortexPools[i]?.update(e.positionMeters, e.orientationQuat, 0.72, FIXED_DT_SEC);
    }
  }

  let prevMs = performance.now();
  let smoothedFps = 60;
  let smokePulseTimer = 0;

  const frame = (nowMs: number) => {
    const rawDt = Math.max(0.001, (nowMs - prevMs) * 0.001);
    prevMs = nowMs;
    smoothedFps = smoothedFps * 0.92 + (1 / rawDt) * 0.08;
    const clampedFrameDt = Math.min(rawDt, 0.05);

    if (isPlaying) {
      if (keys.has('ShiftLeft') || keys.has('ShiftRight')) throttle = Math.min(1, throttle + 0.45 * clampedFrameDt);
      if (keys.has('ControlLeft') || keys.has('ControlRight')) throttle = Math.max(0.25, throttle - 0.45 * clampedFrameDt);
      if (keys.has('KeyT')) world.advanceTimeOfDay(clampedFrameDt * 2.5);
      if (mouseDownLeft || keys.has('Space')) { if (world.fireCannon()) audio.playCannonShot(); }
    }

    // W / ArrowUp = +1 (CLIMB UP), S / ArrowDown = -1 (DIVE DOWN), A/D/Left/Right = BANK.
    let pitchCmd = 0; let rollCmd = 0; let yawCmd = 0;
    if (isPlaying) {
      pitchCmd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      rollCmd = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      yawCmd = (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0);
      if (mouseAimEnabled && pitchCmd === 0 && Math.abs(mouseNormY) > 0.08) pitchCmd = -mouseNormY;
      if (mouseAimEnabled && rollCmd === 0 && Math.abs(mouseNormX) > 0.08) rollCmd = mouseNormX;
    } else {
      // Gentle scenic valley cruise during Title Screen flyover!
      pitchCmd = Math.sin(world.simTimeSec * 0.4) * 0.08;
      rollCmd = Math.sin(world.simTimeSec * 0.25) * 0.25;
      yawCmd = 0;
      throttle = 0.88;
      afterburner = true;
    }

    const input: PilotInput = { seq: ++seq, pitch: pitchCmd, roll: rollCmd, yaw: yawCmd, throttle, afterburner };
    const steps = world.advanceFrame(rawDt, input);
    if (isPlaying && shardLoopbackActive) {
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

    for (const ev of world.drainEvents()) {
      switch (ev.kind) {
        case 'explosion': particles.spawnExplosion(ev.position, ev.intensity); audio.playExplosion(); break;
        case 'flare-pop': particles.spawnFlares(ev.position); break;
        case 'gate-pass': audio.playGateChime(); break;
        case 'sonic-boom': audio.playBoomThump(); break;
        default: break;
      }
    }
    smokePulseTimer -= clampedFrameDt;
    if (smokePulseTimer <= 0) {
      smokePulseTimer = 0.22;
      for (const gt of world.groundTargets) if (!gt.alive) particles.spawnSmokePuff(gt.position);
    }
    particles.update(clampedFrameDt);

    const remoteEntities = isPlaying && shardLoopbackActive ? predictor.sampleRemoteEntities(world.simTimeSec) : undefined;
    const snapshot = world.createSnapshot(remoteEntities);
    for (let i = 0; i < Math.min(snapshot.entities.length, vortexPools.length); i++) {
      const e = snapshot.entities[i];
      if (e && e.kind !== 'missile') {
        vortexPools[i]?.update(e.positionMeters, e.orientationQuat, Math.max(0.45, e.vfx.wingtipVortexIntensity), clampedFrameDt);
      }
    }

    const playerSnap = snapshot.entities[0];
    if (playerSnap && isPlaying) {
      audio.update(playerSnap.throttle, playerSnap.vfx.afterburner, playerSnap.vfx.mach, world.incomingWarning || world.pullUpWarning, clampedFrameDt);
    }

    if (renderer) {
      renderer.render(
        snapshot, terrain.meta, vortexPools,
        { gates: world.gates, groundTargets: world.groundTargets, tracers: world.tracers, particles, cameraMode, screenShake: isPlaying ? world.screenShake : 0 },
        gpuCanvas.width, gpuCanvas.height,
      );
    }

    const netStats = loopback.getStats();
    renderHudOverlay(hudCtx, hudCanvas.width, hudCanvas.height, snapshot, {
      backend, terrainMeta: terrain.meta, wfcManifest, fps: smoothedFps, quality, bakeMode,
      score: world.score, hits: world.hits, combo: world.combo, wave: world.wave,
      ammoMissiles: world.ammoMissiles, ammoFlares: world.ammoFlares,
      lockedTargetId: world.lockedTargetId, lockStrength: world.lockStrength,
      hitMarker: world.hitMarkerTimerSec > 0, pullUp: world.pullUpWarning, incomingMissile: world.incomingWarning,
      rttMs: shardLoopbackActive ? netStats.rttMs : 0, packetsRx: shardLoopbackActive ? netStats.packetsReceived : 0,
      handoffs: shardLoopbackActive ? shardServer.handoffCount : 0,
      muted: audio.muted, showDebug, isPlaying,
      gates: world.gates, groundTargets: world.groundTargets,
      projectWorld: (pos) => renderer ? renderer.projectWorld(pos, hudCanvas.width, hudCanvas.height) : { x: 0, y: 0, visible: false },
      mouseAimActive: isPlaying && mouseAimEnabled,
      mouseNormX, mouseNormY,
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

void boot();
