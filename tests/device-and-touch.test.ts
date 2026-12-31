import { describe, expect, it } from 'vitest';
import {
  AircraftTapTracker,
  combineControlAxis,
  computeDefaultSteeringZone,
  computeFloatingStickRadius,
  hitTestAircraftTap,
  isPointInZone,
  isSignificantViewportResize,
  mapStickDisplacement,
  MultiPointerHoldSet,
  VirtualFlightStick,
} from '../src/input/touchControls';
import { quatRotateVec3Into, type MutableVec3 } from '../src/math/quat';
import { FIXED_DT_SEC } from '../src/sim/constants';
import { createInitialFighter, stepFighter6Dof } from '../src/sim/flight';
import { loadGameSettings, saveGameSetting, SETTINGS_KEYS } from '../src/meta/settings';
import { createSafeStorage } from '../src/platform/types';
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
      drawTutorialCallouts(ctx, { stepId: step.id, controls, inputMode: 'touch', touchStickMode: 'fixed' }, geom);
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

describe('Floating joystick regression suite', () => {
  it('computes safe lower-left and mirrored left-handed steering zones across phone & tablet viewports', () => {
    const viewports: ReadonlyArray<readonly [number, number]> = [
      [640, 360], [800, 450], [844, 390], [960, 540], [1024, 768], [1280, 720],
    ];
    for (const [w, h] of viewports) {
      const rightHand = computeDefaultSteeringZone(w, h, 'right', { minTopPx: h * 0.48, oppositeReservePx: 260 });
      expect(rightHand.left).toBe(0);
      expect(rightHand.right).toBeLessThanOrEqual(w - 250);
      expect(rightHand.right - rightHand.left).toBeGreaterThanOrEqual(108);
      expect(rightHand.bottom).toBe(h);
      expect(isPointInZone(rightHand.left + 20, rightHand.bottom - 20, rightHand)).toBe(true);
      expect(isPointInZone(rightHand.right + 10, rightHand.bottom - 20, rightHand)).toBe(false);
      expect(isPointInZone(rightHand.left + 20, rightHand.top - 10, rightHand)).toBe(false);

      const leftHand = computeDefaultSteeringZone(w, h, 'left', { minTopPx: h * 0.48, oppositeReservePx: 260 });
      expect(leftHand.right).toBe(w);
      expect(leftHand.left).toBeGreaterThanOrEqual(250);
      expect(leftHand.right - leftHand.left).toBeGreaterThanOrEqual(108);

      const r = computeFloatingStickRadius(w, h);
      expect(r).toBeGreaterThanOrEqual(42);
      expect(r).toBeLessThanOrEqual(62);
    }
  });

  it('anchors origin at initial touch, supports smooth analog & normalized diagonal steering, and spawns elsewhere on release', () => {
    const stick = new VirtualFlightStick(0.12);
    // Spawn #1 at (120, 340) with radius 50.
    expect(stick.begin(1, 120, 340, 120, 340, 50)).toBe(true);
    expect(stick.originX).toBe(120);
    expect(stick.originY).toBe(340);
    expect(stick.x).toBe(0);
    expect(stick.y).toBe(0);

    // Inside deadzone produces zero steering.
    expect(stick.move(1, 124, 338)).toBe(true);
    expect(stick.x).toBe(0);
    expect(stick.y).toBe(0);

    // Small movement produces gentle analog steering; large movement produces stronger steering.
    stick.move(1, 140, 340); // dx = +20 -> mag = 0.4
    const gentleX = stick.x;
    expect(gentleX).toBeGreaterThan(0.15);
    expect(gentleX).toBeLessThan(0.5);

    stick.move(1, 165, 340); // dx = +45 -> mag = 0.9
    expect(stick.x).toBeGreaterThan(gentleX);
    expect(stick.x).toBeGreaterThan(0.8);

    // Diagonal beyond max radius clamps strictly to unit circle (<= 1.0 magnitude) and knob stays on radius.
    stick.move(1, 320, 140);
    expect(Math.hypot(stick.x, stick.y)).toBeCloseTo(1, 5);
    expect(stick.x).toBeGreaterThan(0.5);
    expect(stick.y).toBeLessThan(-0.5);
    expect(Math.hypot(stick.knobX, stick.knobY)).toBeCloseTo(50, 5);

    // Second pointer cannot steal or cancel active steering.
    expect(stick.begin(2, 60, 280, 60, 280, 50)).toBe(false);
    expect(stick.move(2, 40, 250)).toBe(false);
    expect(stick.end(2)).toBe(false);
    expect(stick.active).toBe(true);
    expect(stick.originX).toBe(120);

    // Release clears steering completely and allows next touch to spawn at a new origin.
    expect(stick.end(1)).toBe(true);
    expect(stick.active).toBe(false);
    expect(stick.engaged).toBe(false);
    expect(stick.begin(3, 210, 290, 210, 290, 50)).toBe(true);
    expect(stick.originX).toBe(210);
    expect(stick.originY).toBe(290);
  });

  it('tracks significant resizes and orientation flips and persists floating/fixed + handedness settings', () => {
    expect(isSignificantViewportResize(800, 450, 810, 455)).toBe(false);
    expect(isSignificantViewportResize(800, 450, 800, 390)).toBe(true); // Browser bar or keyboard resize.
    expect(isSignificantViewportResize(800, 450, 450, 800)).toBe(true); // Portrait rotation.

    const mem = new Map<string, string>();
    const storage = createSafeStorage({
      get length() { return mem.size; },
      clear: () => { mem.clear(); },
      key: (i) => Array.from(mem.keys())[i] ?? null,
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => { mem.set(k, v); },
      removeItem: (k) => { mem.delete(k); },
    });

    // New touch players default to Floating Joystick + Right-Hand layout.
    const fresh = loadGameSettings(storage, 'mobile', 'portal-fast', false);
    expect(fresh.touchStickMode).toBe('floating');
    expect(fresh.touchHandedness).toBe('right');
    expect(fresh.inputMode).toBe('touch');

    // Saving Fixed + Left-Hand persists cleanly across reloads.
    saveGameSetting(storage, 'touchStickMode', 'fixed');
    saveGameSetting(storage, 'touchHandedness', 'left');
    expect(mem.get(SETTINGS_KEYS.touchStickMode)).toBe('fixed');
    expect(mem.get(SETTINGS_KEYS.touchHandedness)).toBe('left');
    const returning = loadGameSettings(storage, 'mobile', 'portal-fast', false);
    expect(returning.touchStickMode).toBe('fixed');
    expect(returning.touchHandedness).toBe('left');
  });

  it('renders floating-mode green tutorial callouts pointing to the steering zone and mirrors left-handed layout', () => {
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
      rect() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      closePath() {},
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
      radarLeft: 680, radarCy: 68, arcR: 261, targetHint: null,
    };
    drawTutorialCallouts(
      ctx,
      {
        stepId: 'steer',
        inputMode: 'touch',
        touchStickMode: 'floating',
        touchHandedness: 'right',
        dimmed: true,
        controls: { 'touch-stick-zone': { left: 0, top: 216, right: 304, bottom: 450 } },
      },
      geom,
    );
    expect(texts.some((t) => t.includes('TOUCH & DRAG · STEER'))).toBe(true);

    texts.length = 0;
    drawTutorialCallouts(
      ctx,
      {
        stepId: 'steer',
        inputMode: 'touch',
        touchStickMode: 'floating',
        touchHandedness: 'left',
        dimmed: true,
        controls: { 'touch-stick-zone': { left: 496, top: 216, right: 800, bottom: 450 } },
      },
      geom,
    );
    expect(texts.some((t) => t.includes('TOUCH & DRAG · STEER'))).toBe(true);
  });

  it('recognizes single aircraft taps while rejecting drags, long presses, cancels, and misses', () => {
    expect(hitTestAircraftTap(400, 260, 400, 250, 60)).toBe(true);
    expect(hitTestAircraftTap(490, 260, 400, 250, 60)).toBe(false);

    const tracker = new AircraftTapTracker();
    // Clean single tap succeeds
    expect(tracker.begin(1, 400, 260, 1000)).toBe(true);
    tracker.move(1, 406, 264);
    expect(tracker.end(1, 406, 264, 1140)).toBe(true);

    // Drag > 14 px rejected
    tracker.begin(2, 400, 260, 2000);
    tracker.move(2, 424, 260);
    expect(tracker.end(2, 424, 260, 2120)).toBe(false);

    // Long press > 380 ms rejected
    tracker.begin(3, 400, 260, 3000);
    expect(tracker.end(3, 401, 260, 3450)).toBe(false);

    // Cancel clears state cleanly
    tracker.begin(4, 400, 260, 4000);
    tracker.cancel(4);
    expect(tracker.end(4, 400, 260, 4050)).toBe(false);

    // Different pointer ignored while owned
    tracker.begin(5, 400, 260, 5000);
    expect(tracker.begin(6, 400, 260, 5020)).toBe(false);
    expect(tracker.end(6, 400, 260, 5060)).toBe(false);
    expect(tracker.end(5, 400, 260, 5080)).toBe(true);
  });

  it('rolls left/right independently via D-pad manualRoll without turning heading, then levels cleanly on release', () => {
    const right: MutableVec3 = { x: 1, y: 0, z: 0 };
    const up: MutableVec3 = { x: 0, y: 1, z: 0 };
    const fwd: MutableVec3 = { x: 0, y: 0, z: -1 };
    const runRoll = (dir: number) => {
      const jet = createInitialFighter(`roll-${dir}`, 'local');
      jet.position.y = 500;
      for (let i = 0; i < 36; i++) {
        stepFighter6Dof(jet, { seq: i + 1, pitch: 0, roll: 0, yaw: 0, manualRoll: dir, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
      }
      quatRotateVec3Into(jet.orientation, 1, 0, 0, right);
      quatRotateVec3Into(jet.orientation, 0, 1, 0, up);
      quatRotateVec3Into(jet.orientation, 0, 0, -1, fwd);
      const bankDuring = (Math.atan2(-right.y, up.y) * 180) / Math.PI;
      const hdgDuring = ((Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI + 360) % 360;
      const signedHdg = hdgDuring > 180 ? hdgDuring - 360 : hdgDuring;
      expect(dir > 0 ? bankDuring : -bankDuring).toBeGreaterThan(75);
      expect(Math.abs(signedHdg)).toBeLessThan(1.5); // Decoupled from turning!

      // Release manualRoll -> autoLevel smoothly returns wings straight to 0°!
      for (let i = 0; i < 150; i++) {
        stepFighter6Dof(jet, { seq: 100 + i, pitch: 0, roll: 0, yaw: 0, throttle: 0.85, afterburner: true }, FIXED_DT_SEC, 0.5, () => 0);
      }
      quatRotateVec3Into(jet.orientation, 1, 0, 0, right);
      quatRotateVec3Into(jet.orientation, 0, 1, 0, up);
      const bankAfter = (Math.atan2(-right.y, up.y) * 180) / Math.PI;
      expect(Math.abs(bankAfter)).toBeLessThan(1.5);
    };
    runRoll(1);  // Right D-pad ▶
    runRoll(-1); // Left D-pad ◀
  });
});
