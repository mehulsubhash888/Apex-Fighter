import type { Vec3Tuple } from '../../shared/StateSnapshot';
import { createSeededRng, type SeededRng } from '../math/prng';
import { clamp, quatNormalizeInPlace, type MutableQuat, type MutableVec3 } from '../math/quat';

export type ShowcaseRouteId = 'ocean-carrier' | 'mountain-pass' | 'islands-clouds' | 'wide-scenic';

export type ShowcaseCameraShotKind =
  | 'rear-tracking'
  | 'side-tracking'
  | 'wide-scenic'
  | 'flyby'
  | 'distant-scenic';

export interface ShowcaseWaypoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly speedMps: number;
  readonly preferredShot: ShowcaseCameraShotKind;
}

export interface ShowcaseCameraDirective {
  readonly shot: ShowcaseCameraShotKind;
  readonly shotSeq: number;
  readonly cutBlend: boolean;
  readonly routeId: ShowcaseRouteId;
  readonly localOffset: Vec3Tuple;
  readonly anchorWorldPos: Vec3Tuple | null;
  readonly focusWorldPos: Vec3Tuple | null;
  readonly lookAheadMeters: number;
  readonly fovDeg: number;
  readonly reducedMotion: boolean;
}

export interface ShowcaseClearanceConfig {
  readonly terrainClearanceMeters: number;
  readonly obstacleClearanceMeters: number;
  readonly cameraClearanceMeters: number;
  readonly wingProbeHalfSpanMeters: number;
  readonly maxBankRad: number;
  readonly maxPitchRad: number;
  readonly minShotDurationSec: number;
  readonly maxShotDurationSec: number;
}

export const DEFAULT_SHOWCASE_CONFIG: ShowcaseClearanceConfig = {
  terrainClearanceMeters: 118,
  obstacleClearanceMeters: 132,
  cameraClearanceMeters: 30,
  wingProbeHalfSpanMeters: 24,
  maxBankRad: 0.56, // ~32 deg graceful airshow bank
  maxPitchRad: 0.34, // ~19.5 deg calm climb/descent
  minShotDurationSec: 5.5,
  maxShotDurationSec: 7.8,
};

interface CachedRouteSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  yawRad: number;
  curvatureRadPerMeter: number;
  speedMps: number;
  preferredShot: ShowcaseCameraShotKind;
  arcLen: number;
}

interface RouteDefinition {
  readonly id: ShowcaseRouteId;
  readonly entryHub: 'S' | 'N';
  readonly exitHub: 'S' | 'N';
  readonly entryTangent: Vec3Tuple;
  readonly exitTangent: Vec3Tuple;
  readonly waypoints: readonly ShowcaseWaypoint[];
}

interface CompiledRoute {
  readonly id: ShowcaseRouteId;
  readonly entryHub: 'S' | 'N';
  readonly exitHub: 'S' | 'N';
  readonly samples: readonly CachedRouteSample[];
  readonly totalLength: number;
}

export interface HomeShowcaseStepOutput {
  readonly position: MutableVec3;
  readonly velocity: MutableVec3;
  readonly orientation: MutableQuat;
  readonly bankRad: number;
  readonly pitchRad: number;
  readonly speedMps: number;
  readonly floorHere: number;
  readonly routeId: ShowcaseRouteId;
  readonly shot: ShowcaseCameraShotKind;
  readonly afterburner: boolean;
  readonly shockIntensity: number;
  readonly vortexIntensity: number;
  readonly camera: ShowcaseCameraDirective;
}

export interface HomeShowcaseDebugState {
  readonly routeId: ShowcaseRouteId;
  readonly routeVisits: number;
  readonly distAlongMeters: number;
  readonly routeLengthMeters: number;
  readonly shot: ShowcaseCameraShotKind;
  readonly shotSeq: number;
  readonly reducedMotion: boolean;
  readonly clearanceLiftMeters: number;
  readonly fallbackActive: boolean;
  readonly routeHistory: readonly ShowcaseRouteId[];
  readonly availableRoutes: readonly ShowcaseRouteId[];
}

export interface HomeShowcaseInit {
  readonly biome: 'ocean' | 'canyon';
  readonly seed: number;
  readonly sampleFloor: (x: number, z: number) => number;
  readonly getCarrierPos?: (() => Vec3Tuple | null) | undefined;
  readonly config?: Partial<ShowcaseClearanceConfig> | undefined;
}

function wrapAngleRad(delta: number): number {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Hand-authored route sets verified directly against terrain-ocean.bin and terrain-canyon.bin
 * (4096x4096 m, x/z in [-2048, +2048]). Both hubs share exact positions & unit tangents so
 * every route connection is C1 continuous with level wings (zero tight circles or reversals).
 */
function buildRouteDefinitions(biome: 'ocean' | 'canyon'): readonly RouteDefinition[] {
  if (biome === 'ocean') {
    const hubS: Vec3Tuple = [-40, 265, 1180];
    const dirN: Vec3Tuple = [0, 0, -1];
    const hubN: Vec3Tuple = [180, 420, -1020];
    const dirS: Vec3Tuple = [0, 0, 1];
    return [
      {
        id: 'ocean-carrier',
        entryHub: 'S',
        exitHub: 'N',
        entryTangent: dirN,
        exitTangent: dirS,
        waypoints: [
          { x: hubS[0], y: hubS[1], z: hubS[2], speedMps: 132, preferredShot: 'rear-tracking' },
          { x: hubS[0], y: 256, z: 960, speedMps: 130, preferredShot: 'rear-tracking' },
          { x: 18, y: 242, z: 720, speedMps: 128, preferredShot: 'rear-tracking' },
          { x: 175, y: 215, z: 240, speedMps: 122, preferredShot: 'wide-scenic' },
          { x: 220, y: 205, z: -220, speedMps: 118, preferredShot: 'flyby' },
          { x: 470, y: 255, z: -690, speedMps: 126, preferredShot: 'side-tracking' },
          { x: 840, y: 375, z: -1200, speedMps: 132, preferredShot: 'wide-scenic' },
          { x: 640, y: 440, z: -1580, speedMps: 130, preferredShot: 'distant-scenic' },
          { x: 240, y: 432, z: -1480, speedMps: 128, preferredShot: 'rear-tracking' },
          { x: hubN[0], y: 424, z: -1220, speedMps: 130, preferredShot: 'rear-tracking' },
          { x: hubN[0], y: hubN[1], z: hubN[2], speedMps: 132, preferredShot: 'rear-tracking' },
        ],
      },
      {
        id: 'mountain-pass',
        entryHub: 'N',
        exitHub: 'S',
        entryTangent: dirS,
        exitTangent: dirN,
        waypoints: [
          { x: hubN[0], y: hubN[1], z: hubN[2], speedMps: 132, preferredShot: 'rear-tracking' },
          { x: hubN[0], y: 412, z: -820, speedMps: 130, preferredShot: 'rear-tracking' },
          { x: 420, y: 392, z: -560, speedMps: 130, preferredShot: 'side-tracking' },
          { x: 820, y: 365, z: -300, speedMps: 126, preferredShot: 'wide-scenic' },
          { x: 1020, y: 350, z: 60, speedMps: 126, preferredShot: 'flyby' },
          { x: 1120, y: 390, z: 620, speedMps: 132, preferredShot: 'distant-scenic' },
          { x: 780, y: 362, z: 1220, speedMps: 132, preferredShot: 'wide-scenic' },
          { x: 290, y: 318, z: 1520, speedMps: 128, preferredShot: 'side-tracking' },
          { x: hubS[0], y: 280, z: 1380, speedMps: 130, preferredShot: 'rear-tracking' },
          { x: hubS[0], y: hubS[1], z: hubS[2], speedMps: 132, preferredShot: 'rear-tracking' },
        ],
      },
      {
        id: 'islands-clouds',
        entryHub: 'S',
        exitHub: 'N',
        entryTangent: dirN,
        exitTangent: dirS,
        waypoints: [
          { x: hubS[0], y: hubS[1], z: hubS[2], speedMps: 132, preferredShot: 'rear-tracking' },
          { x: hubS[0], y: 274, z: 960, speedMps: 131, preferredShot: 'rear-tracking' },
          { x: -300, y: 292, z: 680, speedMps: 130, preferredShot: 'side-tracking' },
          { x: -780, y: 325, z: 140, speedMps: 128, preferredShot: 'wide-scenic' },
          { x: -1020, y: 455, z: -600, speedMps: 134, preferredShot: 'flyby' },
          { x: -820, y: 650, z: -1320, speedMps: 140, preferredShot: 'distant-scenic' },
          { x: -320, y: 685, z: -1620, speedMps: 138, preferredShot: 'wide-scenic' },
          { x: 140, y: 540, z: -1460, speedMps: 134, preferredShot: 'side-tracking' },
          { x: hubN[0], y: 450, z: -1220, speedMps: 132, preferredShot: 'rear-tracking' },
          { x: hubN[0], y: hubN[1], z: hubN[2], speedMps: 132, preferredShot: 'rear-tracking' },
        ],
      },
      {
        id: 'wide-scenic',
        entryHub: 'N',
        exitHub: 'S',
        entryTangent: dirS,
        exitTangent: dirN,
        waypoints: [
          { x: hubN[0], y: hubN[1], z: hubN[2], speedMps: 132, preferredShot: 'rear-tracking' },
          { x: hubN[0], y: 440, z: -820, speedMps: 134, preferredShot: 'rear-tracking' },
          { x: -140, y: 485, z: -480, speedMps: 142, preferredShot: 'distant-scenic' },
          { x: -520, y: 515, z: 60, speedMps: 144, preferredShot: 'wide-scenic' },
          { x: -760, y: 455, z: 780, speedMps: 140, preferredShot: 'side-tracking' },
          { x: -620, y: 375, z: 1420, speedMps: 134, preferredShot: 'distant-scenic' },
          { x: -240, y: 308, z: 1520, speedMps: 132, preferredShot: 'wide-scenic' },
          { x: hubS[0], y: 278, z: 1380, speedMps: 132, preferredShot: 'rear-tracking' },
          { x: hubS[0], y: hubS[1], z: hubS[2], speedMps: 132, preferredShot: 'rear-tracking' },
        ],
      },
    ];
  }

  // Canyon biome: central valley floor (~96-258 m) flanked by 850-1231 m walls.
  const hubS: Vec3Tuple = [0, 390, 1180];
  const dirN: Vec3Tuple = [0, 0, -1];
  const hubN: Vec3Tuple = [20, 560, -1180];
  const dirS: Vec3Tuple = [0, 0, 1];
  return [
    {
      id: 'ocean-carrier', // Valley floor run (same graph ID slot for clean shared tests/UI)
      entryHub: 'S',
      exitHub: 'N',
      entryTangent: dirN,
      exitTangent: dirS,
      waypoints: [
        { x: hubS[0], y: hubS[1], z: hubS[2], speedMps: 136, preferredShot: 'rear-tracking' },
        { x: hubS[0], y: 345, z: 960, speedMps: 136, preferredShot: 'rear-tracking' },
        { x: 25, y: 332, z: 540, speedMps: 136, preferredShot: 'rear-tracking' },
        { x: -20, y: 300, z: -120, speedMps: 134, preferredShot: 'wide-scenic' },
        { x: 10, y: 305, z: -780, speedMps: 136, preferredShot: 'flyby' },
        { x: 260, y: 520, z: -1320, speedMps: 140, preferredShot: 'side-tracking' },
        { x: 540, y: 740, z: -1620, speedMps: 138, preferredShot: 'distant-scenic' },
        { x: 360, y: 720, z: -1820, speedMps: 136, preferredShot: 'wide-scenic' },
        { x: 100, y: 600, z: -1660, speedMps: 136, preferredShot: 'wide-scenic' },
        { x: hubN[0], y: 490, z: -1380, speedMps: 136, preferredShot: 'rear-tracking' },
        { x: hubN[0], y: hubN[1], z: hubN[2], speedMps: 136, preferredShot: 'rear-tracking' },
      ],
    },
    {
      id: 'mountain-pass',
      entryHub: 'N',
      exitHub: 'S',
      entryTangent: dirS,
      exitTangent: dirN,
      waypoints: [
        { x: hubN[0], y: hubN[1], z: hubN[2], speedMps: 136, preferredShot: 'rear-tracking' },
        { x: hubN[0], y: 520, z: -940, speedMps: 136, preferredShot: 'rear-tracking' },
        { x: 420, y: 680, z: -640, speedMps: 138, preferredShot: 'side-tracking' },
        { x: 760, y: 900, z: -160, speedMps: 140, preferredShot: 'wide-scenic' },
        { x: 690, y: 1040, z: 460, speedMps: 138, preferredShot: 'distant-scenic' },
        { x: 520, y: 840, z: 1080, speedMps: 136, preferredShot: 'side-tracking' },
        { x: 300, y: 580, z: 1580, speedMps: 136, preferredShot: 'wide-scenic' },
        { x: hubS[0], y: 420, z: 1460, speedMps: 134, preferredShot: 'rear-tracking' },
        { x: hubS[0], y: hubS[1], z: hubS[2], speedMps: 136, preferredShot: 'rear-tracking' },
      ],
    },
    {
      id: 'islands-clouds',
      entryHub: 'S',
      exitHub: 'N',
      entryTangent: dirN,
      exitTangent: dirS,
      waypoints: [
        { x: hubS[0], y: hubS[1], z: hubS[2], speedMps: 136, preferredShot: 'rear-tracking' },
        { x: hubS[0], y: 420, z: 960, speedMps: 136, preferredShot: 'rear-tracking' },
        { x: -320, y: 640, z: 680, speedMps: 140, preferredShot: 'side-tracking' },
        { x: -720, y: 980, z: 160, speedMps: 142, preferredShot: 'distant-scenic' },
        { x: -740, y: 1060, z: -560, speedMps: 140, preferredShot: 'wide-scenic' },
        { x: -460, y: 900, z: -1320, speedMps: 138, preferredShot: 'flyby' },
        { x: -160, y: 680, z: -1660, speedMps: 136, preferredShot: 'distant-scenic' },
        { x: hubN[0], y: 520, z: -1440, speedMps: 136, preferredShot: 'rear-tracking' },
        { x: hubN[0], y: hubN[1], z: hubN[2], speedMps: 136, preferredShot: 'rear-tracking' },
      ],
    },
    {
      id: 'wide-scenic',
      entryHub: 'N',
      exitHub: 'S',
      entryTangent: dirS,
      exitTangent: dirN,
      waypoints: [
        { x: hubN[0], y: hubN[1], z: hubN[2], speedMps: 136, preferredShot: 'rear-tracking' },
        { x: hubN[0], y: 510, z: -940, speedMps: 140, preferredShot: 'rear-tracking' },
        { x: -40, y: 680, z: -620, speedMps: 146, preferredShot: 'distant-scenic' },
        { x: -90, y: 920, z: 40, speedMps: 148, preferredShot: 'wide-scenic' },
        { x: 180, y: 880, z: 820, speedMps: 144, preferredShot: 'side-tracking' },
        { x: 420, y: 640, z: 1480, speedMps: 138, preferredShot: 'distant-scenic' },
        { x: 160, y: 460, z: 1620, speedMps: 136, preferredShot: 'wide-scenic' },
        { x: hubS[0], y: 390, z: 1420, speedMps: 136, preferredShot: 'rear-tracking' },
        { x: hubS[0], y: hubS[1], z: hubS[2], speedMps: 136, preferredShot: 'rear-tracking' },
      ],
    },
  ];
}

function sampleFootprintFloor(
  x: number,
  z: number,
  sampleFloor: (x: number, z: number) => number,
  halfSpan: number,
): number {
  let maxF = sampleFloor(x, z);
  const f1 = sampleFloor(x + halfSpan, z);
  const f2 = sampleFloor(x - halfSpan, z);
  const f3 = sampleFloor(x, z + halfSpan);
  const f4 = sampleFloor(x, z - halfSpan);
  if (f1 > maxF) maxF = f1;
  if (f2 > maxF) maxF = f2;
  if (f3 > maxF) maxF = f3;
  if (f4 > maxF) maxF = f4;
  return maxF;
}

function compileRoute(
  def: RouteDefinition,
  sampleFloor: (x: number, z: number) => number,
  cfg: ShowcaseClearanceConfig,
): CompiledRoute {
  const wp = def.waypoints;
  const n = wp.length;
  const first = wp[0]!;
  const last = wp[n - 1]!;
  const guideDist = 340;
  // Phantom endpoints aligned straight with entry/exit hub tangents keep joins C1 smooth & wings level.
  const pts: ShowcaseWaypoint[] = [
    {
      x: first.x - def.entryTangent[0] * guideDist,
      y: first.y - def.entryTangent[1] * guideDist,
      z: first.z - def.entryTangent[2] * guideDist,
      speedMps: first.speedMps,
      preferredShot: first.preferredShot,
    },
    ...wp,
    {
      x: last.x + def.exitTangent[0] * guideDist,
      y: last.y + def.exitTangent[1] * guideDist,
      z: last.z + def.exitTangent[2] * guideDist,
      speedMps: last.speedMps,
      preferredShot: last.preferredShot,
    },
  ];

  const subStepsPerSeg = 24;
  const raw: CachedRouteSample[] = [];
  let arc = 0;

  for (let seg = 1; seg <= n - 1; seg++) {
    const p0 = pts[seg - 1]!;
    const p1 = pts[seg]!;
    const p2 = pts[seg + 1]!;
    const p3 = pts[seg + 2]!;
    const count = seg === n - 1 ? subStepsPerSeg + 1 : subStepsPerSeg;
    for (let s = 0; s < count; s++) {
      const t = s / subStepsPerSeg;
      const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
      const y = catmullRom(p0.y, p1.y, p2.y, p3.y, t);
      const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
      const speedMps = p1.speedMps + (p2.speedMps - p1.speedMps) * t;
      const preferredShot = t < 0.5 ? p1.preferredShot : p2.preferredShot;
      const prev = raw[raw.length - 1];
      if (prev) {
        arc += Math.hypot(x - prev.x, y - prev.y, z - prev.z);
      }
      const floor = sampleFootprintFloor(x, z, sampleFloor, cfg.wingProbeHalfSpanMeters);
      raw.push({
        x,
        y: Math.max(y, floor + cfg.terrainClearanceMeters),
        z,
        tx: 0,
        ty: 0,
        tz: -1,
        yawRad: 0,
        curvatureRadPerMeter: 0,
        speedMps,
        preferredShot,
        arcLen: arc,
      });
    }
  }

  // Forward + backward climb-slope smoothing so hills & islands trigger gradual early climbs.
  const maxSlope = 0.24; // ~13.5 deg gentle pre-planned climb
  for (let i = 1; i < raw.length; i++) {
    const prev = raw[i - 1]!;
    const cur = raw[i]!;
    const ds = Math.max(1, Math.hypot(cur.x - prev.x, cur.z - prev.z));
    if (cur.y > prev.y + ds * maxSlope) {
      // keep cur elevated; backward pass raises earlier points to climb ahead of time
    }
  }
  for (let i = raw.length - 2; i >= 0; i--) {
    const cur = raw[i]!;
    const next = raw[i + 1]!;
    const ds = Math.max(1, Math.hypot(next.x - cur.x, next.z - cur.z));
    const reqY = next.y - ds * maxSlope;
    if (reqY > cur.y) cur.y = reqY;
  }
  for (let i = 1; i < raw.length; i++) {
    const prev = raw[i - 1]!;
    const cur = raw[i]!;
    const ds = Math.max(1, Math.hypot(cur.x - prev.x, cur.z - prev.z));
    const reqY = prev.y - ds * maxSlope;
    if (reqY > cur.y) cur.y = reqY;
  }
  // Keep hub endpoint heights exact after smoothing (hub heights already exceed open sea/valley floor).
  if (raw[0]) raw[0].y = Math.max(first.y, raw[0].y);
  const lastRaw = raw[raw.length - 1];
  if (lastRaw) lastRaw.y = Math.max(last.y, lastRaw.y);

  // Recompute true 3D arc length, tangent, yaw, and curvature after vertical smoothing.
  let total = 0;
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i]!;
    if (i > 0) {
      const prev = raw[i - 1]!;
      total += Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
    }
    cur.arcLen = total;
  }
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i]!;
    const prev = raw[Math.max(0, i - 1)]!;
    const next = raw[Math.min(raw.length - 1, i + 1)]!;
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    let dz = next.z - prev.z;
    // Smooth the heading vector slightly across frames so abrupt route obstacles never snap orientation.
    if (i === 0) { dx = def.entryTangent[0]; dy = def.entryTangent[1]; dz = def.entryTangent[2]; }
    else if (i === raw.length - 1) { dx = def.exitTangent[0]; dy = def.exitTangent[1]; dz = def.exitTangent[2]; }
    const len = Math.hypot(dx, dy, dz) || 1;
    cur.tx = dx / len;
    cur.ty = dy / len;
    cur.tz = dz / len;
    cur.yawRad = Math.atan2(-cur.tx, -cur.tz);
  }
  // Lightly blend endpoint tangents over the first/last 5 samples for seamless C1 transitions.
  for (let i = 1; i < Math.min(6, raw.length - 1); i++) {
    const a = 1 - i / 6;
    const cur = raw[i]!;
    const tx = cur.tx * (1 - a) + def.entryTangent[0] * a;
    const tz = cur.tz * (1 - a) + def.entryTangent[2] * a;
    const len = Math.hypot(tx, cur.ty, tz) || 1;
    cur.tx = tx / len; cur.ty /= len; cur.tz = tz / len;
    cur.yawRad = Math.atan2(-cur.tx, -cur.tz);
  }
  for (let i = 1; i < Math.min(6, raw.length - 1); i++) {
    const idx = raw.length - 1 - i;
    const a = 1 - i / 6;
    const cur = raw[idx]!;
    const tx = cur.tx * (1 - a) + def.exitTangent[0] * a;
    const tz = cur.tz * (1 - a) + def.exitTangent[2] * a;
    const len = Math.hypot(tx, cur.ty, tz) || 1;
    cur.tx = tx / len; cur.ty /= len; cur.tz = tz / len;
    cur.yawRad = Math.atan2(-cur.tx, -cur.tz);
  }
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i]!;
    const prev = raw[Math.max(0, i - 2)]!;
    const next = raw[Math.min(raw.length - 1, i + 2)]!;
    const ds = Math.max(1, next.arcLen - prev.arcLen);
    // Zero curvature right at hub joins so wings level smoothly across route transitions.
    const edgeFade = Math.min(1, cur.arcLen / 180, (total - cur.arcLen) / 180);
    cur.curvatureRadPerMeter = (wrapAngleRad(next.yawRad - prev.yawRad) / ds) * clamp(edgeFade, 0, 1);
  }

  return { id: def.id, entryHub: def.entryHub, exitHub: def.exitHub, samples: raw, totalLength: total };
}

function getShotOffset(shot: ShowcaseCameraShotKind, sideSign: 1 | -1, shotProgress: number): Vec3Tuple {
  // Subtle time-varying glide prevents the jet from sitting welded like a statue on screen
  // while keeping the aircraft comfortably framed in the upper band clear of Home title & cards.
  const u = clamp(shotProgress, 0, 1);
  const s = u * u * (3 - 2 * u); // smoothstep [0 -> 1]
  switch (shot) {
    case 'side-tracking':
      // Camera sweeps smoothly fore-to-aft so the jet visibly flies forward past the lens.
      return [sideSign * (21 + Math.sin(u * Math.PI) * 5.0), 3.6 + (1 - s) * 1.4, -9.5 + s * 28.0];
    case 'wide-scenic':
      // Diagonal three-quarter sweep revealing islands/fleet while jet glides across upper frame.
      return [sideSign * (22 + s * 10.0), 8.2 + Math.sin(u * Math.PI) * 2.8, 22 + s * 12.0];
    case 'distant-scenic':
      // Pulls smoothly outward from mid-range so the jet stays clear of title text and visibly crosses sky/ocean.
      return [sideSign * (24 + s * 12.0), 10.0 + s * 4.5, 25 + s * 15.0];
    case 'flyby':
      return [sideSign * 20, 3.8, 12];
    default: // rear-tracking: calm gentle arc across the jet's wake so rear shot never looks locked to one pixel.
      return [sideSign * (-12.5 + s * 25.0), 3.4 + Math.sin(u * Math.PI) * 2.2, 19.5 + Math.sin(u * Math.PI) * 6.5];
  }
}

function getShotFov(shot: ShowcaseCameraShotKind): number {
  switch (shot) {
    case 'distant-scenic': return 54;
    case 'wide-scenic': return 57;
    case 'flyby': return 55;
    case 'side-tracking': return 59;
    default: return 61;
  }
}

export class HomeShowcaseController {
  private readonly biome: 'ocean' | 'canyon';
  private readonly seed: number;
  private readonly cfg: ShowcaseClearanceConfig;
  private readonly getCarrierPos: (() => Vec3Tuple | null) | undefined;
  private readonly routes: readonly CompiledRoute[];
  private readonly routeById = new Map<ShowcaseRouteId, CompiledRoute>();
  private rng: SeededRng;

  private currentRoute!: CompiledRoute;
  private segIdx = 0;
  private distAlong = 0;
  private elapsedSec = 0;
  private routeVisits = 0;
  private readonly visitCounts = new Map<ShowcaseRouteId, number>();
  private readonly history: ShowcaseRouteId[] = [];
  private lastRouteId: ShowcaseRouteId | null = null;

  private smoothBankRad = 0;
  private smoothPitchRad = 0;
  private clearanceLiftY = 0;
  private fallbackActive = false;
  private lastReducedMotion = false;

  private activeShot: ShowcaseCameraShotKind = 'rear-tracking';
  private shotSeq = 1;
  private shotElapsedSec = 0;
  private shotTargetDurationSec = 9.0;
  private shotSideSign: 1 | -1 = 1;
  private pendingCutBlend = true;
  private flybyAnchor: Vec3Tuple | null = null;

  // Preallocated scratch objects for zero-allocation per-frame updates.
  private readonly outPos: MutableVec3 = { x: 0, y: 270, z: 540 };
  private readonly outVel: MutableVec3 = { x: 0, y: 0, z: -130 };
  private readonly outQuat: MutableQuat = { x: 0, y: 0, z: 0, w: 1 };
  private prevX = 0;
  private prevY = 270;
  private prevZ = 540;
  private posePrimed = false;

  constructor(init: HomeShowcaseInit) {
    this.biome = init.biome;
    this.seed = init.seed | 0;
    this.cfg = { ...DEFAULT_SHOWCASE_CONFIG, ...(init.config ?? {}) };
    this.getCarrierPos = init.getCarrierPos;
    const defs = buildRouteDefinitions(init.biome);
    const compiled = defs.map((d) => compileRoute(d, init.sampleFloor, this.cfg));
    // Guarantee exact 0.00 m altitude continuity across all routes sharing Hub S or Hub N.
    for (const hub of ['S', 'N'] as const) {
      let maxHubY = -Infinity;
      for (const r of compiled) {
        if (r.entryHub === hub && r.samples[0]) maxHubY = Math.max(maxHubY, r.samples[0].y);
        const last = r.samples[r.samples.length - 1];
        if (r.exitHub === hub && last) maxHubY = Math.max(maxHubY, last.y);
      }
      if (!Number.isFinite(maxHubY)) continue;
      for (const r of compiled) {
        const s0 = r.samples[0];
        const sLast = r.samples[r.samples.length - 1];
        if (r.entryHub === hub && s0 && s0.y < maxHubY) {
          const boost = maxHubY - s0.y;
          for (let i = 0; i < Math.min(18, r.samples.length); i++) {
            const w = Math.pow(1 - i / 18, 2);
            (r.samples[i] as CachedRouteSample).y += boost * w;
          }
        }
        if (r.exitHub === hub && sLast && sLast.y < maxHubY) {
          const boost = maxHubY - sLast.y;
          for (let i = 0; i < Math.min(18, r.samples.length); i++) {
            const idx = r.samples.length - 1 - i;
            const w = Math.pow(1 - i / 18, 2);
            (r.samples[idx] as CachedRouteSample).y += boost * w;
          }
        }
      }
    }
    // Recompute exact 3D arc length, tangent, and totalLength after hub altitude equalization.
    for (let ri = 0; ri < compiled.length; ri++) {
      const r = compiled[ri]!;
      const samples = r.samples as CachedRouteSample[];
      let acc = 0;
      for (let i = 0; i < samples.length; i++) {
        const cur = samples[i]!;
        if (i > 0) {
          const prev = samples[i - 1]!;
          acc += Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
        }
        cur.arcLen = acc;
      }
      (r as { totalLength: number }).totalLength = acc;
    }
    this.routes = compiled;
    for (const r of this.routes) this.routeById.set(r.id, r);
    this.rng = createSeededRng(this.seed ^ 0x51a7e1);
    this.reset(init.sampleFloor);
  }

  public reset(sampleFloor?: (x: number, z: number) => number): void {
    this.rng = createSeededRng(this.seed ^ 0x51a7e1);
    this.visitCounts.clear();
    this.history.length = 0;
    this.lastRouteId = null;
    this.routeVisits = 0;
    this.elapsedSec = 0;
    this.smoothBankRad = 0;
    this.smoothPitchRad = 0;
    this.clearanceLiftY = 0;
    this.fallbackActive = false;
    this.lastReducedMotion = false;
    this.posePrimed = false;
    this.shotElapsedSec = 0;
    this.shotSeq = 1;
    this.shotSideSign = 1;
    this.pendingCutBlend = true;
    this.flybyAnchor = null;
    // Start on ocean-carrier (Hub S) so load immediately frames the iconic carrier/fleet or sunlit valley!
    const startRoute = this.routeById.get('ocean-carrier') ?? this.routes[0]!;
    this.enterRoute(startRoute, 0);
    // Start at ~12% along ocean-carrier so the very first Home frame already shows the carrier & fleet ahead!
    this.distAlong = Math.min(startRoute.totalLength * 0.24, 520);
    this.segIdx = this.findSegmentIndex(startRoute, this.distAlong);
    this.activeShot = 'rear-tracking';
    this.shotTargetDurationSec = 7.2;
    if (sampleFloor) {
      this.step(0, sampleFloor, false);
    }
  }

  private enterRoute(route: CompiledRoute, startDist: number): void {
    this.currentRoute = route;
    this.distAlong = Math.max(0, startDist);
    this.segIdx = this.findSegmentIndex(route, this.distAlong);
    this.routeVisits += 1;
    this.visitCounts.set(route.id, (this.visitCounts.get(route.id) ?? 0) + 1);
    this.history.push(route.id);
    if (this.history.length > 24) this.history.shift();
    this.lastRouteId = route.id;
  }

  private chooseNextRoute(fromHub: 'S' | 'N'): CompiledRoute {
    const candidates = this.routes.filter((r) => r.entryHub === fromHub);
    if (candidates.length === 0) return this.routes[0]!;
    // Exclude immediate repeat whenever alternatives exist.
    const nonRepeat = candidates.filter((r) => r.id !== this.lastRouteId);
    const pool = nonRepeat.length > 0 ? nonRepeat : candidates;
    // Prefer least-visited routes (seeded tie-break) so all 4 scenic routes rotate naturally without ping-pong.
    let minVisits = Infinity;
    for (const r of pool) {
      const c = this.visitCounts.get(r.id) ?? 0;
      if (c < minVisits) minVisits = c;
    }
    const tied = pool.filter((r) => (this.visitCounts.get(r.id) ?? 0) === minVisits);
    const idx = this.rng.int(tied.length);
    return tied[idx] ?? pool[0]!;
  }

  private findSegmentIndex(route: CompiledRoute, dist: number): number {
    const s = route.samples;
    if (s.length < 2) return 0;
    const clamped = clamp(dist, 0, route.totalLength);
    let lo = 0;
    let hi = s.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((s[mid]?.arcLen ?? 0) <= clamped) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private sampleRouteAt(
    route: CompiledRoute,
    dist: number,
  ): { x: number; y: number; z: number; tx: number; ty: number; tz: number; yaw: number; curv: number; speed: number; shot: ShowcaseCameraShotKind } {
    const samples = route.samples;
    const maxIdx = samples.length - 2;
    if (maxIdx < 0) {
      return { x: 0, y: 300, z: 0, tx: 0, ty: 0, tz: -1, yaw: 0, curv: 0, speed: 125, shot: 'rear-tracking' };
    }
    const d = clamp(dist, 0, route.totalLength);
    let idx = this.segIdx;
    if (idx > maxIdx || (samples[idx]?.arcLen ?? 0) > d) idx = this.findSegmentIndex(route, d);
    while (idx < maxIdx && (samples[idx + 1]?.arcLen ?? Infinity) < d) idx += 1;
    this.segIdx = idx;

    const a = samples[idx]!;
    const b = samples[idx + 1]!;
    const span = Math.max(1e-4, b.arcLen - a.arcLen);
    const t = clamp((d - a.arcLen) / span, 0, 1);

    const tx = a.tx + (b.tx - a.tx) * t;
    const ty = a.ty + (b.ty - a.ty) * t;
    const tz = a.tz + (b.tz - a.tz) * t;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    const yawDiff = wrapAngleRad(b.yawRad - a.yawRad);
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      tx: tx / tLen,
      ty: ty / tLen,
      tz: tz / tLen,
      yaw: a.yawRad + yawDiff * t,
      curv: a.curvatureRadPerMeter + (b.curvatureRadPerMeter - a.curvatureRadPerMeter) * t,
      speed: a.speedMps + (b.speedMps - a.speedMps) * t,
      shot: t < 0.5 ? a.preferredShot : b.preferredShot,
    };
  }

  private getLandmarkFocus(routeId: ShowcaseRouteId): Vec3Tuple | null {
    if (this.biome === 'ocean') {
      switch (routeId) {
        case 'ocean-carrier': {
          const cp = this.getCarrierPos?.();
          return cp ? [cp[0], cp[1] + 24, cp[2]] : [15, 114, -255];
        }
        case 'mountain-pass': return [1400, 260, -400];
        case 'islands-clouds': return [-1200, 175, -650];
        case 'wide-scenic': return [-120, 108, -420];
      }
    }
    switch (routeId) {
      case 'ocean-carrier': return [0, 180, -350];
      case 'mountain-pass': return [1240, 960, 180];
      case 'islands-clouds': return [-1120, 920, 380];
      case 'wide-scenic': return [0, 240, -100];
    }
  }

  private computeSafeFlybyAnchor(
    px: number,
    py: number,
    pz: number,
    tx: number,
    tz: number,
    speed: number,
    sampleFloor: (x: number, z: number) => number,
  ): Vec3Tuple | null {
    const hLen = Math.hypot(tx, tz) || 1;
    const fx = tx / hLen;
    const fz = tz / hLen;
    // Right perpendicular in RH Y-up: (fx, 0, fz) × (0, 1, 0) = (-fz, 0, fx)
    const rx = -fz;
    const rz = fx;
    const leadDist = clamp(speed * 0.92, 96, 132);
    const sideDist = 30 * this.shotSideSign;
    const ax = px + fx * leadDist + rx * sideDist;
    const az = pz + fz * leadDist + rz * sideDist;
    const floorAtAnchor = sampleFootprintFloor(ax, az, sampleFloor, 18);
    // Slightly lower heroic lens keeps islands/ocean behind the jet instead of empty white sky glare.
    const ay = Math.max(py + 3.5, floorAtAnchor + this.cfg.cameraClearanceMeters + 24);
    if (ay - py > 180) return null; // Too steep/blocked for a clean flyby — fall back cleanly.
    return [ax, ay, az];
  }

  private updateCameraDirector(
    preferredShot: ShowcaseCameraShotKind,
    dt: number,
    px: number,
    py: number,
    pz: number,
    tx: number,
    tz: number,
    speed: number,
    sampleFloor: (x: number, z: number) => number,
  ): void {
    this.shotElapsedSec += dt;
    const wantsSwitch =
      this.shotElapsedSec >= this.shotTargetDurationSec ||
      (this.shotElapsedSec >= this.cfg.minShotDurationSec && preferredShot !== this.activeShot);

    if (wantsSwitch) {
      let nextShot: ShowcaseCameraShotKind = preferredShot;
      if (nextShot === this.activeShot) {
        const order: readonly ShowcaseCameraShotKind[] = ['rear-tracking', 'side-tracking', 'wide-scenic', 'distant-scenic', 'flyby'];
        const curIdx = order.indexOf(this.activeShot);
        nextShot = order[(curIdx + 1) % order.length] ?? 'rear-tracking';
      }
      const nextSideSign: 1 | -1 = this.rng.next() < 0.5 ? 1 : -1;
      const sideFlipped = nextSideSign !== this.shotSideSign;
      this.shotSideSign = nextSideSign;
      let nextAnchor: Vec3Tuple | null = null;
      if (nextShot === 'flyby') {
        nextAnchor = this.computeSafeFlybyAnchor(px, py, pz, tx, tz, speed, sampleFloor);
        if (!nextAnchor) {
          nextShot = 'wide-scenic';
        }
      }
      const prevWasFlyby = this.activeShot === 'flyby';
      const nextIsFlyby = nextShot === 'flyby';
      // Deliberate clean cut only when switching to/from flyby or swapping sides (prevents sweeping past empty sky).
      this.pendingCutBlend = prevWasFlyby || nextIsFlyby || sideFlipped;
      this.activeShot = nextShot;
      this.flybyAnchor = nextAnchor;
      this.shotSeq += 1;
      this.shotElapsedSec = 0;
      const span = this.cfg.maxShotDurationSec - this.cfg.minShotDurationSec;
      this.shotTargetDurationSec = nextIsFlyby
        ? 3.4 + this.rng.next() * 0.9
        : this.cfg.minShotDurationSec + this.rng.next() * Math.max(0.5, span);
    } else if (this.activeShot === 'flyby' && this.flybyAnchor) {
      // Abort flyby early once jet has swept cleanly past the planted lens (avoids lingering on empty sky).
      const dx = px - this.flybyAnchor[0];
      const dz = pz - this.flybyAnchor[2];
      const along = dx * tx + dz * tz;
      if (along > 165) {
        this.shotElapsedSec = this.shotTargetDurationSec;
      }
    }
  }

  public step(
    dtSec: number,
    sampleFloor: (x: number, z: number) => number,
    reducedMotion: boolean,
  ): HomeShowcaseStepOutput {
    const dt = clamp(dtSec, 0, 0.1);
    this.lastReducedMotion = reducedMotion;
    if (reducedMotion) {
      // Calm stationary scenic hero frame overlooking carrier/fleet or canyon valley (zero bobbing/cuts).
      // Mark cutBlend & unprimed pose so toggling Reduced Motion OFF snaps cleanly back onto the active route.
      this.pendingCutBlend = true;
      this.posePrimed = false;
      const heroRoute = this.routeById.get('ocean-carrier') ?? this.routes[0]!;
      const heroDist = Math.min(heroRoute.totalLength * 0.24, 520);
      const savedRoute = this.currentRoute;
      const savedSeg = this.segIdx;
      this.segIdx = this.findSegmentIndex(heroRoute, heroDist);
      const s = this.sampleRouteAt(heroRoute, heroDist);
      this.currentRoute = savedRoute;
      this.segIdx = savedSeg;
      const floorHere = sampleFootprintFloor(s.x, s.z, sampleFloor, this.cfg.wingProbeHalfSpanMeters);
      const y = Math.max(s.y, floorHere + this.cfg.obstacleClearanceMeters);
      this.outPos.x = s.x;
      this.outPos.y = y;
      this.outPos.z = s.z;
      this.outVel.x = s.tx * 95;
      this.outVel.y = 0;
      this.outVel.z = s.tz * 95;
      const halfY = s.yaw * 0.5;
      this.outQuat.x = 0;
      this.outQuat.y = Math.sin(halfY);
      this.outQuat.z = 0;
      this.outQuat.w = Math.cos(halfY);
      quatNormalizeInPlace(this.outQuat);
      this.prevX = s.x; this.prevY = y; this.prevZ = s.z;
      return {
        position: this.outPos,
        velocity: this.outVel,
        orientation: this.outQuat,
        bankRad: 0,
        pitchRad: 0,
        speedMps: 95,
        floorHere,
        routeId: heroRoute.id,
        shot: 'rear-tracking',
        afterburner: false,
        shockIntensity: 0.22,
        vortexIntensity: 0,
        camera: {
          shot: 'rear-tracking',
          shotSeq: 0,
          cutBlend: true,
          routeId: heroRoute.id,
          localOffset: [-10.5, 4.2, 23.5],
          anchorWorldPos: null,
          focusWorldPos: this.getLandmarkFocus(heroRoute.id),
          lookAheadMeters: 22,
          fovDeg: 60,
          reducedMotion: true,
        },
      };
    }

    this.elapsedSec += dt;
    const preSample = this.sampleRouteAt(this.currentRoute, this.distAlong);
    this.distAlong += preSample.speed * dt;

    let safetyIter = 0;
    while (this.distAlong >= this.currentRoute.totalLength && safetyIter < 3) {
      this.distAlong -= this.currentRoute.totalLength;
      const nextRoute = this.chooseNextRoute(this.currentRoute.exitHub);
      this.enterRoute(nextRoute, this.distAlong);
      safetyIter += 1;
    }

    const s = this.sampleRouteAt(this.currentRoute, this.distAlong);

    // Swept lookahead clearance check (includes moving carrier, destroyers, rigs, WFC towers, and hills).
    const hLen = Math.hypot(s.tx, s.tz) || 1;
    const fx = s.tx / hLen;
    const fz = s.tz / hLen;
    const rx = -fz;
    const rz = fx;
    let maxAheadFloor = sampleFootprintFloor(s.x, s.z, sampleFloor, this.cfg.wingProbeHalfSpanMeters);
    const probeDists = [100, 220, 360, 520, 680];
    for (let i = 0; i < probeDists.length; i++) {
      const pd = probeDists[i]!;
      const px = s.x + fx * pd;
      const pz = s.z + fz * pd;
      const fC = sampleFloor(px, pz);
      const fL = sampleFloor(px - rx * this.cfg.wingProbeHalfSpanMeters, pz - rz * this.cfg.wingProbeHalfSpanMeters);
      const fR = sampleFloor(px + rx * this.cfg.wingProbeHalfSpanMeters, pz + rz * this.cfg.wingProbeHalfSpanMeters);
      if (fC > maxAheadFloor) maxAheadFloor = fC;
      if (fL > maxAheadFloor) maxAheadFloor = fL;
      if (fR > maxAheadFloor) maxAheadFloor = fR;
    }
    const desiredMinY = maxAheadFloor + this.cfg.obstacleClearanceMeters;
    const targetLift = Math.max(0, desiredMinY - s.y);
    this.fallbackActive = targetLift > 140;
    const liftRate = targetLift > this.clearanceLiftY ? 2.4 : 0.7;
    const liftAlpha = dt > 0 ? 1 - Math.exp(-liftRate * dt) : 1;
    const rawLiftDelta = (targetLift - this.clearanceLiftY) * liftAlpha;
    const maxLiftDelta = dt > 0 ? (rawLiftDelta >= 0 ? 115 : 42) * dt : Math.abs(rawLiftDelta);
    this.clearanceLiftY += clamp(rawLiftDelta, -maxLiftDelta, maxLiftDelta);
    const rawFloorHere = sampleFloor(s.x, s.z);
    // Final floor guard prevents any visible intersection even if obstacle jumped right beneath jet.
    const y = Math.max(s.y + this.clearanceLiftY, rawFloorHere + this.cfg.terrainClearanceMeters * 0.85);

    this.outPos.x = s.x;
    this.outPos.y = y;
    this.outPos.z = s.z;

    // Derive tangent direction smoothly from the interpolated spline + vertical lift rate (zero chord kinks!).
    let dyLift = 0;
    if (this.posePrimed && dt > 1e-4) {
      dyLift = (y - this.prevY) / dt - s.ty * s.speed;
    }
    const vxRaw = s.tx * s.speed;
    const vyRaw = s.ty * s.speed + clamp(dyLift, -85, 85);
    const vzRaw = s.tz * s.speed;
    const vLen = Math.hypot(vxRaw, vyRaw, vzRaw) || 1;
    const vx = (vxRaw / vLen) * s.speed;
    const vy = (vyRaw / vLen) * s.speed;
    const vz = (vzRaw / vLen) * s.speed;
    this.outVel.x = vx;
    this.outVel.y = vy;
    this.outVel.z = vz;
    this.prevX = s.x;
    this.prevY = y;
    this.prevZ = s.z;
    this.posePrimed = true;

    // Derive aircraft attitude purely from path tangent + smoothed curvature bank (RH Y-up).
    const yaw = Math.atan2(-vx, -vz);
    const targetPitch = clamp(Math.atan2(vy, Math.max(1, Math.hypot(vx, vz))), -this.cfg.maxPitchRad, this.cfg.maxPitchRad);
    // Turning RIGHT => dYaw/ds < 0 => bank < 0 drops right wing cleanly in RH Y-up.
    const targetBank = clamp(s.curv * 235, -this.cfg.maxBankRad, this.cfg.maxBankRad);
    const bankAlpha = dt > 0 ? 1 - Math.exp(-3.4 * dt) : 1;
    const pitchAlpha = dt > 0 ? 1 - Math.exp(-3.8 * dt) : 1;
    this.smoothBankRad += (targetBank - this.smoothBankRad) * bankAlpha;
    this.smoothPitchRad += (targetPitch - this.smoothPitchRad) * pitchAlpha;

    const cy = Math.cos(yaw * 0.5); const sy = Math.sin(yaw * 0.5);
    const cp = Math.cos(this.smoothPitchRad * 0.5); const sp = Math.sin(this.smoothPitchRad * 0.5);
    const cr = Math.cos(this.smoothBankRad * 0.5); const sr = Math.sin(this.smoothBankRad * 0.5);
    this.outQuat.x = cy * sp * cr + sy * cp * sr;
    this.outQuat.y = sy * cp * cr - cy * sp * sr;
    this.outQuat.z = cy * cp * sr - sy * sp * cr;
    this.outQuat.w = cy * cp * cr + sy * sp * sr;
    quatNormalizeInPlace(this.outQuat);

    this.updateCameraDirector(s.shot, dt, s.x, y, s.z, s.tx, s.tz, s.speed, sampleFloor);
    const cutNow = this.pendingCutBlend;
    this.pendingCutBlend = false;

    const bankRatio = Math.abs(this.smoothBankRad) / Math.max(0.01, this.cfg.maxBankRad);
    const shotProgress = clamp(this.shotElapsedSec / Math.max(1.0, this.shotTargetDurationSec), 0, 1);
    return {
      position: this.outPos,
      velocity: this.outVel,
      orientation: this.outQuat,
      bankRad: this.smoothBankRad,
      pitchRad: this.smoothPitchRad,
      speedMps: s.speed,
      floorHere: rawFloorHere,
      routeId: this.currentRoute.id,
      shot: this.activeShot,
      afterburner: true,
      shockIntensity: 0.48 + bankRatio * 0.22,
      vortexIntensity: 0.36 + bankRatio * 0.44,
      camera: {
        shot: this.activeShot,
        shotSeq: this.shotSeq,
        cutBlend: cutNow,
        routeId: this.currentRoute.id,
        localOffset: getShotOffset(this.activeShot, this.shotSideSign, shotProgress),
        anchorWorldPos: this.activeShot === 'flyby' ? this.flybyAnchor : null,
        focusWorldPos: this.getLandmarkFocus(this.currentRoute.id),
        lookAheadMeters: this.activeShot === 'rear-tracking' ? 28 : this.activeShot === 'distant-scenic' ? 14 : 18,
        fovDeg: getShotFov(this.activeShot),
        reducedMotion: false,
      },
    };
  }

  public getDebugState(): HomeShowcaseDebugState {
    return {
      routeId: this.currentRoute.id,
      routeVisits: this.routeVisits,
      distAlongMeters: Math.round(this.distAlong * 10) / 10,
      routeLengthMeters: Math.round(this.currentRoute.totalLength * 10) / 10,
      shot: this.activeShot,
      shotSeq: this.shotSeq,
      reducedMotion: this.lastReducedMotion,
      clearanceLiftMeters: Math.round(this.clearanceLiftY * 10) / 10,
      fallbackActive: this.fallbackActive,
      routeHistory: this.history.slice(),
      availableRoutes: this.routes.map((r) => r.id),
    };
  }
}
