import type { QualityTier } from '../shared/QualityTier';
import { JetAudioEngine } from './audio/jetAudio';
import { DAILY_REWARD_SCHEDULE } from './meta/dailyRewards';
import {
  getAircraftUnlockCost,
  getEffectiveStats,
  getLiveryUnlockCost,
  getUpgradeCost,
  getUpgradeDeltaPreview,
  MAX_UPGRADE_LEVEL,
  toRuntimeHangarProgress,
  UPGRADE_TRACK_SPECS,
} from './meta/hangarController';
import { SortieScoreTracker } from './meta/scoreAndEconomy';
import { MetaProfileRepository } from './meta/storageRepo';
import { TUTORIAL_STEPS, TutorialController } from './meta/tutorial';
import { LoopbackShardTransport, PredictionClient } from './net/predictionClient';
import { SpatialShardServer } from './net/shardServer';
import { createPlatformAdapter } from './platform/index';
import { createTerrainHeightSampler } from './render/clipmapMesh';
import { renderHudOverlay } from './render/fallbackHud';
import { HangarPreviewRenderer } from './render/hangarPreview';
import { ParticlePool } from './render/particlePool';
import { tryCreateApexWebGpuRenderer, type ApexWebGpuRenderer, type CameraViewMode } from './render/renderer';
import { AIRCRAFT_VFX_ANCHORS } from './render/sceneGeometry';
import { WingtipVortexPool } from './render/vfxBuffers';
import { FIXED_DT_SEC, GAME_TIME_SCALE } from './sim/constants';
import type { PilotInput } from './sim/flight';
import { SimulationWorld } from './sim/world';
import {
  AIRCRAFT_CLASSES,
  LIVERY_PRESETS,
  MISSION_PRESETS,
  type ControlScheme,
  type HangarProgress,
  type MissionId,
  type MissionSpec,
} from './sim/worldEvents';
import { WorldBakeClient } from './workers/bakeClient';

const WORLD_SEED = 20261228;
const WORLD_EXTENT_METERS = 4096;
const STORAGE_KEY_CTRL = 'apex_ctrl_v1';
const STORAGE_KEY_AUTO_ACCEL = 'apex_auto_accel_v1';

interface LoadedSortie {
  readonly mission: MissionSpec;
  readonly terrain: Awaited<ReturnType<WorldBakeClient['bakeTerrain']>>;
  readonly wfcManifest: Awaited<ReturnType<WorldBakeClient['bakeWfc']>>;
  readonly terrainHeightAt: (x: number, z: number) => number;
  readonly world: SimulationWorld;
  readonly shardServer: SpatialShardServer;
  readonly loopback: LoopbackShardTransport;
  readonly predictor: PredictionClient;
  readonly renderer: ApexWebGpuRenderer | null;
}

function getMissionSpec(id: MissionId): MissionSpec {
  return MISSION_PRESETS.find((m) => m.id === id) ?? MISSION_PRESETS[0]!;
}

async function buildSortie(
  mission: MissionSpec,
  baker: WorldBakeClient,
  gpuCanvas: HTMLCanvasElement,
  hangar: HangarProgress,
  quality: QualityTier,
): Promise<LoadedSortie> {
  const isOcean = mission.biome === 'ocean';
  const airbaseX = isOcean ? -1280 : 0;
  const airbaseZ = isOcean ? -680 : -480;
  const airbaseH = isOcean ? 128 : 96;

  const [terrain, wfcManifest] = await Promise.all([
    baker.bakeTerrain({
      id: `${mission.id}-0-0`,
      seed: isOcean ? WORLD_SEED + 7 : WORLD_SEED,
      revision: 1,
      size: 256,
      chunkX: 0,
      chunkZ: 0,
      worldExtentMeters: WORLD_EXTENT_METERS,
      biome: mission.biome,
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
      baseName: isOcean ? 'AF-FLEET' : 'AF-ALPHA',
      gridWidth: 8,
      gridDepth: 8,
      cellSizeMeters: 48,
      worldOriginMeters: [airbaseX, airbaseH, airbaseZ],
    }),
  ]);

  const terrainHeightAt = createTerrainHeightSampler(terrain.heights, terrain.size, terrain.meta);
  const world = new SimulationWorld({
    id: `apex-fighter-${mission.id}`,
    seed: WORLD_SEED,
    sortie: mission.sortie,
    missionId: mission.id,
    mode: 'solo-offline',
    shardId: null,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: mission.timeOfDayHours,
    humidity: isOcean ? 0.62 : 0.85,
    turbidity: isOcean ? 2.4 : 3.4,
    terrainHeightAt,
    spawnAiCount: mission.aiCount,
  });
  world.applyHangarProgress(hangar);
  world.syncGroundTargetsFromManifest(wfcManifest);

  const shardServer = new SpatialShardServer({
    seed: WORLD_SEED,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: mission.timeOfDayHours,
    humidity: isOcean ? 0.62 : 0.85,
    turbidity: isOcean ? 2.4 : 3.4,
    terrainHeightAt,
  });
  shardServer.addClient('player-1', 'local', [world.player.position.x, world.player.position.y, world.player.position.z], 'jet');
  const ai0 = world.aiAgents[0]?.entity.position;
  const ai1 = world.aiAgents[1]?.entity.position;
  shardServer.addClient('wingman-2', 'peer-2', ai0 ? [ai0.x, ai0.y, ai0.z] : [115, 345, 290], 'jet');
  shardServer.addClient('bandit-3', 'peer-3', ai1 ? [ai1.x, ai1.y, ai1.z] : [-155, 385, -140], 'drone');
  shardServer.addClient('bandit-4', 'peer-4', [3400, 400, -3200], 'drone');

  const loopback = new LoopbackShardTransport({
    server: shardServer,
    clientId: 'player-1',
    rttMs: 60,
    jitterMs: 12,
    dropRate: 0.05,
    seed: WORLD_SEED,
  });
  const predictor = new PredictionClient('player-1', isOcean ? 0.62 : 0.85, terrainHeightAt);

  const renderer = await tryCreateApexWebGpuRenderer(
    gpuCanvas,
    terrain.heights,
    terrain.size,
    terrain.meta,
    wfcManifest,
    terrainHeightAt,
  );
  if (renderer) renderer.quality = quality;

  return { mission, terrain, wfcManifest, terrainHeightAt, world, shardServer, loopback, predictor, renderer };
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
  const crashModal = document.getElementById('crash-modal');
  const victoryModal = document.getElementById('victory-modal');

  const playBtn = document.getElementById('play-btn');
  const m1Btn = document.getElementById('mission-m1');
  const m2Btn = document.getElementById('mission-m2');
  const m3Btn = document.getElementById('mission-m3');
  const missionBriefEl = document.getElementById('mission-brief');
  const titleCtrlBtn = document.getElementById('title-ctrl-toggle');
  const titleAutoAccelBtn = document.getElementById('title-auto-accel-btn');
  const titleCtrlHint = document.getElementById('title-ctrl-hint');
  const hangarOpenBtn = document.getElementById('hangar-open-btn');
  const hangarCloseBtn = document.getElementById('hangar-close-btn');
  const hangarCreditsEl = document.getElementById('hangar-credits');
  const pauseCreditsEl = document.getElementById('pause-credits');
  const hangarPreviewCanvas = document.getElementById('hangar-preview-canvas') as HTMLCanvasElement | null;
  const dailyOpenBtn = document.getElementById('daily-open-btn');
  const dailyModal = document.getElementById('daily-modal');
  const dailyGrid = document.getElementById('daily-grid');
  const dailyStatusEl = document.getElementById('daily-status');
  const dailyStreakPill = document.getElementById('daily-streak-pill');
  const dailyClaimBtn = document.getElementById('daily-claim-btn');
  const dailyCloseBtn = document.getElementById('daily-close-btn');
  const tutorialPill = document.getElementById('tutorial-pill');
  const tutorialStepBadge = document.getElementById('tutorial-step-badge');
  const tutorialDots = document.getElementById('tutorial-dots');
  const tutorialText = document.getElementById('tutorial-text');
  const tutorialTip = document.getElementById('tutorial-tip');
  const tutorialSkipBtn = document.getElementById('tutorial-skip-btn');
  const tutorialOpenBtn = document.getElementById('tutorial-open-btn');
  const resetTutBtn = document.getElementById('reset-tut-btn');
  const vicAdBonusBtn = document.getElementById('vic-ad-bonus-btn') as HTMLButtonElement | null;
  const tabAircraft = document.getElementById('tab-aircraft');
  const tabUpgrades = document.getElementById('tab-upgrades');
  const tabLivery = document.getElementById('tab-livery');
  const panelAircraft = document.getElementById('panel-aircraft');
  const panelUpgrades = document.getElementById('panel-upgrades');
  const panelLivery = document.getElementById('panel-livery');

  const pauseBtn = document.getElementById('pause-btn');
  const camChip = document.getElementById('cam-chip');
  const resumeBtn = document.getElementById('resume-btn');
  const restartBtn = document.getElementById('restart-btn');
  const homeBtn = document.getElementById('home-btn');
  const pauseHangarBtn = document.getElementById('pause-hangar-btn');
  const autoAccelBtn = document.getElementById('auto-accel-btn');
  const muteBtn = document.getElementById('mute-btn');
  const qualityBtn = document.getElementById('quality-btn');
  const ctrlBtn = document.getElementById('ctrl-btn');
  const shardBtn = document.getElementById('shard-btn');
  const switchSortieBtn = document.getElementById('switch-sortie-btn');
  const retryBtn = document.getElementById('retry-btn');
  const crashHangarBtn = document.getElementById('crash-hangar-btn');
  const nextMissionBtn = document.getElementById('next-mission-btn');
  const replayMissionBtn = document.getElementById('replay-mission-btn');
  const vicHangarBtn = document.getElementById('vic-hangar-btn');

  const cntFlare = document.getElementById('cnt-flare');
  const cntAim = document.getElementById('cnt-aim');
  const cntAgm = document.getElementById('cnt-agm');
  const cntCannon = document.getElementById('cnt-cannon');
  const slotFlare = document.getElementById('slot-flare');
  const slotAim = document.getElementById('slot-aim');
  const slotAgm = document.getElementById('slot-agm');
  const slotCannon = document.getElementById('slot-cannon');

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

  const metaRepo = new MetaProfileRepository(platform.storage);
  const tutorial = new TutorialController(metaRepo.snapshot.tutorial);
  const hangarPreview = hangarPreviewCanvas ? new HangarPreviewRenderer(hangarPreviewCanvas) : null;
  let hangar: HangarProgress = toRuntimeHangarProgress(metaRepo.snapshot);
  let sortieCounter = 1;
  let scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, 'm1-ocean-strike');
  let lastSettledSortieId = '';
  let lastSettledPayout = 0;

  const syncHangarFromRepo = () => {
    const snap = metaRepo.snapshot;
    hangar = toRuntimeHangarProgress(snap);
    const label = `${snap.credits.toLocaleString()} CR`;
    if (hangarCreditsEl) hangarCreditsEl.textContent = label;
    if (pauseCreditsEl) pauseCreditsEl.textContent = label;
    if (dailyOpenBtn) {
      const ds = metaRepo.getDailyStatus();
      dailyOpenBtn.textContent = ds.canClaim ? 'DAILY •' : 'DAILY';
      dailyOpenBtn.classList.toggle('active', ds.canClaim);
    }
  };
  syncHangarFromRepo();

  let quality: QualityTier = platform.recommendedQuality === 'portal-fast' ? 'portal-fast' : 'cinema';
  let activeMissionId: MissionId = 'm1-ocean-strike';
  let active = await buildSortie(getMissionSpec(activeMissionId), baker, gpuCanvas, hangar, quality);
  scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);

  const seedVisuals = (s: LoadedSortie) => {
    for (const vp of vortexPools) vp.clear();
    particles.clear();
    for (let pre = 0; pre < 18; pre++) {
      s.world.stepFixed({ seq: pre, pitch: 0.015, roll: 0, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC);
      const snap = s.world.createSnapshot();
      for (let i = 0; i < Math.min(snap.entities.length, vortexPools.length); i++) {
        const e = snap.entities[i];
        if (e && e.kind !== 'missile') vortexPools[i]?.update(e.positionMeters, e.orientationQuat, 0.72, FIXED_DT_SEC);
      }
    }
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
  let crashModalShown = false;
  let victoryModalShown = false;
  let activeHangarTab: 'aircraft' | 'upgrades' | 'livery' = 'aircraft';
  let firstInputFired = false;
  let controlScheme: ControlScheme = platform.storage.getItem(STORAGE_KEY_CTRL) === 'sim-inverted' ? 'sim-inverted' : 'arcade';
  let autoAccel = platform.storage.getItem(STORAGE_KEY_AUTO_ACCEL) !== 'off';
  active.world.controlScheme = controlScheme;
  let cameraMode: CameraViewMode = 'orbit';
  let preferredCam: CameraViewMode = 'chase';
  let showDebug = false;
  let shardLoopbackActive = false;
  let loadingSortie = false;

  const keys = new Set<string>();
  const touchFlags = { boost: false, brake: false, cannon: false };
  let throttle = active.world.player.throttle;
  let afterburner = true;
  let seq = 0;

  const nextMissionSpec = (): MissionSpec => {
    const idx = MISSION_PRESETS.findIndex((m) => m.id === activeMissionId);
    return MISSION_PRESETS[(idx + 1) % MISSION_PRESETS.length] ?? MISSION_PRESETS[0]!;
  };

  const updateSortieUi = () => {
    const spec = getMissionSpec(activeMissionId);
    m1Btn?.classList.toggle('active', activeMissionId === 'm1-ocean-strike');
    m2Btn?.classList.toggle('active', activeMissionId === 'm2-valley-intercept');
    m3Btn?.classList.toggle('active', activeMissionId === 'm3-iron-armada');
    if (missionBriefEl) missionBriefEl.textContent = spec.brief;
    const isSim = controlScheme === 'sim-inverted';
    if (titleCtrlBtn) {
      titleCtrlBtn.textContent = isSim ? 'CTRL: SIM INVERTED' : 'CTRL: ARCADE';
      titleCtrlBtn.classList.toggle('active', isSim);
    }
    if (ctrlBtn) ctrlBtn.textContent = isSim ? 'CONTROLS: SIM INVERTED (S=CLIMB)' : 'CONTROLS: ARCADE (W=CLIMB)';
    if (titleAutoAccelBtn) {
      titleAutoAccelBtn.textContent = autoAccel ? 'AUTO-ACCEL: ON' : 'AUTO-ACCEL: OFF';
      titleAutoAccelBtn.classList.toggle('active', autoAccel);
    }
    if (autoAccelBtn) autoAccelBtn.textContent = autoAccel ? 'AUTO-ACCEL: ON' : 'AUTO-ACCEL: OFF';
    if (titleCtrlHint) {
      titleCtrlHint.innerHTML = isSim
        ? '<span><kbd>W/↑</kbd> Dive · <kbd>S/↓</kbd> Climb · <kbd>A/D/←/→</kbd> Roll · <kbd>Q/E</kbd> Rudder</span><span><kbd>Shift/+</kbd> Faster · <kbd>Ctrl/−</kbd> Slower · <kbd>Space</kbd> 30mm · <kbd>J/K</kbd> Missiles</span>'
        : '<span><kbd>W/↑</kbd> Climb · <kbd>S/↓</kbd> Dive · <kbd>A/D/←/→</kbd> Turn</span><span><kbd>Shift/+</kbd> Faster · <kbd>Ctrl/−</kbd> Slower · <kbd>Space</kbd> 30mm · <kbd>J/K</kbd> Missiles · <kbd>C</kbd> Cam</span>';
    }
    if (camChip) {
      const lbl = preferredCam === 'cockpit' ? 'HUD' : preferredCam === 'target' ? 'LOCK' : 'CHASE';
      camChip.textContent = `CAM: ${lbl} [C]`;
    }
    if (switchSortieBtn) {
      const nxt = nextMissionSpec();
      switchSortieBtn.textContent = `NEXT: ${nxt.code} ${nxt.title}`;
    }
    if (qualityBtn) qualityBtn.textContent = `QUALITY: ${quality.toUpperCase()}`;
    if (muteBtn) muteBtn.textContent = `AUDIO: ${audio.muted ? 'OFF' : 'ON'}`;
    if (shardBtn) shardBtn.textContent = `MODE: ${shardLoopbackActive ? 'SHARD LOOPBACK' : 'SOLO OFFLINE'}`;
  };
  updateSortieUi();

  const toggleControls = () => {
    controlScheme = controlScheme === 'arcade' ? 'sim-inverted' : 'arcade';
    active.world.controlScheme = controlScheme;
    platform.storage.setItem(STORAGE_KEY_CTRL, controlScheme);
    updateSortieUi();
  };
  const toggleAutoAccel = () => {
    autoAccel = !autoAccel;
    platform.storage.setItem(STORAGE_KEY_AUTO_ACCEL, autoAccel ? 'on' : 'off');
    updateSortieUi();
  };
  const cycleCamera = () => {
    viewKeyPressed = true;
    const order: CameraViewMode[] = ['chase', 'cockpit', 'target'];
    preferredCam = order[(order.indexOf(preferredCam) + 1) % order.length] ?? 'chase';
    if (isPlaying && active.world.player.alive) cameraMode = preferredCam;
    updateSortieUi();
  };

  const setHangarTab = (tab: 'aircraft' | 'upgrades' | 'livery') => {
    activeHangarTab = tab;
    tabAircraft?.classList.toggle('active', tab === 'aircraft');
    tabUpgrades?.classList.toggle('active', tab === 'upgrades');
    tabLivery?.classList.toggle('active', tab === 'livery');
    if (panelAircraft) panelAircraft.style.display = tab === 'aircraft' ? 'block' : 'none';
    if (panelUpgrades) panelUpgrades.style.display = tab === 'upgrades' ? 'block' : 'none';
    if (panelLivery) panelLivery.style.display = tab === 'livery' ? 'block' : 'none';
  };

  let viewKeyPressed = false;
  let tutToastText = '';
  let tutToastTimerSec = 0;

  const SPOTLIGHT_IDS = ['btn-boost', 'slot-cannon', 'slot-aim', 'slot-agm', 'slot-flare', 'cam-chip', 'pause-btn'];
  const clearSpotlights = () => {
    for (const id of SPOTLIGHT_IDS) document.getElementById(id)?.classList.remove('tut-spotlight');
  };

  const syncTutorialUi = () => {
    if (tutorialOpenBtn) {
      tutorialOpenBtn.classList.toggle('newcomer-glow', !tutorial.completed && !tutorial.skipped);
      tutorialOpenBtn.textContent = !tutorial.completed && !tutorial.skipped ? 'TUTORIAL · +250 CR' : 'TUTORIAL';
    }
    if (!tutorialPill || !tutorialText) return;
    clearSpotlights();
    const canShowInFlight = isPlaying && !isPaused && active.world.player.alive && !active.world.missionComplete;
    if (canShowInFlight && tutToastTimerSec > 0 && tutToastText) {
      tutorialPill.classList.remove('hidden');
      if (tutorialStepBadge) tutorialStepBadge.textContent = 'TRAINING COMPLETE';
      if (tutorialDots) tutorialDots.innerHTML = TUTORIAL_STEPS.map(() => '<span class="tut-dot done"></span>').join('');
      tutorialText.textContent = tutToastText;
      if (tutorialTip) tutorialTip.textContent = 'You are cleared for combat sorties. Press P to pause anytime.';
      if (tutorialSkipBtn) tutorialSkipBtn.textContent = 'OK';
      return;
    }
    const step = tutorial.currentStep;
    const show = canShowInFlight && step !== null;
    tutorialPill.classList.toggle('hidden', !show);
    if (show && step) {
      if (tutorialStepBadge) tutorialStepBadge.textContent = `TRAINING · ${tutorial.currentStepIndex + 1}/${TUTORIAL_STEPS.length}`;
      if (tutorialDots) {
        tutorialDots.innerHTML = TUTORIAL_STEPS.map((_, idx) => {
          const cls = idx < tutorial.currentStepIndex ? 'done' : idx === tutorial.currentStepIndex ? 'active' : '';
          return `<span class="tut-dot ${cls}"></span>`;
        }).join('');
      }
      tutorialText.innerHTML = `<kbd>${step.keyHint}</kbd> ${step.prompt}`;
      if (tutorialTip) tutorialTip.textContent = step.tip;
      if (tutorialSkipBtn) tutorialSkipBtn.textContent = 'SKIP';
      for (const id of step.spotlightIds) document.getElementById(id)?.classList.add('tut-spotlight');
    }
  };
  syncTutorialUi();

  const renderDailyUi = () => {
    const snap = metaRepo.snapshot;
    const status = metaRepo.getDailyStatus();
    if (dailyStreakPill) dailyStreakPill.textContent = `STREAK ${snap.daily.streakCount}/7`;
    if (dailyGrid) {
      dailyGrid.innerHTML = '';
      DAILY_REWARD_SCHEDULE.forEach((amt, idx) => {
        const dayNum = idx + 1;
        const cell = document.createElement('div');
        const isClaimed = dayNum <= snap.daily.streakCount && !status.canClaim;
        const isNext = dayNum === status.nextDayIndex && status.canClaim;
        cell.className = `daily-cell${isClaimed ? ' claimed' : ''}${isNext ? ' today' : ''}`;
        cell.innerHTML = `<strong>D${dayNum}</strong><br>+${amt}`;
        dailyGrid.appendChild(cell);
      });
    }
    if (dailyStatusEl) {
      dailyStatusEl.textContent = status.canClaim
        ? `Day ${status.nextDayIndex} bonus ready (+${status.rewardCredits} CR UTC)`
        : status.reason === 'clock-skew'
          ? 'Device clock moved backwards — daily claim paused.'
          : 'Already claimed today. Check back after 00:00 UTC.';
    }
    if (dailyClaimBtn instanceof HTMLButtonElement) {
      dailyClaimBtn.disabled = !status.canClaim;
      dailyClaimBtn.textContent = status.canClaim ? `CLAIM +${status.rewardCredits} CR` : 'CLAIMED TODAY';
    }
  };

  const renderHangarUi = () => {
    syncHangarFromRepo();
    const meta = metaRepo.snapshot;
    setHangarTab(activeHangarTab);
    hangarPreview?.setSelection(meta.selectedAircraftIndex, meta.selectedLiveryIndex, quality);

    if (panelAircraft) {
      panelAircraft.innerHTML = '';
      AIRCRAFT_CLASSES.forEach((cls, idx) => {
        const unlocked = meta.unlockedAircraftIds.includes(cls.id);
        const equipped = meta.selectedAircraftIndex === idx;
        const cost = getAircraftUnlockCost(idx);
        const eff = getEffectiveStats(idx, meta.upgrades);
        const affordable = meta.credits >= cost;
        const card = document.createElement('div');
        card.className = `jet-card${equipped ? ' active' : ''}`;
        const mkStat = (lbl: string, val: number) =>
          `<div>${lbl} ${val}<div class="stat-bar"><div class="stat-fill" style="width:${val}%"></div></div></div>`;
        card.innerHTML = `
          <div class="jet-head">
            <div><div class="upg-title">${cls.name}</div><div class="upg-sub">${cls.role}</div></div>
            <button type="button" class="upg-buy" data-jet="${idx}"${!unlocked && !affordable ? ' disabled' : ''}>${equipped ? 'EQUIPPED' : unlocked ? 'EQUIP' : `UNLOCK · ${cost}`}</button>
          </div>
          <div class="stat-grid">
            ${mkStat('THR', eff.thrust)}${mkStat('TRN', eff.turn)}
            ${mkStat('ARM', eff.armor)}${mkStat('CM', eff.countermeasures)}
          </div>`;
        const btn = card.querySelector('button');
        if (btn) {
          btn.onclick = () => {
            const res = metaRepo.unlockOrSelectAircraft(idx);
            if (!res.ok) return;
            syncHangarFromRepo();
            active.world.applyHangarProgress(hangar);
            renderHangarUi();
          };
        }
        panelAircraft.appendChild(card);
      });
    }

    if (panelUpgrades) {
      panelUpgrades.innerHTML = '';
      for (const spec of UPGRADE_TRACK_SPECS) {
        const lvl = meta.upgrades[spec.track];
        const maxed = lvl >= MAX_UPGRADE_LEVEL;
        const cost = getUpgradeCost(lvl);
        const preview = getUpgradeDeltaPreview(meta.selectedAircraftIndex, meta.upgrades, spec.track);
        const statKey = spec.track === 'engine' ? 'thrust' : spec.track;
        const baseVal = preview.before[statKey];
        const deltaVal = preview.delta;
        const row = document.createElement('div');
        row.className = 'upg-row';
        row.style.flexDirection = 'column';
        row.style.alignItems = 'stretch';
        row.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px;">
            <div><div class="upg-title">${spec.label} · Lv ${lvl}/${MAX_UPGRADE_LEVEL}</div><div class="upg-sub">${spec.summary}</div></div>
            <button type="button" class="upg-buy"${maxed || meta.credits < cost ? ' disabled' : ''}>${maxed ? 'MAXED' : `${cost} CR`}</button>
          </div>
          <div class="stat-track">
            <div class="stat-fill" style="width:${baseVal}%"></div>
            <div class="stat-fill-delta" style="width:${maxed ? 0 : deltaVal}%"></div>
          </div>`;
        const btn = row.querySelector('button');
        if (btn) {
          btn.onclick = () => {
            const res = metaRepo.purchaseUpgrade(spec.track);
            if (!res.ok) return;
            syncHangarFromRepo();
            active.world.applyHangarProgress(hangar);
            renderHangarUi();
          };
        }
        panelUpgrades.appendChild(row);
      }
    }

    if (panelLivery) {
      panelLivery.innerHTML = '';
      const row = document.createElement('div');
      row.className = 'livery-row';
      LIVERY_PRESETS.forEach((p, idx) => {
        const unlocked = meta.unlockedLiveryIndices.includes(idx);
        const equipped = meta.selectedLiveryIndex === idx;
        const cost = getLiveryUnlockCost(idx);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `livery-btn${equipped ? ' active' : ''}`;
        if (!unlocked && meta.credits < cost) b.disabled = true;
        const cssRgb = `rgb(${Math.round(p.rgb[0] * 255)}, ${Math.round(p.rgb[1] * 255)}, ${Math.round(p.rgb[2] * 255)})`;
        const tag = equipped ? 'EQUIPPED' : unlocked ? 'EQUIP' : `${cost} CR`;
        b.innerHTML = `<span class="swatch" style="background:${cssRgb}"></span>${p.name}<br><span style="color:${equipped ? '#6ee7b7' : '#ffe484'};font-size:9px;">${tag}</span>`;
        b.onclick = () => {
          const res = metaRepo.unlockOrSelectLivery(idx);
          if (!res.ok) return;
          syncHangarFromRepo();
          active.world.applyHangarProgress(hangar);
          renderHangarUi();
        };
        row.appendChild(b);
      });
      panelLivery.appendChild(row);
    }
  };

  const openHangar = () => {
    renderHangarUi();
    hangarModal?.classList.remove('hidden');
    hangarPreview?.start();
  };
  const closeHangar = () => {
    hangarPreview?.stop();
    hangarModal?.classList.add('hidden');
    if (isPaused) pauseModal?.classList.remove('hidden');
    else if (!active.world.player.alive) crashModal?.classList.remove('hidden');
    else if (active.world.missionComplete) victoryModal?.classList.remove('hidden');
  };

  const switchMission = async (missionId: MissionId) => {
    if (loadingSortie || missionId === activeMissionId) return;
    loadingSortie = true;
    if (switchSortieBtn) switchSortieBtn.textContent = 'LOADING...';
    const old = active;
    old.renderer?.dispose();
    old.loopback.dispose();
    activeMissionId = missionId;
    active = await buildSortie(getMissionSpec(missionId), baker, gpuCanvas, hangar, quality);
    active.world.controlScheme = controlScheme;
    crashModalShown = false;
    victoryModalShown = false;
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    seedVisuals(active);
    sortieCounter += 1;
    scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);
    throttle = active.world.player.throttle;
    if (shardLoopbackActive) {
      active.world.mode = 'multiplayer-shard';
      active.world.shardId = active.shardServer.getClientShard('player-1');
    }
    updateSortieUi();
    loadingSortie = false;
  };

  const doRetry = () => {
    active.world.resetPlayer();
    active.world.controlScheme = controlScheme;
    active.world.applyHangarProgress(hangar);
    sortieCounter += 1;
    scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);
    seedVisuals(active);
    syncTutorialUi();
    throttle = active.world.player.throttle;
    afterburner = true;
    crashModalShown = false;
    victoryModalShown = false;
    cameraMode = preferredCam;
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    hudChrome?.classList.remove('hidden');
    setPaused(false);
    active.predictor.clear();
  };

  const goHome = () => {
    isPlaying = false;
    isPaused = false;
    firstInputFired = false;
    cameraMode = 'orbit';
    tutToastText = '';
    tutToastTimerSec = 0;
    keys.clear();
    touchFlags.boost = false;
    touchFlags.brake = false;
    touchFlags.cannon = false;
    platform.gameplayStop();
    active.world.resetPlayer();
    active.world.controlScheme = controlScheme;
    active.world.applyHangarProgress(hangar);
    sortieCounter += 1;
    scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);
    seedVisuals(active);
    throttle = active.world.player.throttle;
    afterburner = true;
    crashModalShown = false;
    victoryModalShown = false;
    hudChrome?.classList.add('hidden');
    pauseModal?.classList.add('hidden');
    hangarModal?.classList.add('hidden');
    dailyModal?.classList.add('hidden');
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    hangarPreview?.stop();
    titleOverlay?.classList.remove('hidden');
    active.predictor.clear();
    syncHangarFromRepo();
    syncTutorialUi();
    updateSortieUi();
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
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    hudChrome?.classList.remove('hidden');
    syncTutorialUi();
  };
  const setPaused = (paused: boolean) => {
    if (!isPlaying) return;
    isPaused = paused;
    pauseModal?.classList.toggle('hidden', !paused);
    syncTutorialUi();
    if (paused) platform.gameplayStop();
    else if (firstInputFired) platform.gameplayStart();
  };

  playBtn?.addEventListener('click', startPlay);
  m1Btn?.addEventListener('click', () => { void switchMission('m1-ocean-strike'); });
  m2Btn?.addEventListener('click', () => { void switchMission('m2-valley-intercept'); });
  m3Btn?.addEventListener('click', () => { void switchMission('m3-iron-armada'); });
  titleCtrlBtn?.addEventListener('click', toggleControls);
  ctrlBtn?.addEventListener('click', toggleControls);
  titleAutoAccelBtn?.addEventListener('click', toggleAutoAccel);
  autoAccelBtn?.addEventListener('click', toggleAutoAccel);
  homeBtn?.addEventListener('click', goHome);
  camChip?.addEventListener('click', cycleCamera);
  tabAircraft?.addEventListener('click', () => setHangarTab('aircraft'));
  tabUpgrades?.addEventListener('click', () => setHangarTab('upgrades'));
  tabLivery?.addEventListener('click', () => setHangarTab('livery'));
  hangarOpenBtn?.addEventListener('click', openHangar);
  pauseHangarBtn?.addEventListener('click', () => { pauseModal?.classList.add('hidden'); openHangar(); });
  crashHangarBtn?.addEventListener('click', () => { crashModal?.classList.add('hidden'); openHangar(); });
  vicHangarBtn?.addEventListener('click', () => { victoryModal?.classList.add('hidden'); openHangar(); });
  hangarCloseBtn?.addEventListener('click', closeHangar);
  dailyOpenBtn?.addEventListener('click', () => { renderDailyUi(); dailyModal?.classList.remove('hidden'); });
  dailyCloseBtn?.addEventListener('click', () => dailyModal?.classList.add('hidden'));
  dailyClaimBtn?.addEventListener('click', () => {
    metaRepo.claimDailyReward();
    syncHangarFromRepo();
    renderDailyUi();
  });
  tutorialOpenBtn?.addEventListener('click', () => {
    tutorial.reset();
    metaRepo.resetTutorial();
    tutToastText = '';
    tutToastTimerSec = 0;
    // Launch straight into open Valley canyon sky for a calm newcomer training flight.
    const launch = () => {
      startPlay();
      syncTutorialUi();
    };
    if (activeMissionId !== 'm2-valley-intercept') {
      void switchMission('m2-valley-intercept').then(launch);
    } else {
      launch();
    }
  });
  tutorialSkipBtn?.addEventListener('click', () => {
    if (tutToastTimerSec > 0) {
      tutToastTimerSec = 0;
      tutToastText = '';
    } else {
      tutorial.skip();
      metaRepo.updateTutorial(tutorial.completed, tutorial.skipped, tutorial.currentStepIndex);
    }
    syncTutorialUi();
  });
  resetTutBtn?.addEventListener('click', () => {
    tutorial.reset();
    metaRepo.resetTutorial();
    tutToastText = '';
    tutToastTimerSec = 0;
    syncTutorialUi();
  });
  vicAdBonusBtn?.addEventListener('click', () => {
    if (!lastSettledSortieId) return;
    void metaRepo.claimSortieAdBonus(lastSettledSortieId, lastSettledPayout, () => platform.showRewardedAd()).then((res) => {
      if (res.granted) {
        syncHangarFromRepo();
        const payEl = document.getElementById('vic-payout');
        if (payEl) payEl.textContent = `+${lastSettledPayout + res.bonusCredits} CR (2×)`;
        if (vicAdBonusBtn) { vicAdBonusBtn.disabled = true; vicAdBonusBtn.textContent = 'BONUS CLAIMED'; }
      }
    });
  });
  pauseBtn?.addEventListener('click', () => setPaused(!isPaused));
  resumeBtn?.addEventListener('click', () => setPaused(false));
  restartBtn?.addEventListener('click', doRetry);
  retryBtn?.addEventListener('click', doRetry);
  replayMissionBtn?.addEventListener('click', doRetry);
  nextMissionBtn?.addEventListener('click', () => {
    const nxt = nextMissionSpec();
    void switchMission(nxt.id).then(() => {
      cameraMode = preferredCam;
      hudChrome?.classList.remove('hidden');
      setPaused(false);
    });
  });
  muteBtn?.addEventListener('click', () => { audio.muted = !audio.muted; updateSortieUi(); });
  qualityBtn?.addEventListener('click', () => {
    const order: QualityTier[] = ['portal-fast', 'standard', 'cinema'];
    quality = order[(order.indexOf(quality) + 1) % order.length] ?? 'cinema';
    if (active.renderer) active.renderer.quality = quality;
    hangarPreview?.setSelection(hangar.aircraftIndex, hangar.liveryIndex, quality);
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
    const nxt = nextMissionSpec();
    void switchMission(nxt.id).then(() => setPaused(false));
  });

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
    if (e.code === 'KeyC' && !e.repeat) cycleCamera();
    if (e.code === 'KeyV' && !e.repeat && isPlaying && active.world.player.alive) {
      preferredCam = preferredCam === 'target' ? 'chase' : 'target';
      cameraMode = preferredCam;
      updateSortieUi();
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
    if (e.code === 'KeyR' && !e.repeat && isPlaying) doRetry();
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
    hangarPreview?.dispose(); platform.dispose(); active.renderer?.dispose(); baker.dispose(); active.loopback.dispose(); audio.dispose();
  });

  let prevMs = performance.now();
  let smoothedFps = 60;
  let smokePulseTimer = 0;

  const frame = (nowMs: number) => {
    const rawDt = Math.max(0.001, (nowMs - prevMs) * 0.001);
    prevMs = nowMs;
    smoothedFps = smoothedFps * 0.92 + (1 / rawDt) * 0.08;
    const clampedFrameDt = Math.min(rawDt, 0.05);
    const simDt = clampedFrameDt * GAME_TIME_SCALE;

    const world = active.world;
    const boostHeld = keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('Equal') || keys.has('NumpadAdd') || touchFlags.boost;
    const brakeHeld = keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('Minus') || keys.has('NumpadSubtract') || touchFlags.brake;
    const upHeld = keys.has('KeyW') || keys.has('ArrowUp');
    const downHeld = keys.has('KeyS') || keys.has('ArrowDown');
    const leftHeld = keys.has('KeyA') || keys.has('ArrowLeft');
    const rightHeld = keys.has('KeyD') || keys.has('ArrowRight');

    btnBoost?.classList.toggle('lit', isPlaying && boostHeld);
    btnBrake?.classList.toggle('lit', isPlaying && brakeHeld);

    if (!isPaused && !loadingSortie) {
      if (isPlaying && !world.missionComplete) {
        if (boostHeld) {
          throttle = Math.min(1, throttle + 0.68 * clampedFrameDt);
          afterburner = true;
        } else if (brakeHeld) {
          throttle = Math.max(0.22, throttle - 0.68 * clampedFrameDt);
          if (throttle < 0.62) afterburner = false;
        } else if (autoAccel) {
          // Smooth auto-acceleration back up toward cruise/afterburner when user isn't braking.
          if (throttle < 0.92) throttle = Math.min(0.92, throttle + 0.24 * clampedFrameDt);
          afterburner = true;
        }
        if (keys.has('KeyT')) world.advanceTimeOfDay(clampedFrameDt * 2.5);
        if (keys.has('Space') || touchFlags.cannon) {
          if (world.fireCannon()) audio.playCannonShot();
        }
      }

      let pitchCmd = 0; let rollCmd = 0; let yawCmd = 0;
      if (isPlaying && world.player.alive && !world.missionComplete) {
        const upVal = (upHeld ? 1 : 0) - (downHeld ? 1 : 0);
        const sideDir = (leftHeld ? 1 : 0) - (rightHeld ? 1 : 0);
        if (controlScheme === 'sim-inverted') {
          pitchCmd = -upVal;
          rollCmd = -sideDir;
          yawCmd = (keys.has('KeyQ') ? 0.9 : 0) - (keys.has('KeyE') ? 0.9 : 0);
        } else {
          pitchCmd = upVal;
          yawCmd = Math.max(-1, Math.min(1, sideDir + (keys.has('KeyQ') ? 0.6 : 0) - (keys.has('KeyE') ? 0.6 : 0)));
          rollCmd = -sideDir;
        }
      } else if (!isPlaying || world.missionComplete) {
        pitchCmd = Math.sin(world.simTimeSec * 0.35) * 0.05;
        rollCmd = Math.sin(world.simTimeSec * 0.22) * 0.16;
        yawCmd = 0;
        throttle = 0.85;
        afterburner = true;
      }

      const input: PilotInput = { seq: ++seq, pitch: pitchCmd, roll: rollCmd, yaw: yawCmd, throttle, afterburner };
      const steps = world.advanceFrame(simDt, input);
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

      if (tutToastTimerSec > 0) {
        tutToastTimerSec = Math.max(0, tutToastTimerSec - clampedFrameDt);
        if (tutToastTimerSec === 0) syncTutorialUi();
      }
      if (isPlaying && !isPaused && !world.missionComplete && world.player.alive && tutorial.isActive) {
        const progressed = tutorial.observe({
          throttleUsed: boostHeld || brakeHeld,
          steerUsed: upHeld || downHeld || leftHeld || rightHeld,
          cannonUsed: keys.has('Space') || touchFlags.cannon,
          ordnanceOrFlareUsed: keys.has('KeyJ') || keys.has('KeyK') || keys.has('KeyX'),
          pauseOrRestartUsed: viewKeyPressed || keys.has('KeyC') || keys.has('KeyV') || keys.has('KeyP') || keys.has('KeyR'),
        });
        viewKeyPressed = false;
        if (progressed) {
          metaRepo.updateTutorial(tutorial.completed, tutorial.skipped, tutorial.currentStepIndex);
          if (tutorial.completed) {
            const reward = metaRepo.claimTutorialReward();
            tutorial.rewardClaimed = true;
            syncHangarFromRepo();
            tutToastText = reward.granted ? `All 5 steps done! +${reward.credits} CR bonus` : 'All 5 steps complete! Good hunting.';
            tutToastTimerSec = 4.5;
          }
          syncTutorialUi();
        }
      }

      for (const sev of world.drainScoreEvents()) {
        scoreTracker.recordEvent(sev);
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
          case 'mission-complete':
            audio.playGateChime();
            platform.happyTime();
            platform.gameplayStop();
            break;
          case 'crash':
          case 'splashdown':
            particles.spawnExplosion(ev.position, ev.intensity);
            particles.spawnShipFirePlume(ev.position, 1.8);
            audio.playCrashImpact();
            cameraMode = 'crash';
            hudChrome?.classList.add('hidden');
            platform.gameplayStop();
            break;
          case 'flare-pop': particles.spawnFlares(ev.position); break;
          case 'gate-pass': audio.playGateChime(); break;
          case 'sonic-boom': audio.playBoomThump(); break;
          case 'player-hit': audio.playPlayerHit(); break;
          default: break;
        }
      }

      smokePulseTimer -= simDt;
      if (smokePulseTimer <= 0) {
        smokePulseTimer = 0.18;
        for (const gt of world.groundTargets) {
          if (gt.burning || !gt.alive) {
            particles.spawnShipFirePlume(gt.position, gt.kind === 'oilrig' ? 1.3 : gt.kind === 'carrier' ? 1.4 : 0.9);
          }
        }
        if (!world.player.alive && world.crashPos) particles.spawnShipFirePlume(world.crashPos, 1.65);
      }
      particles.update(simDt);

      if (!world.player.alive && !crashModalShown && world.crashTimerSec >= 1.6) {
        crashModalShown = true;
        scoreTracker.recordShotStats(world.shotsFiredCount, world.shotsHitCount);
        const prevBest = metaRepo.snapshot.personalBests[active.mission.id] ?? 0;
        const breakdown = scoreTracker.finalize({
          completed: false,
          elapsedSec: world.airborneSec,
          remainingHealthPct: 0,
          previousBestScore: prevBest,
        });
        const settled = metaRepo.settleSortiePayout({
          sortieId: breakdown.sortieId,
          missionId: breakdown.missionId,
          totalScore: breakdown.totalScore,
          completed: false,
          stars: 0,
        });
        lastSettledSortieId = breakdown.sortieId;
        lastSettledPayout = settled.credited;
        syncHangarFromRepo();
        const rEl = document.getElementById('crash-reason-badge');
        const sEl = document.getElementById('db-score');
        const pEl = document.getElementById('db-payout');
        const hEl = document.getElementById('db-hits');
        const tEl = document.getElementById('db-time');
        if (rEl) rEl.textContent = world.crashReason ?? 'AIRCRAFT LOST';
        if (sEl) sEl.textContent = `${breakdown.totalScore} (${breakdown.rank})`;
        if (pEl) pEl.textContent = `+${settled.credited} CR`;
        if (hEl) hEl.textContent = `${breakdown.kills + breakdown.surfaceStrikes} / ${Math.round(breakdown.accuracyRatio * 100)}%`;
        if (tEl) tEl.textContent = `${Math.floor(world.airborneSec)}s / ${world.maxGLoad.toFixed(1)}G`;
        crashModal?.classList.remove('hidden');
      }

      if (world.missionComplete && !victoryModalShown) {
        victoryModalShown = true;
        hudChrome?.classList.add('hidden');
        syncTutorialUi();
        scoreTracker.recordShotStats(world.shotsFiredCount, world.shotsHitCount);
        const prevBest = metaRepo.snapshot.personalBests[active.mission.id] ?? 0;
        const breakdown = scoreTracker.finalize({
          completed: true,
          elapsedSec: world.airborneSec,
          remainingHealthPct: world.player.health,
          previousBestScore: prevBest,
        });
        const settled = metaRepo.settleSortiePayout({
          sortieId: breakdown.sortieId,
          missionId: breakdown.missionId,
          totalScore: breakdown.totalScore,
          completed: true,
          stars: breakdown.stars,
        });
        lastSettledSortieId = breakdown.sortieId;
        lastSettledPayout = settled.credited;
        syncHangarFromRepo();
        const stEl = document.getElementById('vic-stars');
        const rkEl = document.getElementById('vic-rank');
        const tiEl = document.getElementById('vic-title');
        const scEl = document.getElementById('vic-score');
        const pyEl = document.getElementById('vic-payout');
        const acEl = document.getElementById('vic-acc');
        const hpEl = document.getElementById('vic-hp');
        if (stEl) stEl.textContent = `${'★'.repeat(breakdown.stars)}${'☆'.repeat(3 - breakdown.stars)}`;
        if (rkEl) rkEl.textContent = `RANK ${breakdown.rank}${settled.isNewBest ? ' · NEW BEST!' : ''}`;
        if (tiEl) tiEl.textContent = `${active.mission.title} CLEARED`;
        if (scEl) scEl.textContent = `${breakdown.totalScore} / ${metaRepo.snapshot.personalBests[active.mission.id] ?? breakdown.totalScore}`;
        if (pyEl) pyEl.textContent = `+${settled.credited} CR`;
        if (acEl) acEl.textContent = `${breakdown.kills + breakdown.surfaceStrikes} / ${Math.round(breakdown.accuracyRatio * 100)}%`;
        if (hpEl) hpEl.textContent = `${Math.floor(world.airborneSec)}s / ${Math.round(world.player.health)}%`;
        if (vicAdBonusBtn) {
          const canAd = platform.target !== 'standalone';
          vicAdBonusBtn.classList.toggle('hidden', !canAd);
          vicAdBonusBtn.style.display = canAd ? 'block' : 'none';
          vicAdBonusBtn.disabled = false;
          vicAdBonusBtn.textContent = `DOUBLE PAYOUT (+${settled.credited} CR AD)`;
        }
        victoryModal?.classList.remove('hidden');
      }
    }

    const remoteEntities = isPlaying && shardLoopbackActive ? active.predictor.sampleRemoteEntities(world.simTimeSec) : undefined;
    const snapshot = world.createSnapshot(remoteEntities);
    if (!isPaused && !loadingSortie) {
      for (let i = 0; i < Math.min(snapshot.entities.length, vortexPools.length); i++) {
        const e = snapshot.entities[i];
        if (e && e.kind !== 'missile') {
          const anchorIdx = i === 0 ? hangar.aircraftIndex : e.kind === 'drone' ? 1 : 0;
          const anchor = AIRCRAFT_VFX_ANCHORS[anchorIdx] ?? AIRCRAFT_VFX_ANCHORS[0]!;
          vortexPools[i]?.update(
            e.positionMeters,
            e.orientationQuat,
            Math.max(0.45, e.vfx.wingtipVortexIntensity),
            simDt,
            anchor.wingtipLeft,
            anchor.wingtipRight,
          );
        }
      }
    }

    if (cntFlare) cntFlare.textContent = String(world.ammoFlares);
    if (cntAim) cntAim.textContent = String(world.ammoMissiles);
    if (cntAgm) cntAgm.textContent = String(world.ammoAgm);
    if (cntCannon) cntCannon.textContent = String(Math.floor(world.ammoCannon));
    slotFlare?.classList.toggle('empty', world.ammoFlares <= 0);
    slotAim?.classList.toggle('empty', world.ammoMissiles <= 0);
    slotAgm?.classList.toggle('empty', world.ammoAgm <= 0);

    const playerSnap = snapshot.entities[0];
    if (playerSnap && isPlaying && !isPaused) {
      const topWarn = world.activeWarnings[0]?.code ?? null;
      audio.update(
        world.player.alive && !world.missionComplete ? playerSnap.throttle : 0,
        world.player.alive && !world.missionComplete && playerSnap.vfx.afterburner,
        playerSnap.vfx.mach,
        world.player.alive && !world.missionComplete ? topWarn : null,
        clampedFrameDt,
        world.player.alive && !world.missionComplete && world.player.stallActive,
      );
    }

    let lockedTargetPos: [number, number, number] | null = null;
    if (world.lockedTargetId) {
      const aiT = world.aiAgents.find((a) => a.entity.id === world.lockedTargetId && a.entity.alive);
      if (aiT) {
        lockedTargetPos = [aiT.entity.position.x, aiT.entity.position.y, aiT.entity.position.z];
      } else {
        const gtT = world.groundTargets.find((g) => g.id === world.lockedTargetId && g.alive);
        if (gtT) lockedTargetPos = [gtT.position[0], gtT.position[1] + 12, gtT.position[2]];
      }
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
          screenShake: world.screenShake,
          liveryIndex: hangar.liveryIndex,
          aircraftIndex: hangar.aircraftIndex,
          lockedTargetPos,
          stallActive: world.player.alive && world.player.stallActive,
          crashPos: world.crashPos,
          crashTimerSec: world.crashTimerSec,
          ammoMissiles: world.ammoMissiles,
          ammoAgm: world.ammoAgm,
        },
        gpuCanvas.width, gpuCanvas.height,
      );
    }

    if (loadingSortie) { requestAnimationFrame(frame); return; }
    const obj = world.getMissionObjective();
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
      gLoad: world.player.gLoad,
      fuel: world.player.fuel,
      aglMeters: world.player.aglMeters,
      stallActive: world.player.stallActive,
      blackoutFactor: world.player.blackoutFactor,
      redoutFactor: world.player.redoutFactor,
      activeWarnings: world.activeWarnings,
      cameraMode,
      isCrashed: !world.player.alive || world.missionComplete,
      missionLabel: active.mission.code,
      objectiveText: `${obj.label} ${obj.done}/${obj.total}`,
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
