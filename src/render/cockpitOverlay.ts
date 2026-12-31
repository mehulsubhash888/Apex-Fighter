import type { StateSnapshot } from '../../shared/StateSnapshot';
import { clamp, quatRotateVec3Into, type MutableVec3 } from '../math/quat';
import type { ActiveWarning, WarningCode } from '../sim/worldEvents';
import { DISPLAY_SPEED_SCALE } from '../sim/constants';
import { HUD_RING_PALETTE } from './hudPalette';

export interface CockpitTelemetry {
  readonly speedKph: number;
  readonly mach: number;
  readonly altMeters: number;
  readonly aglMeters: number;
  readonly headingDeg: number;
  readonly pitchDeg: number;
  readonly rollDeg: number;
  readonly inverted: boolean;
  readonly gLoad: number;
  readonly aoaDeg: number;
  readonly fuelPct: number;
  readonly healthPct: number;
  readonly locked: boolean;
  readonly incomingMissile: boolean;
  readonly stallActive: boolean;
  readonly warningCodes: readonly WarningCode[];
}

export interface CockpitRenderMeta {
  readonly aglMeters: number;
  readonly gLoad: number;
  readonly fuel: number;
  readonly stallActive: boolean;
  readonly incomingMissile: boolean;
  readonly lockedTargetId: string | null;
  readonly activeWarnings: readonly ActiveWarning[];
  readonly ammoMissiles: number;
  readonly ammoAgm: number;
  readonly ammoCannon: number;
  readonly ammoFlares: number;
  readonly reducedMotion?: boolean | undefined;
  readonly uiTextScale?: number | undefined;
}

const _fwd: MutableVec3 = { x: 0, y: 0, z: -1 };
const _right: MutableVec3 = { x: 1, y: 0, z: 0 };
const _up: MutableVec3 = { x: 0, y: 1, z: 0 };

/**
 * Pure simulation-to-cockpit readout extractor using the aircraft unit quaternion directly.
 * Works continuously through ±90° pitch loops, ±180° rolls, and sustained inverted flight.
 */
export function buildCockpitTelemetry(snapshot: StateSnapshot, meta: CockpitRenderMeta): CockpitTelemetry {
  const e = snapshot.entities[0];
  if (!e) {
    return {
      speedKph: 0, mach: 0, altMeters: 0, aglMeters: 0, headingDeg: 0,
      pitchDeg: 0, rollDeg: 0, inverted: false, gLoad: 1, aoaDeg: 0,
      fuelPct: 100, healthPct: 100, locked: false, incomingMissile: false,
      stallActive: false, warningCodes: [],
    };
  }
  quatRotateVec3Into(e.orientationQuat, 0, 0, -1, _fwd);
  quatRotateVec3Into(e.orientationQuat, 1, 0, 0, _right);
  quatRotateVec3Into(e.orientationQuat, 0, 1, 0, _up);

  const speedMps = Math.hypot(e.velocityMps[0], e.velocityMps[1], e.velocityMps[2]);
  const pitchDeg = (Math.asin(clamp(_fwd.y, -1, 1)) * 180) / Math.PI;
  const rollDeg = (Math.atan2(-_right.y, _up.y) * 180) / Math.PI;
  const headingDeg = ((Math.atan2(_fwd.x, -_fwd.z) * 180) / Math.PI + 360) % 360;
  return {
    speedKph: Math.round(speedMps * 3.6 * DISPLAY_SPEED_SCALE),
    mach: e.vfx.mach * DISPLAY_SPEED_SCALE,
    altMeters: Math.round(e.positionMeters[1]),
    aglMeters: Math.round(meta.aglMeters),
    headingDeg: Math.round(headingDeg) % 360,
    pitchDeg: Math.round(pitchDeg),
    rollDeg: Math.round(rollDeg),
    inverted: _up.y < -0.05,
    gLoad: meta.gLoad,
    aoaDeg: Math.round((e.vfx.angleOfAttackRad * 180) / Math.PI),
    fuelPct: Math.round(clamp(meta.fuel, 0, 100)),
    healthPct: Math.round(clamp(e.health, 0, 100)),
    locked: Boolean(meta.lockedTargetId),
    incomingMissile: meta.incomingMissile,
    stallActive: meta.stallActive,
    warningCodes: meta.activeWarnings.map((w) => w.code),
  };
}

interface AnnunciatorDef {
  readonly code: WarningCode;
  readonly short: string;
  readonly urgent: boolean;
}

const ANNUNCIATOR_LAMPS: readonly AnnunciatorDef[] = [
  { code: 'PULL_UP', short: 'PULL UP', urgent: true },
  { code: 'TERRAIN', short: 'TERRAIN', urgent: true },
  { code: 'STALL', short: 'STALL', urgent: true },
  { code: 'OVER_G', short: 'OVER-G', urgent: true },
  { code: 'CRITICAL_HP', short: 'CRIT HP', urgent: true },
  { code: 'MISSILE', short: 'MISSILE', urgent: false },
  { code: 'OVERSPEED', short: 'OVERSPD', urgent: false },
  { code: 'BINGO_FUEL', short: 'LO FUEL', urgent: false },
] as const;

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * Lightweight, original 3D-styled fighter cockpit overlay rendered identically on WebGPU and WebGL2:
 * - Wide unobstructed canopy framing + subtle corner glass reflections (respects Reduced Motion)
 * - Quaternion-accurate 360° pitch ladder (handles ±90° & inverted flight without flipping)
 * - Compact lower-center console with FLT MFD, live rotating ADI ball, SYS/WARN annunciator panel
 */
export function drawCockpitOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  snapshot: StateSnapshot,
  meta: CockpitRenderMeta,
  pitchRad: number,
  rollRad: number,
): void {
  const tel = buildCockpitTelemetry(snapshot, meta);
  const compact = height < 540 || width < 860;
  const dprScale = Math.max(0.75, Math.min(2, height / 720));
  const textScale = Math.max(1, Math.min(1.16, meta.uiTextScale ?? 1));
  const fontPx = (base: number): number => Math.max(9.5, Math.round(base * dprScale * textScale));
  const cx = width * 0.5;
  const cy = height * 0.46;

  // 1) Subtle Canopy Glass Reflection Sheen (upper corners only — center stays crystal clear!)
  if (!meta.reducedMotion) {
    ctx.save();
    const sheenL = ctx.createLinearGradient(0, 0, width * 0.28, height * 0.36);
    sheenL.addColorStop(0, 'rgba(180, 232, 255, 0.08)');
    sheenL.addColorStop(0.55, 'rgba(140, 210, 255, 0.025)');
    sheenL.addColorStop(1, 'rgba(140, 210, 255, 0)');
    ctx.fillStyle = sheenL;
    ctx.fillRect(0, 0, width * 0.3, height * 0.38);
    const sheenR = ctx.createLinearGradient(width, 0, width * 0.72, height * 0.34);
    sheenR.addColorStop(0, 'rgba(200, 240, 255, 0.065)');
    sheenR.addColorStop(1, 'rgba(140, 210, 255, 0)');
    ctx.fillStyle = sheenR;
    ctx.fillRect(width * 0.7, 0, width * 0.3, height * 0.36);
    ctx.restore();
  }

  // 2) Swept Outer Canopy Arch & Side Struts (never covers mobile side buttons or pause/camera!)
  const archW = Math.max(6, Math.round((compact ? 7 : 12) * dprScale));
  ctx.save();
  // Top thin curved canopy bow
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(width, 0);
  ctx.lineTo(width, archW * 2.1);
  ctx.quadraticCurveTo(cx, archW * 0.35, 0, archW * 2.1);
  ctx.closePath();
  const bowGrad = ctx.createLinearGradient(0, 0, 0, archW * 2.2);
  bowGrad.addColorStop(0, '#091019');
  bowGrad.addColorStop(0.72, '#182433');
  bowGrad.addColorStop(1, '#314458');
  ctx.fillStyle = bowGrad;
  ctx.fill();

  // Left & right angled canopy bow pillars framing the far perimeter cleanly
  const pillarTopX = compact ? width * 0.13 : width * 0.16;
  const pillarBotX = compact ? width * 0.04 : width * 0.055;
  const pillarThick = compact ? 7 : 12;
  ctx.fillStyle = 'rgba(12, 20, 30, 0.90)';
  ctx.strokeStyle = 'rgba(130, 175, 205, 0.32)';
  ctx.lineWidth = 1.2 * dprScale;

  // Left strut
  ctx.beginPath();
  ctx.moveTo(pillarTopX, 0);
  ctx.lineTo(pillarTopX + pillarThick, 0);
  ctx.lineTo(pillarBotX + pillarThick * 1.4, height);
  ctx.lineTo(pillarBotX, height);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Right strut
  ctx.beginPath();
  ctx.moveTo(width - pillarTopX, 0);
  ctx.lineTo(width - pillarTopX - pillarThick, 0);
  ctx.lineTo(width - pillarBotX - pillarThick * 1.4, height);
  ctx.lineTo(width - pillarBotX, height);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 3) Clear Head-Up Display (Combiner Glass) — Quaternion 360° Horizon Pitch Ladder
  const combW = compact ? Math.min(260, width * 0.42) : Math.min(410, width * 0.36);
  const combTop = compact ? height * 0.14 : height * 0.15;
  const combBot = compact ? height * 0.72 : height * 0.74;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - combW * 0.56, combTop, combW * 1.12, combBot - combTop);
  ctx.clip();

  // Subtle translucent glass combiner edge ticks (minimal, open center)
  ctx.strokeStyle = 'rgba(92, 255, 168, 0.24)';
  ctx.lineWidth = 1.2 * dprScale;
  ctx.beginPath();
  ctx.moveTo(cx - combW * 0.42, combTop + 4);
  ctx.lineTo(cx - combW * 0.48, combBot - 16);
  ctx.moveTo(cx + combW * 0.42, combTop + 4);
  ctx.lineTo(cx + combW * 0.48, combBot - 16);
  ctx.stroke();

  // Full 360° pitch ladder rotating cleanly around center with aircraft roll (dark contrast halo for bright skies!)
  const pitchDeg = (pitchRad * 180) / Math.PI;
  const pxPerDeg = (combBot - combTop) / 56;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-rollRad);
  ctx.font = `700 ${fontPx(10)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  ctx.textBaseline = 'middle';

  for (let deg = -90; deg <= 90; deg += 15) {
    const dy = (pitchDeg - deg) * pxPerDeg;
    if (Math.abs(dy) > (combBot - combTop) * 0.54) continue;
    const isHorizon = deg === 0;
    const span = isHorizon ? combW * 0.36 : Math.abs(deg) === 90 ? 22 * dprScale : combW * 0.18;
    const gap = isHorizon ? 20 * dprScale : 14 * dprScale;
    const strokeCol = isHorizon
      ? 'rgba(82, 255, 122, 0.96)'
      : deg < 0
        ? 'rgba(135, 245, 255, 0.90)'
        : 'rgba(104, 255, 146, 0.92)';
    const lineW = isHorizon ? 2.1 * dprScale : 1.45 * dprScale;
    const dash = deg < 0 ? [5 * dprScale, 4 * dprScale] : [];

    const drawRungPath = () => {
      ctx.beginPath();
      ctx.moveTo(-span, dy); ctx.lineTo(-gap, dy);
      ctx.moveTo(gap, dy); ctx.lineTo(span, dy);
      if (!isHorizon) {
        const tickDir = deg > 0 ? 5 * dprScale : -5 * dprScale;
        ctx.moveTo(-span, dy); ctx.lineTo(-span, dy + tickDir);
        ctx.moveTo(span, dy); ctx.lineTo(span, dy + tickDir);
      }
      ctx.stroke();
    };
    ctx.setLineDash(dash);
    ctx.strokeStyle = 'rgba(0, 14, 22, 0.58)';
    ctx.lineWidth = lineW + 2.0 * dprScale;
    drawRungPath();
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = lineW;
    drawRungPath();

    if (!isHorizon) {
      ctx.setLineDash([]);
      const lbl = `${deg > 0 ? '+' : ''}${deg}`;
      ctx.lineWidth = 2.8 * dprScale;
      ctx.strokeStyle = 'rgba(0, 14, 22, 0.72)';
      ctx.fillStyle = deg < 0 ? '#a5f3fc' : '#86efac';
      ctx.textAlign = 'right';
      ctx.strokeText(lbl, -span - 4 * dprScale, dy);
      ctx.fillText(lbl, -span - 4 * dprScale, dy);
      ctx.textAlign = 'left';
      ctx.strokeText(lbl, span + 4 * dprScale, dy);
      ctx.fillText(lbl, span + 4 * dprScale, dy);
    }
  }
  ctx.setLineDash([]);
  ctx.restore();

  // Fixed miniature aircraft nose waterline mark (`-v-`) at HUD center (haloed for bright skies)
  ctx.beginPath();
  ctx.moveTo(cx - 18 * dprScale, cy);
  ctx.lineTo(cx - 6 * dprScale, cy);
  ctx.lineTo(cx, cy + 5 * dprScale);
  ctx.lineTo(cx + 6 * dprScale, cy);
  ctx.lineTo(cx + 18 * dprScale, cy);
  ctx.strokeStyle = 'rgba(0, 14, 22, 0.65)';
  ctx.lineWidth = 3.8 * dprScale;
  ctx.stroke();
  ctx.strokeStyle = '#52ff7a';
  ctx.lineWidth = 1.9 * dprScale;
  ctx.stroke();
  ctx.restore();

  // 4) Compact Lower-Center 3D-Styled Anti-Glare Console + 3 Live Digital MFDs
  // Sized strictly to clear floating joystick zone & SPEED +/− on 800×450 mobile landscape!
  const conW = compact ? Math.min(width < 720 ? 252 : 276, width * 0.43) : Math.min(504, width * 0.42);
  const conH = compact ? 76 : 114;
  const conX = cx - conW * 0.5;
  const conY = height - conH;
  const pad = compact ? 5 : 8;

  ctx.save();
  // Anti-glare angled composite hood trapezoid
  ctx.beginPath();
  ctx.moveTo(conX - (compact ? 14 : 26), height);
  ctx.lineTo(conX - (compact ? 4 : 8), conY + (compact ? 6 : 8));
  ctx.lineTo(conX + conW * 0.14, conY - (compact ? 4 : 6));
  ctx.lineTo(conX + conW * 0.86, conY - (compact ? 4 : 6));
  ctx.lineTo(conX + conW + (compact ? 4 : 8), conY + (compact ? 6 : 8));
  ctx.lineTo(conX + conW + (compact ? 14 : 26), height);
  ctx.closePath();
  const hoodGrad = ctx.createLinearGradient(0, conY - 6, 0, height);
  hoodGrad.addColorStop(0, '#1e2c3b');
  hoodGrad.addColorStop(0.22, '#0d1722');
  hoodGrad.addColorStop(1, '#050b12');
  ctx.fillStyle = hoodGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(130, 185, 220, 0.42)';
  ctx.lineWidth = 1.4 * dprScale;
  ctx.stroke();

  // Subtle glare-shield rim highlight
  ctx.beginPath();
  ctx.moveTo(conX + conW * 0.15, conY - (compact ? 3 : 5));
  ctx.lineTo(conX + conW * 0.85, conY - (compact ? 3 : 5));
  ctx.strokeStyle = 'rgba(125, 246, 255, 0.35)';
  ctx.lineWidth = 1.2 * dprScale;
  ctx.stroke();

  // Divide console into 3 crisp MFDs: Left FLT | Center ADI | Right SYS/WARN
  const mfdY = conY + (compact ? 5 : 8);
  const mfdH = conH - (compact ? 9 : 14);
  const gap = compact ? 5 : 8;
  const adiW = compact ? mfdH * 0.96 : mfdH * 1.04;
  const sideW = (conW - adiW - gap * 2 - pad * 2) * 0.5;
  const leftX = conX + pad;
  const adiX = leftX + sideW + gap;
  const rightX = adiX + adiW + gap;

  // --- LEFT MFD: Live Flight Data (SPD / MACH / ALT / AGL / HDG / G) ---
  roundRectPath(ctx, leftX, mfdY, sideW, mfdH, 5);
  ctx.fillStyle = 'rgba(2, 16, 22, 0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(82, 255, 122, 0.46)';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  const lfPx = compact ? 8.5 : 10.5;
  const lTitle = fontPx(lfPx * 0.85);
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.font = `700 ${lTitle}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  ctx.fillStyle = '#52ff7a';
  ctx.fillText('FLT DATA', leftX + 5, mfdY + 4);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#7df6ff';
  ctx.fillText(`H${String(tel.headingDeg).padStart(3, '0')}°`, leftX + sideW - 5, mfdY + 4);

  const lRow = (rowIdx: number, lbl: string, val: string, color = '#e8ffff') => {
    const ry = mfdY + (compact ? 17 : 23) + rowIdx * (compact ? 12.5 : 17.5);
    ctx.font = `600 ${Math.max(8, Math.round((compact ? 8.2 : 10.2) * dprScale * textScale))}px ui-monospace, monospace`;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(155, 225, 240, 0.72)';
    ctx.fillText(lbl, leftX + 5, ry);
    ctx.textAlign = 'right';
    ctx.fillStyle = color;
    ctx.fillText(val, leftX + sideW - 5, ry);
  };
  lRow(0, 'SPD', `${tel.speedKph}`);
  lRow(1, 'MCH', tel.mach.toFixed(2), tel.mach >= 0.95 ? '#ffd84d' : '#7df6ff');
  lRow(2, 'ALT', `${tel.altMeters}m`);
  lRow(3, 'AGL', `${tel.aglMeters}m`, tel.aglMeters < 60 ? '#ff6b6b' : '#a7f3d0');
  if (!compact) {
    lRow(4, 'G', `${tel.gLoad >= 0 ? '+' : ''}${tel.gLoad.toFixed(1)}G`, Math.abs(tel.gLoad) > 8.5 ? '#ff6b6b' : '#e8ffff');
  }

  // --- CENTER MFD: True Quaternion Attitude Director Indicator (ADI Ball) ---
  roundRectPath(ctx, adiX, mfdY, adiW, mfdH, 5);
  ctx.fillStyle = 'rgba(3, 12, 20, 0.96)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 246, 255, 0.56)';
  ctx.stroke();

  const ballCx = adiX + adiW * 0.5;
  const ballCy = mfdY + mfdH * 0.45;
  const ballR = Math.min(adiW, mfdH) * 0.37;

  ctx.save();
  ctx.beginPath();
  ctx.arc(ballCx, ballCy, ballR, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(ballCx, ballCy);
  ctx.rotate(-rollRad);
  const ballPitchPx = (pitchRad / (Math.PI * 0.5)) * ballR * 1.15;
  // Sky & Earth hemispheres follow full 360° roll & inverted state seamlessly
  const skyGrad = ctx.createLinearGradient(0, -ballR * 2, 0, ballPitchPx);
  skyGrad.addColorStop(0, '#0a4894');
  skyGrad.addColorStop(1, '#38a0e6');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-ballR * 2, -ballR * 3 + ballPitchPx, ballR * 4, ballR * 3);

  const gndGrad = ctx.createLinearGradient(0, ballPitchPx, 0, ballR * 2);
  gndGrad.addColorStop(0, '#7a4f24');
  gndGrad.addColorStop(1, '#2c1d0f');
  ctx.fillStyle = gndGrad;
  ctx.fillRect(-ballR * 2, ballPitchPx, ballR * 4, ballR * 3);

  // Horizon bar + ADI pitch marks
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-ballR * 1.5, ballPitchPx);
  ctx.lineTo(ballR * 1.5, ballPitchPx);
  ctx.stroke();
  ctx.lineWidth = 1.0;
  ctx.strokeStyle = 'rgba(255,255,255,0.68)';
  for (const d of [-30, 30]) {
    const py = ballPitchPx - (d / 90) * ballR * 1.15;
    ctx.beginPath();
    ctx.moveTo(-ballR * 0.42, py);
    ctx.lineTo(ballR * 0.42, py);
    ctx.stroke();
  }
  ctx.restore();

  // Fixed ring + bank pointer + miniature wing reference symbol
  ctx.strokeStyle = HUD_RING_PALETTE.contrastHalo;
  ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.arc(ballCx, ballCy, ballR, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = HUD_RING_PALETTE.radarOuterHex;
  ctx.lineWidth = 1.3;
  ctx.beginPath(); ctx.arc(ballCx, ballCy, ballR, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = '#ffd84d';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(ballCx - ballR * 0.46, ballCy);
  ctx.lineTo(ballCx - 3, ballCy);
  ctx.lineTo(ballCx, ballCy + 3);
  ctx.lineTo(ballCx + 3, ballCy);
  ctx.lineTo(ballCx + ballR * 0.46, ballCy);
  ctx.stroke();

  // Digital attitude readout below ADI ball
  ctx.font = `700 ${Math.max(7.5, Math.round((compact ? 7.8 : 9.4) * dprScale * textScale))}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = tel.inverted ? '#ffd84d' : '#a5f3fc';
  const invTag = tel.inverted ? ' INV' : '';
  ctx.fillText(`P${tel.pitchDeg >= 0 ? '+' : ''}${tel.pitchDeg}° R${tel.rollDeg >= 0 ? '+' : ''}${tel.rollDeg}°${invTag}`, ballCx, mfdY + mfdH - 3);

  // --- RIGHT MFD: Fuel / Health Bars + Live Warning Annunciator Matrix ---
  roundRectPath(ctx, rightX, mfdY, sideW, mfdH, 5);
  ctx.fillStyle = 'rgba(2, 16, 22, 0.94)';
  ctx.fill();
  ctx.strokeStyle = meta.activeWarnings.some((w) => w.priority === 1)
    ? 'rgba(255, 72, 66, 0.85)'
    : 'rgba(82, 255, 122, 0.46)';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  const barX = rightX + 6;
  const barW = sideW - 12;
  const barH = compact ? 5 : 6;
  const drawMiniBar = (bx: number, y: number, bw: number, label: string, pct: number, warn: boolean, mid: boolean) => {
    ctx.textBaseline = 'top';
    ctx.font = `700 ${Math.max(7.2, Math.round((compact ? 7.6 : 9.0) * dprScale * textScale))}px ui-monospace, monospace`;
    ctx.textAlign = 'left';
    ctx.fillStyle = warn ? '#ff8b8b' : '#9be8ff';
    ctx.fillText(label, bx, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e8ffff';
    ctx.fillText(`${pct}%`, bx + bw, y);
    const by = y + (compact ? 8 : 11);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(bx, by, bw, barH);
    ctx.fillStyle = warn ? '#ff3d36' : mid ? '#ffd84d' : '#34d399';
    ctx.fillRect(bx, by, bw * (pct / 100), barH);
  };
  let gridY: number;
  if (compact) {
    const halfGap = 4;
    const halfW = (barW - halfGap) * 0.5;
    drawMiniBar(barX, mfdY + 4, halfW, 'FL', tel.fuelPct, tel.fuelPct < 20, tel.fuelPct < 40);
    drawMiniBar(barX + halfW + halfGap, mfdY + 4, halfW, 'HP', tel.healthPct, tel.healthPct <= 25, tel.healthPct <= 50);
    gridY = mfdY + 20;
  } else {
    drawMiniBar(barX, mfdY + 3, barW, 'FUEL', tel.fuelPct, tel.fuelPct < 20, tel.fuelPct < 40);
    drawMiniBar(barX, mfdY + 24, barW, 'HULL', tel.healthPct, tel.healthPct <= 25, tel.healthPct <= 50);
    gridY = mfdY + 46;
  }

  // Compact Annunciator Warning Lamp Grid (color + symbol + text; respects Reduced Motion)
  const warnSet = new Set(tel.warningCodes);
  const pulseOn = meta.reducedMotion ? true : Math.floor(snapshot.simTimeSec * 4.5) % 2 === 0;
  const cols = 2;
  const rows = 4;
  const cellGap = compact ? 2 : 3;
  const cellW = (barW - cellGap) / cols;
  const cellH = (mfdY + mfdH - 4 - gridY - cellGap * (rows - 1)) / rows;
  ctx.font = `700 ${Math.max(6.2, Math.round((compact ? 6.8 : 7.8) * dprScale * textScale))}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < ANNUNCIATOR_LAMPS.length; i++) {
    const lamp = ANNUNCIATOR_LAMPS[i]!;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const lx = barX + col * (cellW + cellGap);
    const ly = gridY + row * (cellH + cellGap);
    const lit = warnSet.has(lamp.code);
    if (lit) {
      const bright = !lamp.urgent || pulseOn;
      ctx.fillStyle = lamp.urgent
        ? (bright ? 'rgba(220, 38, 38, 0.92)' : 'rgba(130, 20, 20, 0.78)')
        : 'rgba(180, 108, 10, 0.88)';
      ctx.strokeStyle = lamp.urgent ? '#ff9999' : '#ffe484';
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.strokeStyle = 'rgba(125, 246, 255, 0.14)';
    }
    ctx.lineWidth = 0.8;
    ctx.fillRect(lx, ly, cellW, cellH);
    ctx.strokeRect(lx, ly, cellW, cellH);
    ctx.fillStyle = lit ? '#ffffff' : 'rgba(155, 200, 215, 0.28)';
    const sym = lit ? (lamp.urgent ? '▲' : '◆') : '';
    ctx.fillText(compact ? lamp.short : `${sym}${lamp.short}`, lx + cellW * 0.5, ly + cellH * 0.5);
  }

  ctx.restore();
}
