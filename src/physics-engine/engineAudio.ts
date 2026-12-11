import type { PhysicsSoundEvent } from './physicsEngine';

export class PhysicsAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // intentional: browser autoplay policy may block AudioContext.resume() before user gesture
      });
    }
  }

  public playEvents(events: PhysicsSoundEvent[]): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    for (const ev of events) {
      this.playOne(ev);
    }
  }

  private playOne(ev: PhysicsSoundEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const pitchJitter = 0.94 + Math.random() * 0.12;
    const vol = Math.min(0.32, 0.08 + ev.intensity * 0.22);

    if (ev.type === 'shot') {
      // Crisp wooden/composite stick slap or ball kick thwack
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240 * pitchJitter, now);
      osc.frequency.exponentialRampToValueAtTime(65, now + 0.09);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
      return;
    }

    if (ev.type === 'post_ping') {
      // Metallic steel goalpost PING!
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc2.type = 'triangle';
      osc.frequency.setValueAtTime(1420 * pitchJitter, now);
      osc2.frequency.setValueAtTime(2860 * pitchJitter, now);
      gain.gain.setValueAtTime(vol * 0.85, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      osc.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc2.start(now);
      osc.stop(now + 0.35);
      osc2.stop(now + 0.35);
      return;
    }

    if (ev.type === 'wall_thud' || ev.type === 'body_check') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = ev.type === 'body_check' ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(
        (ev.type === 'body_check' ? 140 : 110) * pitchJitter,
        now
      );
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.14);
      gain.gain.setValueAtTime(vol * 0.9, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
      return;
    }

    if (ev.type === 'bumper' || ev.type === 'checkpoint') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const baseFreq = ev.type === 'checkpoint' ? 580 : 390;
      osc.frequency.setValueAtTime(baseFreq * pitchJitter, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.45, now + 0.12);
      gain.gain.setValueAtTime(vol * 0.7, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
      return;
    }

    if (ev.type === 'boost') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(170 * pitchJitter, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.16);
      gain.gain.setValueAtTime(vol * 0.45, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
      return;
    }

    if (ev.type === 'score' || ev.type === 'knockout') {
      // Rich multi-harmonic arena goal horn / knockout brass chord
      const freqs = ev.type === 'score' ? [146.8, 185.0, 220.0] : [130.8, 196.0];
      const dur = ev.type === 'score' ? 0.65 : 0.35;
      for (const f of freqs) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, now);
        gain.gain.setValueAtTime(vol * 0.36, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + dur + 0.02);
      }
    }
  }
}
