import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BATCH_PREP_CONCURRENCY,
  runBoundedBatchRenderPipeline,
  stripPreUploadedMediaFromShotPack,
} from '../src/cloud-gpu/batchRenderPipeline';
import {
  buildRunPodAntigravityShotPack,
  createInitialNorthBarnMultiStudioState,
} from '../src/hub/northBarnStudioStore';
import { normalizeShotPackToV3 } from '../src/hub/shotPackV3';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules/tsx/dist/cli.mjs');

const RTT_MS = 50;
const HYDRATE_MS = 10;
const VALID_1PX_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_WEBM_DATA_URL =
  'data:video/webm;codecs=vp9;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/////////FUmpZpkq17GDD0JATYCGQ2hyb21lV0GGQ2hyb21lFlSua7+uvdeBAXPFh7o5nyc1kHqDgQKGhkFfT1BVU2Oik09wdXNIZWFkAQE4AcB+AAAAAABOl1IA';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
    '<!doctype html><html><body>NorthBarn Bench Dist</body></html>',
    'utf8'
  );

  return {
    ...env,
    DOTENV_CONFIG_PATH: emptyDotenvPath,
    NORTHBARN_DIST_DIR: fixtureDistDir,
    ...overrides,
  };
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function bindTrustedLoopbackComfyServer(
  handler: http.RequestListener
): Promise<{ server: http.Server; port: number }> {
  for (const candidatePort of [8188, 8189]) {
    const server = http.createServer(handler);
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidatePort, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      return { server, port: candidatePort };
    } catch {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
  throw new Error('Could not bind trusted loopback ComfyUI mock on 8188 or 8189');
}

async function waitForServerReady(
  port: number,
  child: ChildProcessWithoutNullStreams
): Promise<void> {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`server.ts exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/cloud-gpu/config`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(60);
  }
  throw new Error('Timed out waiting for server.ts');
}

async function runBenchmark() {
  let activeUploads = 0;
  let peakUploads = 0;
  let uploadCount = 0;
  let promptSeq = 0;
  const promptBeatOrder: number[] = [];

  const { server: mockComfy, port: comfyPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const bodyStr = Buffer.concat(chunks).toString('utf8');
        if (req.url === '/upload/image') {
          activeUploads += 1;
          peakUploads = Math.max(peakUploads, activeUploads);
          uploadCount += 1;
          const m = bodyStr.match(/filename="([^"]+)"/);
          const filename = m ? m[1] : `upload_${uploadCount}.bin`;
          setTimeout(() => {
            activeUploads -= 1;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ name: filename }));
          }, RTT_MS);
          return;
        }
        if (req.url === '/prompt') {
          const parsed = JSON.parse(bodyStr) as {
            prompt?: Record<string, { inputs?: Record<string, unknown> }>;
          };
          const prefix = String(parsed.prompt?.['14']?.inputs?.filename_prefix ?? '');
          const beatMatch = prefix.match(/beat_(\d+)/i);
          if (beatMatch) {
            promptBeatOrder.push(Number(beatMatch[1]));
          }
          setTimeout(() => {
            promptSeq += 1;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                prompt_id: `bench_prompt_${String(promptSeq).padStart(4, '0')}`,
                number: promptSeq,
              })
            );
          }, RTT_MS);
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-bench-batch-'));
  const dbPath = path.join(tmpDir, 'hub.db');
  const comfyOrigin = `http://127.0.0.1:${comfyPort}`;

  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(serverPort),
      NORTHBARN_DB_PATH: dbPath,
      CLOUD_GPU_COMFY_URL: comfyOrigin,
    }),
    shell: false,
  });

  try {
    await waitForServerReady(serverPort, child);
    const baseUrl = `http://127.0.0.1:${serverPort}`;
    const state = createInitialNorthBarnMultiStudioState();
    const templateScene = state.studios.film.filmScenes[0];

    const runCase = async (beatCount: number, targetMs: number) => {
      const scenes = Array.from({ length: beatCount }, (_, idx) => ({
        ...templateScene,
        beatNumber: idx + 1,
        startSec: idx * 3,
        endSec: idx * 3 + 3,
        start3DSnapUrl: VALID_1PX_PNG,
        controlVideoDataUrl: VALID_WEBM_DATA_URL,
        controlVideoFilename: `beat${String(idx + 1).padStart(2, '0')}_aov.webm`,
      }));

      // 1. Serial waterfall baseline (10ms hydrate + 50ms PNG + 50ms video + 50ms prompt per beat)
      const serialStart = performance.now();
      for (const sc of scenes) {
        await sleep(HYDRATE_MS);
        const pngRes = await fetch(`${baseUrl}/api/cloud-gpu/prepare-media`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpointUrl: comfyOrigin,
            frameDataUrl: sc.start3DSnapUrl,
          }),
        });
        const pngJson = (await pngRes.json()) as { uploadedImageName?: string };
        const vidRes = await fetch(`${baseUrl}/api/cloud-gpu/prepare-media`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpointUrl: comfyOrigin,
            controlVideoDataUrl: sc.controlVideoDataUrl,
            controlVideoFilename: sc.controlVideoFilename,
          }),
        });
        const vidJson = (await vidRes.json()) as {
          uploadedControlVideoName?: string;
        };
        const legacy = buildRunPodAntigravityShotPack(state.studios.film, sc);
        const norm = normalizeShotPackToV3(legacy);
        const stripped = stripPreUploadedMediaFromShotPack(norm.shotPack!, {
          uploadedImageName: pngJson.uploadedImageName,
          uploadedControlVideoName: vidJson.uploadedControlVideoName,
        });
        await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpointUrl: comfyOrigin,
            pipelineId: norm.shotPack!.pipelineId,
            shotPack: stripped,
            slug: `beat_${String(sc.beatNumber).padStart(2, '0')}`,
            uploadedImageName: pngJson.uploadedImageName,
            uploadedControlVideoName: vidJson.uploadedControlVideoName,
          }),
        });
      }
      const serialMs = performance.now() - serialStart;

      // 2. Bounded 3-beat prep pipeline with ordered FIFO prompts
      peakUploads = 0;
      uploadCount = 0;
      promptBeatOrder.length = 0;

      const pipeStart = performance.now();
      const summary = await runBoundedBatchRenderPipeline({
        scenes,
        maxPrepConcurrency: DEFAULT_BATCH_PREP_CONCURRENCY,
        isCancelled: () => false,
        prepareBeat: async (sc) => {
          await sleep(HYDRATE_MS);
          const legacy = buildRunPodAntigravityShotPack(state.studios.film, sc);
          const norm = normalizeShotPackToV3(legacy);
          const prepRes = await fetch(`${baseUrl}/api/cloud-gpu/prepare-media`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              endpointUrl: comfyOrigin,
              frameDataUrl: sc.start3DSnapUrl,
              controlVideoDataUrl: sc.controlVideoDataUrl,
              controlVideoFilename: sc.controlVideoFilename,
            }),
          });
          const prepJson = (await prepRes.json()) as {
            uploadedImageName?: string;
            uploadedControlVideoName?: string;
          };
          return {
            shotPack: norm.shotPack!,
            uploadedImageName: prepJson.uploadedImageName,
            uploadedControlVideoName: prepJson.uploadedControlVideoName,
          };
        },
        submitBeat: async (sc, _idx, prepared) => {
          const stripped = stripPreUploadedMediaFromShotPack(
            prepared.shotPack,
            {
              uploadedImageName: prepared.uploadedImageName,
              uploadedControlVideoName: prepared.uploadedControlVideoName,
            }
          );
          const subRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              endpointUrl: comfyOrigin,
              pipelineId: prepared.shotPack.pipelineId,
              shotPack: stripped,
              slug: `beat_${String(sc.beatNumber).padStart(2, '0')}`,
              uploadedImageName: prepared.uploadedImageName,
              uploadedControlVideoName: prepared.uploadedControlVideoName,
            }),
          });
          const subJson = (await subRes.json()) as { promptId?: string };
          return { ok: Boolean(subRes.ok && subJson.promptId), message: 'ok' };
        },
      });
      const pipelinedMs = performance.now() - pipeStart;
      const speedup = serialMs / pipelinedMs;
      const expectedOrder = Array.from({ length: beatCount }, (_, i) => i + 1);
      const fifoOk =
        promptBeatOrder.length === expectedOrder.length &&
        promptBeatOrder.every((v, idx) => v === expectedOrder[idx]);

      console.log(
        `[${beatCount}-beat @ ${RTT_MS}ms RTT] serial=${serialMs.toFixed(1)} ms -> pipelined=${pipelinedMs.toFixed(1)} ms (${speedup.toFixed(2)}x speedup, target < ${targetMs} ms) | sockets=${peakUploads}/6 | queued=${summary.queuedCount}/${beatCount} | FIFO=${fifoOk}`
      );

      if (summary.queuedCount !== beatCount || !fifoOk) {
        throw new Error(`${beatCount}-beat FIFO or queue verification failed`);
      }
      if (peakUploads < 6) {
        throw new Error(`${beatCount}-beat expected 6/6 sockets, got ${peakUploads}/6`);
      }
      if (speedup < 2.5) {
        throw new Error(
          `${beatCount}-beat expected >= 2.5x speedup, got ${speedup.toFixed(2)}x`
        );
      }
      if (pipelinedMs >= targetMs) {
        throw new Error(
          `${beatCount}-beat pipelined latency ${pipelinedMs.toFixed(1)} ms exceeded target ${targetMs} ms`
        );
      }
    };

    console.log('\n=== Stage 5 Batch Render Prep Pipeline Benchmark ===');
    await runCase(12, 800);
    await runCase(48, 2800);
    console.log('All batch render pipeline benchmark assertions PASSED.\n');
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL');
          resolve();
        }, 4000);
        child.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await new Promise<void>((resolve) => mockComfy.close(() => resolve()));
  }
}

runBenchmark().catch((err) => {
  console.error('Batch render pipeline benchmark failed:', err);
  process.exit(1);
});
