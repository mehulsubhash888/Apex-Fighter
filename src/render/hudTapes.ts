export interface MovingTapeSpec {
  /** Current real, unrounded value (e.g. displayed kph or altitude meters). */
  readonly value: number;
  /** Minimum meaningful value shown on the tape (e.g. 0 for altitude / speed). */
  readonly minValue: number;
  /** Maximum value shown on the tape. */
  readonly maxValue: number;
  /** Minor tick spacing in real units. */
  readonly minorStep: number;
  /** Major labeled tick spacing in real units (integer multiple of minorStep). */
  readonly majorStep: number;
  /** Vertical pixels per real unit (higher = faster, more visible tape motion). */
  readonly pxPerUnit: number;
  /** Half height of the visible curved tape window around the fixed pointer (px). */
  readonly halfSpanPx: number;
  /** Which side of the HUD arc this tape rides on. */
  readonly side: 'left' | 'right';
  /** Highlight a datum value (e.g. 0m sea level) in warning red/amber. */
  readonly datumWarnValue?: number | undefined;
  /** Vertical band relative to pointerY where labels are hidden to keep pills/sub-labels clear. */
  readonly maskMinDy: number;
  readonly maskMaxDy: number;
}

export interface ArcTapeGeometry {
  readonly cx: number;
  readonly cy: number;
  readonly arcR: number;
  readonly pointerY: number;
  readonly dprScale: number;
  readonly fontPx: number;
}

export interface TapePoint {
  readonly x: number;
  readonly y: number;
  readonly nx: number; // Inward unit normal toward cockpit center
  readonly ny: number;
  readonly dy: number; // Signed pixel offset from fixed pointerY (- = up, + = down)
  readonly alpha: number;
}

export const SPEED_TAPE_MINOR_KPH = 20;
export const SPEED_TAPE_MAJOR_KPH = 100;
export const ALT_TAPE_MINOR_M = 10;
export const ALT_TAPE_MAJOR_M = 50;

/**
 * Pure scale helper matching real avionics tapes:
 * Higher values sit above (-Y) the fixed pointer and scroll downward (+Y) as value rises.
 */
export function tapeValueToDy(currentValue: number, tickValue: number, pxPerUnit: number): number {
  if (!Number.isFinite(currentValue) || !Number.isFinite(tickValue) || !Number.isFinite(pxPerUnit)) {
    return 0;
  }
  return (currentValue - tickValue) * pxPerUnit;
}

export function tapeFadeAlpha(absDy: number, halfSpanPx: number): number {
  if (halfSpanPx <= 0 || absDy >= halfSpanPx) return 0;
  const fadeStart = halfSpanPx * 0.62;
  if (absDy <= fadeStart) return 1;
  const t = Math.min(1, Math.max(0, (absDy - fadeStart) / Math.max(1e-3, halfSpanPx - fadeStart)));
  return 1 - t * t * (3 - 2 * t);
}

/**
 * Maps a signed vertical offset from the fixed pointerY onto the exact curved HUD arc
 * so the tick matching `currentValue` always lands dead-center on the stationary arrow tip.
 */
export function mapTapeDyToArcPoint(
  dy: number,
  side: 'left' | 'right',
  geom: ArcTapeGeometry,
): TapePoint | null {
  const alpha = tapeFadeAlpha(Math.abs(dy), Math.min(geom.arcR * 0.56, Math.max(geom.arcR * 0.44, 1)));
  if (alpha <= 0) return null;
  const relY = geom.pointerY + dy - geom.cy;
  const sinA = relY / Math.max(geom.arcR, 1);
  if (Math.abs(sinA) >= 0.88) return null;
  const cosA = Math.sqrt(Math.max(0, 1 - sinA * sinA));
  const sx = side === 'left' ? -cosA : cosA;
  return {
    x: geom.cx + sx * geom.arcR,
    y: geom.cy + sinA * geom.arcR,
    nx: -sx,
    ny: -sinA,
    dy,
    alpha,
  };
}

/**
 * Draws a smooth, continuously scrolling curved speed or altitude tape anchored strictly to real
 * simulation telemetry, with a stationary pointer mark locked at `geom.pointerY`.
 * Zero heap allocations per frame inside the tick loop.
 */
export function drawMovingTape(
  ctx: CanvasRenderingContext2D,
  spec: MovingTapeSpec,
  geom: ArcTapeGeometry,
): void {
  const value = Number.isFinite(spec.value) ? spec.value : spec.minValue;
  if (spec.minorStep <= 0 || spec.majorStep <= 0 || spec.pxPerUnit <= 0 || spec.halfSpanPx <= 0) return;

  const visibleHalfRange = spec.halfSpanPx / spec.pxPerUnit;
  const startRaw = Math.max(spec.minValue, value - visibleHalfRange);
  const endRaw = Math.min(spec.maxValue, value + visibleHalfRange);
  const firstIdx = Math.ceil(startRaw / spec.minorStep);
  const lastIdx = Math.floor(endRaw / spec.minorStep);
  const majorRatio = Math.max(1, Math.round(spec.majorStep / spec.minorStep));

  const minorLen = Math.max(5, 6 * geom.dprScale);
  const majorLen = Math.max(10, 12 * geom.dprScale);
  const labelGap = Math.max(4, 4.5 * geom.dprScale);
  const invR = 1 / Math.max(geom.arcR, 1);
  const sideSign = spec.side === 'left' ? -1 : 1;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.font = `700 ${geom.fontPx}px ui-monospace, SFMono-Regular, Consolas, monospace`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = spec.side === 'left' ? 'left' : 'right';

  for (let i = firstIdx; i <= lastIdx; i++) {
    const tickVal = i * spec.minorStep;
    const dy = tapeValueToDy(value, tickVal, spec.pxPerUnit);
    const alpha = tapeFadeAlpha(Math.abs(dy), spec.halfSpanPx);
    if (alpha <= 0.02) continue;

    const relY = geom.pointerY + dy - geom.cy;
    const sinA = relY * invR;
    if (Math.abs(sinA) >= 0.88) continue;
    const cosA = Math.sqrt(Math.max(0, 1 - sinA * sinA));
    const sx = sideSign * cosA;
    const x0 = geom.cx + sx * geom.arcR;
    const y0 = geom.cy + sinA * geom.arcR;
    const nx = -sx;
    const ny = -sinA;

    const isMajor = Math.abs(i) % majorRatio === 0;
    const isMid = !isMajor && majorRatio >= 4 && Math.abs(i) % Math.floor(majorRatio / 2) === 0;
    const isDatumWarn = spec.datumWarnValue !== undefined && Math.abs(tickVal - spec.datumWarnValue) < 1e-3;
    const len = isMajor ? majorLen : isMid ? (minorLen + majorLen) * 0.5 : minorLen;

    const x1 = x0 + nx * len;
    const y1 = y0 + ny * len;

    // Subtle dark backing stroke keeps bright cyan/white ticks crisp across bright clouds and water glare.
    ctx.strokeStyle = `rgba(2, 16, 28, ${(alpha * 0.72).toFixed(3)})`;
    ctx.lineWidth = (isMajor ? 3.6 : 2.6) * Math.max(0.8, geom.dprScale);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    ctx.strokeStyle = isDatumWarn
      ? `rgba(255, 96, 92, ${alpha.toFixed(3)})`
      : isMajor
        ? `rgba(232, 255, 255, ${(alpha * 0.96).toFixed(3)})`
        : `rgba(125, 246, 255, ${(alpha * 0.78).toFixed(3)})`;
    ctx.lineWidth = (isMajor ? 1.8 : 1.2) * Math.max(0.85, geom.dprScale);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // Only draw moving numeric values outside the pill & sub-readout vertical bands.
    if (isMajor && (dy < spec.maskMinDy || dy > spec.maskMaxDy)) {
      const lx = x1 + nx * labelGap;
      const ly = y1 + ny * labelGap;
      const txt = `${Math.round(tickVal)}`;
      ctx.strokeStyle = `rgba(2, 16, 28, ${(alpha * 0.88).toFixed(3)})`;
      ctx.lineWidth = 3.0;
      ctx.strokeText(txt, lx, ly);
      ctx.fillStyle = isDatumWarn
        ? `rgba(255, 130, 125, ${alpha.toFixed(3)})`
        : `rgba(230, 252, 255, ${(alpha * 0.95).toFixed(3)})`;
      ctx.fillText(txt, lx, ly);
    }
  }

  // Stationary reference pointer tick glued to the arc at `geom.pointerY` (never moves!).
  const pRelY = geom.pointerY - geom.cy;
  const pSin = pRelY * invR;
  if (Math.abs(pSin) < 0.88) {
    const pCos = Math.sqrt(Math.max(0, 1 - pSin * pSin));
    const px = geom.cx + sideSign * pCos * geom.arcR;
    const py = geom.cy + pSin * geom.arcR;
    const inX = -sideSign;
    ctx.strokeStyle = 'rgba(2, 16, 28, 0.9)';
    ctx.lineWidth = 4.4 * Math.max(0.85, geom.dprScale);
    ctx.beginPath();
    ctx.moveTo(px - inX * 3, py);
    ctx.lineTo(px + inX * (majorLen + 4 * geom.dprScale), py);
    ctx.stroke();
    ctx.strokeStyle = '#7df6ff';
    ctx.lineWidth = 2.2 * Math.max(0.85, geom.dprScale);
    ctx.beginPath();
    ctx.moveTo(px - inX * 3, py);
    ctx.lineTo(px + inX * (majorLen + 4 * geom.dprScale), py);
    ctx.stroke();
  }

  ctx.restore();
}
