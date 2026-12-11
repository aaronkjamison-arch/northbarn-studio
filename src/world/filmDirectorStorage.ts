import {
  createDefaultMusicVideoFilmProject,
  type FilmDirectorProject,
} from './filmDirectorStudio';

export const FILM_DIRECTOR_STORAGE_KEY = 'loom3d_film_director_v1';

export interface FilmDirectorStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type FilmDirectorStorageLoadStatus =
  | 'empty'
  | 'loaded'
  | 'corrupt_json'
  | 'invalid_schema'
  | 'read_error';

export interface FilmDirectorLoadResult {
  project: FilmDirectorProject;
  status: FilmDirectorStorageLoadStatus;
  persistenceBlocked: boolean;
  errorMessage: string | null;
  rawCorruptPayload: string | null;
}

export type FilmDirectorSaveFailureReason =
  | 'quota_exceeded'
  | 'unavailable'
  | 'write_error';

export type FilmDirectorSaveResult =
  | {
      ok: true;
      errorMessage: null;
    }
  | {
      ok: false;
      reason: FilmDirectorSaveFailureReason;
      errorMessage: string;
    };

function resolveDefaultStorage(): {
  storage: FilmDirectorStorageAdapter | null;
  accessError: string | null;
} {
  if (typeof window === 'undefined') {
    return { storage: null, accessError: null };
  }
  try {
    return { storage: window.localStorage ?? null, accessError: null };
  } catch (error) {
    const detail = error instanceof Error && error.message ? error.message : 'Storage access blocked';
    return { storage: null, accessError: detail };
  }
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const maybeError = error as { name?: unknown; code?: unknown; message?: unknown };
  if (
    maybeError.name === 'QuotaExceededError' ||
    maybeError.name === 'NS_ERROR_DOM_QUOTA_REACHED'
  ) {
    return true;
  }
  if (maybeError.code === 22 || maybeError.code === 1014) {
    return true;
  }
  if (typeof maybeError.message === 'string' && /quota/i.test(maybeError.message)) {
    return true;
  }
  return false;
}

function isValidFilmDirectorProject(value: unknown): value is FilmDirectorProject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Partial<FilmDirectorProject>;
  if (!Array.isArray(candidate.scenes) || candidate.scenes.length === 0) {
    return false;
  }
  return candidate.scenes.every(
    (scene) => scene !== null && typeof scene === 'object' && !Array.isArray(scene)
  );
}

export function loadFilmDirectorProject(
  storage?: FilmDirectorStorageAdapter | null
): FilmDirectorLoadResult {
  let resolvedStorage: FilmDirectorStorageAdapter | null;
  if (storage === undefined) {
    const resolved = resolveDefaultStorage();
    if (resolved.accessError) {
      return {
        project: createDefaultMusicVideoFilmProject(),
        status: 'read_error',
        persistenceBlocked: true,
        errorMessage: `Unable to access browser storage for Film Director (${resolved.accessError}). Auto-save is paused to avoid overwriting saved data.`,
        rawCorruptPayload: null,
      };
    }
    resolvedStorage = resolved.storage;
  } else {
    resolvedStorage = storage;
  }

  if (!resolvedStorage) {
    return {
      project: createDefaultMusicVideoFilmProject(),
      status: 'empty',
      persistenceBlocked: false,
      errorMessage: null,
      rawCorruptPayload: null,
    };
  }

  let saved: string | null;
  try {
    saved = resolvedStorage.getItem(FILM_DIRECTOR_STORAGE_KEY);
  } catch (error) {
    const detail = error instanceof Error && error.message ? error.message : 'Storage read failed';
    return {
      project: createDefaultMusicVideoFilmProject(),
      status: 'read_error',
      persistenceBlocked: true,
      errorMessage: `Unable to read saved Film Director project from browser storage (${detail}). Auto-save is paused to avoid overwriting saved data.`,
      rawCorruptPayload: null,
    };
  }

  if (saved === null || saved === '') {
    return {
      project: createDefaultMusicVideoFilmProject(),
      status: 'empty',
      persistenceBlocked: false,
      errorMessage: null,
      rawCorruptPayload: null,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(saved);
  } catch {
    return {
      project: createDefaultMusicVideoFilmProject(),
      status: 'corrupt_json',
      persistenceBlocked: true,
      errorMessage:
        'Saved Film Director project could not be parsed (malformed JSON). Auto-save is paused so your stored data is not overwritten.',
      rawCorruptPayload: saved,
    };
  }

  if (!isValidFilmDirectorProject(parsed)) {
    return {
      project: createDefaultMusicVideoFilmProject(),
      status: 'invalid_schema',
      persistenceBlocked: true,
      errorMessage:
        'Saved Film Director project has an invalid format or empty scenes list. Auto-save is paused so your stored data is not overwritten.',
      rawCorruptPayload: saved,
    };
  }

  return {
    project: parsed,
    status: 'loaded',
    persistenceBlocked: false,
    errorMessage: null,
    rawCorruptPayload: null,
  };
}

export function saveFilmDirectorProject(
  project: FilmDirectorProject,
  storage?: FilmDirectorStorageAdapter | null
): FilmDirectorSaveResult {
  let resolvedStorage: FilmDirectorStorageAdapter | null;
  if (storage === undefined) {
    const resolved = resolveDefaultStorage();
    if (resolved.accessError) {
      return {
        ok: false,
        reason: 'unavailable',
        errorMessage: `Browser storage is unavailable (${resolved.accessError}). Your in-memory Film Director edits remain active for this session.`,
      };
    }
    resolvedStorage = resolved.storage;
  } else {
    resolvedStorage = storage;
  }

  if (!resolvedStorage) {
    return {
      ok: false,
      reason: 'unavailable',
      errorMessage:
        'Browser storage is unavailable. Your in-memory Film Director edits remain active for this session.',
    };
  }

  try {
    resolvedStorage.setItem(FILM_DIRECTOR_STORAGE_KEY, JSON.stringify(project));
    return { ok: true, errorMessage: null };
  } catch (error) {
    if (isQuotaExceededError(error)) {
      return {
        ok: false,
        reason: 'quota_exceeded',
        errorMessage:
          'Browser storage quota exceeded. Changes could not be saved automatically, but your in-memory Film Director edits remain active.',
      };
    }
    const detail = error instanceof Error && error.message ? error.message : 'Storage write failed';
    return {
      ok: false,
      reason: 'write_error',
      errorMessage: `Unable to save Film Director project to browser storage (${detail}). Your in-memory edits remain active.`,
    };
  }
}
