import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ContinuityImageRejectedError,
  NorthBarnSqliteHubStore,
  RUNPOD_DEFAULT_DB_PATH,
  resolveNorthBarnDbPath,
  validateContinuityImageUrl,
} from './sqliteHubDb';
import { resolveVaultImageRootDir } from './projectMediaStore';

test('NorthBarnSqliteHubStore initializes WAL mode and 3 STRICT tables', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-test-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');

  const store = new NorthBarnSqliteHubStore(dbFile);
  try {
    const status = store.getStatus();
    assert.equal(status.engine, 'node:sqlite');
    assert.equal(status.journalMode, 'wal');
    assert.equal(status.foreignKeysEnabled, true);
    assert.equal(status.runpodTargetDbPath, RUNPOD_DEFAULT_DB_PATH);
    assert.deepEqual(store.verifyStrictTablesInSchema(), [
      'agent_memories',
      'continuity_entities',
      'studio_rooms',
    ]);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('NorthBarnSqliteHubStore persists rooms, continuity entities, and agent memories across close/reopen', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-reload-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');

  const writer = new NorthBarnSqliteHubStore(dbFile);
  writer.upsertStudioRoom({
    studioId: 'film',
    projectTitle: 'Where Starlight Falls — SQLite Master',
    kindTag: '4-Act Mythic Music Film',
    activeStage: 4,
    highestApprovedStage: 3,
    directorMode: 'co_direct',
    storyOrConceptText: 'Dry mossy Mirror Pond bank; Silent Acting ON.',
    lockedStyleId: 'mythic_oil',
    gameRuleFence: 'standard',
    roomExtra: { guideVisible: true, customMarker: 'beat_1_locked' },
  });

  writer.upsertContinuityEntity({
    id: 'vault_wing_crown_front',
    studioId: 'film',
    kind: 'prop',
    name: 'Winged Silver Crown',
    angleLabel: 'Front Sheet',
    description: 'Filigree silver crown catching rose-gold sunbreak.',
    reasonWhy: 'Locked across Beats 8 and 9.',
    imageUrl: '/src/assets/images/starlight_crown_bridge_1796693438004.jpg',
    pinnedToWorldBible: true,
    sourceLabel: 'SQLite Vault',
  });

  writer.upsertAgentMemory({
    id: 'rule_no_rubber_band',
    targetScope: 'game',
    kind: 'rule',
    role: 'user',
    title: 'Zero Rubber-Banding in HBHL Sim',
    text: 'Never boost trailing skater max velocity artificially.',
    stageContext: 2,
    pinned: true,
  });

  writer.close();

  // Reopen fresh connection to verify durable disk persistence (simulating server restart / browser reload)
  const reader = new NorthBarnSqliteHubStore(dbFile);
  try {
    const snap = reader.loadSnapshot();
    assert.equal(snap.status.counts.rooms, 1);
    assert.equal(snap.status.counts.entities, 1);
    assert.equal(snap.status.counts.memories, 1);

    assert.equal(snap.rooms[0]?.projectTitle, 'Where Starlight Falls — SQLite Master');
    assert.equal(snap.rooms[0]?.activeStage, 4);
    assert.equal(snap.rooms[0]?.highestApprovedStage, 3);
    assert.equal(JSON.parse(snap.rooms[0]?.roomExtraJson ?? '{}').customMarker, 'beat_1_locked');

    assert.equal(snap.entities[0]?.name, 'Winged Silver Crown');
    assert.equal(snap.entities[0]?.pinnedToWorldBible, true);

    assert.equal(snap.memories[0]?.title, 'Zero Rubber-Banding in HBHL Sim');
    assert.equal(snap.memories[0]?.pinned, true);

    assert.equal(reader.deleteAgentMemory('rule_no_rubber_band'), true);
    assert.equal(reader.getStatus().counts.memories, 0);
  } finally {
    reader.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveNorthBarnDbPath honors NORTHBARN_DB_PATH environment override', () => {
  const prev = process.env.NORTHBARN_DB_PATH;
  const customPath = path.join(os.tmpdir(), 'custom-nb-dir', 'hub.db');
  process.env.NORTHBARN_DB_PATH = customPath;
  try {
    assert.equal(resolveNorthBarnDbPath(), path.resolve(customPath));
  } finally {
    if (prev === undefined) {
      delete process.env.NORTHBARN_DB_PATH;
    } else {
      process.env.NORTHBARN_DB_PATH = prev;
    }
  }
});

test('vault image root follows NORTHBARN_DB_PATH (scratch DB keeps uploads out of data/)', () => {
  const prev = process.env.NORTHBARN_DB_PATH;
  const scratchDb = path.join(os.tmpdir(), 'nb-scratch-vault', 'test-hub.db');
  process.env.NORTHBARN_DB_PATH = scratchDb;
  try {
    assert.equal(
      resolveVaultImageRootDir(resolveNorthBarnDbPath()),
      path.join(path.dirname(path.resolve(scratchDb)), 'media', 'vault')
    );
    delete process.env.NORTHBARN_DB_PATH;
    if (process.platform === 'win32') {
      assert.equal(
        resolveVaultImageRootDir(resolveNorthBarnDbPath()),
        path.resolve(process.cwd(), 'data', 'media', 'vault')
      );
    }
  } finally {
    if (prev === undefined) {
      delete process.env.NORTHBARN_DB_PATH;
    } else {
      process.env.NORTHBARN_DB_PATH = prev;
    }
  }
});

test('validateContinuityImageUrl never substitutes a stock image', () => {
  // Empty / missing -> honest empty string (UI shows "No image yet")
  assert.equal(validateContinuityImageUrl(undefined, 'e1'), '');
  assert.equal(validateContinuityImageUrl('   ', 'e1'), '');
  // Real paths and bundled starter assets stay unchanged
  assert.equal(
    validateContinuityImageUrl('/src/assets/images/cast_aiyla_singer_1796693438851.jpg', 'e1'),
    '/src/assets/images/cast_aiyla_singer_1796693438851.jpg'
  );
  assert.equal(
    validateContinuityImageUrl('/api/vault/images/film/vimg_0123456789abcdef01234567.png', 'e1'),
    '/api/vault/images/film/vimg_0123456789abcdef01234567.png'
  );
  assert.equal(
    validateContinuityImageUrl('data:image/png;base64,iVBORw0KGgo=', 'e1'),
    'data:image/png;base64,iVBORw0KGgo='
  );
  // Oversized, bad type, and junk URLs are rejected with the entity id
  const huge = `data:image/png;base64,${'A'.repeat(300000)}`;
  assert.throws(
    () => validateContinuityImageUrl(huge, 'vault_big'),
    (err: unknown) =>
      err instanceof ContinuityImageRejectedError &&
      err.entityId === 'vault_big' &&
      /max 262144/.test(err.message)
  );
  assert.throws(
    () => validateContinuityImageUrl('data:image/gif;base64,R0lGOD', 'vault_gif'),
    ContinuityImageRejectedError
  );
  assert.throws(
    () => validateContinuityImageUrl('javascript:alert(1)', 'vault_js'),
    ContinuityImageRejectedError
  );
  assert.throws(
    () => validateContinuityImageUrl('//evil.example/x.png', 'vault_proto'),
    ContinuityImageRejectedError
  );
});

test('entity with no image saves "" and a rejected batch saves nothing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-img-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);
  try {
    const saved = store.upsertContinuityEntity({
      id: 'vault_no_image',
      studioId: 'film',
      name: 'Sheet Without Picture',
      imageUrl: '',
    });
    assert.equal(saved.imageUrl, '');
    assert.equal(store.loadSnapshot().entities[0]?.imageUrl, '');

    assert.throws(
      () =>
        store.upsertContinuityEntitiesBatch([
          { id: 'batch_ok', studioId: 'film', name: 'OK', imageUrl: '/x.png' },
          {
            id: 'batch_bad',
            studioId: 'film',
            name: 'Bad',
            imageUrl: 'data:image/gif;base64,R0lGOD',
          },
        ]),
      (err: unknown) =>
        err instanceof ContinuityImageRejectedError && err.entityId === 'batch_bad'
    );
    const ids = store.loadSnapshot().entities.map((e) => e.id);
    assert.deepEqual(ids, ['vault_no_image']);

    const okBatch = store.upsertContinuityEntitiesBatch([
      { id: 'batch_a', studioId: 'game', name: 'A', imageUrl: '/a.png' },
      { id: 'batch_b', studioId: 'game', name: 'B' },
    ]);
    assert.equal(okBatch.length, 2);
    assert.equal(okBatch[1]?.imageUrl, '');
    assert.equal(store.getStatus().counts.entities, 3);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
