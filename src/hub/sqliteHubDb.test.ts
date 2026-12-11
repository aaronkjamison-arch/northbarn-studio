import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ContinuityImageRejectedError,
  DomainValidationError,
  MAX_ROOM_EXTRA_BYTES,
  NorthBarnSqliteHubStore,
  RUNPOD_DEFAULT_DB_PATH,
  RoomExtraValidationError,
  resolveNorthBarnDbPath,
  serializeAndValidateRoomExtra,
  validateContinuityImageUrl,
  type PersistedStudioId,
  type SqliteHubSnapshot,
  type SqliteHubStatus,
} from './sqliteHubDb';
import { isSafeStitchedMasterUrl } from './studioValidators';
import { resolveVaultImageRootDir } from './projectMediaStore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

function buildIsolatedServerEnv(
  tmpDir: string,
  overrides: Record<string, string>
): NodeJS.ProcessEnv {
  const emptyDotenvPath = path.join(tmpDir, '.env.empty');
  fs.writeFileSync(emptyDotenvPath, '', 'utf8');

  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (
      key.startsWith('NORTHBARN_') ||
      key.startsWith('RUNPOD_') ||
      key.startsWith('CLOUD_GPU_') ||
      key === 'HOST' ||
      key === 'K_SERVICE' ||
      key === 'DOTENV_CONFIG_PATH'
    ) {
      continue;
    }
    env[key] = value;
  }

  const fixtureDistDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(fixtureDistDir, { recursive: true });
  fs.writeFileSync(
    path.join(fixtureDistDir, 'index.html'),
    '<!doctype html><html><body>NorthBarn Test Dist</body></html>',
    'utf8'
  );

  return {
    ...env,
    DOTENV_CONFIG_PATH: emptyDotenvPath,
    NORTHBARN_DIST_DIR: fixtureDistDir,
    ...overrides,
  };
}

function spawnTsxServer(env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env,
    shell: false,
  });
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Could not allocate free port')));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServerReady(
  port: number,
  child: ChildProcessWithoutNullStreams,
  getLogs: () => string,
  timeoutMs = 20000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Server exited prematurely (code=${child.exitCode}, signal=${child.signalCode}):\n${getLogs()}`
      );
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/hub/sqlite-status`);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(
    `Timed out waiting for server on port ${port}:\n${getLogs()}`
  );
}

async function stopChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Process already exited
      }
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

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

test('server.ts persists film, game, and app rooms, continuity entities, and memories across full stop/restart with strict studio isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-server-restart-'));
  const dbPath = path.join(tmpDir, 'northbarn-hub.db');
  const resolvedDbPath = path.resolve(dbPath);

  const studios: PersistedStudioId[] = ['film', 'game', 'app'];

  const fixtures = {
    film: {
      room: {
        studioId: 'film' as const,
        projectTitle: 'Film Restart Persistence Cut',
        kindTag: '4-Act Mythic Music Film',
        activeStage: 5,
        highestApprovedStage: 4,
        directorMode: 'co_direct' as const,
        storyOrConceptText: 'Film-only Mirror Pond continuity lock.',
        lockedStyleId: 'mythic_oil',
        gameRuleFence: 'standard' as const,
        appHeadline: '',
        appPrimaryCta: '',
        roomExtra: { studioMarker: 'film_only_marker', beatLocked: 8 },
      },
      entity: {
        id: 'ent_film_crown_restart',
        studioId: 'film' as const,
        kind: 'prop',
        name: 'Film Silver Crown',
        angleLabel: '3/4 Turnaround',
        description: 'Film-only filigree crown prop.',
        reasonWhy: 'Locked for Film Act 3.',
        imageUrl: '/src/assets/images/starlight_crown_bridge_1796693438004.jpg',
        pinnedToWorldBible: true,
        sourceLabel: 'Film Vault',
      },
      memory: {
        id: 'mem_film_silent_acting',
        targetScope: 'film' as const,
        kind: 'rule' as const,
        role: 'user' as const,
        title: 'Film Silent Acting Lock',
        text: 'Keep allowSinging=0 for film dialogue scenes.',
        stageContext: 5,
        pinned: true,
      },
    },
    game: {
      room: {
        studioId: 'game' as const,
        projectTitle: 'Game Restart HBHL Arena',
        kindTag: '60Hz Physics Hockey Sim',
        activeStage: 3,
        highestApprovedStage: 2,
        directorMode: 'one_shot' as const,
        storyOrConceptText: 'Game-only HBHL fair-play physics rules.',
        lockedStyleId: 'arena_broadcast',
        gameRuleFence: 'hbhl_sim' as const,
        appHeadline: '',
        appPrimaryCta: '',
        roomExtra: { studioMarker: 'game_only_marker', ageTier: 'u14' },
      },
      entity: {
        id: 'ent_game_skater_restart',
        studioId: 'game' as const,
        kind: 'character',
        name: 'Game Center Skater',
        angleLabel: 'Front Sheet',
        description: 'Game-only HBHL jersey turnaround.',
        reasonWhy: 'Locked for Game Stage 3.',
        imageUrl: '/api/vault/images/game/vimg_0123456789abcdef01234567.png',
        pinnedToWorldBible: false,
        sourceLabel: 'Game Vault',
      },
      memory: {
        id: 'mem_game_fair_play',
        targetScope: 'game' as const,
        kind: 'rule' as const,
        role: 'jarvis' as const,
        title: 'Game Zero Rubber-Banding',
        text: 'Never artificially boost trailing skater top speed.',
        stageContext: 3,
        pinned: true,
      },
    },
    app: {
      room: {
        studioId: 'app' as const,
        projectTitle: 'App Restart Offline Blueprint',
        kindTag: 'Offline-First Studio Web App',
        activeStage: 2,
        highestApprovedStage: 1,
        directorMode: 'co_direct' as const,
        storyOrConceptText: 'App-only Obsidian Dark contrast blueprint.',
        lockedStyleId: 'obsidian_dark',
        gameRuleFence: 'standard' as const,
        appHeadline: 'Build Offline-First Studio Tools',
        appPrimaryCta: 'Launch App Blueprint',
        roomExtra: { studioMarker: 'app_only_marker', contrastChecked: true },
      },
      entity: {
        id: 'ent_app_shell_restart',
        studioId: 'app' as const,
        kind: 'ui_component',
        name: 'App Command Palette',
        angleLabel: 'Desktop Sheet',
        description: 'App-only accessible dialog blueprint.',
        reasonWhy: 'Locked for App Stage 2.',
        imageUrl: '',
        pinnedToWorldBible: true,
        sourceLabel: 'App Vault',
      },
      memory: {
        id: 'mem_app_contrast_rule',
        targetScope: 'app' as const,
        kind: 'note' as const,
        role: 'user' as const,
        title: 'App Contrast Requirement',
        text: 'Maintain Obsidian Dark #0B0E14 contrast ratio.',
        stageContext: 2,
        pinned: false,
      },
    },
  };

  function assertStudioStateAndIsolation(snapshot: SqliteHubSnapshot): void {
    assert.equal(snapshot.status.engine, 'node:sqlite');
    assert.equal(snapshot.status.journalMode, 'wal');
    assert.equal(snapshot.status.dbPath, resolvedDbPath);
    assert.equal(snapshot.status.counts.rooms, 3);
    assert.equal(snapshot.status.counts.entities, 3);
    assert.equal(snapshot.status.counts.memories, 3);
    assert.equal(snapshot.status.counts.total, 9);

    for (const studioId of studios) {
      const expected = fixtures[studioId];

      // Room isolation & field fidelity
      const studioRooms = snapshot.rooms.filter((r) => r.studioId === studioId);
      assert.equal(studioRooms.length, 1);
      const room = studioRooms[0]!;
      assert.equal(room.projectTitle, expected.room.projectTitle);
      assert.equal(room.kindTag, expected.room.kindTag);
      assert.equal(room.activeStage, expected.room.activeStage);
      assert.equal(room.highestApprovedStage, expected.room.highestApprovedStage);
      assert.equal(room.directorMode, expected.room.directorMode);
      assert.equal(room.storyOrConceptText, expected.room.storyOrConceptText);
      assert.equal(room.lockedStyleId, expected.room.lockedStyleId);
      assert.equal(room.gameRuleFence, expected.room.gameRuleFence);
      assert.equal(room.appHeadline, expected.room.appHeadline);
      assert.equal(room.appPrimaryCta, expected.room.appPrimaryCta);
      assert.deepEqual(JSON.parse(room.roomExtraJson), expected.room.roomExtra);

      // Continuity entity isolation & field fidelity
      const studioEntities = snapshot.entities.filter(
        (e) => e.studioId === studioId
      );
      assert.deepEqual(
        studioEntities.map((e) => e.id),
        [expected.entity.id]
      );
      const entity = studioEntities[0]!;
      assert.equal(entity.studioId, studioId);
      assert.equal(entity.kind, expected.entity.kind);
      assert.equal(entity.name, expected.entity.name);
      assert.equal(entity.angleLabel, expected.entity.angleLabel);
      assert.equal(entity.description, expected.entity.description);
      assert.equal(entity.reasonWhy, expected.entity.reasonWhy);
      assert.equal(entity.imageUrl, expected.entity.imageUrl);
      assert.equal(entity.pinnedToWorldBible, expected.entity.pinnedToWorldBible);
      assert.equal(entity.sourceLabel, expected.entity.sourceLabel);

      // Agent memory isolation & field fidelity
      const studioMemories = snapshot.memories.filter(
        (m) => m.targetScope === studioId
      );
      assert.deepEqual(
        studioMemories.map((m) => m.id),
        [expected.memory.id]
      );
      const memory = studioMemories[0]!;
      assert.equal(memory.targetScope, studioId);
      assert.equal(memory.kind, expected.memory.kind);
      assert.equal(memory.role, expected.memory.role);
      assert.equal(memory.title, expected.memory.title);
      assert.equal(memory.text, expected.memory.text);
      assert.equal(memory.stageContext, expected.memory.stageContext);
      assert.equal(memory.pinned, expected.memory.pinned);
    }

    // No leaked hub-scoped memories or unknown studio entries
    assert.equal(
      snapshot.memories.filter((m) => m.targetScope === 'hub').length,
      0
    );
  }

  let child1: ChildProcessWithoutNullStreams | null = null;
  let child2: ChildProcessWithoutNullStreams | null = null;

  try {
    // --- Run #1: start server.ts against scratch DB and populate all 3 studios ---
    const port1 = await getFreePort();
    child1 = spawnTsxServer(
      buildIsolatedServerEnv(tmpDir, {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port1),
        NORTHBARN_DB_PATH: dbPath,
      })
    );
    let logs1 = '';
    child1.stdout.on('data', (chunk) => {
      logs1 += chunk.toString();
    });
    child1.stderr.on('data', (chunk) => {
      logs1 += chunk.toString();
    });

    await waitForServerReady(port1, child1, () => logs1);
    const baseUrl1 = `http://127.0.0.1:${port1}`;

    const initialStatusRes = await fetch(`${baseUrl1}/api/hub/sqlite-status`);
    assert.equal(initialStatusRes.status, 200);
    const initialStatus = (await initialStatusRes.json()) as SqliteHubStatus;
    assert.equal(initialStatus.dbPath, resolvedDbPath);
    assert.equal(initialStatus.counts.total, 0);

    for (const studioId of studios) {
      const { room, entity, memory } = fixtures[studioId];

      const roomRes = await fetch(`${baseUrl1}/api/hub/rooms/${studioId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(room),
      });
      assert.equal(roomRes.status, 200);

      const entityRes = await fetch(
        `${baseUrl1}/api/hub/entities/${encodeURIComponent(entity.id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entity),
        }
      );
      assert.equal(entityRes.status, 200);

      const memoryRes = await fetch(
        `${baseUrl1}/api/hub/memories/${encodeURIComponent(memory.id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(memory),
        }
      );
      assert.equal(memoryRes.status, 200);
    }

    const stateRes1 = await fetch(`${baseUrl1}/api/hub/state`);
    assert.equal(stateRes1.status, 200);
    const snapshotBeforeRestart = (await stateRes1.json()) as SqliteHubSnapshot;
    assertStudioStateAndIsolation(snapshotBeforeRestart);

    // Cleanly stop server.ts run #1
    await stopChild(child1);
    assert.ok(
      child1.exitCode !== null || child1.signalCode !== null,
      'Expected server.ts run #1 to have exited cleanly before restart'
    );
    child1 = null;

    // --- Run #2: start fresh server.ts against the exact same scratch DB ---
    const port2 = await getFreePort();
    child2 = spawnTsxServer(
      buildIsolatedServerEnv(tmpDir, {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port2),
        NORTHBARN_DB_PATH: dbPath,
      })
    );
    let logs2 = '';
    child2.stdout.on('data', (chunk) => {
      logs2 += chunk.toString();
    });
    child2.stderr.on('data', (chunk) => {
      logs2 += chunk.toString();
    });

    await waitForServerReady(port2, child2, () => logs2);
    const baseUrl2 = `http://127.0.0.1:${port2}`;

    const restartStatusRes = await fetch(`${baseUrl2}/api/hub/sqlite-status`);
    assert.equal(restartStatusRes.status, 200);
    const restartStatus = (await restartStatusRes.json()) as SqliteHubStatus;
    assert.equal(restartStatus.dbPath, resolvedDbPath);
    assert.equal(restartStatus.journalMode, 'wal');
    assert.deepEqual(restartStatus.counts, {
      rooms: 3,
      entities: 3,
      memories: 3,
      total: 9,
    });

    const stateRes2 = await fetch(`${baseUrl2}/api/hub/state`);
    assert.equal(stateRes2.status, 200);
    const snapshotAfterRestart = (await stateRes2.json()) as SqliteHubSnapshot;
    assertStudioStateAndIsolation(snapshotAfterRestart);

    // Verify all records survived the full stop/restart completely unchanged
    const byStudio = <T extends { studioId: string }>(items: T[]) =>
      [...items].sort((a, b) => a.studioId.localeCompare(b.studioId));
    const byId = <T extends { id: string }>(items: T[]) =>
      [...items].sort((a, b) => a.id.localeCompare(b.id));

    assert.deepEqual(
      byStudio(snapshotAfterRestart.rooms),
      byStudio(snapshotBeforeRestart.rooms)
    );
    assert.deepEqual(
      byId(snapshotAfterRestart.entities),
      byId(snapshotBeforeRestart.entities)
    );
    assert.deepEqual(
      byId(snapshotAfterRestart.memories),
      byId(snapshotBeforeRestart.memories)
    );
  } finally {
    if (child1) await stopChild(child1);
    if (child2) await stopChild(child2);
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('upsertStudioRoom rejects oversized (>512 KiB) roomExtra with 413 and unserializable payloads with 400 while preserving existing rows', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-extra-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);

  try {
    store.upsertStudioRoom({
      studioId: 'film',
      projectTitle: 'Original Preserved Film Room',
      roomExtra: {
        guideVisible: true,
        selectedCartridgeOrClub: 'Director Cut',
        marker: 'must_survive_rejected_write',
      },
    });

    // 1. Oversized roomExtra (> 524,288 bytes) -> 413
    const oversizedPayload = { blob: 'x'.repeat(MAX_ROOM_EXTRA_BYTES + 1024) };
    assert.throws(
      () =>
        store.upsertStudioRoom({
          studioId: 'film',
          projectTitle: 'Should Not Overwrite',
          roomExtra: oversizedPayload,
        }),
      (err: unknown) =>
        err instanceof RoomExtraValidationError &&
        err.statusCode === 413 &&
        typeof err.byteLength === 'number' &&
        err.byteLength > MAX_ROOM_EXTRA_BYTES
    );

    // 2. Circular / unserializable object -> 400
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;
    assert.throws(
      () =>
        store.upsertStudioRoom({
          studioId: 'film',
          projectTitle: 'Should Not Overwrite Circular',
          roomExtra: circular,
        }),
      (err: unknown) =>
        err instanceof RoomExtraValidationError && err.statusCode === 400
    );

    // 3. Invalid JSON string -> 400
    assert.throws(
      () =>
        store.upsertStudioRoom({
          studioId: 'film',
          projectTitle: 'Should Not Overwrite Bad JSON',
          roomExtra: '{not valid json',
        }),
      (err: unknown) =>
        err instanceof RoomExtraValidationError && err.statusCode === 400
    );

    // Verify existing row and room_extra_json are completely preserved
    const snap = store.loadSnapshot();
    assert.equal(snap.rooms.length, 1);
    assert.equal(snap.rooms[0]?.projectTitle, 'Original Preserved Film Room');
    assert.deepEqual(JSON.parse(snap.rooms[0]?.roomExtraJson ?? '{}'), {
      guideVisible: true,
      selectedCartridgeOrClub: 'Director Cut',
      marker: 'must_survive_rejected_write',
    });
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PUT /api/hub/rooms/:studioId returns HTTP 413 for oversized roomExtra and HTTP 400 for invalid roomExtra without wiping existing room data', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-server-413-'));
  const dbPath = path.join(tmpDir, 'northbarn-hub.db');
  let child: ChildProcessWithoutNullStreams | null = null;

  try {
    const port = await getFreePort();
    child = spawnTsxServer(
      buildIsolatedServerEnv(tmpDir, {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        NORTHBARN_DB_PATH: dbPath,
      })
    );
    let logs = '';
    child.stdout.on('data', (chunk) => {
      logs += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      logs += chunk.toString();
    });

    await waitForServerReady(port, child, () => logs);
    const baseUrl = `http://127.0.0.1:${port}`;

    const initialSave = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectTitle: 'Preserved Across 413',
        roomExtra: {
          guideVisible: false,
          marker: 'intact_before_413',
        },
      }),
    });
    assert.equal(initialSave.status, 200);

    // Oversized roomExtra (> 512 KiB) must return 413 and preserve existing DB row
    const oversizedRes = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectTitle: 'Wiped Title Should Not Persist',
        roomExtra: {
          huge: 'A'.repeat(MAX_ROOM_EXTRA_BYTES + 2048),
        },
      }),
    });
    assert.equal(oversizedRes.status, 413);
    const oversizedBody = (await oversizedRes.json()) as { error?: string };
    assert.match(oversizedBody.error ?? '', /524288|512 KiB/i);

    // Malformed roomExtra string must return 400 and preserve existing DB row
    const invalidRes = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectTitle: 'Bad JSON Title Should Not Persist',
        roomExtra: '{broken_json',
      }),
    });
    assert.equal(invalidRes.status, 400);

    const stateRes = await fetch(`${baseUrl}/api/hub/state`);
    assert.equal(stateRes.status, 200);
    const snapshot = (await stateRes.json()) as SqliteHubSnapshot;
    const filmRoom = snapshot.rooms.find((r) => r.studioId === 'film');
    assert.ok(filmRoom);
    assert.equal(filmRoom.projectTitle, 'Preserved Across 413');
    assert.deepEqual(JSON.parse(filmRoom.roomExtraJson), {
      guideVisible: false,
      marker: 'intact_before_413',
    });
  } finally {
    if (child) await stopChild(child);
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('loadSnapshot ordered queries use updated_at indexes without temp B-tree sorts while preserving composite indexes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-plan-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');

  const store = new NorthBarnSqliteHubStore(dbFile);
  try {
    store.upsertContinuityEntitiesBatch([
      { id: 'ent_1', studioId: 'film', name: 'Entity 1', imageUrl: '' },
      { id: 'ent_2', studioId: 'game', name: 'Entity 2', imageUrl: '' },
      { id: 'ent_3', studioId: 'app', name: 'Entity 3', imageUrl: '' },
    ]);
    store.upsertAgentMemory({
      id: 'mem_1',
      targetScope: 'film',
      kind: 'rule',
      role: 'user',
      title: 'Rule 1',
      text: 'Keep silent acting on.',
    });
    store.upsertAgentMemory({
      id: 'mem_2',
      targetScope: 'game',
      kind: 'note',
      role: 'jarvis',
      title: 'Note 2',
      text: 'Fair play physics locked.',
    });
  } finally {
    store.close();
  }

  const inspectDb = new DatabaseSync(dbFile);
  try {
    const indexes = inspectDb
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name ASC`
      )
      .all()
      .map((row) => String(row.name));

    assert.deepEqual(indexes, [
      'idx_agent_memories_scope',
      'idx_agent_memories_updated_at',
      'idx_continuity_entities_studio',
      'idx_continuity_entities_updated_at',
    ]);

    const entityPlan = inspectDb
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM continuity_entities ORDER BY updated_at DESC LIMIT 200'
      )
      .all()
      .map((row) => String(row.detail ?? ''))
      .join(' | ');

    assert.match(entityPlan, /idx_continuity_entities_updated_at/i);
    assert.doesNotMatch(entityPlan, /USE TEMP B-TREE FOR ORDER BY/i);

    const memoryPlan = inspectDb
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM agent_memories ORDER BY updated_at ASC LIMIT 300'
      )
      .all()
      .map((row) => String(row.detail ?? ''))
      .join(' | ');

    assert.match(memoryPlan, /idx_agent_memories_updated_at/i);
    assert.doesNotMatch(memoryPlan, /USE TEMP B-TREE FOR ORDER BY/i);
  } finally {
    inspectDb.close();
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('getStatus counts remain accurate across writes, upserts, deletes, and rolled-back batches', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-counts-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);

  try {
    const initial = store.getStatus();
    assert.equal(initial.engine, 'node:sqlite');
    assert.equal(initial.journalMode, 'wal');
    assert.equal(initial.foreignKeysEnabled, true);
    assert.deepEqual(initial.strictTables, [
      'studio_rooms',
      'continuity_entities',
      'agent_memories',
    ]);
    assert.deepEqual(initial.counts, {
      rooms: 0,
      entities: 0,
      memories: 0,
      total: 0,
    });

    // Writes across all three tables
    store.upsertStudioRoom({ studioId: 'film', projectTitle: 'Film v1' });
    store.upsertStudioRoom({ studioId: 'game', projectTitle: 'Game v1' });
    // Overwriting an existing room must not inflate count
    store.upsertStudioRoom({ studioId: 'film', projectTitle: 'Film v2' });

    store.upsertContinuityEntity({
      id: 'ent_solo',
      studioId: 'film',
      name: 'Solo Sheet',
    });
    store.upsertContinuityEntitiesBatch([
      { id: 'ent_batch_1', studioId: 'game', name: 'Batch 1' },
      { id: 'ent_batch_2', studioId: 'app', name: 'Batch 2' },
    ]);

    store.upsertAgentMemory({
      id: 'mem_a',
      targetScope: 'hub',
      kind: 'rule',
      role: 'user',
      title: 'Rule A',
      text: 'Preserve continuity.',
    });
    store.upsertAgentMemory({
      id: 'mem_b',
      targetScope: 'film',
      kind: 'note',
      role: 'jarvis',
      title: 'Note B',
      text: 'Lighting locked.',
    });
    // Overwriting an existing memory must not inflate count
    store.upsertAgentMemory({
      id: 'mem_b',
      targetScope: 'film',
      kind: 'note',
      role: 'jarvis',
      title: 'Note B Revised',
      text: 'Lighting locked v2.',
    });

    assert.deepEqual(store.getStatus().counts, {
      rooms: 2,
      entities: 3,
      memories: 2,
      total: 7,
    });

    // Rolled-back batch due to invalid imageUrl must not change counts
    assert.throws(
      () =>
        store.upsertContinuityEntitiesBatch([
          { id: 'ent_rollback_ok_1', studioId: 'film', name: 'Will Roll Back' },
          {
            id: 'ent_rollback_bad_img',
            studioId: 'film',
            name: 'Bad Image',
            imageUrl: 'javascript:alert(1)',
          },
        ]),
      ContinuityImageRejectedError
    );

    assert.deepEqual(store.getStatus().counts, {
      rooms: 2,
      entities: 3,
      memories: 2,
      total: 7,
    });

    // Rolled-back batch due to invalid studioId must not change counts
    assert.throws(
      () =>
        store.upsertContinuityEntitiesBatch([
          { id: 'ent_rollback_ok_2', studioId: 'game', name: 'Will Roll Back' },
          { id: 'ent_rollback_bad_studio', studioId: 'invalid_studio', name: 'Bad Studio' },
        ]),
      /Invalid studioId/
    );

    assert.deepEqual(store.getStatus().counts, {
      rooms: 2,
      entities: 3,
      memories: 2,
      total: 7,
    });

    // Deletes (existing and nonexistent)
    assert.equal(store.deleteContinuityEntity('ent_batch_1'), true);
    assert.equal(store.deleteContinuityEntity('does_not_exist'), false);
    assert.equal(store.deleteAgentMemory('mem_a'), true);
    assert.equal(store.deleteAgentMemory('does_not_exist'), false);

    assert.deepEqual(store.getStatus().counts, {
      rooms: 2,
      entities: 2,
      memories: 1,
      total: 5,
    });
  } finally {
    store.close();
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('SQLite upserts throw DomainValidationError and write zero rows on invalid enum values', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-enum-fail-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);

  try {
    // upsertStudioRoom rejects invalid studioId, directorMode, and gameRuleFence
    assert.throws(
      () => store.upsertStudioRoom({ studioId: 'hub' }),
      (err: unknown) => err instanceof DomainValidationError && err.field === 'studioId'
    );
    assert.throws(
      () => store.upsertStudioRoom({ studioId: 'film', directorMode: 'autopilot' }),
      (err: unknown) => err instanceof DomainValidationError && err.field === 'directorMode'
    );
    assert.throws(
      () => store.upsertStudioRoom({ studioId: 'game', gameRuleFence: 'arcade' }),
      (err: unknown) => err instanceof DomainValidationError && err.field === 'gameRuleFence'
    );

    // upsertContinuityEntity rejects invalid studioId and kind
    assert.throws(
      () => store.upsertContinuityEntity({ studioId: 'unknown', name: 'Bad Studio' }),
      (err: unknown) => err instanceof DomainValidationError && err.field === 'studioId'
    );
    assert.throws(
      () => store.upsertContinuityEntity({ studioId: 'film', kind: 'weapon', name: 'Bad Kind' }),
      (err: unknown) => err instanceof DomainValidationError && err.field === 'kind'
    );

    // upsertAgentMemory rejects invalid targetScope, kind, and role
    assert.throws(
      () =>
        store.upsertAgentMemory({
          targetScope: 'music_leak',
          kind: 'rule',
          role: 'user',
          title: 'Bad Scope',
          text: 'Must not coerce to hub',
        }),
      (err: unknown) => err instanceof DomainValidationError && err.field === 'targetScope'
    );
    assert.throws(
      () =>
        store.upsertAgentMemory({
          targetScope: 'film',
          kind: 'system_prompt',
          role: 'user',
          title: 'Bad Kind',
          text: 'Must not coerce to note',
        }),
      (err: unknown) => err instanceof DomainValidationError && err.field === 'kind'
    );
    assert.throws(
      () =>
        store.upsertAgentMemory({
          targetScope: 'film',
          kind: 'note',
          role: 'assistant',
          title: 'Bad Role',
          text: 'Must not coerce to user',
        }),
      (err: unknown) => err instanceof DomainValidationError && err.field === 'role'
    );

    // Zero rows written across all three tables
    assert.deepEqual(store.getStatus().counts, {
      rooms: 0,
      entities: 0,
      memories: 0,
      total: 0,
    });
  } finally {
    store.close();
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('loadSnapshot supports optional studioId filtering using studio/scope indexes and throws DomainValidationError on invalid studioId', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-studio-filter-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);

  try {
    store.upsertStudioRoom({ studioId: 'film', projectTitle: 'Film Room' });
    store.upsertStudioRoom({ studioId: 'game', projectTitle: 'Game Room' });
    store.upsertStudioRoom({ studioId: 'app', projectTitle: 'App Room' });

    store.upsertContinuityEntitiesBatch([
      { id: 'ent_film_1', studioId: 'film', name: 'Film Sheet 1' },
      { id: 'ent_film_2', studioId: 'film', name: 'Film Sheet 2' },
      { id: 'ent_game_1', studioId: 'game', name: 'Game Sheet 1' },
      { id: 'ent_app_1', studioId: 'app', name: 'App Sheet 1' },
    ]);

    store.upsertAgentMemory({
      id: 'mem_hub_1',
      targetScope: 'hub',
      kind: 'rule',
      role: 'user',
      title: 'Hub Rule',
      text: 'Global hub memory.',
    });
    store.upsertAgentMemory({
      id: 'mem_film_1',
      targetScope: 'film',
      kind: 'rule',
      role: 'user',
      title: 'Film Rule',
      text: 'Film-only memory.',
    });
    store.upsertAgentMemory({
      id: 'mem_game_1',
      targetScope: 'game',
      kind: 'note',
      role: 'jarvis',
      title: 'Game Note',
      text: 'Game-only memory.',
    });
    store.upsertAgentMemory({
      id: 'mem_app_1',
      targetScope: 'app',
      kind: 'note',
      role: 'user',
      title: 'App Note',
      text: 'App-only memory.',
    });

    // Unfiltered loadSnapshot() stays unchanged
    const full = store.loadSnapshot();
    assert.equal(full.rooms.length, 3);
    assert.equal(full.entities.length, 4);
    assert.equal(full.memories.length, 4);
    assert.equal(full.status.counts.total, 11);

    // Filtered loadSnapshot('film') returns only film records
    const filmOnly = store.loadSnapshot('film');
    assert.deepEqual(
      filmOnly.rooms.map((r) => r.studioId),
      ['film']
    );
    assert.deepEqual(
      filmOnly.entities.map((e) => e.id).sort(),
      ['ent_film_1', 'ent_film_2']
    );
    assert.deepEqual(
      filmOnly.memories.map((m) => m.id),
      ['mem_film_1']
    );
    assert.equal(filmOnly.status.counts.total, 11);

    // Filtered loadSnapshot('game') and loadSnapshot('app')
    const gameOnly = store.loadSnapshot('game');
    assert.deepEqual(
      gameOnly.rooms.map((r) => r.studioId),
      ['game']
    );
    assert.deepEqual(
      gameOnly.entities.map((e) => e.id),
      ['ent_game_1']
    );
    assert.deepEqual(
      gameOnly.memories.map((m) => m.id),
      ['mem_game_1']
    );

    const appOnly = store.loadSnapshot('app');
    assert.deepEqual(
      appOnly.rooms.map((r) => r.studioId),
      ['app']
    );
    assert.deepEqual(
      appOnly.entities.map((e) => e.id),
      ['ent_app_1']
    );
    assert.deepEqual(
      appOnly.memories.map((m) => m.id),
      ['mem_app_1']
    );

    // Invalid studioId values must throw DomainValidationError (never fall back to unfiltered)
    for (const invalid of ['', '   ', 'hub', 'invalid_studio', null, 123, ['film']]) {
      assert.throws(
        () => store.loadSnapshot(invalid),
        (err: unknown) =>
          err instanceof DomainValidationError &&
          err.statusCode === 400 &&
          err.field === 'studioId'
      );
    }
  } finally {
    store.close();
  }

  // Verify EXPLAIN QUERY PLAN uses existing studio/scope composite indexes without temp B-tree sorts
  const inspectDb = new DatabaseSync(dbFile);
  try {
    const studioEntityPlan = inspectDb
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM continuity_entities WHERE studio_id = ? ORDER BY updated_at DESC LIMIT 200'
      )
      .all('film')
      .map((row) => String(row.detail ?? ''))
      .join(' | ');

    assert.match(studioEntityPlan, /idx_continuity_entities_studio/i);
    assert.doesNotMatch(studioEntityPlan, /USE TEMP B-TREE FOR ORDER BY/i);

    const studioMemoryPlan = inspectDb
      .prepare(
        'EXPLAIN QUERY PLAN SELECT * FROM agent_memories WHERE target_scope = ? ORDER BY updated_at ASC LIMIT 300'
      )
      .all('film')
      .map((row) => String(row.detail ?? ''))
      .join(' | ');

    assert.match(studioMemoryPlan, /idx_agent_memories_scope/i);
    assert.doesNotMatch(studioMemoryPlan, /USE TEMP B-TREE FOR ORDER BY/i);
  } finally {
    inspectDb.close();
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('hub write endpoints return compact metadata acknowledgments and GET /api/hub/state enforces optional studioId filtering', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-server-compact-filter-'));
  const dbPath = path.join(tmpDir, 'northbarn-hub.db');
  let child: ChildProcessWithoutNullStreams | null = null;

  try {
    const port = await getFreePort();
    child = spawnTsxServer(
      buildIsolatedServerEnv(tmpDir, {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        NORTHBARN_DB_PATH: dbPath,
      })
    );
    let logs = '';
    child.stdout.on('data', (chunk) => {
      logs += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      logs += chunk.toString();
    });

    await waitForServerReady(port, child, () => logs);
    const baseUrl = `http://127.0.0.1:${port}`;

    // Large valid payloads to verify compact write response byte reduction
    const largeRoomExtra = { blob: 'R'.repeat(256 * 1024), marker: 'large_film_room' };
    const largeInlineImage = `data:image/png;base64,${'A'.repeat(128 * 1024)}`;

    // 1. PUT /api/hub/rooms/:studioId
    const roomRequestBody = JSON.stringify({
      projectTitle: 'Compact Film Room',
      roomExtra: largeRoomExtra,
    });
    const roomRes = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: roomRequestBody,
    });
    assert.equal(roomRes.status, 200);
    const roomRaw = await roomRes.text();
    const roomJson = JSON.parse(roomRaw) as Record<string, unknown>;
    assert.equal(roomJson.ok, true);
    assert.equal(roomJson.studioId, 'film');
    assert.equal(typeof roomJson.updatedAt, 'string');
    assert.ok(roomJson.status && typeof roomJson.status === 'object');
    assert.equal('room' in roomJson, false);
    const roomResponseBytes = Buffer.byteLength(roomRaw, 'utf8');
    const roomRequestBytes = Buffer.byteLength(roomRequestBody, 'utf8');
    assert.ok(
      roomResponseBytes < 2048 && roomResponseBytes * 100 < roomRequestBytes,
      `Expected compact room response (${roomResponseBytes}B) to be << request payload (${roomRequestBytes}B)`
    );

    // Seed game room for filtering checks
    const gameRoomRes = await fetch(`${baseUrl}/api/hub/rooms/game`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectTitle: 'Compact Game Room' }),
    });
    assert.equal(gameRoomRes.status, 200);

    // 2. PUT /api/hub/entities/:id
    const entityRequestBody = JSON.stringify({
      studioId: 'film',
      kind: 'prop',
      name: 'Large Inline Sheet',
      imageUrl: largeInlineImage,
    });
    const entityRes = await fetch(`${baseUrl}/api/hub/entities/ent_compact_film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: entityRequestBody,
    });
    assert.equal(entityRes.status, 200);
    const entityRaw = await entityRes.text();
    const entityJson = JSON.parse(entityRaw) as Record<string, unknown>;
    assert.equal(entityJson.ok, true);
    assert.equal(entityJson.id, 'ent_compact_film');
    assert.equal(entityJson.studioId, 'film');
    assert.equal(typeof entityJson.updatedAt, 'string');
    assert.ok(entityJson.status && typeof entityJson.status === 'object');
    assert.equal('entity' in entityJson, false);
    const entityResponseBytes = Buffer.byteLength(entityRaw, 'utf8');
    const entityRequestBytes = Buffer.byteLength(entityRequestBody, 'utf8');
    assert.ok(
      entityResponseBytes < 2048 && entityResponseBytes * 50 < entityRequestBytes,
      `Expected compact entity response (${entityResponseBytes}B) to be << request payload (${entityRequestBytes}B)`
    );

    // 3. POST /api/hub/entities/batch
    const batchRequestBody = JSON.stringify({
      studioId: 'game',
      entities: [
        {
          id: 'ent_batch_game_1',
          kind: 'character',
          name: 'Batch Skater 1',
          imageUrl: largeInlineImage,
        },
        {
          id: 'ent_batch_game_2',
          kind: 'prop',
          name: 'Batch Stick 2',
          imageUrl: '',
        },
      ],
    });
    const batchRes = await fetch(`${baseUrl}/api/hub/entities/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: batchRequestBody,
    });
    assert.equal(batchRes.status, 200);
    const batchRaw = await batchRes.text();
    const batchJson = JSON.parse(batchRaw) as Record<string, unknown>;
    assert.equal(batchJson.ok, true);
    assert.deepEqual(batchJson.ids, ['ent_batch_game_1', 'ent_batch_game_2']);
    assert.equal(batchJson.savedCount, 2);
    assert.equal(typeof batchJson.updatedAt, 'string');
    assert.ok(batchJson.status && typeof batchJson.status === 'object');
    assert.equal('entities' in batchJson, false);
    const batchResponseBytes = Buffer.byteLength(batchRaw, 'utf8');
    const batchRequestBytes = Buffer.byteLength(batchRequestBody, 'utf8');
    assert.ok(
      batchResponseBytes < 2048 && batchResponseBytes * 50 < batchRequestBytes,
      `Expected compact batch response (${batchResponseBytes}B) to be << request payload (${batchRequestBytes}B)`
    );

    // Verify rejected batch still rolls back and returns 400 with entityId
    const badBatchRes = await fetch(`${baseUrl}/api/hub/entities/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioId: 'film',
        entities: [
          { id: 'ent_rollback_ok', kind: 'prop', name: 'OK', imageUrl: '' },
          {
            id: 'ent_rollback_bad',
            kind: 'prop',
            name: 'Bad',
            imageUrl: 'javascript:alert(1)',
          },
        ],
      }),
    });
    assert.equal(badBatchRes.status, 400);
    const badBatchBody = (await badBatchRes.json()) as {
      error?: string;
      entityId?: string;
    };
    assert.equal(badBatchBody.entityId, 'ent_rollback_bad');
    assert.match(badBatchBody.error ?? '', /Nothing in this batch was saved/i);

    // 4. PUT /api/hub/memories/:id
    const memFilmRes = await fetch(`${baseUrl}/api/hub/memories/mem_compact_film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetScope: 'film',
        kind: 'rule',
        role: 'user',
        title: 'Compact Film Memory',
        text: 'M'.repeat(8192),
      }),
    });
    assert.equal(memFilmRes.status, 200);
    const memRaw = await memFilmRes.text();
    const memJson = JSON.parse(memRaw) as Record<string, unknown>;
    assert.equal(memJson.ok, true);
    assert.equal(memJson.id, 'mem_compact_film');
    assert.equal(memJson.targetScope, 'film');
    assert.equal(typeof memJson.updatedAt, 'string');
    assert.ok(memJson.status && typeof memJson.status === 'object');
    assert.equal('memory' in memJson, false);
    assert.ok(Buffer.byteLength(memRaw, 'utf8') < 2048);

    const memHubRes = await fetch(`${baseUrl}/api/hub/memories/mem_compact_hub`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetScope: 'hub',
        kind: 'note',
        role: 'jarvis',
        title: 'Hub Note',
        text: 'Global hub note.',
      }),
    });
    assert.equal(memHubRes.status, 200);

    // 5. GET /api/hub/state?studioId=film filters rooms, entities, and memories
    const filmStateRes = await fetch(`${baseUrl}/api/hub/state?studioId=film`);
    assert.equal(filmStateRes.status, 200);
    const filmSnap = (await filmStateRes.json()) as SqliteHubSnapshot;
    assert.deepEqual(
      filmSnap.rooms.map((r) => r.studioId),
      ['film']
    );
    assert.equal(
      JSON.parse(filmSnap.rooms[0]?.roomExtraJson ?? '{}').marker,
      'large_film_room'
    );
    assert.deepEqual(
      filmSnap.entities.map((e) => e.id),
      ['ent_compact_film']
    );
    assert.equal(filmSnap.entities[0]?.imageUrl, largeInlineImage);
    assert.deepEqual(
      filmSnap.memories.map((m) => m.id),
      ['mem_compact_film']
    );

    // Unfiltered GET /api/hub/state remains unchanged and includes all studios + hub memories
    const fullStateRes = await fetch(`${baseUrl}/api/hub/state`);
    assert.equal(fullStateRes.status, 200);
    const fullSnap = (await fullStateRes.json()) as SqliteHubSnapshot;
    assert.deepEqual(
      fullSnap.rooms.map((r) => r.studioId).sort(),
      ['film', 'game']
    );
    assert.deepEqual(
      fullSnap.entities.map((e) => e.id).sort(),
      ['ent_batch_game_1', 'ent_batch_game_2', 'ent_compact_film']
    );
    assert.deepEqual(
      fullSnap.memories.map((m) => m.id).sort(),
      ['mem_compact_film', 'mem_compact_hub']
    );

    // 6. Invalid studioId query parameters must fail closed with HTTP 400
    for (const query of [
      'studioId=invalid',
      'studioId=hub',
      'studioId=',
      'studioId=film&studioId=game',
    ]) {
      const badStateRes = await fetch(`${baseUrl}/api/hub/state?${query}`);
      assert.equal(badStateRes.status, 400, `Expected HTTP 400 for ?${query}`);
      const errBody = (await badStateRes.json()) as {
        error?: string;
        field?: string;
        allowedValues?: string[];
        rooms?: unknown;
      };
      assert.equal(errBody.field, 'studioId');
      assert.deepEqual(errBody.allowedValues, ['film', 'game', 'app']);
      assert.equal('rooms' in errBody, false);
    }
  } finally {
    if (child) await stopChild(child);
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('isSafeStitchedMasterUrl and serializeAndValidateRoomExtra enforce canonical /api/film/<projectId>/master/master-(16x9|9x16).mp4 URLs', () => {
  const valid16x9Url = '/api/film/starlight_falls-01/master/master-16x9.mp4';
  const valid9x16Url = '/api/film/starlight_falls-01/master/master-9x16.mp4';

  assert.equal(isSafeStitchedMasterUrl(valid16x9Url), true);
  assert.equal(isSafeStitchedMasterUrl(valid9x16Url), true);

  const invalidUrls: unknown[] = [
    'https://example.invalid/master.mp4',
    '//example.invalid/master.mp4',
    'javascript:alert(1)',
    '/api/film/starlight/master/master-16x9.mp4?download=1',
    '/api/film/starlight/master/master-16x9.mp4#frag',
    '/api/film/../master/master-16x9.mp4',
    '/api/film/starlight/master/../master-16x9.mp4',
    '/api/film/a/master/master-16x9.mp4',
    '/api/film/starlight/master/other.mp4',
    '',
    null,
    42,
  ];

  for (const badUrl of invalidUrls) {
    assert.equal(
      isSafeStitchedMasterUrl(badUrl),
      false,
      `Expected isSafeStitchedMasterUrl to reject ${JSON.stringify(badUrl)}`
    );
  }

  const makeReceipt = (url: unknown, aspect: '16:9' | '9:16' = '16:9') => ({
    aspect,
    fileName: aspect === '16:9' ? 'master-16x9.mp4' : 'master-9x16.mp4',
    url,
    sizeBytes: 1024,
    durationSec: 10,
    colorLook: 'Mythic Oil Kodak 2383 Chiaroscuro (Ruskin <= 80%)',
    clipCount: 1,
    stitchedAtIso: '2026-01-01T00:00:00.000Z',
  });

  // Valid object and JSON-string roomExtra payloads pass
  const validPayload = {
    stitchedMasters: {
      master16x9: makeReceipt(valid16x9Url, '16:9'),
      master9x16: makeReceipt(valid9x16Url, '9:16'),
    },
  };
  assert.equal(
    JSON.parse(serializeAndValidateRoomExtra(validPayload)).stitchedMasters.master16x9.url,
    valid16x9Url
  );
  assert.equal(
    JSON.parse(serializeAndValidateRoomExtra(JSON.stringify(validPayload))).stitchedMasters.master9x16.url,
    valid9x16Url
  );
  // Null entries are allowed
  assert.equal(
    JSON.parse(
      serializeAndValidateRoomExtra({
        stitchedMasters: { master16x9: null, master9x16: null },
      })
    ).stitchedMasters.master16x9,
    null
  );

  // Invalid URLs fail closed with RoomExtraValidationError(400) for both object and JSON-string inputs
  for (const badUrl of invalidUrls) {
    for (const slot of ['master16x9', 'master9x16'] as const) {
      const badObj = {
        stitchedMasters: {
          [slot]: makeReceipt(badUrl, slot === 'master16x9' ? '16:9' : '9:16'),
        },
      };
      assert.throws(
        () => serializeAndValidateRoomExtra(badObj),
        (err: unknown) =>
          err instanceof RoomExtraValidationError && err.statusCode === 400,
        `Expected RoomExtraValidationError(400) for object ${slot} url=${JSON.stringify(badUrl)}`
      );
      assert.throws(
        () => serializeAndValidateRoomExtra(JSON.stringify(badObj)),
        (err: unknown) =>
          err instanceof RoomExtraValidationError && err.statusCode === 400,
        `Expected RoomExtraValidationError(400) for JSON string ${slot} url=${JSON.stringify(badUrl)}`
      );
    }
  }
});

test('upsertStudioRoom and PUT /api/hub/rooms/film reject unvalidated stitchedMasters URLs with 400 and preserve existing room data', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitched-url-http-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let logs = '';
  let child: ChildProcessWithoutNullStreams | null = null;

  try {
    const validMaster16x9 = {
      aspect: '16:9',
      fileName: 'master-16x9.mp4',
      url: '/api/film/starlight_falls/master/master-16x9.mp4',
      sizeBytes: 2048,
      durationSec: 12,
      colorLook: 'Mythic Oil Kodak 2383 Chiaroscuro (Ruskin <= 80%)',
      clipCount: 2,
      stitchedAtIso: '2026-01-01T00:00:00.000Z',
    };

    const env = buildIsolatedServerEnv(tmpDir, {
      PORT: String(port),
      NORTHBARN_DB_PATH: dbFile,
    });
    child = spawnTsxServer(env);
    child.stdout.on('data', (chunk) => {
      logs += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      logs += String(chunk);
    });

    await waitForServerReady(port, child, () => logs);

    // 1. Persist a valid room with a canonical stitched master URL
    const goodRes = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioId: 'film',
        projectTitle: 'Preserved Film Room',
        activeStage: 6,
        roomExtra: {
          stitchedMasters: {
            master16x9: validMaster16x9,
            master9x16: null,
          },
        },
      }),
    });
    assert.equal(goodRes.status, 200);

    // 2. Attempt to overwrite with invalid stitched master URLs -> HTTP 400
    for (const badUrl of [
      'https://example.invalid/master.mp4',
      '//example.invalid/master.mp4',
      'javascript:alert(1)',
      '/api/film/starlight_falls/master/master-16x9.mp4?v=1',
      '/api/film/starlight_falls/master/master-16x9.mp4#top',
      '/api/film/../master/master-16x9.mp4',
    ]) {
      const badRes = await fetch(`${baseUrl}/api/hub/rooms/film`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studioId: 'film',
          projectTitle: 'Should Not Overwrite',
          activeStage: 6,
          roomExtra: {
            stitchedMasters: {
              master16x9: { ...validMaster16x9, url: badUrl },
            },
          },
        }),
      });
      assert.equal(
        badRes.status,
        400,
        `Expected HTTP 400 for invalid stitched master URL: ${badUrl}`
      );
    }

    // 3. Confirm existing room data was preserved untouched
    const stateRes = await fetch(`${baseUrl}/api/hub/state?studioId=film`);
    assert.equal(stateRes.status, 200);
    const snap = (await stateRes.json()) as SqliteHubSnapshot;
    assert.equal(snap.rooms.length, 1);
    assert.equal(snap.rooms[0]?.projectTitle, 'Preserved Film Room');
    const savedExtra = JSON.parse(snap.rooms[0]?.roomExtraJson ?? '{}') as {
      stitchedMasters?: { master16x9?: { url?: string } | null };
    };
    assert.equal(
      savedExtra.stitchedMasters?.master16x9?.url,
      validMaster16x9.url
    );
  } finally {
    if (child) await stopChild(child);
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('NorthBarnSqliteHubStore.getStatus reflects live PRAGMA values and live sqlite_schema STRICT tables', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-live-status-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');

  const store = new NorthBarnSqliteHubStore(dbFile);
  try {
    const initial = store.getStatus();
    assert.equal(initial.journalMode, 'wal');
    assert.equal(initial.foreignKeysEnabled, true);
    assert.deepEqual(initial.strictTables, [
      'studio_rooms',
      'continuity_entities',
      'agent_memories',
    ]);

    // Mutate PRAGMAs and replace agent_memories with a non-STRICT table via the underlying db handle
    const rawDb = (store as unknown as { db: DatabaseSync }).db;
    rawDb.exec(`
      PRAGMA foreign_keys = OFF;
      PRAGMA journal_mode = DELETE;
      DROP TABLE agent_memories;
      CREATE TABLE agent_memories (
        id TEXT PRIMARY KEY,
        target_scope TEXT NOT NULL,
        kind TEXT NOT NULL,
        role TEXT NOT NULL,
        title TEXT NOT NULL,
        text TEXT NOT NULL,
        stage_context INTEGER NOT NULL,
        pinned INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const degraded = store.getStatus();
    assert.equal(degraded.journalMode, 'delete');
    assert.equal(degraded.foreignKeysEnabled, false);
    assert.deepEqual(degraded.strictTables, [
      'studio_rooms',
      'continuity_entities',
    ]);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('upsertStudioRoom and upsertAgentMemory reject invalid stage numbers with DomainValidationError instead of clamping', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-stage-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);
  try {
    // Undefined optional stage fields preserve existing defaults (1, 0, 1)
    const defaultRoom = store.upsertStudioRoom({ studioId: 'film' });
    assert.equal(defaultRoom.activeStage, 1);
    assert.equal(defaultRoom.highestApprovedStage, 0);

    const defaultMem = store.upsertAgentMemory({
      id: 'mem_stage_default',
      targetScope: 'film',
      title: 'Default stage',
      text: 'Uses stage 1 when omitted',
    });
    assert.equal(defaultMem.stageContext, 1);

    // Out-of-range, non-integer, and non-numeric activeStage throw DomainValidationError
    for (const badActiveStage of [0, -1, 11, 2.5, '3', null, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () =>
          store.upsertStudioRoom({
            studioId: 'film',
            activeStage: badActiveStage,
          }),
        (err: unknown) =>
          err instanceof DomainValidationError &&
          err.statusCode === 400 &&
          err.field === 'activeStage'
      );
    }

    // Out-of-range, non-integer, and non-numeric highestApprovedStage throw DomainValidationError
    for (const badApproved of [-1, 11, 1.5, '2', null, Number.NaN]) {
      assert.throws(
        () =>
          store.upsertStudioRoom({
            studioId: 'film',
            highestApprovedStage: badApproved,
          }),
        (err: unknown) =>
          err instanceof DomainValidationError &&
          err.statusCode === 400 &&
          err.field === 'highestApprovedStage'
      );
    }

    // Out-of-range, non-integer, and non-numeric stageContext throw DomainValidationError
    for (const badCtx of [0, -2, 11, 3.2, '4', null, Number.NaN]) {
      assert.throws(
        () =>
          store.upsertAgentMemory({
            id: 'mem_stage_bad',
            targetScope: 'film',
            title: 'Bad stage',
            text: 'Must reject',
            stageContext: badCtx,
          }),
        (err: unknown) =>
          err instanceof DomainValidationError &&
          err.statusCode === 400 &&
          err.field === 'stageContext'
      );
    }
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('verifyStrictTablesInSchema caches by steady schema_version and isolates returned arrays from caller mutation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-strict-cache-hit-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);

  try {
    const internals = store as unknown as {
      verifyStrictTablesStmt: { all: () => Record<string, unknown>[] };
    };
    const originalAll = internals.verifyStrictTablesStmt.all.bind(
      internals.verifyStrictTablesStmt
    );
    let schemaQueryCount = 0;
    internals.verifyStrictTablesStmt.all = () => {
      schemaQueryCount += 1;
      return originalAll();
    };

    const first = store.verifyStrictTablesInSchema();
    assert.deepEqual(first, [
      'agent_memories',
      'continuity_entities',
      'studio_rooms',
    ]);
    assert.equal(schemaQueryCount, 1);

    // Mutate the returned array to verify callers cannot corrupt the internal cache
    first.push('tampered_table');
    first.splice(0, 1);

    const second = store.verifyStrictTablesInSchema();
    assert.deepEqual(second, [
      'agent_memories',
      'continuity_entities',
      'studio_rooms',
    ]);
    assert.equal(schemaQueryCount, 1, 'Expected cache hit when schema_version is unchanged');

    const status = store.getStatus();
    assert.deepEqual(status.strictTables, [
      'studio_rooms',
      'continuity_entities',
      'agent_memories',
    ]);
    assert.equal(schemaQueryCount, 1, 'Expected getStatus() to reuse cached STRICT table list');
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('verifyStrictTablesInSchema invalidates cache when DDL changes increment schema_version', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-strict-cache-ddl-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);

  try {
    const internals = store as unknown as {
      db: DatabaseSync;
      verifyStrictTablesStmt: { all: () => Record<string, unknown>[] };
    };
    const originalAll = internals.verifyStrictTablesStmt.all.bind(
      internals.verifyStrictTablesStmt
    );
    let schemaQueryCount = 0;
    internals.verifyStrictTablesStmt.all = () => {
      schemaQueryCount += 1;
      return originalAll();
    };

    // Warm the cache
    assert.deepEqual(store.getStatus().strictTables, [
      'studio_rooms',
      'continuity_entities',
      'agent_memories',
    ]);
    assert.equal(schemaQueryCount, 1);

    // Steady-state hit
    assert.deepEqual(store.verifyStrictTablesInSchema(), [
      'agent_memories',
      'continuity_entities',
      'studio_rooms',
    ]);
    assert.equal(schemaQueryCount, 1);

    // DDL mutation increments PRAGMA schema_version and drops STRICT from agent_memories
    internals.db.exec(`
      DROP TABLE agent_memories;
      CREATE TABLE agent_memories (
        id TEXT PRIMARY KEY,
        target_scope TEXT NOT NULL,
        kind TEXT NOT NULL,
        role TEXT NOT NULL,
        title TEXT NOT NULL,
        text TEXT NOT NULL,
        stage_context INTEGER NOT NULL,
        pinned INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const degradedStatus = store.getStatus();
    assert.deepEqual(degradedStatus.strictTables, [
      'studio_rooms',
      'continuity_entities',
    ]);
    assert.equal(schemaQueryCount, 2, 'Expected DDL mutation to invalidate cache and re-query');

    // Subsequent call at the new schema_version should hit the refreshed cache
    assert.deepEqual(store.verifyStrictTablesInSchema(), [
      'continuity_entities',
      'studio_rooms',
    ]);
    assert.equal(schemaQueryCount, 2, 'Expected refreshed cache hit at updated schema_version');
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('verifyStrictTablesInSchema fails closed and queries live when PRAGMA schema_version is missing or non-numeric', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-sqlite-strict-cache-fallback-'));
  const dbFile = path.join(tmpDir, 'northbarn-hub.db');
  const store = new NorthBarnSqliteHubStore(dbFile);

  try {
    const internals = store as unknown as {
      getSchemaVersionStmt: { get: () => Record<string, unknown> | undefined };
      verifyStrictTablesStmt: { all: () => Record<string, unknown>[] };
    };
    const originalAll = internals.verifyStrictTablesStmt.all.bind(
      internals.verifyStrictTablesStmt
    );
    let schemaQueryCount = 0;
    internals.verifyStrictTablesStmt.all = () => {
      schemaQueryCount += 1;
      return originalAll();
    };

    // Warm the cache with a valid schema_version first
    assert.deepEqual(store.verifyStrictTablesInSchema(), [
      'agent_memories',
      'continuity_entities',
      'studio_rooms',
    ]);
    assert.equal(schemaQueryCount, 1);

    const invalidSchemaRows: Array<Record<string, unknown> | undefined> = [
      undefined,
      {},
      { schema_version: null },
      { schema_version: 'not-a-number' },
      { schema_version: '5' },
      { schema_version: Number.NaN },
      { schema_version: Number.POSITIVE_INFINITY },
      { schema_version: Number.NEGATIVE_INFINITY },
    ];

    for (const [idx, badRow] of invalidSchemaRows.entries()) {
      internals.getSchemaVersionStmt.get = () => badRow;
      const result = store.verifyStrictTablesInSchema();
      assert.deepEqual(result, [
        'agent_memories',
        'continuity_entities',
        'studio_rooms',
      ]);
      assert.equal(
        schemaQueryCount,
        1 + idx + 1,
        `Expected fail-closed live query for invalid schema_version payload #${idx}`
      );
    }
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


