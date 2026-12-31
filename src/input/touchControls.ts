/**
 * Lightweight, pointer-safe virtual flight stick and hold-button state tracker.
 * Supports both floating (spawns at initial thumb touch) and fixed modes,
 * plus configurable handedness, deadzone, radius clamping, and strict pointerId
 * ownership so multi-touch and interrupted touches never stick controls on.
 */
export type TouchStickMode = 'floating' | 'fixed';
export type TouchHandedness = 'right' | 'left';

export interface StickAxes {
  /** -1 = left, +1 = right */
  readonly x: number;
  /** -1 = up (climb in arcade), +1 = down (dive in arcade) */
  readonly y: number;
  readonly active: boolean;
}

export interface SteeringZoneBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface SteeringZoneOptions {
  readonly safeLeft?: number;
  readonly safeRight?: number;
  readonly safeTop?: number;
  readonly safeBottom?: number;
  /** Fraction of playable viewport width reserved for steering (default 0.38). */
  readonly widthRatio?: number;
  /** Starting top edge as a fraction of viewport height (default 0.48). */
  readonly topRatio?: number;
  /** Hard upper boundary in CSS px so the zone clears side buttons (e.g. Flare slot). */
  readonly minTopPx?: number;
  /** Hard inner boundary clearance in CSS px so the zone never overlaps Throttle/HUD controls. */
  readonly oppositeReservePx?: number;
}

export const DEFAULT_STICK_DEADZONE = 0.12;

export function mapStickDisplacement(
  dx: number,
  dy: number,
  maxRadius: number,
  deadzone = DEFAULT_STICK_DEADZONE,
): { readonly x: number; readonly y: number; readonly knobX: number; readonly knobY: number } {
  const safeMax = Math.max(1, maxRadius);
  const safeDead = Math.max(0, Math.min(0.45, deadzone));
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist) || dist < 1e-4) {
    return { x: 0, y: 0, knobX: 0, knobY: 0 };
  }
  const clampedDist = Math.min(dist, safeMax);
  const ux = dx / dist;
  const uy = dy / dist;
  const knobX = ux * clampedDist;
  const knobY = uy * clampedDist;
  const mag = clampedDist / safeMax;
  if (mag <= safeDead) {
    return { x: 0, y: 0, knobX, knobY };
  }
  const rescaled = Math.min(1, (mag - safeDead) / Math.max(1e-4, 1 - safeDead));
  // Normalize direction so diagonal drags never exceed unit magnitude.
  const outX = ux * rescaled;
  const outY = uy * rescaled;
  const outMag = Math.hypot(outX, outY);
  if (outMag > 1) {
    return { x: outX / outMag, y: outY / outMag, knobX, knobY };
  }
  return { x: outX, y: outY, knobX, knobY };
}

export function computeFloatingStickRadius(viewportW: number, viewportH: number): number {
  const shortSide = Math.max(240, Math.min(viewportW, viewportH));
  return Math.round(Math.max(42, Math.min(62, shortSide * 0.135)));
}

export function computeDefaultSteeringZone(
  viewportW: number,
  viewportH: number,
  handedness: TouchHandedness = 'right',
  options?: SteeringZoneOptions,
): SteeringZoneBounds {
  const safeLeft = Math.max(0, options?.safeLeft ?? 0);
  const safeRight = Math.max(0, options?.safeRight ?? 0);
  const safeTop = Math.max(0, options?.safeTop ?? 0);
  const safeBottom = Math.max(0, options?.safeBottom ?? 0);
  const widthRatio = Math.max(0.22, Math.min(0.46, options?.widthRatio ?? 0.38));
  const topRatio = Math.max(0.36, Math.min(0.72, options?.topRatio ?? 0.48));
  const oppReserve = Math.max(0, options?.oppositeReservePx ?? 0);

  const playableW = Math.max(120, viewportW - safeLeft - safeRight);
  const maxWidthByReserve = Math.max(108, playableW - oppReserve);
  const zoneW = Math.round(Math.min(playableW * widthRatio, 380, maxWidthByReserve));
  const desiredTop = Math.max(safeTop + 60, viewportH * topRatio, options?.minTopPx ?? 0);
  const maxTop = Math.max(safeTop + 60, viewportH - safeBottom - 110);
  const top = Math.round(Math.min(desiredTop, maxTop));
  const bottom = Math.round(Math.max(top + 88, viewportH - safeBottom));

  if (handedness === 'left') {
    const right = Math.round(viewportW - safeRight);
    return { left: Math.round(Math.max(safeLeft, right - zoneW)), top, right, bottom };
  }
  const left = Math.round(safeLeft);
  return { left, top, right: Math.round(Math.min(viewportW - safeRight, left + zoneW)), bottom };
}

export function isPointInZone(x: number, y: number, zone: SteeringZoneBounds): boolean {
  return x >= zone.left && x <= zone.right && y >= zone.top && y <= zone.bottom;
}

export function isSignificantViewportResize(
  prevW: number,
  prevH: number,
  nextW: number,
  nextH: number,
  thresholdPx = 40,
): boolean {
  const prevPortrait = prevH > prevW;
  const nextPortrait = nextH > nextW;
  if (prevPortrait !== nextPortrait) return true;
  return Math.abs(nextW - prevW) >= thresholdPx || Math.abs(nextH - prevH) >= thresholdPx;
}

export class MultiPointerHoldSet {
  private readonly pointers = new Set<number>();

  public press(pointerId: number): boolean {
    this.pointers.add(pointerId);
    return true;
  }

  public release(pointerId: number): boolean {
    this.pointers.delete(pointerId);
    return this.pointers.size > 0;
  }

  public clear(): void {
    this.pointers.clear();
  }

  public get isHeld(): boolean {
    return this.pointers.size > 0;
  }
}

export class VirtualFlightStick {
  public x = 0;
  public y = 0;
  public knobX = 0;
  public knobY = 0;
  public originX = 0;
  public originY = 0;
  public maxRadius = 40;
  public activePointerId: number | null = null;
  private readonly deadzone: number;

  constructor(deadzone = DEFAULT_STICK_DEADZONE) {
    this.deadzone = deadzone;
  }

  public get active(): boolean {
    return this.activePointerId !== null;
  }

  public get engaged(): boolean {
    return this.x !== 0 || this.y !== 0;
  }

  public begin(
    pointerId: number,
    clientX: number,
    clientY: number,
    centerX: number,
    centerY: number,
    maxRadius: number,
  ): boolean {
    if (this.activePointerId !== null) return false;
    this.activePointerId = pointerId;
    this.originX = centerX;
    this.originY = centerY;
    this.maxRadius = Math.max(16, maxRadius);
    this.apply(clientX, clientY);
    return true;
  }

  public move(pointerId: number, clientX: number, clientY: number): boolean {
    if (this.activePointerId !== pointerId) return false;
    this.apply(clientX, clientY);
    return true;
  }

  public end(pointerId: number): boolean {
    if (this.activePointerId !== pointerId) return false;
    this.reset();
    return true;
  }

  public reset(): void {
    this.activePointerId = null;
    this.x = 0;
    this.y = 0;
    this.knobX = 0;
    this.knobY = 0;
  }

  private apply(clientX: number, clientY: number): void {
    const mapped = mapStickDisplacement(
      clientX - this.originX,
      clientY - this.originY,
      this.maxRadius,
      this.deadzone,
    );
    this.x = mapped.x;
    this.y = mapped.y;
    this.knobX = mapped.knobX;
    this.knobY = mapped.knobY;
  }
}

export function combineControlAxis(keyboardAxis: number, touchAxis: number): number {
  const sum = keyboardAxis + touchAxis;
  if (sum > 1) return 1;
  if (sum < -1) return -1;
  return sum;
}

export const AIRCRAFT_TAP_MAX_MOVE_PX = 14;
export const AIRCRAFT_TAP_MAX_MS = 380;

/** Hit-tests a single screen tap against the projected player aircraft silhouette center. */
export function hitTestAircraftTap(
  tapX: number,
  tapY: number,
  aircraftX: number,
  aircraftY: number,
  hitRadiusPx: number,
): boolean {
  if (!Number.isFinite(tapX) || !Number.isFinite(tapY) || !Number.isFinite(aircraftX) || !Number.isFinite(aircraftY)) {
    return false;
  }
  const r = Math.max(24, hitRadiusPx);
  return Math.hypot(tapX - aircraftX, tapY - aircraftY) <= r;
}

/**
 * Single-tap tracker strictly keyed by pointerId.
 * Rejects drags (> 14 px) and long presses (> 380 ms) with zero double/triple-tap timers.
 */
export class AircraftTapTracker {
  private pointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private startMs = 0;
  private cancelled = false;

  public begin(pointerId: number, x: number, y: number, nowMs: number): boolean {
    if (this.pointerId !== null) return false;
    this.pointerId = pointerId;
    this.startX = x;
    this.startY = y;
    this.startMs = nowMs;
    this.cancelled = false;
    return true;
  }

  public move(pointerId: number, x: number, y: number): void {
    if (this.pointerId !== pointerId || this.cancelled) return;
    if (Math.hypot(x - this.startX, y - this.startY) > AIRCRAFT_TAP_MAX_MOVE_PX) {
      this.cancelled = true;
    }
  }

  public end(pointerId: number, x: number, y: number, nowMs: number): boolean {
    if (this.pointerId !== pointerId) return false;
    const ok =
      !this.cancelled &&
      Math.hypot(x - this.startX, y - this.startY) <= AIRCRAFT_TAP_MAX_MOVE_PX &&
      nowMs - this.startMs >= 0 &&
      nowMs - this.startMs <= AIRCRAFT_TAP_MAX_MS;
    this.reset();
    return ok;
  }

  public cancel(pointerId: number): void {
    if (this.pointerId === pointerId) this.reset();
  }

  public reset(): void {
    this.pointerId = null;
    this.cancelled = false;
  }
}
