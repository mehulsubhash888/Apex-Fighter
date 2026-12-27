import type { Vec3Tuple } from '../../shared/StateSnapshot';

export type WorldEventKind =
  | 'explosion'
  | 'hit'
  | 'missile-launch'
  | 'cannon-shot'
  | 'flare-pop'
  | 'gate-pass'
  | 'sonic-boom'
  | 'warning-missile';

export interface WorldEvent {
  readonly kind: WorldEventKind;
  readonly position: Vec3Tuple;
  readonly intensity: number;
}

export interface SkyGate {
  readonly id: string;
  readonly position: Vec3Tuple;
  readonly radiusMeters: number;
  readonly yawRad: number;
  cleared: boolean;
  readonly order: number;
}

export interface GroundTarget {
  readonly id: string;
  readonly kind: 'fuel' | 'radar';
  readonly position: Vec3Tuple;
  health: number;
  alive: boolean;
  smokeTimer: number;
}

export interface TracerBolt {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  lifeSec: number;
  fromPlayer: boolean;
}
