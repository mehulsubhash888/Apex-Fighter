import { describe, expect, it } from 'vitest';
import {
  getGateLinearColor,
  HUD_RING_PALETTE,
  resolveGateRingState,
} from '../src/render/hudPalette';
import { createPackedFleetBuffers, packFleetAndGates } from '../src/render/sceneData';
import type { SkyGate } from '../src/sim/worldEvents';

function rgbDist(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

describe('Colorblind-safe HUD and 3D gate ring palette', () => {
  it('separates next, upcoming, and cleared gate rings cleanly across color and pattern', () => {
    const next = HUD_RING_PALETTE.nextGate;
    const up = HUD_RING_PALETTE.upcomingGate;
    const clr = HUD_RING_PALETTE.clearedGate;

    // Distinct linear colors (well above perceptual threshold — no blue-vs-green overlap!)
    expect(rgbDist(next.rgbLinear, up.rgbLinear)).toBeGreaterThan(0.95);
    expect(rgbDist(next.rgbLinear, clr.rgbLinear)).toBeGreaterThan(0.95);
    expect(rgbDist(up.rgbLinear, clr.rgbLinear)).toBeGreaterThan(0.65);

    // Distinct patterns / shapes alongside color for color-vision deficiency accessibility
    const patterns = new Set([
      next.pattern,
      up.pattern,
      clr.pattern,
      HUD_RING_PALETTE.gunPipIdle.pattern,
      HUD_RING_PALETTE.gunPipLocked.pattern,
      HUD_RING_PALETTE.fpmNormal.pattern,
      HUD_RING_PALETTE.fpmStall.pattern,
      HUD_RING_PALETTE.targetHostile.pattern,
      HUD_RING_PALETTE.targetLocked.pattern,
    ]);
    expect(patterns.size).toBe(9);
  });

  it('distinguishes Gun Aim Pip, Flight Path Marker, and Stall states sharply', () => {
    expect(rgbDist(HUD_RING_PALETTE.gunPipIdle.rgbLinear, HUD_RING_PALETTE.fpmNormal.rgbLinear)).toBeGreaterThan(0.65);
    expect(rgbDist(HUD_RING_PALETTE.gunPipIdle.rgbLinear, HUD_RING_PALETTE.gunPipLocked.rgbLinear)).toBeGreaterThan(1.0);
    expect(rgbDist(HUD_RING_PALETTE.fpmNormal.rgbLinear, HUD_RING_PALETTE.fpmStall.rgbLinear)).toBeGreaterThan(0.85);
  });

  it('packs exact Amber (next), Cyan (upcoming), and Purple (cleared) RGBs in packFleetAndGates', () => {
    const gates: SkyGate[] = [
      { id: 'g1', order: 0, position: [0, 200, -400], radiusMeters: 48, yawRad: 0, cleared: true },
      { id: 'g2', order: 1, position: [0, 210, -800], radiusMeters: 48, yawRad: 0, cleared: false },
      { id: 'g3', order: 2, position: [0, 220, -1200], radiusMeters: 48, yawRad: 0, cleared: false },
    ];
    expect(resolveGateRingState(gates[0]!, 1)).toBe('cleared');
    expect(resolveGateRingState(gates[1]!, 1)).toBe('next');
    expect(resolveGateRingState(gates[2]!, 1)).toBe('upcoming');

    const bufs = createPackedFleetBuffers();
    const counts = packFleetAndGates([], gates, 1.0, bufs);
    expect(counts.gateCount).toBe(3);

    const readRgb = (i: number): [number, number, number] => [
      bufs.gateInstData[i * 8 + 4]!,
      bufs.gateInstData[i * 8 + 5]!,
      bufs.gateInstData[i * 8 + 6]!,
    ];
    const [r0, g0, b0] = readRgb(0);
    const [r1, g1, b1] = readRgb(1);
    const [r2, g2, b2] = readRgb(2);
    expect([r0, g0, b0].every((v, idx) => Math.abs(v - getGateLinearColor('cleared')[idx]!) < 1e-5)).toBe(true);
    expect([r1, g1, b1].every((v, idx) => Math.abs(v - getGateLinearColor('next')[idx]!) < 1e-5)).toBe(true);
    expect([r2, g2, b2].every((v, idx) => Math.abs(v - getGateLinearColor('upcoming')[idx]!) < 1e-5)).toBe(true);
  });
});
