import assert from 'node:assert/strict';
import {
  execFileSync,
  spawn,
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import {
  CLIP_STAT_CONCURRENCY_LIMIT,
  DEFAULT_MAX_CONCURRENT_STITCHES,
  DEFAULT_MAX_FFMPEG_THREADS,
  FilmStitchConcurrencyLimiter,
  FilmStitchError,
  MASTER_SIDECAR_RECEIPT_SCHEMA,
  MAX_CAPTION_UPLOAD_BYTES,
  MAX_STITCH_CLIP_DURATION_SEC,
  MAX_STITCH_TOTAL_DURATION_SEC,
  RUSKIN_LUMA_MAX_8BIT,
  assertConfinedProjectPath,
  assertSafeCaptionFileName,
  assertSafeMasterFileName,
  assertSafeVideoFileName,
  buildFfmpegStitchArgs,
  buildRuskinSafeColorFilter,
  getMasterReceiptFileNameForAspect,
  inspectStitchedMasters,
  pipeMasterVideoStream,
  resolveDefaultFfmpegThreads,
  resolveProjectMediaDir,
  resolveStitchedMasterOrCaptionFilePath,
  resolveTimelineClipFiles,
  saveMasterCaptionVtt,
  stitchFilmMasterMp4,
  validateWebVttBytes,
  type FfmpegSpawnFn,
  type MasterVideoWritableResponse,
} from './filmMasterStitcher';
import { DomainValidationError } from './studioValidators';
import { withDestinationWriteLock } from './projectMediaStore';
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
  assert.ok(
    args16.some((a) => a.includes('tpad=stop_mode=clone:stop_duration=5,trim=duration=5')),
    'FFmpeg filter must tpad+trim each clip to exact beat duration so extended beats never desync audio cuts'
  );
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

    // Aspect-aware take resolution: 9:16 stitch prefers native 9:16 clip over a 16:9 active take
    fs.writeFileSync(path.join(projDir, 'take1-wide.mp4'), Buffer.from('wide16x9'));
    let chosenBeat1Input = '';
    const captureInputsSpawn: FfmpegSpawnFn = (_cmd, args, _opts) => {
      const firstInputIdx = args.indexOf('-i');
      chosenBeat1Input = firstInputIdx >= 0 ? (args[firstInputIdx + 1] ?? '') : '';
      const outPath = args[args.length - 1]!;
      fs.writeFileSync(outPath, Buffer.from('STITCHED-9X16-NATIVE'));
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => emitter.emit('close', 0));
      return emitter;
    };
    const scenesWith16x9Take = makeTwoTestScenes().map((sc, idx) =>
      idx === 0
        ? {
            ...sc,
            takes: [
              {
                id: 'take-1',
                label: 'Take 1',
                videoFileName: 'take1-wide.mp4',
                aspect: '16:9' as const,
              },
            ],
            activeTakeId: 'take-1',
          }
        : sc
    );
    await stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_ok_stitch',
      aspect: '9:16',
      scenes: scenesWith16x9Take,
      spawnFn: captureInputsSpawn,
    });
    assert.ok(
      chosenBeat1Input.endsWith('beat-01-9x16.webm'),
      `Expected 9:16 stitch to prefer native beat-01-9x16.webm over 16:9 take, got ${chosenBeat1Input}`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function hasLocalFfmpegAndFfprobe(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

test(
  'real local FFmpeg end-to-end stitch produces frame-accurate duration when a clip is extended past source length',
  { skip: !hasLocalFfmpegAndFfprobe() && 'ffmpeg/ffprobe not installed on host' },
  async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-real-ffmpeg-'));
    try {
      const dbPath = path.join(tmpDir, 'northbarn-hub.db');
      const projDir = resolveProjectMediaDir(dbPath, 'prj_real_ffmpeg');
      fs.mkdirSync(projDir, { recursive: true });

      // 1.2s source clips stitched across 2.5s + 1.5s = 4.0s beat timeline + 4.0s audio
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=c=white:s=320x180:r=24:d=1.2',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          path.join(projDir, 'beat-01-16x9.mp4'),
        ],
        { stdio: 'pipe' }
      );
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=c=navy:s=320x180:r=24:d=1.8',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          path.join(projDir, 'beat-02-16x9.mp4'),
        ],
        { stdio: 'pipe' }
      );
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=4.0',
          path.join(projDir, 'master.wav'),
        ],
        { stdio: 'pipe' }
      );

      const scenes = makeTwoTestScenes().map((sc, i) => ({
        ...sc,
        startSec: i === 0 ? 0 : 2.5,
        endSec: i === 0 ? 2.5 : 4.0,
      }));

      const receipt = await stitchFilmMasterMp4({
        dbPath,
        projectId: 'prj_real_ffmpeg',
        aspect: '16:9',
        scenes,
      });
      assert.equal(receipt.durationSec, 4);

      const probeJson = JSON.parse(
        execFileSync(
          'ffprobe',
          [
            '-v',
            'error',
            '-show_entries',
            'format=duration:stream=codec_name,width,height,nb_frames',
            '-of',
            'json',
            path.join(projDir, 'master-16x9.mp4'),
          ],
          { encoding: 'utf8' }
        )
      ) as {
        streams: Array<{
          codec_name: string;
          width?: number;
          height?: number;
          nb_frames?: string;
        }>;
        format: { duration: string };
      };

      const vStream = probeJson.streams.find((s) => s.codec_name === 'h264');
      const aStream = probeJson.streams.find((s) => s.codec_name === 'aac');
      assert.ok(vStream, 'Expected H.264 video stream');
      assert.ok(aStream, 'Expected AAC audio stream');
      assert.equal(vStream.width, 1920);
      assert.equal(vStream.height, 1080);
      assert.equal(Number(vStream.nb_frames), 96, 'Expected exact 96 frames (4.0s @ 24fps)');
      assert.ok(
        Math.abs(Number(probeJson.format.duration) - 4.0) < 0.1,
        `Expected 4.0s output duration, got ${probeJson.format.duration}`
      );
    } finally {
      fs.rmSync(tmpDir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    }
  }
);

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

    // 1b. POST /api/jarvis/edit-timeline fails closed (400) on unknown ops, invalid set_color_look, and malformed scenes
    const badOpsRes = await fetch(`${baseUrl}/api/jarvis/edit-timeline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenes,
        ops: [{ op: 'nonexistent_op' }],
      }),
    });
    assert.equal(badOpsRes.status, 400);

    const badColorOpRes = await fetch(`${baseUrl}/api/jarvis/edit-timeline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenes,
        ops: [{ op: 'set_color_look', colorLook: 'Unknown Neon Look' }],
      }),
    });
    assert.equal(badColorOpRes.status, 400);

    const badScenesRes = await fetch(`${baseUrl}/api/jarvis/edit-timeline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        direction: 'Split clip 1',
        scenes: [{ id: 'broken' }],
      }),
    });
    assert.equal(badScenesRes.status, 400);

    // 1c. POST /api/jarvis/edit-timeline fails closed (400, field="direction") on unrecognized directions and unknown color grades
    const unsupportedDirectionRes = await fetch(
      `${baseUrl}/api/jarvis/edit-timeline`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction: 'Add a crossfade between clip 2 and clip 3',
          scenes,
          durationSec: 10,
          bpm: 120,
        }),
      }
    );
    assert.equal(unsupportedDirectionRes.status, 400);
    const unsupportedDirectionBody = (await unsupportedDirectionRes.json()) as {
      error: string;
      field: string;
    };
    assert.equal(unsupportedDirectionBody.field, 'direction');
    assert.equal(typeof unsupportedDirectionBody.error, 'string');
    assert.ok(unsupportedDirectionBody.error.length > 0);

    const unknownColorDirectionRes = await fetch(
      `${baseUrl}/api/jarvis/edit-timeline`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction: 'Set color grade to Warm Sepia',
          scenes,
          durationSec: 10,
          bpm: 120,
        }),
      }
    );
    assert.equal(unknownColorDirectionRes.status, 400);
    const unknownColorDirectionBody =
      (await unknownColorDirectionRes.json()) as {
        error: string;
        field: string;
        allowedValues?: readonly string[];
      };
    assert.equal(unknownColorDirectionBody.field, 'direction');
    assert.equal(typeof unknownColorDirectionBody.error, 'string');
    assert.deepEqual(
      unknownColorDirectionBody.allowedValues,
      VALID_FILM_COLOR_LOOKS
    );

    // 1d. Explicit pacing directions and explicit ops ("Auto-Edit Song to Beat") continue returning 200
    const explicitPacingRes = await fetch(
      `${baseUrl}/api/jarvis/edit-timeline`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction: 'Cut faster when the drums hit',
          scenes,
          durationSec: 10,
          bpm: 120,
        }),
      }
    );
    assert.equal(explicitPacingRes.status, 200);
    const explicitPacingData = (await explicitPacingRes.json()) as {
      ok: boolean;
      proposal: { ops: Array<{ op: string }> };
    };
    assert.equal(explicitPacingData.ok, true);
    assert.equal(explicitPacingData.proposal.ops[0]?.op, 'pace_to_song_energy');

    const explicitAutoEditRes = await fetch(
      `${baseUrl}/api/jarvis/edit-timeline`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenes,
          durationSec: 10,
          bpm: 120,
          ops: [{ op: 'pace_to_song_energy', intensity: 'balanced' }],
        }),
      }
    );
    assert.equal(explicitAutoEditRes.status, 200);
    const explicitAutoEditData = (await explicitAutoEditRes.json()) as {
      ok: boolean;
      proposal: { ops: Array<{ op: string }> };
    };
    assert.equal(explicitAutoEditData.ok, true);
    assert.equal(
      explicitAutoEditData.proposal.ops[0]?.op,
      'pace_to_song_energy'
    );

    // 2. POST /api/film/:projectId/stitch-master fails closed (400 on unknown colorLook, 422 when clips are missing)
    const badStitchColorRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/stitch-master`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aspect: '16:9',
          scenes,
          colorLook: 'Unknown Neon Look',
        }),
      }
    );
    assert.equal(badStitchColorRes.status, 400);

    const badStitchNonStringColorRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/stitch-master`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aspect: '16:9',
          scenes,
          colorLook: 12345,
        }),
      }
    );
    assert.equal(badStitchNonStringColorRes.status, 400);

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

    // 2b. POST /api/film/:projectId/stitch-master rejects oversized clip (86400s) and total > 900s with 400
    const oversizedClipRes = await fetch(
      `${baseUrl}/api/film/prj_dos_verify/stitch-master`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aspect: '16:9',
          scenes: [
            {
              id: 'clip-1',
              title: 'Clip 1',
              beatNumber: 1,
              startSec: 0,
              endSec: 86400,
            },
          ],
        }),
      }
    );
    assert.equal(oversizedClipRes.status, 400);

    const oversizedTotalRes = await fetch(
      `${baseUrl}/api/film/prj_dos_verify/stitch-master`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aspect: '16:9',
          scenes: Array.from({ length: 16 }, (_, idx) => ({
            id: `clip-${idx + 1}`,
            title: `Clip ${idx + 1}`,
            beatNumber: idx + 1,
            startSec: idx * 60,
            endSec: (idx + 1) * 60,
          })),
        }),
      }
    );
    assert.equal(oversizedTotalRes.status, 400);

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

    // 4. WebVTT captions: missing returns 404, invalid returns 400, unsupported MIME returns 415, valid persists & serves text/vtt + nosniff
    const missingVttRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/master/master-captions.vtt`
    );
    assert.equal(missingVttRes.status, 404);

    const badMimeRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/captions?aspect=shared`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHi\n' }),
      }
    );
    assert.equal(badMimeRes.status, 415);

    const badHeaderRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/captions?aspect=shared`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/vtt; charset=utf-8' },
        body: 'NOT_A_VTT_HEADER\n00:00:00.000 --> 00:00:02.000\nHello\n',
      }
    );
    assert.equal(badHeaderRes.status, 400);

    const sampleVtt =
      'WEBVTT\n\n00:00:00.000 --> 00:00:04.000\n[Music swells over starlight clearing]\n';
    const uploadVttRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/captions?aspect=shared`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/vtt; charset=utf-8' },
        body: sampleVtt,
      }
    );
    assert.equal(uploadVttRes.status, 200);
    const uploadVttJson = (await uploadVttRes.json()) as {
      ok: boolean;
      caption: { fileName: string; url: string };
      master16x9: { caption: { fileName: string; url: string } | null } | null;
    };
    assert.equal(uploadVttJson.ok, true);
    assert.equal(uploadVttJson.caption.fileName, 'master-captions.vtt');
    assert.equal(
      uploadVttJson.caption.url,
      '/api/film/prj_http_demo/master/master-captions.vtt'
    );
    assert.equal(
      uploadVttJson.master16x9?.caption?.url,
      '/api/film/prj_http_demo/master/master-captions.vtt'
    );

    const servedVttRes = await fetch(
      `${baseUrl}/api/film/prj_http_demo/master/master-captions.vtt`
    );
    assert.equal(servedVttRes.status, 200);
    assert.equal(
      servedVttRes.headers.get('content-type')?.toLowerCase(),
      'text/vtt; charset=utf-8'
    );
    assert.equal(servedVttRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await servedVttRes.text(), sampleVtt);

    const mastersRes = await fetch(`${baseUrl}/api/film/prj_http_demo/masters`);
    assert.equal(mastersRes.status, 200);
    const mastersJson = (await mastersRes.json()) as {
      ok: boolean;
      master16x9: { caption: { fileName: string } | null } | null;
      captions: { shared: { fileName: string } | null };
    };
    assert.equal(mastersJson.ok, true);
    assert.equal(mastersJson.captions.shared?.fileName, 'master-captions.vtt');
    assert.equal(
      mastersJson.master16x9?.caption?.fileName,
      'master-captions.vtt'
    );
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // already exited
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
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('buildFfmpegStitchArgs appends bounded -threads before outputAbsPath and keeps outputAbsPath last', () => {
  assert.equal(resolveDefaultFfmpegThreads(1), 1);
  assert.equal(resolveDefaultFfmpegThreads(2), 1);
  assert.equal(resolveDefaultFfmpegThreads(4), 1);
  assert.equal(resolveDefaultFfmpegThreads(8), 3);
  assert.equal(resolveDefaultFfmpegThreads(32), DEFAULT_MAX_FFMPEG_THREADS);

  const defaultArgs = buildFfmpegStitchArgs({
    clips: [
      { beatNumber: 1, title: 'Beat 1', absPath: '/tmp/a.mp4', durationSec: 5 },
    ],
    aspect: '16:9',
    colorLook: DEFAULT_FILM_COLOR_LOOK,
    audioAbsPath: null,
    outputAbsPath: '/tmp/master-16x9.mp4',
  });
  const defaultThreadsIdx = defaultArgs.indexOf('-threads');
  assert.ok(defaultThreadsIdx >= 0, 'Expected -threads flag in FFmpeg args');
  assert.equal(
    defaultArgs[defaultThreadsIdx + 1],
    String(resolveDefaultFfmpegThreads())
  );
  assert.equal(
    defaultArgs[defaultArgs.length - 1],
    '/tmp/master-16x9.mp4',
    'outputAbsPath must remain the final FFmpeg argument'
  );
  assert.equal(
    defaultThreadsIdx,
    defaultArgs.length - 3,
    '-threads <n> must appear immediately before outputAbsPath'
  );

  const explicitArgs = buildFfmpegStitchArgs({
    clips: [
      { beatNumber: 1, title: 'Beat 1', absPath: '/tmp/a.mp4', durationSec: 5 },
    ],
    aspect: '9:16',
    colorLook: DEFAULT_FILM_COLOR_LOOK,
    audioAbsPath: null,
    outputAbsPath: '/tmp/master-9x16.mp4',
    threads: 3,
  });
  const explicitThreadsIdx = explicitArgs.indexOf('-threads');
  assert.equal(explicitArgs[explicitThreadsIdx + 1], '3');
  assert.equal(explicitArgs[explicitArgs.length - 1], '/tmp/master-9x16.mp4');

  const fallbackArgs = buildFfmpegStitchArgs({
    clips: [
      { beatNumber: 1, title: 'Beat 1', absPath: '/tmp/a.mp4', durationSec: 5 },
    ],
    aspect: '16:9',
    colorLook: DEFAULT_FILM_COLOR_LOOK,
    audioAbsPath: null,
    outputAbsPath: '/tmp/master-fallback.mp4',
    threads: 0,
  });
  const fallbackThreadsIdx = fallbackArgs.indexOf('-threads');
  assert.equal(
    fallbackArgs[fallbackThreadsIdx + 1],
    String(resolveDefaultFfmpegThreads())
  );
  assert.equal(fallbackArgs[fallbackArgs.length - 1], '/tmp/master-fallback.mp4');
});

test('stitchFilmMasterMp4 enforces bounded concurrency cap with FIFO queuing', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-cap-'));
  const pendingJobs: Array<{ projectTag: string; finish: () => void }> = [];
  const promises: Array<Promise<unknown>> = [];
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const scenes = makeTwoTestScenes();
    for (let i = 1; i <= 4; i += 1) {
      const projDir = resolveProjectMediaDir(dbPath, `prj_cap_${i}`);
      fs.mkdirSync(projDir, { recursive: true });
      fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('c1'));
      fs.writeFileSync(path.join(projDir, 'beat-02-16x9.mp4'), Buffer.from('c2'));
    }

    assert.equal(DEFAULT_MAX_CONCURRENT_STITCHES, 2);
    const limiter = new FilmStitchConcurrencyLimiter(2, 4);

    let activeSpawns = 0;
    let peakActiveSpawns = 0;
    const startOrder: string[] = [];

    const makeSpawnForProject = (projectTag: string): FfmpegSpawnFn => {
      return (_cmd, args) => {
        activeSpawns += 1;
        peakActiveSpawns = Math.max(peakActiveSpawns, activeSpawns);
        startOrder.push(projectTag);

        const outPath = args[args.length - 1]!;
        const emitter = new EventEmitter() as ChildProcess;
        pendingJobs.push({
          projectTag,
          finish: () => {
            fs.writeFileSync(outPath, Buffer.from(`STITCHED-${projectTag}`));
            activeSpawns -= 1;
            emitter.emit('close', 0);
          },
        });
        return emitter;
      };
    };

    const waitUntil = async (predicate: () => boolean) => {
      const deadline = Date.now() + 3000;
      while (!predicate() && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.ok(predicate(), 'Timed out waiting for expected concurrency state');
    };

    // Enqueue jobs 1..4 deterministically across Windows NTFS / POSIX fs.stat threadpools
    for (const i of [1, 2, 3, 4]) {
      promises.push(
        stitchFilmMasterMp4({
          dbPath,
          projectId: `prj_cap_${i}`,
          aspect: '16:9',
          scenes,
          spawnFn: makeSpawnForProject(`job-${i}`),
          concurrencyLimiter: limiter,
        })
      );
      if (i <= 2) {
        await waitUntil(() => pendingJobs.length === i);
      } else {
        await waitUntil(() => limiter.getStats().queued === i - 2);
      }
    }

    assert.equal(activeSpawns, 2);
    assert.equal(peakActiveSpawns, 2);
    assert.deepEqual(startOrder, ['job-1', 'job-2']);

    // Finish job 1 -> job 3 should start next (FIFO)
    pendingJobs.shift()!.finish();
    await waitUntil(() => startOrder.length === 3 && limiter.getStats().queued === 1);
    assert.equal(peakActiveSpawns, 2);
    assert.deepEqual(startOrder, ['job-1', 'job-2', 'job-3']);

    // Finish job 2 -> job 4 should start next (FIFO)
    pendingJobs.shift()!.finish();
    await waitUntil(() => startOrder.length === 4 && limiter.getStats().queued === 0);
    assert.equal(peakActiveSpawns, 2);
    assert.deepEqual(startOrder, ['job-1', 'job-2', 'job-3', 'job-4']);

    // Finish remaining active jobs
    while (pendingJobs.length > 0) {
      pendingJobs.shift()!.finish();
    }

    const receipts = await Promise.all(promises);
    assert.equal(receipts.length, 4);
    assert.equal(peakActiveSpawns, 2);
    assert.deepEqual(limiter.getStats(), {
      active: 0,
      queued: 0,
      maxConcurrent: 2,
      maxQueued: 4,
    });
  } finally {
    while (pendingJobs.length > 0) {
      pendingJobs.shift()!.finish();
    }
    await Promise.allSettled(promises);
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('stitchFilmMasterMp4 rejects queue overflow with FilmStitchError (429)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-overflow-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_overflow');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('c1'));
    fs.writeFileSync(path.join(projDir, 'beat-02-16x9.mp4'), Buffer.from('c2'));
    const scenes = makeTwoTestScenes();

    // 2 active + 1 queued = 3 accepted; 4th must reject with 429
    const limiter = new FilmStitchConcurrencyLimiter(2, 1);
    const finishers: Array<() => void> = [];

    const gatedSpawn: FfmpegSpawnFn = (_cmd, args) => {
      const outPath = args[args.length - 1]!;
      const emitter = new EventEmitter() as ChildProcess;
      finishers.push(() => {
        fs.writeFileSync(outPath, Buffer.from('OVERFLOW-OK'));
        emitter.emit('close', 0);
      });
      return emitter;
    };

    const job1 = stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_overflow',
      aspect: '16:9',
      scenes,
      spawnFn: gatedSpawn,
      concurrencyLimiter: limiter,
    });
    const job2 = stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_overflow',
      aspect: '16:9',
      scenes,
      spawnFn: gatedSpawn,
      concurrencyLimiter: limiter,
    });
    const job3Queued = stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_overflow',
      aspect: '16:9',
      scenes,
      spawnFn: gatedSpawn,
      concurrencyLimiter: limiter,
    });

    const deadline = Date.now() + 3000;
    while (
      (finishers.length < 2 || limiter.getStats().queued < 1) &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(limiter.getStats().active, 2);
    assert.equal(limiter.getStats().queued, 1);

    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_overflow',
          aspect: '16:9',
          scenes,
          spawnFn: gatedSpawn,
          concurrencyLimiter: limiter,
        }),
      (err: unknown) =>
        err instanceof FilmStitchError &&
        (err.statusCode === 429 || err.statusCode === 503)
    );

    // Release active jobs so the queued 3rd job can run and finish cleanly
    finishers.shift()!();
    finishers.shift()!();
    const waitThirdDeadline = Date.now() + 3000;
    while (finishers.length < 1 && Date.now() < waitThirdDeadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    finishers.shift()!();

    const results = await Promise.all([job1, job2, job3Queued]);
    assert.equal(results.length, 3);
    assert.equal(limiter.getStats().active, 0);
    assert.equal(limiter.getStats().queued, 0);
  } finally {
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('stitchFilmMasterMp4 always releases concurrency slot on ENOENT, non-zero exit, sync throw, and timeout', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-release-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_release');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('c1'));
    fs.writeFileSync(path.join(projDir, 'beat-02-16x9.mp4'), Buffer.from('c2'));
    const scenes = makeTwoTestScenes();

    // Capacity 1 with queue 0 so any leaked slot would immediately reject the next call with 429
    const limiter = new FilmStitchConcurrencyLimiter(1, 0);

    // 1. ENOENT error event
    const enoentSpawn: FfmpegSpawnFn = () => {
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => {
        const err = new Error('ENOENT') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        emitter.emit('error', err);
      });
      return emitter;
    };
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_release',
          aspect: '16:9',
          scenes,
          spawnFn: enoentSpawn,
          concurrencyLimiter: limiter,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 503
    );
    assert.equal(limiter.getStats().active, 0);

    // 2. Non-zero exit code
    const nonZeroSpawn: FfmpegSpawnFn = (_cmd, args) => {
      const outPath = args[args.length - 1]!;
      fs.writeFileSync(outPath, Buffer.from('partial-bad-file'));
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => emitter.emit('close', 1));
      return emitter;
    };
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_release',
          aspect: '16:9',
          scenes,
          spawnFn: nonZeroSpawn,
          concurrencyLimiter: limiter,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 500
    );
    assert.equal(limiter.getStats().active, 0);

    // 3. Synchronous spawn throw
    const syncThrowSpawn: FfmpegSpawnFn = () => {
      throw new Error('spawn failed synchronously');
    };
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_release',
          aspect: '16:9',
          scenes,
          spawnFn: syncThrowSpawn,
          concurrencyLimiter: limiter,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 500
    );
    assert.equal(limiter.getStats().active, 0);

    // 4. Timeout (504)
    let killed = false;
    const hangingSpawn: FfmpegSpawnFn = () => {
      const emitter = new EventEmitter() as ChildProcess;
      emitter.kill = () => {
        killed = true;
        return true;
      };
      return emitter;
    };
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_release',
          aspect: '16:9',
          scenes,
          timeoutMs: 30,
          spawnFn: hangingSpawn,
          concurrencyLimiter: limiter,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 504
    );
    assert.equal(killed, true);
    assert.equal(limiter.getStats().active, 0);

    // 5. Subsequent stitch succeeds cleanly using the released slot, with no leftover tmp files
    const okSpawn: FfmpegSpawnFn = (_cmd, args) => {
      const outPath = args[args.length - 1]!;
      fs.writeFileSync(outPath, Buffer.from('RECOVERED-MASTER'));
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => emitter.emit('close', 0));
      return emitter;
    };
    const receipt = await stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_release',
      aspect: '16:9',
      scenes,
      spawnFn: okSpawn,
      concurrencyLimiter: limiter,
    });
    assert.equal(receipt.fileName, 'master-16x9.mp4');
    assert.equal(limiter.getStats().active, 0);
    const remainingTmp = fs
      .readdirSync(projDir)
      .filter((f) => f.includes('.tmp.mp4'));
    assert.deepEqual(remainingTmp, []);
  } finally {
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('stitchFilmMasterMp4 serializes master output renames via withDestinationWriteLock without blocking FFmpeg transcode', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-lock-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_rename_lock');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('c1'));
    fs.writeFileSync(path.join(projDir, 'beat-02-16x9.mp4'), Buffer.from('c2'));
    const scenes = makeTwoTestScenes();
    const finalOutputPath = path.join(projDir, 'master-16x9.mp4');
    fs.writeFileSync(finalOutputPath, Buffer.from('PRIOR-MASTER'));

    // Hold destination write lock externally before starting stitch
    let releaseExternalLock!: () => void;
    let externalLockAcquired = false;
    const externalLockPromise = withDestinationWriteLock(
      finalOutputPath,
      async () => {
        externalLockAcquired = true;
        await new Promise<void>((resolve) => {
          releaseExternalLock = resolve;
        });
      }
    );

    const waitLockDeadline = Date.now() + 2000;
    while (!externalLockAcquired && Date.now() < waitLockDeadline) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(externalLockAcquired, true);

    let ffmpegCompleted = false;
    let stitchResolved = false;
    const limiter = new FilmStitchConcurrencyLimiter(2, 4);

    const mockSpawn: FfmpegSpawnFn = (_cmd, args) => {
      const outPath = args[args.length - 1]!;
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => {
        fs.writeFileSync(outPath, Buffer.from('NEW-STITCHED-MASTER'));
        ffmpegCompleted = true;
        emitter.emit('close', 0);
      });
      return emitter;
    };

    const stitchPromise = stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_rename_lock',
      aspect: '16:9',
      scenes,
      spawnFn: mockSpawn,
      concurrencyLimiter: limiter,
    }).then((res) => {
      stitchResolved = true;
      return res;
    });

    // FFmpeg must run and complete even while withDestinationWriteLock is held
    const waitFfmpegDeadline = Date.now() + 2000;
    while (!ffmpegCompleted && Date.now() < waitFfmpegDeadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(
      ffmpegCompleted,
      true,
      'FFmpeg transcode must not block on withDestinationWriteLock'
    );

    // Give microtasks/fs.stat a moment; rename must still wait for the external lock
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(
      stitchResolved,
      false,
      'Master rename must wait while withDestinationWriteLock is held'
    );
    assert.equal(fs.readFileSync(finalOutputPath, 'utf8'), 'PRIOR-MASTER');

    // Release external lock -> rename completes
    releaseExternalLock();
    await externalLockPromise;
    const receipt = await stitchPromise;
    assert.equal(receipt.fileName, 'master-16x9.mp4');
    assert.equal(
      fs.readFileSync(finalOutputPath, 'utf8'),
      'NEW-STITCHED-MASTER'
    );

    // Overlapping same-aspect stitches serialize cleanly without leaving tmp files
    const makePayloadSpawn = (payload: string): FfmpegSpawnFn => (_cmd, args) => {
      const outPath = args[args.length - 1]!;
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => {
        fs.writeFileSync(outPath, Buffer.from(payload));
        emitter.emit('close', 0);
      });
      return emitter;
    };

    const [r1, r2] = await Promise.all([
      stitchFilmMasterMp4({
        dbPath,
        projectId: 'prj_rename_lock',
        aspect: '16:9',
        scenes,
        spawnFn: makePayloadSpawn('CONCURRENT-MASTER-A'),
        concurrencyLimiter: limiter,
      }),
      stitchFilmMasterMp4({
        dbPath,
        projectId: 'prj_rename_lock',
        aspect: '16:9',
        scenes,
        spawnFn: makePayloadSpawn('CONCURRENT-MASTER-B'),
        concurrencyLimiter: limiter,
      }),
    ]);

    assert.equal(r1.fileName, 'master-16x9.mp4');
    assert.equal(r2.fileName, 'master-16x9.mp4');
    const finalContent = fs.readFileSync(finalOutputPath, 'utf8');
    assert.ok(
      finalContent === 'CONCURRENT-MASTER-A' ||
        finalContent === 'CONCURRENT-MASTER-B',
      `Expected intact final master content, got: ${finalContent}`
    );
    const remainingTmp = fs
      .readdirSync(projDir)
      .filter((f) => f.includes('.tmp.mp4'));
    assert.deepEqual(remainingTmp, []);
  } finally {
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('buildFfmpegStitchArgs enforces per-clip and total duration caps (400)', () => {
  assert.equal(MAX_STITCH_CLIP_DURATION_SEC, 60);
  assert.equal(MAX_STITCH_TOTAL_DURATION_SEC, 900);

  const sampleClipPath = path.join(os.tmpdir(), 'clip.mp4');
  const sampleOutPath = path.join(os.tmpdir(), 'master-16x9.mp4');

  // Oversized single clip (86400s)
  assert.throws(
    () =>
      buildFfmpegStitchArgs({
        clips: [
          {
            beatNumber: 1,
            title: 'Oversized',
            absPath: sampleClipPath,
            durationSec: 86400,
          },
        ],
        aspect: '16:9',
        colorLook: DEFAULT_FILM_COLOR_LOOK,
        audioAbsPath: null,
        outputAbsPath: sampleOutPath,
      }),
    (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
  );

  // Invalid non-positive / non-finite clip durations
  for (const badDuration of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () =>
        buildFfmpegStitchArgs({
          clips: [
            {
              beatNumber: 1,
              title: 'Invalid',
              absPath: sampleClipPath,
              durationSec: badDuration,
            },
          ],
          aspect: '16:9',
          colorLook: DEFAULT_FILM_COLOR_LOOK,
          audioAbsPath: null,
          outputAbsPath: sampleOutPath,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );
  }

  // Total duration > 900s (16 clips x 60s = 960s)
  assert.throws(
    () =>
      buildFfmpegStitchArgs({
        clips: Array.from({ length: 16 }, (_, idx) => ({
          beatNumber: idx + 1,
          title: `Beat ${idx + 1}`,
          absPath: sampleClipPath,
          durationSec: 60,
        })),
        aspect: '16:9',
        colorLook: DEFAULT_FILM_COLOR_LOOK,
        audioAbsPath: null,
        outputAbsPath: sampleOutPath,
      }),
    (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
  );

  // Floor-inflated total > 900s (15 x 59.5s + 10 x 0.5s => 902.5s after 1.0s floor)
  assert.throws(
    () =>
      buildFfmpegStitchArgs({
        clips: [
          ...Array.from({ length: 15 }, (_, idx) => ({
            beatNumber: idx + 1,
            title: `Beat ${idx + 1}`,
            absPath: sampleClipPath,
            durationSec: 59.5,
          })),
          ...Array.from({ length: 10 }, (_, idx) => ({
            beatNumber: 16 + idx,
            title: `Short ${idx + 1}`,
            absPath: sampleClipPath,
            durationSec: 0.5,
          })),
        ],
        aspect: '16:9',
        colorLook: DEFAULT_FILM_COLOR_LOOK,
        audioAbsPath: null,
        outputAbsPath: sampleOutPath,
      }),
    (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
  );

  // Valid boundary: 15 clips x 60s = 900s succeeds
  const validArgs = buildFfmpegStitchArgs({
    clips: Array.from({ length: 15 }, (_, idx) => ({
      beatNumber: idx + 1,
      title: `Beat ${idx + 1}`,
      absPath: sampleClipPath,
      durationSec: 60,
    })),
    aspect: '16:9',
    colorLook: DEFAULT_FILM_COLOR_LOOK,
    audioAbsPath: null,
    outputAbsPath: sampleOutPath,
  });
  assert.equal(validArgs[validArgs.length - 1], sampleOutPath);
});

test('stitchFilmMasterMp4 rejects oversized clips, total > 900s, and negative startSec with 400 without spawning ffmpeg', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-caps-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const template = makeTwoTestScenes()[0]!;
    const makeScene = (
      beatNumber: number,
      startSec: number,
      endSec: number
    ): FilmSceneBlockCard => ({
      ...template,
      id: `cap-clip-${beatNumber}`,
      title: `Cap Clip ${beatNumber}`,
      beatNumber,
      startSec,
      endSec,
    });

    let spawnCount = 0;
    const failIfSpawned: FfmpegSpawnFn = () => {
      spawnCount += 1;
      throw new Error('FFmpeg must not be spawned for invalid duration timelines');
    };

    // 1. Single oversized clip (86400s) -> 400 before file resolution or spawn
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_cap_dos',
          aspect: '16:9',
          scenes: [makeScene(1, 0, 86400)],
          spawnFn: failIfSpawned,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );

    // 2. Total duration > 900s (16 x 60s = 960s) -> 400 before file resolution or spawn
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_cap_dos',
          aspect: '16:9',
          scenes: Array.from({ length: 16 }, (_, idx) =>
            makeScene(idx + 1, idx * 60, (idx + 1) * 60)
          ),
          spawnFn: failIfSpawned,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );

    // 3. Floor-inflated total > 900s (15 x 59.5s + 10 x 0.5s => 902.5s) -> 400
    const floorScenes: FilmSceneBlockCard[] = [];
    let cursor = 0;
    for (let i = 0; i < 15; i += 1) {
      floorScenes.push(makeScene(i + 1, cursor, cursor + 59.5));
      cursor += 59.5;
    }
    for (let i = 0; i < 10; i += 1) {
      floorScenes.push(makeScene(16 + i, cursor, cursor + 0.5));
      cursor += 0.5;
    }
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_cap_dos',
          aspect: '16:9',
          scenes: floorScenes,
          spawnFn: failIfSpawned,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );

    // 4. Negative startSec -> 400 before file resolution or spawn
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_cap_dos',
          aspect: '16:9',
          scenes: [makeScene(1, -10, 5)],
          spawnFn: failIfSpawned,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );

    assert.equal(spawnCount, 0, 'FFmpeg must never be invoked on rejected timelines');

    // 5. Valid timeline at exact 60s clip boundary succeeds cleanly
    const projDir = resolveProjectMediaDir(dbPath, 'prj_cap_valid');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('valid-clip'));

    const okSpawn: FfmpegSpawnFn = (_cmd, args) => {
      const outPath = args[args.length - 1]!;
      fs.writeFileSync(outPath, Buffer.from('VALID-60S-MASTER'));
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => emitter.emit('close', 0));
      return emitter;
    };

    const receipt = await stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_cap_valid',
      aspect: '16:9',
      scenes: [makeScene(1, 0, MAX_STITCH_CLIP_DURATION_SEC)],
      spawnFn: okSpawn,
    });
    assert.equal(receipt.durationSec, MAX_STITCH_CLIP_DURATION_SEC);
    assert.equal(receipt.clipCount, 1);
  } finally {
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('WebVTT caption validation, path confinement, atomic save, and inspectStitchedMasters disk status', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-vtt-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');

    // Allowlist & traversal checks
    assert.equal(assertSafeCaptionFileName('master-captions.vtt'), 'master-captions.vtt');
    assert.equal(assertSafeCaptionFileName('master-16x9.vtt'), 'master-16x9.vtt');
    assert.equal(assertSafeCaptionFileName('master-9x16.vtt'), 'master-9x16.vtt');
    for (const bad of ['../evil.vtt', 'sub/master-captions.vtt', 'other.vtt', 'captions.srt']) {
      assert.throws(() => assertSafeCaptionFileName(bad), FilmStitchError);
    }

    // Content validation: empty, missing WEBVTT, invalid UTF-8, NUL byte, oversized
    assert.throws(
      () => validateWebVttBytes(Buffer.alloc(0)),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );
    assert.throws(
      () => validateWebVttBytes(Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nSRT not VTT\n')),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );
    assert.throws(
      () => validateWebVttBytes(Buffer.from([0x57, 0x45, 0x42, 0x56, 0x54, 0x54, 0x0a, 0xff, 0xfe])),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );
    assert.throws(
      () => validateWebVttBytes(Buffer.from('WEBVTT\n\0bad')),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );
    const oversized = Buffer.concat([
      Buffer.from('WEBVTT\n\n'),
      Buffer.alloc(MAX_CAPTION_UPLOAD_BYTES, 0x41),
    ]);
    assert.throws(
      () => validateWebVttBytes(oversized),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 413
    );

    // Valid UTF-8 with BOM strips BOM cleanly
    const withBom = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nLantern glow.\n', 'utf8'),
    ]);
    assert.ok(validateWebVttBytes(withBom).startsWith('WEBVTT\n'));

    // Disk inspection with MP4s present and NO captions reports honest null
    const projDir = resolveProjectMediaDir(dbPath, 'prj_vtt_test');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'master-16x9.mp4'), Buffer.from('mp4-16x9'));
    fs.writeFileSync(path.join(projDir, 'master-9x16.mp4'), Buffer.from('mp4-9x16'));

    const before = await inspectStitchedMasters({ dbPath, projectId: 'prj_vtt_test' });
    assert.equal(before.master16x9?.caption, null);
    assert.equal(before.master9x16?.caption, null);
    assert.equal(before.captions.shared, null);

    // Save shared WebVTT -> attaches to both 16:9 and 9:16 masters
    const savedShared = await saveMasterCaptionVtt({
      dbPath,
      projectId: 'prj_vtt_test',
      aspect: 'shared',
      bytes: withBom,
    });
    assert.equal(savedShared.fileName, 'master-captions.vtt');
    assert.equal(savedShared.scope, 'shared');

    const afterShared = await inspectStitchedMasters({ dbPath, projectId: 'prj_vtt_test' });
    assert.equal(afterShared.master16x9?.caption?.fileName, 'master-captions.vtt');
    assert.equal(afterShared.master9x16?.caption?.fileName, 'master-captions.vtt');

    // Save aspect-specific 9:16 WebVTT -> overrides 9:16 while 16:9 keeps shared
    await saveMasterCaptionVtt({
      dbPath,
      projectId: 'prj_vtt_test',
      aspect: '9:16',
      bytes: Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nVertical cut.\n', 'utf8'),
    });
    const afterOverride = await inspectStitchedMasters({ dbPath, projectId: 'prj_vtt_test' });
    assert.equal(afterOverride.master16x9?.caption?.fileName, 'master-captions.vtt');
    assert.equal(afterOverride.master9x16?.caption?.fileName, 'master-9x16.vtt');

    // Serving resolver sets text/vtt; charset=utf-8 for .vtt and video/mp4 for .mp4
    const resolvedVtt = await resolveStitchedMasterOrCaptionFilePath({
      dbPath,
      projectId: 'prj_vtt_test',
      fileName: 'master-9x16.vtt',
    });
    assert.equal(resolvedVtt?.kind, 'captions');
    assert.equal(resolvedVtt?.contentType, 'text/vtt; charset=utf-8');

    const resolvedMp4 = await resolveStitchedMasterOrCaptionFilePath({
      dbPath,
      projectId: 'prj_vtt_test',
      fileName: 'master-16x9.mp4',
    });
    assert.equal(resolvedMp4?.kind, 'video');
    assert.equal(resolvedMp4?.contentType, 'video/mp4');
  } finally {
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('Dual Native Masters: missing 9:16 clips fail closed (422) without falling back to 16:9 or generic clips, and FFmpeg never center-crops', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-dual-native-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_dual_native');
    fs.mkdirSync(projDir, { recursive: true });

    // Place 16:9 and generic clips on disk, plus a 16:9 active take — NO 9:16 clips exist
    fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('wide1'));
    fs.writeFileSync(path.join(projDir, 'beat-02-16x9.mp4'), Buffer.from('wide2'));
    fs.writeFileSync(path.join(projDir, 'beat-01.mp4'), Buffer.from('generic1'));
    fs.writeFileSync(path.join(projDir, 'beat-02.webm'), Buffer.from('generic2'));
    fs.writeFileSync(path.join(projDir, 'take1-wide.mp4'), Buffer.from('take-wide'));

    const scenes = makeTwoTestScenes().map((sc, idx) => ({
      ...sc,
      renderedClipFile16x9: `beat-0${idx + 1}-16x9.mp4`,
      ...(idx === 0
        ? {
            takes: [
              {
                id: 'take-1',
                label: 'Take 1',
                videoFileName: 'take1-wide.mp4',
                aspect: '16:9' as const,
              },
            ],
            activeTakeId: 'take-1',
          }
        : {}),
    }));

    let ffmpegSpawned = false;
    const spySpawn: FfmpegSpawnFn = () => {
      ffmpegSpawned = true;
      throw new Error('FFmpeg must not spawn when native 9:16 clips are missing');
    };

    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_dual_native',
          aspect: '9:16',
          scenes,
          spawnFn: spySpawn,
        }),
      (err: unknown) =>
        err instanceof FilmStitchError &&
        err.statusCode === 422 &&
        Array.isArray(err.missingBeats) &&
        err.missingBeats.length === 2
    );
    assert.equal(ffmpegSpawned, false);

    // FFmpeg filter args must use aspect-preserving decrease + centered pad and never crop
    for (const [aspect, expectedDims] of [
      ['16:9', '1920:1080'],
      ['9:16', '1080:1920'],
    ] as const) {
      const args = buildFfmpegStitchArgs({
        clips: [
          { beatNumber: 1, title: 'Beat 1', absPath: '/tmp/a.mp4', durationSec: 5 },
        ],
        aspect,
        colorLook: DEFAULT_FILM_COLOR_LOOK,
        audioAbsPath: null,
        outputAbsPath: `/tmp/master-${aspect}.mp4`,
      });
      const filterIdx = args.indexOf('-filter_complex');
      assert.ok(filterIdx >= 0);
      const filterComplex = args[filterIdx + 1] ?? '';
      assert.ok(
        filterComplex.includes(
          `scale=${expectedDims}:force_original_aspect_ratio=decrease,pad=${expectedDims}:(ow-iw)/2:(oh-ih)/2:color=black`
        ),
        `Expected non-cropping decrease+pad filter for ${aspect}, got: ${filterComplex}`
      );
      assert.equal(
        filterComplex.includes('force_original_aspect_ratio=increase'),
        false,
        'FFmpeg filter must never use force_original_aspect_ratio=increase'
      );
      assert.equal(
        filterComplex.includes('crop='),
        false,
        'FFmpeg filter must never center-crop footage'
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('stitchFilmMasterMp4 validates colorLook strictly (400), persists atomic sidecar receipts, and inspectStitchedMasters handles missing/corrupt sidecars honestly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-sidecar-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_sidecar');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('clip1'));
    fs.writeFileSync(path.join(projDir, 'beat-02-16x9.mp4'), Buffer.from('clip2'));

    let spawnCount = 0;
    const okSpawn: FfmpegSpawnFn = (_cmd, args) => {
      spawnCount += 1;
      const outPath = args[args.length - 1]!;
      fs.writeFileSync(outPath, Buffer.from('STITCHED-16X9-MASTER'));
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => emitter.emit('close', 0));
      return emitter;
    };

    // 1. Unknown explicit colorLook is rejected with DomainValidationError (400) before spawning FFmpeg
    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_sidecar',
          aspect: '16:9',
          scenes: makeTwoTestScenes(),
          colorLook: 'Nonexistent Neon Look',
          spawnFn: okSpawn,
        }),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.statusCode === 400 &&
        err.field === 'colorLook'
    );
    assert.equal(spawnCount, 0);

    // 2. Omitting colorLook applies DEFAULT_FILM_COLOR_LOOK and writes sidecar receipt
    const defaultReceipt = await stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_sidecar',
      aspect: '16:9',
      scenes: makeTwoTestScenes(),
      spawnFn: okSpawn,
    });
    assert.equal(defaultReceipt.colorLook, DEFAULT_FILM_COLOR_LOOK);

    // 3. Explicit valid colorLook persists in sidecar and hydrates cleanly in inspectStitchedMasters
    const chosenLook = VALID_FILM_COLOR_LOOKS[1];
    const stitched = await stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_sidecar',
      aspect: '16:9',
      scenes: makeTwoTestScenes(),
      colorLook: chosenLook,
      spawnFn: okSpawn,
    });

    const sidecarPath = path.join(
      projDir,
      getMasterReceiptFileNameForAspect('16:9')
    );
    assert.ok(fs.existsSync(sidecarPath), 'Expected sidecar JSON beside master');
    const sidecarJson = JSON.parse(fs.readFileSync(sidecarPath, 'utf8')) as {
      schemaVersion: string;
      colorLook: string;
      clipCount: number;
      durationSec: number;
    };
    assert.equal(sidecarJson.schemaVersion, MASTER_SIDECAR_RECEIPT_SCHEMA);
    assert.equal(sidecarJson.colorLook, chosenLook);
    assert.equal(sidecarJson.clipCount, 2);
    assert.equal(sidecarJson.durationSec, 10);

    const verified = await inspectStitchedMasters({
      dbPath,
      projectId: 'prj_sidecar',
    });
    assert.equal(verified.master16x9?.receiptStatus, 'verified');
    assert.equal(verified.master16x9?.colorLook, chosenLook);
    assert.equal(verified.master16x9?.clipCount, 2);
    assert.equal(verified.master16x9?.durationSec, 10);
    assert.equal(verified.master16x9?.stitchedAtIso, stitched.stitchedAtIso);

    // 4. Legacy .mp4 without sidecar loads without crashing and never fabricates colorLook/clipCount/durationSec
    fs.writeFileSync(path.join(projDir, 'master-9x16.mp4'), Buffer.from('LEGACY-9X16'));
    const withLegacy = await inspectStitchedMasters({
      dbPath,
      projectId: 'prj_sidecar',
    });
    assert.ok(withLegacy.master9x16);
    assert.equal(withLegacy.master9x16.receiptStatus, 'missing_sidecar');
    assert.equal(withLegacy.master9x16.colorLook, null);
    assert.equal(withLegacy.master9x16.clipCount, null);
    assert.equal(withLegacy.master9x16.durationSec, null);
    assert.equal(withLegacy.master9x16.sizeBytes, Buffer.byteLength('LEGACY-9X16'));

    // 5. Corrupt sidecar (bad JSON or invalid colorLook) loads without crashing and returns null metadata
    fs.writeFileSync(sidecarPath, '{corrupt json', 'utf8');
    const withCorruptJson = await inspectStitchedMasters({
      dbPath,
      projectId: 'prj_sidecar',
    });
    assert.equal(withCorruptJson.master16x9?.receiptStatus, 'corrupt_sidecar');
    assert.equal(withCorruptJson.master16x9?.colorLook, null);
    assert.equal(withCorruptJson.master16x9?.clipCount, null);
    assert.equal(withCorruptJson.master16x9?.durationSec, null);

    fs.writeFileSync(
      sidecarPath,
      JSON.stringify({
        schemaVersion: MASTER_SIDECAR_RECEIPT_SCHEMA,
        aspect: '16:9',
        fileName: 'master-16x9.mp4',
        sizeBytes: stitched.sizeBytes,
        durationSec: 10,
        colorLook: 'Bogus Look',
        clipCount: 2,
        stitchedAtIso: stitched.stitchedAtIso,
      }),
      'utf8'
    );
    const withInvalidLookSidecar = await inspectStitchedMasters({
      dbPath,
      projectId: 'prj_sidecar',
    });
    assert.equal(
      withInvalidLookSidecar.master16x9?.receiptStatus,
      'corrupt_sidecar'
    );
    assert.equal(withInvalidLookSidecar.master16x9?.colorLook, null);
    assert.equal(withInvalidLookSidecar.master16x9?.clipCount, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pipeMasterVideoStream calls res.destroy(err) on mid-stream error after headersSent and destroys stream on early res close', () => {
  function createMockResponse(opts: {
    headersSent: boolean;
    writableEnded: boolean;
  }) {
    const res = new PassThrough() as PassThrough &
      MasterVideoWritableResponse & {
        statusCalls: number[];
        endCalls: number;
        destroyCalls: Array<Error | undefined>;
      };
    res.headersSent = opts.headersSent;
    res.statusCalls = [];
    res.endCalls = 0;
    res.destroyCalls = [];
    Object.defineProperty(res, 'writableEnded', {
      configurable: true,
      get: () => opts.writableEnded,
    });
    res.status = (code: number) => {
      res.statusCalls.push(code);
      return {
        end: () => {
          res.endCalls += 1;
          return res;
        },
      };
    };
    const origEnd = res.end.bind(res);
    res.end = ((...args: unknown[]) => {
      res.endCalls += 1;
      return origEnd(...(args as []));
    }) as typeof res.end;
    res.destroy = (err?: Error) => {
      res.destroyCalls.push(err);
      return res;
    };
    return res;
  }

  // 1. Mid-stream error AFTER headersSent -> res.destroy(err), NOT res.end()
  const stream1 = new PassThrough();
  const res1 = createMockResponse({ headersSent: true, writableEnded: false });
  pipeMasterVideoStream(stream1, res1);
  const ioErr = new Error('EIO read failure');
  stream1.emit('error', ioErr);
  assert.equal(res1.destroyCalls.length, 1);
  assert.equal(res1.destroyCalls[0], ioErr);
  assert.equal(res1.statusCalls.length, 0);
  assert.equal(res1.endCalls, 0);

  // 2. Stream error BEFORE headersSent -> res.status(500).end(), NOT res.destroy()
  const stream2 = new PassThrough();
  const res2 = createMockResponse({ headersSent: false, writableEnded: false });
  pipeMasterVideoStream(stream2, res2);
  stream2.emit('error', new Error('ENOENT open failure'));
  assert.deepEqual(res2.statusCalls, [500]);
  assert.equal(res2.endCalls, 1);
  assert.equal(res2.destroyCalls.length, 0);

  // 3. Early res.on('close') before writableEnded -> destroys read stream to prevent FD leak
  const stream3 = new PassThrough();
  const res3 = createMockResponse({ headersSent: true, writableEnded: false });
  let stream3Destroyed = false;
  const origDestroy3 = stream3.destroy.bind(stream3);
  stream3.destroy = (err?: Error) => {
    stream3Destroyed = true;
    return origDestroy3(err);
  };
  pipeMasterVideoStream(stream3, res3);
  res3.emit('close');
  assert.equal(stream3Destroyed, true);
  assert.equal(stream3.destroyed, true);

  // 4. Normal res.on('close') AFTER writableEnded -> does not destroy stream prematurely
  const stream4 = new PassThrough();
  const res4 = createMockResponse({ headersSent: true, writableEnded: true });
  let stream4DestroyCalled = false;
  stream4.destroy = () => {
    stream4DestroyCalled = true;
    return stream4;
  };
  pipeMasterVideoStream(stream4, res4);
  res4.emit('close');
  assert.equal(stream4DestroyCalled, false);
});

test('resolveTimelineClipFiles preserves candidate precedence and falls through on 0-byte files and directories', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-precedence-'));
  try {
    const baseScenes = makeTwoTestScenes();
    const scenes: FilmSceneBlockCard[] = [
      {
        ...baseScenes[0]!,
        beatNumber: 1,
        activeTakeId: 'take-1',
        takes: [
          {
            id: 'take-1',
            label: 'Take 1',
            videoFileName: 'take1-empty.mp4',
            aspect: '16:9',
          },
        ],
        renderedClipFile16x9: 'rendered-dir.mp4',
      },
      {
        ...baseScenes[1]!,
        beatNumber: 2,
        renderedClipFile16x9: 'beat2-preferred.mp4',
      },
      {
        ...baseScenes[1]!,
        id: 'scene-3',
        beatNumber: 3,
        startSec: 10,
        endSec: 15,
      },
    ];

    // Beat 1: active take is 0 bytes, renderedClipFile16x9 is a directory, beat-01-16x9.mp4 is 0 bytes -> falls through to beat-01-16x9.webm
    fs.writeFileSync(path.join(tmpDir, 'take1-empty.mp4'), Buffer.alloc(0));
    fs.mkdirSync(path.join(tmpDir, 'rendered-dir.mp4'));
    fs.writeFileSync(path.join(tmpDir, 'beat-01-16x9.mp4'), Buffer.alloc(0));
    fs.writeFileSync(path.join(tmpDir, 'beat-01-16x9.webm'), Buffer.from('valid-webm-1'));

    // Beat 2: both renderedClipFile16x9 and beat-02-16x9.mp4 exist -> renderedClipFile16x9 wins
    fs.writeFileSync(path.join(tmpDir, 'beat2-preferred.mp4'), Buffer.from('preferred-2'));
    fs.writeFileSync(path.join(tmpDir, 'beat-02-16x9.mp4'), Buffer.from('fallback-2'));

    // Beat 3: only a directory exists -> missing
    fs.mkdirSync(path.join(tmpDir, 'beat-03-16x9.mp4'));

    const result = await resolveTimelineClipFiles({
      projectDir: tmpDir,
      scenes,
      aspect: '16:9',
    });

    assert.equal(result.resolved.length, 2);
    assert.equal(
      result.resolved[0]?.absPath,
      path.join(tmpDir, 'beat-01-16x9.webm')
    );
    assert.equal(
      result.resolved[1]?.absPath,
      path.join(tmpDir, 'beat2-preferred.mp4')
    );
    assert.deepEqual(result.missingBeats, [3]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveTimelineClipFiles and stitchFilmMasterMp4 reject path traversal with HTTP 400 even when projectDir does not exist', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-traversal-'));
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const missingProjectDir = path.join(tmpDir, 'media', 'prj_nonexistent_dir');
    const scenes = makeTwoTestScenes().map((sc, idx) =>
      idx === 1
        ? {
            ...sc,
            renderedClipFile16x9: '../outside-secret.mp4',
          }
        : sc
    );

    await assert.rejects(
      () =>
        resolveTimelineClipFiles({
          projectDir: missingProjectDir,
          scenes,
          aspect: '16:9',
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );

    await assert.rejects(
      () =>
        stitchFilmMasterMp4({
          dbPath,
          projectId: 'prj_nonexistent_dir',
          aspect: '16:9',
          scenes,
        }),
      (err: unknown) => err instanceof FilmStitchError && err.statusCode === 400
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveTimelineClipFiles falls back to bounded parallel statNonEmptyFile when fs.readdir fails with non-ENOENT error', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-readdir-err-'));
  const origReaddir = fsPromises.readdir;
  try {
    fs.writeFileSync(path.join(tmpDir, 'beat-01-16x9.mp4'), Buffer.from('clip-1'));
    fs.writeFileSync(path.join(tmpDir, 'beat-02-16x9.mp4'), Buffer.from('clip-2'));

    fsPromises.readdir = (async () => {
      const err = new Error('permission denied') as NodeJS.ErrnoException;
      err.code = 'EACCES';
      throw err;
    }) as typeof fsPromises.readdir;

    const result = await resolveTimelineClipFiles({
      projectDir: tmpDir,
      scenes: makeTwoTestScenes(),
      aspect: '16:9',
    });

    assert.equal(result.missingBeats.length, 0);
    assert.equal(result.resolved.length, 2);
    assert.equal(
      result.resolved[0]?.absPath,
      path.join(tmpDir, 'beat-01-16x9.mp4')
    );
    assert.equal(
      result.resolved[1]?.absPath,
      path.join(tmpDir, 'beat-02-16x9.mp4')
    );
  } finally {
    fsPromises.readdir = origReaddir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveTimelineClipFiles indexes dirEntries case-insensitively on win32 and case-sensitively on POSIX', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-win-case-'));
  const origPlatformDescriptor = Object.getOwnPropertyDescriptor(
    process,
    'platform'
  );
  const origStat = fsPromises.stat;
  try {
    const scenes = makeTwoTestScenes().slice(0, 1);
    const stattedPaths: string[] = [];

    fsPromises.stat = (async (targetPath: fs.PathLike) => {
      stattedPaths.push(String(targetPath));
      return {
        isFile: () => true,
        size: 128,
      } as unknown as fs.Stats;
    }) as typeof fsPromises.stat;

    // On win32, uppercase directory entry matches lowercase candidate
    Object.defineProperty(process, 'platform', {
      value: 'win32',
      configurable: true,
    });
    const winResult = await resolveTimelineClipFiles({
      projectDir: tmpDir,
      scenes,
      aspect: '16:9',
      dirEntries: ['BEAT-01-16X9.MP4'],
    });
    assert.equal(winResult.missingBeats.length, 0);
    assert.equal(winResult.resolved.length, 1);
    assert.equal(stattedPaths.length, 1);

    // On linux, uppercase directory entry does not match lowercase candidate -> 0 stats
    stattedPaths.length = 0;
    Object.defineProperty(process, 'platform', {
      value: 'linux',
      configurable: true,
    });
    const linuxResult = await resolveTimelineClipFiles({
      projectDir: tmpDir,
      scenes,
      aspect: '16:9',
      dirEntries: ['BEAT-01-16X9.MP4'],
    });
    assert.deepEqual(linuxResult.missingBeats, [1]);
    assert.equal(linuxResult.resolved.length, 0);
    assert.equal(stattedPaths.length, 0);
  } finally {
    fsPromises.stat = origStat;
    if (origPlatformDescriptor) {
      Object.defineProperty(process, 'platform', origPlatformDescriptor);
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveTimelineClipFiles deduplicates candidates and bounds parallel fs.stat concurrency to 16', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-concurrency-'));
  const origStat = fsPromises.stat;
  try {
    const template = makeTwoTestScenes()[0]!;
    const sceneCount = 40;
    const scenes: FilmSceneBlockCard[] = [];
    for (let i = 1; i <= sceneCount; i += 1) {
      const padded = String(i).padStart(2, '0');
      const fileName = i <= 2 ? 'shared-clip.mp4' : `beat-${padded}-16x9.mp4`;
      fs.writeFileSync(path.join(tmpDir, fileName), Buffer.from(`clip-${i}`));
      scenes.push({
        ...template,
        id: `scene-${i}`,
        beatNumber: i,
        startSec: (i - 1) * 2,
        endSec: i * 2,
        renderedClipFile16x9: i <= 2 ? 'shared-clip.mp4' : undefined,
      });
    }

    let inFlight = 0;
    let maxInFlight = 0;
    let totalStatCalls = 0;

    fsPromises.stat = (async (...args: Parameters<typeof fsPromises.stat>) => {
      inFlight += 1;
      totalStatCalls += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      try {
        await new Promise((r) => setTimeout(r, 5));
        return await origStat.apply(fsPromises, args);
      } finally {
        inFlight -= 1;
      }
    }) as typeof fsPromises.stat;

    const result = await resolveTimelineClipFiles({
      projectDir: tmpDir,
      scenes,
      aspect: '16:9',
    });

    assert.equal(result.missingBeats.length, 0);
    assert.equal(result.resolved.length, sceneCount);
    // 1 shared-clip.mp4 + 38 unique beat-XX-16x9.mp4 = 39 unique existing files (absent candidates skipped, duplicate deduplicated)
    assert.equal(totalStatCalls, 39);
    assert.ok(
      maxInFlight > 1,
      `Expected parallel fs.stat calls (maxInFlight > 1), got ${maxInFlight}`
    );
    assert.ok(
      maxInFlight <= CLIP_STAT_CONCURRENCY_LIMIT,
      `Expected bounded fs.stat concurrency <= ${CLIP_STAT_CONCURRENCY_LIMIT}, got ${maxInFlight}`
    );
  } finally {
    fsPromises.stat = origStat;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('stitchFilmMasterMp4 performs a single readdir, skips stems and stem-score.json, and resolves master audio', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-stitch-no-stem-score-'));
  const origReaddir = fsPromises.readdir;
  const origReadFile = fsPromises.readFile;
  const origStat = fsPromises.stat;
  try {
    const dbPath = path.join(tmpDir, 'northbarn-hub.db');
    const projDir = resolveProjectMediaDir(dbPath, 'prj_export_fast');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'beat-01-16x9.mp4'), Buffer.from('clip-1'));
    fs.writeFileSync(path.join(projDir, 'beat-02-16x9.mp4'), Buffer.from('clip-2'));
    fs.writeFileSync(path.join(projDir, 'master-song.mp3'), Buffer.from('ID3-master'));
    fs.writeFileSync(path.join(projDir, 'drums.flac'), Buffer.from('fLaC-drums'));
    fs.writeFileSync(path.join(projDir, 'bass.flac'), Buffer.from('fLaC-bass'));
    fs.writeFileSync(path.join(projDir, 'melodics.flac'), Buffer.from('fLaC-melodics'));
    fs.writeFileSync(path.join(projDir, 'vocals.flac'), Buffer.from('fLaC-vocals'));
    fs.writeFileSync(
      path.join(projDir, 'stem-score.json'),
      JSON.stringify({
        title: 'Test',
        durationSec: 10,
        bpm: 120,
        envelopes: { drums: [0.5], bass: [0.5], melodics: [0.5], vocals: [0.5] },
      })
    );

    let projReaddirCount = 0;
    const readFilePaths: string[] = [];
    const statPaths: string[] = [];

    fsPromises.readdir = (async (
      targetPath: fs.PathLike,
      ...rest: unknown[]
    ) => {
      if (path.resolve(String(targetPath)) === path.resolve(projDir)) {
        projReaddirCount += 1;
      }
      return (origReaddir as (...a: unknown[]) => Promise<unknown>).apply(
        fsPromises,
        [targetPath, ...rest]
      );
    }) as typeof fsPromises.readdir;

    fsPromises.readFile = (async (
      targetPath: fs.PathLike | fsPromises.FileHandle,
      ...rest: unknown[]
    ) => {
      readFilePaths.push(String(targetPath));
      return (origReadFile as (...a: unknown[]) => Promise<unknown>).apply(
        fsPromises,
        [targetPath, ...rest]
      );
    }) as typeof fsPromises.readFile;

    fsPromises.stat = (async (targetPath: fs.PathLike, ...rest: unknown[]) => {
      statPaths.push(path.basename(String(targetPath)));
      return (origStat as (...a: unknown[]) => Promise<unknown>).apply(
        fsPromises,
        [targetPath, ...rest]
      );
    }) as typeof fsPromises.stat;

    let capturedArgs: readonly string[] = [];
    const mockSpawn: FfmpegSpawnFn = (_cmd, args) => {
      capturedArgs = args;
      const outPath = args[args.length - 1]!;
      fs.writeFileSync(outPath, Buffer.from('STITCHED-OUT'));
      const emitter = new EventEmitter() as ChildProcess;
      queueMicrotask(() => emitter.emit('close', 0));
      return emitter;
    };

    const receipt = await stitchFilmMasterMp4({
      dbPath,
      projectId: 'prj_export_fast',
      aspect: '16:9',
      scenes: makeTwoTestScenes(),
      spawnFn: mockSpawn,
    });

    assert.equal(receipt.clipCount, 2);
    assert.equal(
      projReaddirCount,
      1,
      `Expected exactly 1 readdir of projectDir, got ${projReaddirCount}`
    );
    assert.equal(
      readFilePaths.some((p) => p.endsWith('stem-score.json')),
      false,
      'Export path must never read stem-score.json'
    );
    for (const ignored of [
      'stem-score.json',
      'drums.flac',
      'bass.flac',
      'melodics.flac',
      'vocals.flac',
    ]) {
      assert.equal(
        statPaths.includes(ignored),
        false,
        `Export path must not stat ${ignored}`
      );
    }
    assert.equal(
      statPaths.filter((name) => name === 'master-song.mp3').length,
      1,
      'Expected master-song.mp3 to be statted once without redundant trailing stat'
    );
    assert.ok(
      capturedArgs.includes(path.join(projDir, 'master-song.mp3')),
      'Expected FFmpeg args to include resolved master audio path'
    );
  } finally {
    fsPromises.readdir = origReaddir;
    fsPromises.readFile = origReadFile;
    fsPromises.stat = origStat;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
