import { useCallback, useSyncExternalStore } from 'react';
import type { StudioAudioPlayerSnapshot } from './studioAudioPlayer';

export type PlayheadListener = () => void;

export interface FilmPlayheadStore {
  getPlayheadSec: () => number;
  setPlayheadSec: (nextSec: number) => void;
  subscribe: (listener: PlayheadListener) => () => void;
}

function sanitizePlayheadSec(value: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return value < 0 ? 0 : value;
}

/**
 * Creates a zero-dependency external store for transient Film Studio playhead updates.
 * Subscribers are only notified when the sanitized playhead value actually changes.
 */
export function createFilmPlayheadStore(initialSec = 0): FilmPlayheadStore {
  let currentSec = sanitizePlayheadSec(initialSec) ?? 0;
  const listeners = new Set<PlayheadListener>();

  const getPlayheadSec = (): number => currentSec;

  const setPlayheadSec = (nextSec: number): void => {
    const sanitized = sanitizePlayheadSec(nextSec);
    if (sanitized === null || Object.is(sanitized, currentSec)) {
      return;
    }
    currentSec = sanitized;
    listeners.forEach((listener) => {
      listener();
    });
  };

  const subscribe = (listener: PlayheadListener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return {
    getPlayheadSec,
    setPlayheadSec,
    subscribe,
  };
}

const defaultFilmPlayheadStore = createFilmPlayheadStore(0);

export const getPlayheadSec = defaultFilmPlayheadStore.getPlayheadSec;
export const setPlayheadSec = defaultFilmPlayheadStore.setPlayheadSec;
export const subscribe = defaultFilmPlayheadStore.subscribe;

/**
 * React 19 useSyncExternalStore-backed hook for leaf UI components that render
 * the live Film Studio playhead without triggering parent tree re-renders.
 */
export function useFilmPlayheadSec(): number {
  return useSyncExternalStore(subscribe, getPlayheadSec, getPlayheadSec);
}

export interface PlayheadBeatWindow {
  beatNumber: number;
  startSec: number;
  endSec: number;
}

export function resolveActiveBeatNumberForPlayhead(
  filmScenes: readonly PlayheadBeatWindow[],
  playheadSec: number
): number {
  const cleanSec = sanitizePlayheadSec(playheadSec) ?? 0;
  const match =
    filmScenes.find(
      (sc) => cleanSec >= sc.startSec && cleanSec < sc.endSec
    ) ?? filmScenes[0];
  return match?.beatNumber ?? 1;
}

/**
 * Quantized beat-number selector over filmPlayheadStore.
 * Returns a primitive integer beatNumber so components that display the active
 * 15s scene card only re-render on beat boundaries (zero 10 Hz / 8 Hz churn).
 */
export function useFilmActiveBeatNumber(
  filmScenes: readonly PlayheadBeatWindow[],
  store: FilmPlayheadStore = defaultFilmPlayheadStore
): number {
  const getBeatSnapshot = useCallback(
    () =>
      resolveActiveBeatNumberForPlayhead(filmScenes, store.getPlayheadSec()),
    [filmScenes, store]
  );
  return useSyncExternalStore(
    store.subscribe,
    getBeatSnapshot,
    getBeatSnapshot
  );
}

/**
 * Compares all non-playhead metadata fields on StudioAudioPlayerSnapshot so
 * 100ms currentTimeSec ticks do not trigger React state updates on parent components.
 */
export function areAudioSnapshotMetaFieldsEqual(
  prev: StudioAudioPlayerSnapshot,
  next: StudioAudioPlayerSnapshot
): boolean {
  return (
    prev.status === next.status &&
    prev.projectId === next.projectId &&
    prev.isPlaying === next.isPlaying &&
    prev.durationSec === next.durationSec &&
    prev.bpm === next.bpm &&
    prev.errorMessage === next.errorMessage &&
    prev.waveformBars64 === next.waveformBars64 &&
    prev.stemEnvelopes44 === next.stemEnvelopes44 &&
    prev.activeGains.drums === next.activeGains.drums &&
    prev.activeGains.bass === next.activeGains.bass &&
    prev.activeGains.melodics === next.activeGains.melodics &&
    prev.activeGains.vocals === next.activeGains.vocals &&
    prev.activeFileLabel === next.activeFileLabel
  );
}

/**
 * Handles StudioAudioPlayer snapshot updates by routing active 100ms ticks to
 * the external playhead store and committing playheadSec to persisted room state
 * only when playback pauses or ends.
 */
export function createAudioSnapshotPlayheadHandler(options: {
  setPlayhead: (sec: number) => void;
  onCommitPlayhead: (sec: number, snap: StudioAudioPlayerSnapshot) => void;
  onMetaSnapshot?: (snap: StudioAudioPlayerSnapshot) => void;
  getActiveProjectId?: () => string;
}): (snap: StudioAudioPlayerSnapshot) => void {
  let wasPlaying = false;
  let lastMetaSnap: StudioAudioPlayerSnapshot | null = null;

  return (snap: StudioAudioPlayerSnapshot) => {
    const activeProjectId = options.getActiveProjectId?.();
    const isStaleProject = Boolean(
      activeProjectId && snap.projectId && snap.projectId !== activeProjectId
    );

    if (
      !isStaleProject &&
      options.onMetaSnapshot &&
      (!lastMetaSnap || !areAudioSnapshotMetaFieldsEqual(lastMetaSnap, snap))
    ) {
      lastMetaSnap = snap;
      options.onMetaSnapshot(snap);
    }

    if (isStaleProject) {
      if (!snap.isPlaying) {
        wasPlaying = false;
      }
      return;
    }

    const nextPlayheadSec = Number(snap.currentTimeSec.toFixed(2));
    if (snap.isPlaying) {
      wasPlaying = true;
      options.setPlayhead(nextPlayheadSec);
    } else if (wasPlaying) {
      wasPlaying = false;
      options.setPlayhead(nextPlayheadSec);
      options.onCommitPlayhead(nextPlayheadSec, snap);
    }
  };
}
