import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertSafeAudioFileName,
  assertSafeProjectId,
  assertSafeVaultImageFileName,
  detectAudioMagicType,
  detectVaultImageType,
  inspectProjectAudioManifest,
  MediaValidationError,
  resolveProjectAudioFilePath,
  resolveVaultImageFilePath,
  saveUploadedProjectAudio,
  saveUploadedVaultImage,
  VAULT_IMAGE_MAX_BYTES,
} from './projectMediaStore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

async function withTempMediaRoot(
  fn: (rootDir: string) => void | Promise<void>
): Promise<void> {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-media-test-'));
  try {
    await fn(rootDir);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test('empty or missing project directory returns hasPlayableAudio=false and hasAllFourStems=false', async () => {
  await withTempMediaRoot(async (rootDir) => {
    const manifest = await inspectProjectAudioManifest('prj_missing', rootDir);
    assert.equal(manifest.projectId, 'prj_missing');
    assert.equal(manifest.hasPlayableAudio, false);
    assert.equal(manifest.hasAllFourStems, false);
    assert.equal(manifest.masterTrack, null);
    assert.equal(manifest.stems.drums, null);
    assert.equal(manifest.stems.bass, null);
    assert.equal(manifest.stems.melodics, null);
    assert.equal(manifest.stems.vocals, null);
    assert.equal(manifest.stemScore, null);
  });
});

test('0-byte audio files on disk are ignored and do not report playable audio', async () => {
  await withTempMediaRoot(async (rootDir) => {
    const projDir = path.join(rootDir, 'prj_zero');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'song.mp3'), Buffer.alloc(0));
    fs.writeFileSync(path.join(projDir, 'vocals.flac'), Buffer.alloc(0));

    const manifest = await inspectProjectAudioManifest('prj_zero', rootDir);
    assert.equal(manifest.hasPlayableAudio, false);
    assert.equal(manifest.masterTrack, null);
    assert.equal(manifest.stems.vocals, null);
    assert.equal(
      await resolveProjectAudioFilePath('prj_zero', 'song.mp3', rootDir),
      null
    );
  });
});

test('4 FLAC stems + master MP3 + stem-score.json resolve with exact byte sizes and parsed envelopes', async () => {
  await withTempMediaRoot(async (rootDir) => {
    const projDir = path.join(rootDir, 'prj_90f9526b6de8');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(
      path.join(projDir, 'where-starlight-falls.mp3'),
      Buffer.from('ID3-FAKE-MP3-BYTES')
    );
    fs.writeFileSync(path.join(projDir, 'drums.flac'), Buffer.from('fLaC-drums'));
    fs.writeFileSync(path.join(projDir, 'bass.flac'), Buffer.from('fLaC-bass-1'));
    fs.writeFileSync(
      path.join(projDir, 'melodics.flac'),
      Buffer.from('fLaC-melodics')
    );
    fs.writeFileSync(path.join(projDir, 'vocals.flac'), Buffer.from('fLaC-vocals!'));
    fs.writeFileSync(
      path.join(projDir, 'stem-score.json'),
      JSON.stringify({
        title: 'Where Starlight Falls — Aiyla Xira',
        durationSec: 180.0359,
        bpm: 157.89,
        lookAheadMs: 400,
        envelopes: {
          drums: [0.1, 0.9, 0.4],
          bass: [0.2, 0.8, 0.5],
          melodics: [0.3, 0.7, 0.6],
          vocals: [0.4, 0.85, 0.2],
        },
      })
    );

    const manifest = await inspectProjectAudioManifest('prj_90f9526b6de8', rootDir);
    assert.equal(manifest.hasPlayableAudio, true);
    assert.equal(manifest.hasAllFourStems, true);
    assert.equal(manifest.masterTrack?.fileName, 'where-starlight-falls.mp3');
    assert.equal(manifest.masterTrack?.sizeBytes, 18);
    assert.equal(manifest.masterTrack?.mimeType, 'audio/mpeg');
    assert.equal(
      manifest.stems.vocals?.url,
      '/api/media/prj_90f9526b6de8/file/vocals.flac'
    );
    assert.equal(manifest.stems.vocals?.mimeType, 'audio/flac');
    assert.equal(manifest.stems.vocals?.sizeBytes, 12);
    assert.equal(manifest.stemScore?.bpm, 157.89);
    assert.deepEqual(manifest.stemScore?.envelopes.vocals, [0.4, 0.85, 0.2]);
  });
});

test('path traversal, unsupported extensions, bad projectIds, and 0-byte uploads throw MediaValidationError', async () => {
  assert.throws(() => assertSafeProjectId('../bad'), MediaValidationError);
  assert.throws(() => assertSafeProjectId('a'), MediaValidationError);
  assert.throws(
    () => assertSafeAudioFileName('../secret.mp3'),
    MediaValidationError
  );
  assert.throws(
    () => assertSafeAudioFileName('sub/track.mp3'),
    MediaValidationError
  );
  assert.throws(
    () => assertSafeAudioFileName('payload.exe'),
    MediaValidationError
  );

  await withTempMediaRoot(async (rootDir) => {
    await assert.rejects(
      () =>
        saveUploadedProjectAudio({
          projectId: 'prj_test',
          rawFileName: 'empty.mp3',
          bytes: Buffer.alloc(0),
          mediaRootDir: rootDir,
        }),
      MediaValidationError
    );
    await assert.rejects(
      () =>
        saveUploadedProjectAudio({
          projectId: 'prj_test',
          rawFileName: 'bad.sh',
          bytes: Buffer.from('echo hi'),
          mediaRootDir: rootDir,
        }),
      MediaValidationError
    );
  });
});

test('uploading a single master wav/mp3 sets hasPlayableAudio=true and hasAllFourStems=false', async () => {
  await withTempMediaRoot(async (rootDir) => {
    const manifest = await saveUploadedProjectAudio({
      projectId: 'prj_harmonic_frequencies_track2',
      rawFileName: 'Harmonic Frequencies Mix (v1).wav',
      slot: 'master',
      bytes: Buffer.from('RIFF0000WAVEfmt '),
      mediaRootDir: rootDir,
    });

    assert.equal(manifest.hasPlayableAudio, true);
    assert.equal(manifest.hasAllFourStems, false);
    assert.equal(
      manifest.masterTrack?.fileName,
      'Harmonic_Frequencies_Mix__v1_.wav'
    );
    assert.equal(manifest.masterTrack?.mimeType, 'audio/wav');
    assert.equal(manifest.stems.drums, null);
  });
});

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const WEBP_BYTES = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1');
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1');
const HEX24 = '0123456789abcdef01234567';

test('detectVaultImageType accepts PNG/JPEG/WEBP magic bytes only', () => {
  assert.equal(detectVaultImageType(PNG_BYTES)?.mime, 'image/png');
  assert.equal(detectVaultImageType(JPEG_BYTES)?.mime, 'image/jpeg');
  assert.equal(detectVaultImageType(WEBP_BYTES)?.mime, 'image/webp');
  assert.equal(detectVaultImageType(GIF_BYTES), null);
  assert.equal(detectVaultImageType(Buffer.from('<svg></svg>')), null);
});

test('saveUploadedVaultImage writes a server-named file and it resolves back from disk', async () => {
  await withTempMediaRoot(async (rootDir) => {
    const saved = await saveUploadedVaultImage({
      studioId: 'film',
      bytes: PNG_BYTES,
      vaultRootDir: rootDir,
      randomHex24: HEX24,
    });
    assert.equal(saved.fileName, `vimg_${HEX24}.png`);
    assert.equal(saved.url, `/api/vault/images/film/vimg_${HEX24}.png`);
    assert.equal(saved.mimeType, 'image/png');
    const onDisk = path.join(rootDir, 'film', saved.fileName);
    assert.deepEqual(fs.readFileSync(onDisk), PNG_BYTES);

    const resolved = await resolveVaultImageFilePath('film', saved.fileName, rootDir);
    assert.equal(resolved?.absPath, onDisk);
    assert.equal(resolved?.mimeType, 'image/png');
    // Same file is not visible under another studio
    assert.equal(
      await resolveVaultImageFilePath('game', saved.fileName, rootDir),
      null
    );
  });
});

test('vault image upload rejects bad studio, empty, too-big, wrong type, and traversal names', async () => {
  await withTempMediaRoot(async (rootDir) => {
    const base = { vaultRootDir: rootDir, randomHex24: HEX24 };
    const expectStatus = (fn: () => Promise<unknown>, status: number) =>
      assert.rejects(
        fn,
        (err: unknown) =>
          err instanceof MediaValidationError && err.statusCode === status
      );

    await expectStatus(
      () => saveUploadedVaultImage({ ...base, studioId: 'hub', bytes: PNG_BYTES }),
      400
    );
    await expectStatus(
      () => saveUploadedVaultImage({ ...base, studioId: '../film', bytes: PNG_BYTES }),
      400
    );
    await expectStatus(
      () => saveUploadedVaultImage({ ...base, studioId: 'film', bytes: Buffer.alloc(0) }),
      400
    );
    const tooBig = Buffer.alloc(VAULT_IMAGE_MAX_BYTES + 1);
    PNG_BYTES.copy(tooBig);
    await expectStatus(
      () => saveUploadedVaultImage({ ...base, studioId: 'film', bytes: tooBig }),
      413
    );
    await expectStatus(
      () => saveUploadedVaultImage({ ...base, studioId: 'film', bytes: GIF_BYTES }),
      415
    );
    await expectStatus(
      () =>
        saveUploadedVaultImage({
          ...base,
          studioId: 'film',
          bytes: PNG_BYTES,
          randomHex24: '../../escape',
        }),
      500
    );
    assert.throws(
      () => assertSafeVaultImageFileName('../vimg_0123456789abcdef01234567.png'),
      MediaValidationError
    );
    await assert.rejects(
      () => resolveVaultImageFilePath('film', '..\\..\\northbarn-hub.db', rootDir),
      MediaValidationError
    );
    await assert.rejects(
      () => resolveVaultImageFilePath('film', 'evil.gif', rootDir),
      MediaValidationError
    );
    // Nothing was written by any rejected upload
    assert.equal(fs.existsSync(path.join(rootDir, 'film')), false);
  });
});

const MP3_ID3_BYTES = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]);
const MP3_FRAME_SYNC_BYTES = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00]);
const FLAC_BYTES = Buffer.from('fLaC\x00\x00\x00\x22', 'latin1');
const WAV_BYTES = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'latin1');
const OGG_BYTES = Buffer.from('OggS\x00\x02\x00\x00', 'latin1');
const M4A_BYTES = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
]);

test('detectAudioMagicType and saveUploadedProjectAudio accept valid MP3 (ID3 & frame sync), FLAC, WAV, OGG, and M4A', async () => {
  assert.equal(detectAudioMagicType(MP3_ID3_BYTES)?.ext, '.mp3');
  assert.equal(detectAudioMagicType(MP3_FRAME_SYNC_BYTES)?.ext, '.mp3');
  assert.equal(detectAudioMagicType(FLAC_BYTES)?.ext, '.flac');
  assert.equal(detectAudioMagicType(WAV_BYTES)?.ext, '.wav');
  assert.equal(detectAudioMagicType(OGG_BYTES)?.ext, '.ogg');
  assert.equal(detectAudioMagicType(M4A_BYTES)?.ext, '.m4a');

  // Non-audio bytes must return null (including JPEG 0xFF 0xD8 which must not match MPEG 0xE0 mask)
  assert.equal(detectAudioMagicType(JPEG_BYTES), null);
  assert.equal(detectAudioMagicType(PNG_BYTES), null);
  assert.equal(detectAudioMagicType(Buffer.from('<html>not audio</html>')), null);
  assert.equal(detectAudioMagicType(Buffer.from('RIFF\x10\x00\x00\x00WEBP')), null);

  await withTempMediaRoot(async (rootDir) => {
    const validCases: Array<{ fileName: string; slot: string; bytes: Buffer }> = [
      { fileName: 'track_id3.mp3', slot: 'master', bytes: MP3_ID3_BYTES },
      { fileName: 'drums.mp3', slot: 'drums', bytes: MP3_FRAME_SYNC_BYTES },
      { fileName: 'bass.flac', slot: 'bass', bytes: FLAC_BYTES },
      { fileName: 'melodics.wav', slot: 'melodics', bytes: WAV_BYTES },
      { fileName: 'vocals.ogg', slot: 'vocals', bytes: OGG_BYTES },
      { fileName: 'alt_master.m4a', slot: 'master', bytes: M4A_BYTES },
    ];

    for (const tc of validCases) {
      const manifest = await saveUploadedProjectAudio({
        projectId: 'prj_magic_ok',
        rawFileName: tc.fileName,
        slot: tc.slot,
        bytes: tc.bytes,
        mediaRootDir: rootDir,
      });
      assert.equal(manifest.hasPlayableAudio, true);
    }
  });
});

test('saveUploadedProjectAudio rejects invalid or mismatched audio magic bytes with HTTP 415 and writes nothing', async () => {
  await withTempMediaRoot(async (rootDir) => {
    const expect415 = (fn: () => Promise<unknown>) =>
      assert.rejects(
        fn,
        (err: unknown) =>
          err instanceof MediaValidationError && err.statusCode === 415
      );

    await expect415(() =>
      saveUploadedProjectAudio({
        projectId: 'prj_magic_bad',
        rawFileName: 'spoof.mp3',
        bytes: Buffer.from('<html><body>not mp3</body></html>'),
        mediaRootDir: rootDir,
      })
    );
    await expect415(() =>
      saveUploadedProjectAudio({
        projectId: 'prj_magic_bad',
        rawFileName: 'jpeg_as_mp3.mp3',
        bytes: JPEG_BYTES,
        mediaRootDir: rootDir,
      })
    );
    await expect415(() =>
      saveUploadedProjectAudio({
        projectId: 'prj_magic_bad',
        rawFileName: 'wav_as_flac.flac',
        bytes: WAV_BYTES,
        mediaRootDir: rootDir,
      })
    );
    await expect415(() =>
      saveUploadedProjectAudio({
        projectId: 'prj_magic_bad',
        rawFileName: 'short.m4a',
        bytes: Buffer.from([0x00, 0x00, 0x00, 0x18]),
        mediaRootDir: rootDir,
      })
    );

    assert.equal(fs.existsSync(path.join(rootDir, 'prj_magic_bad')), false);
  });
});

test('async audio and vault writes clean up .tmp files on rename failure and allow concurrent uploads', async () => {
  await withTempMediaRoot(async (rootDir) => {
    // 1. Force rename failure by placing a directory at the destination file path (Windows & POSIX safe)
    const audioProjDir = path.join(rootDir, 'prj_rename_fail');
    fs.mkdirSync(path.join(audioProjDir, 'blocked.mp3'), { recursive: true });
    await assert.rejects(() =>
      saveUploadedProjectAudio({
        projectId: 'prj_rename_fail',
        rawFileName: 'blocked.mp3',
        slot: 'master',
        bytes: MP3_ID3_BYTES,
        mediaRootDir: rootDir,
      })
    );
    assert.deepEqual(
      fs.readdirSync(audioProjDir).filter((f) => f.endsWith('.tmp')),
      []
    );

    const vaultStudioDir = path.join(rootDir, 'film');
    fs.mkdirSync(path.join(vaultStudioDir, `vimg_${HEX24}.png`), {
      recursive: true,
    });
    await assert.rejects(() =>
      saveUploadedVaultImage({
        studioId: 'film',
        bytes: PNG_BYTES,
        vaultRootDir: rootDir,
        randomHex24: HEX24,
      })
    );
    assert.deepEqual(
      fs.readdirSync(vaultStudioDir).filter((f) => f.endsWith('.tmp')),
      []
    );

    // 2. Concurrent uploads to the same target filename do not collide on temp filenames
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        saveUploadedProjectAudio({
          projectId: 'prj_concurrent',
          rawFileName: 'master.mp3',
          slot: 'master',
          bytes: MP3_ID3_BYTES,
          mediaRootDir: rootDir,
        })
      )
    );
    for (const manifest of results) {
      assert.equal(manifest.hasPlayableAudio, true);
      assert.equal(manifest.masterTrack?.fileName, 'master.mp3');
    }
    assert.deepEqual(
      fs
        .readdirSync(path.join(rootDir, 'prj_concurrent'))
        .filter((f) => f.endsWith('.tmp')),
      []
    );
  });
});

test('large async media and vault writes do not stall the Node.js event loop', async () => {
  await withTempMediaRoot(async (rootDir) => {
    const audioPayload = Buffer.alloc(32 * 1024 * 1024, 0x41);
    MP3_ID3_BYTES.copy(audioPayload);

    const pngPayload = Buffer.alloc(10 * 1024 * 1024, 0x42);
    PNG_BYTES.copy(pngPayload);

    const eld = monitorEventLoopDelay({ resolution: 10 });
    eld.enable();

    try {
      const [audioManifest, vaultImage] = await Promise.all([
        saveUploadedProjectAudio({
          projectId: 'prj_eld_test',
          rawFileName: 'large_master.mp3',
          slot: 'master',
          bytes: audioPayload,
          mediaRootDir: rootDir,
        }),
        saveUploadedVaultImage({
          studioId: 'film',
          bytes: pngPayload,
          vaultRootDir: rootDir,
          randomHex24: HEX24,
        }),
      ]);

      eld.disable();

      assert.equal(audioManifest.hasPlayableAudio, true);
      assert.equal(audioManifest.masterTrack?.sizeBytes, audioPayload.byteLength);
      assert.equal(vaultImage.sizeBytes, pngPayload.byteLength);

      const maxDelayMs = eld.max / 1e6;
      assert.ok(
        maxDelayMs < 80,
        `Expected event loop max delay < 80 ms during concurrent 32 MB audio + 10 MB vault writes, got ${maxDelayMs.toFixed(2)} ms`
      );
    } finally {
      eld.disable();
    }
  });
});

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
  timeoutMs = 15000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited prematurely with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/status`);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for server on port ${port}`);
}

async function stopChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

test('POST /api/media/:projectId/upload returns JSON 415 on invalid magic bytes and JSON 413 on entity.too.large', async () => {
  const port = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-media-http-'));
  const dbPath = path.join(tmpDir, 'hub.db');
  const emptyDotenvPath = path.join(tmpDir, '.env.empty');
  fs.writeFileSync(emptyDotenvPath, '', 'utf8');
  const fixtureDistDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(fixtureDistDir, { recursive: true });
  fs.writeFileSync(
    path.join(fixtureDistDir, 'index.html'),
    '<!doctype html><html><body>NorthBarn Test Dist</body></html>',
    'utf8'
  );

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

  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: {
      ...env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      NORTHBARN_DB_PATH: dbPath,
      NORTHBARN_DIST_DIR: fixtureDistDir,
      DOTENV_CONFIG_PATH: emptyDotenvPath,
    },
    shell: false,
  });

  try {
    await waitForServerReady(port, child);
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Invalid magic bytes -> clean JSON 415
    const invalidRes = await fetch(
      `${baseUrl}/api/media/prj_http_test/upload?filename=spoof.mp3&slot=master`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'audio/mpeg' },
        body: Buffer.from('not-an-mp3-payload'),
      }
    );
    assert.equal(invalidRes.status, 415);
    assert.match(invalidRes.headers.get('content-type') ?? '', /application\/json/i);
    const invalidJson = (await invalidRes.json()) as { error?: string };
    assert.ok(typeof invalidJson.error === 'string' && invalidJson.error.length > 0);

    // 2. Oversized upload (> 80 MB triggers express.raw entity.too.large) -> clean JSON 413
    const oversized = await new Promise<{
      statusCode: number;
      contentType: string;
      body: string;
    }>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/media/prj_http_test/upload?filename=huge.mp3&slot=master',
          method: 'POST',
          headers: {
            'Content-Type': 'audio/mpeg',
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            resolve({
              statusCode: res.statusCode ?? 0,
              contentType: String(res.headers['content-type'] ?? ''),
              body,
            });
          });
        }
      );
      req.on('error', reject);
      const oneMb = Buffer.alloc(1024 * 1024);
      MP3_ID3_BYTES.copy(oneMb);
      for (let i = 0; i < 81; i += 1) {
        req.write(oneMb);
      }
      req.end();
    });

    assert.equal(oversized.statusCode, 413);
    assert.match(oversized.contentType, /application\/json/i);
    const oversizedJson = JSON.parse(oversized.body) as { error?: string };
    assert.match(oversizedJson.error ?? '', /too large|80 MB/i);
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
