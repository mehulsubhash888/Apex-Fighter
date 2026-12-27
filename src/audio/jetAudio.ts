/**
 * Rich zero-asset Web Audio synthesizer: turbine whine, jet wash, afterburner rumble,
 * Vulcan cannon burst, Fox-2 missile launch, massive explosion boom, gate chime,
 * flare pop, sonic boom thump, and cockpit warning tones. Safe no-op in headless Node.
 */
export class JetAudioEngine {
  public muted = false;
  private ctx: AudioContext | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private jetFilter: BiquadFilterNode | null = null;
  private jetGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private warnTimer = 0;

  public unlock(): void {
    if (this.ctx || typeof window === 'undefined') return;
    const AudioCtx = (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 180;
      const tFilter = ctx.createBiquadFilter();
      tFilter.type = 'bandpass';
      tFilter.frequency.value = 460;
      tFilter.Q.value = 2.8;
      const tGain = ctx.createGain();
      tGain.gain.value = 0;
      osc.connect(tFilter).connect(tGain).connect(ctx.destination);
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
      noise.connect(nFilter).connect(nGain).connect(ctx.destination);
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
    warning = false,
    dtSec = 1 / 60,
  ): void {
    if (!this.ctx || !this.turbineOsc || !this.turbineGain || !this.jetFilter || !this.jetGain) {
      return;
    }
    if (this.muted) {
      this.turbineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      this.jetGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      return;
    }
    const now = this.ctx.currentTime;
    this.turbineOsc.frequency.setTargetAtTime(140 + throttle * 310 + (afterburner ? 95 : 0) + mach * 55, now, 0.1);
    this.turbineGain.gain.setTargetAtTime(0.012 + throttle * 0.022, now, 0.1);
    this.jetFilter.frequency.setTargetAtTime(280 + throttle * 880 + (afterburner ? 1350 : 0), now, 0.1);
    this.jetGain.gain.setTargetAtTime(0.025 + throttle * 0.055 + (afterburner ? 0.095 : 0), now, 0.08);

    if (warning) {
      this.warnTimer -= dtSec;
      if (this.warnTimer <= 0) {
        this.warnTimer = 0.24;
        this.playBeep(980, 0.08, 0.05);
      }
    } else {
      this.warnTimer = 0;
    }
  }

  private playBeep(freq: number, dur: number, vol: number): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playBoomThump(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(26, now + 0.55);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.7);
  }

  public playCannonShot(): void {
    if (!this.ctx || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(520, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.06);
  }

  public playMissileLaunch(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(720, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.34);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public playExplosion(): void {
    if (!this.ctx || this.muted || !this.noiseBuf) return;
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
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 1.0);
    this.playBoomThump();
  }

  public playGateChime(): void {
    if (!this.ctx || this.muted) return;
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
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.27);
    });
  }

  public playFlarePop(): void {
    this.playBeep(440, 0.07, 0.06);
  }

  public playAgmLaunch(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.48);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.52);
    this.playBoomThump();
  }

  public playPlayerHit(): void {
    if (!this.ctx || this.muted || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(900, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.18);
    this.playBeep(260, 0.09, 0.08);
  }

  public dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}
