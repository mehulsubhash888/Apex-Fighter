/**
 * Procedural zero-asset Web Audio engine synthesizer (turbine whine, filtered airflow roar,
 * afterburner rumble, transonic sonic boom thump, and missile launch cue).
 * Safe no-op in headless/Node runtimes or before user gesture unlock.
 */
export class JetAudioEngine {
  public muted = false;
  private ctx: AudioContext | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private jetFilter: BiquadFilterNode | null = null;
  private jetGain: GainNode | null = null;
  private wasSupersonic = false;

  public unlock(): void {
    if (this.ctx || typeof window === 'undefined') return;
    const AudioCtx = (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Turbine whine oscillator.
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 180;
      const tFilter = ctx.createBiquadFilter();
      tFilter.type = 'bandpass';
      tFilter.frequency.value = 420;
      tFilter.Q.value = 2.5;
      const tGain = ctx.createGain();
      tGain.gain.value = 0;
      osc.connect(tFilter).connect(tGain).connect(ctx.destination);
      osc.start();
      this.turbineOsc = osc;
      this.turbineGain = tGain;

      // Filtered white noise buffer for jet wash & afterburner roar.
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let seed = 1337;
      for (let i = 0; i < len; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        data[i] = ((seed >>> 0) / 4294967296) * 2 - 1;
      }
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

  public update(throttle: number, afterburner: boolean, mach: number): void {
    if (!this.ctx || !this.turbineOsc || !this.turbineGain || !this.jetFilter || !this.jetGain) {
      return;
    }
    if (this.muted) {
      this.turbineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      this.jetGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      return;
    }
    const now = this.ctx.currentTime;
    this.turbineOsc.frequency.setTargetAtTime(140 + throttle * 320 + (afterburner ? 90 : 0), now, 0.1);
    this.turbineGain.gain.setTargetAtTime(0.015 + throttle * 0.025, now, 0.1);
    this.jetFilter.frequency.setTargetAtTime(320 + throttle * 900 + (afterburner ? 1200 : 0), now, 0.1);
    this.jetGain.gain.setTargetAtTime(0.03 + throttle * 0.06 + (afterburner ? 0.09 : 0), now, 0.08);

    const supersonic = mach >= 1.0;
    if (supersonic && !this.wasSupersonic) {
      this.playBoomThump();
    }
    this.wasSupersonic = supersonic;
  }

  public playBoomThump(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.45);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.6);
  }

  public playMissileLaunch(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.28);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  public dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}
