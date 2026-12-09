import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialNorthBarnMultiStudioState } from './northBarnStudioStore';
import {
  deleteAgentMemoryFromSqlite,
  deleteContinuityEntityFromSqlite,
  isSqliteReadOnlyMode,
  saveAgentMemoryToSqlite,
  saveContinuityEntitiesBatchToSqlite,
  saveContinuityEntityToSqlite,
  saveStudioRoomBlueprintToSqlite,
  setSqliteReadOnlyMode,
  uploadVaultImageFile,
  VAULT_SAVE_ERROR_EVENT,
} from './studioSqlitePersistence';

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
    return new Response(
      JSON.stringify({
        status: {
          engine: 'node:sqlite',
          dbPath: '/tmp/test.db',
          runpodTargetDbPath: '/workspace/data/northbarn-hub.db',
          journalMode: 'wal',
          foreignKeysEnabled: true,
          strictTables: ['studio_rooms', 'continuity_entities', 'agent_memories'],
          counts: { rooms: 1, entities: 1, memories: 1, total: 3 },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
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

  assert.equal(await saveStudioRoomBlueprintToSqlite(sampleRoom), null);
  assert.equal(await saveContinuityEntityToSqlite('film', sampleEntity), null);
  assert.equal(
    await saveContinuityEntitiesBatchToSqlite('film', [sampleEntity]),
    null
  );
  assert.equal(
    await saveAgentMemoryToSqlite({
      id: 'mem_ro_test',
      targetScope: 'film',
      kind: 'rule',
      role: 'user',
      title: 'Read-Only Test',
      text: 'Should not write while read-only',
      stageContext: 1,
      pinned: true,
    }),
    null
  );
  assert.equal(await deleteContinuityEntityFromSqlite(sampleEntity.id), null);
  assert.equal(await deleteAgentMemoryFromSqlite('mem_ro_test'), null);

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
  assert.equal(roomRes?.counts.total, 3);

  const entityRes = await saveContinuityEntityToSqlite('film', sampleEntity);
  assert.equal(entityRes?.counts.total, 3);

  const batchRes = await saveContinuityEntitiesBatchToSqlite('film', [
    sampleEntity,
  ]);
  assert.equal(batchRes?.counts.total, 3);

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
  assert.equal(memRes?.counts.total, 3);

  const delEntRes = await deleteContinuityEntityFromSqlite(sampleEntity.id);
  assert.equal(delEntRes?.counts.total, 3);

  const delMemRes = await deleteAgentMemoryFromSqlite('mem_rw_test');
  assert.equal(delMemRes?.counts.total, 3);

  const uploadedUrl = await uploadVaultImageFile('film', sampleBlob);
  assert.equal(uploadedUrl, '/api/vault/images/mock.png');

  assert.equal(
    fetchCalls.length,
    7,
    `Expected all 7 helpers to call fetch after exiting Read-Only mode, got ${fetchCalls.length}`
  );
});
