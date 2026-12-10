import assert from 'node:assert/strict';
import {
  spawn,
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  FilmStitchError,
  RUSKIN_LUMA_MAX_8BIT,
  assertConfinedProjectPath,
  assertSafeMasterFileName,
  assertSafeVideoFileName,
  buildFfmpegStitchArgs,
  buildRuskinSafeColorFilter,
  resolveProjectMediaDir,
  stitchFilmMasterMp4,
  type FfmpegSpawnFn,
} from './filmMasterStitcher';
import {
  DEFAULT_FILM_COLOR_LOOK,
  VALID_FILM_COLOR_LOOKS,
} from './aiTimelineEditor';
import {
  createDefaultWhereStarlightFallsScenes,
  type FilmSceneBlockCard,
} from './northBarnStudioStore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

function makeTwoTestScenes(): FilmSceneBlockCard[] {
  return createDefaultWhereStarlightFallsScenes()
    .slice(0, 2)
    .map((sc, i) => ({
      ...sc,
      beatNumber: i + 1,
      startSec: i * 5,
      endSec: (i + 1) * 5,
    }));
}

test('path confinement and filename allowlists reject traversal and unsupported extensions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-path-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_demo_01');
    assert.equal(projDir, path.join(tmpDir, 'media', 'prj_demo_01'));

    assert.equal(assertSafeVideoFileName('beat-01-16x9.mp4'), 'beat-01-16x9.mp4');
    assert.equal(assertSafeVideoFileName('beat-01-9x16.webm'), 'beat-01-9x16.webm');
    assert.equal(assertSafeMasterFileName('master-16x9.mp4'), 'master-16x9.mp4');
    assert.equal(assertSafeMasterFileName('master-9x16.mp4'), 'master-9x16.mp4');

    for (const bad of ['../secret.mp4', 'sub/clip.mp4', 'a\\b.mp4', 'clip.exe', 'clip.sh']) {
      assert.throws(() => assertSafeVideoFileName(bad), FilmStitchError);
    }
    assert.throws(() => assertSafeMasterFileName('other.mp4'), FilmStitchError);
    assert.throws(
      () => assertConfinedProjectPath(projDir, '../escape.mp4'),
      FilmStitchError
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildFfmpegStitchArgs produces explicit safe argument arrays with Ruskin <= 0.84 luma cap', () => {
  for (const look of VALID_FILM_COLOR_LOOKS) {
    const filter = buildRuskinSafeColorFilter(look);
    assert.ok(
      filter.includes(`lut=y='min(val,${RUSKIN_LUMA_MAX_8BIT})'`),
      `Color filter for "${look}" must enforce Ruskin luminance cap <= 0.84 (${RUSKIN_LUMA_MAX_8BIT})`
    );
  }

  const args16 = buildFfmpegStitchArgs({
    clips: [
      { beatNumber: 1, title: 'Beat 1', absPath: '/tmp/a.mp4', durationSec: 5 },
      { beatNumber: 2, title: 'Beat 2', absPath: '/tmp/b.webm', durationSec: 6 },
    ],
    aspect: '16:9',
    colorLook: DEFAULT_FILM_COLOR_LOOK,
    audioAbsPath: '/tmp/song.mp3',
    outputAbsPath: '/tmp/master-16x9.mp4',
  });
  assert.ok(args16.includes('1920:1080') || args16.some((a) => a.includes('scale=1920:1080')));
  assert.ok(args16.includes('/tmp/song.mp3'));
  assert.ok(args16.includes('aac'));
  assert.equal(args16[args16.length - 1], '/tmp/master-16x9.mp4');

  const args9 = buildFfmpegStitchArgs({
    clips: [
      { beatNumber: 1, title: 'Beat 1', absPath: '/tmp/a.mp4', durationSec: 5 },
    ],
    aspect: '9:16',
    colorLook: VALID_FILM_COLOR_LOOKS[1],
    audioAbsPath: null,
    outputAbsPath: '/tmp/master-9x16.mp4',
  });
  assert.ok(args9.some((a) => a.includes('scale=1080:1920')));
  assert.ok(args9.includes('-an'));
});

test('stitchFilmMasterMp4 fails closed (422) when timeline clips are missing on disk — never invents stubs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-missing-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const scenes = makeTwoTestScenes();

    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_missing_clips',
          aspect: '16:9',
          scenes,
          colorLook: DEFAULT_FILM_COLOR_LOOK,
        }),
      (err: unknown) =>
        err instanceof FilmStitchError &&
        err.statusCode === 422 &&
        Array.isArray(err.missingBeats) &&
        err.missingBeats.length === 2 &&
        err.message.includes('never invents stub videos')
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('stitchFilmMasterMp4 fails closed (503) when ffmpeg is missing and enforces shell: false', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-noffmpeg-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_no_ffmpeg');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('fake-mp4-bytes'));
    fs.writeFileSync(path.join(projDir, 'beat-02-16x9.mp4'), Buffer.from('fake-mp4-bytes'));

    let capturedShell: unknown = undefined;
    let capturedArgs: readonly string[] = [];

    const missingFfmpegSpawn: FfmpegSpawnFn = (_cmd, args, opts) => {
      capturedShell = opts.shell;
      capturedArgs = args;
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => {
        const err = new Error('spawn ffmpeg ENOENT') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        emitter.emit('error', err);
      });
      return emitter;
    };

    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_no_ffmpeg',
          aspect: '16:9',
          scenes: makeTwoTestScenes(),
          colorLook: DEFAULT_FILM_COLOR_LOOK,
          spawnFn: missingFfmpegSpawn,
        }),
      (err: unknown) =>
        err instanceof FilmStitchError &&
        err.statusCode === 503 &&
        err.message.includes('Local FFmpeg is not installed')
    );

    assert.equal(capturedShell, false, 'FFmpeg must be spawned with shell: false');
    assert.ok(Array.isArray(capturedArgs) && capturedArgs.length > 5);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('stitchFilmMasterMp4 succeeds atomically with confined output path when ffmpeg writes valid output', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-ok-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_ok_stitch');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'beat-01-9x16.webm'), Buffer.from('clip1'));
    fs.writeFileSync(path.join(projDir, 'beat-02-9x16.webm'), Buffer.from('clip2'));

    const mockSuccessSpawn: FfmpegSpawnFn = (_cmd, args, opts) => {
      assert.equal(opts.shell, false);
      const outPath = args[args.length - 1]!;
      assert.ok(
        path.resolve(outPath).startsWith(path.resolve(projDir) + path.sep),
        'Temp output path must be confined inside project media directory'
      );
      fs.writeFileSync(outPath, Buffer.from('STITCHED-MP4-CONTENT'));
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => emitter.emit('close', 0));
      return emitter;
    };

    const receipt = await stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_ok_stitch',
      aspect: '9:16',
      scenes: makeTwoTestScenes(),
      colorLook: VALID_FILM_COLOR_LOOKS[2],
      spawnFn: mockSuccessSpawn,
    });

    assert.equal(receipt.aspect, '9:16');
    assert.equal(receipt.fileName, 'master-9x16.mp4');
    assert.equal(receipt.clipCount, 2);
    assert.equal(receipt.sizeBytes, Buffer.byteLength('STITCHED-MP4-CONTENT'));
    assert.ok(fs.existsSync(path.join(projDir, 'master-9x16.mp4')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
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
  timeoutMs = 20000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Server exited prematurely (${child.exitCode})`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/hub/sqlite-status`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for server');
}

test('HTTP routes: /api/jarvis/edit-timeline (Propose-then-Apply), /api/film/:projectId/stitch-master (422), and Range 206 master streaming', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-http-'));
  const dbPath = path.join(tmpDir, 'northbarn-hub.db');
  const distDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html></html>');
  const emptyEnvPath = path.join(tmpDir, '.env.empty');
  fs.writeFileSync(emptyEnvPath, '');

  const port = await getFreePort();
  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    shell: false,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      NORTHBARN_DB_PATH: dbPath,
      NORTHBARN_DIST_DIR: distDir,
      DOTENV_CONFIG_PATH: emptyEnvPath,
    },
  });

  try {
    await waitForServerReady(port, child);
    const baseUrl = `http://127.0.0.1:${port}`;
    const scenes = makeTwoTestScenes();

    // 1. POST /api/jarvis/edit-timeline proposes without mutating SQLite
    const editRes = await fetch(`${baseUrl}/api/jarvis/edit-timeline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        direction: 'Use Take 2 on clip 1',
        scenes,
        durationSec: 10,
        bpm: 120,
      }),
    });
    assert.equal(editRes.status, 200);
    const editData = (await editRes.json()) as {
      ok: boolean;
      proposal: { headline: string; afterScenes: FilmSceneBlockCard[] };
    };
    assert.equal(editData.ok, true);
    assert.equal(editData.proposal.afterScenes[0]?.activeTakeId, 'take-2');

    // 2. POST /api/film/:projectId/stitch-master fails closed (422) when clips are missing
    const stitchRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/stitch-master`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aspect: '16:9',
          scenes,
          colorLook: DEFAULT_FILM_COLOR_LOOK,
        }),
      }
    );
    assert.equal(stitchRes.status, 422);

    // 3. GET /api/film/:projectId/master/master-16x9.mp4 supports HTTP Range 206
    const projDir = resolveProjectMediaDir(dbPath, 'prj_http_demo');
    fs.mkdirSync(projDir, { recursive: true });
    const samplePayload = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    fs.writeFileSync(path.join(projDir, 'master-16x9.mp4'), samplePayload);

    const rangeRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/master/master-16x9.mp4`,
      {
        headers: { Range: 'bytes=4-13' },
      }
    );
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(
      rangeRes.headers.get('content-range'),
      `bytes 4-13/${samplePayload.length}`
    );
    assert.equal(await rangeRes.text(), '456789ABCD');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
