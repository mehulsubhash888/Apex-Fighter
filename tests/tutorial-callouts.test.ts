import { describe, expect, it } from 'vitest';
import {
  clampTutorialFontPx,
  drawTutorialCallouts,
  TUTORIAL_CALLOUT_COLOR,
  type TutorialHudGeometry,
} from '../src/render/tutorialCallouts';
import { TUTORIAL_STEPS } from '../src/meta/tutorial';

function createMockCtx() {
  const texts: { text: string; font: string; fillStyle: string; x: number; y: number }[] = [];
  let arcs = 0;
  let strokes = 0;
  const ctx = {
    font: '12px monospace',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() { arcs += 1; },
    fill() {},
    stroke() { strokes += 1; },
    measureText(s: string) { return { width: s.length * 7.2 }; },
    strokeText() {},
    fillText(this: { font: string; fillStyle: string }, text: string, x: number, y: number) {
      texts.push({ text, font: this.font, fillStyle: this.fillStyle, x, y });
    },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, texts, getArcs: () => arcs, getStrokes: () => strokes };
}

function sampleGeometry(width: number, height: number): TutorialHudGeometry {
  const dprScale = Math.max(0.75, Math.min(2, height / 720));
  return {
    width,
    height,
    dprScale,
    cx: width * 0.5,
    cy: height * 0.48,
    pipY: height * 0.48 + 28 * dprScale,
    fpmX: width * 0.5,
    fpmY: height * 0.48,
    speedPillX: width * 0.22,
    speedPillY: height * 0.47,
    altPillX: width * 0.78,
    altPillY: height * 0.47,
    radarLeft: width - 120,
    radarCy: 68,
    arcR: Math.min(width * 0.37, height * 0.58),
    targetHint: { x: width * 0.30, y: height * 0.30, locked: true },
  };
}

describe('Tutorial green callout overlay', () => {
  it('enforces >= 11 px text at 800x450 and scales cleanly at 1280x720', () => {
    expect(clampTutorialFontPx(0.75)).toBeGreaterThanOrEqual(11);
    expect(clampTutorialFontPx(1.0)).toBeGreaterThanOrEqual(12);
  });

  it('draws green pointer callouts and dots only for each active step without clipping', () => {
    const controls = {
      'btn-boost': { left: 600, top: 400, right: 680, bottom: 438 },
      'btn-brake': { left: 688, top: 400, right: 768, bottom: 438 },
      'slot-cannon': { left: 716, top: 275, right: 790, bottom: 323 },
      'slot-aim': { left: 716, top: 163, right: 790, bottom: 211 },
      'slot-agm': { left: 716, top: 219, right: 790, bottom: 267 },
      'slot-flare': { left: 10, top: 201, right: 84, bottom: 249 },
      'cam-chip': { left: 74, top: 14, right: 170, bottom: 42 },
      'pause-btn': { left: 12, top: 10, right: 70, bottom: 56 },
    };

    for (const step of TUTORIAL_STEPS) {
      const mock = createMockCtx();
      const geom = sampleGeometry(800, 450);
      drawTutorialCallouts(mock.ctx, { stepId: step.id, controls }, geom);
      expect(mock.texts.length).toBeGreaterThanOrEqual(2);
      expect(mock.texts.length).toBeLessThanOrEqual(4);
      expect(mock.getArcs()).toBeGreaterThanOrEqual(mock.texts.length * 3);
      expect(mock.getStrokes()).toBeGreaterThanOrEqual(mock.texts.length * 2);
      for (const item of mock.texts) {
        expect(item.fillStyle.toLowerCase()).toBe(TUTORIAL_CALLOUT_COLOR);
        const match = /(\d+(?:\.\d+)?)px/.exec(item.font);
        expect(match).not.toBeNull();
        expect(Number(match?.[1])).toBeGreaterThanOrEqual(11);
        expect(item.y).toBeGreaterThanOrEqual(12);
        expect(item.y).toBeLessThanOrEqual(450 - 30);
      }
    }
  });
});
