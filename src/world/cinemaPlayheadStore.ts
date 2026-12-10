import { useCallback, useSyncExternalStore } from 'react';
import {
  createFilmPlayheadStore,
  type FilmPlayheadStore,
} from '../hub/filmPlayheadStore';
import {
  createDefaultMusicVideoFilmProject,
  getTotalFilmDurationSec,
  type FilmDirectorProject,
} from './filmDirectorStudio';

const defaultCinemaPlayheadStore = createFilmPlayheadStore(0);

export const getCinemaPlayheadSec = defaultCinemaPlayheadStore.getPlayheadSec;
export const setCinemaPlayheadSec = defaultCinemaPlayheadStore.setPlayheadSec;
export const subscribeCinemaPlayhead = defaultCinemaPlayheadStore.subscribe;

/**
 * React 19 useSyncExternalStore-backed hook for leaf 3D Cinema UI components
 * that render the live playhead without triggering root App re-renders.
 */
export function useCinemaPlayheadSec(
  store: FilmPlayheadStore = defaultCinemaPlayheadStore
): number {
  return useSyncExternalStore(
    store.subscribe,
    store.getPlayheadSec,
    store.getPlayheadSec
  );
}

/**
 * Resolves the active scene cut index at `globalTimeSec` using the exact same
 * duration and boundary clamping logic as `evaluateFilmProjectAtTime`.
 */
export function resolveActiveFilmSceneIndex(
  project: FilmDirectorProject | null | undefined,
  globalTimeSec: number
): number {
  if (!project) return 0;
  const scenes =
    project.scenes.length > 0
      ? project.scenes
      : createDefaultMusicVideoFilmProject().scenes;
  const totalDurationSec = getTotalFilmDurationSec({ ...project, scenes });
  const cleanSec =
    typeof globalTimeSec === 'number' && Number.isFinite(globalTimeSec)
      ? globalTimeSec
      : 0;
  const clampedGlobal = Math.max(0, Math.min(totalDurationSec, cleanSec));

  let chosenIndex = scenes.length - 1;
  let running = 0;

  for (let i = 0; i < scenes.length; i++) {
    const dur = Math.max(1.5, Math.min(30, scenes[i]!.durationSec));
    if (clampedGlobal <= running + dur || i === scenes.length - 1) {
      chosenIndex = i;
      break;
    }
    running += dur;
  }

  return chosenIndex;
}

/**
 * Quantized scene-index selector over cinemaPlayheadStore.
 * Returns a primitive integer scene index so consumers (e.g. WorldViewport stage
 * selection and FilmDirectorPanel cut highlights) only re-render on cut boundaries.
 */
export function useCinemaActiveSceneIndex(
  project: FilmDirectorProject | null | undefined,
  store: FilmPlayheadStore = defaultCinemaPlayheadStore
): number {
  const getSceneIndexSnapshot = useCallback(
    () => resolveActiveFilmSceneIndex(project, store.getPlayheadSec()),
    [project, store]
  );
  return useSyncExternalStore(
    store.subscribe,
    getSceneIndexSnapshot,
    getSceneIndexSnapshot
  );
}
