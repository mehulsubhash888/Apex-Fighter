import type { TutorialState, TutorialStepId } from '../../shared/MetaContracts';

export interface TutorialStepSpec {
  readonly id: TutorialStepId;
  readonly shortLabel: string;
  readonly keyHint: string;
  readonly prompt: string;
  readonly tip: string;
  readonly spotlightIds: readonly string[];
}

export const TUTORIAL_REWARD_CREDITS = 250;

export const TUTORIAL_STEPS: readonly TutorialStepSpec[] = [
  {
    id: 'throttle',
    shortLabel: 'BOOST',
    keyHint: 'SHIFT / +',
    prompt: 'Hold SHIFT or + (or SPD +) to speed up',
    tip: 'Ctrl / − slows down. Toggle Auto-Accel anytime in Settings.',
    spotlightIds: ['btn-boost'],
  },
  {
    id: 'steer',
    shortLabel: 'FLIGHT',
    keyHint: 'W A S D / ARROWS',
    prompt: 'Climb (W/↑), dive (S/↓), turn (A/D or ←/→)',
    tip: 'Release turning keys and the jet auto-levels straight.',
    spotlightIds: [],
  },
  {
    id: 'cannon',
    shortLabel: 'CANNON',
    keyHint: 'SPACE',
    prompt: 'Hold SPACE to fire a 30mm cannon burst',
    tip: 'Lead moving targets slightly ahead of the green reticle.',
    spotlightIds: ['slot-cannon'],
  },
  {
    id: 'missile-flare',
    shortLabel: 'WEAPONS',
    keyHint: 'J / K / X',
    prompt: 'Press J (AAM), K (ASM), or X (Flares)',
    tip: 'Flares break incoming enemy missile locks immediately.',
    spotlightIds: ['slot-aim', 'slot-agm', 'slot-flare'],
  },
  {
    id: 'pause',
    shortLabel: 'VIEW',
    keyHint: 'C / V / P',
    prompt: 'Press C to switch camera (Chase · HUD · Lock)',
    tip: 'Press P anytime to pause or R for a quick restart.',
    spotlightIds: ['cam-chip', 'pause-btn'],
  },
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
  public rewardClaimed: boolean;
  public lastCompletedStepLabel: string | null = null;
  /** Compulsory strictly until the player completes the essential tutorial at least once. */
  public compulsory: boolean;

  constructor(initial?: Partial<TutorialState>) {
    this.completed = Boolean(initial?.completed);
    // Old saves that only stored skipped=true without completed=true must complete onboarding once.
    this.skipped = false;
    this.compulsory = !this.completed;
    this.currentStepIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, Math.floor(initial?.currentStepIndex ?? 0)));
    this.rewardClaimed = Boolean(initial?.rewardClaimed);
  }

  public get isActive(): boolean {
    return !this.completed && !this.skipped;
  }

  public get canSkip(): boolean {
    return !this.compulsory;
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
      rewardClaimed: this.rewardClaimed,
    };
  }

  public get progressCount(): number {
    return this.completed ? TUTORIAL_STEPS.length : this.currentStepIndex;
  }

  public get isLastStep(): boolean {
    return this.isActive && this.currentStepIndex + 1 >= TUTORIAL_STEPS.length;
  }

  /** Explicitly advances the paused tutorial to the next instruction (or completes on final step). */
  public advance(): boolean {
    if (!this.isActive) return false;
    const step = TUTORIAL_STEPS[this.currentStepIndex];
    if (!step) return false;
    this.lastCompletedStepLabel = step.shortLabel;
    if (this.currentStepIndex + 1 >= TUTORIAL_STEPS.length) {
      this.completed = true;
      this.compulsory = false;
      this.skipped = false;
    } else {
      this.currentStepIndex += 1;
    }
    return true;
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
    this.lastCompletedStepLabel = step.shortLabel;
    if (this.currentStepIndex + 1 >= TUTORIAL_STEPS.length) {
      this.completed = true;
      this.compulsory = false;
      this.skipped = false;
    } else {
      this.currentStepIndex += 1;
    }
    return true;
  }

  /** Allowed only during optional replays after first completion. */
  public skip(): boolean {
    if (this.compulsory) return false;
    this.skipped = true;
    return true;
  }

  /** Opens an optional replay from Settings without locking the player back into mandatory mode. */
  public reset(): void {
    this.completed = false;
    this.skipped = false;
    this.compulsory = false;
    this.currentStepIndex = 0;
    this.lastCompletedStepLabel = null;
  }
}
