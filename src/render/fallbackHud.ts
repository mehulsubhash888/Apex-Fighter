import type { StateSnapshot, Vec3Tuple } from '../../shared/StateSnapshot';
import type { TerrainChunkMeta } from '../../shared/TerrainChunkMeta';
import type { WfcSeedManifest } from '../../shared/WfcSeedManifest';
import { quatNorm, quatToHudAttitudeRad, vec3Length } from '../math/quat';
import { SHARD_CELL_XZ_METERS } from '../net/shardServer';
import { DISPLAY_SPEED_SCALE, GAME_TIME_SCALE } from '../sim/constants';
import type { ActiveWarning, GroundTarget, SkyGate } from '../sim/worldEvents';
import type { ProjectedPoint } from './renderTypes';
import { drawCockpitOverlay } from './cockpitOverlay';
import { HUD_RING_PALETTE } from './hudPalette';
import {
  ALT_TAPE_MAJOR_M,
  ALT_TAPE_MINOR_M,
  drawMovingTape,
  SPEED_TAPE_MAJOR_KPH,
  SPEED_TAPE_MINOR_KPH,
} from './hudTapes';
import {
  drawTutorialCallouts,
  type TutorialOverlayInput,
  type TutorialTargetHint,
} from './tutorialCallouts';

export interface HudRenderMeta {
  readonly backend: 'webgpu' | 'webgl2' | 'canvas2d-fallback';
  readonly terrainMeta: TerrainChunkMeta;
  readonly wfcManifest: WfcSeedManifest;
  readonly fps: number;
  readonly quality: string;
  readonly bakeMode: string;
  readonly score: number;
  readonly hits: number;
  readonly combo: number;
  readonly wave: number;
  readonly ammoMissiles: number;
  readonly ammoAgm: number;
  readonly ammoCannon: number;
  readonly ammoFlares: number;
  readonly aimReloadRatio: number;
  readonly agmReloadRatio: number;
  readonly cannonReloadRatio: number;
  readonly flareReloadRatio: number;
  readonly lockedTargetId: string | null;
  readonly lockStrength: number;
  readonly hitMarker: boolean;
  readonly playerHitTimer: number;
  readonly pullUp: boolean;
  readonly incomingMissile: boolean;
  readonly gLoad: number;
  readonly fuel: number;
  readonly aglMeters: number;
  readonly stallActive: boolean;
  readonly blackoutFactor: number;
  readonly redoutFactor: number;
  readonly activeWarnings: readonly ActiveWarning[];
  readonly cameraMode: string;
  readonly isCrashed: boolean;
  readonly missionLabel: string;
  readonly objectiveText: string;
  readonly rttMs: number;
  readonly packetsRx: number;
  readonly handoffs: number;
  readonly muted: boolean;
  readonly reducedMotion?: boolean | undefined;
  readonly uiTextScale?: number | undefined;
  readonly openingCueText?: string | undefined;
  readonly careerTimerSec?: number | null | undefined;
  readonly checkpointText?: string | undefined;
  readonly bossHud?: {
    readonly code: string;
    readonly name: string;
    readonly hp: number;
    readonly maxHp: number;
    readonly phase: number;
    readonly phaseCount: number;
    readonly phaseName: string;
    readonly accentHex: string;
    readonly bannerText: string;
  } | null | undefined;
  readonly departureHud?: {
    readonly progress: number;
    readonly stageLabel: string;
    readonly prompt: string;
  } | null | undefined;
  readonly showDebug: boolean;
  readonly isPlaying: boolean;
  readonly gates: readonly SkyGate[];
  readonly groundTargets: readonly GroundTarget[];
  readonly tutorialOverlay?: TutorialOverlayInput | null | undefined;
  readonly projectWorld: (pos: Vec3Tuple) => ProjectedPoint;
}

function drawCornerBracket(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  half: number,
  cornerLen: number,
  color: string,
  lineWidth: number,
): void {
  const trace = () => {
    ctx.beginPath();
    // Top-left
    ctx.moveTo(x - half, y - half + cornerLen); ctx.lineTo(x - half, y - half); ctx.lineTo(x - half + cornerLen, y - half);
    // Top-right
    ctx.moveTo(x + half - cornerLen, y - half); ctx.lineTo(x + half, y - half); ctx.lineTo(x + half, y - half + cornerLen);
    // Bottom-right
    ctx.moveTo(x + half, y + half - cornerLen); ctx.lineTo(x + half, y + half); ctx.lineTo(x + half - cornerLen, y + half);
    // Bottom-left
    ctx.moveTo(x - half + cornerLen, y + half); ctx.lineTo(x - half, y + half); ctx.lineTo(x - half, y + half - cornerLen);
    ctx.stroke();
  };
  ctx.save();
  ctx.lineJoin = 'miter';
  ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo;
  ctx.lineWidth = lineWidth + 2.2;
  trace();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  trace();
  ctx.restore();
}

function drawGlassCrack(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  seed: number,
  alpha: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = `rgba(230, 248, 255, ${alpha * 0.9})`;
  ctx.fillStyle = `rgba(210, 240, 255, ${alpha * 0.22})`;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const spokes = 7;
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2 + seed * 1.7 + Math.sin(seed + i * 3.1) * 0.25;
    const len = radius * (0.65 + 0.45 * Math.abs(Math.sin(seed * 2.3 + i * 1.9)));
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * radius * 0.14, Math.sin(a) * radius * 0.14);
    const mid = len * 0.52;
    const bend = Math.sin(i * 4.2 + seed) * 0.16;
    ctx.lineTo(Math.cos(a + bend) * mid, Math.sin(a + bend) * mid);
    ctx.lineTo(Math.cos(a - bend * 0.6) * len, Math.sin(a - bend * 0.6) * len);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.46, seed, seed + Math.PI * 1.3);
  ctx.stroke();
  ctx.restore();
}

/**
 * Curved translucent glass combat HUD:
 * - Curved left/right cockpit arcs with chamfered kph & altitude badges + reload gauges
 * - Top-right Heading-Up rotating radar with cyan sweep cone (player arrow fixed UP!)
 * - Red 4-corner ship/jet brackets + gold lock diamond + green gun pip
 * - Temporary glass-crack decals when taking flak/missile hits
 */
export function renderHudOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  snapshot: StateSnapshot,
  meta: HudRenderMeta,
): void {
  const entity = snapshot.entities[0];
  if (!entity) return;

  ctx.clearRect(0, 0, width, height);

  const { pitchRad, rollRad, headingRad } = quatToHudAttitudeRad(entity.orientationQuat);
  const cx = width * 0.5;
  const cy = height * 0.48;
  const speedMps = vec3Length(entity.velocityMps[0], entity.velocityMps[1], entity.velocityMps[2]);
  const speedKphRaw = speedMps * 3.6 * DISPLAY_SPEED_SCALE;
  const speedKph = Math.round(speedKphRaw);
  const altMetersRaw = entity.positionMeters[1];
  const displayMach = entity.vfx.mach * DISPLAY_SPEED_SCALE;
  const hdgDeg = ((headingRad * 180) / Math.PI + 360) % 360;
  const dprScale = Math.max(0.75, Math.min(2, height / 720));
  const textScale = Math.max(1, Math.min(1.18, meta.uiTextScale ?? 1));
  // Enforce CrazyGames >=11px text readability floor on compact 800x450 iframes without altering >=720p sizing.
  const hudPx = (base: number): number => Math.max(11, Math.round(base * dprScale * textScale));
  const pillScale = height < 540 ? Math.max(dprScale, 0.94) : dprScale;

  const drawHaloText = (text: string, x: number, y: number, fill: string, strokeW = 3.2): void => {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(2, 10, 20, 0.88)';
    ctx.lineWidth = strokeW;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  if (meta.backend === 'canvas2d-fallback') {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-rollRad);
    const pitchShift = (pitchRad / (Math.PI * 0.35)) * height * 0.55;
    const skyGrad = ctx.createLinearGradient(0, -height + pitchShift, 0, pitchShift);
    skyGrad.addColorStop(0, meta.terrainMeta.hasWater ? '#1658d9' : '#0b2248');
    skyGrad.addColorStop(1, meta.terrainMeta.hasWater ? '#d8eaff' : '#e0a56b');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-width, -height * 2 + pitchShift, width * 2, height * 2);
    const gndGrad = ctx.createLinearGradient(0, pitchShift, 0, height + pitchShift);
    gndGrad.addColorStop(0, meta.terrainMeta.hasWater ? '#0c5296' : '#3a553f');
    gndGrad.addColorStop(1, meta.terrainMeta.hasWater ? '#041c3c' : '#121c16');
    ctx.fillStyle = gndGrad;
    ctx.fillRect(-width, pitchShift, width * 2, height * 2);
    ctx.restore();
  }

  // Keep title screen flyover pristine & death cam cinematic without HUD clutter!
  if (!meta.isPlaying || meta.isCrashed) return;

  const hudCyan = HUD_RING_PALETTE.gunPipIdle.hex;
  const hudRed = HUD_RING_PALETTE.targetHostile.hex;
  const hudGold = HUD_RING_PALETTE.targetLocked.hex;
  const hudAmber = HUD_RING_PALETTE.nextGate.hex;
  const hudPurple = HUD_RING_PALETTE.fpmNormal.hex;

  // 0) Peripheral Radial Speed Lines ("Sense of Speed" wind-rush tunnel; disabled under reduced motion!)
  const rushBase = Math.max(0, Math.min(1, (speedMps - 190) / 160));
  const rushFactor = meta.reducedMotion ? 0 : Math.min(1, rushBase * 0.72 + (entity.vfx.afterburner ? 0.34 : 0));
  if (rushFactor > 0.05) {
    const outerR = Math.hypot(cx, cy) * 1.06;
    const lineCount = 26;
    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < lineCount; i++) {
      const seedA = Math.sin(i * 127.1 + 311.7) * 43758.5453;
      const fracA = seedA - Math.floor(seedA);
      const angle = (i / lineCount) * Math.PI * 2 + (fracA - 0.5) * 0.14;
      const speedPhase = 1.65 + fracA * 1.9 + rushFactor * 1.8;
      const phase = ((snapshot.simTimeSec * speedPhase + fracA * 7.3) % 1);
      const rStart = outerR * (0.48 + phase * 0.44);
      const len = outerR * (0.09 + 0.14 * rushFactor) * (0.65 + phase * 0.5);
      const fade = Math.sin(phase * Math.PI) * rushFactor * (entity.vfx.afterburner ? 0.34 : 0.22);
      if (fade < 0.02) continue;
      ctx.strokeStyle = entity.vfx.afterburner
        ? `rgba(215, 248, 255, ${fade.toFixed(3)})`
        : `rgba(255, 255, 255, ${fade.toFixed(3)})`;
      ctx.lineWidth = (1.1 + 1.4 * phase * rushFactor) * dprScale;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * rStart, cy + Math.sin(angle) * rStart);
      ctx.lineTo(cx + Math.cos(angle) * (rStart + len), cy + Math.sin(angle) * (rStart + len));
      ctx.stroke();
    }
    ctx.restore();
  }

  // 1) Dynamic 3D Projected Ship / Jet / Rig 4-Corner Reticles & Active Gold Lock Diamond!
  let tutTargetHint: TutorialTargetHint | null = null;
  let tutBestScore = Infinity;
  const considerTutTarget = (x: number, y: number, locked: boolean) => {
    if (!meta.tutorialOverlay) return;
    if (x < width * 0.08 || x > width * 0.88 || y < height * 0.14 || y > height * 0.84) return;
    // Prefer locked targets; otherwise pick nearest visible marker outside the jet silhouette.
    const distCenter = Math.hypot(x - cx, y - cy);
    if (!locked && distCenter < 72 * dprScale) return;
    const score = locked ? -10000 + distCenter : distCenter;
    if (score < tutBestScore) {
      tutBestScore = score;
      tutTargetHint = { x, y, locked };
    }
  };
  ctx.font = `bold ${hudPx(10)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  for (let i = 1; i < snapshot.entities.length; i++) {
    const e = snapshot.entities[i];
    if (!e || e.kind === 'missile') continue;
    const pt = meta.projectWorld(e.positionMeters);
    if (!pt.visible) continue;
    const locked = e.id === meta.lockedTargetId;
    considerTutTarget(pt.x, pt.y, locked);
    const d = vec3Length(
      e.positionMeters[0] - entity.positionMeters[0],
      e.positionMeters[1] - entity.positionMeters[1],
      e.positionMeters[2] - entity.positionMeters[2],
    );
    const sz = (locked ? 24 : 18) * dprScale;
    drawCornerBracket(ctx, pt.x, pt.y, sz, sz * 0.42, locked ? hudGold : hudRed, locked ? 2.6 : 1.9);
    if (locked) {
      const traceLockD = () => {
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - sz - 8 * dprScale);
        ctx.lineTo(pt.x + 6 * dprScale, pt.y - sz - 2 * dprScale);
        ctx.lineTo(pt.x, pt.y - sz + 4 * dprScale);
        ctx.lineTo(pt.x - 6 * dprScale, pt.y - sz - 2 * dprScale);
        ctx.closePath();
        ctx.stroke();
      };
      ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo; ctx.lineWidth = 4.2 * dprScale; traceLockD();
      ctx.strokeStyle = hudGold; ctx.lineWidth = 2.1 * dprScale; traceLockD();
    }
    ctx.textAlign = 'center';
    const distLbl = `${(d / 1000).toFixed(1)}km`;
    drawHaloText(locked ? `LOCK ${distLbl}` : distLbl, pt.x, pt.y + sz + 11 * dprScale, locked ? hudGold : '#ffd1cd');
  }

  for (const gt of meta.groundTargets) {
    if (!gt.alive) continue;
    const isNaval = gt.kind === 'carrier' || gt.kind === 'destroyer' || gt.kind === 'oilrig';
    const labelPos: Vec3Tuple = [gt.position[0], gt.position[1] + (isNaval ? 18 : 6), gt.position[2]];
    const pt = meta.projectWorld(labelPos);
    if (!pt.visible) continue;
    const locked = gt.id === meta.lockedTargetId;
    considerTutTarget(pt.x, pt.y, locked);
    const d = vec3Length(
      gt.position[0] - entity.positionMeters[0],
      gt.position[1] - entity.positionMeters[1],
      gt.position[2] - entity.positionMeters[2],
    );
    const baseSz = gt.kind === 'carrier' ? 36 : gt.kind === 'destroyer' ? 28 : 22;
    const sz = Math.max(16, Math.min(48, baseSz * (900 / Math.max(d, 420)))) * dprScale;
    const col = locked ? hudGold : hudRed;
    drawCornerBracket(ctx, pt.x, pt.y, sz, sz * 0.42, col, locked ? 3.2 : 2.3);
    if (locked) {
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(Math.PI * 0.25);
      ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo;
      ctx.lineWidth = 4.2 * dprScale;
      ctx.strokeRect(-sz * 0.72, -sz * 0.72, sz * 1.44, sz * 1.44);
      ctx.strokeStyle = hudGold;
      ctx.lineWidth = 2.1 * dprScale;
      ctx.strokeRect(-sz * 0.72, -sz * 0.72, sz * 1.44, sz * 1.44);
      ctx.restore();
    }
    // Thin health bar underneath damaged naval targets.
    if (gt.health < gt.maxHealth) {
      const bw = sz * 1.6;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(pt.x - bw * 0.5, pt.y + sz + 3 * dprScale, bw, 4 * dprScale);
      ctx.fillStyle = gt.health / gt.maxHealth > 0.4 ? '#4ade80' : hudRed;
      ctx.fillRect(pt.x - bw * 0.5, pt.y + sz + 3 * dprScale, bw * Math.max(0, gt.health / gt.maxHealth), 4 * dprScale);
    }
  }

  // Next sky gate: high-contrast Amber double diamond (distinct color + shape from hostile red brackets & purple FPM!).
  const nextGate = meta.gates.find((g) => !g.cleared);
  if (nextGate) {
    const pt = meta.projectWorld(nextGate.position);
    if (pt.visible) {
      const d = vec3Length(nextGate.position[0] - entity.positionMeters[0], nextGate.position[1] - entity.positionMeters[1], nextGate.position[2] - entity.positionMeters[2]);
      const outerD = 12 * dprScale;
      const innerD = 6 * dprScale;
      const traceGateDiamond = () => {
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - outerD); ctx.lineTo(pt.x + outerD, pt.y);
        ctx.lineTo(pt.x, pt.y + outerD); ctx.lineTo(pt.x - outerD, pt.y); ctx.closePath();
        ctx.moveTo(pt.x, pt.y - innerD); ctx.lineTo(pt.x + innerD, pt.y);
        ctx.lineTo(pt.x, pt.y + innerD); ctx.lineTo(pt.x - innerD, pt.y); ctx.closePath();
        ctx.stroke();
      };
      ctx.save();
      ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo;
      ctx.lineWidth = 4.2 * dprScale;
      traceGateDiamond();
      ctx.strokeStyle = hudAmber;
      ctx.lineWidth = 2.0 * dprScale;
      traceGateDiamond();
      ctx.restore();
      ctx.textAlign = 'center';
      drawHaloText(`GATE ${Math.round(d)}m`, pt.x, pt.y + 25 * dprScale, '#ffd580');
    }
  }

  // 2) Symmetrical Curved Glass HUD Arcs (exterior views) OR Immersive Cockpit Frame + Live MFDs!
  const isCockpit = meta.cameraMode === 'cockpit';
  const arcR = Math.min(width * 0.37, height * 0.58);
  const leftStart = Math.PI - 0.72;
  const leftEnd = Math.PI + 0.72;
  const rightStart = -0.72;
  const rightEnd = 0.72;
  const pillY = cy - 10 * dprScale;
  const pillOffset = 28 * pillScale;

  if (isCockpit) {
    drawCockpitOverlay(
      ctx,
      width,
      height,
      snapshot,
      {
        aglMeters: meta.aglMeters,
        gLoad: meta.gLoad,
        fuel: meta.fuel,
        stallActive: meta.stallActive,
        incomingMissile: meta.incomingMissile,
        lockedTargetId: meta.lockedTargetId,
        activeWarnings: meta.activeWarnings,
        ammoMissiles: meta.ammoMissiles,
        ammoAgm: meta.ammoAgm,
        ammoCannon: meta.ammoCannon,
        ammoFlares: meta.ammoFlares,
        reducedMotion: meta.reducedMotion,
        uiTextScale: meta.uiTextScale,
      },
      pitchRad,
      rollRad,
    );
  } else {
    ctx.save();
    // Subtle dark backing arc keeps curved HUD lines sharp against bright sky, clouds, and sunlit ocean.
    ctx.lineWidth = 3.6 * dprScale;
    ctx.strokeStyle = 'rgba(4, 12, 22, 0.56)';
    ctx.beginPath(); ctx.arc(cx, cy, arcR, leftStart, leftEnd); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, arcR, rightStart, rightEnd); ctx.stroke();
    ctx.lineWidth = 1.6 * dprScale;
    ctx.strokeStyle = HUD_RING_PALETTE.hudArcStroke;
    ctx.beginPath(); ctx.arc(cx, cy, arcR, leftStart, leftEnd); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, arcR, rightStart, rightEnd); ctx.stroke();

    // Moving curved speed & altitude tapes gliding past stationary arrow pointers on the arcs.
    const tapeScale = Math.max(0.78, dprScale);
    const tapeHalfSpan = Math.min(arcR * 0.48, (height < 540 ? 124 : 196) * Math.max(1, dprScale));
    const tapeFontPx = hudPx(10.5);

    drawMovingTape(
      ctx,
      {
        value: speedKphRaw,
        minValue: 0,
        maxValue: 3600,
        minorStep: SPEED_TAPE_MINOR_KPH,
        majorStep: SPEED_TAPE_MAJOR_KPH,
        pxPerUnit: 0.56 * tapeScale,
        halfSpanPx: tapeHalfSpan,
        side: 'left',
        maskMinDy: -22 * pillScale,
        maskMaxDy: 68 * pillScale,
      },
      { cx, cy, arcR, pointerY: pillY, dprScale, fontPx: tapeFontPx },
    );
    drawMovingTape(
      ctx,
      {
        value: altMetersRaw,
        minValue: 0,
        maxValue: 4500,
        minorStep: ALT_TAPE_MINOR_M,
        majorStep: ALT_TAPE_MAJOR_M,
        pxPerUnit: 1.12 * tapeScale,
        halfSpanPx: tapeHalfSpan,
        side: 'right',
        datumWarnValue: 0,
        maskMinDy: -22 * pillScale,
        maskMaxDy: 40 * pillScale,
      },
      { cx, cy, arcR, pointerY: pillY, dprScale, fontPx: tapeFontPx },
    );

    // Curved reload / ammo gauge arcs hugging left (flare) and right (AIM/AGM/30mm) slots with distinct colors!
    const drawReloadArc = (a0: number, a1: number, ratio: number, col: string) => {
      const r = arcR + 7 * dprScale;
      ctx.lineWidth = 7 * dprScale;
      ctx.strokeStyle = 'rgba(4, 12, 22, 0.66)';
      ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke();
      ctx.lineWidth = 4.6 * dprScale;
      ctx.strokeStyle = 'rgba(18, 42, 60, 0.52)';
      ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke();
      if (ratio > 0.01) {
        ctx.strokeStyle = col;
        ctx.beginPath(); ctx.arc(cx, cy, r, a0, a0 + (a1 - a0) * Math.min(1, ratio)); ctx.stroke();
      }
    };
    drawReloadArc(Math.PI - 0.14, Math.PI + 0.14, meta.flareReloadRatio, meta.ammoFlares > 0 ? HUD_RING_PALETTE.reloadReadyHex : HUD_RING_PALETTE.reloadEmptyHex);
    drawReloadArc(-0.50, -0.20, meta.aimReloadRatio, meta.ammoMissiles > 0 ? HUD_RING_PALETTE.reloadReadyHex : HUD_RING_PALETTE.reloadEmptyHex);
    drawReloadArc(-0.14, 0.14, meta.agmReloadRatio, meta.ammoAgm > 0 ? HUD_RING_PALETTE.reloadReadyHex : HUD_RING_PALETTE.reloadEmptyHex);
    drawReloadArc(0.20, 0.50, meta.cannonReloadRatio, HUD_RING_PALETTE.reloadGunHex);
    ctx.restore();
  }

  // Left Speed Pill (1024kph) + Right Altitude Pill (1858m) pointing inward from arcs!
  const drawArcPill = (x: number, y: number, w: number, h: number, label: string, sub: string, alignLeft: boolean) => {
    const arrowW = 10 * dprScale;
    ctx.save();
    ctx.fillStyle = 'rgba(6, 30, 46, 0.72)';
    ctx.strokeStyle = 'rgba(125, 246, 255, 0.92)';
    ctx.lineWidth = 1.6 * dprScale;
    ctx.beginPath();
    if (alignLeft) {
      ctx.moveTo(x - arrowW, y);
      ctx.lineTo(x, y - h * 0.5); ctx.lineTo(x + w, y - h * 0.5);
      ctx.lineTo(x + w, y + h * 0.5); ctx.lineTo(x, y + h * 0.5);
    } else {
      ctx.moveTo(x + arrowW, y);
      ctx.lineTo(x, y - h * 0.5); ctx.lineTo(x - w, y - h * 0.5);
      ctx.lineTo(x - w, y + h * 0.5); ctx.lineTo(x, y + h * 0.5);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${hudPx(14)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, alignLeft ? x + w * 0.5 : x - w * 0.5, y);

    if (sub) {
      ctx.font = `bold ${hudPx(10)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
      drawHaloText(sub, alignLeft ? x + w * 0.5 : x - w * 0.5, y + h * 0.5 + 11 * pillScale, '#e8ffff', 3.4);
    }
    ctx.restore();
  };

  // Physiological G-Force Vignettes: sustained +G Blackout Tunnel Vision / -G Redout!
  if (meta.blackoutFactor > 0.04) {
    ctx.save();
    const gRad = ctx.createRadialGradient(
      cx, cy, Math.max(24, height * (0.55 - meta.blackoutFactor * 0.42)),
      cx, cy, width * 0.72,
    );
    gRad.addColorStop(0, 'rgba(0,0,0,0)');
    gRad.addColorStop(1, `rgba(0,0,0,${Math.min(0.95, meta.blackoutFactor * 1.15)})`);
    ctx.fillStyle = gRad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  } else if (meta.redoutFactor > 0.04) {
    ctx.save();
    const rRad = ctx.createRadialGradient(cx, cy, height * 0.18, cx, cy, width * 0.72);
    rRad.addColorStop(0, 'rgba(180,0,0,0)');
    rRad.addColorStop(1, `rgba(185,12,12,${Math.min(0.75, meta.redoutFactor * 0.9)})`);
    ctx.fillStyle = rRad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Real Flight Path Marker (Velocity Vector `-o-`):
  // Purple solid winged circle (normal) vs Red dashed winged circle + X (stall), with dark halo!
  const vMag = Math.max(speedMps, 1);
  const fpmWorld: Vec3Tuple = [
    entity.positionMeters[0] + (entity.velocityMps[0] / vMag) * 2000,
    entity.positionMeters[1] + (entity.velocityMps[1] / vMag) * 2000,
    entity.positionMeters[2] + (entity.velocityMps[2] / vMag) * 2000,
  ];
  const fpmPt = meta.projectWorld(fpmWorld);
  if (fpmPt.visible) {
    ctx.save();
    const fr = 8 * dprScale;
    const fpmCol = meta.stallActive ? HUD_RING_PALETTE.fpmStall.hex : hudPurple;
    const traceFpm = () => {
      ctx.beginPath();
      ctx.arc(fpmPt.x, fpmPt.y, fr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(fpmPt.x - fr * 2.25, fpmPt.y); ctx.lineTo(fpmPt.x - fr, fpmPt.y);
      ctx.moveTo(fpmPt.x + fr, fpmPt.y); ctx.lineTo(fpmPt.x + fr * 2.25, fpmPt.y);
      ctx.moveTo(fpmPt.x, fpmPt.y - fr); ctx.lineTo(fpmPt.x, fpmPt.y - fr * 1.95);
      if (meta.stallActive) {
        const xr = fr * 0.55;
        ctx.moveTo(fpmPt.x - xr, fpmPt.y - xr); ctx.lineTo(fpmPt.x + xr, fpmPt.y + xr);
        ctx.moveTo(fpmPt.x + xr, fpmPt.y - xr); ctx.lineTo(fpmPt.x - xr, fpmPt.y + xr);
      }
      ctx.stroke();
    };
    ctx.lineCap = 'round';
    ctx.setLineDash([]);
    ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo;
    ctx.lineWidth = 4.0 * dprScale;
    traceFpm();
    if (meta.stallActive) ctx.setLineDash([4 * dprScale, 3 * dprScale]);
    ctx.strokeStyle = fpmCol;
    ctx.lineWidth = 2.0 * dprScale;
    traceFpm();
    ctx.setLineDash([]);
    ctx.restore();
  }

  if (!isCockpit) {
    drawArcPill(
      cx - arcR + pillOffset,
      pillY,
      88 * pillScale,
      26 * pillScale,
      `${speedKph}kph`,
      `M ${displayMach.toFixed(2)}  ${meta.gLoad >= 0 ? '+' : ''}${meta.gLoad.toFixed(1)}G`,
      true,
    );
    drawArcPill(
      cx + arcR - pillOffset,
      pillY,
      84 * pillScale,
      26 * pillScale,
      `${Math.round(altMetersRaw)}m`,
      `RA ${Math.round(meta.aglMeters)}m  α${((entity.vfx.angleOfAttackRad * 180) / Math.PI).toFixed(0)}°`,
      false,
    );

    // Subtle Fuel Gauge Pill tucked beneath Left Speed Pill!
    ctx.save();
    const fw = 76 * pillScale;
    const fx = cx - arcR + pillOffset + 4 * pillScale;
    const fy = pillY + 38 * pillScale;
    ctx.fillStyle = 'rgba(6, 26, 40, 0.72)';
    ctx.fillRect(fx, fy, fw, 6 * pillScale);
    ctx.fillStyle = meta.fuel < 20 ? hudRed : meta.fuel < 40 ? hudGold : '#7df6ff';
    ctx.fillRect(fx, fy, fw * Math.max(0, Math.min(1, meta.fuel / 100)), 6 * pillScale);
    ctx.font = `bold ${hudPx(9)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    ctx.textAlign = 'left';
    const fuelLbl = meta.fuel < 20 ? `FUEL ${Math.round(meta.fuel)}% !` : `FUEL ${Math.round(meta.fuel)}%`;
    drawHaloText(fuelLbl, fx, fy + 16 * pillScale, meta.fuel < 20 ? '#ffd1cd' : '#e8ffff', 3.2);
    ctx.restore();
  }

  // High-contrast Gun Aim Pip (consistent across Cockpit, Chase, and Front!):
  // Idle = open Cyan ring + 4 cardinal crosshair ticks; Locked = bold Amber double concentric ring + diagonal ticks!
  const pipY = isCockpit ? cy : cy + 28 * dprScale;
  const pipLocked = Boolean(meta.lockedTargetId);
  const pipCol = pipLocked ? HUD_RING_PALETTE.gunPipLocked.hex : HUD_RING_PALETTE.gunPipIdle.hex;
  const pipR = 10.5 * dprScale;
  ctx.save();
  ctx.lineCap = 'round';
  const traceGunPip = () => {
    ctx.beginPath();
    ctx.arc(cx, pipY, pipR, 0, Math.PI * 2);
    if (pipLocked) {
      ctx.moveTo(cx + pipR * 1.52, pipY);
      ctx.arc(cx, pipY, pipR * 1.52, 0, Math.PI * 2);
      const d0 = pipR * 1.1;
      const d1 = pipR * 1.7;
      ctx.moveTo(cx - d0, pipY - d0); ctx.lineTo(cx - d1, pipY - d1);
      ctx.moveTo(cx + d0, pipY - d0); ctx.lineTo(cx + d1, pipY - d1);
      ctx.moveTo(cx - d0, pipY + d0); ctx.lineTo(cx - d1, pipY + d1);
      ctx.moveTo(cx + d0, pipY + d0); ctx.lineTo(cx + d1, pipY + d1);
    } else {
      const t0 = pipR * 0.72;
      const t1 = pipR * 1.48;
      ctx.moveTo(cx - t1, pipY); ctx.lineTo(cx - t0, pipY);
      ctx.moveTo(cx + t0, pipY); ctx.lineTo(cx + t1, pipY);
      ctx.moveTo(cx, pipY - t1); ctx.lineTo(cx, pipY - t0);
      ctx.moveTo(cx, pipY + t0); ctx.lineTo(cx, pipY + t1);
    }
    ctx.stroke();
  };
  ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo;
  ctx.lineWidth = (pipLocked ? 4.4 : 4.0) * dprScale;
  traceGunPip();
  ctx.strokeStyle = pipCol;
  ctx.lineWidth = (pipLocked ? 2.4 : 2.1) * dprScale;
  traceGunPip();
  // Crisp center pip dot with dark ring backing
  ctx.beginPath(); ctx.arc(cx, pipY, 3.2 * dprScale, 0, Math.PI * 2);
  ctx.fillStyle = HUD_RING_PALETTE.contrastHalo; ctx.fill();
  ctx.beginPath(); ctx.arc(cx, pipY, 2.1 * dprScale, 0, Math.PI * 2);
  ctx.fillStyle = pipCol; ctx.fill();
  ctx.restore();
  if (meta.hitMarker) {
    ctx.save();
    const traceHit = () => {
      ctx.beginPath();
      ctx.moveTo(cx - 17 * dprScale, pipY - 17 * dprScale); ctx.lineTo(cx - 7 * dprScale, pipY - 7 * dprScale);
      ctx.moveTo(cx + 17 * dprScale, pipY - 17 * dprScale); ctx.lineTo(cx + 7 * dprScale, pipY - 7 * dprScale);
      ctx.moveTo(cx - 17 * dprScale, pipY + 17 * dprScale); ctx.lineTo(cx - 7 * dprScale, pipY + 7 * dprScale);
      ctx.moveTo(cx + 17 * dprScale, pipY + 17 * dprScale); ctx.lineTo(cx + 7 * dprScale, pipY + 7 * dprScale);
      ctx.stroke();
    };
    ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo; ctx.lineWidth = 5.0 * dprScale; traceHit();
    ctx.strokeStyle = hudRed; ctx.lineWidth = 2.8 * dprScale; traceHit();
    ctx.restore();
  }

  // Compact top score/wave/hull bar + subtle mission objective chip tucked center-top.
  ctx.save();
  const topW = Math.max(300 * dprScale, height < 540 ? 310 : 0);
  ctx.fillStyle = 'rgba(4, 18, 32, 0.68)';
  ctx.fillRect(cx - topW * 0.5, 10 * dprScale, topW, 24 * pillScale);
  ctx.strokeStyle = 'rgba(125, 246, 255, 0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(cx - topW * 0.5, 10 * dprScale, topW, 24 * pillScale);
  ctx.fillStyle = '#e8ffff';
  ctx.font = `bold ${hudPx(11)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `HDG ${hdgDeg.toFixed(0).padStart(3, '0')}°  |  SCORE ${meta.score}${meta.combo > 1 ? ` x${meta.combo}` : ''}  |  HP ${Math.round(entity.health)}%`,
    cx,
    10 * dprScale + 12 * pillScale,
  );
  if (meta.objectiveText) {
    const ow = Math.max(216 * dprScale, height < 540 ? 216 : 0);
    const oy = 10 * dprScale + 24 * pillScale + 4;
    ctx.fillStyle = 'rgba(4, 24, 38, 0.78)';
    ctx.fillRect(cx - ow * 0.5, oy, ow, 19 * pillScale);
    ctx.strokeStyle = 'rgba(125, 246, 255, 0.56)';
    ctx.strokeRect(cx - ow * 0.5, oy, ow, 19 * pillScale);
    ctx.fillStyle = '#9cf8ff';
    ctx.font = `bold ${hudPx(9.5)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    const timerTxt = meta.careerTimerSec !== null && meta.careerTimerSec !== undefined
      ? `  ·  ${Math.ceil(meta.careerTimerSec)}s`
      : '';
    ctx.fillText(`${meta.missionLabel} · ${meta.objectiveText}${timerTxt}`, cx, oy + 9.5 * pillScale);
  }
  ctx.restore();

  // Career Boss HP & Phase Bar (visible, non-blocking top strip)
  if (meta.bossHud && !meta.tutorialOverlay) {
    const bh = meta.bossHud;
    const bw = Math.min(width * 0.56, 360 * Math.max(0.85, dprScale));
    const by = Math.round(62 * pillScale + (height < 540 ? 2 : 6));
    const ratio = Math.max(0, Math.min(1, bh.hp / Math.max(1, bh.maxHp)));
    ctx.save();
    ctx.fillStyle = 'rgba(6, 16, 30, 0.84)';
    ctx.strokeStyle = bh.accentHex;
    ctx.lineWidth = 1.6;
    ctx.fillRect(cx - bw * 0.5, by, bw, 22 * pillScale);
    ctx.strokeRect(cx - bw * 0.5, by, bw, 22 * pillScale);
    ctx.fillStyle = bh.accentHex;
    ctx.fillRect(cx - bw * 0.5 + 2, by + 13 * pillScale, (bw - 4) * ratio, 7 * pillScale);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${hudPx(9.5)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${bh.code} ${bh.name} · PHASE ${bh.phase}/${bh.phaseCount} (${bh.phaseName}) · ${bh.hp}/${bh.maxHp}`, cx, by + 6.5 * pillScale);
    if (bh.bannerText) {
      drawHaloText(bh.bannerText, cx, by + 40 * pillScale, bh.accentHex, 3.6);
    }
    ctx.restore();
  }

  // Career Runway / Carrier Departure Progress Strip (positioned cleanly below mission bar so jet stays clear)
  if (meta.departureHud && !meta.tutorialOverlay) {
    const dh = meta.departureHud;
    const titleStr = `DEPARTURE · ${dh.stageLabel}`;
    ctx.save();
    ctx.font = `bold ${hudPx(10.5)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    const titleW = ctx.measureText(titleStr).width;
    ctx.font = `bold ${hudPx(11)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    const promptW = ctx.measureText(dh.prompt).width;
    const dw = Math.min(width * 0.80, Math.max(280 * Math.max(0.85, dprScale), Math.max(titleW, promptW) + 36 * dprScale));
    const dy = Math.round(height * 0.135);
    ctx.fillStyle = 'rgba(4, 18, 34, 0.84)';
    ctx.strokeStyle = '#7df6ff';
    ctx.lineWidth = 1.5;
    ctx.fillRect(cx - dw * 0.5, dy, dw, 44 * pillScale);
    ctx.strokeRect(cx - dw * 0.5, dy, dw, 44 * pillScale);
    ctx.fillStyle = 'rgba(125, 246, 255, 0.22)';
    ctx.fillRect(cx - dw * 0.5 + 12, dy + 33 * pillScale, dw - 24, 5 * pillScale);
    ctx.fillStyle = '#34d399';
    ctx.fillRect(cx - dw * 0.5 + 12, dy + 33 * pillScale, (dw - 24) * Math.max(0, Math.min(1, dh.progress)), 5 * pillScale);
    ctx.fillStyle = '#7df6ff';
    ctx.font = `bold ${hudPx(10.5)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(titleStr, cx, dy + 11 * pillScale);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${hudPx(11)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    ctx.fillText(dh.prompt, cx, dy + 23 * pillScale);
    ctx.restore();
  }

  // Checkpoint saved toast
  if (meta.checkpointText && !meta.tutorialOverlay && meta.activeWarnings.length === 0) {
    ctx.save();
    ctx.font = `bold ${hudPx(11)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    ctx.textAlign = 'center';
    drawHaloText(meta.checkpointText, cx, Math.round(height * 0.24), '#6ee7b7', 3.4);
    ctx.restore();
  }

  // Brief non-blocking opening objective cue during first moments of flight (zero overlap with warnings/tutorial).
  if (meta.openingCueText && !meta.tutorialOverlay && meta.activeWarnings.length === 0) {
    ctx.save();
    ctx.font = `bold ${hudPx(11.5)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    const cueW = Math.min(width * 0.72, ctx.measureText(meta.openingCueText).width + 28 * dprScale);
    const cueY = Math.round(height * 0.16);
    ctx.fillStyle = 'rgba(4, 22, 36, 0.80)';
    ctx.strokeStyle = 'rgba(82, 255, 122, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(cx - cueW * 0.5, cueY - 12 * pillScale, cueW, 24 * pillScale);
    ctx.strokeRect(cx - cueW * 0.5, cueY - 12 * pillScale, cueW, 24 * pillScale);
    ctx.fillStyle = '#eaffef';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.openingCueText, cx, cueY);
    ctx.restore();
  }

  // Priority-Ordered Cockpit Voice Warning Banner Stack (shape + color redundancy)!
  if (meta.activeWarnings.length > 0) {
    ctx.save();
    ctx.textAlign = 'center';
    const flashOn = meta.reducedMotion ? true : Math.floor(snapshot.simTimeSec * 6.5) % 2 === 0;
    const shown = meta.activeWarnings.slice(0, 3);
    shown.forEach((w, idx) => {
      const y = height * 0.16 + idx * 28 * dprScale;
      const isP1 = w.priority === 1;
      const bg = isP1 ? (flashOn ? 'rgba(185, 22, 22, 0.88)' : 'rgba(90, 12, 12, 0.76)') : 'rgba(160, 92, 6, 0.84)';
      const bw = Math.max(150, w.label.length * 12.5 + 34) * dprScale;
      ctx.fillStyle = bg;
      ctx.strokeStyle = isP1 ? '#ff8b8b' : '#ffe484';
      ctx.lineWidth = 1.6 * dprScale;
      ctx.fillRect(cx - bw * 0.5, y - 12 * dprScale, bw, 24 * dprScale);
      ctx.strokeRect(cx - bw * 0.5, y - 12 * dprScale, bw, 24 * dprScale);
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${hudPx(13)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
      ctx.textBaseline = 'middle';
      ctx.fillText(`${isP1 ? '▲' : '◆'} ${w.label}`, cx, y);
    });
    ctx.restore();
  }

  // Temporary realistic glass-crack impact decals on player flak damage!
  if (meta.playerHitTimer > 0) {
    const a = Math.min(1, meta.playerHitTimer / 1.1);
    drawGlassCrack(ctx, width * 0.31, height * 0.80, 48 * dprScale, 1.2, a);
    drawGlassCrack(ctx, width * 0.44, height * 0.72, 34 * dprScale, 2.7, a * 0.9);
    drawGlassCrack(ctx, width * 0.36, height * 0.88, 28 * dprScale, 4.1, a * 0.75);
    // Brief subtle edge vignette flash.
    ctx.save();
    const grad = ctx.createRadialGradient(cx, cy, height * 0.25, cx, cy, width * 0.65);
    grad.addColorStop(0, 'rgba(255,40,30,0)');
    grad.addColorStop(1, `rgba(255,40,30,${a * 0.28})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // 3) TOP-RIGHT Heading-Up Rotating Tactical Radar with Sweeping Cyan Cone Beam!
  const rSize = Math.round(138 * dprScale);
  const rx = width - rSize - Math.round(14 * dprScale);
  const ry = Math.round(14 * dprScale);
  const rcx = rx + rSize * 0.5;
  const rcy = ry + rSize * 0.5;
  const rangeMeters = 2000;
  const scale = (rSize * 0.48) / rangeMeters;

  ctx.save();
  ctx.beginPath(); ctx.arc(rcx, rcy, rSize * 0.5 + 1.5 * dprScale, 0, Math.PI * 2);
  ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo; ctx.lineWidth = 2.8 * dprScale; ctx.stroke();
  ctx.beginPath(); ctx.arc(rcx, rcy, rSize * 0.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(18, 52, 78, 0.62)'; ctx.fill();
  ctx.strokeStyle = HUD_RING_PALETTE.radarOuterHex; ctx.lineWidth = 1.8 * dprScale; ctx.stroke();
  ctx.clip();

  // Dashed purple inner range ring (distinct from outer cyan bezel & hostile red blips!).
  ctx.save();
  ctx.strokeStyle = HUD_RING_PALETTE.radarInnerStroke;
  ctx.setLineDash([4 * dprScale, 3 * dprScale]);
  ctx.lineWidth = 1.15 * dprScale;
  ctx.beginPath(); ctx.arc(rcx, rcy, rSize * 0.25, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();

  // Rotating cyan radar sweep cone wedge (stationary soft cone under reduced motion).
  const sweepAngle = meta.reducedMotion ? -Math.PI * 0.5 : (snapshot.simTimeSec * 2.15) % (Math.PI * 2);
  ctx.save();
  ctx.translate(rcx, rcy);
  ctx.rotate(sweepAngle);
  const sweepGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, rSize * 0.5);
  sweepGrad.addColorStop(0, 'rgba(66, 238, 255, 0.14)');
  sweepGrad.addColorStop(1, 'rgba(66, 238, 255, 0.52)');
  ctx.fillStyle = sweepGrad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, rSize * 0.52, -0.58, 0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(160, 252, 255, 0.9)';
  ctx.lineWidth = 1.5 * dprScale;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(rSize * 0.5, 0); ctx.stroke();
  ctx.restore();

  const px = entity.positionMeters[0];
  const pz = entity.positionMeters[2];

  // Rotate ENTIRE world map + grid + targets + N compass label by -headingRad so player arrow stays UP!
  ctx.save();
  ctx.translate(rcx, rcy);
  ctx.rotate(-headingRad);

  ctx.strokeStyle = 'rgba(165, 236, 255, 0.24)';
  ctx.lineWidth = 0.9;
  const gridStep = SHARD_CELL_XZ_METERS * 0.25;
  const gridSpan = Math.ceil((rangeMeters * 1.45) / gridStep) * gridStep;
  for (let gx = Math.floor((px - gridSpan) / gridStep); gx <= Math.floor((px + gridSpan) / gridStep); gx++) {
    const sx = (gx * gridStep - px) * scale;
    ctx.beginPath(); ctx.moveTo(sx, -rSize); ctx.lineTo(sx, rSize); ctx.stroke();
  }
  for (let gz = Math.floor((pz - gridSpan) / gridStep); gz <= Math.floor((pz + gridSpan) / gridStep); gz++) {
    const sy = (gz * gridStep - pz) * scale;
    ctx.beginPath(); ctx.moveTo(-rSize, sy); ctx.lineTo(rSize, sy); ctx.stroke();
  }

  // Rotating North marker.
  ctx.fillStyle = '#ffe173';
  ctx.font = `bold ${hudPx(9)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.fillText('N', 0, -rSize * 0.40);

  // Airbase square (visible on Sunset Canyon / island west on Ocean Strike).
  const bxBase = (meta.wfcManifest.worldOriginMeters[0] - px) * scale;
  const bzBase = (meta.wfcManifest.worldOriginMeters[2] - pz) * scale;
  ctx.strokeStyle = '#ffd166'; ctx.strokeRect(bxBase - 4, bzBase - 4, 8, 8);

  // Next sky gate on radar: Amber diamond matching 3D next gate ring!
  if (nextGate) {
    const gx = (nextGate.position[0] - px) * scale;
    const gz = (nextGate.position[2] - pz) * scale;
    const gr = 4.2 * dprScale;
    ctx.beginPath();
    ctx.moveTo(gx, gz - gr); ctx.lineTo(gx + gr, gz);
    ctx.lineTo(gx, gz + gr); ctx.lineTo(gx - gr, gz); ctx.closePath();
    ctx.fillStyle = hudAmber; ctx.fill();
    ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo; ctx.lineWidth = 1.2; ctx.stroke();
  }

  // Naval ships & rigs as crisp RED radar triangles.
  const drawTri = (x: number, y: number, sz: number, col: string) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(x, y - sz);
    ctx.lineTo(x + sz * 0.9, y + sz * 0.78);
    ctx.lineTo(x - sz * 0.9, y + sz * 0.78);
    ctx.closePath();
    ctx.fill();
  };
  for (const gt of meta.groundTargets) {
    if (!gt.alive) continue;
    const tx = (gt.position[0] - px) * scale;
    const tz = (gt.position[2] - pz) * scale;
    const sz = (gt.kind === 'carrier' ? 5.8 : gt.kind === 'destroyer' ? 4.4 : 3.8) * dprScale;
    drawTri(tx, tz, sz, gt.id === meta.lockedTargetId ? hudGold : '#ff2e2e');
  }

  // Remote jets / AI drones / missiles.
  for (let i = 1; i < snapshot.entities.length; i++) {
    const e = snapshot.entities[i];
    if (!e) continue;
    const ex = (e.positionMeters[0] - px) * scale;
    const ez = (e.positionMeters[2] - pz) * scale;
    if (e.kind === 'missile') {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(ex - 1.5, ez - 1.5, 3, 3);
    } else if (e.kind === 'drone') {
      drawTri(ex, ez, 4.2 * dprScale, e.id === meta.lockedTargetId ? hudGold : '#ff2e2e');
    } else {
      ctx.fillStyle = '#5ce1e6';
      ctx.beginPath(); ctx.arc(ex, ez, 3 * dprScale, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();

  // Fixed white player jet silhouette ALWAYS pointing straight UP (-Y)!
  ctx.translate(rcx, rcy);
  ctx.fillStyle = '#ffffff';
  const js = 1.0 * dprScale;
  ctx.beginPath();
  ctx.moveTo(0, -8 * js);
  ctx.lineTo(2 * js, -2 * js);
  ctx.lineTo(7 * js, 3 * js);
  ctx.lineTo(2 * js, 3 * js);
  ctx.lineTo(2.6 * js, 7 * js);
  ctx.lineTo(0, 5.2 * js);
  ctx.lineTo(-2.6 * js, 7 * js);
  ctx.lineTo(-2 * js, 3 * js);
  ctx.lineTo(-7 * js, 3 * js);
  ctx.lineTo(-2 * js, -2 * js);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Optional diegetic green leader-line tutorial callouts (only active step's relevant hints).
  if (meta.tutorialOverlay) {
    drawTutorialCallouts(ctx, meta.tutorialOverlay, {
      width,
      height,
      dprScale,
      cx,
      cy,
      pipY,
      fpmX: fpmPt.visible ? fpmPt.x : cx,
      fpmY: fpmPt.visible ? fpmPt.y : cy,
      speedPillX: cx - arcR + pillOffset + 44 * pillScale,
      speedPillY: pillY,
      altPillX: cx + arcR - pillOffset - 42 * pillScale,
      altPillY: pillY,
      radarLeft: rx,
      radarCy: rcy,
      arcR,
      targetHint: tutTargetHint,
    });
  }

  // Optional Developer Telemetry Panel (toggled via F3).
  if (meta.showDebug) {
    const qNorm = quatNorm(entity.orientationQuat);
    const dbgFont = hudPx(10.5);
    const lineH = Math.max(15, Math.round(16 * dprScale));
    const boxW = Math.max(310 * dprScale, height < 540 ? 320 : 0);
    const boxH = lineH * 7 + 16;
    const boxY = Math.round(64 * dprScale);
    ctx.fillStyle = 'rgba(6, 14, 24, 0.82)';
    ctx.strokeStyle = 'rgba(125, 246, 255, 0.5)';
    ctx.fillRect(14 * dprScale, boxY, boxW, boxH);
    ctx.strokeRect(14 * dprScale, boxY, boxW, boxH);
    ctx.fillStyle = '#d7ffe5';
    ctx.textAlign = 'left';
    ctx.font = `${dbgFont}px ui-monospace, SFMono-Regular, Consolas, monospace`;
    [
      `MODE : ${snapshot.mode.toUpperCase()}${snapshot.shardId ? ` [${snapshot.shardId}]` : ''}`,
      `GPU  : ${meta.backend.toUpperCase()} (${meta.fps.toFixed(0)} FPS) Q:${meta.quality}`,
      `QUAT : |q|=${qNorm.toFixed(6)}  PACE:x${GAME_TIME_SCALE.toFixed(2)}  REAL:${Math.round(speedMps)}m/s`,
      `VFX  : AB:${entity.vfx.afterburner ? 'ON' : 'OFF'} VRT ${(entity.vfx.wingtipVortexIntensity * 100).toFixed(0)}% SHK ${(entity.vfx.shockDiamondIntensity * 100).toFixed(0)}% VPR ${(entity.vfx.vaporConeIntensity * 100).toFixed(0)}%`,
      `TERR : ${meta.terrainMeta.heightfieldHash}  ${meta.terrainMeta.erosion.iterations} drops`,
      `WFC  : ${meta.wfcManifest.baseName} ${meta.wfcManifest.manifestHash}  TOD:${snapshot.atmosphere.timeOfDayHours.toFixed(2)}h`,
      `NET  : RTT ${meta.rttMs}ms  RX ${meta.packetsRx}  HO ${meta.handoffs}`,
    ].forEach((l, i) => ctx.fillText(l, 22 * dprScale, boxY + 14 + i * lineH));
  }
}
