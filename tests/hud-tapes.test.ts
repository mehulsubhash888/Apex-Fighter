import { describe, expect, it } from 'vitest';
import {
  ALT_TAPE_MAJOR_M,
  ALT_TAPE_MINOR_M,
  drawMovingTape,
  mapTapeDyToArcPoint,
  SPEED_TAPE_MAJOR_KPH,
  SPEED_TAPE_MINOR_KPH,
  tapeFadeAlpha,
  tapeValueToDy,
  type ArcTapeGeometry,
} from '../src/render/hudTapes';

interface CapturedDraw {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly font: string;
}

function captureTapeDraws(value: number, side: 'left' | 'right', opts?: {
  minValue?: number;
  maxValue?: number;
  minorStep?: number;
  majorStep?: number;
  pxPerUnit?: number;
  halfSpanPx?: number;
  datumWarnValue?: number;
  maskMinDy?: number;
  maskMaxDy?: number;
  width?: number;
  height?: number;
}): { draws: CapturedDraw[]; strokes: number } {
  const draws: CapturedDraw[] = [];
  let strokes = 0;
  const height = opts?.height ?? 720;
  const width = opts?.width ?? 1280;
  const dprScale = Math.max(0.75, Math.min(2, height / 720));
  const arcR = Math.min(width * 0.37, height * 0.58);
  const cx = width * 0.5;
  const cy = height * 0.48;
  const geom: ArcTapeGeometry = {
    cx,
    cy,
    arcR,
    pointerY: cy - 10 * dprScale,
    dprScale,
    fontPx: Math.max(11, Math.round(10.5 * dprScale)),
  };
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'round',
    textAlign: 'left',
    textBaseline: 'middle',
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() { strokes += 1; },
    strokeText() {},
    fillText(this: { font: string }, text: string, x: number, y: number) {
      draws.push({ text, x, y, font: this.font });
    },
  } as unknown as CanvasRenderingContext2D;

  drawMovingTape(
    ctx,
    {
      value,
      minValue: opts?.minValue ?? 0,
      maxValue: opts?.maxValue ?? 4000,
      minorStep: opts?.minorStep ?? (side === 'left' ? SPEED_TAPE_MINOR_KPH : ALT_TAPE_MINOR_M),
      majorStep: opts?.majorStep ?? (side === 'left' ? SPEED_TAPE_MAJOR_KPH : ALT_TAPE_MAJOR_M),
      pxPerUnit: opts?.pxPerUnit ?? (side === 'left' ? 0.56 : 1.12) * Math.max(0.78, dprScale),
      halfSpanPx: opts?.halfSpanPx ?? Math.min(arcR * 0.48, height < 540 ? 124 : 196),
      side,
      datumWarnValue: opts?.datumWarnValue,
      maskMinDy: opts?.maskMinDy ?? -22,
      maskMaxDy: opts?.maskMaxDy ?? (side === 'left' ? 68 : 40),
    },
    geom,
  );
  return { draws, strokes };
}

describe('Moving speed & altitude HUD tapes', () => {
  it('scrolls higher values downward toward the fixed pointer as speed and altitude increase', () => {
    // At speed 1500, tick 1600 is ABOVE pointer (-56 px). At 1560, tick 1600 moves down closer to pointer (-22.4 px).
    const dyAt1500 = tapeValueToDy(1500, 1600, 0.56);
    const dyAt1560 = tapeValueToDy(1560, 1600, 0.56);
    expect(dyAt1500).toBeCloseTo(-56, 4);
    expect(dyAt1560).toBeCloseTo(-22.4, 4);
    expect(dyAt1560).toBeGreaterThan(dyAt1500);

    // Sub-pixel smooth motion for fractional changes.
    const dyA = tapeValueToDy(300.2, 350, 1.12);
    const dyB = tapeValueToDy(300.7, 350, 1.12);
    expect(dyB - dyA).toBeCloseTo(0.56, 4);

    // Edge fade hits 1 near center and 0 at/beyond halfSpan.
    expect(tapeFadeAlpha(0, 180)).toBe(1);
    expect(tapeFadeAlpha(180, 180)).toBe(0);
    expect(tapeFadeAlpha(220, 180)).toBe(0);
  });

  it('locks the tick matching current value dead-center on the fixed pointerY along both arcs', () => {
    const geom: ArcTapeGeometry = { cx: 640, cy: 345.6, arcR: 417.6, pointerY: 335.6, dprScale: 1, fontPx: 11 };
    const pLeft = mapTapeDyToArcPoint(0, 'left', geom);
    const pRight = mapTapeDyToArcPoint(0, 'right', geom);
    expect(pLeft?.y).toBeCloseTo(geom.pointerY, 4);
    expect(pRight?.y).toBeCloseTo(geom.pointerY, 4);
    expect(pLeft!.x).toBeLessThan(geom.cx);
    expect(pRight!.x).toBeGreaterThan(geom.cx);
  });

  it('moves actual speed labels downward on acceleration and altitude labels upward on dive without masking collisions', () => {
    const spdSlow = captureTapeDraws(1420, 'left');
    const spdFast = captureTapeDraws(1490, 'left');
    const y1600Slow = spdSlow.draws.find((d) => d.text === '1600')!.y;
    const y1600Fast = spdFast.draws.find((d) => d.text === '1600')!.y;
    expect(y1600Fast).toBeGreaterThan(y1600Slow);
    // Pill cutout keeps 1400/1500 out of the central fixed pill/FUEL band when speed is 1490.
    expect(spdFast.draws.some((d) => d.text === '1500')).toBe(false);

    const altHigh = captureTapeDraws(320, 'right', { datumWarnValue: 0 });
    const altLow = captureTapeDraws(250, 'right', { datumWarnValue: 0 });
    const y200High = altHigh.draws.find((d) => d.text === '200')!.y;
    const y200Low = altLow.draws.find((d) => d.text === '200')!.y;
    expect(y200Low).toBeLessThan(y200High);

    // Clamps out negative altitudes below sea level.
    const nearSea = captureTapeDraws(40, 'right', { datumWarnValue: 0, width: 800, height: 450, maskMinDy: -21, maskMaxDy: 38 });
    expect(nearSea.draws.every((d) => Number(d.text) >= 0)).toBe(true);
    expect(nearSea.draws.every((d) => /11px/.test(d.font))).toBe(true);
    expect(nearSea.strokes).toBeGreaterThan(10);
  });
});
