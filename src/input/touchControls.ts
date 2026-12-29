/**
 * Lightweight, pointer-safe virtual flight stick and hold-button state tracker.
 * Tracks individual pointerIds so multi-touch (steering + firing simultaneously)
 * and cancelled/interrupted touches never leave any control stuck on.
 */
export interface StickAxes {
  /** -1 = left, +1 = right */
  readonly x: number;
  /** -1 = up (climb in arcade), +1 = down (dive in arcade) */
  readonly y: number;
  readonly active: boolean;
}

export function mapStickDisplacement(
  dx: number,
  dy: number,
  maxRadius: number,
  deadzone = 0.12,
): { readonly x: number; readonly y: number; readonly knobX: number; readonly knobY: number } {
  const safeMax = Math.max(1, maxRadius);
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist) || dist < 1e-4) {
    return { x: 0, y: 0, knobX: 0, knobY: 0 };
  }
  const clampedDist = Math.min(dist, safeMax);
  const nx = (dx / dist) * (clampedDist / safeMax);
  const ny = (dy / dist) * (clampedDist / safeMax);
  const knobX = (dx / dist) * clampedDist;
  const knobY = (dy / dist) * clampedDist;
  const mag = clampedDist / safeMax;
  if (mag <= deadzone) {
    return { x: 0, y: 0, knobX, knobY };
  }
  const rescaled = Math.min(1, (mag - deadzone) / Math.max(1e-4, 1 - deadzone));
  const scale = rescaled / mag;
  return { x: nx * scale, y: ny * scale, knobX, knobY };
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
  public activePointerId: number | null = null;
  private centerX = 0;
  private centerY = 0;
  private maxRadius = 40;
  private readonly deadzone: number;

  constructor(deadzone = 0.12) {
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
    this.centerX = centerX;
    this.centerY = centerY;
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
      clientX - this.centerX,
      clientY - this.centerY,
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
