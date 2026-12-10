import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialNorthBarnMultiStudioState } from './northBarnStudioStore';
import {
  deleteAgentMemoryFromSqlite,
  deleteContinuityEntityFromSqlite,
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
