import type { QualityTier } from '../shared/QualityTier';
import { JetAudioEngine } from './audio/jetAudio';
import { LoopbackShardTransport, PredictionClient } from './net/predictionClient';
import { SpatialShardServer } from './net/shardServer';
import { createPlatformAdapter } from './platform/index';
import { createTerrainHeightSampler } from './render/clipmapMesh';
import { renderHudOverlay } from './render/fallbackHud';
import { ParticlePool } from './render/particlePool';
import { tryCreateApexWebGpuRenderer, type ApexWebGpuRenderer, type CameraViewMode } from './render/renderer';
import { WingtipVortexPool } from './render/vfxBuffers';
import { FIXED_DT_SEC } from './sim/constants';
import type { PilotInput } from './sim/flight';
import { SimulationWorld } from './sim/world';
import { LIVERY_PRESETS, type HangarProgress, type SortieId } from './sim/worldEvents';
import { WorldBakeClient } from './workers/bakeClient';

const WORLD_SEED = 20261228;
const WORLD_EXTENT_METERS = 4096;
const STORAGE_KEY_HANGAR = 'apex_hangar_v1';

interface LoadedSortie {
  readonly id: SortieId;
  readonly terrain: Awaited<ReturnType<WorldBakeClient['bakeTerrain']>>;
  readonly wfcManifest: Awaited<ReturnType<WorldBakeClient['bakeWfc']>>;
  readonly terrainHeightAt: (x: number, z: number) => number;
  readonly world: SimulationWorld;
  readonly shardServer: SpatialShardServer;
  readonly loopback: LoopbackShardTransport;
  readonly predictor: PredictionClient;
  readonly renderer: ApexWebGpuRenderer | null;
}

function loadHangar(storage: { getItem(k: string): string | null }): HangarProgress {
  const fallback: HangarProgress = { credits: 400, engineLevel: 0, armorLevel: 0, weaponsLevel: 0, liveryIndex: 0 };
  const raw = storage.getItem(STORAGE_KEY_HANGAR);
  if (!raw) return fallback;
  try {
    const p = JSON.parse(raw) as Partial<HangarProgress>;
    const liv = p.liveryIndex === 1 || p.liveryIndex === 2 ? p.liveryIndex : 0;
    return {
      credits: typeof p.credits === 'number' && Number.isFinite(p.credits) ? Math.max(0, Math.floor(p.credits)) : 400,
      engineLevel: typeof p.engineLevel === 'number' ? Math.max(0, Math.min(4, Math.floor(p.engineLevel))) : 0,
      armorLevel: typeof p.armorLevel === 'number' ? Math.max(0, Math.min(4, Math.floor(p.armorLevel))) : 0,
      weaponsLevel: typeof p.weaponsLevel === 'number' ? Math.max(0, Math.min(4, Math.floor(p.weaponsLevel))) : 0,
      liveryIndex: liv,
    };
  } catch {
    return fallback;
  }
}

async function buildSortie(
  sortie: SortieId,
  baker: WorldBakeClient,
  gpuCanvas: HTMLCanvasElement,
  hangar: HangarProgress,
  quality: QualityTier,
): Promise<LoadedSortie> {
  const isOcean = sortie === 'ocean-strike';
  const airbaseX = isOcean ? -1280 : 0;
  const airbaseZ = isOcean ? -680 : -480;
  const airbaseH = isOcean ? 128 : 96;
  const tod = isOcean ? 15.15 : 17.28; // Upper-right dazzling sun on ocean vs golden-hour alpine canyon!

  const [terrain, wfcManifest] = await Promise.all([
    baker.bakeTerrain({
      id: isOcean ? 'ocean-0-0' : 'canyon-0-0',
      seed: isOcean ? WORLD_SEED + 7 : WORLD_SEED,
      revision: 1,
      size: 256,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: WORLD_EXTENT_METERS,
      biome: isOcean ? 'ocean' : 'canyon',
      erosion: {
        iterations: isOcean ? 26000 : 48000,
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
        centerX: airbaseX,
        centerZ: airbaseZ,
        halfWidthMeters: 200,
        halfDepthMeters: 200,
        blendMarginMeters: 150,
        heightMeters: airbaseH,
      },
    }),
    baker.bakeWfc({
      id: isOcean ? 'base-pacific' : 'base-alpha',
      seed: WORLD_SEED,
      revision: 1,
      baseName: isOcean ? 'APEX-FLEET' : 'APEX-ALPHA',
      gridWidth: 8,
      gridDepth: 8,
      cellSizeMeters: 48,
      worldOriginMeters: [airbaseX, airbaseH, airbaseZ],
    }),
  ]);

  const terrainHeightAt = createTerrainHeightSampler(terrain.heights, terrain.size, terrain.meta);
  const world = new SimulationWorld({
    id: `apex-${sortie}`,
    seed: WORLD_SEED,
    sortie,
    mode: 'solo-offline',
    shardId: null,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: tod,
    humidity: isOcean ? 0.62 : 0.85,
    turbidity: isOcean ? 2.4 : 3.4,
    terrainHeightAt,
    spawnAiCount: 3,
  });
  world.applyHangarProgress(hangar);
  world.syncGroundTargetsFromManifest(wfcManifest);

  const shardServer = new SpatialShardServer({
    seed: WORLD_SEED,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: tod,
    humidity: isOcean ? 0.62 : 0.85,
    turbidity: isOcean ? 2.4 : 3.4,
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
  if (renderer) renderer.quality = quality;

  return { id: sortie, terrain, wfcManifest, terrainHeightAt, world, shardServer, loopback, predictor, renderer };
}

async function boot(): Promise<void> {
  const gpuCanvas = document.getElementById('gpu-canvas') as HTMLCanvasElement | null;
  const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement | null;
  if (!gpuCanvas || !hudCanvas) return;
  const hudCtx = hudCanvas.getContext('2d');
  if (!hudCtx) return;

  const titleOverlay = document.getElementById('title-overlay');
  const hudChrome = document.getElementById('hud-chrome');
  const pauseModal = document.getElementById('pause-modal');
  const hangarModal = document.getElementById('hangar-modal');

  const playBtn = document.getElementById('play-btn');
  const sortieOceanBtn = document.getElementById('sortie-ocean');
  const sortieCanyonBtn = document.getElementById('sortie-canyon');
  const hangarOpenBtn = document.getElementById('hangar-open-btn');
  const hangarCloseBtn = document.getElementById('hangar-close-btn');
  const pauseBtn = document.getElementById('pause-btn');
  const resumeBtn = document.getElementById('resume-btn');
  const restartBtn = document.getElementById('restart-btn');
  const pauseHangarBtn = document.getElementById('pause-hangar-btn');
  const muteBtn = document.getElementById('mute-btn');
  const qualityBtn = document.getElementById('quality-btn');
  const shardBtn = document.getElementById('shard-btn');
  const switchSortieBtn = document.getElementById('switch-sortie-btn');

  const cntFlare = document.getElementById('cnt-flare');
  const cntAim = document.getElementById('cnt-aim');
  const cntAgm = document.getElementById('cnt-agm');
  const cntCannon = document.getElementById('cnt-cannon');
  const slotFlare = document.getElementById('slot-flare');
  const slotAim = document.getElementById('slot-aim');
  const slotAgm = document.getElementById('slot-agm');
  const slotCannon = document.getElementById('slot-cannon');

  const dpadUp = document.getElementById('dpad-up');
  const dpadDown = document.getElementById('dpad-down');
  const dpadLeft = document.getElementById('dpad-left');
  const dpadRight = document.getElementById('dpad-right');
  const btnBoost = document.getElementById('btn-boost');
  const btnBrake = document.getElementById('btn-brake');

  const platform = createPlatformAdapter();
  await platform.init();
  const baker = new WorldBakeClient();
  const audio = new JetAudioEngine();
  const particles = new ParticlePool();
  const vortexPools = [
    new WingtipVortexPool(),
    new WingtipVortexPool(),
    new WingtipVortexPool(),
    new WingtipVortexPool(),
  ];

  const hangar = loadHangar(platform.storage);
  const saveHangar = () => {
    platform.storage.setItem(STORAGE_KEY_HANGAR, JSON.stringify(hangar));
    const total = String(hangar.credits);
    const tc = document.getElementById('title-credits');
    const pc = document.getElementById('pause-credits');
    const hc = document.getElementById('hangar-credits');
    if (tc) tc.textContent = total;
    if (pc) pc.textContent = total;
    if (hc) hc.textContent = total;
  };
  saveHangar();

  let quality: QualityTier = platform.recommendedQuality === 'portal-fast' ? 'portal-fast' : 'cinema';
  let activeSortieId: SortieId = 'ocean-strike';
  let active = await buildSortie(activeSortieId, baker, gpuCanvas, hangar, quality);
  let lastCreditsBanked = 0;

  const seedVisuals = (s: LoadedSortie) => {
    for (const vp of vortexPools) vp.clear();
    particles.clear();
    lastCreditsBanked = 0;
    for (let pre = 0; pre < 18; pre++) {
      s.world.stepFixed({ seq: pre, pitch: 0.015, roll: 0, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC);
      const snap = s.world.createSnapshot();
      for (let i = 0; i < Math.min(snap.entities.length, vortexPools.length); i++) {
        const e = snap.entities[i];
        if (e && e.kind !== 'missile') vortexPools[i]?.update(e.positionMeters, e.orientationQuat, 0.72, FIXED_DT_SEC);
      }
    }
    // Pre-seed towering HDR fire + billowing black smoke plumes on burning rigs & warships on frame 1!
    for (const gt of s.world.groundTargets) {
      if (gt.burning) {
        const sc = gt.kind === 'oilrig' ? 1.35 : 0.95;
        for (let k = 0; k < 14; k++) {
          particles.spawnShipFirePlume(gt.position, sc);
          particles.update(0.18);
        }
      }
    }
  };
  seedVisuals(active);

  const bakeMode = baker.usingWorker ? 'WORKER' : 'SYNC';
  let isPlaying = false;
  let isPaused = false;
  let firstInputFired = false;
  let cameraMode: CameraViewMode = 'orbit';
  let preferredCam: CameraViewMode = 'chase';
  let showDebug = false;
  let shardLoopbackActive = false;
  let loadingSortie = false;

  const keys = new Set<string>();
  const touchFlags = { up: false, down: false, left: false, right: false, boost: false, brake: false, cannon: false };
  let throttle = active.world.player.throttle;
  let afterburner = true;
  let seq = 0;

  const updateSortieUi = () => {
    sortieOceanBtn?.classList.toggle('active', activeSortieId === 'ocean-strike');
    sortieCanyonBtn?.classList.toggle('active', activeSortieId === 'sunset-canyon');
    if (switchSortieBtn) {
      switchSortieBtn.textContent = activeSortieId === 'ocean-strike' ? 'SWITCH TO SUNSET CANYON' : 'SWITCH TO OCEAN STRIKE';
    }
    if (qualityBtn) qualityBtn.textContent = `QUALITY: ${quality.toUpperCase()}`;
    if (muteBtn) muteBtn.textContent = `AUDIO: ${audio.muted ? 'OFF' : 'ON'}`;
    if (shardBtn) shardBtn.textContent = `MODE: ${shardLoopbackActive ? 'SHARD LOOPBACK' : 'SOLO OFFLINE'}`;
  };
  updateSortieUi();

  const renderHangarUi = () => {
    saveHangar();
    const upgRoot = document.getElementById('hangar-upgrades');
    if (upgRoot) {
      upgRoot.innerHTML = '';
      const defs: readonly { key: 'engineLevel' | 'armorLevel' | 'weaponsLevel'; title: string; sub: string; baseCost: number }[] = [
        { key: 'engineLevel', title: 'ENGINE THRUST', sub: '+8% top cruise / climb energy', baseCost: 300 },
        { key: 'armorLevel', title: 'HULL ARMOR', sub: '+18% flak & missile resistance', baseCost: 350 },
        { key: 'weaponsLevel', title: 'WEAPONS RACK', sub: '+22% damage & extra AIM/AGM/30mm', baseCost: 400 },
      ];
      for (const d of defs) {
        const lvl = hangar[d.key];
        const cost = d.baseCost * (lvl + 1);
        const row = document.createElement('div');
        row.className = 'upg-row';
        row.innerHTML = `<div><div class="upg-title">${d.title} · Lv ${lvl}/4</div><div class="upg-sub">${d.sub}</div></div>`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'upg-buy';
        btn.textContent = lvl >= 4 ? 'MAXED' : `BUY $${cost}`;
        btn.disabled = lvl >= 4 || hangar.credits < cost;
        btn.onclick = () => {
          if (lvl < 4 && hangar.credits >= cost) {
            hangar.credits -= cost;
            hangar[d.key] = lvl + 1;
            active.world.applyHangarProgress(hangar);
            renderHangarUi();
          }
        };
        row.appendChild(btn);
        upgRoot.appendChild(row);
      }
    }
    const livRoot = document.getElementById('hangar-liveries');
    if (livRoot) {
      livRoot.innerHTML = '';
      LIVERY_PRESETS.forEach((p, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `livery-btn${hangar.liveryIndex === idx ? ' active' : ''}`;
        const cssRgb = `rgb(${Math.round(p.rgb[0] * 255)}, ${Math.round(p.rgb[1] * 255)}, ${Math.round(p.rgb[2] * 255)})`;
        b.innerHTML = `<span class="swatch" style="background:${cssRgb}"></span>${p.name}`;
        b.onclick = () => {
          hangar.liveryIndex = idx as 0 | 1 | 2;
          active.world.applyHangarProgress(hangar);
          renderHangarUi();
        };
        livRoot.appendChild(b);
      });
    }
  };

  const switchSortie = async (target: SortieId) => {
    if (loadingSortie || target === activeSortieId) return;
    loadingSortie = true;
    if (switchSortieBtn) switchSortieBtn.textContent = 'LOADING SORTIE...';
    const old = active;
    // Dispose previous WebGPU device cleanly BEFORE acquiring a new context on the same canvas.
    old.renderer?.dispose();
    old.loopback.dispose();
    activeSortieId = target;
    active = await buildSortie(target, baker, gpuCanvas, hangar, quality);
    seedVisuals(active);
    throttle = active.world.player.throttle;
    if (shardLoopbackActive) {
      active.world.mode = 'multiplayer-shard';
      active.world.shardId = active.shardServer.getClientShard('player-1');
    }
    updateSortieUi();
    loadingSortie = false;
  };

  const startPlay = () => {
    audio.unlock();
    if (isPlaying) return;
    isPlaying = true;
    isPaused = false;
    afterburner = true;
    cameraMode = preferredCam;
    titleOverlay?.classList.add('hidden');
    pauseModal?.classList.add('hidden');
    hangarModal?.classList.add('hidden');
    hudChrome?.classList.remove('hidden');
  };
  const setPaused = (paused: boolean) => {
    if (!isPlaying) return;
    isPaused = paused;
    pauseModal?.classList.toggle('hidden', !paused);
    if (paused) platform.gameplayStop();
    else if (firstInputFired) platform.gameplayStart();
  };

  playBtn?.addEventListener('click', startPlay);
  sortieOceanBtn?.addEventListener('click', () => { void switchSortie('ocean-strike'); });
  sortieCanyonBtn?.addEventListener('click', () => { void switchSortie('sunset-canyon'); });
  hangarOpenBtn?.addEventListener('click', () => { renderHangarUi(); hangarModal?.classList.remove('hidden'); });
  pauseHangarBtn?.addEventListener('click', () => { pauseModal?.classList.add('hidden'); renderHangarUi(); hangarModal?.classList.remove('hidden'); });
  hangarCloseBtn?.addEventListener('click', () => {
    hangarModal?.classList.add('hidden');
    if (isPaused) pauseModal?.classList.remove('hidden');
  });
  pauseBtn?.addEventListener('click', () => setPaused(!isPaused));
  resumeBtn?.addEventListener('click', () => setPaused(false));
  restartBtn?.addEventListener('click', () => {
    active.world.resetPlayer();
    seedVisuals(active);
    throttle = active.world.player.throttle;
    setPaused(false);
  });
  muteBtn?.addEventListener('click', () => { audio.muted = !audio.muted; updateSortieUi(); });
  qualityBtn?.addEventListener('click', () => {
    const order: QualityTier[] = ['portal-fast', 'standard', 'cinema'];
    quality = order[(order.indexOf(quality) + 1) % order.length] ?? 'cinema';
    if (active.renderer) active.renderer.quality = quality;
    updateSortieUi();
  });
  shardBtn?.addEventListener('click', () => {
    shardLoopbackActive = !shardLoopbackActive;
    active.world.mode = shardLoopbackActive ? 'multiplayer-shard' : 'solo-offline';
    active.world.shardId = shardLoopbackActive ? active.shardServer.getClientShard('player-1') : null;
    active.predictor.clear();
    updateSortieUi();
  });
  switchSortieBtn?.addEventListener('click', () => {
    const next: SortieId = activeSortieId === 'ocean-strike' ? 'sunset-canyon' : 'ocean-strike';
    void switchSortie(next).then(() => setPaused(false));
  });

  // Wire clickable/touchable weapon slots + D-pad + boost/brake (ZERO mouse steering!).
  const bindHold = (el: HTMLElement | null, key: keyof typeof touchFlags) => {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      audio.unlock();
      if (isPlaying && !firstInputFired) { firstInputFired = true; platform.gameplayStart(); }
      touchFlags[key] = true;
    });
    const up = () => { touchFlags[key] = false; };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointerleave', up);
    el.addEventListener('pointercancel', up);
  };
  bindHold(dpadUp, 'up');
  bindHold(dpadDown, 'down');
  bindHold(dpadLeft, 'left');
  bindHold(dpadRight, 'right');
  bindHold(btnBoost, 'boost');
  bindHold(btnBrake, 'brake');
  bindHold(slotCannon, 'cannon');

  slotFlare?.addEventListener('click', () => { audio.unlock(); if (isPlaying && !isPaused && active.world.deployFlares()) audio.playFlarePop(); });
  slotAim?.addEventListener('click', () => { audio.unlock(); if (isPlaying && !isPaused && active.world.fireMissile()) audio.playMissileLaunch(); });
  slotAgm?.addEventListener('click', () => { audio.unlock(); if (isPlaying && !isPaused && active.world.fireAgm()) audio.playAgmLaunch(); });

  const BLOCK_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  window.addEventListener('keydown', (e) => {
    if (BLOCK_KEYS.has(e.code)) e.preventDefault();
    audio.unlock();
    if (!isPlaying && (e.code === 'Enter' || e.code === 'Space')) { startPlay(); return; }
    if (isPlaying && (e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      if (hangarModal && !hangarModal.classList.contains('hidden')) {
        hangarModal.classList.add('hidden');
        if (isPaused) pauseModal?.classList.remove('hidden');
      } else {
        setPaused(!isPaused);
      }
      return;
    }
    if (isPlaying && !isPaused && !firstInputFired) {
      firstInputFired = true;
      platform.gameplayStart();
    }
    if (e.code === 'KeyF' && !e.repeat) afterburner = !afterburner;
    if (e.code === 'KeyM' && !e.repeat) { audio.muted = !audio.muted; updateSortieUi(); }
    if (e.code === 'F3' && !e.repeat) { e.preventDefault(); showDebug = !showDebug; }
    if (e.code === 'KeyC' && !e.repeat) {
      preferredCam = preferredCam === 'chase' ? 'cockpit' : 'chase';
      if (isPlaying) cameraMode = preferredCam;
    }
    if (e.code === 'KeyX' && !e.repeat && isPlaying && !isPaused) {
      if (active.world.deployFlares()) audio.playFlarePop();
    }
    if (e.code === 'KeyJ' && !e.repeat && isPlaying && !isPaused) {
      if (active.world.fireMissile()) audio.playMissileLaunch();
    }
    if (e.code === 'KeyK' && !e.repeat && isPlaying && !isPaused) {
      if (active.world.fireAgm()) audio.playAgmLaunch();
    }
    if (e.code === 'KeyN' && !e.repeat) {
      shardLoopbackActive = !shardLoopbackActive;
      active.world.mode = shardLoopbackActive ? 'multiplayer-shard' : 'solo-offline';
      active.world.shardId = shardLoopbackActive ? active.shardServer.getClientShard('player-1') : null;
      active.predictor.clear();
      updateSortieUi();
    }
    if (e.code === 'KeyR' && !e.repeat && isPlaying) {
      active.world.resetPlayer();
      seedVisuals(active);
      throttle = active.world.player.throttle;
      afterburner = true;
      active.predictor.clear();
    }
    if (e.code === 'Digit1') { quality = 'portal-fast'; if (active.renderer) active.renderer.quality = quality; updateSortieUi(); }
    else if (e.code === 'Digit2') { quality = 'standard'; if (active.renderer) active.renderer.quality = quality; updateSortieUi(); }
    else if (e.code === 'Digit3') { quality = 'cinema'; if (active.renderer) active.renderer.quality = quality; updateSortieUi(); }
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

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
    platform.dispose(); active.renderer?.dispose(); baker.dispose(); active.loopback.dispose(); audio.dispose();
  });

  let prevMs = performance.now();
  let smoothedFps = 60;
  let smokePulseTimer = 0;

  const frame = (nowMs: number) => {
    const rawDt = Math.max(0.001, (nowMs - prevMs) * 0.001);
    prevMs = nowMs;
    smoothedFps = smoothedFps * 0.92 + (1 / rawDt) * 0.08;
    const clampedFrameDt = Math.min(rawDt, 0.05);

    const world = active.world;
    const boostHeld = keys.has('ShiftLeft') || keys.has('ShiftRight') || touchFlags.boost;
    const brakeHeld = keys.has('ControlLeft') || keys.has('ControlRight') || touchFlags.brake;
    const upHeld = keys.has('KeyW') || keys.has('ArrowUp') || touchFlags.up;
    const downHeld = keys.has('KeyS') || keys.has('ArrowDown') || touchFlags.down;
    const leftHeld = keys.has('KeyA') || keys.has('ArrowLeft') || touchFlags.left;
    const rightHeld = keys.has('KeyD') || keys.has('ArrowRight') || touchFlags.right;

    // Reflect live input states on translucent D-pad & boost/brake chevrons.
    dpadUp?.classList.toggle('lit', isPlaying && upHeld);
    dpadDown?.classList.toggle('lit', isPlaying && downHeld);
    dpadLeft?.classList.toggle('lit', isPlaying && leftHeld);
    dpadRight?.classList.toggle('lit', isPlaying && rightHeld);
    btnBoost?.classList.toggle('lit', isPlaying && boostHeld);
    btnBrake?.classList.toggle('lit', isPlaying && brakeHeld);

    if (!isPaused && !loadingSortie) {
      if (isPlaying) {
        if (boostHeld) { throttle = Math.min(1, throttle + 0.55 * clampedFrameDt); afterburner = true; }
        if (brakeHeld) throttle = Math.max(0.25, throttle - 0.55 * clampedFrameDt);
        if (keys.has('KeyT')) world.advanceTimeOfDay(clampedFrameDt * 2.5);
        if (keys.has('Space') || touchFlags.cannon) {
          if (world.fireCannon()) audio.playCannonShot();
        }
      }

      // W/↑ = +1 Climb, S/↓ = -1 Dive. A/D/←/→ = Direct rudder turn + gentle bank (NO mouse steering!).
      let pitchCmd = 0; let rollCmd = 0; let yawCmd = 0;
      if (isPlaying) {
        const turnDir = (leftHeld ? 1 : 0) - (rightHeld ? 1 : 0);
        pitchCmd = (upHeld ? 1 : 0) - (downHeld ? 1 : 0);
        yawCmd = Math.max(-1, Math.min(1, turnDir + (keys.has('KeyQ') ? 0.6 : 0) - (keys.has('KeyE') ? 0.6 : 0)));
        rollCmd = -turnDir * 0.42;
      } else {
        // Gentle majestic hero cruise over fleet / canyon on title screen!
        pitchCmd = Math.sin(world.simTimeSec * 0.35) * 0.05;
        rollCmd = Math.sin(world.simTimeSec * 0.22) * 0.16;
        yawCmd = 0;
        throttle = 0.85;
        afterburner = true;
      }

      const input: PilotInput = { seq: ++seq, pitch: pitchCmd, roll: rollCmd, yaw: yawCmd, throttle, afterburner };
      const steps = world.advanceFrame(rawDt, input);
      if (world.creditsEarned > lastCreditsBanked) {
        hangar.credits += world.creditsEarned - lastCreditsBanked;
        lastCreditsBanked = world.creditsEarned;
        saveHangar();
      }
      if (isPlaying && shardLoopbackActive) {
        active.predictor.recordPredictedInput(input);
        active.loopback.sendInput(input);
        for (let s = 0; s < steps; s++) active.loopback.tickNetwork(FIXED_DT_SEC);
        const serverSnap = active.loopback.pollSnapshot();
        if (serverSnap) {
          active.predictor.reconcileLocal(world.player, serverSnap);
          active.predictor.ingestRemoteEntities(serverSnap);
          world.shardId = serverSnap.shardId;
        }
      }

      for (const ev of world.drainEvents()) {
        switch (ev.kind) {
          case 'explosion': particles.spawnExplosion(ev.position, ev.intensity); audio.playExplosion(); break;
          case 'ship-explosion':
            particles.spawnExplosion(ev.position, ev.intensity);
            particles.spawnShipFirePlume(ev.position, 1.45);
            audio.playExplosion();
            platform.happyTime();
            break;
          case 'flare-pop': particles.spawnFlares(ev.position); break;
          case 'gate-pass': audio.playGateChime(); break;
          case 'sonic-boom': audio.playBoomThump(); break;
          case 'player-hit': audio.playPlayerHit(); break;
          default: break;
        }
      }
      smokePulseTimer -= clampedFrameDt;
      if (smokePulseTimer <= 0) {
        smokePulseTimer = 0.18;
        for (const gt of world.groundTargets) {
          if (gt.burning || !gt.alive) {
            particles.spawnShipFirePlume(gt.position, gt.kind === 'oilrig' ? 1.3 : gt.kind === 'carrier' ? 1.4 : 0.9);
          }
        }
      }
      particles.update(clampedFrameDt);
    }

    const remoteEntities = isPlaying && shardLoopbackActive ? active.predictor.sampleRemoteEntities(world.simTimeSec) : undefined;
    const snapshot = world.createSnapshot(remoteEntities);
    if (!isPaused && !loadingSortie) {
      for (let i = 0; i < Math.min(snapshot.entities.length, vortexPools.length); i++) {
        const e = snapshot.entities[i];
        if (e && e.kind !== 'missile') {
          vortexPools[i]?.update(e.positionMeters, e.orientationQuat, Math.max(0.45, e.vfx.wingtipVortexIntensity), clampedFrameDt);
        }
      }
    }

    // Update HTML HUD weapon slot badges.
    if (cntFlare) cntFlare.textContent = String(world.ammoFlares);
    if (cntAim) cntAim.textContent = String(world.ammoMissiles);
    if (cntAgm) cntAgm.textContent = String(world.ammoAgm);
    if (cntCannon) cntCannon.textContent = String(Math.floor(world.ammoCannon));
    slotFlare?.classList.toggle('empty', world.ammoFlares <= 0);
    slotAim?.classList.toggle('empty', world.ammoMissiles <= 0);
    slotAgm?.classList.toggle('empty', world.ammoAgm <= 0);

    const playerSnap = snapshot.entities[0];
    if (playerSnap && isPlaying && !isPaused) {
      audio.update(playerSnap.throttle, playerSnap.vfx.afterburner, playerSnap.vfx.mach, world.incomingWarning || world.pullUpWarning, clampedFrameDt);
    }

    if (!loadingSortie && active.renderer) {
      active.renderer.render(
        snapshot, active.terrain.meta, vortexPools,
        {
          gates: world.gates,
          groundTargets: world.groundTargets,
          tracers: world.tracers,
          particles,
          cameraMode,
          screenShake: 0,
          liveryIndex: hangar.liveryIndex,
        },
        gpuCanvas.width, gpuCanvas.height,
      );
    }

    if (loadingSortie) { requestAnimationFrame(frame); return; }
    const netStats = active.loopback.getStats();
    renderHudOverlay(hudCtx, hudCanvas.width, hudCanvas.height, snapshot, {
      backend: active.renderer ? 'webgpu' : 'canvas2d-fallback',
      terrainMeta: active.terrain.meta,
      wfcManifest: active.wfcManifest,
      fps: smoothedFps,
      quality,
      bakeMode,
      score: world.score,
      hits: world.hits,
      combo: world.combo,
      wave: world.wave,
      ammoMissiles: world.ammoMissiles,
      ammoAgm: world.ammoAgm,
      ammoCannon: Math.floor(world.ammoCannon),
      ammoFlares: world.ammoFlares,
      aimReloadRatio: world.aimReloadRatio,
      agmReloadRatio: world.agmReloadRatio,
      cannonReloadRatio: world.cannonReloadRatio,
      flareReloadRatio: world.flareReloadRatio,
      lockedTargetId: world.lockedTargetId,
      lockStrength: world.lockStrength,
      hitMarker: world.hitMarkerTimerSec > 0,
      playerHitTimer: world.playerHitTimerSec,
      pullUp: world.pullUpWarning,
      incomingMissile: world.incomingWarning,
      rttMs: shardLoopbackActive ? netStats.rttMs : 0,
      packetsRx: shardLoopbackActive ? netStats.packetsReceived : 0,
      handoffs: shardLoopbackActive ? active.shardServer.handoffCount : 0,
      muted: audio.muted,
      showDebug,
      isPlaying,
      gates: world.gates,
      groundTargets: world.groundTargets,
      projectWorld: (pos) => active.renderer ? active.renderer.projectWorld(pos, hudCanvas.width, hudCanvas.height) : { x: 0, y: 0, visible: false },
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

void boot();
