import type { TeaStemMixLevels } from './northBarnStudioStore';
import type { ProjectAudioManifest, StemLaneId } from './projectMediaStore';

export type AudioPlayerStatus =
  | 'idle'
  | 'loading'
  | 'empty'
  | 'ready_stems'
  | 'ready_master'
  | 'error';

export interface StudioAudioPlayerSnapshot {
  status: AudioPlayerStatus;
  projectId: string;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  bpm: number;
  errorMessage: string | null;
  waveformBars64: number[];
  stemEnvelopes44: Record<StemLaneId, number[]> | null;
  activeGains: Record<StemLaneId, number>;
  activeFileLabel: string | null;
}

const STEM_LANES: readonly StemLaneId[] = [
  'drums',
  'bass',
  'melodics',
  'vocals',
] as const;

export function dbToLinearGain(db: number): number {
  if (!Number.isFinite(db)) return 1;
  if (db <= -35.5) return 0;
  const clamped = Math.max(-36, Math.min(6, db));
  return Number(Math.pow(10, clamped / 20).toFixed(4));
}

export function computeEffectiveStemGains(
  teaMix: TeaStemMixLevels
): Record<StemLaneId, number> {
  const solo = teaMix.soloLane;
  const raw: Record<StemLaneId, number> = {
    drums: dbToLinearGain(teaMix.drumsDb),
    bass: dbToLinearGain(teaMix.bassDb),
    melodics: dbToLinearGain(teaMix.melodicsDb),
    vocals: dbToLinearGain(teaMix.vocalsDb),
  };
  if (solo === 'all') return raw;
  return {
    drums: solo === 'drums' ? raw.drums : 0,
    bass: solo === 'bass' ? raw.bass : 0,
    melodics: solo === 'melodics' ? raw.melodics : 0,
    vocals: solo === 'vocals' ? raw.vocals : 0,
  };
}

export function resampleEnvelopeToBuckets(
  values: number[],
  targetBuckets: number
): number[] {
  if (!values.length || targetBuckets <= 0) return [];
  const out: number[] = [];
  const step = values.length / targetBuckets;
  for (let i = 0; i < targetBuckets; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end && j < values.length; j += 1) {
      const v = Number(values[j]);
      if (Number.isFinite(v)) {
        sum += Math.max(0, Math.min(1, v));
        count += 1;
      }
    }
    out.push(Number((count > 0 ? sum / count : 0).toFixed(4)));
  }
  return out;
}

export function computeAudioBufferRmsBars(
  buffers: AudioBuffer[],
  barCount: number
): number[] {
  const validBuffers = buffers.filter((b) => b && b.length > 0);
  if (validBuffers.length === 0 || barCount <= 0) return [];

  const maxLen = Math.max(...validBuffers.map((b) => b.length));
  const rawBars: number[] = new Array<number>(barCount).fill(0);
  let peakRms = 0;

  for (let bIdx = 0; bIdx < barCount; bIdx += 1) {
    const startSample = Math.floor((bIdx / barCount) * maxLen);
    const endSample = Math.max(
      startSample + 1,
      Math.floor(((bIdx + 1) / barCount) * maxLen)
    );
    const windowSize = endSample - startSample;
    const stride = Math.max(1, Math.floor(windowSize / 900));

    let sumSq = 0;
    let sampleCount = 0;

    for (let s = startSample; s < endSample; s += stride) {
      let mixedSample = 0;
      for (const buf of validBuffers) {
        if (s < buf.length) {
          const ch0 = buf.getChannelData(0)[s] ?? 0;
          const ch1 =
            buf.numberOfChannels > 1 ? (buf.getChannelData(1)[s] ?? ch0) : ch0;
          mixedSample += (ch0 + ch1) * 0.5;
        }
      }
      sumSq += mixedSample * mixedSample;
      sampleCount += 1;
    }

    const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
    rawBars[bIdx] = rms;
    if (rms > peakRms) peakRms = rms;
  }

  if (peakRms <= 0.0001) {
    return rawBars.map(() => 0);
  }
  return rawBars.map((v) =>
    Number(Math.max(0, Math.min(1, v / peakRms)).toFixed(4))
  );
}

export class StudioAudioPlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private stemGains: Record<StemLaneId, GainNode | null> = {
    drums: null,
    bass: null,
    melodics: null,
    vocals: null,
  };

  private masterBuffer: AudioBuffer | null = null;
  private stemBuffers: Partial<Record<StemLaneId, AudioBuffer>> = {};
  private activeSources: AudioBufferSourceNode[] = [];
  private ignoreOnEnded = false;

  private loadToken = 0;
  private activeLoadPromise: Promise<void> | null = null;
  private clockTimer: number | null = null;
  private startCtxTime = 0;
  private startOffsetSec = 0;

  private listeners = new Set<(snap: StudioAudioPlayerSnapshot) => void>();
  private currentMix: TeaStemMixLevels = {
    drumsDb: 0,
    bassDb: 0,
    melodicsDb: 0,
    vocalsDb: 0,
    lookAheadMs: 400,
    soloLane: 'all',
    silentActingLocked: true,
  };

  private snapshot: StudioAudioPlayerSnapshot = {
    status: 'idle',
    projectId: '',
    isPlaying: false,
    currentTimeSec: 0,
    durationSec: 0,
    bpm: 0,
    errorMessage: null,
    waveformBars64: [],
    stemEnvelopes44: null,
    activeGains: { drums: 1, bass: 1, melodics: 1, vocals: 1 },
    activeFileLabel: null,
  };

  constructor() {
    this.syncWindowDebug();
  }

  public subscribe(
    cb: (snap: StudioAudioPlayerSnapshot) => void
  ): () => void {
    this.listeners.add(cb);
    cb(this.getSnapshot());
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getSnapshot(): StudioAudioPlayerSnapshot {
    return {
      ...this.snapshot,
      activeGains: { ...this.snapshot.activeGains },
    };
  }

  private emit(): void {
    this.syncWindowDebug();
    const snap = this.getSnapshot();
    this.listeners.forEach((cb) => cb(snap));
  }

  private syncWindowDebug(): void {
    if (typeof window === 'undefined') return;
    (
      window as unknown as {
        __NORTHBARN_AUDIO_DEBUG__?: Record<string, unknown>;
      }
    ).__NORTHBARN_AUDIO_DEBUG__ = {
      status: this.snapshot.status,
      projectId: this.snapshot.projectId,
      isPlaying: this.snapshot.isPlaying,
      mode: this.snapshot.status,
      currentTimeSec: Number(this.snapshot.currentTimeSec.toFixed(3)),
      durationSec: Number(this.snapshot.durationSec.toFixed(3)),
      bpm: this.snapshot.bpm,
      activeGains: { ...this.snapshot.activeGains },
      activeFileLabel: this.snapshot.activeFileLabel,
      contextState: this.ctx?.state ?? 'uninitialized',
      errorMessage: this.snapshot.errorMessage,
    };
  }

  private ensureAudioGraph(): AudioContext {
    if (typeof window === 'undefined') {
      throw new Error('Web Audio API requires a browser environment.');
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) {
      throw new Error('Browser Web Audio API (AudioContext) is unavailable.');
    }
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1;
      this.masterGain.connect(this.ctx.destination);

      for (const lane of STEM_LANES) {
        const gain = this.ctx.createGain();
        gain.gain.value = this.snapshot.activeGains[lane];
        gain.connect(this.masterGain);
        this.stemGains[lane] = gain;
      }
    }
    return this.ctx;
  }

  private stopSourcesOnly(): void {
    if (this.clockTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
    this.ignoreOnEnded = true;
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // Source already ended or unstarted
      }
      try {
        src.disconnect();
      } catch {
        // Ignore disconnect cleanup
      }
    }
    this.activeSources = [];
    this.ignoreOnEnded = false;
  }

  public setError(projectId: string, errorMessage: string): void {
    this.loadToken += 1;
    this.stopSourcesOnly();
    this.masterBuffer = null;
    this.stemBuffers = {};
    this.activeLoadPromise = null;
    this.startOffsetSec = 0;

    this.snapshot = {
      status: 'error',
      projectId,
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: 0,
      bpm: 0,
      errorMessage:
        errorMessage.trim() || 'Failed to load audio manifest for this project.',
      waveformBars64: [],
      stemEnvelopes44: null,
      activeGains: computeEffectiveStemGains(this.currentMix),
      activeFileLabel: null,
    };
    this.emit();
  }

  public async loadManifest(manifest: ProjectAudioManifest): Promise<void> {
    this.loadToken += 1;
    const myToken = this.loadToken;

    this.stopSourcesOnly();
    this.masterBuffer = null;
    this.stemBuffers = {};
    this.startOffsetSec = 0;

    if (!manifest.hasPlayableAudio) {
      this.activeLoadPromise = null;
      this.snapshot = {
        status: 'empty',
        projectId: manifest.projectId,
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: 0,
        bpm: manifest.stemScore?.bpm ?? 0,
        errorMessage: null,
        waveformBars64: [],
        stemEnvelopes44: null,
        activeGains: computeEffectiveStemGains(this.currentMix),
        activeFileLabel: null,
      };
      this.emit();
      return;
    }

    this.snapshot = {
      status: 'loading',
      projectId: manifest.projectId,
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: manifest.stemScore?.durationSec ?? 0,
      bpm: manifest.stemScore?.bpm ?? 0,
      errorMessage: null,
      waveformBars64: [],
      stemEnvelopes44: null,
      activeGains: computeEffectiveStemGains(this.currentMix),
      activeFileLabel: manifest.hasAllFourStems
        ? '4 Stems (drums / bass / melodics / vocals)'
        : (manifest.masterTrack?.fileName ?? null),
    };
    this.emit();

    const run = async () => {
      try {
        const ctx = this.ensureAudioGraph();

        if (manifest.hasAllFourStems) {
          const decodedPairs = await Promise.all(
            STEM_LANES.map(async (lane) => {
              const desc = manifest.stems[lane];
              if (!desc) {
                throw new Error(`Missing required stem descriptor for ${lane}.`);
              }
              const res = await fetch(desc.url);
              if (!res.ok) {
                throw new Error(
                  `Failed to fetch ${desc.fileName} (HTTP ${res.status}).`
                );
              }
              const arrayBuf = await res.arrayBuffer();
              if (arrayBuf.byteLength <= 0) {
                throw new Error(`Downloaded stem ${desc.fileName} is empty.`);
              }
              const decoded = await ctx.decodeAudioData(arrayBuf);
              return [lane, decoded] as const;
            })
          );

          if (myToken !== this.loadToken) return;

          const nextStems: Partial<Record<StemLaneId, AudioBuffer>> = {};
          const bufList: AudioBuffer[] = [];
          for (const [lane, buf] of decodedPairs) {
            nextStems[lane] = buf;
            bufList.push(buf);
          }

          const durationSec = Math.max(...bufList.map((b) => b.duration));
          const waveformBars64 = computeAudioBufferRmsBars(bufList, 64);

          let stemEnvelopes44: Record<StemLaneId, number[]>;
          if (manifest.stemScore?.envelopes) {
            stemEnvelopes44 = {
              drums: resampleEnvelopeToBuckets(
                manifest.stemScore.envelopes.drums,
                44
              ),
              bass: resampleEnvelopeToBuckets(
                manifest.stemScore.envelopes.bass,
                44
              ),
              melodics: resampleEnvelopeToBuckets(
                manifest.stemScore.envelopes.melodics,
                44
              ),
              vocals: resampleEnvelopeToBuckets(
                manifest.stemScore.envelopes.vocals,
                44
              ),
            };
          } else {
            stemEnvelopes44 = {
              drums: computeAudioBufferRmsBars([nextStems.drums!], 44),
              bass: computeAudioBufferRmsBars([nextStems.bass!], 44),
              melodics: computeAudioBufferRmsBars([nextStems.melodics!], 44),
              vocals: computeAudioBufferRmsBars([nextStems.vocals!], 44),
            };
          }

          this.stemBuffers = nextStems;
          this.snapshot = {
            ...this.snapshot,
            status: 'ready_stems',
            isPlaying: false,
            currentTimeSec: 0,
            durationSec,
            bpm: manifest.stemScore?.bpm ?? this.snapshot.bpm,
            errorMessage: null,
            waveformBars64,
            stemEnvelopes44,
            activeFileLabel: 'drums / bass / melodics / vocals (.flac)',
          };
          this.emit();
          return;
        }

        if (manifest.masterTrack) {
          const res = await fetch(manifest.masterTrack.url);
          if (!res.ok) {
            throw new Error(
              `Failed to fetch ${manifest.masterTrack.fileName} (HTTP ${res.status}).`
            );
          }
          const arrayBuf = await res.arrayBuffer();
          if (arrayBuf.byteLength <= 0) {
            throw new Error(
              `Downloaded audio ${manifest.masterTrack.fileName} is empty.`
            );
          }
          const decoded = await ctx.decodeAudioData(arrayBuf);
          if (myToken !== this.loadToken) return;

          this.masterBuffer = decoded;
          this.snapshot = {
            ...this.snapshot,
            status: 'ready_master',
            isPlaying: false,
            currentTimeSec: 0,
            durationSec: decoded.duration,
            errorMessage: null,
            waveformBars64: computeAudioBufferRmsBars([decoded], 64),
            stemEnvelopes44: null,
            activeFileLabel: manifest.masterTrack.fileName,
          };
          this.emit();
        }
      } catch (err) {
        if (myToken !== this.loadToken) return;
        this.snapshot = {
          ...this.snapshot,
          status: 'error',
          isPlaying: false,
          errorMessage:
            err instanceof Error
              ? err.message
              : 'Failed to decode project audio.',
        };
        this.emit();
      } finally {
        if (myToken === this.loadToken) {
          this.activeLoadPromise = null;
        }
      }
    };

    this.activeLoadPromise = run();
    await this.activeLoadPromise;
  }

  public applyMix(teaMix: TeaStemMixLevels): void {
    this.currentMix = { ...teaMix };
    const nextGains = computeEffectiveStemGains(teaMix);
    this.snapshot = {
      ...this.snapshot,
      activeGains: nextGains,
    };
    if (this.ctx && this.ctx.state !== 'closed') {
      const now = this.ctx.currentTime;
      for (const lane of STEM_LANES) {
        const gainNode = this.stemGains[lane];
        if (gainNode) {
          gainNode.gain.setTargetAtTime(nextGains[lane], now, 0.015);
        }
      }
    }
    this.emit();
  }

  public async play(fromOffsetSec?: number): Promise<void> {
    const ctx = this.ensureAudioGraph();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (this.snapshot.status === 'loading' && this.activeLoadPromise) {
      await this.activeLoadPromise;
    }
    if (
      this.snapshot.status !== 'ready_stems' &&
      this.snapshot.status !== 'ready_master'
    ) {
      throw new Error(
        this.snapshot.errorMessage ||
          'No decoded audio loaded for this project yet.'
      );
    }

    const dur = Math.max(0.1, this.snapshot.durationSec);
    const requested =
      fromOffsetSec !== undefined ? fromOffsetSec : this.startOffsetSec;
    const clampedOffset =
      requested >= dur - 0.15 ? 0 : Math.max(0, Math.min(dur - 0.05, requested));

    this.stopSourcesOnly();
    this.applyMix(this.currentMix);

    const when = ctx.currentTime + 0.015;
    const nextSources: AudioBufferSourceNode[] = [];

    if (this.snapshot.status === 'ready_stems') {
      for (const lane of STEM_LANES) {
        const buf = this.stemBuffers[lane];
        const gainNode = this.stemGains[lane];
        if (!buf || !gainNode) {
          throw new Error(`Decoded audio buffer missing for stem: ${lane}.`);
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(gainNode);
        src.start(when, clampedOffset);
        nextSources.push(src);
      }
    } else if (this.masterBuffer && this.masterGain) {
      const src = ctx.createBufferSource();
      src.buffer = this.masterBuffer;
      src.connect(this.masterGain);
      src.start(when, clampedOffset);
      nextSources.push(src);
    } else {
      throw new Error('No audio buffers available to start playback.');
    }

    const leadSource = nextSources[0];
    if (leadSource) {
      leadSource.onended = () => {
        if (this.ignoreOnEnded) return;
        this.stopSourcesOnly();
        this.startOffsetSec = 0;
        this.snapshot = {
          ...this.snapshot,
          isPlaying: false,
          currentTimeSec: 0,
        };
        this.emit();
      };
    }

    this.activeSources = nextSources;
    this.startCtxTime = when;
    this.startOffsetSec = clampedOffset;
    this.snapshot = {
      ...this.snapshot,
      isPlaying: true,
      currentTimeSec: clampedOffset,
    };
    this.emit();

    if (typeof window !== 'undefined') {
      this.clockTimer = window.setInterval(() => {
        if (!this.ctx || !this.snapshot.isPlaying) return;
        const elapsed = Math.max(0, this.ctx.currentTime - this.startCtxTime);
        const cur = Math.min(dur, this.startOffsetSec + elapsed);
        this.snapshot = {
          ...this.snapshot,
          currentTimeSec: cur,
        };
        this.emit();
      }, 100);
    }
  }

  public pause(): void {
    if (!this.snapshot.isPlaying) return;
    if (this.ctx) {
      const elapsed = Math.max(0, this.ctx.currentTime - this.startCtxTime);
      this.startOffsetSec = Math.min(
        this.snapshot.durationSec,
        this.startOffsetSec + elapsed
      );
    }
    this.stopSourcesOnly();
    this.snapshot = {
      ...this.snapshot,
      isPlaying: false,
      currentTimeSec: this.startOffsetSec,
    };
    this.emit();
  }

  public async seek(targetSec: number): Promise<void> {
    const dur = Math.max(0, this.snapshot.durationSec);
    const clamped =
      dur > 0 ? Math.max(0, Math.min(dur - 0.05, targetSec)) : 0;
    this.startOffsetSec = clamped;
    if (this.snapshot.isPlaying) {
      await this.play(clamped);
    } else {
      this.snapshot = {
        ...this.snapshot,
        currentTimeSec: clamped,
      };
      this.emit();
    }
  }

  public dispose(): void {
    this.loadToken += 1;
    this.stopSourcesOnly();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
      this.ctx = null;
    }
    this.listeners.clear();
  }
}
