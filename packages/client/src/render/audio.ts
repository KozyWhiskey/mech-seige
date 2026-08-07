/**
 * Procedural WebAudio director. No audio assets exist in this repo (or are wanted — same
 * "achievable, not photoreal" reasoning as the visuals), so every sound here is a handful of
 * oscillators/noise bursts shaped with envelopes.
 *
 * Per GDD §9 / §4.3: each weapon needs a distinct launch/flight/impact triad, heat has an
 * escalating hum, and the critical-heat klaxon is audible to everyone. `playResolution`
 * (in `index.ts`) calls into this as it walks the event queue.
 */

import type { WeaponFamily } from './sim-contract';

let sharedNoiseBuffer: AudioBuffer | null = null;

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (sharedNoiseBuffer && sharedNoiseBuffer.sampleRate === ctx.sampleRate) return sharedNoiseBuffer;
  const len = ctx.sampleRate * 1.0;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  sharedNoiseBuffer = buf;
  return buf;
}

interface HeatVoice {
  osc: OscillatorNode;
  gain: GainNode;
  filter: BiquadFilterNode;
}

export class AudioDirector {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private volume = 0.7;
  private muted = false;

  private heatVoices = new Map<number, HeatVoice>();
  private klaxonTimers = new Map<number, ReturnType<typeof setInterval>>();

  private ensureCtx(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor: typeof AudioContext | undefined =
      (typeof window !== 'undefined' && (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)) || undefined;
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      return ctx;
    } catch {
      return null;
    }
  }

  /** Browsers require a user gesture before audio starts; call from a click/pointerdown/keydown. */
  resume(): void {
    const ctx = this.ensureCtx();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx!.currentTime, 0.02);
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && !this.muted) this.master.gain.setTargetAtTime(this.volume, this.ctx!.currentTime, 0.02);
  }

  // -------------------------------------------------------------------------
  // Envelope helpers
  // -------------------------------------------------------------------------

  private env(gain: GainNode, t0: number, attack: number, hold: number, release: number, peak: number): void {
    const g = gain.gain;
    g.cancelScheduledValues(t0);
    g.setValueAtTime(0.0001, t0);
    g.linearRampToValueAtTime(peak, t0 + attack);
    g.setValueAtTime(peak, t0 + attack + hold);
    g.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + release);
  }

  private tone(
    ctx: AudioContext,
    dest: AudioNode,
    freq0: number,
    freq1: number,
    t0: number,
    dur: number,
    type: OscillatorType,
    peak: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq1), t0 + dur);
    osc.connect(gain);
    gain.connect(dest);
    this.env(gain, t0, Math.min(0.02, dur * 0.15), dur * 0.35, dur * 0.6, peak);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  private noiseBurst(ctx: AudioContext, dest: AudioNode, t0: number, dur: number, peak: number, filterFreq: number, filterType: BiquadFilterType = 'bandpass'): void {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterFreq;
    filter.Q.value = filterType === 'bandpass' ? 0.9 : 0.7;
    const gain = ctx.createGain();
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    this.env(gain, t0, Math.min(0.01, dur * 0.1), dur * 0.2, dur * 0.7, peak);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  // -------------------------------------------------------------------------
  // Weapon triads
  // -------------------------------------------------------------------------

  playLaunch(family: WeaponFamily): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    switch (family) {
      case 'ballistic':
        this.noiseBurst(ctx, this.master, t0, 0.14, 0.7, 1400, 'bandpass');
        this.tone(ctx, this.master, 220, 90, t0, 0.12, 'square', 0.25);
        break;
      case 'energy':
        this.tone(ctx, this.master, 380, 1400, t0, 0.22, 'sawtooth', 0.28);
        this.tone(ctx, this.master, 900, 1800, t0, 0.18, 'sine', 0.15);
        break;
      case 'missile':
        this.noiseBurst(ctx, this.master, t0, 0.3, 0.5, 700, 'bandpass');
        this.tone(ctx, this.master, 140, 260, t0, 0.3, 'sawtooth', 0.18);
        break;
      case 'utility':
      default:
        this.tone(ctx, this.master, 520, 900, t0, 0.2, 'sine', 0.2);
        break;
    }
  }

  playFlightLoop(family: WeaponFamily): void {
    // Kept intentionally minimal — a brief whoosh rather than a persistent looping voice, to
    // avoid a swelling node graph when many sub-projectiles are airborne at once.
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    if (family === 'missile') this.noiseBurst(ctx, this.master, t0, 0.08, 0.12, 2200, 'highpass');
  }

  playImpact(family: WeaponFamily, severity: number): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    const s = Math.max(0.15, Math.min(1, severity));
    switch (family) {
      case 'ballistic':
        this.noiseBurst(ctx, this.master, t0, 0.22 + s * 0.12, 0.5 + s * 0.4, 320, 'lowpass');
        this.tone(ctx, this.master, 140, 50, t0, 0.18, 'square', 0.3 * s);
        break;
      case 'energy':
        this.tone(ctx, this.master, 1600, 200, t0, 0.24, 'sine', 0.35 * s);
        this.noiseBurst(ctx, this.master, t0, 0.1, 0.25 * s, 3000, 'highpass');
        break;
      case 'missile':
        this.noiseBurst(ctx, this.master, t0, 0.35 + s * 0.2, 0.6 + s * 0.4, 220, 'lowpass');
        this.tone(ctx, this.master, 90, 35, t0, 0.3, 'sawtooth', 0.3 * s);
        break;
      case 'utility':
      default:
        this.tone(ctx, this.master, 700, 300, t0, 0.3, 'triangle', 0.25);
        break;
    }
  }

  playRepair(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    this.tone(ctx, this.master, 520, 880, t0, 0.35, 'sine', 0.22);
    this.tone(ctx, this.master, 780, 1240, t0 + 0.08, 0.3, 'sine', 0.16);
  }

  playEmp(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    this.tone(ctx, this.master, 60, 1200, t0, 0.4, 'square', 0.3);
    this.noiseBurst(ctx, this.master, t0, 0.3, 0.3, 4000, 'highpass');
  }

  playOverload(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    this.tone(ctx, this.master, 900, 60, t0, 0.6, 'sawtooth', 0.4);
    this.noiseBurst(ctx, this.master, t0, 0.5, 0.5, 500, 'lowpass');
  }

  playDestroyed(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    this.noiseBurst(ctx, this.master, t0, 0.7, 0.7, 250, 'lowpass');
    this.tone(ctx, this.master, 180, 30, t0, 0.6, 'square', 0.35);
    this.tone(ctx, this.master, 60, 25, t0 + 0.1, 0.5, 'sine', 0.3);
  }

  // -------------------------------------------------------------------------
  // Heat hum + critical klaxon — driven continuously off `mech.heat`, per mech.
  // -------------------------------------------------------------------------

  updateHeat(mechId: number, heat: number, elevated: number, critical: number): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;

    if (heat < elevated) {
      this.stopHeat(mechId);
      return;
    }

    let voice = this.heatVoices.get(mechId);
    if (!voice) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      filter.type = 'lowpass';
      filter.frequency.value = 300;
      gain.gain.value = 0;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      osc.start();
      voice = { osc, gain, filter };
      this.heatVoices.set(mechId, voice);
    }

    const band = Math.max(0, Math.min(1, (heat - elevated) / Math.max(1, critical - elevated)));
    const freq = 60 + band * 90;
    const t = ctx.currentTime;
    voice.osc.frequency.setTargetAtTime(freq, t, 0.15);
    voice.filter.frequency.setTargetAtTime(200 + band * 900, t, 0.15);
    voice.gain.gain.setTargetAtTime(0.05 + band * 0.16, t, 0.2);

    if (heat >= critical) {
      if (!this.klaxonTimers.has(mechId)) {
        const fire = () => this.klaxonBeep();
        fire();
        this.klaxonTimers.set(mechId, setInterval(fire, 900));
      }
    } else {
      this.stopKlaxon(mechId);
    }
  }

  private klaxonBeep(): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    this.tone(ctx, this.master, 880, 660, t0, 0.18, 'square', 0.22);
  }

  private stopKlaxon(mechId: number): void {
    const timer = this.klaxonTimers.get(mechId);
    if (timer) {
      clearInterval(timer);
      this.klaxonTimers.delete(mechId);
    }
  }

  stopHeat(mechId: number): void {
    this.stopKlaxon(mechId);
    const voice = this.heatVoices.get(mechId);
    if (!voice) return;
    const ctx = this.ctx;
    if (ctx) voice.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
    // Leave the oscillator running silently — cheap, and avoids click/pop from a hard stop.
    // It's torn down for real in `destroy()`.
  }

  destroy(): void {
    for (const id of Array.from(this.klaxonTimers.keys())) this.stopKlaxon(id);
    for (const voice of this.heatVoices.values()) {
      try {
        voice.osc.stop();
      } catch {
        /* already stopped */
      }
    }
    this.heatVoices.clear();
    if (this.ctx) {
      void this.ctx.close();
    }
    this.ctx = null;
    this.master = null;
  }
}
