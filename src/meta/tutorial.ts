import type { TutorialState, TutorialStepId } from '../../shared/MetaContracts';

export interface TutorialStepSpec {
  readonly id: TutorialStepId;
  readonly shortLabel: string;
  readonly keyHint: string;
  readonly prompt: string;
}

export const TUTORIAL_STEPS: readonly TutorialStepSpec[] = [
  { id: 'throttle', shortLabel: 'BOOST', keyHint: 'SHIFT / ▲▲', prompt: 'Engage afterburner' },
  { id: 'steer', shortLabel: 'FLIGHT', keyHint: 'W A S D / ARROWS', prompt: 'Climb, dive & turn' },
  { id: 'cannon', shortLabel: 'CANNON', keyHint: 'SPACE', prompt: 'Fire 30mm gun burst' },
  { id: 'missile-flare', shortLabel: 'ORDNANCE', keyHint: 'J / K / X', prompt: 'Launch missile or flares' },
  { id: 'pause', shortLabel: 'CONTROLS', keyHint: 'P / R', prompt: 'Pause or quick restart' },
] as const;

export interface TutorialInputFlags {
  readonly throttleUsed: boolean;
  readonly steerUsed: boolean;
  readonly cannonUsed: boolean;
  readonly ordnanceOrFlareUsed: boolean;
  readonly pauseOrRestartUsed: boolean;
}

export class TutorialController {
  public completed: boolean;
  public skipped: boolean;
  public currentStepIndex: number;

  constructor(initial?: Partial<TutorialState>) {
    this.completed = Boolean(initial?.completed);
    this.skipped = Boolean(initial?.skipped);
    this.currentStepIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, Math.floor(initial?.currentStepIndex ?? 0)));
  }

  public get isActive(): boolean {
    return !this.completed && !this.skipped;
  }

  public get currentStep(): TutorialStepSpec | null {
    if (!this.isActive) return null;
    return TUTORIAL_STEPS[this.currentStepIndex] ?? null;
  }

  public get state(): TutorialState {
    return {
      completed: this.completed,
      skipped: this.skipped,
      currentStepIndex: this.currentStepIndex,
    };
  }

  /** Evaluates player action flags and advances the active onboarding prompt if matched. */
  public observe(flags: TutorialInputFlags): boolean {
    if (!this.isActive) return false;
    const step = TUTORIAL_STEPS[this.currentStepIndex];
    if (!step) return false;
    let matched = false;
    switch (step.id) {
      case 'throttle': matched = flags.throttleUsed; break;
      case 'steer': matched = flags.steerUsed; break;
      case 'cannon': matched = flags.cannonUsed; break;
      case 'missile-flare': matched = flags.ordnanceOrFlareUsed; break;
      case 'pause': matched = flags.pauseOrRestartUsed; break;
    }
    if (!matched) return false;
    if (this.currentStepIndex + 1 >= TUTORIAL_STEPS.length) {
      this.completed = true;
    } else {
      this.currentStepIndex += 1;
    }
    return true;
  }

  public skip(): void {
    this.skipped = true;
  }

  public reset(): void {
    this.completed = false;
    this.skipped = false;
    this.currentStepIndex = 0;
  }
}
