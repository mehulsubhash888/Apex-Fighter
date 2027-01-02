import type { CareerLevelSpec, StageId } from '../shared/CareerContracts';
import type { QualityTier } from '../shared/QualityTier';
import { JetAudioEngine } from './audio/jetAudio';
import {
  CAREER_STAGES,
  getCareerLevel,
  getCareerLevelByNumber,
  getCareerStage,
  getStageLevels,
} from './career/careerCatalog';
import { CareerProgressRepository } from './career/careerRepo';
import { IS_TEST_UNLOCK_BUILD } from './career/testBuild';
import { DAILY_REWARD_SCHEDULE } from './meta/dailyRewards';
import { SKILL_CHALLENGES } from './meta/challenges';
import {
  clampSensitivity,
  clampVolume,
  detectPrefersReducedMotion,
  loadGameSettings,
  saveGameSetting,
  SETTINGS_KEYS,
  type TouchLayoutOffset,
  type UiTextSize,
} from './meta/settings';
import { AutoQualityGovernor } from './render/autoQuality';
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
import {
  createPlatformAdapter,
  maybeInitVercelAnalytics,
  shouldShowRewardedAdButton,
  shouldTriggerInterstitialAd,
  type InputMode,
} from './platform/index';
import {
  AircraftTapTracker,
  combineControlAxis,
  computeDefaultSteeringZone,
  computeFloatingStickRadius,
  hitTestAircraftTap,
  isPointInZone,
  isSignificantViewportResize,
  MultiPointerHoldSet,
  VirtualFlightStick,
  type SteeringZoneBounds,
  type TouchHandedness,
  type TouchStickMode,
} from './input/touchControls';
import { preloadBakedLightingPacks, tryLoadBakedTerrainPack } from './render/bakedPackLoader';
import { createTerrainHeightSampler } from './render/clipmapMesh';
import { createApexRenderer } from './render/createRenderer';
import { renderHudOverlay } from './render/fallbackHud';
import type { TutorialControlRect, TutorialOverlayInput } from './render/tutorialCallouts';
import { HangarPreviewRenderer } from './render/hangarPreview';
import { ParticlePool } from './render/particlePool';
import {
  getCameraModeLabel,
  nextGameplayCameraMode,
  type ApexRenderer,
  type CameraViewMode,
} from './render/renderTypes';
import { AIRCRAFT_VFX_ANCHORS } from './render/sceneGeometry';
import { WingtipVortexPool } from './render/vfxBuffers';
import { FIXED_DT_SEC, GAME_TIME_SCALE } from './sim/constants';
import {
  resetAfterburnerControl,
  stepAfterburnerControl,
  toggleAfterburnerKey,
  type AfterburnerControlState,
  type PilotInput,
} from './sim/flight';
import { SimulationWorld } from './sim/world';
import {
  AIRCRAFT_CLASSES,
  isWaterBiome,
  LIVERY_PRESETS,
  MISSION_PRESETS,
  type ControlScheme,
  type FlightAssistMode,
  type GroundTarget,
  type HangarProgress,
  type MissionId,
  type MissionSpec,
  type WorldBiome,
} from './sim/worldEvents';
import { WorldBakeClient, type TerrainBakeResult } from './workers/bakeClient';

const WORLD_SEED = 20261228;
const WORLD_EXTENT_METERS = 4096;

interface StageGeoConfig {
  readonly baseId: string;
  readonly baseName: string;
  readonly airbaseX: number;
  readonly airbaseZ: number;
  readonly airbaseH: number;
  readonly seedOffset: number;
  readonly erosionIterations: number;
}

const STAGE_GEO_CONFIG: Readonly<Record<number, StageGeoConfig>> = {
  1: { baseId: 'base-coast', baseName: 'AF-COAST', airbaseX: -540, airbaseZ: -540, airbaseH: 108, seedOffset: 101, erosionIterations: 14000 },
  2: { baseId: 'base-atoll', baseName: 'AF-ATOLL', airbaseX: -760, airbaseZ: -860, airbaseH: 108, seedOffset: 202, erosionIterations: 14000 },
  3: { baseId: 'base-himalaya', baseName: 'AF-SUMMIT', airbaseX: 0, airbaseZ: -460, airbaseH: 114, seedOffset: 303, erosionIterations: 16000 },
  4: { baseId: 'base-carrier', baseName: 'AF-FLEET', airbaseX: -1520, airbaseZ: -980, airbaseH: 106, seedOffset: 404, erosionIterations: 10000 },
  5: { baseId: 'base-storm', baseName: 'AF-STORM', airbaseX: 280, airbaseZ: -540, airbaseH: 106, seedOffset: 505, erosionIterations: 16000 },
  6: { baseId: 'base-frontier', baseName: 'AF-APEX', airbaseX: 0, airbaseZ: -560, airbaseH: 112, seedOffset: 606, erosionIterations: 16000 },
};

const STAGE_SCENIC_CARRIER_FLEET: readonly GroundTarget[] = [
  { id: 'scenic-carrier', kind: 'carrier', position: [0, 90, -280], headingRad: 0.0, speedMps: 0, hitRadiusMeters: 92, health: 245, maxHealth: 245, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 99 },
  { id: 'scenic-ddg-l', kind: 'destroyer', position: [-380, 90, -540], headingRad: 0.12, speedMps: 0, hitRadiusMeters: 60, health: 135, maxHealth: 135, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 99 },
  { id: 'scenic-ddg-r', kind: 'destroyer', position: [400, 90, -490], headingRad: -0.14, speedMps: 0, hitRadiusMeters: 60, health: 135, maxHealth: 135, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 99 },
];

/** Stage 4 Lv 31 carrier launch puts the full-size carrier deck directly under the stationary jet! */
const STAGE_4_DEPARTURE_CARRIER_FLEET: readonly GroundTarget[] = [
  { id: 'dep-carrier', kind: 'carrier', position: [0, 90, 620], headingRad: 0.0, speedMps: 0, hitRadiusMeters: 92, health: 245, maxHealth: 245, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 99 },
  { id: 'dep-ddg-l', kind: 'destroyer', position: [-360, 90, 140], headingRad: 0.12, speedMps: 0, hitRadiusMeters: 60, health: 135, maxHealth: 135, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 99 },
  { id: 'dep-ddg-r', kind: 'destroyer', position: [380, 90, 180], headingRad: -0.14, speedMps: 0, hitRadiusMeters: 60, health: 135, maxHealth: 135, alive: true, burning: false, smokeTimer: 0, aaCooldownSec: 99 },
];

/** Bounded in-memory cache (max 2 entries) so advancing Lv 1..10 inside a stage is instant without growing memory. */
const stageTerrainCache = new Map<string, TerrainBakeResult>();
function getCachedStageTerrain(key: string): TerrainBakeResult | null {
  return stageTerrainCache.get(key) ?? null;
}
function storeCachedStageTerrain(key: string, terrain: TerrainBakeResult): void {
  if (stageTerrainCache.has(key)) stageTerrainCache.delete(key);
  stageTerrainCache.set(key, terrain);
  while (stageTerrainCache.size > 2) {
    const oldest = stageTerrainCache.keys().next().value;
    if (oldest !== undefined) stageTerrainCache.delete(oldest);
    else break;
  }
}

interface LoadedSortie {
  readonly mission: MissionSpec;
  readonly terrain: Awaited<ReturnType<WorldBakeClient['bakeTerrain']>>;
  readonly terrainSource: 'PACK' | 'WORKER' | 'SYNC';
  readonly wfcManifest: Awaited<ReturnType<WorldBakeClient['bakeWfc']>>;
  readonly terrainHeightAt: (x: number, z: number) => number;
  readonly world: SimulationWorld;
  readonly shardServer: SpatialShardServer;
  readonly loopback: LoopbackShardTransport;
  readonly predictor: PredictionClient;
  readonly renderer: ApexRenderer | null;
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
  careerLevel?: CareerLevelSpec | null,
): Promise<LoadedSortie> {
  const stage = careerLevel ? getCareerStage(careerLevel.stageId) : null;
  const activeBiome: WorldBiome = stage ? stage.biome : mission.biome;
  const activeSortie = stage ? stage.sortie : mission.sortie;
  const activeTod = stage ? stage.timeOfDayHours : mission.timeOfDayHours;
  const activeHum = stage ? stage.humidity : mission.humidity;
  const activeTurb = stage ? stage.turbidity : mission.turbidity;
  const isOcean = isWaterBiome(activeBiome);
  const geo = stage ? STAGE_GEO_CONFIG[stage.number] : undefined;
  const airbaseX = geo ? geo.airbaseX : (isOcean ? -1280 : 0);
  const airbaseZ = geo ? geo.airbaseZ : (isOcean ? -680 : -480);
  const airbaseH = geo ? geo.airbaseH : (isOcean ? 128 : 96);

  const terrainSeed = geo ? WORLD_SEED + geo.seedOffset : (isOcean ? WORLD_SEED + 7 : WORLD_SEED);
  const isQuickPlayPackBiome = activeBiome === 'ocean' || activeBiome === 'canyon';
  const stageCacheKey = `${activeBiome}-${terrainSeed}`;
  const cachedStageTerrain = !isQuickPlayPackBiome ? getCachedStageTerrain(stageCacheKey) : null;
  const [bakedTerrain, wfcManifest] = await Promise.all([
    isQuickPlayPackBiome
      ? tryLoadBakedTerrainPack({
          biome: activeBiome,
          seed: terrainSeed,
          revision: 1,
          size: 256,
          worldExtentMeters: WORLD_EXTENT_METERS,
        })
      : Promise.resolve(cachedStageTerrain),
    baker.bakeWfc({
      id: geo ? geo.baseId : (isOcean ? 'base-pacific' : 'base-alpha'),
      seed: terrainSeed,
      revision: 1,
      baseName: geo ? geo.baseName : (isOcean ? 'AF-FLEET' : 'AF-ALPHA'),
      gridWidth: 8,
      gridDepth: 8,
      cellSizeMeters: 48,
      worldOriginMeters: [airbaseX, airbaseH, airbaseZ],
    }),
  ]);
  const terrain = bakedTerrain ?? await baker.bakeTerrain({
    id: `${stage ? stage.id : mission.id}-0-0`,
    seed: terrainSeed,
    revision: 1,
    size: 256,
    chunkX: 0,
    chunkZ: 0,
    worldExtentMeters: WORLD_EXTENT_METERS,
    biome: activeBiome,
    erosion: {
      iterations: geo ? geo.erosionIterations : (isOcean ? 26000 : 48000),
      inertia: 0.08,
      sedimentCapacityFactor: 4.0,
      minSedimentCapacity: 0.01,
      erodeSpeed: 0.3,
      depositSpeed: 0.3,
      evaporateSpeed: 0.02,
      gravityMps2: 9.80665,
      dropletRadius: 3,
      maxLifetimeSteps: geo ? 40 : 48,
    },
    airbasePlateau: {
      centerX: airbaseX,
      centerZ: airbaseZ,
      halfWidthMeters: 200,
      halfDepthMeters: 200,
      blendMarginMeters: 150,
      heightMeters: airbaseH,
    },
    departurePlateau: !isOcean && stage
      ? {
          centerX: 0,
          centerZ: 570,
          halfWidthMeters: 65,
          halfDepthMeters: 230,
          blendMarginMeters: 140,
          heightMeters: 108,
        }
      : undefined,
  });
  if (!isQuickPlayPackBiome && !cachedStageTerrain) {
    storeCachedStageTerrain(stageCacheKey, terrain);
  }
  const terrainSource: 'PACK' | 'WORKER' | 'SYNC' = (isQuickPlayPackBiome && bakedTerrain)
    ? 'PACK'
    : cachedStageTerrain
      ? 'PACK'
      : baker.usingWorker ? 'WORKER' : 'SYNC';

  const terrainHeightAt = createTerrainHeightSampler(terrain.heights, terrain.size, terrain.meta);
  const world = new SimulationWorld({
    id: careerLevel ? `apex-career-${careerLevel.id}` : `apex-fighter-${mission.id}`,
    seed: WORLD_SEED,
    sortie: activeSortie,
    missionId: mission.id,
    mode: 'solo-offline',
    shardId: null,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: activeTod,
    humidity: activeHum,
    turbidity: activeTurb,
    terrainHeightAt,
    spawnAiCount: mission.aiCount,
    careerLevel: careerLevel ?? undefined,
  });
  world.applyHangarProgress(hangar);
  world.syncGroundTargetsFromManifest(wfcManifest);

  const shardServer = new SpatialShardServer({
    seed: WORLD_SEED,
    terrainRevision: terrain.meta.revision,
    wfcRevision: wfcManifest.revision,
    timeOfDayHours: activeTod,
    humidity: activeHum,
    turbidity: activeTurb,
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

  const renderer = await createApexRenderer(
    gpuCanvas,
    terrain.heights,
    terrain.size,
    terrain.meta,
    wfcManifest,
    terrainHeightAt,
    undefined,
    world.departureSurface,
  );
  if (renderer) renderer.quality = quality;

  return { mission, terrain, terrainSource, wfcManifest, terrainHeightAt, world, shardServer, loopback, predictor, renderer };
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
  const m1Btn = document.getElementById('mission-m1') as HTMLButtonElement | null;
  const m2Btn = document.getElementById('mission-m2') as HTMLButtonElement | null;
  const m3Btn = document.getElementById('mission-m3') as HTMLButtonElement | null;
  const m4Btn = document.getElementById('mission-m4') as HTMLButtonElement | null;
  const missionMetaTagEl = document.getElementById('mission-meta-tag');
  const missionBriefEl = document.getElementById('mission-brief');
  const titleCtrlBtn = document.getElementById('title-ctrl-toggle');
  const titleAutoAccelBtn = document.getElementById('title-auto-accel-btn');
  const titleInputBtn = document.getElementById('title-input-toggle');
  const titleModeBtn = document.getElementById('title-mode-btn');
  const titleSettingsBtn = document.getElementById('title-settings-btn');
  const titleContactBtn = document.getElementById('title-contact-btn');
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
  const tutorialShield = document.getElementById('tutorial-shield');
  const tutorialPill = document.getElementById('tutorial-pill');
  const tutorialStepBadge = document.getElementById('tutorial-step-badge');
  const tutorialDots = document.getElementById('tutorial-dots');
  const tutorialText = document.getElementById('tutorial-text');
  const tutorialTip = document.getElementById('tutorial-tip');
  const tutorialInputSwitchBtn = document.getElementById('tutorial-input-switch');
  const tutorialNextBtn = document.getElementById('tutorial-next-btn');
  const tutorialSkipBtn = document.getElementById('tutorial-skip-btn');
  const tutorialOpenBtn = document.getElementById('tutorial-open-btn');
  const resetTutBtn = document.getElementById('reset-tut-btn');
  const settingsModal = document.getElementById('settings-modal');
  const settingsCloseBtn = document.getElementById('settings-close-btn');
  const settingsContactBtn = document.getElementById('settings-contact-btn');
  const setVolumeInput = document.getElementById('set-volume') as HTMLInputElement | null;
  const setVolumeVal = document.getElementById('set-volume-val');
  const setSensInput = document.getElementById('set-sens') as HTMLInputElement | null;
  const setSensVal = document.getElementById('set-sens-val');
  const reducedMotionBtn = document.getElementById('reduced-motion-btn');
  const homeRmNote = document.getElementById('home-reduced-motion-note');
  const autoQualityBtn = document.getElementById('auto-quality-btn');
  const autoQualityStatus = document.getElementById('auto-quality-status');
  const textSizeBtn = document.getElementById('text-size-btn');
  const touchOffsetBtn = document.getElementById('touch-offset-btn');
  const touchStickModeBtn = document.getElementById('touch-stick-mode-btn');
  const touchHandBtn = document.getElementById('touch-hand-btn');
  const flightAssistBtn = document.getElementById('flight-assist-btn');
  const modeModal = document.getElementById('mode-modal');
  const modeCloseBtn = document.getElementById('mode-close-btn');
  const modeSelectSolo = document.getElementById('mode-select-solo');
  const modeSoloBox = document.getElementById('mode-solo-box');
  const modeLabBox = document.getElementById('mode-lab-box');
  const contactModal = document.getElementById('contact-modal');
  const contactCopyBtn = document.getElementById('contact-copy-btn');
  const contactCopyStatus = document.getElementById('contact-copy-status');
  const contactCloseBtn = document.getElementById('contact-close-btn');
  const pauseSettingsBtn = document.getElementById('pause-settings-btn');
  const pauseModeBtn = document.getElementById('pause-mode-btn');
  const pauseContactBtn = document.getElementById('pause-contact-btn');
  const vicAdBonusBtn = document.getElementById('vic-ad-bonus-btn') as HTMLButtonElement | null;
  const vicHomeBtn = document.getElementById('vic-home-btn');
  const crashHomeBtn = document.getElementById('crash-home-btn');
  const careerOpenBtn = document.getElementById('career-open-btn');
  const careerCardSub = document.getElementById('career-card-sub');
  const multiplayerLockedBtn = document.getElementById('multiplayer-locked-btn');
  const mpDevModal = document.getElementById('mp-dev-modal');
  const mpDevOkBtn = document.getElementById('mp-dev-ok-btn');
  let mpDevTimerId: number | null = null;
  const skipDepartureBtn = document.getElementById('skip-departure-btn');
  const careerStagesModal = document.getElementById('career-stages-modal');
  const careerStageGrid = document.getElementById('career-stage-grid');
  const careerRankPill = document.getElementById('career-rank-pill');
  const careerStagesBackBtn = document.getElementById('career-stages-back-btn');
  const careerContinueBtn = document.getElementById('career-continue-btn');
  const careerLevelsModal = document.getElementById('career-levels-modal');
  const careerStageTitle = document.getElementById('career-stage-title');
  const careerStageStarsPill = document.getElementById('career-stage-stars-pill');
  const careerLevelGrid = document.getElementById('career-level-grid');
  const careerLevelDetail = document.getElementById('career-level-detail');
  const careerLevelsBackBtn = document.getElementById('career-levels-back-btn');
  const careerLevelPlayBtn = document.getElementById('career-level-play-btn') as HTMLButtonElement | null;
  const careerResultModal = document.getElementById('career-result-modal');
  const cresNextBtn = document.getElementById('cres-next-btn');
  const cresReplayBtn = document.getElementById('cres-replay-btn');
  const cresStagesBtn = document.getElementById('cres-stages-btn');
  const cresHomeBtn = document.getElementById('cres-home-btn');
  const careerCompleteModal = document.getElementById('career-complete-modal');
  const ccompReplayBtn = document.getElementById('ccomp-replay-btn');
  const ccompStagesBtn = document.getElementById('ccomp-stages-btn');
  const ccompHomeBtn = document.getElementById('ccomp-home-btn');
  const tabAircraft = document.getElementById('tab-aircraft');
  const tabUpgrades = document.getElementById('tab-upgrades');
  const tabLivery = document.getElementById('tab-livery');
  const tabChallenges = document.getElementById('tab-challenges');
  const panelAircraft = document.getElementById('panel-aircraft');
  const panelUpgrades = document.getElementById('panel-upgrades');
  const panelLivery = document.getElementById('panel-livery');
  const panelChallenges = document.getElementById('panel-challenges');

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
  const inputModeBtn = document.getElementById('input-mode-btn');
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
  const dpadUp = document.getElementById('dpad-up');
  const dpadDown = document.getElementById('dpad-down');
  const dpadLeft = document.getElementById('dpad-left');
  const dpadRight = document.getElementById('dpad-right');
  const touchDpadEl = document.getElementById('touch-dpad');
  const lblBoostKey = document.getElementById('lbl-boost-key');
  const lblBrakeKey = document.getElementById('lbl-brake-key');
  const touchStickZoneEl = document.getElementById('touch-stick-zone');
  const touchStickEl = document.getElementById('touch-stick');
  const touchStickKnob = document.getElementById('touch-stick-knob');

  const bootLoader = document.getElementById('boot-loader');
  const bootFill = document.getElementById('boot-fill');
  const bootStatus = document.getElementById('boot-status');
  const setBootProgress = (pct: number, text: string) => {
    if (bootFill) bootFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (bootStatus) bootStatus.textContent = text;
  };
  const dismissBootLoader = () => {
    if (!bootLoader) return;
    bootLoader.classList.add('done');
    window.setTimeout(() => bootLoader.remove(), 320);
  };

  setBootProgress(15, 'Initializing platform…');
  const platform = createPlatformAdapter();
  await platform.init();
  platform.loadingStart();
  setBootProgress(38, 'Loading lighting packs…');
  await preloadBakedLightingPacks();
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
  const careerRepo = new CareerProgressRepository(
    platform.storage,
    IS_TEST_UNLOCK_BUILD ? { unlockAllStages: true, storageKey: 'apex_fighter_career_test_v1' } : undefined,
  );
  let activeCareerLevel: CareerLevelSpec | null = null;
  let selectedCareerStageId: StageId = 'stage-1';
  let selectedCareerLevelId: string = careerRepo.getContinueLevelId();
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

  const initialSettings = loadGameSettings(
    platform.storage,
    platform.deviceType,
    platform.recommendedQuality,
  );
  audio.setMasterVolume(initialSettings.volume);
  audio.muted = initialSettings.muted;

  setBootProgress(62, 'Building terrain & aircraft…');
  let quality: QualityTier = initialSettings.quality;
  let autoQuality: boolean = initialSettings.autoQuality;
  let uiTextSize: UiTextSize = initialSettings.uiTextSize;
  let touchLayoutOffset: TouchLayoutOffset = initialSettings.touchLayoutOffset;
  let touchStickMode: TouchStickMode = initialSettings.touchStickMode;
  let touchHandedness: TouchHandedness = initialSettings.touchHandedness;
  let lastViewportW = window.innerWidth;
  let lastViewportH = window.innerHeight;
  let cachedSteeringZone: SteeringZoneBounds = computeDefaultSteeringZone(lastViewportW, lastViewportH, touchHandedness);
  let autoQualityNote = '';
  const qualityGovernor = new AutoQualityGovernor(quality, autoQuality);
  let activeMissionId: MissionId = 'm1-ocean-strike';
  let active = await buildSortie(getMissionSpec(activeMissionId), baker, gpuCanvas, hangar, quality);
  scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);

  const seedVisuals = (s: LoadedSortie) => {
    for (const vp of vortexPools) vp.clear();
    particles.clear();
    if (!s.world.careerLevel && !(s.world.showcaseMode && s.world.showcaseReducedMotion)) {
      for (let pre = 0; pre < 18; pre++) {
        s.world.stepFixed({ seq: pre, pitch: 0.015, roll: 0, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC);
        const snap = s.world.createSnapshot();
        for (let i = 0; i < Math.min(snap.entities.length, vortexPools.length); i++) {
          const e = snap.entities[i];
          if (e && e.kind !== 'missile') vortexPools[i]?.update(e.positionMeters, e.orientationQuat, 0.72, FIXED_DT_SEC);
        }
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
  // Initialize safe Home showcase pose BEFORE seeding vortex trails so boot frame 0 never smears from mission spawn.
  active.world.showcaseMode = true;
  active.world.showcaseReducedMotion = initialSettings.reducedMotion;
  active.world.resetHomeShowcase();
  seedVisuals(active);
  setBootProgress(100, 'Ready for launch');
  platform.loadingFinished();
  dismissBootLoader();

  let isPlaying = false;
  let isPaused = false;
  let adPaused = false;
  let sortiesEndedCount = 0;
  let lastInterstitialMs = 0;
  let crashModalShown = false;
  let victoryModalShown = false;
  let activeHangarTab: 'aircraft' | 'upgrades' | 'livery' | 'challenges' = 'aircraft';
  let settingsReturnTo: 'title' | 'pause' = 'title';
  let contactReturnTo: 'title' | 'pause' | 'settings' = 'title';
  let modeReturnTo: 'title' | 'pause' = 'title';
  let firstInputFired = false;
  let controlScheme: ControlScheme = initialSettings.controlScheme;
  let flightAssist: FlightAssistMode = initialSettings.flightAssist;
  let autoAccel = initialSettings.autoAccel;
  let sensitivity = initialSettings.sensitivity;
  let reducedMotion = initialSettings.reducedMotion;
  let inputMode: InputMode = initialSettings.inputMode;
  const syncHomeReducedMotionNote = () => {
    if (!homeRmNote) return;
    homeRmNote.classList.toggle('hidden', !reducedMotion);
    if (reducedMotion) {
      const fromOs = platform.storage.getItem(SETTINGS_KEYS.reducedMotion) === null && detectPrefersReducedMotion();
      homeRmNote.textContent = fromOs
        ? 'Reduced Motion is ON (system setting) — home jet is stationary. Change in Settings.'
        : 'Reduced Motion is ON — home jet is stationary. Change in Settings.';
    }
  };
  active.world.controlScheme = controlScheme;
  active.world.flightAssist = flightAssist;
  let cameraMode: CameraViewMode = 'orbit';
  let preferredCam: CameraViewMode = 'chase';
  let showDebug = false;
  let shardLoopbackActive = false;
  let loadingSortie = false;
  let activeGpuCanvas: HTMLCanvasElement = gpuCanvas;
  let recoveringContext = false;

  platform.setAdLifecycleHandlers({
    onAdStart: () => {
      adPaused = true;
      releaseAllTouchControls();
      keys.clear();
      audio.setSystemMuted(true);
      platform.gameplayStop();
    },
    onAdEnd: () => {
      adPaused = false;
      audio.setSystemMuted(document.hidden);
      if (isPlaying && !isPaused && !document.hidden && active.world.player.alive && !active.world.missionComplete && firstInputFired) {
        platform.gameplayStart();
      }
    },
  });

  const maybeShowInterstitial = async (): Promise<void> => {
    const nowMs = Date.now();
    if (!shouldTriggerInterstitialAd({
      target: platform.target,
      environment: platform.environment,
      sortiesEndedCount,
      lastInterstitialMs,
      nowMs,
    })) {
      return;
    }
    lastInterstitialMs = nowMs;
    await platform.showInterstitialAd();
  };

  document.addEventListener('visibilitychange', () => {
    audio.setSystemMuted(document.hidden || adPaused);
    if (document.hidden) {
      releaseAllTouchControls();
      keys.clear();
      if (isPlaying && !isPaused) setPaused(true);
    } else {
      // Prevent large elapsed-time jumps when returning to a hidden Home or paused tab.
      prevMs = performance.now();
    }
  });
  window.addEventListener('blur', () => {
    releaseAllTouchControls();
    keys.clear();
  });
  const suppressContextMenu = (e: Event) => e.preventDefault();
  gpuCanvas.addEventListener('contextmenu', suppressContextMenu);
  hudChrome?.addEventListener('contextmenu', suppressContextMenu);
  touchStickZoneEl?.addEventListener('contextmenu', suppressContextMenu);
  touchStickEl?.addEventListener('contextmenu', suppressContextMenu);

  const keys = new Set<string>();
  const touchStick = new VirtualFlightStick(0.12);
  const aircraftTap = new AircraftTapTracker();
  const holdSets = {
    boost: new MultiPointerHoldSet(),
    brake: new MultiPointerHoldSet(),
    cannon: new MultiPointerHoldSet(),
    rollLeft: new MultiPointerHoldSet(),
    rollRight: new MultiPointerHoldSet(),
  };
  const syncStickVisual = () => {
    if (touchStickKnob) {
      touchStickKnob.style.transform = `translate3d(${touchStick.knobX.toFixed(1)}px, ${touchStick.knobY.toFixed(1)}px, 0)`;
    }
    touchStickEl?.classList.toggle('active', touchStick.active);
    touchStickZoneEl?.classList.toggle('is-steering', touchStick.active);
  };
  const positionFloatingStickElement = () => {
    if (!touchStickEl) return;
    const r = touchStick.maxRadius;
    const d = Math.round(r * 2);
    touchStickEl.style.width = `${d}px`;
    touchStickEl.style.height = `${d}px`;
    touchStickEl.style.transform = `translate3d(${(touchStick.originX - r).toFixed(1)}px, ${(touchStick.originY - r).toFixed(1)}px, 0)`;
    if (touchStickKnob) {
      const kd = Math.round(Math.max(38, Math.min(52, r * 0.78)));
      touchStickKnob.style.width = `${kd}px`;
      touchStickKnob.style.height = `${kd}px`;
    }
  };
  const clearFloatingStickInlineStyles = () => {
    if (!touchStickEl) return;
    touchStickEl.style.width = '';
    touchStickEl.style.height = '';
    touchStickEl.style.transform = '';
    if (touchStickKnob) {
      touchStickKnob.style.width = '';
      touchStickKnob.style.height = '';
    }
  };
  const updateSteeringZone = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let minTopPx = Math.round(vh * 0.44);
    let oppositeReservePx = 0;
    const flareR = slotFlare?.getBoundingClientRect();
    if (flareR && flareR.height > 0 && flareR.width > 0) {
      minTopPx = Math.max(minTopPx, Math.round(flareR.bottom + 10));
    }
    const throttleR = (inputMode === 'touch' ? touchDpadEl : document.getElementById('throttle-stack'))?.getBoundingClientRect();
    if (throttleR && throttleR.width > 0) {
      oppositeReservePx = touchHandedness === 'left'
        ? Math.max(oppositeReservePx, Math.round(throttleR.right + 16))
        : Math.max(oppositeReservePx, Math.round(vw - throttleR.left + 16));
    }
    cachedSteeringZone = computeDefaultSteeringZone(vw, vh, touchHandedness, {
      minTopPx,
      oppositeReservePx,
    });
    if (touchStickZoneEl) {
      touchStickZoneEl.style.setProperty('--zone-left', `${cachedSteeringZone.left}px`);
      touchStickZoneEl.style.setProperty('--zone-top', `${cachedSteeringZone.top}px`);
      touchStickZoneEl.style.setProperty('--zone-width', `${Math.max(0, cachedSteeringZone.right - cachedSteeringZone.left)}px`);
      touchStickZoneEl.style.setProperty('--zone-height', `${Math.max(0, cachedSteeringZone.bottom - cachedSteeringZone.top)}px`);
    }
  };
  const releaseAllTouchControls = () => {
    touchStick.reset();
    aircraftTap.reset();
    holdSets.boost.clear();
    holdSets.brake.clear();
    holdSets.cannon.clear();
    holdSets.rollLeft.clear();
    holdSets.rollRight.clear();
    btnBoost?.classList.remove('lit');
    btnBrake?.classList.remove('lit');
    dpadUp?.classList.remove('lit');
    dpadDown?.classList.remove('lit');
    dpadLeft?.classList.remove('lit');
    dpadRight?.classList.remove('lit');
    slotCannon?.classList.remove('lit');
    syncStickVisual();
  };
  const isPortraitViewport = () => window.innerHeight > window.innerWidth;
  let qaObserveTargetId: string | null = null;
  let qaObserveAngleSec = 0;
  let qaObserveHideHud = false;
  if (IS_TEST_UNLOCK_BUILD && typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>)['__apexTestQa'] = {
      observeTarget: (id: string | null, hideHud = false) => {
        qaObserveTargetId = id;
        qaObserveHideHud = hideHud;
        if (hideHud) hudChrome?.classList.add('hidden');
        else if (isPlaying) hudChrome?.classList.remove('hidden');
      },
      sinkTarget: (id: string) => {
        const gt = active.world.groundTargets.find((g) => g.id === id);
        if (!gt || !gt.alive) return false;
        gt.health = 0;
        gt.alive = false;
        gt.burning = true;
        gt.sinkProgress = 0;
        gt.sunkRemoved = false;
        particles.spawnExplosion([gt.position[0], gt.position[1] + 18, gt.position[2]], 2.1);
        particles.spawnShipFirePlume([gt.position[0], gt.position[1] + 14, gt.position[2]], 1.5, 0.42);
        return true;
      },
      setCameraMode: (mode: CameraViewMode) => {
        preferredCam = mode;
        if (isPlaying && active.world.player.alive) cameraMode = mode;
        updateSortieUi();
      },
      setFlightAssist: (mode: FlightAssistMode) => {
        flightAssist = mode;
        active.world.flightAssist = mode;
        updateSortieUi();
      },
      setTestWarningState: (opts: { health?: number; fuel?: number; overG?: boolean; incoming?: boolean; pullUp?: boolean; overspeed?: boolean }) => {
        const w = active.world;
        if (opts.health !== undefined) w.player.health = opts.health;
        if (opts.fuel !== undefined) w.player.fuel = opts.fuel;
        if (opts.overG !== undefined) { w.player.overGActive = opts.overG; w.player.gLoad = opts.overG ? 9.6 : 1.0; }
        if (opts.incoming !== undefined) w.incomingWarning = opts.incoming;
        if (opts.pullUp !== undefined) w.pullUpWarning = opts.pullUp;
        if (opts.overspeed !== undefined) w.player.overspeedActive = opts.overspeed;
        const built: typeof w.activeWarnings = [];
        if (w.pullUpWarning) built.push({ code: 'PULL_UP', label: 'PULL UP', priority: 1 });
        if (w.player.overGActive) built.push({ code: 'OVER_G', label: `OVER-G (${w.player.gLoad.toFixed(1)}G)`, priority: 1 });
        if (w.player.health <= 25) built.push({ code: 'CRITICAL_HP', label: 'CRITICAL DAMAGE', priority: 1 });
        if (w.incomingWarning) built.push({ code: 'MISSILE', label: 'MISSILE — FLARES [X]', priority: 2 });
        if (w.player.overspeedActive) built.push({ code: 'OVERSPEED', label: 'OVERSPEED', priority: 2 });
        if (w.player.fuel < 20) built.push({ code: 'BINGO_FUEL', label: 'BINGO FUEL', priority: 2 });
        built.sort((a, b) => a.priority - b.priority);
        w.activeWarnings = built;
      },
      getTelemetry: () => {
        const w = active.world;
        const ai = w.aiAgents
          .filter((a) => a.entity.alive)
          .map((a) => {
            const floor = w.sampleObstacleFloor(a.entity.position.x, a.entity.position.z);
            return {
              id: a.entity.id,
              x: Math.round(a.entity.position.x),
              y: Math.round(a.entity.position.y * 10) / 10,
              z: Math.round(a.entity.position.z),
              floor: Math.round(floor * 10) / 10,
              clearance: Math.round((a.entity.position.y - floor) * 10) / 10,
            };
          });
        return {
          simTimeSec: Math.round(w.simTimeSec * 100) / 100,
          backend: active.renderer?.backend ?? 'canvas2d-fallback',
          missionId: activeMissionId,
          careerLevelId: activeCareerLevel?.id ?? null,
          departureActive: w.departureActive,
          departureLiftoff: w.departureLiftoff,
          playerSpeedKph: Math.round(Math.hypot(w.player.velocity.x, w.player.velocity.y, w.player.velocity.z) * 3.6),
          playerMach: Math.round(w.player.vfx.mach * 100) / 100,
          throttle: Math.round(abControl.throttle * 1000) / 1000,
          afterburner: abControl.afterburner,
          afterburnerOverride: abControl.afterburnerOverride,
          playerX: Math.round(w.player.position.x * 10) / 10,
          playerVx: Math.round(w.player.velocity.x * 10) / 10,
          playerY: Math.round(w.player.position.y * 10) / 10,
          playerZ: Math.round(w.player.position.z * 10) / 10,
          playerAgl: Math.round(w.player.aglMeters * 10) / 10,
          playerHealth: Math.round(w.player.health),
          playerFuel: Math.round(w.player.fuel),
          playerAlive: w.player.alive,
          cameraMode,
          flightAssist,
          orientationQuat: [
            Math.round(w.player.orientation.x * 10000) / 10000,
            Math.round(w.player.orientation.y * 10000) / 10000,
            Math.round(w.player.orientation.z * 10000) / 10000,
            Math.round(w.player.orientation.w * 10000) / 10000,
          ],
          warnings: {
            pullUp: w.pullUpWarning,
            terrain: w.player.aglMeters < 160 && w.player.position.y > 0,
            overG: w.player.overGActive,
            criticalHp: w.player.health <= 25,
            incoming: w.incomingWarning,
            overspeed: w.player.overspeedActive,
            bingoFuel: w.player.fuel <= 20,
          },
          ai,
          targets: w.groundTargets.map((g) => ({
            id: g.id,
            kind: g.kind,
            alive: g.alive,
            burning: g.burning,
            sinkProgress: Math.round((g.sinkProgress ?? 0) * 1000) / 1000,
            sunkRemoved: Boolean(g.sunkRemoved),
          })),
          showcase: w.showcaseMode ? w.getHomeShowcaseDebugState() : null,
          showcaseCam: w.showcaseMode ? w.getHomeShowcaseCamera() : null,
        };
      },
      setReducedMotion: (val: boolean) => {
        reducedMotion = val;
        active.world.showcaseReducedMotion = val;
        if (!isPlaying) for (const vp of vortexPools) vp.clear();
        document.body.classList.toggle('reduced-motion', reducedMotion);
        if (reducedMotionBtn) reducedMotionBtn.textContent = `REDUCED MOTION: ${reducedMotion ? 'ON' : 'OFF'}`;
        syncHomeReducedMotionNote();
      },
      advanceShowcaseSec: (sec: number) => {
        if (!active.world.showcaseMode) return null;
        const steps = Math.min(3600, Math.max(1, Math.round(sec * 30)));
        const dt = sec / steps;
        for (let i = 0; i < steps; i++) {
          active.world.stepFixed({ seq: i + 1, pitch: 0, roll: 0, yaw: 0, throttle: 0.72, afterburner: true }, dt);
        }
        return active.world.getHomeShowcaseDebugState();
      },
    };
  }
  const abControl: AfterburnerControlState = {
    throttle: active.world.player.throttle,
    afterburner: true,
    afterburnerOverride: null,
  };
  let seq = 0;

  const isTutorialPaused = (): boolean => (
    isPlaying &&
    !isPaused &&
    !adPaused &&
    active.world.player.alive &&
    !active.world.missionComplete &&
    tutorial.isActive
  );

  const syncCareerButton = () => {
    const snap = careerRepo.snapshot;
    if (IS_TEST_UNLOCK_BUILD) {
      if (careerCardSub) careerCardSub.textContent = 'TEST · ALL 60';
      if (careerOpenBtn) careerOpenBtn.setAttribute('aria-label', 'CAREER · TEST (ALL 60)');
      return;
    }
    const subText = snap.careerCompleted
      ? `${careerRepo.getTotalStars()}/180 ★`
      : `LV ${snap.unlockedMaxLevel}/60`;
    if (careerCardSub) careerCardSub.textContent = subText;
    if (careerOpenBtn) careerOpenBtn.setAttribute('aria-label', `Career Mode — ${subText}`);
  };
  syncCareerButton();

  const renderCareerStages = () => {
    syncCareerButton();
    const rank = careerRepo.getPilotRank();
    const stars = careerRepo.getTotalStars();
    if (careerRankPill) {
      careerRankPill.textContent = IS_TEST_UNLOCK_BUILD
        ? `TEST BUILD · ALL 6 UNLOCKED · ${stars}/180 ★`
        : `${rank.name.toUpperCase()} · ${stars}/180 ★`;
    }
    if (!careerStageGrid) return;
    careerStageGrid.innerHTML = '';
    for (const stage of CAREER_STAGES) {
      const st = careerRepo.getStageStats(stage.id);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `stage-card${st.unlocked ? '' : ' locked'}${st.completedCount === st.totalLevels ? ' done' : ''}`;
      card.dataset['stageId'] = stage.id;
      const badge = !st.unlocked ? '🔒 LOCKED' : st.completedCount === st.totalLevels ? '✓ COMPLETE' : `LV ${stage.levelStart}–${stage.levelEnd}`;
      card.innerHTML = `
        <div class="stage-art" style="background:linear-gradient(135deg, ${stage.themeGradient[0]}, ${stage.themeGradient[1]});">
          <span>STAGE ${stage.number}</span>
          <span>${badge}</span>
        </div>
        <div class="stage-body">
          <div class="stage-name">${stage.name}</div>
          <div class="stage-sub">${stage.departureLabel} · Boss: ${stage.bossName}</div>
          <div class="stage-prog-bar"><div class="stage-prog-fill" style="width:${st.completionPct}%"></div></div>
          <div class="stage-meta"><span>${st.completionPct}%</span><span>${st.starsEarned}/${st.maxStars} ★</span></div>
        </div>`;
      card.onclick = () => {
        audio.playUiClick();
        selectedCareerStageId = stage.id;
        careerStagesModal?.classList.add('hidden');
        renderCareerLevels(stage.id);
        careerLevelsModal?.classList.remove('hidden');
        const selCard = careerLevelGrid?.querySelector<HTMLElement>(`[data-level-id="${selectedCareerLevelId}"]`) ?? careerLevelPlayBtn;
        pushModalFocus(careerLevelsModal, selCard);
      };
      careerStageGrid.appendChild(card);
    }
  };

  const renderCareerLevels = (stageId: StageId) => {
    selectedCareerStageId = stageId;
    const stage = getCareerStage(stageId);
    const stats = careerRepo.getStageStats(stageId);
    const levels = getStageLevels(stageId);
    if (!levels.some((l) => l.id === selectedCareerLevelId)) {
      const firstOpen = [...levels].reverse().find((l) => careerRepo.isLevelUnlocked(l.levelNumber)) ?? levels[0]!;
      selectedCareerLevelId = firstOpen.id;
    }
    if (careerStageTitle) careerStageTitle.textContent = `STAGE ${stage.number} · ${stage.shortName}`;
    if (careerStageStarsPill) careerStageStarsPill.textContent = `${stats.starsEarned}/${stats.maxStars} ★`;
    const snap = careerRepo.snapshot;
    if (careerLevelGrid) {
      careerLevelGrid.innerHTML = '';
      for (const lvl of levels) {
        const unlocked = careerRepo.isLevelUnlocked(lvl.levelNumber);
        const stars = snap.levelStars[lvl.id] ?? 0;
        const cleared = (snap.levelClears[lvl.id] ?? 0) > 0;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `lvl-card${lvl.id === selectedCareerLevelId ? ' selected' : ''}${cleared ? ' cleared' : ''}${lvl.boss ? ' boss' : ''}${!unlocked ? ' locked' : ''}`;
        b.dataset['levelId'] = lvl.id;
        const starStr = cleared ? `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}` : unlocked ? (lvl.boss ? 'BOSS' : lvl.departureKind ? 'TAKEOFF' : 'READY') : '🔒';
        b.innerHTML = `<div class="lvl-num">LV ${lvl.levelNumber}</div><div class="lvl-nm">${lvl.name}</div><div class="lvl-stars">${starStr}</div>`;
        b.onclick = () => {
          audio.playUiClick();
          selectedCareerLevelId = lvl.id;
          renderCareerLevels(stageId);
        };
        careerLevelGrid.appendChild(b);
      }
    }
    const sel = getCareerLevel(selectedCareerLevelId);
    const selUnlocked = careerRepo.isLevelUnlocked(sel.levelNumber);
    const selBest = snap.levelBests[sel.id];
    if (careerLevelDetail) {
      careerLevelDetail.innerHTML = `
        <strong>LV ${sel.levelNumber}: ${sel.name}</strong> · ${sel.activity.toUpperCase()}${sel.hasCheckpoints ? ' · CHECKPOINTS' : ''}${selBest ? ` · Best ${selBest}` : ''}<br>
        <strong>Goal:</strong> ${sel.objectiveText} · <strong>Bonus:</strong> ${sel.bonusGoalText}<br>
        <strong>New:</strong> ${sel.uniqueDelta} · <strong>Fail:</strong> ${sel.failureCondition}`;
    }
    if (careerLevelPlayBtn) {
      careerLevelPlayBtn.disabled = !selUnlocked;
      careerLevelPlayBtn.textContent = selUnlocked ? `PLAY LV ${sel.levelNumber}` : `LOCKED — CLEAR LV ${sel.levelNumber - 1}`;
    }
  };

  const launchCareerLevel = async (levelId: string) => {
    if (loadingSortie) return;
    const lvl = getCareerLevel(levelId);
    if (!careerRepo.isLevelUnlocked(lvl.levelNumber)) return;
    releaseAllTouchControls();
    keys.clear();
    loadingSortie = true;
    careerRepo.setLastPlayed(lvl.id);
    activeCareerLevel = lvl;
    selectedCareerStageId = lvl.stageId;
    selectedCareerLevelId = lvl.id;
    careerStagesModal?.classList.add('hidden');
    careerLevelsModal?.classList.add('hidden');
    careerResultModal?.classList.add('hidden');
    careerCompleteModal?.classList.add('hidden');
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    titleOverlay?.classList.add('hidden');
    const old = active;
    old.renderer?.dispose();
    old.loopback.dispose();
    active = await buildSortie(getMissionSpec(activeMissionId), baker, activeGpuCanvas, hangar, quality, lvl);
    active.world.showcaseMode = false;
    active.world.controlScheme = controlScheme;
    active.world.flightAssist = flightAssist;
    crashModalShown = false;
    victoryModalShown = false;
    seedVisuals(active);
    sortieCounter += 1;
    scoreTracker = new SortieScoreTracker(`career-${Date.now()}-${sortieCounter}`, lvl.id);
    resetAfterburnerControl(abControl, active.world.player.throttle, active.world.departureActive);
    isPlaying = true;
    isPaused = false;
    cameraMode = preferredCam;
    hudChrome?.classList.remove('hidden');
    updateSteeringZone();
    audio.unlock();
    audio.playUiConfirm();
    syncTutorialUi();
    updateSortieUi();
    loadingSortie = false;
  };

  const nextMissionSpec = (): MissionSpec => {
    const idx = MISSION_PRESETS.findIndex((m) => m.id === activeMissionId);
    for (let step = 1; step <= MISSION_PRESETS.length; step++) {
      const candidate = MISSION_PRESETS[(idx + step) % MISSION_PRESETS.length];
      if (candidate && metaRepo.isMissionUnlocked(candidate.id)) return candidate;
    }
    return MISSION_PRESETS[0]!;
  };

  const renderMissionPills = () => {
    const meta = metaRepo.snapshot;
    const btns: Array<[HTMLButtonElement | null, MissionSpec]> = [
      [m1Btn, MISSION_PRESETS[0]!],
      [m2Btn, MISSION_PRESETS[1]!],
      [m3Btn, MISSION_PRESETS[2]!],
      [m4Btn, MISSION_PRESETS[3]!],
    ];
    for (const [btn, spec] of btns) {
      if (!btn || !spec) continue;
      const unlocked = meta.unlockedMissionIds.includes(spec.id);
      const stars = meta.missionStars[spec.id] ?? 0;
      const starTxt = stars > 0 ? ` ${'★'.repeat(stars)}` : '';
      btn.textContent = unlocked ? `${spec.code}: ${spec.title}${starTxt}` : `🔒 ${spec.code}: ${spec.title}`;
      btn.classList.toggle('active', activeMissionId === spec.id);
      btn.classList.toggle('locked', !unlocked);
      btn.setAttribute('aria-disabled', unlocked ? 'false' : 'true');
    }
  };

  const updateSortieUi = () => {
    const spec = getMissionSpec(activeMissionId);
    renderMissionPills();
    if (missionMetaTagEl) {
      missionMetaTagEl.textContent = `${spec.atmosphereLabel} · ${spec.roleLabel}`;
    }
    if (missionBriefEl) {
      const best = metaRepo.snapshot.personalBests[spec.id];
      missionBriefEl.textContent = best ? `${spec.brief} · Best ${best}` : spec.brief;
    }
    const isSim = controlScheme === 'sim-inverted';
    const setToggleVisual = (el: HTMLElement | null, isOn: boolean) => {
      if (!el) return;
      el.classList.toggle('setting-on', isOn);
      el.classList.toggle('setting-off', !isOn);
      el.classList.remove('setting-choice');
      el.setAttribute('aria-pressed', isOn ? 'true' : 'false');
    };
    const setChoiceVisual = (el: HTMLElement | null) => {
      if (!el) return;
      el.classList.add('setting-choice');
      el.classList.remove('setting-on', 'setting-off');
    };
    if (titleCtrlBtn) {
      titleCtrlBtn.textContent = isSim ? 'CTRL: SIM INVERTED' : 'CTRL: ARCADE';
      titleCtrlBtn.classList.toggle('active', isSim);
    }
    if (ctrlBtn) ctrlBtn.textContent = isSim ? 'CONTROLS: SIM' : 'CONTROLS: ARCADE';
    setChoiceVisual(ctrlBtn);
    if (flightAssistBtn) flightAssistBtn.textContent = flightAssist === 'manual' ? 'FLIGHT ASSIST: MANUAL' : 'FLIGHT ASSIST: AUTO-LEVEL';
    setChoiceVisual(flightAssistBtn);
    if (titleAutoAccelBtn) {
      titleAutoAccelBtn.textContent = autoAccel ? 'AUTO-ACCEL: ON' : 'AUTO-ACCEL: OFF';
      titleAutoAccelBtn.classList.toggle('active', autoAccel);
    }
    if (autoAccelBtn) autoAccelBtn.textContent = autoAccel ? 'AUTO-ACCEL: ON' : 'AUTO-ACCEL: OFF';
    setToggleVisual(autoAccelBtn, autoAccel);
    if (setVolumeInput) setVolumeInput.value = String(Math.round(audio.masterVolume * 100));
    if (setVolumeVal) setVolumeVal.textContent = `${Math.round(audio.masterVolume * 100)}%`;
    if (setSensInput) setSensInput.value = String(Math.round(sensitivity * 100));
    if (setSensVal) setSensVal.textContent = `${Math.round(sensitivity * 100)}%`;
    document.body.classList.toggle('reduced-motion', reducedMotion);
    if (reducedMotionBtn) reducedMotionBtn.textContent = `REDUCED MOTION: ${reducedMotion ? 'ON' : 'OFF'}`;
    setToggleVisual(reducedMotionBtn, reducedMotion);
    syncHomeReducedMotionNote();
    document.body.classList.toggle('ui-large-text', uiTextSize === 'large');
    if (textSizeBtn) textSizeBtn.textContent = `TEXT SIZE: ${uiTextSize.toUpperCase()}`;
    setChoiceVisual(textSizeBtn);
    if (autoQualityBtn) autoQualityBtn.textContent = `AUTO QUALITY: ${autoQuality ? 'ON' : 'OFF'}`;
    setToggleVisual(autoQualityBtn, autoQuality);
    if (autoQualityStatus) autoQualityStatus.textContent = autoQualityNote;
    document.body.classList.remove('touch-offset-mid', 'touch-offset-high');
    if (touchLayoutOffset === 'mid') document.body.classList.add('touch-offset-mid');
    else if (touchLayoutOffset === 'high') document.body.classList.add('touch-offset-high');
    if (touchOffsetBtn) touchOffsetBtn.textContent = `TOUCH HEIGHT: ${touchLayoutOffset.toUpperCase()}`;
    setChoiceVisual(touchOffsetBtn);
    if (titleCtrlHint) {
      const isTouchHint = inputMode === 'touch';
      const steerSide = touchHandedness === 'left' ? 'right' : 'left';
      if (isTouchHint) {
        titleCtrlHint.innerHTML = touchStickMode === 'floating'
          ? `<span class="hint-full">Touch &amp; drag ${steerSide} side to steer · Release to level · <b>SPEED +/−</b> · Tap <b>AAM/ASM/FLR</b></span><span class="hint-compact">Drag ${steerSide} Steer · SPEED +/− · Weapons</span>`
          : `<span class="hint-full">Stick Steer (${steerSide}) · <b>SPEED +/−</b> Throttle · Tap <b>AAM/ASM/FLR</b> · Hold <b>30mm</b></span><span class="hint-compact">Stick Steer · SPEED +/− · Tap/Hold Weapons</span>`;
      } else if (isSim) {
        titleCtrlHint.innerHTML = '<span class="hint-full"><kbd>W/↑</kbd> Dive · <kbd>S/↓</kbd> Climb · <kbd>A/D/←/→</kbd> Roll · <kbd>Q/E</kbd> Rudder · <kbd>Shift/+</kbd> Speed · <kbd>Space</kbd> 30mm</span><span class="hint-compact"><kbd>WASD</kbd> Fly · <kbd>Q/E</kbd> Yaw · <kbd>Shift</kbd> Speed · <kbd>Space/J/K</kbd> Fire</span>';
      } else {
        titleCtrlHint.innerHTML = '<span class="hint-full"><kbd>W/↑</kbd> Climb · <kbd>S/↓</kbd> Dive · <kbd>A/D/←/→</kbd> Turn · <kbd>Shift/+</kbd> Speed · <kbd>Space</kbd> 30mm · <kbd>J/K</kbd> Missiles</span><span class="hint-compact"><kbd>WASD</kbd> Fly · <kbd>Shift</kbd> Speed · <kbd>Space/J/K</kbd> Fire</span>';
      }
    }
    const isTouch = inputMode === 'touch';
    document.body.classList.toggle('input-touch', isTouch);
    document.body.classList.toggle('stick-floating', touchStickMode === 'floating');
    document.body.classList.toggle('stick-fixed', touchStickMode === 'fixed');
    document.body.classList.toggle('touch-left-handed', touchHandedness === 'left');
    if (touchStickMode === 'fixed') clearFloatingStickInlineStyles();
    if (touchStickModeBtn) touchStickModeBtn.textContent = `STEERING: ${touchStickMode.toUpperCase()}`;
    setChoiceVisual(touchStickModeBtn);
    if (touchHandBtn) touchHandBtn.textContent = `LAYOUT: ${touchHandedness === 'left' ? 'LEFT-HAND' : 'RIGHT-HAND'}`;
    setChoiceVisual(touchHandBtn);
    updateSteeringZone();
    if (titleInputBtn) {
      titleInputBtn.textContent = isTouch ? 'INPUT: TOUCH' : 'INPUT: KEYBOARD';
      titleInputBtn.classList.toggle('active', isTouch);
    }
    if (inputModeBtn) inputModeBtn.textContent = isTouch ? 'INPUT: TOUCH (+ KB)' : 'INPUT: KEYBOARD';
    setChoiceVisual(inputModeBtn);
    if (lblBoostKey) lblBoostKey.textContent = isTouch ? 'HOLD' : 'SHIFT / +';
    if (lblBrakeKey) lblBrakeKey.textContent = isTouch ? 'HOLD' : 'CTRL / −';
    const setSlotTag = (slotEl: HTMLElement | null, text: string) => {
      const k = slotEl?.querySelector('.slot-key');
      if (k) k.textContent = text;
    };
    setSlotTag(slotFlare, isTouch ? 'FLR · TAP' : 'FLR [X]');
    setSlotTag(slotAim, isTouch ? 'AAM · TAP' : 'AAM [J]');
    setSlotTag(slotAgm, isTouch ? 'ASM · TAP' : 'ASM [K]');
    setSlotTag(slotCannon, isTouch ? '30mm · HOLD' : '30mm [SPC]');
    if (camChip) {
      const lbl = getCameraModeLabel(preferredCam);
      camChip.textContent = isTouch ? `CAM: ${lbl}` : `CAM: ${lbl} [C]`;
    }
    document.body.classList.toggle('cam-cockpit', isPlaying && cameraMode === 'cockpit');
    if (switchSortieBtn instanceof HTMLButtonElement) {
      if (activeCareerLevel) {
        switchSortieBtn.textContent = 'CAREER STAGES';
        switchSortieBtn.disabled = false;
      } else {
        const nxt = nextMissionSpec();
        if (nxt.id === activeMissionId) {
          switchSortieBtn.textContent = 'LOCKED: CLEAR M1 OR TUTORIAL FOR M2';
          switchSortieBtn.disabled = true;
        } else {
          switchSortieBtn.textContent = `NEXT: ${nxt.code} ${nxt.title}`;
          switchSortieBtn.disabled = false;
        }
      }
    }
    if (qualityBtn) qualityBtn.textContent = `QUALITY: ${quality.toUpperCase()}`;
    setChoiceVisual(qualityBtn);
    if (muteBtn) muteBtn.textContent = `AUDIO: ${audio.muted ? 'OFF' : 'ON'}`;
    setToggleVisual(muteBtn, !audio.muted);
    const modeLabel = shardLoopbackActive ? 'MODE: LOCAL LAB' : 'MODE: SOLO OFFLINE';
    if (titleModeBtn) titleModeBtn.textContent = modeLabel;
    if (pauseModeBtn) pauseModeBtn.textContent = modeLabel;
    if (shardBtn) shardBtn.textContent = shardLoopbackActive ? 'LOCAL LAB ACTIVE' : 'ENABLE LOCAL LAB';
    modeSoloBox?.classList.toggle('active', !shardLoopbackActive);
    modeLabBox?.classList.toggle('active', shardLoopbackActive);
  };
  updateSortieUi();

  const toggleControls = () => {
    controlScheme = controlScheme === 'arcade' ? 'sim-inverted' : 'arcade';
    active.world.controlScheme = controlScheme;
    saveGameSetting(platform.storage, 'controlScheme', controlScheme);
    audio.playUiClick();
    updateSortieUi();
  };
  const toggleFlightAssist = () => {
    flightAssist = flightAssist === 'manual' ? 'auto-level' : 'manual';
    active.world.flightAssist = flightAssist;
    saveGameSetting(platform.storage, 'flightAssist', flightAssist);
    releaseAllTouchControls();
    audio.playUiClick();
    updateSortieUi();
  };
  const toggleAutoAccel = () => {
    autoAccel = !autoAccel;
    saveGameSetting(platform.storage, 'autoAccel', autoAccel);
    audio.playUiClick();
    updateSortieUi();
  };
  const toggleInputMode = () => {
    inputMode = inputMode === 'touch' ? 'keyboard' : 'touch';
    saveGameSetting(platform.storage, 'inputMode', inputMode);
    releaseAllTouchControls();
    audio.playUiClick();
    updateSortieUi();
    syncTutorialUi();
  };
  const toggleReducedMotion = () => {
    reducedMotion = !reducedMotion;
    active.world.showcaseReducedMotion = reducedMotion;
    if (!isPlaying) {
      for (const vp of vortexPools) vp.clear();
    }
    saveGameSetting(platform.storage, 'reducedMotion', reducedMotion);
    audio.playUiClick();
    updateSortieUi();
  };
  const toggleAutoQuality = () => {
    autoQuality = !autoQuality;
    qualityGovernor.enabled = autoQuality;
    qualityGovernor.reset(quality);
    autoQualityNote = autoQuality ? `Auto adjusts down below 26 FPS (ceiling: ${quality.toUpperCase()}).` : 'Manual quality locked.';
    saveGameSetting(platform.storage, 'autoQuality', autoQuality);
    audio.playUiClick();
    updateSortieUi();
  };
  const toggleTextSize = () => {
    uiTextSize = uiTextSize === 'normal' ? 'large' : 'normal';
    saveGameSetting(platform.storage, 'uiTextSize', uiTextSize);
    audio.playUiClick();
    updateSortieUi();
  };
  const cycleTouchOffset = () => {
    const order: TouchLayoutOffset[] = ['low', 'mid', 'high'];
    touchLayoutOffset = order[(order.indexOf(touchLayoutOffset) + 1) % order.length] ?? 'low';
    saveGameSetting(platform.storage, 'touchLayoutOffset', touchLayoutOffset);
    releaseAllTouchControls();
    audio.playUiClick();
    updateSortieUi();
  };
  const toggleTouchStickMode = () => {
    touchStickMode = touchStickMode === 'floating' ? 'fixed' : 'floating';
    saveGameSetting(platform.storage, 'touchStickMode', touchStickMode);
    releaseAllTouchControls();
    audio.playUiClick();
    updateSortieUi();
    syncTutorialUi();
  };
  const toggleTouchHandedness = () => {
    touchHandedness = touchHandedness === 'right' ? 'left' : 'right';
    saveGameSetting(platform.storage, 'touchHandedness', touchHandedness);
    releaseAllTouchControls();
    audio.playUiClick();
    updateSortieUi();
    syncTutorialUi();
  };
  const applyManualQuality = (next: QualityTier) => {
    quality = next;
    autoQuality = false;
    qualityGovernor.enabled = false;
    qualityGovernor.reset(quality);
    autoQualityNote = `Manual quality locked: ${quality.toUpperCase()}`;
    saveGameSetting(platform.storage, 'quality', quality);
    saveGameSetting(platform.storage, 'autoQuality', false);
    if (active.renderer) active.renderer.quality = quality;
    resize();
    hangarPreview?.setSelection(hangar.aircraftIndex, hangar.liveryIndex, quality);
    audio.playUiClick();
    updateSortieUi();
  };
  const setPlayModeLab = (lab: boolean) => {
    shardLoopbackActive = lab;
    active.world.mode = shardLoopbackActive ? 'multiplayer-shard' : 'solo-offline';
    active.world.shardId = shardLoopbackActive ? active.shardServer.getClientShard('player-1') : null;
    active.predictor.clear();
    updateSortieUi();
  };
  const cycleCamera = () => {
    preferredCam = nextGameplayCameraMode(preferredCam);
    if (isPlaying && active.world.player.alive) cameraMode = preferredCam;
    updateSortieUi();
  };

  const getHangarTabBtn = (tab: 'aircraft' | 'upgrades' | 'livery' | 'challenges'): HTMLElement | null => {
    switch (tab) {
      case 'upgrades': return tabUpgrades;
      case 'livery': return tabLivery;
      case 'challenges': return tabChallenges;
      default: return tabAircraft;
    }
  };
  const setHangarTab = (tab: 'aircraft' | 'upgrades' | 'livery' | 'challenges') => {
    activeHangarTab = tab;
    const syncTab = (el: HTMLElement | null, active: boolean) => {
      el?.classList.toggle('active', active);
      el?.setAttribute('aria-selected', active ? 'true' : 'false');
      if (el) el.tabIndex = active ? 0 : -1;
    };
    syncTab(tabAircraft, tab === 'aircraft');
    syncTab(tabUpgrades, tab === 'upgrades');
    syncTab(tabLivery, tab === 'livery');
    syncTab(tabChallenges, tab === 'challenges');
    if (panelAircraft) panelAircraft.style.display = tab === 'aircraft' ? 'block' : 'none';
    if (panelUpgrades) panelUpgrades.style.display = tab === 'upgrades' ? 'block' : 'none';
    if (panelLivery) panelLivery.style.display = tab === 'livery' ? 'block' : 'none';
    if (panelChallenges) panelChallenges.style.display = tab === 'challenges' ? 'block' : 'none';
  };

  let tutToastText = '';
  let tutToastTimerSec = 0;

  const getTouchSteerPrompt = (): { readonly prompt: string; readonly tip: string } => {
    const side = touchHandedness === 'left' ? 'right' : 'left';
    if (touchStickMode === 'floating') {
      return {
        prompt: `Touch & drag anywhere on the ${side} steering area`,
        tip: 'The stick spawns under your thumb. Release to level straight.',
      };
    }
    return {
      prompt: `Drag the ${side} thumbstick to climb, dive, and turn`,
      tip: 'Release the stick and the jet auto-levels.',
    };
  };

  const TUTORIAL_TOUCH_PROMPTS: Record<string, { readonly prompt: string; readonly tip: string }> = {
    throttle: { prompt: 'Hold SPEED + or SPEED − near your weapon thumb', tip: 'Tap this panel, NEXT, or Enter to continue.' },
    steer: { prompt: 'Touch & drag anywhere on the left steering area', tip: 'The stick spawns under your thumb. Release to level straight.' },
    cannon: { prompt: 'Hold 30mm to fire the cannon', tip: 'Aim slightly ahead of moving targets.' },
    'missile-flare': { prompt: 'Tap AAM, ASM, or FLR on the sides', tip: 'Flares break incoming missile locks.' },
    pause: { prompt: 'Tap CAM to switch view or || to pause', tip: 'Tap PLAY to start flying!' },
  };

  const SPOTLIGHT_IDS = ['btn-boost', 'btn-brake', 'touch-stick-zone', 'touch-stick', 'slot-cannon', 'slot-aim', 'slot-agm', 'slot-flare', 'cam-chip', 'pause-btn'];
  const tutControlRects: Record<string, TutorialControlRect> = {};
  const clearSpotlights = () => {
    for (const id of SPOTLIGHT_IDS) document.getElementById(id)?.classList.remove('tut-spotlight');
  };

  const readTutorialOverlay = (): TutorialOverlayInput | null => {
    const canShow = isTutorialPaused();
    const step = canShow ? tutorial.currentStep : null;
    if (!step) return null;
    const sx = hudCanvas.width / Math.max(1, window.innerWidth);
    const sy = hudCanvas.height / Math.max(1, window.innerHeight);
    for (const id of SPOTLIGHT_IDS) {
      const el = document.getElementById(id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      tutControlRects[id] = {
        left: r.left * sx,
        top: r.top * sy,
        right: r.right * sx,
        bottom: r.bottom * sy,
      };
    }
    if (inputMode === 'touch') {
      const upR = dpadUp?.getBoundingClientRect();
      const dnR = dpadDown?.getBoundingClientRect();
      if (upR && upR.width > 0) tutControlRects['btn-boost'] = { left: upR.left * sx, top: upR.top * sy, right: upR.right * sx, bottom: upR.bottom * sy };
      if (dnR && dnR.width > 0) tutControlRects['btn-brake'] = { left: dnR.left * sx, top: dnR.top * sy, right: dnR.right * sx, bottom: dnR.bottom * sy };
    }
    return { stepId: step.id, controls: tutControlRects, inputMode, touchStickMode, touchHandedness, dimmed: true };
  };

  const syncTutorialUi = () => {
    if (tutorialOpenBtn) {
      const isNewcomer = tutorial.compulsory;
      tutorialOpenBtn.classList.toggle('newcomer-glow', isNewcomer);
      tutorialOpenBtn.textContent = 'TUTORIAL';
      tutorialOpenBtn.setAttribute('aria-label', isNewcomer ? 'Tutorial — includes +250 CR first-time reward' : 'Replay Tutorial');
    }
    if (!tutorialPill || !tutorialText) return;
    clearSpotlights();
    const canShowInFlight = isPlaying && !isPaused && active.world.player.alive && !active.world.missionComplete;
    const pausedForTut = isTutorialPaused();
    tutorialShield?.classList.toggle('hidden', !pausedForTut);
    tutorialPill.classList.toggle('is-complete', canShowInFlight && tutToastTimerSec > 0 && Boolean(tutToastText));

    if (canShowInFlight && tutToastTimerSec > 0 && tutToastText) {
      tutorialPill.classList.remove('hidden');
      if (tutorialStepBadge) tutorialStepBadge.textContent = 'TRAINING COMPLETE';
      if (tutorialDots) tutorialDots.innerHTML = TUTORIAL_STEPS.map(() => '<span class="tut-dot done"></span>').join('');
      tutorialText.textContent = tutToastText;
      if (tutorialTip) tutorialTip.textContent = '';
      if (tutorialNextBtn) tutorialNextBtn.style.display = 'none';
      if (tutorialSkipBtn) tutorialSkipBtn.textContent = 'OK';
      return;
    }
    const step = tutorial.currentStep;
    const show = pausedForTut && step !== null;
    tutorialPill.classList.toggle('hidden', !show);
    if (show && step) {
      if (tutorialStepBadge) tutorialStepBadge.textContent = `${step.shortLabel} · ${tutorial.currentStepIndex + 1}/${TUTORIAL_STEPS.length}`;
      if (tutorialDots) {
        tutorialDots.innerHTML = TUTORIAL_STEPS.map((_, idx) => {
          const cls = idx < tutorial.currentStepIndex ? 'done' : idx === tutorial.currentStepIndex ? 'active' : '';
          return `<span class="tut-dot ${cls}"></span>`;
        }).join('');
      }
      const touchCopy = inputMode === 'touch'
        ? (step.id === 'steer' ? getTouchSteerPrompt() : TUTORIAL_TOUCH_PROMPTS[step.id])
        : undefined;
      tutorialText.textContent = touchCopy ? touchCopy.prompt : step.prompt;
      if (tutorialTip) {
        tutorialTip.textContent = touchCopy
          ? touchCopy.tip
          : `${step.tip} (Click panel, NEXT, or Enter — Space won't fire while paused.)`;
      }
      if (tutorialNextBtn) {
        tutorialNextBtn.style.display = 'inline-block';
        tutorialNextBtn.textContent = tutorial.isLastStep ? 'PLAY' : 'NEXT';
      }
      if (tutorialSkipBtn) {
        tutorialSkipBtn.textContent = 'SKIP';
        tutorialSkipBtn.style.display = tutorial.canSkip ? 'inline-block' : 'none';
      }
      if (tutorialInputSwitchBtn) {
        tutorialInputSwitchBtn.textContent = inputMode === 'touch' ? 'TOUCH → KB' : 'KB → TOUCH';
      }
      for (const id of step.spotlightIds) document.getElementById(id)?.classList.add('tut-spotlight');
      if (step.id === 'steer' && inputMode === 'touch') {
        const steerSpotId = touchStickMode === 'floating' ? 'touch-stick-zone' : 'touch-stick';
        document.getElementById(steerSpotId)?.classList.add('tut-spotlight');
      }
    }
  };
  syncTutorialUi();

  const advanceTutorialStep = () => {
    keys.clear();
    releaseAllTouchControls();
    if (tutToastTimerSec > 0) {
      tutToastTimerSec = 0;
      tutToastText = '';
      syncTutorialUi();
      return;
    }
    if (!isTutorialPaused()) return;
    const advanced = tutorial.advance();
    if (!advanced) return;
    metaRepo.updateTutorial(tutorial.completed, tutorial.skipped, tutorial.currentStepIndex);
    if (tutorial.completed) {
      const reward = metaRepo.claimTutorialReward();
      tutorial.rewardClaimed = true;
      syncHangarFromRepo();
      renderMissionPills();
      tutToastText = reward.granted
        ? `Done! +${reward.credits} CR${reward.unlockedM2 ? ' & M2 unlocked' : ''} — flying live!`
        : 'Tutorial complete — flying live!';
      tutToastTimerSec = 3.5;
    }
    syncTutorialUi();
  };

  const skipTutorial = () => {
    keys.clear();
    releaseAllTouchControls();
    if (tutToastTimerSec > 0) {
      tutToastTimerSec = 0;
      tutToastText = '';
    } else if (tutorial.skip()) {
      metaRepo.updateTutorial(tutorial.completed, tutorial.skipped, tutorial.currentStepIndex);
    }
    syncTutorialUi();
  };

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
            <button type="button" class="upg-buy${equipped ? ' is-equipped' : unlocked ? ' is-equip' : ''}" data-jet="${idx}"${equipped || (!unlocked && !affordable) ? ' disabled' : ''}>${equipped ? '✓ EQUIPPED' : unlocked ? 'EQUIP' : `UNLOCK · ${cost}`}</button>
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
            if (!unlocked) audio.playUnlockChime();
            else audio.playUiClick();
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
            audio.playUnlockChime();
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
        const tag = equipped ? '✓ EQUIPPED' : unlocked ? 'EQUIP' : `${cost} CR`;
        b.innerHTML = `<span class="swatch" style="background:${cssRgb}"></span>${p.name}<br><span style="color:${equipped ? '#6ee7b7' : unlocked ? '#a5f3fc' : '#ffe484'};font-size:9px;">${tag}</span>`;
        b.setAttribute('aria-pressed', equipped ? 'true' : 'false');
        b.onclick = () => {
          const res = metaRepo.unlockOrSelectLivery(idx);
          if (!res.ok) return;
          if (!unlocked) audio.playUnlockChime();
          else audio.playUiClick();
          syncHangarFromRepo();
          active.world.applyHangarProgress(hangar);
          renderHangarUi();
        };
        row.appendChild(b);
      });
      panelLivery.appendChild(row);
    }

    if (panelChallenges) {
      panelChallenges.innerHTML = '';
      for (const ch of SKILL_CHALLENGES) {
        const done = meta.completedChallengeIds.includes(ch.id);
        const card = document.createElement('div');
        card.className = `ch-card${done ? ' done' : ''}`;
        card.innerHTML = `
          <div><div class="upg-title">${done ? '✓ ' : ''}${ch.title}</div><div class="upg-sub">${ch.description}</div></div>
          <span class="ch-badge">${done ? '✓ DONE' : `+${ch.rewardCredits} CR`}</span>`;
        panelChallenges.appendChild(card);
      }
    }
  };

  // Lightweight modal focus management: keeps keyboard Tab inside active dialog and restores opener focus on close.
  const modalOpeners = new Map<HTMLElement, HTMLElement | null>();
  const getFocusableIn = (root: HTMLElement): HTMLElement[] =>
    Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((el) => {
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden' && el.getClientRects().length > 0;
      });
  const pushModalFocus = (modal: HTMLElement | null, preferred?: HTMLElement | null) => {
    if (!modal) return;
    if (!modalOpeners.has(modal)) {
      const ae = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      modalOpeners.set(modal, ae && !modal.contains(ae) ? ae : null);
    }
    if (modal.classList.contains('hidden')) return;
    const target = preferred && !preferred.hasAttribute('disabled') ? preferred : getFocusableIn(modal)[0];
    target?.focus();
  };
  const popModalFocus = (modal: HTMLElement | null, restore = true) => {
    if (!modal) return;
    const opener = modalOpeners.get(modal) ?? null;
    modalOpeners.delete(modal);
    if (restore && opener && opener.isConnected && getComputedStyle(opener).display !== 'none') {
      opener.focus();
    }
  };
  const modalStackOrder: readonly (HTMLElement | null)[] = [
    contactModal, dailyModal, modeModal, settingsModal, hangarModal,
    careerLevelsModal, careerStagesModal, mpDevModal, pauseModal,
    victoryModal, careerResultModal, careerCompleteModal, crashModal,
  ];
  const getTopOpenModal = (): HTMLElement | null => {
    for (const m of modalStackOrder) {
      if (m && !m.classList.contains('hidden')) return m;
    }
    return null;
  };

  const openHangar = () => {
    if (hangarModal && !hangarModal.classList.contains('hidden')) return;
    releaseAllTouchControls();
    keys.clear();
    audio.playUiClick();
    closeMpDevNotice();
    renderHangarUi();
    hangarModal?.classList.remove('hidden');
    pushModalFocus(hangarModal, getHangarTabBtn(activeHangarTab));
    hangarPreview?.start();
  };
  const closeHangar = () => {
    audio.playUiClick();
    hangarPreview?.stop();
    hangarModal?.classList.add('hidden');
    if (isPaused) { pauseModal?.classList.remove('hidden'); popModalFocus(hangarModal, false); }
    else if (isPlaying && !active.world.player.alive) { crashModal?.classList.remove('hidden'); popModalFocus(hangarModal, false); }
    else if (isPlaying && active.world.missionComplete) { victoryModal?.classList.remove('hidden'); popModalFocus(hangarModal, false); }
    else popModalFocus(hangarModal, true);
  };

  const switchMission = async (missionId: MissionId, bypassLock = false) => {
    if (loadingSortie || (missionId === activeMissionId && !active.world.careerLevel)) return;
    if (!bypassLock && !metaRepo.isMissionUnlocked(missionId)) {
      const reqIdx = MISSION_PRESETS.findIndex((m) => m.id === missionId);
      const prev = reqIdx > 0 ? MISSION_PRESETS[reqIdx - 1] : null;
      if (missionBriefEl && prev) {
        missionBriefEl.textContent = missionId === 'm2-valley-intercept'
          ? `Locked — clear ${prev.code} ${prev.title} or complete Tutorial to unlock`
          : `Locked — clear ${prev.code} ${prev.title} to unlock`;
      }
      return;
    }
    loadingSortie = true;
    releaseAllTouchControls();
    keys.clear();
    if (switchSortieBtn) switchSortieBtn.textContent = 'LOADING...';
    const old = active;
    old.renderer?.dispose();
    old.loopback.dispose();
    activeMissionId = missionId;
    active = await buildSortie(getMissionSpec(missionId), baker, activeGpuCanvas, hangar, quality);
    active.world.showcaseMode = !isPlaying;
    active.world.controlScheme = controlScheme;
    active.world.flightAssist = flightAssist;
    crashModalShown = false;
    victoryModalShown = false;
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    seedVisuals(active);
    sortieCounter += 1;
    scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);
    resetAfterburnerControl(abControl, active.world.player.throttle);
    if (shardLoopbackActive) {
      active.world.mode = 'multiplayer-shard';
      active.world.shardId = active.shardServer.getClientShard('player-1');
    }
    updateSortieUi();
    loadingSortie = false;
  };

  const doRetry = () => {
    releaseAllTouchControls();
    keys.clear();
    active.world.resetPlayer();
    active.world.controlScheme = controlScheme;
    active.world.flightAssist = flightAssist;
    active.world.applyHangarProgress(hangar);
    sortieCounter += 1;
    scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);
    seedVisuals(active);
    syncTutorialUi();
    resetAfterburnerControl(abControl, active.world.player.throttle, active.world.departureActive);
    crashModalShown = false;
    victoryModalShown = false;
    cameraMode = preferredCam;
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    careerResultModal?.classList.add('hidden');
    careerCompleteModal?.classList.add('hidden');
    skipDepartureBtn?.classList.add('hidden');
    hudChrome?.classList.remove('hidden');
    updateSteeringZone();
    setPaused(false);
    active.predictor.clear();
  };

  const goHome = () => {
    isPlaying = false;
    isPaused = false;
    firstInputFired = false;
    const wasCareer = Boolean(active.world.careerLevel);
    activeCareerLevel = null;
    cameraMode = 'orbit';
    tutToastText = '';
    tutToastTimerSec = 0;
    keys.clear();
    releaseAllTouchControls();
    platform.gameplayStop();
    audio.update(0, false, 0, null, 0.016);
    closeMpDevNotice();
    document.body.classList.remove('settings-open');
    modalOpeners.clear();
    hudChrome?.classList.add('hidden');
    skipDepartureBtn?.classList.add('hidden');
    pauseModal?.classList.add('hidden');
    settingsModal?.classList.add('hidden');
    contactModal?.classList.add('hidden');
    modeModal?.classList.add('hidden');
    hangarModal?.classList.add('hidden');
    dailyModal?.classList.add('hidden');
    careerStagesModal?.classList.add('hidden');
    careerLevelsModal?.classList.add('hidden');
    careerResultModal?.classList.add('hidden');
    careerCompleteModal?.classList.add('hidden');
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    hangarPreview?.stop();
    titleOverlay?.classList.remove('hidden');
    crashModalShown = false;
    victoryModalShown = false;
    active.predictor.clear();
    if (wasCareer) {
      void switchMission(activeMissionId, true).then(() => {
        active.world.showcaseMode = true;
        active.world.showcaseReducedMotion = reducedMotion;
        active.world.resetPlayer();
        active.world.resetHomeShowcase();
        seedVisuals(active);
        resetAfterburnerControl(abControl, 0.72, true);
        abControl.afterburner = true;
        syncHangarFromRepo();
        syncCareerButton();
        syncTutorialUi();
        updateSortieUi();
      });
      return;
    }
    active.world.showcaseMode = true;
    active.world.showcaseReducedMotion = reducedMotion;
    active.world.resetPlayer();
    active.world.resetHomeShowcase();
    active.world.controlScheme = controlScheme;
    active.world.flightAssist = flightAssist;
    active.world.applyHangarProgress(hangar);
    sortieCounter += 1;
    scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);
    seedVisuals(active);
    resetAfterburnerControl(abControl, 0.72, true);
    abControl.afterburner = true;
    syncHangarFromRepo();
    syncCareerButton();
    syncTutorialUi();
    updateSortieUi();
  };

  const startPlay = () => {
    audio.unlock();
    if (isPlaying) return;
    releaseAllTouchControls();
    keys.clear();
    activeCareerLevel = null;
    careerStagesModal?.classList.add('hidden');
    careerLevelsModal?.classList.add('hidden');
    if (active.world.careerLevel) {
      void switchMission(activeMissionId, true).then(() => {
        active.world.showcaseMode = false;
        active.world.resetPlayer();
        active.world.controlScheme = controlScheme;
        active.world.applyHangarProgress(hangar);
        seedVisuals(active);
        audio.playUiConfirm();
        isPlaying = true;
        isPaused = false;
        crashModalShown = false;
        victoryModalShown = false;
        resetAfterburnerControl(abControl, active.world.player.throttle);
        cameraMode = preferredCam;
        titleOverlay?.classList.add('hidden');
        hudChrome?.classList.remove('hidden');
        syncTutorialUi();
      });
      return;
    }
    active.world.showcaseMode = false;
    active.world.resetPlayer();
    active.world.controlScheme = controlScheme;
    active.world.flightAssist = flightAssist;
    active.world.applyHangarProgress(hangar);
    sortieCounter += 1;
    scoreTracker = new SortieScoreTracker(`s-${Date.now()}-${sortieCounter}`, activeMissionId);
    seedVisuals(active);
    audio.playUiConfirm();
    isPlaying = true;
    isPaused = false;
    crashModalShown = false;
    victoryModalShown = false;
    resetAfterburnerControl(abControl, active.world.player.throttle);
    cameraMode = preferredCam;
    titleOverlay?.classList.add('hidden');
    pauseModal?.classList.add('hidden');
    hangarModal?.classList.add('hidden');
    crashModal?.classList.add('hidden');
    victoryModal?.classList.add('hidden');
    careerResultModal?.classList.add('hidden');
    careerCompleteModal?.classList.add('hidden');
    skipDepartureBtn?.classList.add('hidden');
    hudChrome?.classList.remove('hidden');
    updateSteeringZone();
    syncTutorialUi();
  };
  const setPaused = (paused: boolean) => {
    if (!isPlaying) return;
    isPaused = paused;
    if (paused) releaseAllTouchControls();
    pauseModal?.classList.toggle('hidden', !paused);
    syncTutorialUi();
    if (paused) platform.gameplayStop();
    else if (firstInputFired) platform.gameplayStart();
  };

  const openSettings = (from: 'title' | 'pause') => {
    if (settingsModal && !settingsModal.classList.contains('hidden')) return;
    releaseAllTouchControls();
    keys.clear();
    audio.playUiClick();
    closeMpDevNotice();
    settingsReturnTo = from;
    document.body.classList.add('settings-open');
    if (from === 'pause') pauseModal?.classList.add('hidden');
    updateSortieUi();
    settingsModal?.classList.remove('hidden');
    pushModalFocus(settingsModal, settingsCloseBtn);
  };
  const closeSettings = () => {
    audio.playUiClick();
    document.body.classList.remove('settings-open');
    settingsModal?.classList.add('hidden');
    if (settingsReturnTo === 'pause' && isPaused) pauseModal?.classList.remove('hidden');
    popModalFocus(settingsModal, true);
  };
  const openContact = (from: 'title' | 'pause' | 'settings') => {
    releaseAllTouchControls();
    audio.playUiClick();
    contactReturnTo = from;
    if (contactCopyStatus) {
      contactCopyStatus.textContent = '';
      contactCopyStatus.classList.remove('ix-copy-ok', 'ix-copy-err');
    }
    if (from === 'pause') pauseModal?.classList.add('hidden');
    if (from === 'settings') settingsModal?.classList.add('hidden');
    contactModal?.classList.remove('hidden');
    pushModalFocus(contactModal, contactCopyBtn);
  };
  const closeContact = () => {
    audio.playUiClick();
    contactModal?.classList.add('hidden');
    if (contactReturnTo === 'pause' && isPaused) pauseModal?.classList.remove('hidden');
    else if (contactReturnTo === 'settings') settingsModal?.classList.remove('hidden');
    popModalFocus(contactModal, true);
  };
  const openModeModal = (from: 'title' | 'pause') => {
    releaseAllTouchControls();
    modeReturnTo = from;
    if (from === 'pause') pauseModal?.classList.add('hidden');
    updateSortieUi();
    modeModal?.classList.remove('hidden');
    pushModalFocus(modeModal, modeCloseBtn);
  };
  const closeModeModal = () => {
    modeModal?.classList.add('hidden');
    if (modeReturnTo === 'pause' && isPaused) pauseModal?.classList.remove('hidden');
    popModalFocus(modeModal, true);
  };

  const closeMpDevNotice = () => {
    if (mpDevTimerId !== null) {
      window.clearTimeout(mpDevTimerId);
      mpDevTimerId = null;
    }
    if (mpDevModal && !mpDevModal.classList.contains('hidden')) {
      mpDevModal.classList.add('hidden');
      popModalFocus(mpDevModal, true);
    }
  };
  const openMpDevNotice = () => {
    audio.playUiClick();
    if (mpDevTimerId !== null) window.clearTimeout(mpDevTimerId);
    mpDevModal?.classList.remove('hidden');
    pushModalFocus(mpDevModal, mpDevOkBtn);
    mpDevTimerId = window.setTimeout(() => {
      closeMpDevNotice();
    }, 4500);
  };
  multiplayerLockedBtn?.addEventListener('click', openMpDevNotice);
  mpDevOkBtn?.addEventListener('click', () => {
    audio.playUiClick();
    closeMpDevNotice();
  });
  mpDevModal?.addEventListener('click', (e) => {
    if (e.target === mpDevModal) closeMpDevNotice();
  });

  playBtn?.addEventListener('click', startPlay);
  careerOpenBtn?.addEventListener('click', () => {
    if (careerStagesModal && !careerStagesModal.classList.contains('hidden')) return;
    audio.playUiClick();
    closeMpDevNotice();
    renderCareerStages();
    careerStagesModal?.classList.remove('hidden');
    pushModalFocus(careerStagesModal, careerContinueBtn);
  });
  careerStagesBackBtn?.addEventListener('click', () => {
    audio.playUiClick();
    careerStagesModal?.classList.add('hidden');
    popModalFocus(careerStagesModal, true);
  });
  careerContinueBtn?.addEventListener('click', () => {
    void launchCareerLevel(careerRepo.getContinueLevelId());
  });
  const returnToCareerStages = (stageIdToFocus: StageId) => {
    careerLevelsModal?.classList.add('hidden');
    popModalFocus(careerLevelsModal, false);
    renderCareerStages();
    careerStagesModal?.classList.remove('hidden');
    const stageBtn = careerStageGrid?.querySelector<HTMLElement>(`[data-stage-id="${stageIdToFocus}"]`) ?? careerContinueBtn;
    stageBtn?.focus();
  };
  careerLevelsBackBtn?.addEventListener('click', () => {
    audio.playUiClick();
    returnToCareerStages(selectedCareerStageId);
  });
  careerLevelPlayBtn?.addEventListener('click', () => {
    void launchCareerLevel(selectedCareerLevelId);
  });
  skipDepartureBtn?.addEventListener('click', () => {
    audio.playUiClick();
    active.world.skipDeparture();
    skipDepartureBtn.classList.add('hidden');
  });
  cresNextBtn?.addEventListener('click', () => {
    if (!activeCareerLevel) return;
    const nxtNum = Math.min(60, activeCareerLevel.levelNumber + 1);
    void maybeShowInterstitial().then(() => launchCareerLevel(getCareerLevelByNumber(nxtNum).id));
  });
  cresReplayBtn?.addEventListener('click', () => {
    if (!activeCareerLevel) return;
    void maybeShowInterstitial().then(() => doRetry());
  });
  cresStagesBtn?.addEventListener('click', () => {
    careerResultModal?.classList.add('hidden');
    hudChrome?.classList.add('hidden');
    isPlaying = false;
    returnToCareerStages(selectedCareerStageId);
  });
  cresHomeBtn?.addEventListener('click', () => { audio.playUiClick(); goHome(); });
  ccompReplayBtn?.addEventListener('click', () => { void launchCareerLevel('c-60'); });
  ccompStagesBtn?.addEventListener('click', () => {
    careerCompleteModal?.classList.add('hidden');
    hudChrome?.classList.add('hidden');
    isPlaying = false;
    returnToCareerStages(selectedCareerStageId);
  });
  ccompHomeBtn?.addEventListener('click', () => { audio.playUiClick(); goHome(); });
  m1Btn?.addEventListener('click', () => { void switchMission('m1-ocean-strike'); });
  m2Btn?.addEventListener('click', () => { void switchMission('m2-valley-intercept'); });
  m3Btn?.addEventListener('click', () => { void switchMission('m3-iron-armada'); });
  m4Btn?.addEventListener('click', () => { void switchMission('m4-canyon-showdown'); });
  titleCtrlBtn?.addEventListener('click', toggleControls);
  ctrlBtn?.addEventListener('click', toggleControls);
  flightAssistBtn?.addEventListener('click', toggleFlightAssist);
  titleAutoAccelBtn?.addEventListener('click', toggleAutoAccel);
  autoAccelBtn?.addEventListener('click', toggleAutoAccel);
  titleInputBtn?.addEventListener('click', toggleInputMode);
  inputModeBtn?.addEventListener('click', toggleInputMode);
  reducedMotionBtn?.addEventListener('click', toggleReducedMotion);
  autoQualityBtn?.addEventListener('click', toggleAutoQuality);
  textSizeBtn?.addEventListener('click', toggleTextSize);
  touchOffsetBtn?.addEventListener('click', cycleTouchOffset);
  touchStickModeBtn?.addEventListener('click', toggleTouchStickMode);
  touchHandBtn?.addEventListener('click', toggleTouchHandedness);
  contactCopyBtn?.addEventListener('click', () => {
    const email = 'support.apexfighter@gmail.com';
    const report = (ok: boolean) => {
      audio.playUiClick();
      if (contactCopyStatus) {
        contactCopyStatus.classList.toggle('ix-copy-ok', ok);
        contactCopyStatus.classList.toggle('ix-copy-err', !ok);
        contactCopyStatus.textContent = ok ? '✓ Email copied to clipboard.' : 'Could not copy — select the email link above.';
      }
    };
    const fallbackCopy = (): boolean => {
      try {
        const ta = document.createElement('textarea');
        ta.value = email;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(email).then(
        () => report(true),
        () => report(fallbackCopy()),
      );
    } else {
      report(fallbackCopy());
    }
  });
  vicHomeBtn?.addEventListener('click', () => { audio.playUiClick(); goHome(); });
  crashHomeBtn?.addEventListener('click', () => { audio.playUiClick(); goHome(); });
  setVolumeInput?.addEventListener('input', () => {
    const v = clampVolume(Number(setVolumeInput.value) / 100);
    audio.setMasterVolume(v);
    saveGameSetting(platform.storage, 'volume', v);
    if (setVolumeVal) setVolumeVal.textContent = `${Math.round(v * 100)}%`;
  });
  setSensInput?.addEventListener('input', () => {
    sensitivity = clampSensitivity(Number(setSensInput.value) / 100);
    saveGameSetting(platform.storage, 'sensitivity', sensitivity);
    if (setSensVal) setSensVal.textContent = `${Math.round(sensitivity * 100)}%`;
  });
  titleSettingsBtn?.addEventListener('click', () => openSettings('title'));
  pauseSettingsBtn?.addEventListener('click', () => openSettings('pause'));
  settingsCloseBtn?.addEventListener('click', closeSettings);
  titleContactBtn?.addEventListener('click', () => openContact('title'));
  pauseContactBtn?.addEventListener('click', () => openContact('pause'));
  settingsContactBtn?.addEventListener('click', () => openContact('settings'));
  contactCloseBtn?.addEventListener('click', closeContact);
  titleModeBtn?.addEventListener('click', () => openModeModal('title'));
  pauseModeBtn?.addEventListener('click', () => openModeModal('pause'));
  modeCloseBtn?.addEventListener('click', closeModeModal);
  modeSelectSolo?.addEventListener('click', () => { setPlayModeLab(false); closeModeModal(); });
  homeBtn?.addEventListener('click', goHome);
  camChip?.addEventListener('click', cycleCamera);
  const hangarTabOrder: readonly ('aircraft' | 'upgrades' | 'livery' | 'challenges')[] = [
    'aircraft', 'upgrades', 'livery', 'challenges',
  ];
  const bindHangarTabKeys = (el: HTMLElement | null, idx: number) => {
    if (!el) return;
    el.addEventListener('keydown', (e) => {
      let nextIdx = -1;
      if (e.code === 'ArrowRight') nextIdx = (idx + 1) % hangarTabOrder.length;
      else if (e.code === 'ArrowLeft') nextIdx = (idx + hangarTabOrder.length - 1) % hangarTabOrder.length;
      else if (e.code === 'Home') nextIdx = 0;
      else if (e.code === 'End') nextIdx = hangarTabOrder.length - 1;
      if (nextIdx < 0) return;
      e.preventDefault();
      e.stopPropagation();
      keys.delete(e.code);
      const nextTab = hangarTabOrder[nextIdx]!;
      audio.playUiClick();
      setHangarTab(nextTab);
      getHangarTabBtn(nextTab)?.focus();
    });
  };
  tabAircraft?.addEventListener('click', () => { audio.playUiClick(); setHangarTab('aircraft'); });
  tabUpgrades?.addEventListener('click', () => { audio.playUiClick(); setHangarTab('upgrades'); });
  tabLivery?.addEventListener('click', () => { audio.playUiClick(); setHangarTab('livery'); });
  tabChallenges?.addEventListener('click', () => { audio.playUiClick(); setHangarTab('challenges'); });
  bindHangarTabKeys(tabAircraft, 0);
  bindHangarTabKeys(tabUpgrades, 1);
  bindHangarTabKeys(tabLivery, 2);
  bindHangarTabKeys(tabChallenges, 3);
  hangarOpenBtn?.addEventListener('click', openHangar);
  pauseHangarBtn?.addEventListener('click', () => { pauseModal?.classList.add('hidden'); openHangar(); });
  crashHangarBtn?.addEventListener('click', () => { crashModal?.classList.add('hidden'); openHangar(); });
  vicHangarBtn?.addEventListener('click', () => { victoryModal?.classList.add('hidden'); openHangar(); });
  hangarCloseBtn?.addEventListener('click', closeHangar);
  dailyOpenBtn?.addEventListener('click', () => { audio.playUiClick(); renderDailyUi(); dailyModal?.classList.remove('hidden'); pushModalFocus(dailyModal, dailyClaimBtn); });
  dailyCloseBtn?.addEventListener('click', () => { audio.playUiClick(); dailyModal?.classList.add('hidden'); popModalFocus(dailyModal, true); });
  dailyClaimBtn?.addEventListener('click', () => {
    const claimed = metaRepo.claimDailyReward();
    if (claimed.ok) audio.playUnlockChime();
    else audio.playUiClick();
    syncHangarFromRepo();
    renderDailyUi();
  });
  tutorialOpenBtn?.addEventListener('click', () => {
    if (loadingSortie) return;
    audio.playUiClick();
    closeMpDevNotice();
    if (tutorial.compulsory) {
      tutorial.currentStepIndex = 0;
    } else {
      tutorial.reset();
    }
    tutToastText = '';
    tutToastTimerSec = 0;
    const launch = () => {
      startPlay();
      syncTutorialUi();
    };
    if (activeMissionId !== 'm2-valley-intercept' || active.world.careerLevel) {
      void switchMission('m2-valley-intercept', true).then(launch);
    } else {
      launch();
    }
  });
  tutorialPill?.addEventListener('click', (e) => {
    if (tutorialSkipBtn && e.target instanceof Node && tutorialSkipBtn.contains(e.target)) return;
    if (tutorialInputSwitchBtn && e.target instanceof Node && tutorialInputSwitchBtn.contains(e.target)) return;
    e.stopPropagation();
    advanceTutorialStep();
  });
  tutorialInputSwitchBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleInputMode();
  });
  tutorialNextBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    advanceTutorialStep();
  });
  tutorialSkipBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    skipTutorial();
  });
  tutorialShield?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  resetTutBtn?.addEventListener('click', () => {
    if (tutorial.compulsory) {
      tutorial.currentStepIndex = 0;
    } else {
      tutorial.reset();
    }
    metaRepo.resetTutorial();
    tutToastText = '';
    tutToastTimerSec = 0;
    settingsModal?.classList.add('hidden');
    if (isPaused) {
      pauseModal?.classList.add('hidden');
      isPaused = false;
    }
    if (!isPlaying) {
      startPlay();
      return;
    }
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
  pauseBtn?.addEventListener('click', () => { audio.playUiClick(); setPaused(!isPaused); });
  resumeBtn?.addEventListener('click', () => { audio.playUiClick(); setPaused(false); });
  restartBtn?.addEventListener('click', doRetry);
  retryBtn?.addEventListener('click', () => { void maybeShowInterstitial().then(doRetry); });
  replayMissionBtn?.addEventListener('click', () => { void maybeShowInterstitial().then(doRetry); });
  nextMissionBtn?.addEventListener('click', () => {
    const nxt = nextMissionSpec();
    void maybeShowInterstitial()
      .then(() => switchMission(nxt.id))
      .then(() => {
        cameraMode = preferredCam;
        hudChrome?.classList.remove('hidden');
        setPaused(false);
      });
  });
  muteBtn?.addEventListener('click', () => {
    audio.muted = !audio.muted;
    saveGameSetting(platform.storage, 'muted', audio.muted);
    updateSortieUi();
  });
  qualityBtn?.addEventListener('click', () => {
    const order: QualityTier[] = ['portal-fast', 'standard', 'cinema'];
    const next = order[(order.indexOf(quality) + 1) % order.length] ?? 'cinema';
    applyManualQuality(next);
  });
  shardBtn?.addEventListener('click', () => {
    setPlayModeLab(!shardLoopbackActive);
  });
  switchSortieBtn?.addEventListener('click', () => {
    if (activeCareerLevel) {
      pauseModal?.classList.add('hidden');
      hudChrome?.classList.add('hidden');
      isPlaying = false;
      isPaused = false;
      renderCareerStages();
      careerStagesModal?.classList.remove('hidden');
      return;
    }
    const nxt = nextMissionSpec();
    void switchMission(nxt.id).then(() => setPaused(false));
  });

  const bindHold = (el: HTMLElement | null, key: keyof typeof holdSets) => {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isPlaying || isPaused || adPaused || loadingSortie || isTutorialPaused()) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      audio.unlock();
      if (!firstInputFired) { firstInputFired = true; platform.gameplayStart(); }
      try { el.setPointerCapture(e.pointerId); } catch {}
      holdSets[key].press(e.pointerId);
      el.classList.add('lit');
    });
    const up = (e: PointerEvent) => {
      const stillHeld = holdSets[key].release(e.pointerId);
      if (!stillHeld) el.classList.remove('lit');
      try { if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId); } catch {}
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
    el.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') up(e); });
  };
  bindHold(btnBoost, 'boost');
  bindHold(btnBrake, 'brake');
  bindHold(dpadUp, 'boost');
  bindHold(dpadDown, 'brake');
  bindHold(dpadLeft, 'rollLeft');
  bindHold(dpadRight, 'rollRight');
  bindHold(slotCannon, 'cannon');

  // Single-tap directly on the visible aircraft toggles afterburner (same action as keyboard F).
  // Strictly ignores drags, long presses, HUD buttons, joysticks, menus, and has zero double/triple-tap actions.
  hudCanvas.addEventListener('pointerdown', (e) => {
    if (inputMode !== 'touch') return;
    if (e.target !== hudCanvas) return;
    if (!isPlaying || isPaused || adPaused || loadingSortie || isTutorialPaused()) return;
    if (!active.world.player.alive || active.world.missionComplete) return;
    if (cameraMode !== 'chase' && cameraMode !== 'target') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const renderer = active.renderer;
    if (!renderer) return;
    const pt = renderer.projectWorld(
      [active.world.player.position.x, active.world.player.position.y, active.world.player.position.z],
      hudCanvas.width,
      hudCanvas.height,
    );
    if (!pt.visible) return;
    const sx = hudCanvas.width / Math.max(1, window.innerWidth);
    const sy = hudCanvas.height / Math.max(1, window.innerHeight);
    const hitRadius = Math.max(46, Math.min(76, window.innerWidth * 0.085));
    if (!hitTestAircraftTap(e.clientX, e.clientY, pt.x / Math.max(0.1, sx), pt.y / Math.max(0.1, sy), hitRadius)) return;
    e.preventDefault();
    audio.unlock();
    if (aircraftTap.begin(e.pointerId, e.clientX, e.clientY, performance.now())) {
      try { hudCanvas.setPointerCapture(e.pointerId); } catch {}
    }
  });
  hudCanvas.addEventListener('pointermove', (e) => {
    aircraftTap.move(e.pointerId, e.clientX, e.clientY);
  });
  hudCanvas.addEventListener('pointerup', (e) => {
    try { if (hudCanvas.hasPointerCapture(e.pointerId)) hudCanvas.releasePointerCapture(e.pointerId); } catch {}
    if (!aircraftTap.end(e.pointerId, e.clientX, e.clientY, performance.now())) return;
    if (!isPlaying || isPaused || adPaused || loadingSortie || isTutorialPaused()) return;
    if (!active.world.player.alive || active.world.missionComplete) return;
    if (!firstInputFired) { firstInputFired = true; platform.gameplayStart(); }
    toggleAfterburnerKey(abControl, false);
  });
  const cancelAircraftTap = (e: PointerEvent) => {
    aircraftTap.cancel(e.pointerId);
    try { if (hudCanvas.hasPointerCapture(e.pointerId)) hudCanvas.releasePointerCapture(e.pointerId); } catch {}
  };
  hudCanvas.addEventListener('pointercancel', cancelAircraftTap);
  hudCanvas.addEventListener('lostpointercapture', cancelAircraftTap);

  if (touchStickZoneEl) {
    touchStickZoneEl.addEventListener('pointerdown', (e) => {
      if (touchStickMode !== 'floating' || inputMode !== 'touch') return;
      if (!isPlaying || isPaused || adPaused || loadingSortie || isTutorialPaused()) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target !== touchStickZoneEl) return;
      if (!isPointInZone(e.clientX, e.clientY, cachedSteeringZone)) return;
      if (touchStick.active) return;
      e.preventDefault();
      audio.unlock();
      if (!firstInputFired) { firstInputFired = true; platform.gameplayStart(); }
      const radius = computeFloatingStickRadius(window.innerWidth, window.innerHeight);
      if (touchStick.begin(e.pointerId, e.clientX, e.clientY, e.clientX, e.clientY, radius)) {
        try { touchStickZoneEl.setPointerCapture(e.pointerId); } catch {}
        positionFloatingStickElement();
        syncStickVisual();
      }
    });
    touchStickZoneEl.addEventListener('pointermove', (e) => {
      if (!touchStick.move(e.pointerId, e.clientX, e.clientY)) return;
      e.preventDefault();
      syncStickVisual();
    });
    const endFloatingStick = (e: PointerEvent) => {
      if (!touchStick.end(e.pointerId)) return;
      try { if (touchStickZoneEl.hasPointerCapture(e.pointerId)) touchStickZoneEl.releasePointerCapture(e.pointerId); } catch {}
      syncStickVisual();
    };
    touchStickZoneEl.addEventListener('pointerup', endFloatingStick);
    touchStickZoneEl.addEventListener('pointercancel', endFloatingStick);
    touchStickZoneEl.addEventListener('lostpointercapture', endFloatingStick);
  }

  if (touchStickEl) {
    touchStickEl.addEventListener('pointerdown', (e) => {
      if (touchStickMode !== 'fixed' || inputMode !== 'touch') return;
      e.preventDefault();
      e.stopPropagation();
      if (!isPlaying || isPaused || adPaused || loadingSortie || isTutorialPaused()) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      audio.unlock();
      if (!firstInputFired) { firstInputFired = true; platform.gameplayStart(); }
      const rect = touchStickEl.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = Math.max(24, rect.width * 0.38);
      if (touchStick.begin(e.pointerId, e.clientX, e.clientY, cx, cy, maxR)) {
        try { touchStickEl.setPointerCapture(e.pointerId); } catch {}
        syncStickVisual();
      }
    });
    touchStickEl.addEventListener('pointermove', (e) => {
      if (touchStickMode !== 'fixed' || !touchStick.move(e.pointerId, e.clientX, e.clientY)) return;
      e.preventDefault();
      syncStickVisual();
    });
    const endStick = (e: PointerEvent) => {
      if (touchStickMode !== 'fixed' || !touchStick.end(e.pointerId)) return;
      try { if (touchStickEl.hasPointerCapture(e.pointerId)) touchStickEl.releasePointerCapture(e.pointerId); } catch {}
      syncStickVisual();
    };
    touchStickEl.addEventListener('pointerup', endStick);
    touchStickEl.addEventListener('pointercancel', endStick);
    touchStickEl.addEventListener('lostpointercapture', endStick);
  }

  const triggerTouchFire = (fn: () => boolean, sfx: () => void) => {
    audio.unlock();
    if (!isPlaying || isPaused || adPaused || loadingSortie || isTutorialPaused()) return;
    if (!firstInputFired) { firstInputFired = true; platform.gameplayStart(); }
    if (fn()) sfx();
  };
  const bindInstantAction = (el: HTMLElement | null, fn: () => boolean, sfx: () => void) => {
    if (!el) return;
    // Instant pointerdown avoids mobile click delay and prevents duplicate mouse/touch firing.
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      triggerTouchFire(fn, sfx);
    });
    // Preserve keyboard Enter/Space activation (e.detail === 0).
    el.addEventListener('click', (e) => {
      if (e.detail !== 0) return;
      triggerTouchFire(fn, sfx);
    });
  };
  bindInstantAction(slotFlare, () => active.world.deployFlares(), () => audio.playFlarePop());
  bindInstantAction(slotAim, () => active.world.fireMissile(), () => audio.playMissileLaunch());
  bindInstantAction(slotAgm, () => active.world.fireAgm(), () => audio.playAgmLaunch());

  const BLOCK_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  window.addEventListener('keydown', (e) => {
    if (BLOCK_KEYS.has(e.code)) e.preventDefault();
    audio.unlock();
    if (isPlaying && !isPaused && isTutorialPaused()) {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (!e.repeat) setPaused(true);
      } else if (!e.repeat && (e.code === 'Enter' || e.code === 'ArrowRight')) {
        e.preventDefault();
        advanceTutorialStep();
      }
      // Strictly swallow all flight, steering, throttle, and weapon keys while tutorial is paused!
      return;
    }
    if (mpDevModal && !mpDevModal.classList.contains('hidden')) {
      if (!e.repeat && (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        closeMpDevNotice();
      }
      return;
    }
    if (!isPlaying && (e.code === 'Enter' || e.code === 'Space')) {
      // Actual gameplay starts only when the player deliberately launches a mission.
      return;
    }
    if (isPlaying && !isPaused && active.world.departureActive && activeCareerLevel && careerRepo.hasSeenDeparture(activeCareerLevel.stageId) && e.code === 'Enter' && !e.repeat) {
      e.preventDefault();
      active.world.skipDeparture();
      return;
    }
    if (e.code === 'Tab') {
      const topModal = getTopOpenModal();
      if (topModal) {
        const items = getFocusableIn(topModal);
        if (items.length > 0) {
          const first = items[0]!;
          const last = items[items.length - 1]!;
          const cur = document.activeElement as HTMLElement | null;
          if (e.shiftKey) {
            if (!cur || !topModal.contains(cur) || cur === first) {
              e.preventDefault();
              last.focus();
            }
          } else if (!cur || !topModal.contains(cur) || cur === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
      return;
    }
    if (e.code === 'Escape' && !e.repeat) {
      if (careerLevelsModal && !careerLevelsModal.classList.contains('hidden')) { returnToCareerStages(selectedCareerStageId); return; }
      if (careerStagesModal && !careerStagesModal.classList.contains('hidden')) { careerStagesModal.classList.add('hidden'); popModalFocus(careerStagesModal, true); return; }
      if (contactModal && !contactModal.classList.contains('hidden')) { closeContact(); return; }
      if (settingsModal && !settingsModal.classList.contains('hidden')) { closeSettings(); return; }
      if (modeModal && !modeModal.classList.contains('hidden')) { closeModeModal(); return; }
      if (dailyModal && !dailyModal.classList.contains('hidden')) { dailyModal.classList.add('hidden'); popModalFocus(dailyModal, true); return; }
      if (hangarModal && !hangarModal.classList.contains('hidden')) { closeHangar(); return; }
    }
    if (isPlaying && (e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      setPaused(!isPaused);
      return;
    }
    if (isPlaying && !isPaused && !firstInputFired) {
      firstInputFired = true;
      platform.gameplayStart();
    }
    if (e.code === 'KeyF' && !e.repeat && isPlaying && !isPaused && active.world.player.alive && !active.world.missionComplete) {
      toggleAfterburnerKey(abControl, e.repeat);
    }
    if (e.code === 'KeyM' && !e.repeat) { audio.muted = !audio.muted; saveGameSetting(platform.storage, 'muted', audio.muted); updateSortieUi(); }
    if (e.code === 'F3' && !e.repeat) { e.preventDefault(); showDebug = !showDebug; }
    if (e.code === 'KeyC' && !e.repeat && isPlaying) cycleCamera();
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
    if (e.code === 'Digit1') applyManualQuality('portal-fast');
    else if (e.code === 'Digit2') applyManualQuality('standard');
    else if (e.code === 'Digit3') applyManualQuality('cinema');
    keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  const resize = () => {
    const nextW = window.innerWidth;
    const nextH = window.innerHeight;
    const maxDpr = quality === 'portal-fast' ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.max(1, Math.floor(nextW * dpr));
    const h = Math.max(1, Math.floor(nextH * dpr));
    if (activeGpuCanvas.width !== w || activeGpuCanvas.height !== h) { activeGpuCanvas.width = w; activeGpuCanvas.height = h; }
    if (hudCanvas.width !== w || hudCanvas.height !== h) { hudCanvas.width = w; hudCanvas.height = h; }
    const sigResize = isSignificantViewportResize(lastViewportW, lastViewportH, nextW, nextH);
    lastViewportW = nextW;
    lastViewportH = nextH;
    updateSteeringZone();
    if (sigResize || (inputMode === 'touch' && isPortraitViewport())) {
      releaseAllTouchControls();
    }
    if (inputMode === 'touch' && isPortraitViewport() && isPlaying && !isPaused) {
      setPaused(true);
    }
  };
  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => {
    releaseAllTouchControls();
    resize();
  });
  window.addEventListener('beforeunload', () => {
    loadingSortie = true;
    hangarPreview?.dispose(); platform.dispose(); active.renderer?.dispose(); baker.dispose(); active.loopback.dispose(); audio.dispose();
  });

  let prevMs = performance.now();
  let smoothedFps = 60;
  let smokePulseTimer = 0;

  const frame = (nowMs: number) => {
    // Suspend unnecessary showcase simulation/rendering while tab is hidden and prevent resume time jumps.
    if (document.hidden && !isPlaying) {
      prevMs = nowMs;
      requestAnimationFrame(frame);
      return;
    }
    const rawDt = Math.max(0.001, (nowMs - prevMs) * 0.001);
    prevMs = nowMs;
    smoothedFps = smoothedFps * 0.92 + (1 / rawDt) * 0.08;
    const clampedFrameDt = Math.min(rawDt, 0.05);
    const simDt = clampedFrameDt * GAME_TIME_SCALE;

    const world = active.world;
    if (!isPlaying) world.showcaseReducedMotion = reducedMotion;
    const boostHeld = keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('Equal') || keys.has('NumpadAdd') || holdSets.boost.isHeld;
    const brakeHeld = keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('Minus') || keys.has('NumpadSubtract') || holdSets.brake.isHeld;
    const upHeld = keys.has('KeyW') || keys.has('ArrowUp');
    const downHeld = keys.has('KeyS') || keys.has('ArrowDown');
    const leftHeld = keys.has('KeyA') || keys.has('ArrowLeft');
    const rightHeld = keys.has('KeyD') || keys.has('ArrowRight');
    const cannonHeld = keys.has('Space') || holdSets.cannon.isHeld;
    const manualRollTouch = inputMode === 'touch'
      ? (holdSets.rollRight.isHeld ? 1 : 0) - (holdSets.rollLeft.isHeld ? 1 : 0)
      : 0;

    const tutPaused = isTutorialPaused();
    const boostUiLit = isPlaying && !tutPaused && boostHeld;
    const brakeUiLit = isPlaying && !tutPaused && brakeHeld;
    btnBoost?.classList.toggle('lit', boostUiLit);
    btnBrake?.classList.toggle('lit', brakeUiLit);
    dpadUp?.classList.toggle('lit', boostUiLit);
    dpadDown?.classList.toggle('lit', brakeUiLit);
    dpadLeft?.classList.toggle('lit', isPlaying && !tutPaused && inputMode === 'touch' && holdSets.rollLeft.isHeld);
    dpadRight?.classList.toggle('lit', isPlaying && !tutPaused && inputMode === 'touch' && holdSets.rollRight.isHeld);

    const autoQualityActive = isPlaying && !isPaused && !adPaused && !loadingSortie && !tutPaused && !document.hidden && world.player.alive && !world.missionComplete;
    const qualityDecision = qualityGovernor.update({
      rawDtSec: rawDt,
      active: autoQualityActive,
      currentTier: quality,
    });
    if (qualityDecision) {
      quality = qualityDecision.nextTier;
      if (active.renderer) active.renderer.quality = quality;
      resize();
      hangarPreview?.setSelection(hangar.aircraftIndex, hangar.liveryIndex, quality);
      autoQualityNote = qualityDecision.direction === 'down'
        ? `Auto-adjusted to ${quality.toUpperCase()} (${Math.round(1000 / Math.max(1, qualityDecision.avgFrameMs))} FPS)`
        : `Recovered to ${quality.toUpperCase()} (${Math.round(1000 / Math.max(1, qualityDecision.avgFrameMs))} FPS)`;
      updateSortieUi();
    }

    if (!isPaused && !adPaused && !loadingSortie && !tutPaused) {
      if (isPlaying && !world.missionComplete) {
        stepAfterburnerControl(abControl, {
          boostHeld,
          brakeHeld,
          autoAccel,
          dtSec: clampedFrameDt,
          allowZeroThrottle: world.departureActive,
        });
        if (keys.has('KeyT')) world.advanceTimeOfDay(clampedFrameDt * 2.5);
        if (cannonHeld) {
          if (world.fireCannon()) audio.playCannonShot();
        }
      }

      let pitchCmd = 0; let rollCmd = 0; let yawCmd = 0;
      if (isPlaying && world.player.alive && !world.missionComplete) {
        const kbUp = (upHeld ? 1 : 0) - (downHeld ? 1 : 0);
        const kbSide = (leftHeld ? 1 : 0) - (rightHeld ? 1 : 0);
        const touchUp = inputMode === 'touch' ? -touchStick.y : 0;
        const touchSide = inputMode === 'touch' ? -touchStick.x : 0;
        const upVal = Math.max(-1, Math.min(1, combineControlAxis(kbUp, touchUp) * sensitivity));
        const sideDir = Math.max(-1, Math.min(1, combineControlAxis(kbSide, touchSide) * sensitivity));
        if (controlScheme === 'sim-inverted') {
          pitchCmd = -upVal;
          rollCmd = -sideDir;
          yawCmd = (keys.has('KeyQ') ? 0.9 : 0) - (keys.has('KeyE') ? 0.9 : 0);
        } else {
          // Restore full A/D, arrow-key, and horizontal touch joystick turning alongside roll;
          // manual 360° attitude retention and optional auto-level remain governed by flightAssist in SimulationWorld.
          pitchCmd = upVal;
          yawCmd = Math.max(-1, Math.min(1, sideDir + (keys.has('KeyQ') ? 0.6 : 0) - (keys.has('KeyE') ? 0.6 : 0)));
          rollCmd = -sideDir;
        }
      } else if (!isPlaying || world.missionComplete) {
        if (!isPlaying && world.departureActive) {
          pitchCmd = 0;
          rollCmd = 0;
          yawCmd = 0;
          abControl.throttle = 0;
          abControl.afterburner = false;
        } else {
          pitchCmd = Math.sin(world.simTimeSec * 0.35) * 0.05;
          rollCmd = Math.sin(world.simTimeSec * 0.22) * 0.16;
          yawCmd = 0;
          abControl.throttle = 0.85;
          abControl.afterburner = true;
        }
      }

      const input: PilotInput = {
        seq: ++seq,
        pitch: pitchCmd,
        roll: rollCmd,
        yaw: yawCmd,
        manualRoll: manualRollTouch !== 0 ? manualRollTouch : undefined,
        throttle: abControl.throttle,
        afterburner: abControl.afterburner,
      };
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

      for (const sev of world.drainScoreEvents()) {
        if (isPlaying) scoreTracker.recordEvent(sev);
      }

      for (const ev of world.drainEvents()) {
        if (!isPlaying) continue;
        switch (ev.kind) {
          case 'explosion': particles.spawnExplosion(ev.position, ev.intensity); audio.playExplosion(); break;
          case 'ship-explosion':
            particles.spawnExplosion(ev.position, ev.intensity);
            particles.spawnShipFirePlume(ev.position, 1.45, 0.55);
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
            document.body.classList.remove('cam-cockpit');
            hudChrome?.classList.add('hidden');
            platform.gameplayStop();
            break;
          case 'flare-pop': particles.spawnFlares(ev.position); break;
          case 'missile-launch': particles.spawnMissileLaunchPuff(ev.position, false); break;
          case 'agm-launch': particles.spawnMissileLaunchPuff(ev.position, true); break;
          case 'water-sink': particles.spawnWaterSinkPuff(ev.position, ev.intensity); break;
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
          if (gt.sunkRemoved) continue;
          if (gt.alive && gt.burning) {
            particles.spawnShipFirePlume(gt.position, gt.kind === 'oilrig' ? 1.05 : gt.kind === 'carrier' ? 1.1 : 0.72);
          } else if (!gt.alive && (gt.sinkProgress ?? 0) < 0.38) {
            particles.spawnShipFirePlume(gt.position, 0.34, 0.34);
          }
        }
        if (!world.player.alive && world.crashPos) particles.spawnShipFirePlume(world.crashPos, 1.45);
      }
      particles.update(simDt);

      if (isPlaying && !world.player.alive && !crashModalShown && world.crashTimerSec >= 1.6) {
        crashModalShown = true;
        sortiesEndedCount += 1;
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
        const chBonus = metaRepo.settleChallenges(breakdown);
        lastSettledSortieId = breakdown.sortieId;
        lastSettledPayout = settled.credited + chBonus.bonusCredits;
        syncHangarFromRepo();
        const rEl = document.getElementById('crash-reason-badge');
        const sEl = document.getElementById('db-score');
        const pEl = document.getElementById('db-payout');
        const hEl = document.getElementById('db-hits');
        const tEl = document.getElementById('db-time');
        if (rEl) rEl.textContent = world.crashReason ?? 'AIRCRAFT LOST';
        if (sEl) sEl.textContent = `${breakdown.totalScore} (${breakdown.rank})`;
        if (pEl) pEl.textContent = `+${lastSettledPayout} CR`;
        if (hEl) hEl.textContent = `${breakdown.kills + breakdown.surfaceStrikes} / ${Math.round(breakdown.accuracyRatio * 100)}%`;
        if (tEl) tEl.textContent = `${Math.floor(world.airborneSec)}s / ${world.maxGLoad.toFixed(1)}G`;
        crashModal?.classList.remove('hidden');
      }

      if (isPlaying && world.missionComplete && !victoryModalShown) {
        victoryModalShown = true;
        sortiesEndedCount += 1;
        hudChrome?.classList.add('hidden');
        skipDepartureBtn?.classList.add('hidden');
        syncTutorialUi();
        if (activeCareerLevel) {
          const lvl = activeCareerLevel;
          if (lvl.departureKind) careerRepo.markDepartureSeen(lvl.stageId);
          const stars = world.computeCareerStars();
          const score = Math.max(world.score, stars * 400 + Math.round(world.player.health * 8));
          const res = careerRepo.recordLevelCompletion({
            levelId: lvl.id,
            score,
            elapsedSec: world.airborneSec,
            stars,
          });
          if (res.rewardCredits > 0) metaRepo.grantCareerReward(lvl.id, res.rewardCredits);
          syncHangarFromRepo();
          syncCareerButton();
          if (lvl.levelNumber === 60) {
            audio.playUnlockChime();
            const csEl = document.getElementById('ccomp-stars');
            const csumEl = document.getElementById('ccomp-summary');
            if (csEl) csEl.textContent = `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;
            if (csumEl) {
              csumEl.textContent = `All 6 stages & 60 levels cleared! You defeated S-06 APEX SOVEREIGN and earned ${careerRepo.getTotalStars()}/180 Career stars. Pilot Rank: Apex Legend.`;
            }
            careerCompleteModal?.classList.remove('hidden');
          } else {
            if (res.unlockedNextStageId || res.newRankName) audio.playUnlockChime();
            else audio.playUiConfirm();
            const hd = document.getElementById('cres-heading');
            const st = document.getElementById('cres-stars');
            const bg = document.getElementById('cres-level-badge');
            const rec = document.getElementById('cres-record-badge');
            const ul = document.getElementById('cres-unlock');
            const ob = document.getElementById('cres-obj');
            const sc = document.getElementById('cres-score');
            const rw = document.getElementById('cres-reward');
            const rws = document.getElementById('cres-reward-sub');
            const tm = document.getElementById('cres-time');
            const rk = document.getElementById('cres-rank');
            if (hd) hd.textContent = lvl.boss ? `BOSS DEFEATED: ${lvl.boss.name}` : 'LEVEL CLEARED';
            if (st) st.textContent = `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`;
            if (bg) bg.textContent = `STAGE ${lvl.stageNumber} · LV ${lvl.levelNumber}`;
            if (rec) rec.classList.toggle('hidden', !res.isNewBest);
            const notes: string[] = [];
            if (res.unlockedNextStageId) notes.push(`✓ UNLOCKED: ${getCareerStage(res.unlockedNextStageId).name.toUpperCase()}`);
            if (res.newRankName) notes.push(`✓ RANK UP: ${res.newRankName.toUpperCase()}`);
            if (ul) { ul.textContent = notes.join(' · '); ul.classList.toggle('hidden', notes.length === 0); }
            if (ob) ob.textContent = lvl.objectiveText;
            if (sc) sc.textContent = `${res.score} / ${careerRepo.snapshot.levelBests[lvl.id] ?? res.score}`;
            if (rw) rw.textContent = res.rewardCredits > 0 ? `+${res.rewardCredits} CR` : '0 CR';
            if (rws) rws.textContent = res.duplicateRewardBlocked ? 'Replay (no duplicate payout)' : 'First-time reward';
            if (tm) tm.textContent = `${Math.floor(world.airborneSec)}s / ${Math.round(world.player.health)}%`;
            if (rk) rk.textContent = careerRepo.getPilotRank().name;
            careerResultModal?.classList.remove('hidden');
          }
        } else {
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
        const chBonus = metaRepo.settleChallenges(breakdown);
        lastSettledSortieId = breakdown.sortieId;
        lastSettledPayout = settled.credited + chBonus.bonusCredits;
        syncHangarFromRepo();
        renderMissionPills();
        const stEl = document.getElementById('vic-stars');
        const rkEl = document.getElementById('vic-rank');
        const recEl = document.getElementById('vic-record-badge');
        const ulEl = document.getElementById('vic-unlock');
        const tiEl = document.getElementById('vic-title');
        const scEl = document.getElementById('vic-score');
        const pyEl = document.getElementById('vic-payout');
        const pySubEl = document.getElementById('vic-payout-sub');
        const acEl = document.getElementById('vic-acc');
        const hpEl = document.getElementById('vic-hp');
        if (stEl) stEl.textContent = `${'★'.repeat(breakdown.stars)}${'☆'.repeat(3 - breakdown.stars)}`;
        if (rkEl) rkEl.textContent = `RANK ${breakdown.rank}`;
        if (recEl) recEl.classList.toggle('hidden', !settled.isNewBest);
        if (ulEl) {
          const notes: string[] = [];
          if (settled.unlockedMissionId) {
            const unlockedSpec = getMissionSpec(settled.unlockedMissionId as MissionId);
            notes.push(`✓ UNLOCKED: ${unlockedSpec.code} ${unlockedSpec.title}`);
          }
          if (chBonus.completedTitles.length > 0) {
            notes.push(`✓ CHALLENGE +${chBonus.bonusCredits} CR: ${chBonus.completedTitles.join(', ')}`);
          }
          ulEl.textContent = notes.join(' · ');
          ulEl.classList.toggle('hidden', notes.length === 0);
        }
        if (settled.unlockedMissionId || chBonus.bonusCredits > 0) audio.playUnlockChime();
        else audio.playUiConfirm();
        if (tiEl) tiEl.textContent = `${active.mission.title} CLEARED`;
        if (scEl) scEl.textContent = `${breakdown.totalScore} / ${metaRepo.snapshot.personalBests[active.mission.id] ?? breakdown.totalScore}`;
        if (pyEl) pyEl.textContent = `+${lastSettledPayout} CR`;
        if (pySubEl) {
          pySubEl.textContent = chBonus.bonusCredits > 0
            ? `Sortie +${settled.credited} · Challenges +${chBonus.bonusCredits}`
            : `Sortie payout`;
        }
        if (acEl) acEl.textContent = `${breakdown.kills + breakdown.surfaceStrikes} / ${Math.round(breakdown.accuracyRatio * 100)}%`;
        if (hpEl) hpEl.textContent = `${Math.floor(world.airborneSec)}s / ${Math.round(world.player.health)}%`;
        if (vicAdBonusBtn) {
          const canAd = shouldShowRewardedAdButton(platform.target, platform.environment);
          vicAdBonusBtn.classList.toggle('hidden', !canAd);
          vicAdBonusBtn.style.display = canAd ? 'block' : 'none';
          vicAdBonusBtn.disabled = false;
          vicAdBonusBtn.textContent = `DOUBLE PAYOUT (+${settled.credited} CR AD)`;
        }
        victoryModal?.classList.remove('hidden');
        }
      }
    }

    const remoteEntities = isPlaying && shardLoopbackActive ? active.predictor.sampleRemoteEntities(world.simTimeSec) : undefined;
    const renderAlpha = world.interpolationAlpha;
    const snapshot = world.createRenderSnapshot(renderAlpha, remoteEntities);
    const renderGroundTargets = world.getInterpolatedGroundTargets(renderAlpha);
    const renderTracers = world.getInterpolatedTracers(renderAlpha);
    if (!isPaused && !adPaused && !loadingSortie && !tutPaused && !(!isPlaying && reducedMotion)) {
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
    if (playerSnap && isPlaying && !isPaused && !adPaused && !tutPaused) {
      const topWarn = world.activeWarnings[0]?.code ?? null;
      audio.update(
        world.player.alive && !world.missionComplete ? playerSnap.throttle : 0,
        world.player.alive && !world.missionComplete && playerSnap.vfx.afterburner,
        playerSnap.vfx.mach,
        world.player.alive && !world.missionComplete ? topWarn : null,
        clampedFrameDt,
      );
    }

    let lockedTargetPos: [number, number, number] | null = null;
    if (world.lockedTargetId) {
      const aiT = snapshot.entities.find((e, idx) => idx > 0 && e.id === world.lockedTargetId && e.alive);
      if (aiT) {
        lockedTargetPos = [aiT.positionMeters[0], aiT.positionMeters[1], aiT.positionMeters[2]];
      } else {
        const gtT = renderGroundTargets.find((g) => g.id === world.lockedTargetId && g.alive);
        if (gtT) lockedTargetPos = [gtT.position[0], gtT.position[1] + 12, gtT.position[2]];
      }
    }

    if (!loadingSortie && active.renderer?.contextLost && !recoveringContext) {
      recoveringContext = true;
      const prevBackend = active.renderer.backend;
      active.renderer.dispose();
      const freshCanvas = document.createElement('canvas');
      freshCanvas.id = 'gpu-canvas';
      freshCanvas.width = activeGpuCanvas.width;
      freshCanvas.height = activeGpuCanvas.height;
      activeGpuCanvas.replaceWith(freshCanvas);
      activeGpuCanvas = freshCanvas;
      void createApexRenderer(
        activeGpuCanvas,
        active.terrain.heights,
        active.terrain.size,
        active.terrain.meta,
        active.wfcManifest,
        active.terrainHeightAt,
        prevBackend === 'webgpu' ? { tryWebGpu: async () => null } : undefined,
        active.world.departureSurface,
      ).then((r) => {
        if (r) r.quality = quality;
        active = { ...active, renderer: r };
        recoveringContext = false;
      });
    }

    if (!loadingSortie && active.renderer) {
      // Stage 4 Carrier Zone keeps the Carrier Strike Group visible; Lv 31 places the carrier deck under the jet!
      const renderTargetsForGpu = activeCareerLevel?.stageNumber === 4 && renderGroundTargets.length === 0
        ? (activeCareerLevel.departureKind === 'carrier-deck' ? STAGE_4_DEPARTURE_CARRIER_FLEET : STAGE_SCENIC_CARRIER_FLEET)
        : renderGroundTargets;
      let effCamMode: CameraViewMode = cameraMode;
      let effCrashPos = world.crashPos;
      let effCrashTimer = world.crashTimerSec;
      if (IS_TEST_UNLOCK_BUILD && qaObserveTargetId) {
        const obs = renderTargetsForGpu.find((g) => g.id === qaObserveTargetId);
        if (obs) {
          qaObserveAngleSec += clampedFrameDt;
          effCamMode = 'crash';
          effCrashPos = [obs.position[0], obs.position[1] + 8, obs.position[2]];
          effCrashTimer = qaObserveAngleSec * 0.6;
        }
      }
      active.renderer.render(
        snapshot, active.terrain.meta, vortexPools,
        {
          gates: world.gates,
          groundTargets: renderTargetsForGpu,
          tracers: renderTracers,
          particles,
          cameraMode: effCamMode,
          screenShake: reducedMotion ? 0 : world.screenShake,
          liveryIndex: hangar.liveryIndex,
          aircraftIndex: hangar.aircraftIndex,
          lockedTargetPos,
          crashPos: effCrashPos,
          crashTimerSec: effCrashTimer,
          ammoMissiles: world.ammoMissiles,
          ammoAgm: world.ammoAgm,
          stageStyleId: activeCareerLevel ? activeCareerLevel.stageNumber : 0,
          showcaseCamera: !isPlaying && world.showcaseMode ? world.getHomeShowcaseCamera() : null,
          sampleObstacleFloor: !isPlaying && world.showcaseMode ? (x, z) => world.sampleObstacleFloor(x, z) : undefined,
        },
        activeGpuCanvas.width, activeGpuCanvas.height,
      );
    }

    if (loadingSortie || (IS_TEST_UNLOCK_BUILD && qaObserveHideHud)) {
      if (IS_TEST_UNLOCK_BUILD && qaObserveHideHud) hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
      requestAnimationFrame(frame);
      return;
    }
    const obj = world.getMissionObjective();
    const netStats = active.loopback.getStats();
    const depStatus = isPlaying && !isPaused && world.player.alive && !world.missionComplete
      ? world.getDepartureStatus(inputMode === 'touch')
      : null;
    const canSkipDep = Boolean(depStatus && activeCareerLevel && careerRepo.hasSeenDeparture(activeCareerLevel.stageId) && (!world.departureLiftoff || world.player.aglMeters < 35));
    skipDepartureBtn?.classList.toggle('hidden', !canSkipDep);
    if (depStatus && activeCareerLevel && depStatus.progress >= 0.98) {
      careerRepo.markDepartureSeen(activeCareerLevel.stageId);
    }

    renderHudOverlay(hudCtx, hudCanvas.width, hudCanvas.height, snapshot, {
      backend: active.renderer ? active.renderer.backend : 'canvas2d-fallback',
      terrainMeta: active.terrain.meta,
      wfcManifest: active.wfcManifest,
      fps: smoothedFps,
      quality,
      bakeMode: active.terrainSource,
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
      blackoutFactor: world.player.blackoutFactor,
      redoutFactor: world.player.redoutFactor,
      activeWarnings: world.activeWarnings,
      cameraMode,
      isCrashed: !world.player.alive || world.missionComplete,
      missionLabel: activeCareerLevel ? `S${activeCareerLevel.stageNumber}-L${activeCareerLevel.levelNumber}` : active.mission.code,
      objectiveText: `${obj.label} ${obj.done}/${obj.total}`,
      rttMs: shardLoopbackActive ? netStats.rttMs : 0,
      packetsRx: shardLoopbackActive ? netStats.packetsReceived : 0,
      handoffs: shardLoopbackActive ? active.shardServer.handoffCount : 0,
      muted: audio.muted,
      reducedMotion,
      uiTextScale: uiTextSize === 'large' ? 1.15 : 1,
      openingCueText: isPlaying && tutToastTimerSec <= 0 && world.airborneSec < 4.5 && world.player.alive && !world.missionComplete && !depStatus && !activeCareerLevel?.boss
        ? (activeCareerLevel ? `LV ${activeCareerLevel.levelNumber}: ${activeCareerLevel.objectiveText}` : `${active.mission.code}: ${active.mission.brief}`)
        : undefined,
      careerTimerSec: activeCareerLevel ? world.timeRemainingSec : null,
      checkpointText: world.checkpointBannerTimerSec > 0 ? world.checkpointBannerText : undefined,
      bossHud: activeCareerLevel ? world.getBossStatus() : null,
      departureHud: depStatus && tutToastTimerSec <= 0 ? { progress: depStatus.progress, stageLabel: depStatus.stageLabel, prompt: depStatus.prompt } : null,
      showDebug,
      isPlaying,
      gates: world.gates,
      groundTargets: renderGroundTargets,
      tutorialOverlay: readTutorialOverlay(),
      projectWorld: (pos) => active.renderer ? active.renderer.projectWorld(pos, hudCanvas.width, hudCanvas.height) : { x: 0, y: 0, visible: false },
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Initialize optional Vercel Web Analytics only when explicitly enabled for Vercel-hosted builds.
void maybeInitVercelAnalytics();

void boot();
