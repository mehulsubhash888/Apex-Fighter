import type { SkyGate } from '../sim/worldEvents';

export type GateRingState = 'next' | 'upcoming' | 'cleared';

export interface RingStyleToken {
  readonly hex: string;
  readonly rgbLinear: readonly [number, number, number];
  readonly pattern: string;
  readonly meaning: string;
}

/**
 * Shared colorblind-safe, high-contrast HUD & 3D gate ring palette.
 * Deliberately separates states across Amber, Cyan, Purple, and Red (never blue-vs-green!)
 * and pairs every color with a distinct outline, dash pattern, or geometric shape.
 * Used identically across Cockpit, Chase, and Front views on both WebGPU and WebGL2.
 */
export const HUD_RING_PALETTE = {
  /** Dark backing stroke behind 2D rings/lines so symbols stay legible against sky, sun, snow, mountains, and ocean. */
  contrastHalo: 'rgba(4, 10, 18, 0.88)',
  /** Next active objective gate: bold solid Amber ring with dark silhouette rim + cardinal alignment ticks. */
  nextGate: {
    hex: '#ffb020',
    rgbLinear: [1.0, 0.56, 0.04],
    pattern: 'solid-ring-double-diamond',
    meaning: 'Next objective gate to fly through',
  } satisfies RingStyleToken,
  /** Future route gates ahead: cooler calm Cyan segmented ring (12 dashes). */
  upcomingGate: {
    hex: '#22d3ee',
    rgbLinear: [0.06, 0.74, 0.98],
    pattern: 'dashed-ring-12',
    meaning: 'Upcoming route gate',
  } satisfies RingStyleToken,
  /** Already cleared gate: muted Royal Purple dotted/ticked ring (16 short ticks). */
  clearedGate: {
    hex: '#a855f7',
    rgbLinear: [0.56, 0.24, 0.94],
    pattern: 'ticked-ring-16',
    meaning: 'Cleared gate',
  } satisfies RingStyleToken,
  /** Gun / nose aim crosshair (idle): open Cyan ring with 4 cardinal ticks + dot (no wings). */
  gunPipIdle: {
    hex: '#38e8ff',
    rgbLinear: [0.18, 0.88, 1.0],
    pattern: 'crosshair-ring-4tick',
    meaning: 'Aircraft gun aim reticle (idle)',
  } satisfies RingStyleToken,
  /** Gun / nose aim crosshair (locked): bold Amber double concentric ring with lock brackets. */
  gunPipLocked: {
    hex: '#ffd23f',
    rgbLinear: [1.0, 0.78, 0.16],
    pattern: 'double-ring-bracketed',
    meaning: 'Aircraft gun aim reticle (target locked)',
  } satisfies RingStyleToken,
  /** Velocity vector / Flight Path Marker (normal): solid Purple winged circle (-o-). */
  fpmNormal: {
    hex: '#c084fc',
    rgbLinear: [0.72, 0.44, 0.98],
    pattern: 'winged-circle-solid',
    meaning: 'True velocity / flight path vector',
  } satisfies RingStyleToken,
  /** Velocity vector / Flight Path Marker (stall): Red dashed winged circle with inner X. */
  fpmStall: {
    hex: '#ff3b30',
    rgbLinear: [1.0, 0.18, 0.14],
    pattern: 'winged-circle-dashed-x',
    meaning: 'Stall warning flight path vector',
  } satisfies RingStyleToken,
  /** Hostile unlocked target marker: Signal Red 4-corner brackets. */
  targetHostile: {
    hex: '#ff3b30',
    rgbLinear: [1.0, 0.18, 0.14],
    pattern: 'corner-brackets',
    meaning: 'Hostile target',
  } satisfies RingStyleToken,
  /** Currently locked target: bold Amber double diamond + corner brackets + top chevron. */
  targetLocked: {
    hex: '#ffd23f',
    rgbLinear: [1.0, 0.78, 0.16],
    pattern: 'corner-brackets-double-diamond',
    meaning: 'Locked target',
  } satisfies RingStyleToken,
  radarOuterHex: '#5ce6ff',
  radarInnerStroke: 'rgba(192, 132, 252, 0.46)',
  hudArcStroke: 'rgba(220, 248, 255, 0.78)',
  reloadReadyHex: '#38e8ff',
  reloadGunHex: '#c084fc',
  reloadEmptyHex: '#ffb020',
} as const;

/** Classifies a sky gate consistently across 3D rendering, 2D projected diamond, and radar blip. */
export function resolveGateRingState(gate: Pick<SkyGate, 'cleared' | 'order'>, nextGateOrder: number | null): GateRingState {
  if (gate.cleared) return 'cleared';
  if (nextGateOrder !== null && gate.order === nextGateOrder) return 'next';
  return 'upcoming';
}

/** Returns linear HDR-safe RGB triple for a 3D gate ring matching `HUD_RING_PALETTE`. */
export function getGateLinearColor(state: GateRingState): readonly [number, number, number] {
  if (state === 'next') return HUD_RING_PALETTE.nextGate.rgbLinear;
  if (state === 'cleared') return HUD_RING_PALETTE.clearedGate.rgbLinear;
  return HUD_RING_PALETTE.upcomingGate.rgbLinear;
}
