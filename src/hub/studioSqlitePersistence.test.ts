import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInitialNorthBarnMultiStudioState } from './northBarnStudioStore';
import {
  createPerStudioDebounceScheduler,
  deleteAgentMemoryFromSqlite,
  deleteContinuityEntityFromSqlite,
  deriveSqlitePersistenceStatus,
  describeVaultEntityPersistence,
  fetchSqliteHubStatus,
  isSqliteReadOnlyMode,
  loadAllPersistedStudioStateFromSqlite,
  saveAgentMemoryToSqlite,
  saveContinuityEntitiesBatchToSqlite,
  saveContinuityEntityToSqlite,
  saveStudioRoomBlueprintToSqlite,
  setSqliteReadOnlyMode,
  uploadVaultImageFile,
  VAULT_SAVE_ERROR_EVENT,
  type ClientSqliteHubStatus,
} from './studioSqlitePersistence';
import { SqliteSyncInspectorDrawer } from '../components/northbarn/SqliteSyncInspectorDrawer';
import { UnifiedHubLanding } from '../components/northbarn/UnifiedHubLanding';
import { JarvisSideSnapDock } from '../components/northbarn/JarvisSideSnapDock';
import { ContinuityVaultInspectorModal } from '../components/northbarn/ContinuityVaultInspectorModal';

const MOCK_STATUS: ClientSqliteHubStatus = {
  engine: 'node:sqlite',
  dbPath: '/tmp/test.db',
  runpodTargetDbPath: '/workspace/data/northbarn-hub.db',
  journalMode: 'wal',
  foreignKeysEnabled: true,
  strictTables: ['studio_rooms', 'continuity_entities', 'agent_memories'],
  counts: { rooms: 1, entities: 1, memories: 1, total: 3 },
};

test('Read-Only Recovery Mode blocks all 7 SQLite write/delete/upload helpers with zero fetch calls and resumes cleanly', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as { window?: unknown }).window;

  const fetchCalls: Array<{ url: string; method: string }> = [];
  let vaultErrorEventCount = 0;

  // Stub window event target to prove VAULT_SAVE_ERROR_EVENT is never fired while read-only
  (globalThis as { window?: unknown }).window = {
    dispatchEvent(evt: { type?: string }) {
      if (evt?.type === VAULT_SAVE_ERROR_EVENT) {
        vaultErrorEventCount += 1;
      }
      return true;
    },
  };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input);
    const method = init?.method ?? 'GET';
    fetchCalls.push({ url, method });

    if (url.includes('/api/vault/images/upload')) {
      return new Response(
        JSON.stringify({ image: { url: '/api/vault/images/mock.png' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ status: MOCK_STATUS }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  t.after(() => {
    setSqliteReadOnlyMode(false);
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  const initialState = createInitialNorthBarnMultiStudioState();
  const sampleRoom = initialState.studios.film;
  const sampleEntity = sampleRoom.vaultEntities[0]!;
  const sampleBlob = new Blob([new Uint8Array([137, 80, 78, 71])], {
    type: 'image/png',
  });

  // Enable Read-Only Recovery Mode
  setSqliteReadOnlyMode(true);
  assert.equal(isSqliteReadOnlyMode(), true);

  const roRoom = await saveStudioRoomBlueprintToSqlite(sampleRoom);
  assert.equal(roRoom.ok, false);
  assert.equal(roRoom.kind, 'read_only');

  const roEntity = await saveContinuityEntityToSqlite('film', sampleEntity);
  assert.equal(roEntity.ok, false);
  assert.equal(roEntity.kind, 'read_only');

  const roBatch = await saveContinuityEntitiesBatchToSqlite('film', [
    sampleEntity,
  ]);
  assert.equal(roBatch.ok, false);
  assert.equal(roBatch.kind, 'read_only');

  const roMem = await saveAgentMemoryToSqlite({
    id: 'mem_ro_test',
    targetScope: 'film',
    kind: 'rule',
    role: 'user',
    title: 'Read-Only Test',
    text: 'Should not write while read-only',
    stageContext: 1,
    pinned: true,
  });
  assert.equal(roMem.ok, false);
  assert.equal(roMem.kind, 'read_only');

  const roDelEnt = await deleteContinuityEntityFromSqlite(sampleEntity.id);
  assert.equal(roDelEnt.ok, false);
  assert.equal(roDelEnt.kind, 'read_only');

  const roDelMem = await deleteAgentMemoryFromSqlite('mem_ro_test');
  assert.equal(roDelMem.ok, false);
  assert.equal(roDelMem.kind, 'read_only');

  await assert.rejects(
    () => uploadVaultImageFile('film', sampleBlob),
    /Read-Only Recovery Mode is active — exit Read-Only Recovery before uploading to the Continuity Vault\./
  );

  assert.equal(
    fetchCalls.length,
    0,
    `Expected zero fetch calls while Read-Only Recovery Mode is active, got ${fetchCalls.length}`
  );
  assert.equal(
    vaultErrorEventCount,
    0,
    'Expected VAULT_SAVE_ERROR_EVENT not to fire while Read-Only Recovery Mode is active'
  );

  // Restore normal read/write mode and verify all 7 helpers resume issuing fetch calls
  setSqliteReadOnlyMode(false);
  assert.equal(isSqliteReadOnlyMode(), false);

  const roomRes = await saveStudioRoomBlueprintToSqlite(sampleRoom);
  assert.equal(roomRes.ok, true);
  assert.equal(roomRes.status.counts.total, 3);

  const entityRes = await saveContinuityEntityToSqlite('film', sampleEntity);
  assert.equal(entityRes.ok, true);
  assert.equal(entityRes.status.counts.total, 3);

  const batchRes = await saveContinuityEntitiesBatchToSqlite('film', [
    sampleEntity,
  ]);
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.status.counts.total, 3);

  const memRes = await saveAgentMemoryToSqlite({
    id: 'mem_rw_test',
    targetScope: 'film',
    kind: 'rule',
    role: 'user',
    title: 'Write Resumed',
    text: 'Writes resume when read-only is disabled',
    stageContext: 1,
    pinned: true,
  });
  assert.equal(memRes.ok, true);
  assert.equal(memRes.status.counts.total, 3);

  const delEntRes = await deleteContinuityEntityFromSqlite(sampleEntity.id);
  assert.equal(delEntRes.ok, true);
  assert.equal(delEntRes.status.counts.total, 3);

  const delMemRes = await deleteAgentMemoryFromSqlite('mem_rw_test');
  assert.equal(delMemRes.ok, true);
  assert.equal(delMemRes.status.counts.total, 3);

  const uploadedUrl = await uploadVaultImageFile('film', sampleBlob);
  assert.equal(uploadedUrl, '/api/vault/images/mock.png');

  assert.equal(
    fetchCalls.length,
    7,
    `Expected all 7 helpers to call fetch after exiting Read-Only mode, got ${fetchCalls.length}`
  );
});

test('saveStudioRoomBlueprintToSqlite and loadAllPersistedStudioStateFromSqlite round-trip selectedCartridgeOrClub, appAccentHex, and appSvgBadgeText', async (t) => {
  const originalFetch = globalThis.fetch;
  const storedRooms = new Map<string, Record<string, unknown>>();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input);
    const method = init?.method ?? 'GET';

    if (method === 'PUT' && url.startsWith('/api/hub/rooms/')) {
      const studioId = decodeURIComponent(url.split('/').pop() ?? '');
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >;
      storedRooms.set(studioId, {
        studioId,
        ...parsed,
        roomExtraJson: JSON.stringify(parsed.roomExtra ?? {}),
        updatedAt: new Date().toISOString(),
      });
      return new Response(JSON.stringify({ ok: true, status: MOCK_STATUS }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (method === 'GET' && url === '/api/hub/state') {
      return new Response(
        JSON.stringify({
          status: MOCK_STATUS,
          rooms: Array.from(storedRooms.values()),
          entities: [],
          memories: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  t.after(() => {
    setSqliteReadOnlyMode(false);
    globalThis.fetch = originalFetch;
  });

  const baseState = createInitialNorthBarnMultiStudioState();
  const customGameRoom = {
    ...baseState.studios.game,
    selectedCartridgeOrClub: 'ECS · Canyon Hover Derby',
  };
  const customAppRoom = {
    ...baseState.studios.app,
    appAccentHex: '#2DD4BF',
    appSvgBadgeText: 'OFFLINE VAULT V2',
  };

  const gameSave = await saveStudioRoomBlueprintToSqlite(customGameRoom);
  assert.equal(gameSave.ok, true);

  const appSave = await saveStudioRoomBlueprintToSqlite(customAppRoom);
  assert.equal(appSave.ok, true);

  const hydrated = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(hydrated.ok, true);
  assert.equal(
    hydrated.hydratedState.studios.game.selectedCartridgeOrClub,
    'ECS · Canyon Hover Derby'
  );
  assert.equal(hydrated.hydratedState.studios.app.appAccentHex, '#2DD4BF');
  assert.equal(
    hydrated.hydratedState.studios.app.appSvgBadgeText,
    'OFFLINE VAULT V2'
  );
});

test('persistence helpers return typed http_error, network_error, and parse_error results instead of null', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as { window?: unknown }).window;
  const vaultEvents: Array<{ message: string; entityId: string | null }> = [];

  (globalThis as { window?: unknown }).window = {
    dispatchEvent(evt: CustomEvent<{ message: string; entityId: string | null }>) {
      if (evt?.type === VAULT_SAVE_ERROR_EVENT && evt.detail) {
        vaultEvents.push({
          message: evt.detail.message,
          entityId: evt.detail.entityId,
        });
      }
      return true;
    },
  };

  t.after(() => {
    setSqliteReadOnlyMode(false);
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  const baseState = createInitialNorthBarnMultiStudioState();
  const sampleRoom = baseState.studios.film;
  const sampleEntity = sampleRoom.vaultEntities[0]!;

  // 1. HTTP 413 error on room save
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        error: 'roomExtra payload exceeds 512 KiB limit.',
      }),
      { status: 413, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const room413 = await saveStudioRoomBlueprintToSqlite(sampleRoom);
  assert.equal(room413.ok, false);
  assert.equal(room413.kind, 'http_error');
  assert.equal(room413.httpStatus, 413);
  assert.match(room413.message, /512 KiB/);

  // 2. Network error on status check & memory save
  globalThis.fetch = (async () => {
    throw new Error('ECONNREFUSED');
  }) as typeof fetch;

  const netStatus = await fetchSqliteHubStatus();
  assert.equal(netStatus.ok, false);
  assert.equal(netStatus.kind, 'network_error');
  assert.match(netStatus.message, /ECONNREFUSED/);

  const netMem = await saveAgentMemoryToSqlite({
    id: 'mem_net_err',
    targetScope: 'hub',
    kind: 'note',
    role: 'user',
    title: 'Net Err',
    text: 'Body',
    stageContext: 1,
    pinned: false,
  });
  assert.equal(netMem.ok, false);
  assert.equal(netMem.kind, 'network_error');

  // 3. Parse error (HTTP 200 with malformed JSON) on single & batch entity save
  globalThis.fetch = (async () =>
    new Response('not-json{{{', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const entityParseErr = await saveContinuityEntityToSqlite(
    'film',
    sampleEntity
  );
  assert.equal(entityParseErr.ok, false);
  assert.equal(entityParseErr.kind, 'parse_error');
  assert.equal(entityParseErr.entityId, sampleEntity.id);

  const batchParseErr = await saveContinuityEntitiesBatchToSqlite('film', [
    sampleEntity,
  ]);
  assert.equal(batchParseErr.ok, false);
  assert.equal(batchParseErr.kind, 'parse_error');
  assert.equal(vaultEvents.length, 2);
});

test('loadAllPersistedStudioStateFromSqlite propagates HTTP, network, and malformed JSON boot hydration failures', async (t) => {
  const originalFetch = globalThis.fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const baseState = createInitialNorthBarnMultiStudioState();

  // 1. HTTP 500 on boot load
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: 'SQLITE_BUSY: database is locked' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const httpFail = await loadAllPersistedStudioStateFromSqlite(baseState);
  assert.equal(httpFail.ok, false);
  assert.equal(httpFail.kind, 'http_error');
  assert.equal(httpFail.httpStatus, 500);
  assert.match(httpFail.message, /SQLITE_BUSY/);

  // 2. Network failure on boot load
  globalThis.fetch = (async () => {
    throw new Error('Failed to fetch');
  }) as typeof fetch;

  const netFail = await loadAllPersistedStudioStateFromSqlite(baseState);
  assert.equal(netFail.ok, false);
  assert.equal(netFail.kind, 'network_error');
  assert.match(netFail.message, /Failed to fetch/);

  // 3. Corrupted roomExtraJson inside otherwise 200 snapshot
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: MOCK_STATUS,
        rooms: [
          {
            studioId: 'film',
            projectTitle: 'Corrupt Room',
            kindTag: 'Film',
            activeStage: 1,
            highestApprovedStage: 0,
            directorMode: 'co_direct',
            storyOrConceptText: 'Test',
            lockedStyleId: 'mythic_oil',
            gameRuleFence: 'standard',
            appHeadline: '',
            appPrimaryCta: '',
            roomExtraJson: '{corrupted_json',
            updatedAt: new Date().toISOString(),
          },
        ],
        entities: [],
        memories: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const parseFail = await loadAllPersistedStudioStateFromSqlite(baseState);
  assert.equal(parseFail.ok, false);
  assert.equal(parseFail.kind, 'parse_error');
  assert.match(parseFail.message, /roomExtraJson/i);
});

test('loadAllPersistedStudioStateFromSqlite preserves canonical stitched master URLs and coerces invalid URLs to null without failing boot', async (t) => {
  const originalFetch = globalThis.fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const makeReceipt = (url: string, aspect: '16:9' | '9:16') => ({
    aspect,
    fileName: aspect === '16:9' ? 'master-16x9.mp4' : 'master-9x16.mp4',
    url,
    sizeBytes: 4096,
    durationSec: 15,
    colorLook: 'Mythic Oil Kodak 2383 Chiaroscuro (Ruskin <= 80%)',
    clipCount: 3,
    stitchedAtIso: '2026-01-01T00:00:00.000Z',
  });

  const mockFilmRoom = (stitchedMasters: unknown) => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: MOCK_STATUS,
          rooms: [
            {
              studioId: 'film',
              projectTitle: 'Starlight Hydrated Film',
              kindTag: 'Film',
              activeStage: 6,
              highestApprovedStage: 5,
              directorMode: 'co_direct',
              storyOrConceptText: 'Hydration test',
              lockedStyleId: 'mythic_oil',
              gameRuleFence: 'standard',
              appHeadline: '',
              appPrimaryCta: '',
              roomExtraJson: JSON.stringify({ stitchedMasters }),
              updatedAt: new Date().toISOString(),
            },
          ],
          entities: [],
          memories: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
  };

  // 1. Valid canonical URLs hydrate intact
  const valid16x9 = makeReceipt(
    '/api/film/starlight_falls/master/master-16x9.mp4',
    '16:9'
  );
  const valid9x16 = makeReceipt(
    '/api/film/starlight_falls/master/master-9x16.mp4',
    '9:16'
  );
  mockFilmRoom({ master16x9: valid16x9, master9x16: valid9x16 });

  const validHydrated = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(validHydrated.ok, true);
  assert.equal(
    validHydrated.hydratedState.studios.film.stitchedMasters?.master16x9?.url,
    valid16x9.url
  );
  assert.equal(
    validHydrated.hydratedState.studios.film.stitchedMasters?.master9x16?.url,
    valid9x16.url
  );

  // 2. Invalid/legacy/corrupted URLs are coerced to null without failing room boot, while valid sibling receipts stay intact
  const badUrls = [
    'https://example.invalid/master.mp4',
    '//example.invalid/master.mp4',
    'javascript:alert(1)',
    '/api/film/starlight_falls/master/master-16x9.mp4?download=1',
    '/api/film/starlight_falls/master/master-16x9.mp4#frag',
    '/api/film/../master/master-16x9.mp4',
    '/api/film/starlight_falls/master/../master-16x9.mp4',
  ];

  for (const badUrl of badUrls) {
    mockFilmRoom({
      master16x9: makeReceipt(badUrl, '16:9'),
      master9x16: valid9x16,
    });

    const hydrated = await loadAllPersistedStudioStateFromSqlite(
      createInitialNorthBarnMultiStudioState()
    );
    assert.equal(
      hydrated.ok,
      true,
      `Expected room boot to succeed when coercing invalid URL: ${badUrl}`
    );
    assert.equal(
      hydrated.hydratedState.studios.film.stitchedMasters?.master16x9,
      null,
      `Expected master16x9 to be coerced to null for invalid URL: ${badUrl}`
    );
    assert.equal(
      hydrated.hydratedState.studios.film.stitchedMasters?.master9x16?.url,
      valid9x16.url
    );
  }
});

test('deriveSqlitePersistenceStatus returns canonical states and non-green table badges for error, read-only, unsaved, and offline states', () => {
  const synced = deriveSqlitePersistenceStatus({
    sqliteStatus: MOCK_STATUS,
    sqliteSaveError: null,
    readOnlyMode: false,
  });
  assert.equal(synced.health, 'synced');
  assert.equal(synced.tone, 'healthy');
  assert.deepEqual(
    synced.tables.map((t) => t.tableName),
    ['studio_rooms', 'continuity_entities', 'agent_memories']
  );
  assert.ok(synced.tables.every((t) => t.badgeTone === 'healthy' && t.badgeLabel === 'Synced'));

  const saveFailed = deriveSqlitePersistenceStatus({
    sqliteStatus: MOCK_STATUS,
    sqliteSaveError: 'SQLITE_BUSY: database is locked',
    sqliteErrorKind: 'save',
    failedTable: 'studio_rooms',
    unsavedEntityCount: 1,
    readOnlyMode: false,
  });
  assert.equal(saveFailed.health, 'error');
  assert.equal(saveFailed.tone, 'danger');
  assert.equal(saveFailed.tables[0]?.badgeLabel, 'Save Failed');
  assert.equal(saveFailed.tables[0]?.badgeTone, 'danger');
  assert.equal(saveFailed.tables[1]?.badgeLabel, 'Unsaved');
  assert.equal(saveFailed.tables[1]?.badgeTone, 'warn');
  assert.ok(saveFailed.tables.every((t) => t.badgeTone !== 'healthy'));

  const readOnly = deriveSqlitePersistenceStatus({
    sqliteStatus: MOCK_STATUS,
    sqliteSaveError: null,
    readOnlyMode: true,
  });
  assert.equal(readOnly.health, 'read_only');
  assert.equal(readOnly.tone, 'warn');
  assert.ok(readOnly.tables.every((t) => t.badgeTone === 'warn' && t.badgeLabel === 'Read-Only'));

  const unsaved = deriveSqlitePersistenceStatus({
    sqliteStatus: MOCK_STATUS,
    sqliteSaveError: null,
    unsavedRoomStudios: ['film'],
    readOnlyMode: false,
  });
  assert.equal(unsaved.health, 'unsaved');
  assert.equal(unsaved.tone, 'warn');
  assert.equal(unsaved.tables[0]?.badgeLabel, 'Unsaved');
  assert.ok(unsaved.tables.every((t) => t.badgeTone === 'warn'));

  const offline = deriveSqlitePersistenceStatus({
    sqliteStatus: null,
    sqliteSaveError: null,
    readOnlyMode: false,
  });
  assert.equal(offline.health, 'offline');
  assert.equal(offline.tone, 'warn');
  assert.ok(offline.tables.every((t) => t.badgeTone === 'warn' && t.badgeLabel === 'Offline'));
});

test('createPerStudioDebounceScheduler saves two studios edited within 350ms independently without canceling either timer', async () => {
  const savedStudios: string[] = [];
  const scheduler = createPerStudioDebounceScheduler(25);

  scheduler.schedule('film', () => savedStudios.push('film-v1'));
  scheduler.schedule('film', () => savedStudios.push('film-v2'));
  scheduler.schedule('game', () => savedStudios.push('game-v1'));

  assert.equal(scheduler.hasPending('film'), true);
  assert.equal(scheduler.hasPending('game'), true);
  assert.equal(scheduler.hasPending('app'), false);

  await new Promise((resolve) => setTimeout(resolve, 60));

  assert.deepEqual(savedStudios.sort(), ['film-v2', 'game-v1']);
  assert.equal(scheduler.hasPending('film'), false);
  assert.equal(scheduler.hasPending('game'), false);
});

test('loadAllPersistedStudioStateFromSqlite preserves cleared strings, empty arrays, real timestamps, and persistedEntityIds', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const chatIso = '2026-04-02T14:22:10.000Z';
  const noteIso = '2026-04-01T09:15:00.000Z';

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: MOCK_STATUS,
        rooms: [
          {
            studioId: 'film',
            projectTitle: '',
            kindTag: '',
            activeStage: 2,
            highestApprovedStage: 0,
            directorMode: 'co_direct',
            storyOrConceptText: '',
            lockedStyleId: '',
            gameRuleFence: 'standard',
            appHeadline: '',
            appPrimaryCta: '',
            roomExtraJson: JSON.stringify({
              filmScenes: [],
              historyLog: [],
              filmColorLook: '',
            }),
            updatedAt: '2026-04-02T14:25:00.000Z',
          },
        ],
        entities: [
          {
            id: 'vault_persisted_drive_1',
            studioId: 'film',
            kind: 'prop',
            name: 'Imported Drive Lantern',
            angleLabel: 'Front',
            description: '',
            reasonWhy: '',
            imageUrl: '/api/vault/images/lantern.png',
            pinnedToWorldBible: true,
            sourceLabel: 'Google Drive Import',
            updatedAt: '2026-04-02T14:20:00.000Z',
          },
        ],
        memories: [
          {
            id: 'chat_turn_1',
            targetScope: 'film',
            kind: 'chat_turn',
            role: 'jarvis',
            title: 'Turn 1',
            text: 'Preserved chat reply',
            stageContext: 2,
            pinned: false,
            createdAt: chatIso,
            updatedAt: chatIso,
          },
          {
            id: 'note_rule_1',
            targetScope: 'film',
            kind: 'rule',
            role: 'user',
            title: 'Real Timestamp Rule',
            text: 'Keep Mirror Pond dry',
            stageContext: 1,
            pinned: true,
            createdAt: noteIso,
            updatedAt: noteIso,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const hydrated = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(hydrated.ok, true);
  assert.equal(hydrated.hydratedState.studios.film.projectTitle, '');
  assert.equal(hydrated.hydratedState.studios.film.storyOrConceptText, '');
  assert.equal(hydrated.hydratedState.studios.film.filmColorLook, '');
  assert.deepEqual(hydrated.hydratedState.studios.film.filmScenes, []);
  assert.deepEqual(hydrated.hydratedState.studios.film.historyLog, []);
  assert.deepEqual(hydrated.persistedEntityIds, ['vault_persisted_drive_1']);

  const hydratedTurn = hydrated.hydratedState.studios.film.chatLog.find(
    (c) => c.id === 'chat_turn_1'
  );
  assert.equal(hydratedTurn?.timestamp, chatIso);

  const hydratedNote = hydrated.hydratedState.permanentNotes.find(
    (n) => n.id === 'note_rule_1'
  );
  assert.equal(hydratedNote?.createdAt, noteIso);
});

test('SSR renders honest persistence states across Inspector Drawer, Landing, Jarvis Dock, and Vault Modal', () => {
  const initialState = createInitialNorthBarnMultiStudioState();
  const noop = () => {};
  const asyncOk = async () => ({ ok: true, message: 'ok' });

  const errorStatus = deriveSqlitePersistenceStatus({
    sqliteStatus: MOCK_STATUS,
    sqliteSaveError: 'Room blueprint write failed for Film Studio',
    sqliteErrorKind: 'save',
    failedTable: 'studio_rooms',
    unsavedEntityCount: 1,
    readOnlyMode: false,
  });

  // 1. SqliteSyncInspectorDrawer: no proof_relay_gates, has Session-Only Controls, no green Synced badges during error
  const drawerHtml = renderToStaticMarkup(
    React.createElement(SqliteSyncInspectorDrawer, {
      open: true,
      docked: true,
      onClose: noop,
      sqliteStatus: MOCK_STATUS,
      sqliteSaveError: 'Room blueprint write failed for Film Studio',
      sqliteErrorKind: 'save',
      unsavedRoomStudios: ['film'],
      unsavedEntityCount: 1,
      failedTable: 'studio_rooms',
      persistenceStatus: errorStatus,
      readOnlyMode: false,
      onToggleReadOnlyMode: noop,
      onRefreshStatus: asyncOk,
      onRetryPersistence: asyncOk,
      onDismissSaveError: noop,
      onExportSnapshot: noop,
      walLog: [],
      verifiedProofCount: 2,
    })
  );
  assert.doesNotMatch(drawerHtml, /proof_relay_gates/);
  assert.match(drawerHtml, /Session-Only Controls/);
  assert.match(drawerHtml, /6-Stage OS Proof Relay \(2 \/ 6 verified\) is session-only/);
  assert.match(drawerHtml, /Save Failed/);
  assert.doesNotMatch(drawerHtml, />Synced</);

  // 2. UnifiedHubLanding: hero dot and drawer summary reflect save-failed state
  const landingHtml = renderToStaticMarkup(
    React.createElement(UnifiedHubLanding, {
      state: initialState,
      driveConnected: false,
      driveUserEmail: null,
      driveAuthBusy: false,
      driveScanBusy: false,
      driveError: null,
      driveScan: null,
      driveSearchResults: null,
      sqliteSyncedCount: 3,
      sqliteStatus: MOCK_STATUS,
      persistenceStatus: errorStatus,
      sqliteSaveError: 'Room blueprint write failed for Film Studio',
      sqliteErrorKind: 'save',
      unsavedRoomStudios: ['film'],
      readOnlyMode: false,
      onOpenSqliteInspector: noop,
      hubJarvisBusy: false,
      onOpenStudio: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      onGoogleSignIn: noop,
      onGoogleSignOut: noop,
      onScanDrive: noop,
      onSearchDrive: noop,
      onImportDriveToStudio: noop,
      onAddPermanentNote: noop,
      onDeletePermanentNote: noop,
      onCreateOrAutoProduceProject: noop,
      onToggleStageMagicArm: () => null,
      onChangeGameRuleFence: noop,
      onMarkOsProofDone: noop,
      onBounceOsProof: noop,
      onTestTaskGuardSpoofBlock: noop,
      onToggleHubJarvis: noop,
      onSendHubJarvisMessage: noop,
      onStopHubJarvis: noop,
    })
  );
  assert.match(landingHtml, /SQLite Save Failed/);
  assert.doesNotMatch(landingHtml, /SQLite WAL Active/);

  // 3. JarvisSideSnapDock: blocked_read_only proposal does NOT render applied badge
  const roomWithJarvisTurn = {
    ...initialState.studios.film,
    chatLog: [
      {
        id: 'msg_prop_ro',
        role: 'jarvis' as const,
        text: 'Proposed beat update',
        stageContext: 1,
        timestamp: '2026-04-02T10:00:00.000Z',
      },
    ],
  };
  const dockHtml = renderToStaticMarkup(
    React.createElement(JarvisSideSnapDock, {
      open: true,
      floating: false,
      activeTab: 'jarvis',
      widthPx: 380,
      room: roomWithJarvisTurn,
      permanentNotes: [],
      driveFiles: [],
      driveConnected: false,
      jarvisBusy: false,
      jarvisError: null,
      onSelectTab: noop,
      onChangeWidthPx: noop,
      onToggleFloating: noop,
      onClose: noop,
      onSendMessage: noop,
      onStopJarvis: noop,
      onAddPermanentMemory: noop,
      onAutoFinishAllStages: noop,
      pendingProposals: {
        msg_prop_ro: {
          msgId: 'msg_prop_ro',
          summaryLines: ['Update Beat 1 prompt'],
          applied: false,
          saveStatus: 'blocked_read_only',
          saveError: 'Read-Only Recovery Mode is active — exit Read-Only Recovery to apply.',
        },
      },
      onApplyProposal: noop,
      onDismissProposal: noop,
      onImportDriveFileToVault: noop,
      onTogglePinVaultEntity: noop,
      onUpdateTeaMix: noop,
      onOpen3DSculptorWithAngle: noop,
      onGoogleSignIn: noop,
    })
  );
  assert.match(dockHtml, /Blocked \(Read-Only\)/);
  assert.match(dockHtml, /jarvis-proposal-save-error/);
  assert.doesNotMatch(dockHtml, /Proposal Applied to Board/);

  // 4. ContinuityVaultInspectorModal: honest stock_default vs persisted labels
  const sampleEntity = initialState.studios.film.vaultEntities[0]!;
  const stockModalHtml = renderToStaticMarkup(
    React.createElement(ContinuityVaultInspectorModal, {
      entity: sampleEntity,
      persistenceState: 'stock_default',
      onClose: noop,
      onTogglePin: noop,
      onOpenInStudio: noop,
    })
  );
  assert.match(stockModalHtml, /Stock World Bible default/);
  assert.doesNotMatch(stockModalHtml, /Verified SQLite WAL \+ STRICT continuity record/);

  const persistedDesc = describeVaultEntityPersistence('persisted', errorStatus);
  assert.equal(persistedDesc.tone, 'danger');
  assert.match(persistedDesc.label, /recent sync error active/);
});

test('App Studio appPrototypeTasks and appConnectedScreens round-trip through SQLite and remain backward-compatible when omitted', async () => {
  setSqliteReadOnlyMode(false);
  const initialState = createInitialNorthBarnMultiStudioState();
  const savedRoomPayloads: Record<string, unknown> = {};

  const originalFetch = globalThis.fetch;
  try {
    // 1. Round-trip persisted tasks (including toggling and deleting down to empty array)
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PUT' && url === '/api/hub/rooms/app') {
        const parsed = JSON.parse(String(init?.body ?? '{}'));
        savedRoomPayloads.app = parsed;
        return new Response(
          JSON.stringify({
            ok: true,
            status: MOCK_STATUS,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (method === 'GET' && url === '/api/hub/state') {
        const saved = savedRoomPayloads.app as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            status: MOCK_STATUS,
            rooms: [
              {
                studioId: 'app',
                projectTitle: saved.projectTitle,
                kindTag: saved.kindTag,
                activeStage: saved.activeStage,
                highestApprovedStage: saved.highestApprovedStage,
                directorMode: saved.directorMode,
                storyOrConceptText: saved.storyOrConceptText,
                lockedStyleId: saved.lockedStyleId,
                gameRuleFence: saved.gameRuleFence,
                appHeadline: saved.appHeadline,
                appPrimaryCta: saved.appPrimaryCta,
                roomExtraJson: JSON.stringify(saved.roomExtra ?? {}),
                updatedAt: new Date().toISOString(),
              },
            ],
            entities: [],
            memories: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    }) as typeof fetch;

    const customTasks = [
      { id: 't_persist_1', title: 'Verify port walk-back countdown', done: true },
    ];
    const saveRes = await saveStudioRoomBlueprintToSqlite({
      ...initialState.studios.app,
      appPrototypeTasks: customTasks,
    });
    assert.equal(saveRes.ok, true);

    const hydratedRes = await loadAllPersistedStudioStateFromSqlite(
      createInitialNorthBarnMultiStudioState()
    );
    assert.equal(hydratedRes.ok, true);
    if (hydratedRes.ok) {
      assert.deepEqual(
        hydratedRes.hydratedState.studios.app.appPrototypeTasks,
        customTasks
      );
    }

    // Empty array persists as empty array (does not resurrect default tasks)
    const emptySaveRes = await saveStudioRoomBlueprintToSqlite({
      ...initialState.studios.app,
      appPrototypeTasks: [],
    });
    assert.equal(emptySaveRes.ok, true);
    const emptyHydrated = await loadAllPersistedStudioStateFromSqlite(
      createInitialNorthBarnMultiStudioState()
    );
    assert.equal(emptyHydrated.ok, true);
    if (emptyHydrated.ok) {
      assert.deepEqual(emptyHydrated.hydratedState.studios.app.appPrototypeTasks, []);
    }

    // 2. Legacy SQLite record omitting appPrototypeTasks/appConnectedScreens loads cleanly with defaults
    savedRoomPayloads.app = {
      ...((savedRoomPayloads.app as Record<string, unknown>) ?? {}),
      roomExtra: { appAccentHex: '#F59E0B' },
    };
    const legacyHydrated = await loadAllPersistedStudioStateFromSqlite(
      createInitialNorthBarnMultiStudioState()
    );
    assert.equal(legacyHydrated.ok, true);
    if (legacyHydrated.ok) {
      assert.ok(
        (legacyHydrated.hydratedState.studios.app.appPrototypeTasks?.length ?? 0) > 0,
        'legacy room without appPrototypeTasks should keep default tasks'
      );
      assert.ok(
        (legacyHydrated.hydratedState.studios.app.appConnectedScreens?.length ?? 0) === 3,
        'legacy room without appConnectedScreens should keep default screens'
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('saveStudioRoomBlueprintToSqlite and loadAllPersistedStudioStateFromSqlite round-trip custom draft stylePacks without changing lockedStyleId', async () => {
  const originalFetch = globalThis.fetch;
  const savedRoomPayloads: Record<string, unknown> = {};

  try {
    const initialState = createInitialNorthBarnMultiStudioState();
    const initialFilm = initialState.studios.film;
    const originalLockedId = initialFilm.lockedStyleId;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/api/hub/rooms/') && method === 'PUT') {
        const studioId = url.split('/api/hub/rooms/')[1] ?? 'film';
        savedRoomPayloads[studioId] = JSON.parse(String(init?.body ?? '{}'));
        return new Response(JSON.stringify({ ok: true, status: MOCK_STATUS }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/hub/state') && method === 'GET') {
        const rooms = Object.entries(savedRoomPayloads).map(([studioId, payload]) => {
          const p = payload as Record<string, unknown>;
          return {
            studioId,
            projectTitle: p.projectTitle,
            kindTag: p.kindTag,
            activeStage: p.activeStage,
            highestApprovedStage: p.highestApprovedStage,
            directorMode: p.directorMode,
            storyOrConceptText: p.storyOrConceptText,
            lockedStyleId: p.lockedStyleId,
            gameRuleFence: p.gameRuleFence,
            appHeadline: p.appHeadline,
            appPrimaryCta: p.appPrimaryCta,
            roomExtraJson: JSON.stringify(p.roomExtra ?? {}),
            updatedAt: '2026-12-10T00:00:00.000Z',
          };
        });
        return new Response(
          JSON.stringify({
            rooms,
            entities: [],
            memories: [],
            status: MOCK_STATUS,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    }) as typeof fetch;

    const draftPack = {
      id: 'style_draft_1700000000000',
      title: 'Northern Woodcut Draft',
      subtitle: 'Hand-carved woodcut prints with starlight ink',
      categoryBadge: 'Draft',
      sourceBadge: 'Director Draft',
      curatedBadge: 'Unrendered Style Draft',
      mediumPrompt: 'Hand-carved woodcut prints with starlight ink',
      previewUrl: '',
      isCustom: true,
      isDraft: true,
    };

    const saveRes = await saveStudioRoomBlueprintToSqlite({
      ...initialFilm,
      stylePacks: [...initialFilm.stylePacks, draftPack],
      lockedStyleId: originalLockedId,
    });
    assert.equal(saveRes.ok, true);

    const hydratedRes = await loadAllPersistedStudioStateFromSqlite(
      createInitialNorthBarnMultiStudioState()
    );
    assert.equal(hydratedRes.ok, true);
    if (hydratedRes.ok) {
      const hydratedFilm = hydratedRes.hydratedState.studios.film;
      assert.equal(hydratedFilm.lockedStyleId, originalLockedId);
      assert.equal(
        hydratedFilm.stylePacks.length,
        initialFilm.stylePacks.length + 1
      );
      const restoredDraft = hydratedFilm.stylePacks.find(
        (p) => p.id === draftPack.id
      );
      assert.ok(restoredDraft, 'Expected custom style draft to survive SQLite reload');
      assert.equal(restoredDraft?.isCustom, true);
      assert.equal(restoredDraft?.isDraft, true);
      assert.equal(restoredDraft?.previewUrl, '');
      assert.equal(restoredDraft?.title, draftPack.title);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});


