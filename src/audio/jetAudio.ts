import type { WarningCode } from '../sim/worldEvents';

/**
 * Zero-asset procedural Web Audio synthesizer + optional offline OS speech warning callouts
 * (strictly no external network requests; safe no-op in headless Node).
 */
export class JetAudioEngine {
  public muted = false;
  private systemMuted = false;
  private volume = 0.85;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private jetFilter: BiquadFilterNode | null = null;
  private jetGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private warnTimer = 0;
  private stallTimer = 0;
  private voiceCooldowns = new Map<WarningCode, number>();

  public get isEffectivelyMuted(): boolean {
    return this.muted || this.systemMuted;
  }

  public get masterVolume(): number {
    return this.volume;
  }

  public setMasterVolume(vol: number): void {
    this.volume = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.85;
    this.applyMasterGain();
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.isEffectivelyMuted ? 0 : this.volume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
  }

  /** Temporary system mute for portal ads or hidden browser tabs; never overwrites user mute choice. */
  public setSystemMuted(mute: boolean): void {
    this.systemMuted = mute;
    this.applyMasterGain();
    if (mute) {
      if (this.ctx && this.turbineGain && this.jetGain) {
        this.turbineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
        this.jetGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
      }
      try {
        const synth = typeof window !== 'undefined' ? (window as unknown as { speechSynthesis?: SpeechSynthesis }).speechSynthesis : null;
        synth?.cancel();
      } catch {
        // Safe no-op if speechSynthesis is restricted.
      }
    }
  }

  public unlock(): void {
    if (this.ctx || typeof window === 'undefined') return;
    const AudioCtx = (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.isEffectivelyMuted ? 0 : this.volume;
      master.connect(ctx.destination);
      this.masterGain = master;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 180;
      const tFilter = ctx.createBiquadFilter();
      tFilter.type = 'bandpass';
      tFilter.frequency.value = 460;
      tFilter.Q.value = 2.8;
      const tGain = ctx.createGain();
      tGain.gain.value = 0;
      osc.connect(tFilter).connect(tGain).connect(master);
      osc.start();
      this.turbineOsc = osc;
      this.turbineGain = tGain;

      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let seed = 1337;
      for (let i = 0; i < len; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        data[i] = ((seed >>> 0) / 4294967296) * 2 - 1;
      }
      this.noiseBuf = buf;

      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      noise.loop = true;
      const nFilter = ctx.createBiquadFilter();
      nFilter.type = 'lowpass';
      nFilter.frequency.value = 600;
      const nGain = ctx.createGain();
      nGain.gain.value = 0;
      noise.connect(nFilter).connect(nGain).connect(master);
      noise.start();
      this.jetFilter = nFilter;
      this.jetGain = nGain;
    } catch {
      this.ctx = null;
    }
  }

  public update(
    throttle: number,
    afterburner: boolean,
    mach: number,
    activeWarningCode: WarningCode | null = null,
    dtSec = 1 / 60,
    stallBuffet = false,
  ): void {
    // Decrement per-callout cooldowns.
    for (const [k, v] of this.voiceCooldowns) {
      if (v - dtSec <= 0) this.voiceCooldowns.delete(k);
      else this.voiceCooldowns.set(k, v - dtSec);
    }

    if (!this.ctx || !this.turbineOsc || !this.turbineGain || !this.jetFilter || !this.jetGain) {
      return;
    }
    this.applyMasterGain();
    if (this.isEffectivelyMuted) {
      this.turbineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      this.jetGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      return;
    }
    const now = this.ctx.currentTime;
    this.turbineOsc.frequency.setTargetAtTime(140 + throttle * 310 + (afterburner ? 95 : 0) + mach * 55, now, 0.1);
    this.turbineGain.gain.setTargetAtTime(0.012 + throttle * 0.022, now, 0.1);
    this.jetFilter.frequency.setTargetAtTime(280 + throttle * 880 + (afterburner ? 1350 : 0), now, 0.1);
    this.jetGain.gain.setTargetAtTime(0.025 + throttle * 0.055 + (afterburner ? 0.095 : 0), now, 0.08);

    // Authentic stick-shaker buffet pulse during aerodynamic stall!
    if (stallBuffet) {
      this.stallTimer -= dtSec;
      if (this.stallTimer <= 0) {
        this.stallTimer = 0.14;
        this.playBeep(110, 0.06, 0.055);
      }
    } else {
      this.stallTimer = 0;
    }

    if (activeWarningCode) {
      this.warnTimer -= dtSec;
      if (this.warnTimer <= 0) {
        switch (activeWarningCode) {
          case 'PULL_UP':
          case 'TERRAIN':
            this.warnTimer = 0.55;
            this.playPullUpWhoop();
            this.speakWarning(activeWarningCode, activeWarningCode === 'PULL_UP' ? 'Pull up! Pull up!' : 'Terrain! Pull up!');
            break;
          case 'STALL':
            this.warnTimer = 0.52;
            this.playBeep(1120, 0.08, 0.055);
            this.speakWarning(activeWarningCode, 'Stall warning');
            break;
          case 'OVER_G':
            this.warnTimer = 0.45;
            this.playBeep(1640, 0.07, 0.05);
            this.speakWarning(activeWarningCode, 'Over G');
            break;
          case 'MISSILE':
            this.warnTimer = 0.22;
            this.playBeep(1920, 0.06, 0.06);
            this.speakWarning(activeWarningCode, 'Missile');
            break;
          case 'CRITICAL_HP':
            this.warnTimer = 0.7;
            this.playBeep(820, 0.12, 0.055);
            this.speakWarning(activeWarningCode, 'Warning, critical damage');
            break;
          case 'OVERSPEED':
            this.warnTimer = 0.48;
            this.playBeep(1480, 0.05, 0.045);
            break;
          case 'BINGO_FUEL':
            this.warnTimer = 1.4;
            this.playBeep(660, 0.14, 0.045);
            this.speakWarning(activeWarningCode, 'Bingo fuel');
            break;
          default:
            this.warnTimer = 0.35;
            this.playBeep(980, 0.06, 0.045);
            break;
        }
      }
    } else {
      this.warnTimer = 0;
    }
  }

  /** Optional offline OS SpeechSynthesis cockpit warning callout (zero external calls, try/catch safe). */
  private speakWarning(code: WarningCode, phrase: string): void {
    if (this.isEffectivelyMuted || this.voiceCooldowns.has(code) || typeof window === 'undefined') return;
    this.voiceCooldowns.set(code, 3.6);
    try {
      const synth = (window as unknown as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
      if (synth.speaking) return;
      const u = new SpeechSynthesisUtterance(phrase);
      u.rate = 1.24;
      u.pitch = 1.08;
      u.volume = Math.max(0, Math.min(1, 0.72 * this.volume));
      synth.speak(u);
    } catch {
      // Safe no-op if speechSynthesis is restricted in portal iframe.
    }
  }

  private playPullUpWhoop(): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.22);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  private playBeep(freq: number, dur: number, vol: number): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playBoomThump(): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(26, now + 0.55);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.7);
  }

  public playCannonShot(): void {
    if (!this.ctx || this.isEffectivelyMuted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(520, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    src.connect(filter).connect(gain).connect(this.masterGain ?? this.ctx.destination);
    src.start(now);
    src.stop(now + 0.06);
  }

  public playMissileLaunch(): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(720, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.34);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public playAgmLaunch(): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.48);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.52);
    this.playBoomThump();
  }

  public playExplosion(): void {
    if (!this.ctx || this.isEffectivelyMuted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(360, now);
    filter.frequency.exponentialRampToValueAtTime(55, now + 0.9);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    src.connect(filter).connect(gain).connect(this.masterGain ?? this.ctx.destination);
    src.start(now);
    src.stop(now + 1.0);
    this.playBoomThump();
  }

  public playCrashImpact(): void {
    if (!this.ctx || this.isEffectivelyMuted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(48, now + 1.45);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
    src.connect(filter).connect(gain).connect(this.masterGain ?? this.ctx.destination);
    src.start(now);
    src.stop(now + 1.55);
    this.playBoomThump();
  }

  public playPlayerHit(): void {
    if (!this.ctx || this.isEffectivelyMuted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(900, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(filter).connect(gain).connect(this.masterGain ?? this.ctx.destination);
    src.start(now);
    src.stop(now + 0.18);
    this.playBeep(260, 0.09, 0.08);
  }

  public playGateChime(): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const freqs = [587.33, 880, 1174.66];
    freqs.forEach((f, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.055);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.08, now + idx * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.25);
      osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.27);
    });
  }

  public playFlarePop(): void {
    this.playBeep(440, 0.07, 0.06);
  }

  /** Subtle menu click tick gated by mute & master volume. */
  public playUiClick(): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.045);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.026, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  /** Subtle confirmation chime for toggles, launches, and claimed rewards. */
  public playUiConfirm(): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    [440, 659.25].forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.045);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.032, now + idx * 0.045);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.045 + 0.14);
      osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
      osc.start(now + idx * 0.045);
      osc.stop(now + idx * 0.045 + 0.16);
    });
  }

  /** Gentle triad chime when unlocking a mission or completing a skill challenge. */
  public playUnlockChime(): void {
    if (!this.ctx || this.isEffectivelyMuted) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.065);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.034, now + idx * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.065 + 0.24);
      osc.connect(gain).connect(this.masterGain ?? this.ctx.destination);
      osc.start(now + idx * 0.065);
      osc.stop(now + idx * 0.065 + 0.26);
    });
  }

  public dispose(): void {
    try {
      const synth = typeof window !== 'undefined' ? (window as unknown as { speechSynthesis?: SpeechSynthesis }).speechSynthesis : null;
      synth?.cancel();
    } catch {
      // ignore
    }
    void this.ctx?.close();
    this.ctx = null;
  }
}
