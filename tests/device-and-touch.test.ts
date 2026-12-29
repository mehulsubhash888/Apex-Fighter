import { describe, expect, it } from 'vitest';
import {
  combineControlAxis,
  mapStickDisplacement,
  MultiPointerHoldSet,
  VirtualFlightStick,
} from '../src/input/touchControls';
import { CrazyGamesPlatformAdapter } from '../src/platform/crazygames';
import { PokiPlatformAdapter } from '../src/platform/poki';
import { detectFallbackDeviceType, resolveInitialInputMode } from '../src/platform/types';
import { TUTORIAL_STEPS } from '../src/meta/tutorial';
import { drawTutorialCallouts, type TutorialHudGeometry } from '../src/render/tutorialCallouts';

describe('Device type detection & hybrid control selection', () => {
  it('keeps touchscreen laptops on desktop keyboard mode unless explicitly overridden', () => {
    // Laptop with mouse/trackpad primary pointer + touchscreen hardware.
    const touchLaptop = detectFallbackDeviceType({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0',
      maxTouchPoints: 10,
      coarsePointer: false,
      noHover: false,
      minViewportPx: 1080,
    });
    expect(touchLaptop).toBe('desktop');
    expect(resolveInitialInputMode(touchLaptop, null)).toBe('keyboard');
    expect(resolveInitialInputMode(touchLaptop, 'touch')).toBe('touch');

    const phone = detectFallbackDeviceType({
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
      maxTouchPoints: 5,
      coarsePointer: true,
      noHover: true,
      uaDataMobile: true,
      minViewportPx: 412,
    });
    expect(phone).toBe('mobile');
    expect(resolveInitialInputMode(phone, null)).toBe('touch');
    expect(resolveInitialInputMode(phone, 'keyboard')).toBe('keyboard');

    const ipad = detectFallbackDeviceType({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      maxTouchPoints: 5,
      coarsePointer: true,
      noHover: true,
      minViewportPx: 820,
    });
    expect(ipad).toBe('tablet');
    expect(resolveInitialInputMode(ipad, null)).toBe('touch');
  });

  it('reads documented device types from CrazyGames SDK v3 and Poki SDK v2 safely', async () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: unknown }).window = {
        CrazyGames: {
          SDK: {
            environment: 'local',
            init: async () => {},
            user: {
              getSystemInfo: async () => ({ device: { type: 'tablet' } }),
            },
          },
        },
      };
      const cg = new CrazyGamesPlatformAdapter(null);
      await cg.init();
      expect(cg.deviceType).toBe('tablet');

      for (const expected of ['desktop', 'tablet', 'mobile'] as const) {
        (globalThis as { window?: unknown }).window = {
          PokiSDK: {
            init: async () => {},
            getDeviceInfo: () => ({ category: expected }),
          },
        };
        const poki = new PokiPlatformAdapter(null);
        await poki.init();
        expect(poki.deviceType).toBe(expected);
      }

      // Missing, non-function, throwing, or invalid getDeviceInfo safely falls back without throwing.
      const prevNav = (globalThis as { navigator?: unknown }).navigator;
      const badCases: Array<Record<string, unknown>> = [
        { init: async () => {} },
        { init: async () => {}, getDeviceInfo: 'not-a-fn' },
        { init: async () => {}, getDeviceInfo: () => { throw new Error('boom'); } },
        { init: async () => {}, getDeviceInfo: () => ({ category: 'fridge' }) },
        { init: async () => {}, getDeviceInfo: () => null },
      ];
      for (const sdk of badCases) {
        (globalThis as { window?: unknown }).window = {
          PokiSDK: sdk,
          matchMedia: (q: string) => ({ matches: q === '(pointer: fine)' ? true : false }),
          innerWidth: 1440,
          innerHeight: 900,
        };
        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0', maxTouchPoints: 10 },
        });
        const pokiFallback = new PokiPlatformAdapter(null);
        await pokiFallback.init();
        // Touchscreen laptop fallback must stay desktop!
        expect(pokiFallback.deviceType).toBe('desktop');
      }
      if (prevNav !== undefined) {
        Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
      }
    } finally {
      (globalThis as { window?: unknown }).window = prevWin;
    }
  });
});

describe('Pointer-safe touch controls', () => {
  it('applies deadzone, clamps radial travel, ignores secondary pointers, and resets cleanly on cancel', () => {
    const dead = mapStickDisplacement(3, 2, 50, 0.12);
    expect(dead.x).toBe(0);
    expect(dead.y).toBe(0);

    const clamped = mapStickDisplacement(200, 0, 50, 0.12);
    expect(clamped.x).toBeCloseTo(1, 5);
    expect(clamped.knobX).toBeCloseTo(50, 5);

    const stick = new VirtualFlightStick(0.12);
    expect(stick.begin(1, 100, 100, 100, 100, 40)).toBe(true);
    // Second thumb cannot hijack the active steering stick.
    expect(stick.begin(2, 140, 100, 100, 100, 40)).toBe(false);
    expect(stick.move(2, 140, 100)).toBe(false);
    expect(stick.move(1, 100, 60)).toBe(true); // Up -> y = -1
    expect(stick.y).toBeCloseTo(-1, 5);
    expect(stick.engaged).toBe(true);
    // Ending wrong pointer leaves stick active; ending owning pointer resets completely.
    expect(stick.end(2)).toBe(false);
    expect(stick.active).toBe(true);
    expect(stick.end(1)).toBe(true);
    expect(stick.active).toBe(false);
    expect(stick.x).toBe(0);
    expect(stick.y).toBe(0);
    expect(stick.knobX).toBe(0);
    expect(stick.knobY).toBe(0);
  });

  it('tracks multi-pointer holds independently and combines keyboard + touch axes cleanly', () => {
    const hold = new MultiPointerHoldSet();
    hold.press(10);
    hold.press(11);
    expect(hold.isHeld).toBe(true);
    expect(hold.release(10)).toBe(true);
    expect(hold.isHeld).toBe(true);
    expect(hold.release(11)).toBe(false);
    expect(hold.isHeld).toBe(false);
    hold.press(12);
    hold.clear();
    expect(hold.isHeld).toBe(false);

    expect(combineControlAxis(1, 0.8)).toBe(1);
    expect(combineControlAxis(-1, -0.5)).toBe(-1);
    expect(combineControlAxis(0, -0.6)).toBeCloseTo(-0.6, 5);
  });

  it('renders touch-specific green callouts pointing to the stick and buttons at 800x450', () => {
    const texts: string[] = [];
    const ctx = {
      font: '11px monospace',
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
      arc() {},
      fill() {},
      stroke() {},
      measureText(s: string) { return { width: s.length * 6.8 }; },
      strokeText() {},
      fillText(t: string) { texts.push(t); },
    } as unknown as CanvasRenderingContext2D;

    const geom: TutorialHudGeometry = {
      width: 800, height: 450, dprScale: 0.75, cx: 400, cy: 216, pipY: 237,
      fpmX: 400, fpmY: 216, speedPillX: 185, speedPillY: 208, altPillX: 615, altPillY: 208,
      radarLeft: 680, radarCy: 68, arcR: 261, targetHint: { x: 540, y: 140, locked: true },
    };
    const controls = {
      'btn-boost': { left: 556, top: 396, right: 628, bottom: 440 },
      'btn-brake': { left: 636, top: 396, right: 708, bottom: 440 },
      'touch-stick': { left: 14, top: 330, right: 122, bottom: 438 },
      'slot-cannon': { left: 716, top: 275, right: 790, bottom: 323 },
      'slot-aim': { left: 716, top: 163, right: 790, bottom: 211 },
      'slot-agm': { left: 716, top: 219, right: 790, bottom: 267 },
      'slot-flare': { left: 12, top: 189, right: 86, bottom: 237 },
      'cam-chip': { left: 74, top: 14, right: 152, bottom: 42 },
      'pause-btn': { left: 12, top: 10, right: 70, bottom: 56 },
    };

    for (const step of TUTORIAL_STEPS) {
      drawTutorialCallouts(ctx, { stepId: step.id, controls, inputMode: 'touch' }, geom);
    }
    expect(texts.some((t) => t.includes('DRAG · STEER JET'))).toBe(true);
    expect(texts.some((t) => t.includes('HOLD · SPEED UP'))).toBe(true);
    expect(texts.some((t) => t.includes('HOLD · 30MM CANNON'))).toBe(true);
    expect(texts.some((t) => t.includes('TAP · AIR MISSILE'))).toBe(true);
    expect(texts.some((t) => t.includes('TAP · FLARES'))).toBe(true);
    expect(texts.some((t) => t.includes('TAP · PAUSE'))).toBe(true);
    expect(texts.some((t) => t.includes('[SHIFT/+]'))).toBe(false);
  });
});
