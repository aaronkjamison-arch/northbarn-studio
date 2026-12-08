import type { EvaluatedFilmFrame } from './filmDirectorStudio';

/**
 * Procedural Web Audio Vocal Formant + Tempo Pulse Guide Synthesizer (Zero External Audio Files / Zero 404s).
 * Lets directors hear real-time sung melody contours & spoken syllable cadences synced to character jaw/lip visemes,
 * and provides an optional MediaStreamAudioTrack for recording directed WebM base reels.
 */
export class FilmDirectorAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private voiceOsc: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private formant1: BiquadFilterNode | null = null;
  private formant2: BiquadFilterNode | null = null;
  private voiceGain: GainNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private lastBeatIndex = -1;

  private ensureInit(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.22;
      this.masterGain.connect(this.ctx.destination);

      this.streamDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this.streamDest);

      // Two-oscillator + dual-formant vocal tract synthesizer
      this.voiceOsc = this.ctx.createOscillator();
      this.voiceOsc.type = 'sawtooth';
      this.voiceOsc.frequency.value = 220;

      this.subOsc = this.ctx.createOscillator();
      this.subOsc.type = 'triangle';
      this.subOsc.frequency.value = 220;

      this.formant1 = this.ctx.createBiquadFilter();
      this.formant1.type = 'bandpass';
      this.formant1.frequency.value = 650;
      this.formant1.Q.value = 4.5;

      this.formant2 = this.ctx.createBiquadFilter();
      this.formant2.type = 'bandpass';
      this.formant2.frequency.value = 1400;
      this.formant2.Q.value = 5.5;

      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.value = 0;

      this.voiceOsc.connect(this.formant1);
      this.voiceOsc.connect(this.formant2);
      this.subOsc.connect(this.formant1);

      this.formant1.connect(this.voiceGain);
      this.formant2.connect(this.voiceGain);
      this.voiceGain.connect(this.masterGain);

      this.voiceOsc.start();
      this.subOsc.start();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return true;
  }

  public getAudioStreamTrack(): MediaStreamTrack | null {
    if (!this.ensureInit() || !this.streamDest) return null;
    return this.streamDest.stream.getAudioTracks()[0] ?? null;
  }

  public updateFrame(frame: EvaluatedFilmFrame, enabled: boolean): void {
    if (!enabled) {
      this.silence();
      return;
    }
    if (!this.ensureInit() || !this.ctx || !this.voiceGain || !this.voiceOsc || !this.subOsc || !this.formant1 || !this.formant2 || !this.masterGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const bpm = Math.max(60, Math.min(200, frame.scene.bpm || 120));
    const beatIndex = Math.floor((frame.globalTimeSec * bpm) / 60);

    // Subtle studio metronome / kick-pulse on beat boundaries during singing scenes
    if (beatIndex !== this.lastBeatIndex && beatIndex >= 0) {
      this.lastBeatIndex = beatIndex;
      const isDownbeat = beatIndex % 4 === 0;
      const clickOsc = this.ctx.createOscillator();
      const clickGain = this.ctx.createGain();
      clickOsc.type = 'sine';
      clickOsc.frequency.setValueAtTime(isDownbeat ? 118 : 82, now);
      clickOsc.frequency.exponentialRampToValueAtTime(42, now + 0.08);
      clickGain.gain.setValueAtTime(isDownbeat ? 0.24 : 0.12, now);
      clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      clickOsc.connect(clickGain);
      clickGain.connect(this.masterGain);
      clickOsc.start(now);
      clickOsc.stop(now + 0.095);
    }

    // Find active voicing character
    const speaker =
      (frame.activeSubtitle
        ? frame.actors[frame.activeSubtitle.speakerMarkId]
        : null) ??
      Object.values(frame.actors).find(
        (a) => a.enabled && a.viseme.isVoicing && a.viseme.currentPitchHz > 0
      );

    if (!speaker || !speaker.viseme.isVoicing || speaker.viseme.currentPitchHz <= 0) {
      this.voiceGain.gain.setTargetAtTime(0, now, 0.025);
      return;
    }

    const v = speaker.viseme;
    const targetHz = v.currentPitchHz;
    this.voiceOsc.frequency.setTargetAtTime(targetHz, now, 0.018);
    this.subOsc.frequency.setTargetAtTime(
      v.vocalMode === 'singing' ? targetHz * 0.5 : targetHz,
      now,
      0.018
    );

    // Map viseme jawOpen / lipSpread / lipPucker onto human vowel formants F1 & F2!
    const f1 = 310 + v.jawOpen01 * 480 - v.lipPucker01 * 90;
    const f2 = 950 + v.lipSpread01 * 1250 - v.lipPucker01 * 380;
    this.formant1.frequency.setTargetAtTime(Math.max(250, f1), now, 0.02);
    this.formant2.frequency.setTargetAtTime(Math.max(700, f2), now, 0.02);

    const level =
      (v.vocalMode === 'singing' ? 0.42 : 0.28) *
      (0.3 + 0.7 * Math.max(0.15, v.jawOpen01));
    this.voiceGain.gain.setTargetAtTime(level, now, 0.02);
  }

  public silence(): void {
    this.lastBeatIndex = -1;
    if (this.ctx && this.voiceGain) {
      this.voiceGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    }
  }

  public dispose(): void {
    this.silence();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
