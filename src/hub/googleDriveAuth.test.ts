import assert from 'node:assert/strict';
import test from 'node:test';
import { scanNorthBarnDriveWorkspace } from './googleDriveAuth';

test('scanNorthBarnDriveWorkspace populates folderListingError when listing NorthBarn-Cloud-GPU children fails', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: 'folder_nb_1',
                name: 'NorthBarn-Cloud-GPU',
                mimeType: 'application/vnd.google-apps.folder',
                modifiedTime: '2026-01-01T00:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes("'folder_nb_1' in parents")) {
        return new Response('Backend transient error', { status: 500 });
      }
      if (url.includes("name = 'worker_heartbeat.json'")) {
        return new Response(JSON.stringify({ files: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await scanNorthBarnDriveWorkspace('test-token');
    assert.deepEqual(result.northBarnFolder, {
      id: 'folder_nb_1',
      name: 'NorthBarn-Cloud-GPU',
    });
    assert.equal(result.heartbeatError, null);
    assert.ok(
      typeof result.folderListingError === 'string' &&
        result.folderListingError.includes('NorthBarn-Cloud-GPU') &&
        result.folderListingError.includes('HTTP 500'),
      `Expected folderListingError to include folder name and HTTP 500, got: ${result.folderListingError}`
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('scanNorthBarnDriveWorkspace sets folderListingError to null when listing NorthBarn-Cloud-GPU children succeeds', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: 'folder_nb_2',
                name: 'NorthBarn-Cloud-GPU',
                mimeType: 'application/vnd.google-apps.folder',
                modifiedTime: '2026-01-01T00:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes("'folder_nb_2' in parents")) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: 'file_shot_1',
                name: 'beat1_take.mp4',
                mimeType: 'video/mp4',
                size: '1024',
                modifiedTime: '2026-01-02T00:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const result = await scanNorthBarnDriveWorkspace('test-token');
    assert.equal(result.folderListingError, null);
    assert.equal(result.recentStudioFiles.length, 1);
    assert.equal(result.recentStudioFiles[0]?.name, 'beat1_take.mp4');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
