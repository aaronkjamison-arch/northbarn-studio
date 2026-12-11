import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDefaultMusicVideoFilmProject,
  createDialogueSceneFilmProject,
} from './filmDirectorStudio';
import {
  FILM_DIRECTOR_STORAGE_KEY,
  loadFilmDirectorProject,
  saveFilmDirectorProject,
  type FilmDirectorStorageAdapter,
} from './filmDirectorStorage';

function createMemoryStorage(initial: Record<string, string> = {}): {
  storage: FilmDirectorStorageAdapter;
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    storage: {
      getItem: (key) => (data.has(key) ? data.get(key)! : null),
      setItem: (key, value) => {
        data.set(key, value);
      },
    },
  };
}

test('loadFilmDirectorProject returns default project with persistence enabled for empty storage', () => {
  const { storage } = createMemoryStorage();
  const result = loadFilmDirectorProject(storage);

  assert.equal(result.status, 'empty');
  assert.equal(result.persistenceBlocked, false);
  assert.equal(result.errorMessage, null);
  assert.equal(result.rawCorruptPayload, null);
  assert.ok(result.project.scenes.length > 0);
  assert.equal(result.project.templateId, 'ai_pop_music_video');
});

test('loadFilmDirectorProject loads valid stored FilmDirectorProject without blocking persistence', () => {
  const savedProject = createDialogueSceneFilmProject();
  savedProject.title = 'Custom Saved Cut';
  const { storage } = createMemoryStorage({
    [FILM_DIRECTOR_STORAGE_KEY]: JSON.stringify(savedProject),
  });

  const result = loadFilmDirectorProject(storage);

  assert.equal(result.status, 'loaded');
  assert.equal(result.persistenceBlocked, false);
  assert.equal(result.errorMessage, null);
  assert.equal(result.rawCorruptPayload, null);
  assert.equal(result.project.title, 'Custom Saved Cut');
  assert.equal(result.project.templateId, 'narrative_dialogue');
  assert.equal(result.project.scenes.length, savedProject.scenes.length);
});

test('loadFilmDirectorProject blocks persistence and preserves raw payload on malformed JSON', () => {
  const corruptRaw = '{"id":"film_corrupt","scenes":[{broken';
  const { storage } = createMemoryStorage({
    [FILM_DIRECTOR_STORAGE_KEY]: corruptRaw,
  });

  const result = loadFilmDirectorProject(storage);

  assert.equal(result.status, 'corrupt_json');
  assert.equal(result.persistenceBlocked, true);
  assert.ok(result.errorMessage && /malformed JSON/i.test(result.errorMessage));
  assert.equal(result.rawCorruptPayload, corruptRaw);
  assert.ok(result.project.scenes.length > 0);
});

test('loadFilmDirectorProject blocks persistence and preserves raw payload when scenes array is empty or schema is invalid', () => {
  const emptyScenesRaw = JSON.stringify({
    ...createDefaultMusicVideoFilmProject(),
    scenes: [],
  });
  const { storage: emptyScenesStorage } = createMemoryStorage({
    [FILM_DIRECTOR_STORAGE_KEY]: emptyScenesRaw,
  });

  const emptyScenesResult = loadFilmDirectorProject(emptyScenesStorage);
  assert.equal(emptyScenesResult.status, 'invalid_schema');
  assert.equal(emptyScenesResult.persistenceBlocked, true);
  assert.ok(emptyScenesResult.errorMessage && /invalid|empty scenes/i.test(emptyScenesResult.errorMessage));
  assert.equal(emptyScenesResult.rawCorruptPayload, emptyScenesRaw);
  assert.ok(emptyScenesResult.project.scenes.length > 0);

  const nonObjectRaw = JSON.stringify(['not', 'a', 'project']);
  const { storage: nonObjectStorage } = createMemoryStorage({
    [FILM_DIRECTOR_STORAGE_KEY]: nonObjectRaw,
  });

  const nonObjectResult = loadFilmDirectorProject(nonObjectStorage);
  assert.equal(nonObjectResult.status, 'invalid_schema');
  assert.equal(nonObjectResult.persistenceBlocked, true);
  assert.equal(nonObjectResult.rawCorruptPayload, nonObjectRaw);
});

test('loadFilmDirectorProject handles localStorage.getItem exceptions without throwing and blocks persistence', () => {
  const throwingStorage: FilmDirectorStorageAdapter = {
    getItem: () => {
      throw new Error('SecurityError: storage denied');
    },
    setItem: () => {},
  };

  const result = loadFilmDirectorProject(throwingStorage);

  assert.equal(result.status, 'read_error');
  assert.equal(result.persistenceBlocked, true);
  assert.ok(result.errorMessage && /storage denied/i.test(result.errorMessage));
  assert.equal(result.rawCorruptPayload, null);
  assert.ok(result.project.scenes.length > 0);
});

test('saveFilmDirectorProject writes valid JSON on success', () => {
  const { storage, data } = createMemoryStorage();
  const project = createDefaultMusicVideoFilmProject();

  const result = saveFilmDirectorProject(project, storage);

  assert.equal(result.ok, true);
  assert.equal(result.errorMessage, null);
  assert.equal(data.get(FILM_DIRECTOR_STORAGE_KEY), JSON.stringify(project));
});

test('saveFilmDirectorProject catches QuotaExceededError and returns structured quota_exceeded failure', () => {
  const quotaStorage: FilmDirectorStorageAdapter = {
    getItem: () => null,
    setItem: () => {
      const err = new Error('The quota has been exceeded.');
      err.name = 'QuotaExceededError';
      throw err;
    },
  };

  const result = saveFilmDirectorProject(createDefaultMusicVideoFilmProject(), quotaStorage);

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'quota_exceeded');
  assert.ok(/quota/i.test(result.errorMessage));
});

test('saveFilmDirectorProject catches generic write errors and unavailable storage cleanly', () => {
  const privateStorage: FilmDirectorStorageAdapter = {
    getItem: () => null,
    setItem: () => {
      throw new Error('Private browsing blocked writes');
    },
  };

  const writeFail = saveFilmDirectorProject(createDefaultMusicVideoFilmProject(), privateStorage);
  assert.equal(writeFail.ok, false);
  assert.equal(writeFail.reason, 'write_error');
  assert.ok(/Private browsing blocked writes/i.test(writeFail.errorMessage));

  const unavailable = saveFilmDirectorProject(createDefaultMusicVideoFilmProject(), null);
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.reason, 'unavailable');
  assert.ok(/unavailable/i.test(unavailable.errorMessage));
});
