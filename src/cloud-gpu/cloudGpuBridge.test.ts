import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MAX_48GB_COMPILED_SEGMENTS,
  POD_PINNED_REPOS,
  build48GbComfyWorkflow,
  build48GbPodBootstrapScript,
  buildAutoStyleSwitchWorkflow,
  clampVaceStrength,
  compileShotPackTo48GbWorkflows,
  estimate48GbJobRun,
  isPrivateOrReservedIp,
  nextJobPollFailureState,
  parseComfySystemStats,
  parseRunpodDispatchResponse,
  parseRunpodPodsResponse,
  validateCloudGpuEndpoint,
} from './cloudGpuBridge';
import { DomainValidationError } from '../hub/studioValidators';
import {
  MAX_CLOUD_GPU_ARTIFACT_BYTES,
  parseStrictContentLength,
  readBoundedResponseBody,
} from './artifactDownload';
import {
  CLOUD_GPU_DNS_CACHE_TTL_MS,
  PinnedCloudGpuResponseTooLargeError,
  clearCloudGpuDnsCache,
  createPinnedLookup,
  destroyPooledCloudGpuAgents,
  evictIdlePinnedCloudGpuAgents,
  fetchPinnedCloudGpu,
  getPinnedCloudGpuAgentPoolSize,
  openPinnedCloudGpuStream,
  resolveSafeCloudGpuOriginWithLookup,
} from './pinnedCloudGpuClient';
import {
  CloudGpuDrawer,
  applyCloudJobBatchPollResults,
  applyCloudJobPollFailure,
  applyCloudJobPollSuccess,
  areCloudJobArtifactsEqual,
  countActiveCloudJobs,
  createCloudGpuPollLoop,
  loadCloudGpuConfigOnce,
  type ActiveCloudJob,
} from '../components/CloudGpuDrawer';

test('validateCloudGpuEndpoint enforces HTTPS allowlist and blocks private/metadata IPs', () => {
  const runpod = validateCloudGpuEndpoint('https://pod98abc-8188.proxy.runpod.net/system_stats');
  assert.equal(runpod.ok, true);
  assert.equal(runpod.normalizedOrigin, 'https://pod98abc-8188.proxy.runpod.net');

  const vastTunnel = validateCloudGpuEndpoint('https://northbarn-worker.trycloudflare.com');
  assert.equal(vastTunnel.ok, true);

  const customConfigured = validateCloudGpuEndpoint(
    '',
    'https://gpu48.northbarn.studio'
  );
  assert.equal(customConfigured.ok, true);
  assert.equal(customConfigured.normalizedOrigin, 'https://gpu48.northbarn.studio');

  // Block insecure HTTP, loopback, AWS/GCP metadata, LAN IPs, credentials, and unapproved domains
  assert.equal(validateCloudGpuEndpoint('http://pod98abc-8188.proxy.runpod.net').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://localhost:8188').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://127.0.0.1:8188').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://192.168.1.55:8188').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://user:pass@pod-8188.proxy.runpod.net').ok, false);
  assert.equal(validateCloudGpuEndpoint('https://evil.example.com').ok, false);

  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
  assert.equal(isPrivateOrReservedIp('172.20.4.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
});

test('build48GbComfyWorkflow enforces VACE [0.55..0.85] clamp, 3D TorchCompile guard, and 17-frame 4K chunks', () => {
  assert.equal(clampVaceStrength(0.96), 0.85);
  assert.equal(clampVaceStrength(0.25), 0.55);
  assert.equal(clampVaceStrength(0.72), 0.72);

  const vace = build48GbComfyWorkflow({
    pipelineId: 'wan22_vace_48gb',
    prompt: 'Hockey breakaway crane sweep under arena lights',
    vaceStrengthOverride: 0.96,
    enableTorchCompile: true,
    slug: 'hbhl_breakaway',
  });
  assert.equal(vace.clampedVaceStrength, 0.85);
  assert.equal(vace.torchCompileApplied, true);
  assert.equal(vace.promptGraph['8'].class_type, 'WanVaceToVideo');
  assert.equal(vace.promptGraph['8'].inputs.strength, 0.85);
  assert.equal(vace.promptGraph['11'].inputs.end_at_step, 12);
  assert.equal(vace.promptGraph['12'].inputs.start_at_step, 12);
  assert.equal(vace.promptGraph['90'].class_type, 'TorchCompileModel');

  // TRELLIS.2 3D Forge must NEVER include TorchCompileModel even if requested
  const trellis = build48GbComfyWorkflow({
    pipelineId: 'trellis2_glb_48gb',
    prompt: 'Armored hockey goalie mask',
    enableTorchCompile: true,
    slug: 'goalie_mask',
  });
  assert.equal(trellis.torchCompileApplied, false);
  assert.equal(
    Object.values(trellis.promptGraph).some((n) => n.class_type === 'TorchCompileModel'),
    false
  );
  assert.equal(trellis.promptGraph[trellis.outputNodeId].class_type, 'SaveGLB');

  // SeedVR2 4K Master uses 17-frame temporal chunks for 48 GB VRAM safety
  const master4k = build48GbComfyWorkflow({
    pipelineId: 'seedvr2_4k_48gb',
    prompt: '4K cinema master',
  });
  assert.equal(master4k.promptGraph['7'].class_type, 'SeedVR2TemporalChunk');
  assert.equal(master4k.promptGraph['7'].inputs.chunk_size, 17);
  assert.equal(master4k.promptGraph['5'].inputs.target_width, 3840);

  // controlVideoName wires LoadVideo -> WanVaceToVideo.inputs.control_video
  const withControl = build48GbComfyWorkflow({
    pipelineId: 'wan22_vace_48gb',
    prompt: 'Starlight clearing crane push',
    controlVideoName: 'beat01_aov_control.webm',
  });
  assert.equal(withControl.promptGraph['15'].class_type, 'LoadVideo');
  assert.equal(withControl.promptGraph['15'].inputs.file, 'beat01_aov_control.webm');
  assert.deepEqual(withControl.promptGraph['8'].inputs.control_video, ['15', 0]);
});

test('compileShotPackTo48GbWorkflows wires controlVideoName and splits 360-frame scenes into deterministic overlapping <= 121-frame segments', async () => {
  const {
    buildRunPodAntigravityShotPack,
    createInitialNorthBarnMultiStudioState,
  } = await import('../hub/northBarnStudioStore');
  const { normalizeShotPackToV3 } = await import('../hub/shotPackV3');

  const state = createInitialNorthBarnMultiStudioState();
  const beat1V2 = buildRunPodAntigravityShotPack(state.studios.film, {
    ...state.studios.film.filmScenes[0],
    startSec: 0,
    endSec: 15, // 15s @ 24fps = 360 frames
    controlVideoFilename: 'beat01_360f_aov.webm',
  });
  const beat1V3 = normalizeShotPackToV3(beat1V2).shotPack!;
  assert.equal(beat1V3.timing.frameCount, 360);

  const plan = compileShotPackTo48GbWorkflows(beat1V3, {
    inputImageName: 'beat01_start.png',
    vramTotalMiB: 48000,
    seed: 1000,
  });

  assert.equal(plan.schemaVersion, 'northbarn.shotpack.v3');
  assert.equal(plan.totalFrames, 360);
  assert.equal(plan.minVramFloorMiB, 44000);
  assert.equal(plan.allowHighVramFlag, false);
  assert.ok(plan.estimatedPeakVramGb <= 36.4);
  assert.equal(plan.vramProfile, 'northbarn-48gb-smart-swap');
  assert.equal(plan.controlVideoName, 'beat01_360f_aov.webm');
  assert.ok(plan.segments.length >= 3 && plan.segments.length <= 4);

  // Verify complete deterministic coverage [0 .. 359] with overlap and <= 121 frames per segment
  assert.equal(plan.segments[0].startFrame, 0);
  assert.equal(plan.segments[plan.segments.length - 1].endFrame, 359);
  for (let i = 0; i < plan.segments.length; i += 1) {
    const seg = plan.segments[i];
    assert.ok(seg.frameCount >= 33 && seg.frameCount <= 121);
    assert.equal(seg.workflow.promptGraph['15'].class_type, 'LoadVideo');
    assert.equal(seg.workflow.promptGraph['15'].inputs.file, 'beat01_360f_aov.webm');
    assert.deepEqual(seg.workflow.promptGraph['8'].inputs.control_video, ['15', 0]);
    assert.equal(seg.workflow.promptGraph['8'].inputs.length, seg.frameCount);
    if (i > 0) {
      const prev = plan.segments[i - 1];
      assert.ok(seg.startFrame <= prev.endFrame, 'Consecutive segments must overlap');
      assert.ok(seg.overlapWithPreviousFrames >= 9);
      assert.equal(prev.overlapWithNextFrames, seg.overlapWithPreviousFrames);
    }
  }

  // Deterministic across repeated runs
  const plan2 = compileShotPackTo48GbWorkflows(beat1V3, {
    inputImageName: 'beat01_start.png',
    vramTotalMiB: 48000,
    seed: 1000,
  });
  assert.deepEqual(plan2, plan);

  // Fail-closed VRAM floor enforcement (< 44,000 MiB)
  assert.throws(
    () => compileShotPackTo48GbWorkflows(beat1V3, { vramTotalMiB: 24576 }),
    /44000 MiB/
  );

  // Fail-closed on invalid shot pack
  assert.throws(() =>
    compileShotPackTo48GbWorkflows({ schemaVersion: 'unknown.v0' })
  );
});

test('parseComfySystemStats and estimate48GbJobRun classify T4 vs 48 GB Sweet Spot accurately', () => {
  const t4Stats = parseComfySystemStats({
    system: { comfyui_version: '0.3.18' },
    devices: [{ name: 'cuda:0 Tesla T4 : cudaMallocAsync', vram_total: 15 * 1024 ** 3, vram_free: 14 * 1024 ** 3 }],
  });
  assert.equal(t4Stats.tierVerdict, 'under_48gb_warning');

  const l40sStats = parseComfySystemStats(
    {
      system: { comfyui_version: '0.3.18' },
      devices: [{ name: 'cuda:0 NVIDIA L40S : cudaMallocAsync', vram_total: 48 * 1024 ** 3, vram_free: 45.2 * 1024 ** 3 }],
    },
    { queue_running: [[1]], queue_pending: [[2], [3]] }
  );
  assert.equal(l40sStats.tierVerdict, 'sweet_spot_48gb');
  assert.equal(l40sStats.gpuName, 'NVIDIA L40S');
  assert.equal(l40sStats.queueRunning, 1);
  assert.equal(l40sStats.queuePending, 2);

  const a40Est = estimate48GbJobRun('a40_48gb', 'wan22_vace_48gb');
  const l40sEst = estimate48GbJobRun('l40s_48gb', 'wan22_vace_48gb');
  assert.equal(a40Est.fitsIn48Gb, true);
  assert.ok(l40sEst.estimatedSeconds < a40Est.estimatedSeconds);

  const bootScript = build48GbPodBootstrapScript();
  assert.equal(bootScript.includes('44000'), true);
  assert.equal(bootScript.includes('CLOUD_GPU_AUTH_TOKEN'), true);
  assert.equal(bootScript.includes('NORTHBARN_API_TOKEN'), true);
  assert.equal(bootScript.includes('main.py" \\\n  --listen 127.0.0.1 \\\n  --port 8189'), true);
  assert.equal(bootScript.includes('--listen 0.0.0.0'), false);
  assert.equal(bootScript.includes('--highvram \\\n'), false);
  assert.equal(bootScript.includes('comfyAuthProxy.ts'), true);
  assert.equal(bootScript.includes('hmac.compare_digest'), true);
  assert.equal(/curl[^\n|]*\|\s*(?:ba)?sh/i.test(bootScript), false);
  assert.equal(bootScript.includes('checkout --detach'), true);
  assert.equal(bootScript.includes('rev-parse HEAD'), true);
  for (const repo of Object.values(POD_PINNED_REPOS)) {
    assert.match(repo.commit, /^[0-9a-f]{40}$/);
    assert.equal(bootScript.includes(repo.url), true);
    assert.equal(bootScript.includes(repo.commit), true);
  }
});

test('Zero-API ComfyUI Automatic Style Switch compiles Qwen-Image-Edit 2511 and FLUX.1 Kontext Dev within 48 GB', () => {
  const qwenEst = estimate48GbJobRun('l40s_48gb', 'qwen_image_edit_style_48gb');
  const kontextEst = estimate48GbJobRun('a40_48gb', 'flux_kontext_style_48gb');
  assert.equal(qwenEst.fitsIn48Gb, true);
  assert.equal(kontextEst.fitsIn48Gb, true);
  assert.equal(qwenEst.pipeline.outputKind, 'image_png');
  assert.equal(kontextEst.pipeline.outputKind, 'image_png');

  const qwenGraph = buildAutoStyleSwitchWorkflow({
    engineId: 'qwen_image_edit_style_48gb',
    styleTitle: 'Painterly 3D Feature',
    styleLockPrompt: 'hand-crafted sculptural brushwork, warm subsurface light',
    subjectDescription: 'Elven Queen with twin front braids',
    sourceImageName: 'elven_queen_front.png',
    referenceImageNames: ['elven_queen_side.png', 'elven_queen_back.png'],
  });
  assert.equal(qwenGraph.pipelineId, 'qwen_image_edit_style_48gb');
  assert.equal(
    qwenGraph.promptGraph['7'].class_type,
    'TextEncodeQwenImageEditPlus'
  );
  assert.equal(
    qwenGraph.promptGraph[qwenGraph.outputNodeId].class_type,
    'SaveImage'
  );

  const kontextGraph = buildAutoStyleSwitchWorkflow({
    engineId: 'flux_kontext_style_48gb',
    styleTitle: 'Anamorphic Dark Fantasy',
    styleLockPrompt: '35mm anamorphic cinema lens, twilight forest mist',
    sourceImageName: 'tearide_beat1_stage.png',
  });
  assert.equal(kontextGraph.pipelineId, 'flux_kontext_style_48gb');
  assert.equal(kontextGraph.promptGraph['10'].class_type, 'ReferenceLatent');
  assert.equal(
    kontextGraph.promptGraph[kontextGraph.outputNodeId].class_type,
    'SaveImage'
  );
});

test('validateCloudGpuEndpoint allows trusted same-pod loopback ComfyUI only when explicitly configured and keeps SSRF blocks intact', () => {
  const trustedFromEnv = validateCloudGpuEndpoint('', 'http://127.0.0.1:8188');
  assert.equal(trustedFromEnv.ok, true);
  assert.equal(trustedFromEnv.normalizedOrigin, 'http://127.0.0.1:8188');
  assert.equal(trustedFromEnv.isTrustedLoopbackComfy, true);

  const trustedExplicitMatch = validateCloudGpuEndpoint(
    'http://127.0.0.1:8188/system_stats',
    'http://127.0.0.1:8188'
  );
  assert.equal(trustedExplicitMatch.ok, true);
  assert.equal(trustedExplicitMatch.normalizedOrigin, 'http://127.0.0.1:8188');
  assert.equal(trustedExplicitMatch.isTrustedLoopbackComfy, true);

  const trusted8189FromEnv = validateCloudGpuEndpoint('', 'http://127.0.0.1:8189');
  assert.equal(trusted8189FromEnv.ok, true);
  assert.equal(trusted8189FromEnv.normalizedOrigin, 'http://127.0.0.1:8189');
  assert.equal(trusted8189FromEnv.isTrustedLoopbackComfy, true);

  // Cross-port mismatch between :8188 and :8189 must stay blocked
  assert.equal(
    validateCloudGpuEndpoint('http://127.0.0.1:8188', 'http://127.0.0.1:8189').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('http://127.0.0.1:8189', 'http://127.0.0.1:8188').ok,
    false
  );
  assert.equal(validateCloudGpuEndpoint('http://127.0.0.1:8189').ok, false);

  // Without CLOUD_GPU_COMFY_URL=http://127.0.0.1:8188, loopback HTTP must remain blocked
  assert.equal(validateCloudGpuEndpoint('http://127.0.0.1:8188').ok, false);
  assert.equal(
    validateCloudGpuEndpoint(
      'http://127.0.0.1:8188',
      'https://pod98abc-8188.proxy.runpod.net'
    ).ok,
    false
  );

  // Even when CLOUD_GPU_COMFY_URL=http://127.0.0.1:8188, all other local/private/metadata targets stay blocked
  assert.equal(
    validateCloudGpuEndpoint('http://127.0.0.1:3000', 'http://127.0.0.1:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('http://127.0.0.1:11434', 'http://127.0.0.1:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('http://localhost:8188', 'http://127.0.0.1:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint(
      'http://169.254.169.254/latest/meta-data',
      'http://127.0.0.1:8188'
    ).ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('http://192.168.1.55:8188', 'http://127.0.0.1:8188').ok,
    false
  );
});

test('parseStrictContentLength and readBoundedResponseBody enforce strict numeric parsing and incremental streaming caps', async () => {
  assert.equal(parseStrictContentLength(null), null);
  assert.equal(parseStrictContentLength(undefined), null);
  assert.equal(parseStrictContentLength(''), null);
  assert.equal(parseStrictContentLength('   '), null);
  assert.equal(parseStrictContentLength('0'), 0);
  assert.equal(parseStrictContentLength('  1048576  '), 1048576);
  assert.equal(parseStrictContentLength('-1'), null);
  assert.equal(parseStrictContentLength('12.34'), null);
  assert.equal(parseStrictContentLength('1e6'), null);
  assert.equal(parseStrictContentLength('100, 100'), null);
  assert.equal(parseStrictContentLength('NaN'), null);
  assert.equal(
    parseStrictContentLength('999999999999999999999999999999'),
    Infinity
  );

  // Null body is handled cleanly and aborts controller
  const nullController = new AbortController();
  const nullResult = await readBoundedResponseBody(null, 1024, nullController);
  assert.deepEqual(nullResult, {
    ok: false,
    reason: 'empty_body',
    bytesRead: 0,
  });
  assert.equal(nullController.signal.aborted, true);

  // Exact boundary succeeds
  const exactController = new AbortController();
  const exactStream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(new Uint8Array([1, 2, 3, 4]));
      ctrl.enqueue(new Uint8Array([5, 6]));
      ctrl.close();
    },
  });
  const exactResult = await readBoundedResponseBody(
    exactStream,
    6,
    exactController
  );
  assert.equal(exactResult.ok, true);
  if (exactResult.ok) {
    assert.equal(exactResult.byteLength, 6);
    assert.deepEqual(exactResult.buffer, Buffer.from([1, 2, 3, 4, 5, 6]));
  }
  assert.equal(exactController.signal.aborted, false);

  // Exceeding limit aborts controller and cancels stream immediately
  let cancelled = false;
  let chunksPulled = 0;
  const overController = new AbortController();
  const overStream = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      chunksPulled += 1;
      ctrl.enqueue(new Uint8Array(4));
    },
    cancel() {
      cancelled = true;
    },
  });
  const overResult = await readBoundedResponseBody(
    overStream,
    10,
    overController
  );
  assert.equal(overResult.ok, false);
  if (!overResult.ok) {
    assert.equal(overResult.reason, 'size_limit_exceeded');
    assert.equal(overResult.bytesRead, 12);
  }
  assert.equal(overController.signal.aborted, true);
  assert.equal(cancelled, true);
  assert.ok(chunksPulled <= 4);
});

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
  for (const candidatePort of [8189, 8188]) {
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
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'EADDRINUSE') {
        continue;
      }
      throw err;
    }
  }
  throw new Error('Both trusted loopback ComfyUI ports (8189, 8188) are in use.');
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

test('POST /api/cloud-gpu/download-output streams valid artifacts with headers and aborts chunked oversized streams at 120 MiB', async () => {
  const oneMibChunk = Buffer.alloc(1024 * 1024, 0x41);
  const validPngPayload = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04,
  ]);
  const validGlbPayload = Buffer.from([
    0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 0xde, 0xad, 0xbe, 0xef,
  ]);

  let chunkedBytesWritten = 0;
  let chunkedAbortedEarly = false;
  let headerOversizedBytesWritten = 0;

  const { server: mockUpstream, port: upstreamPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const filename = reqUrl.searchParams.get('filename') || '';

      if (filename === 'valid_frame.png') {
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': String(validPngPayload.length),
        });
        res.end(validPngPayload);
        return;
      }

      if (filename === 'valid_mesh.glb') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
        });
        res.write(validGlbPayload.subarray(0, 4));
        res.end(validGlbPayload.subarray(4));
        return;
      }

      if (filename === 'declared_oversized.png') {
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': String(MAX_CLOUD_GPU_ARTIFACT_BYTES + 1),
        });
        res.flushHeaders();
        // Wait briefly before writing so client can cancel on headers
        const timer = setTimeout(() => {
          if (!res.destroyed && !res.writableEnded) {
            headerOversizedBytesWritten += oneMibChunk.length;
            res.write(oneMibChunk);
          }
        }, 200);
        res.on('close', () => {
          clearTimeout(timer);
        });
        return;
      }

      if (filename === 'chunked_oversized.png') {
        // Chunked transfer encoding: intentionally omit Content-Length
        res.writeHead(200, {
          'Content-Type': 'image/png',
        });
        const totalChunks = 135; // 135 MiB > 120 MiB cap
        let chunksSent = 0;
        let stopped = false;

        const markAborted = () => {
          if (chunksSent < totalChunks) {
            chunkedAbortedEarly = true;
          }
          stopped = true;
        };
        res.on('close', markAborted);
        res.on('error', markAborted);

        const writeNext = () => {
          while (!stopped && !res.destroyed && chunksSent < totalChunks) {
            chunksSent += 1;
            chunkedBytesWritten += oneMibChunk.length;
            const ok = res.write(oneMibChunk);
            if (!ok) {
              res.once('drain', writeNext);
              return;
            }
          }
          if (!stopped && !res.destroyed && chunksSent >= totalChunks) {
            res.end();
          }
        };
        writeNext();
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'northbarn-download-cap-')
  );
  const dbPath = path.join(tmpDir, 'hub.db');
  const upstreamOrigin = `http://127.0.0.1:${upstreamPort}`;

  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(serverPort),
      NORTHBARN_DB_PATH: dbPath,
      CLOUD_GPU_COMFY_URL: upstreamOrigin,
    }),
    shell: false,
  });

  try {
    await waitForServerReady(serverPort, child);
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    // 1. Valid PNG artifact under 120 MiB succeeds with expected headers
    const validPngRes = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        filename: 'valid_frame.png',
      }),
    });
    assert.equal(validPngRes.status, 200);
    assert.equal(validPngRes.headers.get('content-type'), 'image/png');
    assert.equal(validPngRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(
      validPngRes.headers.get('content-disposition'),
      'attachment; filename="valid_frame.png"'
    );
    assert.deepEqual(
      Buffer.from(await validPngRes.arrayBuffer()),
      validPngPayload
    );

    // 2. Valid chunked GLB artifact under 120 MiB succeeds with expected headers
    const validGlbRes = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        filename: 'valid_mesh.glb',
      }),
    });
    assert.equal(validGlbRes.status, 200);
    assert.equal(validGlbRes.headers.get('content-type'), 'model/gltf-binary');
    assert.equal(validGlbRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(
      validGlbRes.headers.get('content-disposition'),
      'attachment; filename="valid_mesh.glb"'
    );
    assert.deepEqual(
      Buffer.from(await validGlbRes.arrayBuffer()),
      validGlbPayload
    );

    // 3. Declared Content-Length > 120 MiB returns HTTP 413 immediately
    const declaredOverRes = await fetch(
      `${baseUrl}/api/cloud-gpu/download-output`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: upstreamOrigin,
          filename: 'declared_oversized.png',
        }),
      }
    );
    assert.equal(declaredOverRes.status, 413);
    const declaredOverJson = (await declaredOverRes.json()) as {
      error?: string;
    };
    assert.match(declaredOverJson.error ?? '', /120 MB/i);
    assert.equal(headerOversizedBytesWritten, 0);

    // 4. Chunked oversized response (no Content-Length) is aborted at 120 MiB boundary -> HTTP 413
    const chunkedOverRes = await fetch(
      `${baseUrl}/api/cloud-gpu/download-output`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: upstreamOrigin,
          filename: 'chunked_oversized.png',
        }),
      }
    );
    assert.equal(chunkedOverRes.status, 413);
    const chunkedOverJson = (await chunkedOverRes.json()) as { error?: string };
    assert.match(chunkedOverJson.error ?? '', /120 MB/i);

    // Give the mock upstream socket a brief moment to observe close
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(
      chunkedAbortedEarly,
      true,
      'Expected upstream chunked stream to abort early before sending all 135 MiB'
    );
    assert.ok(
      chunkedBytesWritten <= 128 * 1024 * 1024,
      `Expected bytesWritten (${chunkedBytesWritten}) to stay <= 128 MiB`
    );
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockUpstream.closeAllConnections?.();
      mockUpstream.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('isPrivateOrReservedIp parses 128-bit IPv6 structurally, unwraps embedded IPv4, and fails closed on malformed inputs', () => {
  const blockedIpv6Cases = [
    // Hex IPv4-mapped IPv6 (::ffff:0:0/96)
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '0:0:0:0:0:ffff:7f00:1',
    '0000:0000:0000:0000:0000:ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:172.16.0.1',
    '::ffff:192.168.1.1',
    '::ffff:100.64.0.1',
    // IPv4-translated (::ffff:0:0:0/96)
    '::ffff:0:7f00:1',
    '::ffff:0:127.0.0.1',
    '::ffff:0:169.254.169.254',
    // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    '64:ff9b::7f00:1',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b::169.254.169.254',
    '64:ff9b:0:0:0:0:0a00:0001',
    '64:ff9b:1::7f00:1',
    '64:ff9b:1::8.8.8.8',
    // IPv4-compatible (::/96)
    '::127.0.0.1',
    '::7f00:1',
    '::a9fe:a9fe',
    // Expanded and compressed loopback / unspecified
    '::1',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    '::',
    '0:0:0:0:0:0:0:0',
    // Unique-local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    'fc00::1',
    'fd12:3456:789a::1',
    'fe80::1',
    'febf::ffff',
    'ff02::1',
    // Discard-only (100::/64) and documentation (2001:db8::/32)
    '100::1',
    '100:0:0:0::abcd',
    '2001:db8::1',
    '2001:0db8:85a3::8a2e:370:7334',
    // Bracketed private IPv6
    '[::1]',
    '[::ffff:7f00:1]',
  ];

  for (const ip of blockedIpv6Cases) {
    assert.equal(
      isPrivateOrReservedIp(ip),
      true,
      `Expected ${ip} to be blocked as private/reserved`
    );
  }

  // Public IPv4, IPv6, and public embedded IPv4 must be allowed
  const publicIpCases = [
    '8.8.8.8',
    '1.1.1.1',
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
    '::ffff:8.8.8.8',
    '::ffff:0808:0808',
    '64:ff9b::8.8.8.8',
    '::8.8.8.8',
  ];

  for (const ip of publicIpCases) {
    assert.equal(
      isPrivateOrReservedIp(ip),
      false,
      `Expected public IP ${ip} to be allowed`
    );
  }

  // Fail closed on unparseable or malformed IP inputs
  const malformedCases = [
    '',
    '   ',
    'not-an-ip',
    'pod-8188.proxy.runpod.net',
    ':::1',
    '1::2::3',
    '1:2:3:4:5:6:7:8:9',
    '1:2:3:4:5:6:7',
    '256.0.0.1',
    '0127.0.0.1',
    '127.0.0.01',
    'fe80::1%eth0',
    '[::1',
    '::1]',
    'gggg::1',
  ];

  for (const bad of malformedCases) {
    assert.equal(
      isPrivateOrReservedIp(bad),
      true,
      `Expected malformed IP "${bad}" to fail closed`
    );
  }
});

test('validateCloudGpuEndpoint normalizes bracketed IPv6 hostnames and blocks raw IP literals', () => {
  const v6LoopbackCheck = validateCloudGpuEndpoint(
    'https://[::ffff:127.0.0.1]:8188',
    'https://[::ffff:127.0.0.1]:8188'
  );
  assert.equal(v6LoopbackCheck.ok, false);

  assert.equal(
    validateCloudGpuEndpoint('https://[::1]:8188', 'https://[::1]:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('https://[0:0:0:0:0:0:0:1]:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint(
      'https://[64:ff9b::a9fe:a9fe]:8188',
      'https://[64:ff9b::a9fe:a9fe]:8188'
    ).ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint(
      'https://[2606:4700:4700::1111]:8188',
      'https://[2606:4700:4700::1111]:8188'
    ).ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('https://8.8.8.8:8188', 'https://8.8.8.8:8188').ok,
    false
  );
  assert.equal(
    validateCloudGpuEndpoint('https://localhost.:8188', 'https://localhost.:8188').ok,
    false
  );
});

test('resolveSafeCloudGpuOriginWithLookup validates all DNS records and pins a public IP', async () => {
  // Dual-stack public host: validates all records and pins IPv4
  const resolved = await resolveSafeCloudGpuOriginWithLookup(
    'https://pod98abc-8188.proxy.runpod.net/system_stats',
    undefined,
    async () => [
      { address: '2606:4700:4700::1111', family: 6 },
      { address: '1.1.1.1', family: 4 },
    ]
  );
  assert.equal(resolved.normalizedOrigin, 'https://pod98abc-8188.proxy.runpod.net');
  assert.equal(resolved.hostname, 'pod98abc-8188.proxy.runpod.net');
  assert.deepEqual(resolved.pinnedIp, { address: '1.1.1.1', family: 4 });
  assert.equal(resolved.isTrustedLoopbackComfy, false);

  // Mixed public + private IPv6 record must be rejected
  await assert.rejects(
    resolveSafeCloudGpuOriginWithLookup(
      'https://pod98abc-8188.proxy.runpod.net',
      undefined,
      async () => [
        { address: '1.1.1.1', family: 4 },
        { address: '::ffff:a9fe:a9fe', family: 6 },
      ]
    ),
    /blocked private or local network/i
  );

  // NAT64 metadata record must be rejected
  await assert.rejects(
    resolveSafeCloudGpuOriginWithLookup(
      'https://pod98abc-8188.proxy.runpod.net',
      undefined,
      async () => [{ address: '64:ff9b::a9fe:a9fe', family: 6 }]
    ),
    /blocked private or local network/i
  );

  // Empty DNS response must be rejected
  await assert.rejects(
    resolveSafeCloudGpuOriginWithLookup(
      'https://pod98abc-8188.proxy.runpod.net',
      undefined,
      async () => []
    ),
    /Could not resolve/i
  );

  // Trusted same-pod loopback pins 127.0.0.1 without invoking external DNS
  let lookupCalled = false;
  const loopback = await resolveSafeCloudGpuOriginWithLookup(
    'http://127.0.0.1:8188/system_stats',
    'http://127.0.0.1:8188',
    async () => {
      lookupCalled = true;
      return [];
    }
  );
  assert.equal(lookupCalled, false);
  assert.equal(loopback.isTrustedLoopbackComfy, true);
  assert.deepEqual(loopback.pinnedIp, { address: '127.0.0.1', family: 4 });
});

test('createPinnedLookup and fetchPinnedCloudGpu enforce pinned IP, reject mismatched hostnames, and block redirects', async () => {
  const lookup = createPinnedLookup('pod98abc-8188.proxy.runpod.net', {
    address: '1.1.1.1',
    family: 4,
  });

  // Single-record callback mode
  const single = await new Promise<{ address: string; family: number | undefined }>(
    (resolve, reject) => {
      lookup('pod98abc-8188.proxy.runpod.net', {}, (err, address, family) => {
        if (err) reject(err);
        else resolve({ address: String(address), family });
      });
    }
  );
  assert.deepEqual(single, { address: '1.1.1.1', family: 4 });

  // Multi-record (all: true) callback mode used by Node 20+ autoSelectFamily
  const allMode = await new Promise<Array<{ address: string; family: number }>>(
    (resolve, reject) => {
      lookup('pod98abc-8188.proxy.runpod.net', { all: true }, (err, addresses) => {
        if (err) reject(err);
        else resolve(addresses as unknown as Array<{ address: string; family: number }>);
      });
    }
  );
  assert.deepEqual(allMode, [{ address: '1.1.1.1', family: 4 }]);

  // Unexpected hostname must fail closed
  await assert.rejects(
    new Promise<void>((resolve, reject) => {
      lookup('evil.example.com', {}, (err) => {
        if (err) reject(err);
        else resolve();
      });
    }),
    /rejected unexpected hostname/i
  );

  // End-to-end pinned HTTP request against local ephemeral server (Windows-safe 127.0.0.1:0)
  const server = http.createServer((req, res) => {
    if (req.url === '/system_stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, hostHeader: req.headers.host }));
      return;
    }
    if (req.url === '/upload/image' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            name: 'guide.png',
            contentType: req.headers['content-type'] ?? '',
            hasOverwrite: raw.includes('overwrite'),
          })
        );
      });
      return;
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const target = {
      normalizedOrigin: `http://127.0.0.1:${addr.port}`,
      hostname: '127.0.0.1',
      pinnedIp: { address: '127.0.0.1', family: 4 as const },
      isTrustedLoopbackComfy: true,
    };

    const okRes = await fetchPinnedCloudGpu(target, '/system_stats', {
      method: 'GET',
      timeoutMs: 5000,
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    const body = await okRes.json<{ ok: boolean }>();
    assert.equal(body.ok, true);

    // Multipart FormData upload through pinned client
    const form = new FormData();
    form.append('image', new Blob([Buffer.from('pngbytes')], { type: 'image/png' }), 'guide.png');
    form.append('overwrite', 'true');
    const upRes = await fetchPinnedCloudGpu(target, '/upload/image', {
      method: 'POST',
      body: form,
      timeoutMs: 5000,
    });
    assert.equal(upRes.ok, true);
    const upBody = await upRes.json<{
      name: string;
      contentType: string;
      hasOverwrite: boolean;
    }>();
    assert.equal(upBody.name, 'guide.png');
    assert.equal(upBody.contentType.includes('multipart/form-data'), true);
    assert.equal(upBody.hasOverwrite, true);

    // Redirects must be blocked
    await assert.rejects(
      fetchPinnedCloudGpu(target, '/redirect', {
        method: 'GET',
        timeoutMs: 5000,
      }),
      /Redirect responses/i
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function allocateEphemeralLoopbackPort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to allocate loopback port')));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function runProcessToCompletion(
  cmd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = 10_000
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return await new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Process timed out: ${cmd} ${args.join(' ')}`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

test('build48GbPodBootstrapScript fails closed when auth tokens are unset or whitespace-only', async (t) => {
  if (process.platform === 'win32') {
    t.skip('Offline bash execution test requires POSIX bash');
    return;
  }

  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-boot-failclosed-'));
  const binDir = path.join(runDir, 'bin');
  const workspaceDir = path.join(runDir, 'workspace');
  const comfyDir = path.join(workspaceDir, 'ComfyUI');
  const invokedMarker = path.join(runDir, 'comfy_invoked.txt');

  try {
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-VideoHelperSuite'), { recursive: true });
    fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-KJNodes'), { recursive: true });
    fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-SeedVR2_VideoUpscaler'), { recursive: true });

    const scriptPath = path.join(runDir, 'northbarn_48gb_boot.sh');
    fs.writeFileSync(scriptPath, build48GbPodBootstrapScript(), { mode: 0o755 });

    // Stub nvidia-smi reporting a 48 GB GPU so only auth gating stops execution
    fs.writeFileSync(
      path.join(binDir, 'nvidia-smi'),
      '#!/usr/bin/env bash\nif [[ "$*" == *"memory.total"* ]]; then echo "49140"; else echo "NVIDIA L40S"; fi\n',
      { mode: 0o755 }
    );

    // Fake ComfyUI/main.py that leaves a marker if ever launched
    fs.writeFileSync(
      path.join(comfyDir, 'main.py'),
      `import pathlib, sys\npathlib.Path(${JSON.stringify(invokedMarker)}).write_text(" ".join(sys.argv[1:]))\n`
    );

    // Verify bash syntax first
    const syntax = await runProcessToCompletion('bash', ['-n', scriptPath], { ...process.env });
    assert.equal(syntax.code, 0, `bash -n failed: ${syntax.stderr}`);

    // Unset both CLOUD_GPU_AUTH_TOKEN and NORTHBARN_API_TOKEN
    const envUnset: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      WORKSPACE_DIR: workspaceDir,
    };
    delete envUnset.CLOUD_GPU_AUTH_TOKEN;
    delete envUnset.NORTHBARN_API_TOKEN;

    const unsetRes = await runProcessToCompletion('bash', [scriptPath], envUnset);
    assert.notEqual(unsetRes.code, 0);
    assert.match(unsetRes.stderr, /CLOUD_GPU_AUTH_TOKEN/i);
    assert.equal(fs.existsSync(invokedMarker), false);

    // Whitespace-only tokens must also fail closed
    const envWhitespace: NodeJS.ProcessEnv = {
      ...envUnset,
      CLOUD_GPU_AUTH_TOKEN: '   \t  ',
      NORTHBARN_API_TOKEN: '  ',
    };
    const wsRes = await runProcessToCompletion('bash', [scriptPath], envWhitespace);
    assert.notEqual(wsRes.code, 0);
    assert.match(wsRes.stderr, /CLOUD_GPU_AUTH_TOKEN/i);
    assert.equal(fs.existsSync(invokedMarker), false);
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('build48GbPodBootstrapScript binds ComfyUI to 127.0.0.1:8189 behind constant-time Bearer proxy', async (t) => {
  if (process.platform === 'win32') {
    t.skip('Offline bash execution test requires POSIX bash');
    return;
  }

  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-boot-authed-'));
  const binDir = path.join(runDir, 'bin');
  const workspaceDir = path.join(runDir, 'workspace');
  const comfyDir = path.join(workspaceDir, 'ComfyUI');
  const argsFile = path.join(runDir, 'comfy_args.json');
  const proxyPort = await allocateEphemeralLoopbackPort();
  const secretToken = 'standalone-pod-bearer-token-998877';

  let child: ChildProcessWithoutNullStreams | null = null;
  let combinedOutput = '';

  try {
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-VideoHelperSuite'), { recursive: true });
    fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-KJNodes'), { recursive: true });
    fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-SeedVR2_VideoUpscaler'), { recursive: true });

    const scriptPath = path.join(runDir, 'northbarn_48gb_boot.sh');
    fs.writeFileSync(scriptPath, build48GbPodBootstrapScript(), { mode: 0o755 });

    fs.writeFileSync(
      path.join(binDir, 'nvidia-smi'),
      '#!/usr/bin/env bash\nif [[ "$*" == *"memory.total"* ]]; then echo "49140"; else echo "NVIDIA L40S"; fi\n',
      { mode: 0o755 }
    );

    // Stub git for pre-created workspace directories so pinned SHA verification succeeds offline
    fs.writeFileSync(
      path.join(binDir, 'git'),
      `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = "-C" ]; then
  dir="$2"
  shift 2
  case "$1" in
    cat-file)
      exit 0
      ;;
    checkout)
      sha="\${@: -1}"
      printf '%s\\n' "\${sha}" > "\${dir}/.fake_head"
      exit 0
      ;;
    rev-parse)
      cat "\${dir}/.fake_head"
      exit 0
      ;;
  esac
fi
exit 0
`,
      { mode: 0o755 }
    );

    // Fake ComfyUI/main.py: records CLI args and serves loopback HTTP on the passed --listen / --port
    const fakeComfyPy = `
import http.server, json, pathlib, sys
args = sys.argv[1:]
pathlib.Path(${JSON.stringify(argsFile)}).write_text(json.dumps(args))
listen_host = args[args.index("--listen") + 1]
listen_port = int(args[args.index("--port") + 1])

class FakeComfy(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *a): return
    def do_GET(self):
        payload = json.dumps({
            "path": self.path,
            "hasAuthHeader": self.headers.get("Authorization") is not None,
            "hostHeader": self.headers.get("Host"),
        }).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
    def do_POST(self):
        cl = int(self.headers.get("Content-Length") or "0")
        body = self.rfile.read(cl).decode("utf-8") if cl > 0 else ""
        payload = json.dumps({
            "path": self.path,
            "hasAuthHeader": self.headers.get("Authorization") is not None,
            "body": body,
        }).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

class ReusableServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True

ReusableServer((listen_host, listen_port), FakeComfy).serve_forever()
`;
    fs.writeFileSync(path.join(comfyDir, 'main.py'), fakeComfyPy);

    const envAuthed: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      WORKSPACE_DIR: workspaceDir,
      CLOUD_GPU_AUTH_TOKEN: secretToken,
      COMFY_PROXY_HOST: '127.0.0.1',
      COMFY_PROXY_PORT: String(proxyPort),
      // Force the embedded Python fallback proxy path (standalone pod without North Barn repo)
      NORTHBARN_HUB_DIR: path.join(runDir, 'no-repo-here'),
    };
    delete envAuthed.NORTHBARN_API_TOKEN;

    child = spawn('bash', [scriptPath], { env: envAuthed, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdout.on('data', (chunk: Buffer) => {
      combinedOutput += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      combinedOutput += chunk.toString('utf8');
    });

    const baseUrl = `http://127.0.0.1:${proxyPort}`;
    // Wait until both the proxy and fake ComfyUI are accepting requests
    const deadline = Date.now() + 8_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (fs.existsSync(argsFile)) {
        try {
          const probe = await fetch(`${baseUrl}/system_stats`, {
            headers: { Authorization: `Bearer ${secretToken}` },
          });
          if (probe.status === 200) {
            ready = true;
            break;
          }
        } catch {
          // Proxy or fake ComfyUI still starting
        }
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(ready, true, `Bootstrap proxy did not become ready. Output:\n${combinedOutput}`);

    // Verify ComfyUI/main.py received --listen 127.0.0.1 --port 8189 and never 0.0.0.0
    const recordedArgs = JSON.parse(fs.readFileSync(argsFile, 'utf8')) as string[];
    const listenIdx = recordedArgs.indexOf('--listen');
    const portIdx = recordedArgs.indexOf('--port');
    assert.notEqual(listenIdx, -1);
    assert.notEqual(portIdx, -1);
    assert.equal(recordedArgs[listenIdx + 1], '127.0.0.1');
    assert.equal(recordedArgs[portIdx + 1], '8189');
    assert.equal(recordedArgs.includes('0.0.0.0'), false);
    assert.equal(recordedArgs.includes('--highvram'), false);

    // Unauthenticated request -> 401
    const unauthRes = await fetch(`${baseUrl}/system_stats`);
    assert.equal(unauthRes.status, 401);
    assert.match(unauthRes.headers.get('www-authenticate') ?? '', /Bearer/i);
    const unauthText = await unauthRes.text();
    assert.equal(unauthText.includes(secretToken), false);

    // Wrong token -> 401
    const wrongRes = await fetch(`${baseUrl}/system_stats`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(wrongRes.status, 401);
    const wrongText = await wrongRes.text();
    assert.equal(wrongText.includes(secretToken), false);

    // Valid Bearer token GET -> 200 with Authorization stripped upstream
    const okGet = await fetch(`${baseUrl}/system_stats`, {
      headers: { Authorization: `Bearer ${secretToken}` },
    });
    assert.equal(okGet.status, 200);
    const getBody = (await okGet.json()) as {
      path: string;
      hasAuthHeader: boolean;
      hostHeader: string;
    };
    assert.equal(getBody.path, '/system_stats');
    assert.equal(getBody.hasAuthHeader, false);
    assert.equal(getBody.hostHeader, '127.0.0.1:8189');

    // Valid Bearer token POST -> 200 with body preserved and Authorization stripped
    const okPost = await fetch(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt: { node: 'ok' } }),
    });
    assert.equal(okPost.status, 200);
    const postBody = (await okPost.json()) as {
      path: string;
      hasAuthHeader: boolean;
      body: string;
    };
    assert.equal(postBody.path, '/prompt');
    assert.equal(postBody.hasAuthHeader, false);
    assert.deepEqual(JSON.parse(postBody.body), { prompt: { node: 'ok' } });
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child?.kill('SIGKILL');
          resolve();
        }, 3000);
        child?.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

const TEST_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function writeOfflineBootShims(
  binDir: string,
  logDir: string,
  options: {
    nodeMajor?: number;
    mismatchRevParse?: boolean;
  } = {}
): void {
  const curlMarker = path.join(logDir, 'curl_pipe_bash_marker.txt');
  const gitLog = path.join(logDir, 'git_calls.log');
  const pythonLog = path.join(logDir, 'python_calls.log');
  const npmLog = path.join(logDir, 'npm_calls.log');

  fs.writeFileSync(
    path.join(binDir, 'nvidia-smi'),
    '#!/usr/bin/env bash\nif [[ "$*" == *"memory.total"* ]]; then echo "49140"; else echo "NVIDIA L40S"; fi\n',
    { mode: 0o755 }
  );

  // curl shim emits an inert marker script (to -o file or stdout) so any `curl | bash` would create curl_pipe_bash_marker.txt
  fs.writeFileSync(
    path.join(binDir, 'curl'),
    `#!/usr/bin/env bash
set -euo pipefail
out_file=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-o" ] || [ "$1" = "--output" ]; then
    out_file="$2"
    shift 2
  else
    shift
  fi
done
payload='echo UNVERIFIED_REMOTE_SCRIPT_EXECUTED > "${curlMarker}"'
if [ -n "\${out_file}" ]; then
  printf '%s\\n' "\${payload}" > "\${out_file}"
else
  printf '%s\\n' "\${payload}"
fi
`,
    { mode: 0o755 }
  );

  fs.writeFileSync(
    path.join(binDir, 'git'),
    `#!/usr/bin/env bash
set -euo pipefail
printf 'git %s\\n' "$*" >> "${gitLog}"
if [ "$1" = "clone" ]; then
  target="\${@: -1}"
  mkdir -p "\${target}"
  exit 0
fi
if [ "$1" = "-C" ]; then
  dir="$2"
  shift 2
  case "$1" in
    cat-file)
      exit 0
      ;;
    fetch)
      exit 0
      ;;
    checkout)
      sha="\${@: -1}"
      mkdir -p "\${dir}"
      printf '%s\\n' "\${sha}" > "\${dir}/.fake_head"
      exit 0
      ;;
    rev-parse)
      if [ "${options.mismatchRevParse ? '1' : '0'}" = "1" ]; then
        echo "0000000000000000000000000000000000000000"
      else
        cat "\${dir}/.fake_head"
      fi
      exit 0
      ;;
  esac
fi
exit 0
`,
    { mode: 0o755 }
  );

  fs.writeFileSync(
    path.join(binDir, 'python3'),
    `#!/usr/bin/env bash
set -euo pipefail
printf 'python3 %s\\n' "$*" >> "${pythonLog}"
if [ "\${1:-}" = "-c" ]; then
  exit 1
fi
if [[ "\${1:-}" == *"main.py" ]]; then
  sleep 2
fi
exit 0
`,
    { mode: 0o755 }
  );

  fs.writeFileSync(
    path.join(binDir, 'npm'),
    `#!/usr/bin/env bash
set -euo pipefail
printf 'npm %s\\n' "$*" >> "${npmLog}"
if [ "\${1:-}" = "ci" ]; then
  mkdir -p node_modules
fi
exit 0
`,
    { mode: 0o755 }
  );

  if (options.nodeMajor !== undefined) {
    fs.writeFileSync(
      path.join(binDir, 'node'),
      `#!/usr/bin/env bash
set -euo pipefail
if [ "\${1:-}" = "-p" ]; then
  echo "${options.nodeMajor}"
  exit 0
fi
if [[ "$*" == *"comfyAuthProxy.ts"* ]]; then
  sleep 2
fi
exit 0
`,
      { mode: 0o755 }
    );
  }
}

test('start-pod.sh offline PATH-shim verification blocks curl|bash, fails fast on Node SHA-256 mismatch, pins 4 repos, and enforces pip --require-hashes + npm ci', async (t) => {
  if (process.platform === 'win32') {
    t.skip('Offline bash execution test requires POSIX bash');
    return;
  }

  const startPodSource = path.join(TEST_REPO_ROOT, 'start-pod.sh');
  const syntax = await runProcessToCompletion('bash', ['-n', startPodSource], { ...process.env });
  assert.equal(syntax.code, 0, `bash -n start-pod.sh failed: ${syntax.stderr}`);

  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-startpod-verify-'));
  try {
    // 1) Node.js < 22 triggers tarball download -> tampered payload fails fast on SHA-256 mismatch without executing payload
    const mismatchBin = path.join(runDir, 'bin-node-mismatch');
    const mismatchLogs = path.join(runDir, 'logs-node-mismatch');
    const mismatchWorkspace = path.join(runDir, 'ws-node-mismatch');
    fs.mkdirSync(mismatchBin, { recursive: true });
    fs.mkdirSync(mismatchLogs, { recursive: true });
    writeOfflineBootShims(mismatchBin, mismatchLogs, { nodeMajor: 20 });

    const mismatchRes = await runProcessToCompletion('bash', [startPodSource], {
      ...process.env,
      PATH: `${mismatchBin}:${process.env.PATH ?? ''}`,
      WORKSPACE_DIR: mismatchWorkspace,
      NORTHBARN_API_TOKEN: 'test-pod-token-1234',
      NODE_INSTALL_PREFIX: path.join(runDir, 'node-prefix'),
    });
    assert.notEqual(mismatchRes.code, 0, 'Expected non-zero exit on Node.js tarball SHA-256 mismatch');
    assert.match(mismatchRes.stderr, /SHA-256/i);
    assert.equal(fs.existsSync(path.join(mismatchLogs, 'curl_pipe_bash_marker.txt')), false);

    // 2) Fresh persistent volume with Node 22: clones & checks out all 4 pinned 40-hex SHAs, runs pip --require-hashes and npm ci
    const podBin = path.join(runDir, 'bin-pod');
    const podLogs = path.join(runDir, 'logs-pod');
    const podWorkspace = path.join(runDir, 'ws-pod');
    const hubDir = path.join(runDir, 'hub');
    fs.mkdirSync(podBin, { recursive: true });
    fs.mkdirSync(podLogs, { recursive: true });
    fs.mkdirSync(hubDir, { recursive: true });

    fs.copyFileSync(startPodSource, path.join(hubDir, 'start-pod.sh'));
    fs.copyFileSync(path.join(TEST_REPO_ROOT, 'package.json'), path.join(hubDir, 'package.json'));
    fs.copyFileSync(path.join(TEST_REPO_ROOT, 'package-lock.json'), path.join(hubDir, 'package-lock.json'));
    fs.copyFileSync(
      path.join(TEST_REPO_ROOT, 'requirements-pod.lock'),
      path.join(hubDir, 'requirements-pod.lock')
    );

    writeOfflineBootShims(podBin, podLogs, { nodeMajor: 22 });

    const podEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${podBin}:${process.env.PATH ?? ''}`,
      WORKSPACE_DIR: podWorkspace,
      NORTHBARN_API_TOKEN: 'test-pod-token-1234',
      START_POD_EXIT_AFTER_READY: '1',
    };
    const podRes = await runProcessToCompletion('bash', [path.join(hubDir, 'start-pod.sh')], podEnv);
    assert.equal(podRes.code, 0, `start-pod.sh failed: ${podRes.stderr}\n${podRes.stdout}`);

    assert.equal(fs.existsSync(path.join(podLogs, 'curl_pipe_bash_marker.txt')), false);

    const gitLogLines = fs
      .readFileSync(path.join(podLogs, 'git_calls.log'), 'utf8')
      .trim()
      .split('\n');
    const cloneCalls = gitLogLines.filter((line) => /^git clone /.test(line));
    const checkoutCalls = gitLogLines.filter((line) =>
      /^git -C .* checkout --detach [0-9a-f]{40}\b/.test(line)
    );
    assert.equal(cloneCalls.length, 4);
    assert.equal(checkoutCalls.length, 4);
    for (const repo of Object.values(POD_PINNED_REPOS)) {
      assert.ok(
        checkoutCalls.some((line) => line.includes(repo.commit)),
        `Expected checkout for ${repo.name} (${repo.commit})`
      );
    }

    const pythonLog = fs.readFileSync(path.join(podLogs, 'python_calls.log'), 'utf8');
    assert.equal(
      pythonLog.includes(
        `python3 -m pip install --no-cache-dir --require-hashes -r ${path.join(hubDir, 'requirements-pod.lock')}`
      ),
      true
    );
    assert.equal(pythonLog.includes('--listen 127.0.0.1 --port 8189'), true);
    assert.equal(pythonLog.includes('--highvram'), false);

    const npmLog = fs.readFileSync(path.join(podLogs, 'npm_calls.log'), 'utf8');
    assert.equal(npmLog.includes('npm ci'), true);
    assert.equal(npmLog.includes('npm install'), false);

    // 3) Re-run on existing persistent volume: preserves /workspace/models and still checks out all 4 pinned SHAs
    const sentinelModel = path.join(podWorkspace, 'models', 'sentinel.safetensors');
    fs.writeFileSync(sentinelModel, 'weights-v1');
    fs.writeFileSync(path.join(podLogs, 'git_calls.log'), '');

    const rerunRes = await runProcessToCompletion('bash', [path.join(hubDir, 'start-pod.sh')], podEnv);
    assert.equal(rerunRes.code, 0, `start-pod.sh rerun failed: ${rerunRes.stderr}`);
    assert.equal(fs.readFileSync(sentinelModel, 'utf8'), 'weights-v1');

    const rerunCheckoutCalls = fs
      .readFileSync(path.join(podLogs, 'git_calls.log'), 'utf8')
      .trim()
      .split('\n')
      .filter((line) => /^git -C .* checkout --detach [0-9a-f]{40}\b/.test(line));
    assert.equal(rerunCheckoutCalls.length, 4);
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('build48GbPodBootstrapScript offline PATH-shim verification pins all 4 repos to 40-hex SHAs and fails closed on commit mismatch', async (t) => {
  if (process.platform === 'win32') {
    t.skip('Offline bash execution test requires POSIX bash');
    return;
  }

  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-genboot-verify-'));
  try {
    const scriptPath = path.join(runDir, 'northbarn_48gb_boot.sh');
    fs.writeFileSync(scriptPath, build48GbPodBootstrapScript(), { mode: 0o755 });

    const syntax = await runProcessToCompletion('bash', ['-n', scriptPath], { ...process.env });
    assert.equal(syntax.code, 0, `bash -n failed: ${syntax.stderr}`);

    // 1) Fresh volume run with PATH shims
    const genBin = path.join(runDir, 'bin-gen');
    const genLogs = path.join(runDir, 'logs-gen');
    const genWorkspace = path.join(runDir, 'ws-gen');
    fs.mkdirSync(genBin, { recursive: true });
    fs.mkdirSync(genLogs, { recursive: true });
    writeOfflineBootShims(genBin, genLogs, { nodeMajor: 22 });

    const genRes = await runProcessToCompletion('bash', [scriptPath], {
      ...process.env,
      PATH: `${genBin}:${process.env.PATH ?? ''}`,
      WORKSPACE_DIR: genWorkspace,
      CLOUD_GPU_AUTH_TOKEN: 'test-bootstrap-token-5678',
      NORTHBARN_HUB_DIR: path.join(runDir, 'no-hub'),
    });
    assert.equal(genRes.code, 0, `Bootstrap script failed: ${genRes.stderr}\n${genRes.stdout}`);
    assert.equal(fs.existsSync(path.join(genLogs, 'curl_pipe_bash_marker.txt')), false);

    const gitLogLines = fs
      .readFileSync(path.join(genLogs, 'git_calls.log'), 'utf8')
      .trim()
      .split('\n');
    const cloneCalls = gitLogLines.filter((line) => /^git clone /.test(line));
    const checkoutCalls = gitLogLines.filter((line) =>
      /^git -C .* checkout --detach [0-9a-f]{40}\b/.test(line)
    );
    assert.equal(cloneCalls.length, 4);
    assert.equal(checkoutCalls.length, 4);
    for (const repo of Object.values(POD_PINNED_REPOS)) {
      assert.ok(
        checkoutCalls.some((line) => line.includes(repo.commit)),
        `Expected checkout for ${repo.name} (${repo.commit})`
      );
    }

    // 2) Mismatched rev-parse HEAD must abort before launching ComfyUI
    const badBin = path.join(runDir, 'bin-bad');
    const badLogs = path.join(runDir, 'logs-bad');
    const badWorkspace = path.join(runDir, 'ws-bad');
    fs.mkdirSync(badBin, { recursive: true });
    fs.mkdirSync(badLogs, { recursive: true });
    writeOfflineBootShims(badBin, badLogs, { nodeMajor: 22, mismatchRevParse: true });

    const badRes = await runProcessToCompletion('bash', [scriptPath], {
      ...process.env,
      PATH: `${badBin}:${process.env.PATH ?? ''}`,
      WORKSPACE_DIR: badWorkspace,
      CLOUD_GPU_AUTH_TOKEN: 'test-bootstrap-token-5678',
      NORTHBARN_HUB_DIR: path.join(runDir, 'no-hub'),
    });
    assert.notEqual(badRes.code, 0, 'Expected non-zero exit when rev-parse HEAD does not match pinned SHA');
    assert.match(badRes.stderr, /Commit verification failed/i);
    assert.equal(fs.existsSync(path.join(badLogs, 'python_calls.log')), false);
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('parseComfySystemStats fails closed with unverified_vram and connected: false when devices are empty or VRAM is 0', () => {
  const emptyObj = parseComfySystemStats({});
  assert.equal(emptyObj.connected, false);
  assert.equal(emptyObj.tierVerdict, 'unverified_vram');
  assert.equal(emptyObj.vramTotalMiB, 0);
  assert.match(emptyObj.tierSummary, /Unverified VRAM/i);

  const nullInput = parseComfySystemStats(null);
  assert.equal(nullInput.connected, false);
  assert.equal(nullInput.tierVerdict, 'unverified_vram');

  const emptyDevices = parseComfySystemStats({
    system: { comfyui_version: '0.3.18' },
    devices: [],
  });
  assert.equal(emptyDevices.connected, false);
  assert.equal(emptyDevices.tierVerdict, 'unverified_vram');

  const zeroVram = parseComfySystemStats({
    system: { comfyui_version: '0.3.18' },
    devices: [{ name: 'cuda:0 NVIDIA L40S', vram_total: 0, vram_free: 0 }],
  });
  assert.equal(zeroVram.connected, false);
  assert.equal(zeroVram.tierVerdict, 'unverified_vram');

  const negativeVram = parseComfySystemStats({
    system: { comfyui_version: '0.3.18' },
    devices: [{ name: 'cuda:0 NVIDIA L40S', vram_total: -1024, vram_free: 0 }],
  });
  assert.equal(negativeVram.connected, false);
  assert.equal(negativeVram.tierVerdict, 'unverified_vram');

  const valid80Gb = parseComfySystemStats({
    system: { comfyui_version: '0.3.18' },
    devices: [
      {
        name: 'cuda:0 NVIDIA H100 80GB',
        vram_total: 80 * 1024 ** 3,
        vram_free: 76 * 1024 ** 3,
      },
    ],
  });
  assert.equal(valid80Gb.connected, true);
  assert.equal(valid80Gb.tierVerdict, 'ultra_80gb_plus');
});

test('parseRunpodPodsResponse fails closed on non-JSON HTTP 200 and malformed payloads', () => {
  const htmlHttp200 = parseRunpodPodsResponse(true, 200, null);
  assert.equal(htmlHttp200.state, 'config_error');
  assert.deepEqual(htmlHttp200.pods, []);
  assert.match(htmlHttp200.message ?? '', /invalid RunPod pods response/i);

  const missingPodsArray = parseRunpodPodsResponse(true, 200, {
    state: 'connected',
    pods: 'not-an-array',
  });
  assert.equal(missingPodsArray.state, 'config_error');
  assert.deepEqual(missingPodsArray.pods, []);

  const wrongState = parseRunpodPodsResponse(true, 200, {
    state: 'unreachable',
    reason: 'RunPod GraphQL timed out',
    pods: [],
  });
  assert.equal(wrongState.state, 'unreachable');
  assert.equal(wrongState.hasRunpodApiKey, true);
  assert.match(wrongState.message ?? '', /timed out/i);

  const validConnected = parseRunpodPodsResponse(true, 200, {
    state: 'connected',
    clientBalance: 14.5,
    pods: [],
  });
  assert.equal(validConnected.state, 'connected');
  assert.equal(validConnected.hasRunpodApiKey, true);
  assert.deepEqual(validConnected.pods, []);
  assert.match(validConnected.message ?? '', /\$14\.50 credit/);
});

test('parseRunpodDispatchResponse requires res.ok, dispatched: true, and a real jobId', () => {
  const http502 = parseRunpodDispatchResponse(false, 502, {
    error: 'RunPod GraphQL API returned HTTP 401.',
  });
  assert.deepEqual(http502, {
    outcome: 'error',
    error: 'RunPod GraphQL API returned HTTP 401.',
  });

  const nonJson502 = parseRunpodDispatchResponse(false, 502, null);
  assert.equal(nonJson502.outcome, 'error');
  assert.match(nonJson502.error, /HTTP 502/);

  const missingJobId = parseRunpodDispatchResponse(true, 200, {
    dispatched: true,
    jobId: '   ',
  });
  assert.equal(missingJobId.outcome, 'error');
  assert.match(missingJobId.error, /jobId/i);

  const localOnly = parseRunpodDispatchResponse(true, 200, {
    dispatched: false,
    mode: 'shotpack_export_ready',
    message: 'RunPod API key is not attached yet.',
  });
  assert.deepEqual(localOnly, {
    outcome: 'local_only',
    message: 'RunPod API key is not attached yet.',
  });

  const validQueued = parseRunpodDispatchResponse(true, 200, {
    dispatched: true,
    jobId: 'rp-real-987654',
  });
  assert.deepEqual(validQueued, {
    outcome: 'queued',
    jobId: 'rp-real-987654',
  });
});

test('nextJobPollFailureState pauses polling after 3 consecutive failures with error detail', () => {
  const f1 = nextJobPollFailureState(0, 'HTTP 502');
  assert.equal(f1.pollFailureCount, 1);
  assert.equal(f1.pollPaused, false);
  assert.equal(f1.error, undefined);

  const f2 = nextJobPollFailureState(f1.pollFailureCount, 'HTTP 502');
  assert.equal(f2.pollFailureCount, 2);
  assert.equal(f2.pollPaused, false);
  assert.equal(f2.error, undefined);

  const f3 = nextJobPollFailureState(f2.pollFailureCount, 'HTTP 502');
  assert.equal(f3.pollFailureCount, 3);
  assert.equal(f3.pollPaused, true);
  assert.match(f3.error ?? '', /3 consecutive failures.*HTTP 502/);
});

test('POST /api/cloud-gpu/free-vram returns telemetry: null with warning on /system_stats failure and keeps SSRF guards', () => {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const repoRoot = path.resolve(__dirname, '../..');
  const serverSource = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');
  const routeStart = serverSource.indexOf("app.post('/api/cloud-gpu/free-vram'");
  assert.ok(routeStart >= 0, 'server.ts must define POST /api/cloud-gpu/free-vram');
  const routeEnd = serverSource.indexOf("app.post('/api/cloud-gpu/submit'", routeStart);
  assert.ok(routeEnd > routeStart, 'Could not locate end of POST /api/cloud-gpu/free-vram');
  const routeBlock = serverSource.slice(routeStart, routeEnd);

  assert.match(routeBlock, /resolveSafeCloudGpuOrigin/);
  assert.match(routeBlock, /fetchPinnedCloudGpu/);
  assert.doesNotMatch(
    routeBlock,
    /statsRes\.ok\s*\?\s*await\s+statsRes\.json\(\)\s*:\s*\{\}/,
    'free-vram must never fall back to {} on /system_stats failure'
  );
  assert.match(routeBlock, /let\s+telemetry\b[^=]*=\s*null/);
  assert.match(routeBlock, /warning/);
});

test('estimate48GbJobRun and build48GbComfyWorkflow fail closed with DomainValidationError on unknown cardId, pipelineId, or vacePresetId', async () => {
  const { DomainValidationError } = await import('../hub/studioValidators');

  assert.throws(
    () =>
      estimate48GbJobRun(
        'rtx4090_24gb' as unknown as Parameters<typeof estimate48GbJobRun>[0],
        'wan22_vace_48gb'
      ),
    (err: unknown) => err instanceof DomainValidationError && err.field === 'cardId'
  );
  assert.throws(
    () =>
      estimate48GbJobRun(
        'a40_48gb',
        'unknown_pipeline' as unknown as Parameters<typeof estimate48GbJobRun>[1]
      ),
    (err: unknown) => err instanceof DomainValidationError && err.field === 'pipelineId'
  );
  assert.throws(
    () =>
      build48GbComfyWorkflow({
        pipelineId: 'bogus_pipeline' as unknown as Parameters<
          typeof build48GbComfyWorkflow
        >[0]['pipelineId'],
        prompt: 'Test prompt',
      }),
    (err: unknown) => err instanceof DomainValidationError && err.field === 'pipelineId'
  );
  assert.throws(
    () =>
      build48GbComfyWorkflow({
        pipelineId: 'wan22_vace_48gb',
        prompt: 'Test prompt',
        vacePresetId: 'stiff_096' as unknown as Parameters<
          typeof build48GbComfyWorkflow
        >[0]['vacePresetId'],
      }),
    (err: unknown) => err instanceof DomainValidationError && err.field === 'vacePresetId'
  );
});

test('openPinnedCloudGpuStream resolves on headers, enforces SSRF/redirect/size/timeout guards, and keeps arrayBuffers bounded', async () => {
  const gate: { releaseSecondChunk: (() => void) | null } = {
    releaseSecondChunk: null,
  };
  let abortedUpstreamEarly = false;
  const oneMib = Buffer.alloc(1024 * 1024, 0x5a);

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

    if (reqUrl.pathname === '/gated') {
      const part1 = Buffer.from('FIRST-PART');
      const part2 = Buffer.from('SECOND-PART');
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(part1.length + part2.length),
      });
      res.write(part1);
      gate.releaseSecondChunk = () => {
        if (!res.destroyed && !res.writableEnded) {
          res.end(part2);
        }
      };
      return;
    }

    if (reqUrl.pathname === '/redirect') {
      res.writeHead(302, { Location: 'https://example.com/evil' });
      res.end();
      return;
    }

    if (reqUrl.pathname === '/oversized-header') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': '2048',
      });
      res.flushHeaders();
      return;
    }

    if (reqUrl.pathname === '/oversized-chunked') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.write(Buffer.alloc(1024, 0x33));
      res.end(Buffer.alloc(1024, 0x44));
      return;
    }

    if (reqUrl.pathname === '/slow-stream') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(64 * 1024 * 1024),
      });
      res.write(Buffer.from('START'));
      let chunks = 0;
      const interval = setInterval(() => {
        if (res.destroyed || res.writableEnded) {
          clearInterval(interval);
          return;
        }
        chunks += 1;
        res.write(oneMib);
        if (chunks >= 60) {
          clearInterval(interval);
          res.end();
        }
      }, 20);
      res.on('close', () => {
        clearInterval(interval);
        if (chunks < 60) {
          abortedUpstreamEarly = true;
        }
      });
      return;
    }

    if (reqUrl.pathname === '/large-stream') {
      const totalChunks = 48; // 48 MiB
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': String(totalChunks * oneMib.length),
      });
      let sent = 0;
      const writeMore = () => {
        while (sent < totalChunks && !res.destroyed) {
          sent += 1;
          if (!res.write(oneMib)) {
            res.once('drain', writeMore);
            return;
          }
        }
        if (sent >= totalChunks && !res.destroyed) {
          res.end();
        }
      };
      writeMore();
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const target = {
    normalizedOrigin: `http://127.0.0.1:${addr.port}`,
    hostname: '127.0.0.1',
    pinnedIp: { address: '127.0.0.1', family: 4 as const },
    isTrustedLoopbackComfy: true,
  };

  try {
    // 1. Resolves as soon as headers arrive and streams chunk 1 before chunk 2 is sent
    const gatedRes = await openPinnedCloudGpuStream(target, '/gated', {
      timeoutMs: 5000,
      maxResponseBytes: 1024,
    });
    assert.equal(gatedRes.ok, true);
    assert.equal(gatedRes.status, 200);
    assert.equal(gatedRes.declaredLength, 21);

    const receivedChunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      gatedRes.stream.on('data', (chunk: Buffer) => {
        receivedChunks.push(chunk);
        if (receivedChunks.length === 1) {
          assert.equal(chunk.toString('utf8'), 'FIRST-PART');
          gate.releaseSecondChunk?.();
        }
      });
      gatedRes.stream.on('end', () => resolve());
      gatedRes.stream.on('error', reject);
    });
    gatedRes.cleanup();
    assert.equal(Buffer.concat(receivedChunks).toString('utf8'), 'FIRST-PARTSECOND-PART');

    // 2. Blocks 3xx redirects
    await assert.rejects(
      () => openPinnedCloudGpuStream(target, '/redirect', { timeoutMs: 5000 }),
      /Redirect responses \(HTTP 302\) are blocked/
    );

    // 3. Enforces origin-change and HTTPS security pre-checks
    await assert.rejects(
      () => openPinnedCloudGpuStream(target, 'https://evil.example.com/view'),
      /attempted to change origin/
    );
    await assert.rejects(
      () =>
        openPinnedCloudGpuStream(
          {
            normalizedOrigin: `http://127.0.0.1:${addr.port}`,
            hostname: '127.0.0.1',
            pinnedIp: { address: '127.0.0.1', family: 4 },
            isTrustedLoopbackComfy: false,
          },
          '/gated'
        ),
      /Non-HTTPS Cloud GPU requests are only permitted/
    );

    // 4. Rejects oversized declared Content-Length before streaming body
    await assert.rejects(
      () =>
        openPinnedCloudGpuStream(target, '/oversized-header', {
          maxResponseBytes: 1024,
          timeoutMs: 5000,
        }),
      (err: unknown) =>
        err instanceof PinnedCloudGpuResponseTooLargeError &&
        err.source === 'content-length'
    );

    // 5. Oversized chunked stream via fetchPinnedCloudGpu rejects with source='stream'
    await assert.rejects(
      () =>
        fetchPinnedCloudGpu(target, '/oversized-chunked', {
          maxResponseBytes: 1024,
          timeoutMs: 5000,
        }),
      (err: unknown) =>
        err instanceof PinnedCloudGpuResponseTooLargeError &&
        err.source === 'stream'
    );

    // 6. Calling abort() mid-stream terminates upstream early and cleans up
    abortedUpstreamEarly = false;
    const abortRes = await openPinnedCloudGpuStream(target, '/slow-stream', {
      timeoutMs: 5000,
      maxResponseBytes: MAX_CLOUD_GPU_ARTIFACT_BYTES,
    });
    await new Promise<void>((resolve) => {
      abortRes.stream.once('data', () => {
        abortRes.abort();
        resolve();
      });
    });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(abortedUpstreamEarly, true);

    // 7. Timeout after headers arrive destroys the stream cleanly
    const timeoutRes = await openPinnedCloudGpuStream(target, '/slow-stream', {
      timeoutMs: 120,
      maxResponseBytes: MAX_CLOUD_GPU_ARTIFACT_BYTES,
    });
    await assert.rejects(
      () =>
        new Promise<void>((resolve, reject) => {
          timeoutRes.stream.on('data', () => {});
          timeoutRes.stream.on('end', resolve);
          timeoutRes.stream.on('error', reject);
        }),
      /timed out after 120ms/
    );
    timeoutRes.cleanup();

    // 8. Peak arrayBuffers memory stays bounded while streaming 48 MiB
    // Sweep dead socket ArrayBuffers deterministically across large-heap V8 hosts (e.g. Windows workstations)
    v8.setFlagsFromString('--expose_gc');
    const forceGc = vm.runInNewContext('gc') as () => void;
    forceGc();
    const baselineArrayBuffers = process.memoryUsage().arrayBuffers;
    let peakDelta = 0;
    let totalStreamed = 0;
    let bytesSinceGc = 0;
    const largeRes = await openPinnedCloudGpuStream(target, '/large-stream', {
      timeoutMs: 15000,
      maxResponseBytes: MAX_CLOUD_GPU_ARTIFACT_BYTES,
    });
    assert.equal(largeRes.declaredLength, 48 * 1024 * 1024);
    await new Promise<void>((resolve, reject) => {
      largeRes.stream.on('data', (chunk: Buffer) => {
        totalStreamed += chunk.byteLength;
        bytesSinceGc += chunk.byteLength;
        if (bytesSinceGc >= 4 * 1024 * 1024) {
          forceGc();
          bytesSinceGc = 0;
          const delta = process.memoryUsage().arrayBuffers - baselineArrayBuffers;
          if (delta > peakDelta) peakDelta = delta;
        }
      });
      largeRes.stream.on('end', resolve);
      largeRes.stream.on('error', reject);
    });
    forceGc();
    const finalDelta = process.memoryUsage().arrayBuffers - baselineArrayBuffers;
    if (finalDelta > peakDelta) peakDelta = finalDelta;
    largeRes.cleanup();
    assert.equal(totalStreamed, 48 * 1024 * 1024);
    assert.ok(
      peakDelta < 32 * 1024 * 1024,
      `Expected streaming arrayBuffers delta (${peakDelta} bytes) to stay well below 48 MiB payload`
    );
  } finally {
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  }
});

test('POST /api/cloud-gpu/download-output streams first bytes immediately, spools chunked files cleanly, maps 502, destroys truncated streams, and aborts upstream on client disconnect', async () => {
  const oneMib = Buffer.alloc(1024 * 1024, 0x6b);
  const gate: { releaseSecondChunk: (() => void) | null } = {
    releaseSecondChunk: null,
  };
  let disconnectAbortedEarly = false;
  let disconnectBytesWritten = 0;

  const { server: mockUpstream, port: upstreamPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const filename = reqUrl.searchParams.get('filename') || '';

      if (filename === 'gated_stream.png') {
        const first = Buffer.from('CHUNK-ONE!');
        const second = Buffer.from('CHUNK-TWO!');
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': String(first.length + second.length),
        });
        res.write(first);
        gate.releaseSecondChunk = () => {
          if (!res.destroyed && !res.writableEnded) {
            res.end(second);
          }
        };
        return;
      }

      if (filename === 'chunked_video.mp4') {
        res.writeHead(200, { 'Content-Type': 'video/mp4' });
        res.write(Buffer.from('MP4-HEAD-'));
        res.end(Buffer.from('MP4-TAIL'));
        return;
      }

      if (filename === 'chunked_overflow.mp4') {
        res.writeHead(200, { 'Content-Type': 'video/mp4' });
        const totalChunks = 125;
        let sent = 0;
        let stopped = false;
        res.on('close', () => {
          stopped = true;
        });
        const pump = () => {
          while (!stopped && !res.destroyed && sent < totalChunks) {
            sent += 1;
            if (!res.write(oneMib)) {
              res.once('drain', pump);
              return;
            }
          }
          if (!stopped && !res.destroyed && sent >= totalChunks) {
            res.end();
          }
        };
        pump();
        return;
      }

      if (filename === 'upstream_error.png') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Internal ComfyUI error');
        return;
      }

      if (filename === 'truncated_midstream.png') {
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': '4096',
        });
        res.write(Buffer.alloc(32, 0xaa));
        setTimeout(() => {
          res.socket?.destroy();
        }, 30);
        return;
      }

      if (filename === 'client_disconnect.mp4') {
        const totalChunks = 64;
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': String(totalChunks * oneMib.length),
        });
        let sent = 0;
        let stopped = false;
        res.on('close', () => {
          stopped = true;
          if (sent < totalChunks) {
            disconnectAbortedEarly = true;
          }
        });
        const interval = setInterval(() => {
          if (stopped || res.destroyed || res.writableEnded) {
            clearInterval(interval);
            return;
          }
          sent += 1;
          disconnectBytesWritten += oneMib.length;
          res.write(oneMib);
          if (sent >= totalChunks) {
            clearInterval(interval);
            res.end();
          }
        }, 25);
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'northbarn-stream-download-')
  );
  const spoolTmpDir = path.join(tmpDir, 'spool-tmp');
  fs.mkdirSync(spoolTmpDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'hub.db');
  const upstreamOrigin = `http://127.0.0.1:${upstreamPort}`;

  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(serverPort),
      NORTHBARN_DB_PATH: dbPath,
      CLOUD_GPU_COMFY_URL: upstreamOrigin,
      TMPDIR: spoolTmpDir,
      TEMP: spoolTmpDir,
      TMP: spoolTmpDir,
    }),
    shell: false,
  });

  const listLeftoverSpoolFiles = () =>
    fs
      .readdirSync(spoolTmpDir)
      .filter((name) => name.startsWith('northbarn-gpu-artifact-'));

  const waitForNoLeftoverSpoolFiles = async (timeoutMs = 1000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (listLeftoverSpoolFiles().length === 0) return;
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.deepEqual(listLeftoverSpoolFiles(), []);
  };

  try {
    await waitForServerReady(serverPort, child);
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    // 1. Known-length direct streaming delivers first chunk before upstream sends second chunk
    const gatedRes = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        filename: 'gated_stream.png',
      }),
    });
    assert.equal(gatedRes.status, 200);
    assert.equal(gatedRes.headers.get('content-type'), 'image/png');
    assert.equal(gatedRes.headers.get('content-length'), '20');
    assert.equal(gatedRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(
      gatedRes.headers.get('content-disposition'),
      'attachment; filename="gated_stream.png"'
    );

    const reader = gatedRes.body!.getReader();
    const firstRead = await reader.read();
    assert.equal(firstRead.done, false);
    assert.equal(
      Buffer.from(firstRead.value!).toString('utf8'),
      'CHUNK-ONE!',
      'Expected first chunk to stream immediately before upstream finishes'
    );
    // Now release the second chunk from upstream
    gate.releaseSecondChunk?.();
    const restChunks: Uint8Array[] = [firstRead.value!];
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (next.value) restChunks.push(next.value);
    }
    assert.equal(
      Buffer.concat(restChunks).toString('utf8'),
      'CHUNK-ONE!CHUNK-TWO!'
    );
    assert.deepEqual(listLeftoverSpoolFiles(), []);

    // 2. Unknown-length chunked stream spools to temp file, sets Content-Length, and deletes temp file
    const chunkedRes = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        filename: 'chunked_video.mp4',
      }),
    });
    assert.equal(chunkedRes.status, 200);
    assert.equal(chunkedRes.headers.get('content-type'), 'video/mp4');
    assert.equal(chunkedRes.headers.get('content-length'), '17');
    assert.equal(await chunkedRes.text(), 'MP4-HEAD-MP4-TAIL');
    await waitForNoLeftoverSpoolFiles();

    // 3. Oversized chunked stream returns HTTP 413 JSON and deletes temp spool file
    const overflowRes = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        filename: 'chunked_overflow.mp4',
      }),
    });
    assert.equal(overflowRes.status, 413);
    const overflowJson = (await overflowRes.json()) as { error?: string };
    assert.match(overflowJson.error ?? '', /120 MB/i);
    assert.deepEqual(listLeftoverSpoolFiles(), []);

    // 4. Upstream non-OK status maps to HTTP 502
    const errRes = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        filename: 'upstream_error.png',
      }),
    });
    assert.equal(errRes.status, 502);
    const errJson = (await errRes.json()) as { error?: string };
    assert.match(errJson.error ?? '', /HTTP 500/);

    // 5. Upstream failure after headersSent destroys downstream response so client rejects truncated file
    const truncatedRes = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        filename: 'truncated_midstream.png',
      }),
    });
    assert.equal(truncatedRes.status, 200);
    await assert.rejects(() => truncatedRes.arrayBuffer());

    // 6. Client disconnect mid-stream aborts upstream early
    const controller = new AbortController();
    const abortRes = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        filename: 'client_disconnect.mp4',
      }),
      signal: controller.signal,
    });
    assert.equal(abortRes.status, 200);
    const abortReader = abortRes.body!.getReader();
    const firstSlice = await abortReader.read();
    assert.equal(firstSlice.done, false);
    controller.abort();
    await abortReader.cancel().catch(() => {
      // intentional: test teardown cancel on already-aborted reader
    });

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(
      disconnectAbortedEarly,
      true,
      'Expected upstream stream to abort early when client disconnected'
    );
    assert.ok(
      disconnectBytesWritten < 32 * 1024 * 1024,
      `Expected upstream bytes written (${disconnectBytesWritten}) to stop well before 64 MiB`
    );
    assert.deepEqual(listLeftoverSpoolFiles(), []);
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockUpstream.closeAllConnections?.();
      mockUpstream.close(() => resolve());
    });
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('CloudGpuDrawer defers /api/cloud-gpu/config and /api/runpod/pods until first open and preserves all RunPod status states', async () => {
  // 1. Closed drawer renders empty markup and source gates config fetch on hasOpened
  const closedMarkup = renderToStaticMarkup(
    React.createElement(CloudGpuDrawer, {
      open: false,
      onClose: () => {},
      isDarkTheme: true,
      workspace: 'world',
      defaultPromptSeed: 'Starlight clearing',
      defaultSlug: 'starlight_clearing',
      onCaptureViewportPng: () => ({
        ok: false as const,
        reason: 'canvas_not_ready' as const,
        message: '3D canvas is still initializing—try again in a moment.',
      }),
      onMountForgedGlb: async () => {},
    })
  );
  assert.equal(closedMarkup, '');

  const drawerSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'CloudGpuDrawer.tsx'),
    'utf8'
  );
  assert.match(drawerSource, /const \[hasOpened, setHasOpened\] = useState\(open\);/);
  assert.match(drawerSource, /if \(!hasOpened\) return;/);

  // 2. First-open config loader fetches /api/cloud-gpu/config once and chains /api/runpod/pods only when configured
  const fetchedUrls: string[] = [];
  let refreshedPodsCount = 0;
  let defaultUrl = '';
  let hasServerToken = false;
  let hasHfToken = false;
  let hasRunpodKey = false;
  let notConfiguredCount = 0;
  let configErrorMsg = '';

  const fakeFetchConfigured = (async (input: string | URL | Request) => {
    fetchedUrls.push(String(input));
    return new Response(
      JSON.stringify({
        defaultEndpointUrl: 'https://pod98abc-8188.proxy.runpod.net',
        hasServerAuthToken: true,
        hasHfToken: true,
        hasRunpodApiKey: true,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  await loadCloudGpuConfigOnce(
    fakeFetchConfigured,
    {
      onServerDefaultUrl: (u) => {
        defaultUrl = u;
      },
      onHasServerAuthToken: (v) => {
        hasServerToken = v;
      },
      onHasHfToken: (v) => {
        hasHfToken = v;
      },
      onHasRunpodApiKey: (v) => {
        hasRunpodKey = v;
      },
      onNotConfigured: () => {
        notConfiguredCount += 1;
      },
      onRefreshRunpodPods: () => {
        refreshedPodsCount += 1;
      },
      onConfigError: (msg) => {
        configErrorMsg = msg;
      },
    },
    () => false
  );

  assert.deepEqual(fetchedUrls, ['/api/cloud-gpu/config']);
  assert.equal(defaultUrl, 'https://pod98abc-8188.proxy.runpod.net');
  assert.equal(hasServerToken, true);
  assert.equal(hasHfToken, true);
  assert.equal(hasRunpodKey, true);
  assert.equal(refreshedPodsCount, 1);
  assert.equal(notConfiguredCount, 0);
  assert.equal(configErrorMsg, '');

  // 3. When hasRunpodApiKey is false, sets not_configured without calling /api/runpod/pods
  refreshedPodsCount = 0;
  notConfiguredCount = 0;
  const fakeFetchUnconfigured = (async () =>
    new Response(
      JSON.stringify({
        defaultEndpointUrl: null,
        hasServerAuthToken: false,
        hasHfToken: false,
        hasRunpodApiKey: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  await loadCloudGpuConfigOnce(
    fakeFetchUnconfigured,
    {
      onServerDefaultUrl: () => {},
      onHasServerAuthToken: () => {},
      onHasHfToken: () => {},
      onHasRunpodApiKey: (v) => {
        hasRunpodKey = v;
      },
      onNotConfigured: () => {
        notConfiguredCount += 1;
      },
      onRefreshRunpodPods: () => {
        refreshedPodsCount += 1;
      },
      onConfigError: () => {},
    },
    () => false
  );
  assert.equal(hasRunpodKey, false);
  assert.equal(refreshedPodsCount, 0);
  assert.equal(notConfiguredCount, 1);

  // 4. Config route failure surfaces honest config_error message
  const fakeFetchErr = (async () =>
    new Response('server down', { status: 503 })) as typeof fetch;
  await loadCloudGpuConfigOnce(
    fakeFetchErr,
    {
      onServerDefaultUrl: () => {},
      onHasServerAuthToken: () => {},
      onHasHfToken: () => {},
      onHasRunpodApiKey: () => {},
      onNotConfigured: () => {},
      onRefreshRunpodPods: () => {},
      onConfigError: (msg) => {
        configErrorMsg = msg;
      },
    },
    () => false
  );
  assert.match(configErrorMsg, /HTTP 503/);
});

test('CloudGpuDrawer polling loop polls 3 concurrent pending jobs in parallel without overlapping ticks, skips unchanged state updates, and aborts on stop', async () => {
  // 1. State-diff skipping & 3-failure pause preservation
  const baseJobs: ActiveCloudJob[] = [
    {
      promptId: 'prompt_job_01',
      pipelineId: 'wan22_vace_48gb',
      title: 'Job 1',
      submittedAt: 1000,
      state: 'queued',
      artifacts: [],
    },
    {
      promptId: 'prompt_job_02',
      pipelineId: 'wan22_vace_48gb',
      title: 'Job 2',
      submittedAt: 1001,
      state: 'running',
      artifacts: [],
    },
    {
      promptId: 'prompt_job_03',
      pipelineId: 'trellis2_glb_48gb',
      title: 'Job 3',
      submittedAt: 1002,
      state: 'running',
      artifacts: [],
    },
  ];

  assert.equal(areCloudJobArtifactsEqual([], []), true);
  // Unchanged payload must return the exact same array reference (skipping React re-renders)
  const unchangedRef = applyCloudJobPollSuccess(baseJobs, 'prompt_job_01', {
    state: 'queued',
    artifacts: [],
  });
  assert.equal(unchangedRef, baseJobs);

  // Changed state returns a new array with updated job
  const updatedJobs = applyCloudJobPollSuccess(baseJobs, 'prompt_job_01', {
    state: 'done',
    artifacts: [
      {
        filename: 'shot_01.mp4',
        subfolder: '',
        folderType: 'output',
        mediaKind: 'video',
      },
    ],
  });
  assert.notEqual(updatedJobs, baseJobs);
  assert.equal(updatedJobs[0].state, 'done');
  assert.equal(updatedJobs[0].artifacts.length, 1);

  // Repeating the same done payload returns the exact same reference
  const unchangedDone = applyCloudJobPollSuccess(updatedJobs, 'prompt_job_01', {
    state: 'done',
    artifacts: [
      {
        filename: 'shot_01.mp4',
        subfolder: '',
        folderType: 'output',
        mediaKind: 'video',
      },
    ],
  });
  assert.equal(unchangedDone, updatedJobs);

  // 3 consecutive failures pause polling via nextJobPollFailureState
  let failingJobs = baseJobs;
  failingJobs = applyCloudJobPollFailure(failingJobs, 'prompt_job_02', 'HTTP 502');
  assert.equal(failingJobs[1].pollFailureCount, 1);
  assert.equal(failingJobs[1].pollPaused, false);
  failingJobs = applyCloudJobPollFailure(failingJobs, 'prompt_job_02', 'HTTP 502');
  assert.equal(failingJobs[1].pollFailureCount, 2);
  assert.equal(failingJobs[1].pollPaused, false);
  failingJobs = applyCloudJobPollFailure(failingJobs, 'prompt_job_02', 'HTTP 502');
  assert.equal(failingJobs[1].pollFailureCount, 3);
  assert.equal(failingJobs[1].pollPaused, true);
  assert.match(failingJobs[1].error ?? '', /Polling paused/i);

  // 2. Overlap-guarded bounded-parallel setTimeout loop with 3 concurrent pending jobs
  let jobsRef: ActiveCloudJob[] = baseJobs.map((j) => ({ ...j }));
  let activeRequests = 0;
  let peakConcurrency = 0;
  let activeTicks = 0;
  let maxConcurrentTicks = 0;
  const completedPerJob = new Map<string, number>();
  let firstTickStartedAt = 0;
  let firstTickEndedAt = 0;
  let secondTickStartedAt = 0;
  let firstTickRemaining = 3;
  let resolveTwoTicks!: () => void;
  const twoTicksDone = new Promise<void>((resolve) => {
    resolveTwoTicks = resolve;
  });

  const loop = createCloudGpuPollLoop({
    intervalMs: 25,
    maxConcurrency: 4,
    getPendingJobIds: () =>
      jobsRef
        .filter((j) => (j.state === 'queued' || j.state === 'running') && !j.pollPaused)
        .map((j) => j.promptId),
    pollJob: async (promptId, signal) => {
      const seenCount = completedPerJob.get(promptId) ?? 0;
      if (seenCount === 0 && firstTickStartedAt === 0) {
        firstTickStartedAt = Date.now();
        activeTicks += 1;
        maxConcurrentTicks = Math.max(maxConcurrentTicks, activeTicks);
      } else if (seenCount === 1 && secondTickStartedAt === 0) {
        secondTickStartedAt = Date.now();
        activeTicks += 1;
        maxConcurrentTicks = Math.max(maxConcurrentTicks, activeTicks);
      }

      activeRequests += 1;
      peakConcurrency = Math.max(peakConcurrency, activeRequests);

      // Sleep longer than intervalMs (55ms > 25ms) to prove ticks never overlap
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 55);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            resolve();
          },
          { once: true }
        );
      });

      activeRequests -= 1;
      if (signal.aborted) return;

      completedPerJob.set(promptId, seenCount + 1);
      if (seenCount === 0) {
        firstTickRemaining -= 1;
        if (firstTickRemaining === 0) {
          firstTickEndedAt = Date.now();
          activeTicks -= 1;
          // Mark job 1 done after tick 1; loop must keep polling jobs 2 & 3 without resetting
          jobsRef = applyCloudJobPollSuccess(jobsRef, 'prompt_job_01', {
            state: 'done',
            artifacts: [],
          });
        }
      } else if (
        (completedPerJob.get('prompt_job_02') ?? 0) >= 2 &&
        (completedPerJob.get('prompt_job_03') ?? 0) >= 2
      ) {
        activeTicks -= 1;
        resolveTwoTicks();
      }
    },
  });

  try {
    await twoTicksDone;
    assert.equal(peakConcurrency, 3, 'Expected all 3 pending jobs to poll in parallel');
    assert.equal(maxConcurrentTicks, 1, 'Expected zero overlapping poll ticks');
    assert.ok(
      secondTickStartedAt >= firstTickEndedAt,
      `Expected tick 2 (${secondTickStartedAt}) to start only after tick 1 ended (${firstTickEndedAt})`
    );
    assert.equal(completedPerJob.get('prompt_job_01'), 1);
    assert.equal(completedPerJob.get('prompt_job_02'), 2);
    assert.equal(completedPerJob.get('prompt_job_03'), 2);
  } finally {
    loop.stop();
  }

  // 3. Stopping the loop aborts any in-flight poll requests immediately
  let abortedObserved = false;
  let resolveStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    resolveStarted = resolve;
  });
  const abortLoop = createCloudGpuPollLoop({
    intervalMs: 10,
    maxConcurrency: 4,
    getPendingJobIds: () => ['prompt_abort_test'],
    pollJob: async (_promptId, signal) => {
      resolveStarted();
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            abortedObserved = true;
            resolve();
          },
          { once: true }
        );
      });
    },
  });
  await started;
  abortLoop.stop();
  assert.equal(abortedObserved, true, 'Expected stop() to abort in-flight poll AbortSignal');
});

test('POST /api/cloud-gpu/status skips /queue on history hit and queries /queue only on history miss', async () => {
  let historyCalls = 0;
  let queueCalls = 0;

  const { server: mockUpstream, port: upstreamPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      const reqPath = req.url || '/';
      if (reqPath === '/history/prompt_done_123') {
        historyCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            prompt_done_123: {
              status: { status_str: 'success', completed: true },
              outputs: {
                '14': {
                  gifs: [
                    {
                      filename: 'starlight_master.mp4',
                      subfolder: '',
                      type: 'output',
                    },
                  ],
                },
              },
            },
          })
        );
        return;
      }

      if (reqPath === '/history/prompt_err_123') {
        historyCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            prompt_err_123: {
              status: { status_str: 'error', completed: false },
              outputs: {},
            },
          })
        );
        return;
      }

      if (
        reqPath === '/history/prompt_running_123' ||
        reqPath === '/history/prompt_queued_123'
      ) {
        historyCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({}));
        return;
      }

      if (reqPath === '/history/prompt_fail_500') {
        historyCalls += 1;
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('ComfyUI history error');
        return;
      }

      if (reqPath === '/queue') {
        queueCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            queue_running: [[0, 'prompt_running_123']],
            queue_pending: [[1, 'prompt_queued_123']],
          })
        );
        return;
      }

      res.writeHead(404);
      res.end();
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'northbarn-status-cond-queue-')
  );
  const dbPath = path.join(tmpDir, 'hub.db');
  const upstreamOrigin = `http://127.0.0.1:${upstreamPort}`;

  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(serverPort),
      NORTHBARN_DB_PATH: dbPath,
      CLOUD_GPU_COMFY_URL: upstreamOrigin,
    }),
    shell: false,
  });

  try {
    await waitForServerReady(serverPort, child);
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    // 1. Completed job in /history -> skips /queue completely
    const doneRes = await fetch(`${baseUrl}/api/cloud-gpu/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptId: 'prompt_done_123',
      }),
    });
    assert.equal(doneRes.status, 200);
    const doneJson = (await doneRes.json()) as {
      promptId: string;
      state: string;
      artifacts: Array<{ filename: string }>;
    };
    assert.equal(doneJson.state, 'done');
    assert.equal(doneJson.artifacts.length, 1);
    assert.equal(doneJson.artifacts[0].filename, 'starlight_master.mp4');
    assert.equal(queueCalls, 0, 'Completed job poll must skip /queue');

    // 2. Errored job in /history -> skips /queue completely
    const errRes = await fetch(`${baseUrl}/api/cloud-gpu/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptId: 'prompt_err_123',
      }),
    });
    assert.equal(errRes.status, 200);
    const errJson = (await errRes.json()) as { state: string; error?: string };
    assert.equal(errJson.state, 'error');
    assert.ok(errJson.error);
    assert.equal(queueCalls, 0, 'Errored job poll must skip /queue');

    // 3. History miss + running in /queue -> queries /queue once and returns running
    const runningRes = await fetch(`${baseUrl}/api/cloud-gpu/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptId: 'prompt_running_123',
      }),
    });
    assert.equal(runningRes.status, 200);
    const runningJson = (await runningRes.json()) as { state: string };
    assert.equal(runningJson.state, 'running');
    assert.equal(queueCalls, 1, 'History miss must query /queue once');

    // 4. History miss + pending in /queue -> queries /queue once and returns queued
    const queuedRes = await fetch(`${baseUrl}/api/cloud-gpu/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptId: 'prompt_queued_123',
      }),
    });
    assert.equal(queuedRes.status, 200);
    const queuedJson = (await queuedRes.json()) as { state: string };
    assert.equal(queuedJson.state, 'queued');
    assert.equal(queueCalls, 2);

    // 5. Non-OK /history response returns 502 without querying /queue
    const failRes = await fetch(`${baseUrl}/api/cloud-gpu/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptId: 'prompt_fail_500',
      }),
    });
    assert.equal(failRes.status, 502);
    assert.equal(queueCalls, 2, 'Failed /history must not query /queue');
    assert.equal(historyCalls, 5);
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockUpstream.closeAllConnections?.();
      mockUpstream.close(() => resolve());
    });
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('fetchPinnedCloudGpu reuses pooled keep-alive sockets, evicts idle agents, and resolveSafeCloudGpuOriginWithLookup caches validated DNS records for 30s', async () => {
  // 1. Validated 30s DNS cache hit, TTL expiry, and private-IP rejection
  clearCloudGpuDnsCache();
  let clockMs = 1_000;
  let lookupCalls = 0;
  const countingLookup = async () => {
    lookupCalls += 1;
    return [{ address: '1.1.1.1', family: 4 }];
  };

  for (let i = 0; i < 5; i += 1) {
    const resolved = await resolveSafeCloudGpuOriginWithLookup(
      'https://podcache1-8188.proxy.runpod.net/history/abc',
      undefined,
      countingLookup,
      { now: () => clockMs }
    );
    assert.deepEqual(resolved.pinnedIp, { address: '1.1.1.1', family: 4 });
    clockMs += 5_000;
  }
  assert.equal(
    lookupCalls,
    1,
    'Expected repeated polls within 30s TTL to reuse cached DNS record'
  );

  // Advance past 30s TTL -> triggers fresh lookup
  clockMs = 1_000 + CLOUD_GPU_DNS_CACHE_TTL_MS + 1;
  await resolveSafeCloudGpuOriginWithLookup(
    'https://podcache1-8188.proxy.runpod.net/history/abc',
    undefined,
    countingLookup,
    { now: () => clockMs }
  );
  assert.equal(lookupCalls, 2, 'Expected DNS cache entry to expire after 30s');

  // Private/reserved IPs are rejected and never cached
  let privateLookupCalls = 0;
  const privateLookup = async () => {
    privateLookupCalls += 1;
    return [{ address: '10.0.0.8', family: 4 }];
  };
  await assert.rejects(
    resolveSafeCloudGpuOriginWithLookup(
      'https://podpriv1-8188.proxy.runpod.net',
      undefined,
      privateLookup,
      { now: () => clockMs }
    ),
    /blocked private or local network/i
  );
  await assert.rejects(
    resolveSafeCloudGpuOriginWithLookup(
      'https://podpriv1-8188.proxy.runpod.net',
      undefined,
      privateLookup,
      { now: () => clockMs }
    ),
    /blocked private or local network/i
  );
  assert.equal(privateLookupCalls, 2, 'Private DNS failures must never be cached');

  // 2. Pooled keep-alive socket reuse across repeated fetchPinnedCloudGpu polls
  destroyPooledCloudGpuAgents();
  let tcpConnections = 0;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ url: req.url, ok: true }));
  });
  server.on('connection', () => {
    tcpConnections += 1;
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const target = {
      normalizedOrigin: `http://127.0.0.1:${addr.port}`,
      hostname: '127.0.0.1',
      pinnedIp: { address: '127.0.0.1', family: 4 as const },
      isTrustedLoopbackComfy: true,
    };

    for (let i = 0; i < 5; i += 1) {
      const res = await fetchPinnedCloudGpu(target, `/history/job_${i}`, {
        method: 'GET',
        timeoutMs: 5000,
      });
      assert.equal(res.status, 200);
      const body = await res.json<{ ok: boolean; url: string }>();
      assert.equal(body.ok, true);
      assert.equal(body.url, `/history/job_${i}`);
    }

    assert.equal(
      tcpConnections,
      1,
      `Expected 5 sequential polls to reuse 1 keep-alive TCP socket, got ${tcpConnections}`
    );
    assert.equal(getPinnedCloudGpuAgentPoolSize(), 1);

    // Idle eviction destroys unused pooled agents cleanly
    const evicted = evictIdlePinnedCloudGpuAgents(Date.now() + 120_000);
    assert.equal(evicted, 1);
    assert.equal(getPinnedCloudGpuAgentPoolSize(), 0);
  } finally {
    destroyPooledCloudGpuAgents();
    await new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  }
});

test('validateCloudGpuEndpoint reports malformed configuredEnvUrl clearly and wan22_s2v_48gb reports torchCompileApplied: false', () => {
  const emptyWithBadEnv = validateCloudGpuEndpoint('', '://not-a-valid-url');
  assert.equal(emptyWithBadEnv.ok, false);
  assert.match(emptyWithBadEnv.error ?? '', /CLOUD_GPU_COMFY_URL|malformed/i);

  const validWithBadEnv = validateCloudGpuEndpoint(
    'https://pod123-8188.proxy.runpod.net',
    '://not-a-valid-url'
  );
  assert.equal(validWithBadEnv.ok, true);
  assert.match(
    validWithBadEnv.warning ?? '',
    /CLOUD_GPU_COMFY_URL|malformed/i
  );

  const s2v = build48GbComfyWorkflow({
    pipelineId: 'wan22_s2v_48gb',
    prompt: 'Singer performing under lantern light',
    enableTorchCompile: true,
    slug: 'aiyla_s2v_check',
  });
  assert.equal(s2v.torchCompileApplied, false);
  const hasCompileNode = Object.values(s2v.promptGraph).some(
    (node) => node.class_type === 'TorchCompileModel'
  );
  assert.equal(hasCompileNode, false);
});

test('build48GbPodBootstrapScript fails closed with exit 1 when nvidia-smi is missing, non-numeric, or below 44000 MiB', async (t) => {
  if (process.platform === 'win32') {
    t.skip('Offline bash execution test requires POSIX bash');
    return;
  }

  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-boot-vram-fail-'));
  try {
    const scriptPath = path.join(runDir, 'northbarn_48gb_boot.sh');
    fs.writeFileSync(scriptPath, build48GbPodBootstrapScript(), { mode: 0o755 });

    // 1. Missing nvidia-smi
    const noSmiBin = path.join(runDir, 'bin-no-smi');
    fs.mkdirSync(noSmiBin, { recursive: true });
    for (const tool of ['dirname', 'head', 'tr', 'mkdir', 'cat']) {
      for (const dir of ['/usr/bin', '/bin']) {
        const candidate = path.join(dir, tool);
        if (fs.existsSync(candidate)) {
          fs.symlinkSync(candidate, path.join(noSmiBin, tool));
          break;
        }
      }
    }
    const missingRes = await runProcessToCompletion('/bin/bash', [scriptPath], {
      PATH: noSmiBin,
      WORKSPACE_DIR: path.join(runDir, 'ws-missing'),
      CLOUD_GPU_AUTH_TOKEN: 'test-token-1234',
    });
    assert.equal(missingRes.code, 1);
    assert.match(missingRes.stderr, /nvidia-smi not found/i);

    // 2. Non-numeric VRAM output
    const nonNumericBin = path.join(runDir, 'bin-non-numeric');
    fs.mkdirSync(nonNumericBin, { recursive: true });
    fs.writeFileSync(
      path.join(nonNumericBin, 'nvidia-smi'),
      '#!/usr/bin/env bash\necho "N/A"\n',
      { mode: 0o755 }
    );
    const nonNumericRes = await runProcessToCompletion('bash', [scriptPath], {
      ...process.env,
      PATH: `${nonNumericBin}:${process.env.PATH ?? ''}`,
      WORKSPACE_DIR: path.join(runDir, 'ws-nan'),
      CLOUD_GPU_AUTH_TOKEN: 'test-token-1234',
    });
    assert.equal(nonNumericRes.code, 1);
    assert.match(nonNumericRes.stderr, /numeric GPU VRAM/i);

    // 3. Below 44000 MiB VRAM
    const lowVramBin = path.join(runDir, 'bin-low-vram');
    fs.mkdirSync(lowVramBin, { recursive: true });
    fs.writeFileSync(
      path.join(lowVramBin, 'nvidia-smi'),
      '#!/usr/bin/env bash\nif [[ "$*" == *"memory.total"* ]]; then echo "24576"; else echo "RTX 4090"; fi\n',
      { mode: 0o755 }
    );
    const lowVramRes = await runProcessToCompletion('bash', [scriptPath], {
      ...process.env,
      PATH: `${lowVramBin}:${process.env.PATH ?? ''}`,
      WORKSPACE_DIR: path.join(runDir, 'ws-low'),
      CLOUD_GPU_AUTH_TOKEN: 'test-token-1234',
    });
    assert.equal(lowVramRes.code, 1);
    assert.match(lowVramRes.stderr, /only 24576 MiB/i);
  } finally {
    fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('All five /api/cloud-gpu/* routes return 502 on upstream failures, 400 on malformed inputs, and fail closed on /queue, unknown promptId, and free-vram', async () => {
  let queueShouldFail = false;
  let freeStatsMode: 'ok_48gb' | 'http_500' | 'unverified_empty' = 'ok_48gb';

  const { server: mockUpstream, port: upstreamPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      const reqPath = req.url || '/';

      if (reqPath === '/system_stats') {
        if (freeStatsMode === 'http_500') {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('stats failure');
          return;
        }
        if (freeStatsMode === 'unverified_empty') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ system: { comfyui_version: '0.3.1' }, devices: [] }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            system: { comfyui_version: '0.3.1' },
            devices: [
              {
                name: 'cuda:0 NVIDIA L40S',
                vram_total: 48 * 1024 ** 3,
                vram_free: 44 * 1024 ** 3,
              },
            ],
          })
        );
        return;
      }

      if (reqPath === '/queue') {
        if (queueShouldFail) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('queue exploded');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            queue_running: [[0, 'prompt_running_999']],
            queue_pending: [[1, 'prompt_pending_999']],
          })
        );
        return;
      }

      if (reqPath === '/free') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (reqPath.startsWith('/history/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({}));
        return;
      }

      res.writeHead(404);
      res.end();
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-failclosed-routes-'));
  const dbPath = path.join(tmpDir, 'hub.db');
  const upstreamOrigin = `http://127.0.0.1:${upstreamPort}`;

  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(serverPort),
      NORTHBARN_DB_PATH: dbPath,
      CLOUD_GPU_COMFY_URL: upstreamOrigin,
    }),
    shell: false,
  });

  try {
    await waitForServerReady(serverPort, child);
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    // A) Malformed client inputs strictly return HTTP 400 across all 5 routes
    for (const [route, body] of [
      ['/api/cloud-gpu/probe', { endpointUrl: 'http://169.254.169.254/latest' }],
      ['/api/cloud-gpu/free-vram', { endpointUrl: 'not-a-url' }],
      ['/api/cloud-gpu/submit', { endpointUrl: upstreamOrigin, pipelineId: 'invalid_pipe' }],
      ['/api/cloud-gpu/status', { endpointUrl: upstreamOrigin, promptId: 'bad!' }],
      ['/api/cloud-gpu/download-output', { endpointUrl: upstreamOrigin, filename: '../etc/passwd' }],
    ] as const) {
      const r = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 400, `Expected HTTP 400 for malformed input on ${route}, got ${r.status}`);
    }

    // B) /probe reports explicit warning when /queue fails while /system_stats succeeds
    queueShouldFail = true;
    const probeWarnRes = await fetch(`${baseUrl}/api/cloud-gpu/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpointUrl: upstreamOrigin }),
    });
    assert.equal(probeWarnRes.status, 200);
    const probeWarnJson = (await probeWarnRes.json()) as {
      telemetry: { connected: boolean };
      warning?: string;
    };
    assert.equal(probeWarnJson.telemetry.connected, true);
    assert.match(probeWarnJson.warning ?? '', /\/queue returned HTTP 500/);

    // C) /status returns HTTP 502 when /queue fails on history miss
    const statusQueueFailRes = await fetch(`${baseUrl}/api/cloud-gpu/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptId: 'prompt_pending_999',
      }),
    });
    assert.equal(statusQueueFailRes.status, 502);
    const statusQueueFailJson = (await statusQueueFailRes.json()) as { error?: string };
    assert.match(statusQueueFailJson.error ?? '', /\/queue returned HTTP 500/);

    // D) /status checks queue_pending and marks unknown promptId as error
    queueShouldFail = false;
    const pendingRes = await fetch(`${baseUrl}/api/cloud-gpu/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptId: 'prompt_pending_999',
      }),
    });
    assert.equal(pendingRes.status, 200);
    const pendingJson = (await pendingRes.json()) as { state: string };
    assert.equal(pendingJson.state, 'queued');

    const unknownRes = await fetch(`${baseUrl}/api/cloud-gpu/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptId: 'prompt_dropped_404',
      }),
    });
    assert.equal(unknownRes.status, 200);
    const unknownJson = (await unknownRes.json()) as { state: string; error?: string };
    assert.equal(unknownJson.state, 'error');
    assert.match(unknownJson.error ?? '', /not found in ComfyUI \/history or \/queue/i);

    // E) /free-vram returns ok: false when /system_stats fails or reports connected: false
    freeStatsMode = 'http_500';
    const freeFailRes = await fetch(`${baseUrl}/api/cloud-gpu/free-vram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpointUrl: upstreamOrigin }),
    });
    assert.equal(freeFailRes.status, 200);
    const freeFailJson = (await freeFailRes.json()) as {
      ok: boolean;
      telemetry: unknown;
      warning?: string;
    };
    assert.equal(freeFailJson.ok, false);
    assert.equal(freeFailJson.telemetry, null);
    assert.match(freeFailJson.warning ?? '', /HTTP 500/);

    freeStatsMode = 'unverified_empty';
    const freeUnverifiedRes = await fetch(`${baseUrl}/api/cloud-gpu/free-vram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpointUrl: upstreamOrigin }),
    });
    assert.equal(freeUnverifiedRes.status, 200);
    const freeUnverifiedJson = (await freeUnverifiedRes.json()) as {
      ok: boolean;
      telemetry: { connected: boolean } | null;
      warning?: string;
    };
    assert.equal(freeUnverifiedJson.ok, false);
    assert.equal(freeUnverifiedJson.telemetry?.connected, false);
    assert.match(freeUnverifiedJson.warning ?? '', /Unverified VRAM/i);

    freeStatsMode = 'ok_48gb';
    const freeOkRes = await fetch(`${baseUrl}/api/cloud-gpu/free-vram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpointUrl: upstreamOrigin }),
    });
    assert.equal(freeOkRes.status, 200);
    const freeOkJson = (await freeOkRes.json()) as {
      ok: boolean;
      telemetry: { connected: boolean } | null;
    };
    assert.equal(freeOkJson.ok, true);
    assert.equal(freeOkJson.telemetry?.connected, true);

    // F) Shut down upstream pod -> all 5 routes return HTTP 502 (not 400)
    await new Promise<void>((resolve) => {
      mockUpstream.closeAllConnections?.();
      mockUpstream.close(() => resolve());
    });

    for (const [route, body] of [
      ['/api/cloud-gpu/probe', { endpointUrl: upstreamOrigin }],
      ['/api/cloud-gpu/free-vram', { endpointUrl: upstreamOrigin }],
      [
        '/api/cloud-gpu/submit',
        {
          endpointUrl: upstreamOrigin,
          pipelineId: 'wan22_vace_48gb',
          prompt: 'test',
          frameDataUrl:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        },
      ],
      [
        '/api/cloud-gpu/status',
        { endpointUrl: upstreamOrigin, promptId: 'prompt_down_123' },
      ],
      [
        '/api/cloud-gpu/download-output',
        { endpointUrl: upstreamOrigin, filename: 'take_01.mp4' },
      ],
    ] as const) {
      const r = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.ok(
        r.status === 502 || r.status === 504,
        `Expected HTTP 502/504 when upstream pod is down on ${route}, got ${r.status}`
      );
    }
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockUpstream.closeAllConnections?.();
      mockUpstream.close(() => resolve());
    });
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('UI fail-closed checks: FilmStudioWorkspace badge/probe and CloudGpuDrawer offline VRAM budget + error handling', async () => {
  const filmSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );
  const drawerSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/CloudGpuDrawer.tsx'),
    'utf8'
  );

  // 1. FilmStudioWorkspace: handleProbe48GbPod checks data.telemetry?.connected
  const probeStart = filmSource.indexOf('const handleProbe48GbPod = async () => {');
  assert.ok(probeStart >= 0);
  const probeEnd = filmSource.indexOf('const handleSubmitSceneTo48GbPod', probeStart);
  assert.ok(probeEnd > probeStart);
  const probeBlock = filmSource.slice(probeStart, probeEnd);
  assert.match(probeBlock, /!data\.telemetry\?\.connected/);
  assert.match(probeBlock, /Pod VRAM Unverified/);
  assert.match(probeBlock, /setStage5NoticeIsError\(true\)/);

  // 2. FilmStudioWorkspace: stage5-runpod-badge only renders green for 'connected'
  const badgeStart = filmSource.indexOf('data-testid="stage5-runpod-badge"');
  assert.ok(badgeStart >= 0);
  const badgeBlock = filmSource.slice(badgeStart, badgeStart + 1200);
  assert.match(badgeBlock, /runpodState === 'connected'\s*\?\s*'[^']*--color-status-ok-bg/);
  assert.match(
    badgeBlock,
    /runpodState === 'unreachable' \|\| runpodState === 'status_error'\s*\?\s*'[^']*--color-accent-amber-bg/
  );
  assert.match(badgeBlock, /:\s*'bg-\[var\(--color-surface-container\)\]/);
  assert.match(badgeBlock, /runpodState === 'checking'/);

  // 3. CloudGpuDrawer: handleQueueOnPod guards res.json() with .catch(() => null)
  const queueStart = drawerSource.indexOf('const handleQueueOnPod = async () => {');
  const fetchStart = drawerSource.indexOf('const handleFetchArtifact = async (');
  const copyStart = drawerSource.indexOf('const handleCopyBootScript = async () => {');
  assert.ok(queueStart >= 0 && fetchStart > queueStart && copyStart > fetchStart);
  const queueBlock = drawerSource.slice(queueStart, fetchStart);
  const fetchBlock = drawerSource.slice(fetchStart, copyStart);
  assert.match(queueBlock, /res\.json\(\)\.catch\(\(\) => null\)/);
  assert.match(fetchBlock, /Download failed \(HTTP \$\{res\.status\}\)/);
  assert.match(fetchBlock, /await res\.text\(\)\.catch\(\(\) => ''\)/);
  assert.match(fetchBlock, /catch \(err\)/);

  // 4. CloudGpuDrawer SSR when offline renders neutral Static Estimate bar (no green emerald classes)
  const { CloudGpuDrawer } = await import('../components/CloudGpuDrawer');
  const html = renderToStaticMarkup(
    React.createElement(CloudGpuDrawer, {
      open: true,
      docked: true,
      onClose: () => {},
      workspace: 'world' as const,
      isDarkTheme: true,
      defaultPromptSeed: 'Test shot',
      defaultSlug: 'test_shot',
      onCaptureViewportPng: () => ({
        ok: false as const,
        reason: 'canvas_not_ready' as const,
        message: '3D canvas is still initializing—try again in a moment.',
      }),
      onMountForgedGlb: async () => {},
    })
  );
  const cardIdx = html.indexOf('data-testid="cloud-gpu-vram-budget-card"');
  assert.ok(cardIdx >= 0, 'Expected 48 GB Memory Budget card in rendered CloudGpuDrawer');
  const cardSnippet = html.slice(cardIdx, cardIdx + 1400);
  assert.match(cardSnippet, /48 GB Memory Budget \(Static Estimate\)/);
  assert.match(cardSnippet, /Connect and probe a 48 GB pod to verify live VRAM\./);
  assert.doesNotMatch(
    cardSnippet,
    /text-emerald|bg-emerald/,
    'Offline 48 GB Memory Budget card must not use green emerald styling'
  );
});

test('build48GbComfyWorkflow and compileShotPackTo48GbWorkflows throw DomainValidationError on traversal filenames, invalid shot packs, and > 64 segments, and /api/cloud-gpu/submit returns HTTP 400', async () => {
  const {
    buildRunPodAntigravityShotPack,
    createInitialNorthBarnMultiStudioState,
  } = await import('../hub/northBarnStudioStore');
  const { normalizeShotPackToV3 } = await import('../hub/shotPackV3');

  // 1. build48GbComfyWorkflow rejects path traversal controlVideoName in both wan22_vace_48gb and seedvr2_4k_48gb
  for (const pipelineId of ['wan22_vace_48gb', 'seedvr2_4k_48gb'] as const) {
    for (const badName of [
      '../../../../etc/passwd',
      'sub/dir.webm',
      'win\\path.mp4',
      'foo..bar.webm',
    ]) {
      assert.throws(
        () =>
          build48GbComfyWorkflow({
            pipelineId,
            prompt: 'Starlight clearing crane sweep',
            controlVideoName: badName,
          }),
        (err: unknown) =>
          err instanceof DomainValidationError &&
          err.statusCode === 400 &&
          err.field === 'controlVideoName',
        `Expected DomainValidationError for ${pipelineId} with controlVideoName=${badName}`
      );
    }
  }

  // 2. compileShotPackTo48GbWorkflows throws DomainValidationError on invalid shotPack, traversal filename, and segment cap overflow
  const state = createInitialNorthBarnMultiStudioState();
  const baseV2 = buildRunPodAntigravityShotPack(
    state.studios.film,
    state.studios.film.filmScenes[0]
  );
  const baseV3 = normalizeShotPackToV3(baseV2).shotPack!;

  assert.throws(
    () => compileShotPackTo48GbWorkflows({ schemaVersion: 'unknown.v0' }),
    (err: unknown) => err instanceof DomainValidationError && err.statusCode === 400
  );

  assert.throws(
    () =>
      compileShotPackTo48GbWorkflows(baseV3, {
        controlVideoName: '../../../../etc/passwd',
      }),
    (err: unknown) =>
      err instanceof DomainValidationError &&
      err.statusCode === 400 &&
      err.field === 'controlVideoName'
  );

  // Valid timing (400s = 9600 frames <= 2,073,600) still exceeds MAX_48GB_COMPILED_SEGMENTS (64)
  const longV3 = {
    ...baseV3,
    timing: {
      startSec: 0,
      endSec: 400,
      durationSec: 400,
      fps: 24 as const,
      frameCount: 9600,
    },
  };
  assert.throws(
    () => compileShotPackTo48GbWorkflows(longV3),
    (err: unknown) =>
      err instanceof DomainValidationError &&
      err.statusCode === 400 &&
      err.field === 'timing.frameCount' &&
      err.message.includes(String(MAX_48GB_COMPILED_SEGMENTS))
  );

  // 3. End-to-end HTTP 400 on POST /api/cloud-gpu/submit for traversal controlVideoFilename and > 64-segment shotPack
  const { server: mockComfy, port: comfyPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/upload/image') {
        res.end(JSON.stringify({ name: 'mock_guide.png' }));
        return;
      }
      res.end(JSON.stringify({ prompt_id: 'should_not_be_reached' }));
    });
  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-submit-hardening-'));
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

    // 3a. Traversal controlVideoFilename -> HTTP 400
    const badFilenameRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: comfyOrigin,
        pipelineId: 'wan22_vace_48gb',
        controlVideoFilename: '../../../../etc/passwd',
        controlVideoDataUrl: 'data:video/webm;base64,GkXfo59C',
      }),
    });
    assert.equal(badFilenameRes.status, 400);

    // 3b. Valid-but-excessive-segment-count shotPack -> HTTP 400 via DomainValidationError (not HTTP 502)
    const validOnePxPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const tooManySegmentsRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: comfyOrigin,
        pipelineId: 'wan22_vace_48gb',
        frameDataUrl: validOnePxPng,
        shotPack: longV3,
      }),
    });
    assert.equal(tooManySegmentsRes.status, 400);
    const segJson = (await tooManySegmentsRes.json()) as {
      error?: string;
      field?: string;
    };
    assert.equal(segJson.field, 'timing.frameCount');
    assert.match(segJson.error ?? '', /64/);
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockComfy.closeAllConnections?.();
      mockComfy.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('POST /api/cloud-gpu/submit handles null start_image for all 12 default scenes, rejects invalid anchors and pre-upload s2v conflicts with zero ComfyUI calls, and FilmStudioWorkspace dispatches normalized.shotPack.pipelineId', async () => {
  const {
    buildRunPodAntigravityShotPack,
    createInitialNorthBarnMultiStudioState,
  } = await import('../hub/northBarnStudioStore');
  const { normalizeShotPackToV3 } = await import('../hub/shotPackV3');

  const state = createInitialNorthBarnMultiStudioState();
  const filmRoom = state.studios.film;
  assert.equal(filmRoom.filmScenes.length, 12);

  // 1. compileShotPackTo48GbWorkflows throws DomainValidationError on invalid shot packs and VRAM floor violations
  const beat1V2 = buildRunPodAntigravityShotPack(filmRoom, filmRoom.filmScenes[0]);
  const beat1V3 = normalizeShotPackToV3(beat1V2).shotPack!;
  assert.equal(beat1V3.vace3DAnchors.start_image, null);

  assert.throws(
    () => compileShotPackTo48GbWorkflows({ schemaVersion: 'northbarn.shotpack.v3' }),
    (err: unknown) =>
      err instanceof DomainValidationError &&
      err.statusCode === 400 &&
      err.field === 'shotPack'
  );
  assert.throws(
    () => compileShotPackTo48GbWorkflows(beat1V3, { vramTotalMiB: 24000 }),
    (err: unknown) =>
      err instanceof DomainValidationError &&
      err.statusCode === 400 &&
      err.field === 'vramTotalMiB'
  );

  // 2. FilmStudioWorkspace.handleSubmitSceneTo48GbPod dispatches normalized.shotPack.pipelineId (e.g. wan22_s2v_48gb when silentActingLocked: false)
  const singingRoom = {
    ...filmRoom,
    teaMix: {
      ...filmRoom.teaMix,
      silentActingLocked: false,
    },
  };
  const singingV2 = buildRunPodAntigravityShotPack(singingRoom, singingRoom.filmScenes[0]);
  const singingNorm = normalizeShotPackToV3(singingV2);
  assert.equal(singingNorm.valid, true, JSON.stringify(singingNorm.violations));
  assert.equal(singingNorm.shotPack?.pipelineId, 'wan22_s2v_48gb');
  assert.equal(singingNorm.shotPack?.vace3DAnchors.start_image, null);

  const filmWorkspacePath = path.join(
    REPO_ROOT,
    'src/components/northbarn/FilmStudioWorkspace.tsx'
  );
  const filmWorkspaceSource = fs.readFileSync(filmWorkspacePath, 'utf8');
  const submitFnStart = filmWorkspaceSource.indexOf(
    'const handleSubmitSceneTo48GbPod = async ('
  );
  assert.ok(submitFnStart >= 0, 'Expected handleSubmitSceneTo48GbPod in FilmStudioWorkspace.tsx');
  const submitFnSnippet = filmWorkspaceSource.slice(submitFnStart, submitFnStart + 2200);
  assert.match(
    submitFnSnippet,
    /pipelineId:\s*normalized\.shotPack\.pipelineId/,
    'handleSubmitSceneTo48GbPod must send normalized.shotPack.pipelineId'
  );
  assert.doesNotMatch(
    submitFnSnippet,
    /pipelineId:\s*['"]wan22_vace_48gb['"]/,
    'handleSubmitSceneTo48GbPod must not hardcode wan22_vace_48gb'
  );

  // 3. End-to-end server verification with a mock ComfyUI server recording every upstream request
  const recordedRequests: Array<{ method: string; url: string; body: string }> = [];
  let promptCounter = 0;
  const { server: mockComfy, port: comfyPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        recordedRequests.push({
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          body,
        });
        if (req.url === '/prompt') {
          promptCounter += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              prompt_id: `mock_prompt_${promptCounter}`,
              number: promptCounter,
            })
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'unexpected_upload.png' }));
      });
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-submit-validation-'));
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
    const validOnePxPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // 3a. Pre-upload pipelineId override conflict (s2v_silent_acting_conflict) -> HTTP 400 with violations & ZERO upstream requests
    recordedRequests.length = 0;
    const conflictRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: comfyOrigin,
        pipelineId: 'wan22_s2v_48gb',
        frameDataUrl: validOnePxPng,
        shotPack: beat1V3,
      }),
    });
    assert.equal(conflictRes.status, 400);
    const conflictJson = (await conflictRes.json()) as {
      error?: string;
      violations?: Array<{ field: string; code: string; message: string }>;
    };
    assert.ok(typeof conflictJson.error === 'string' && conflictJson.error.length > 0);
    assert.ok(
      Array.isArray(conflictJson.violations) &&
        conflictJson.violations.some((v) => v.code === 's2v_silent_acting_conflict'),
      `Expected s2v_silent_acting_conflict violation, got: ${JSON.stringify(conflictJson)}`
    );
    assert.equal(
      recordedRequests.length,
      0,
      'Pre-upload pipelineId conflict must trigger zero upstream ComfyUI requests'
    );

    // 3b. Non-null invalid frameDataUrl and non-null invalid start_image -> HTTP 400 & ZERO upstream requests
    for (const invalidCase of [
      {
        label: 'empty frameDataUrl',
        payload: {
          endpointUrl: comfyOrigin,
          pipelineId: 'wan22_vace_48gb',
          frameDataUrl: '',
          shotPack: beat1V3,
        },
      },
      {
        label: 'non-PNG frameDataUrl',
        payload: {
          endpointUrl: comfyOrigin,
          pipelineId: 'wan22_vace_48gb',
          frameDataUrl: 'not-a-png-data-url',
          shotPack: beat1V3,
        },
      },
      {
        label: 'empty string start_image',
        payload: {
          endpointUrl: comfyOrigin,
          pipelineId: 'wan22_vace_48gb',
          shotPack: {
            ...beat1V3,
            vace3DAnchors: { ...beat1V3.vace3DAnchors, start_image: '' },
          },
        },
      },
      {
        label: 'non-PNG start_image',
        payload: {
          endpointUrl: comfyOrigin,
          pipelineId: 'wan22_vace_48gb',
          shotPack: {
            ...beat1V3,
            vace3DAnchors: { ...beat1V3.vace3DAnchors, start_image: 'not-a-png' },
          },
        },
      },
      {
        label: 'malformed base64 PNG start_image',
        payload: {
          endpointUrl: comfyOrigin,
          pipelineId: 'wan22_vace_48gb',
          shotPack: {
            ...beat1V3,
            vace3DAnchors: {
              ...beat1V3.vace3DAnchors,
              start_image: 'data:image/png;base64,!!!not-valid-base64!!!',
            },
          },
        },
      },
    ]) {
      recordedRequests.length = 0;
      const badRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(invalidCase.payload),
      });
      assert.equal(
        badRes.status,
        400,
        `Expected HTTP 400 for ${invalidCase.label}, got ${badRes.status}`
      );
      assert.equal(
        recordedRequests.length,
        0,
        `Expected zero upstream ComfyUI requests for ${invalidCase.label}`
      );
    }

  // 3c. All 12 default uncaptured scenes (start_image: null without frameDataUrl) fail closed with HTTP 400 and ZERO upstream requests;
  //     with a valid guide PNG, they upload via /upload/image and queue multi-segment shot packs cleanly
    for (const scene of filmRoom.filmScenes) {
      recordedRequests.length = 0;
      const v2 = buildRunPodAntigravityShotPack(filmRoom, scene);
      const norm = normalizeShotPackToV3(v2);
      assert.equal(norm.valid, true, `Beat ${scene.beatNumber} should normalize cleanly`);
      assert.equal(norm.shotPack?.vace3DAnchors.start_image, null);

      const missingFrameRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: comfyOrigin,
          pipelineId: norm.shotPack!.pipelineId,
          shotPack: norm.shotPack,
        }),
      });
      assert.equal(
        missingFrameRes.status,
        400,
        `Expected Beat ${scene.beatNumber} uncaptured submit without guide frame to return HTTP 400`
      );
      const missingFrameJson = (await missingFrameRes.json()) as {
        error?: string;
        field?: string;
      };
      assert.equal(missingFrameJson.field, 'frameDataUrl');
      assert.equal(
        recordedRequests.length,
        0,
        `Beat ${scene.beatNumber} missing guide frame must trigger zero upstream requests`
      );
    }

    // 3d. With a valid guide PNG, both VACE and singing-enabled S2V shot packs upload and queue multi-segment workflows cleanly
    recordedRequests.length = 0;
    const vaceWithFrameRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: comfyOrigin,
        pipelineId: beat1V3.pipelineId,
        frameDataUrl: validOnePxPng,
        shotPack: beat1V3,
      }),
    });
    assert.equal(vaceWithFrameRes.status, 200);
    const vaceWithFrameJson = (await vaceWithFrameRes.json()) as {
      promptId?: string;
      uploadedImageName?: string;
      segments?: Array<{ frameCount: number }>;
    };
    assert.ok(vaceWithFrameJson.promptId);
    assert.equal(vaceWithFrameJson.uploadedImageName, 'unexpected_upload.png');
    assert.equal(
      recordedRequests.some((r) => r.url === '/upload/image'),
      true
    );
    const vacePromptCalls = recordedRequests.filter((r) => r.url === '/prompt');
    assert.ok(vacePromptCalls.length >= 1);
    const firstVacePromptPayload = JSON.parse(vacePromptCalls[0].body) as {
      prompt: Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;
    };
    const loadImageNode = Object.values(firstVacePromptPayload.prompt).find(
      (n) => n.class_type === 'LoadImage'
    );
    assert.equal(loadImageNode?.inputs?.image, 'unexpected_upload.png');

    recordedRequests.length = 0;
    const s2vRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: comfyOrigin,
        pipelineId: singingNorm.shotPack!.pipelineId,
        frameDataUrl: validOnePxPng,
        shotPack: singingNorm.shotPack,
      }),
    });
    assert.equal(s2vRes.status, 200);
    const s2vJson = (await s2vRes.json()) as {
      promptId?: string;
      uploadedImageName?: string;
      segments?: Array<{ frameCount: number }>;
    };
    assert.ok(s2vJson.promptId);
    assert.equal(s2vJson.uploadedImageName, 'unexpected_upload.png');
    assert.ok(Array.isArray(s2vJson.segments) && s2vJson.segments.length >= 1);
    for (const seg of s2vJson.segments!) {
      assert.ok(
        seg.frameCount >= 49 && seg.frameCount <= 121,
        `Expected S2V segment frameCount in 49..121, got ${seg.frameCount}`
      );
    }
    const s2vPromptCalls = recordedRequests.filter((r) => r.url === '/prompt');
    assert.ok(s2vPromptCalls.length >= 1);
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockComfy.closeAllConnections?.();
      mockComfy.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('build48GbComfyWorkflow rejects out-of-range S2V (49..121) and VACE (33..121) frameCount with DomainValidationError instead of clamping', () => {
  // Valid boundary values succeed
  const s2vMin = build48GbComfyWorkflow({
    pipelineId: 'wan22_s2v_48gb',
    prompt: 'Singing close-up',
    frameCount: 49,
  });
  assert.equal(s2vMin.promptGraph['10'].inputs.length, 49);

  const s2vMax = build48GbComfyWorkflow({
    pipelineId: 'wan22_s2v_48gb',
    prompt: 'Singing close-up',
    frameCount: 121,
  });
  assert.equal(s2vMax.promptGraph['10'].inputs.length, 121);

  const vaceMin = build48GbComfyWorkflow({
    pipelineId: 'wan22_vace_48gb',
    prompt: 'Crane sweep',
    frameCount: 33,
  });
  assert.equal(vaceMin.promptGraph['8'].inputs.length, 33);

  const vaceMax = build48GbComfyWorkflow({
    pipelineId: 'wan22_vace_48gb',
    prompt: 'Crane sweep',
    frameCount: 121,
  });
  assert.equal(vaceMax.promptGraph['8'].inputs.length, 121);

  // Out-of-range and non-integer values throw DomainValidationError (no silent clamping)
  for (const badS2v of [0, 33, 48, 122, 241, 81.5]) {
    assert.throws(
      () =>
        build48GbComfyWorkflow({
          pipelineId: 'wan22_s2v_48gb',
          prompt: 'Singing close-up',
          frameCount: badS2v,
        }),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.statusCode === 400 &&
        err.field === 'frameCount',
      `Expected DomainValidationError for wan22_s2v_48gb frameCount=${badS2v}`
    );
  }

  for (const badVace of [0, 1, 32, 122, 241, 81.5]) {
    assert.throws(
      () =>
        build48GbComfyWorkflow({
          pipelineId: 'wan22_vace_48gb',
          prompt: 'Crane sweep',
          frameCount: badVace,
        }),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.statusCode === 400 &&
        err.field === 'frameCount',
      `Expected DomainValidationError for wan22_vace_48gb frameCount=${badVace}`
    );
  }
});

test('POST /api/cloud-gpu/submit rejects missing frames (400) and invalid /upload/image filenames (502), while allowing seedvr2_4k_48gb without a guide frame', async () => {
  let uploadResponseMode: 'valid' | 'missing_name' | 'bad_name' | 'traversal_name' = 'valid';
  const recordedRequests: Array<{ method: string; url: string }> = [];

  const { server: mockComfy, port: comfyPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      req.resume();
      req.on('end', () => {
        recordedRequests.push({ method: req.method ?? 'GET', url: req.url ?? '/' });
        if (req.url === '/upload/image') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          if (uploadResponseMode === 'missing_name') {
            res.end(JSON.stringify({}));
          } else if (uploadResponseMode === 'bad_name') {
            res.end(JSON.stringify({ name: 'bad name/with spaces!.png' }));
          } else if (uploadResponseMode === 'traversal_name') {
            res.end(JSON.stringify({ name: '../escape.png' }));
          } else {
            res.end(JSON.stringify({ name: 'uploaded_guide_ok.png' }));
          }
          return;
        }
        if (req.url === '/prompt') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ prompt_id: 'prompt_strict_ok', number: 1 }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-submit-strict-'));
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
    const validOnePxPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    // 1. All image-backed pipelines reject missing guide frame with HTTP 400 and zero upstream calls
    for (const pipelineId of [
      'wan22_vace_48gb',
      'wan22_s2v_48gb',
      'trellis2_glb_48gb',
      'qwen_image_edit_style_48gb',
      'flux_kontext_style_48gb',
    ] as const) {
      recordedRequests.length = 0;
      const res = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: comfyOrigin,
          pipelineId,
          prompt: 'Test shot',
        }),
      });
      assert.equal(
        res.status,
        400,
        `Expected HTTP 400 when ${pipelineId} lacks a guide frame`
      );
      assert.equal(recordedRequests.length, 0);
    }

    // 2. Missing or invalid /upload/image name returns HTTP 502 and never calls /prompt
    for (const mode of ['missing_name', 'bad_name', 'traversal_name'] as const) {
      uploadResponseMode = mode;
      recordedRequests.length = 0;
      const res = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: comfyOrigin,
          pipelineId: 'wan22_vace_48gb',
          prompt: 'Test shot',
          frameDataUrl: validOnePxPng,
        }),
      });
      assert.equal(
        res.status,
        502,
        `Expected HTTP 502 when /upload/image returns ${mode}`
      );
      assert.equal(
        recordedRequests.some((r) => r.url === '/prompt'),
        false,
        `Expected /prompt not to be called when /upload/image returns ${mode}`
      );
    }

    // 3. seedvr2_4k_48gb submits cleanly without a guide frame and omits uploadedImageName
    uploadResponseMode = 'valid';
    recordedRequests.length = 0;
    const seedvrRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: comfyOrigin,
        pipelineId: 'seedvr2_4k_48gb',
        prompt: '4K upscale master',
        slug: 'beat01_master',
      }),
    });
    assert.equal(seedvrRes.status, 200);
    const seedvrJson = (await seedvrRes.json()) as Record<string, unknown>;
    assert.equal(seedvrJson.promptId, 'prompt_strict_ok');
    assert.equal('uploadedImageName' in seedvrJson, false);
    assert.equal(
      recordedRequests.some((r) => r.url === '/upload/image'),
      false
    );
    assert.equal(
      recordedRequests.some((r) => r.url === '/prompt'),
      true
    );
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockComfy.closeAllConnections?.();
      mockComfy.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('GET /api/cloud-gpu/config surfaces defaultEndpointError when CLOUD_GPU_COMFY_URL is invalid, omits it when empty, and CloudGpuDrawer handles config errors and active queue filtering', async () => {
  // 1. Server with empty CLOUD_GPU_COMFY_URL omits defaultEndpointError
  const emptyPort = await getFreePort();
  const emptyTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-cfg-empty-'));
  const emptyChild = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: buildIsolatedServerEnv(emptyTmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(emptyPort),
      NORTHBARN_DB_PATH: path.join(emptyTmpDir, 'hub.db'),
    }),
    shell: false,
  });

  // 2. Server with invalid CLOUD_GPU_COMFY_URL returns defaultEndpointError
  const invalidPort = await getFreePort();
  const invalidTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-cfg-invalid-'));
  const invalidChild = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: buildIsolatedServerEnv(invalidTmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(invalidPort),
      NORTHBARN_DB_PATH: path.join(invalidTmpDir, 'hub.db'),
      CLOUD_GPU_COMFY_URL: 'http://evil.example.com:8188',
    }),
    shell: false,
  });

  try {
    await Promise.all([
      waitForServerReady(emptyPort, emptyChild),
      waitForServerReady(invalidPort, invalidChild),
    ]);

    const emptyRes = await fetch(`http://127.0.0.1:${emptyPort}/api/cloud-gpu/config`);
    assert.equal(emptyRes.status, 200);
    const emptyJson = (await emptyRes.json()) as Record<string, unknown>;
    assert.equal(emptyJson.defaultEndpointUrl, null);
    assert.equal('defaultEndpointError' in emptyJson, false);

    const invalidRes = await fetch(`http://127.0.0.1:${invalidPort}/api/cloud-gpu/config`);
    assert.equal(invalidRes.status, 200);
    const invalidJson = (await invalidRes.json()) as {
      defaultEndpointUrl?: string | null;
      defaultEndpointError?: string;
    };
    assert.equal(invalidJson.defaultEndpointUrl, null);
    assert.equal(typeof invalidJson.defaultEndpointError, 'string');
    assert.ok((invalidJson.defaultEndpointError ?? '').length > 0);

    // 3. loadCloudGpuConfigOnce forwards defaultEndpointError to onConfigError without calling onNotConfigured
    let capturedConfigError = '';
    let notConfiguredCalls = 0;
    let refreshPodsCalls = 0;
    const fakeFetchInvalidConfig = (async () =>
      new Response(JSON.stringify(invalidJson), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await loadCloudGpuConfigOnce(
      fakeFetchInvalidConfig,
      {
        onServerDefaultUrl: () => {},
        onHasServerAuthToken: () => {},
        onHasHfToken: () => {},
        onHasRunpodApiKey: () => {},
        onNotConfigured: () => {
          notConfiguredCalls += 1;
        },
        onRefreshRunpodPods: () => {
          refreshPodsCalls += 1;
        },
        onConfigError: (msg) => {
          capturedConfigError = msg;
        },
      },
      () => false
    );
    assert.equal(capturedConfigError, invalidJson.defaultEndpointError);
    assert.equal(notConfiguredCalls, 0);
    assert.equal(refreshPodsCalls, 0);
  } finally {
    await Promise.all([stopChild(emptyChild), stopChild(invalidChild)]);
    fs.rmSync(emptyTmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(invalidTmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  // 4. countActiveCloudJobs counts only queued and running jobs (excludes completed and error)
  const mixedJobs: ActiveCloudJob[] = [
    {
      promptId: 'job_queued',
      pipelineId: 'wan22_vace_48gb',
      title: 'Queued job',
      submittedAt: 1000,
      state: 'queued',
      artifacts: [],
    },
    {
      promptId: 'job_running',
      pipelineId: 'wan22_s2v_48gb',
      title: 'Running job',
      submittedAt: 1001,
      state: 'running',
      artifacts: [],
    },
    {
      promptId: 'job_completed',
      pipelineId: 'seedvr2_4k_48gb',
      title: 'Completed job',
      submittedAt: 1002,
      state: 'done',
      artifacts: [],
    },
    {
      promptId: 'job_error',
      pipelineId: 'trellis2_glb_48gb',
      title: 'Errored job',
      submittedAt: 1003,
      state: 'error',
      artifacts: [],
    },
  ];
  assert.equal(countActiveCloudJobs(mixedJobs), 2);
  assert.equal(
    countActiveCloudJobs(mixedJobs.filter((j) => j.state === 'done' || j.state === 'error')),
    0
  );
});

test('POST /api/cloud-gpu/status/batch validates inputs, handles /queue failures, resolves 12 queued jobs in 1 call, and isolates /history misses with <= 4 concurrency', async () => {
  let queueCalls = 0;
  let historyCalls = 0;
  let activeHistoryCalls = 0;
  let peakHistoryConcurrency = 0;
  let queueMode: 'ok' | 'http_500' | 'invalid_json' | 'invalid_array' = 'ok';

  const queuedIds = Array.from({ length: 12 }, (_, i) =>
    `prompt_batch_${String(i + 1).padStart(2, '0')}`
  );
  let activeQueueRunning: Array<[number, string]> = queuedIds
    .slice(0, 2)
    .map((id, idx) => [idx, id]);
  let activeQueuePending: Array<[number, string]> = queuedIds
    .slice(2)
    .map((id, idx) => [idx + 2, id]);

  const { server: mockUpstream, port: upstreamPort } =
    await bindTrustedLoopbackComfyServer(async (req, res) => {
      const reqPath = req.url || '/';
      if (reqPath === '/queue') {
        queueCalls += 1;
        if (queueMode === 'http_500') {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('ComfyUI /queue failure');
          return;
        }
        if (queueMode === 'invalid_json') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('not valid json {{{');
          return;
        }
        if (queueMode === 'invalid_array') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(['unexpected', 'array']));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            queue_running: activeQueueRunning,
            queue_pending: activeQueuePending,
          })
        );
        return;
      }

      if (reqPath.startsWith('/history/')) {
        historyCalls += 1;
        activeHistoryCalls += 1;
        peakHistoryConcurrency = Math.max(peakHistoryConcurrency, activeHistoryCalls);
        const promptId = decodeURIComponent(reqPath.slice('/history/'.length));
        try {
          // Small delay so concurrent /history calls overlap and test the <= 4 bound
          await new Promise<void>((resolve) => setTimeout(resolve, 25));

          if (promptId === 'prompt_batch_01' || promptId.startsWith('prompt_conc_')) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                [promptId]: {
                  status: { status_str: 'success', completed: true },
                  outputs: {
                    '14': {
                      gifs: [
                        {
                          filename: `${promptId}.mp4`,
                          subfolder: '',
                          type: 'output',
                        },
                      ],
                    },
                  },
                },
              })
            );
            return;
          }

          if (promptId === 'prompt_batch_02') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                prompt_batch_02: {
                  status: { status_str: 'error', completed: false },
                  outputs: {},
                },
              })
            );
            return;
          }

          if (promptId === 'prompt_hist_500') {
            res.writeHead(500, { 'Content-Type': 'text/plain' });
            res.end('history exploded');
            return;
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({}));
        } finally {
          activeHistoryCalls -= 1;
        }
        return;
      }

      res.writeHead(404);
      res.end();
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'northbarn-status-batch-')
  );
  const dbPath = path.join(tmpDir, 'hub.db');
  const upstreamOrigin = `http://127.0.0.1:${upstreamPort}`;

  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env: buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(serverPort),
      NORTHBARN_DB_PATH: dbPath,
      CLOUD_GPU_COMFY_URL: upstreamOrigin,
    }),
    shell: false,
  });

  try {
    await waitForServerReady(serverPort, child);
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    // 1. Validation: HTTP 400 on invalid endpointUrl, empty promptIds, >32 IDs, malformed IDs
    const tooManyIds = Array.from({ length: 33 }, (_, i) => `prompt_over_${String(i).padStart(2, '0')}`);
    for (const [label, body] of [
      ['private metadata endpointUrl', { endpointUrl: 'http://169.254.169.254/latest', promptIds: ['prompt_valid_01'] }],
      ['malformed endpointUrl', { endpointUrl: 'not-a-url', promptIds: ['prompt_valid_01'] }],
      ['empty promptIds', { endpointUrl: upstreamOrigin, promptIds: [] }],
      ['non-array promptIds', { endpointUrl: upstreamOrigin, promptIds: 'prompt_valid_01' }],
      ['>32 promptIds', { endpointUrl: upstreamOrigin, promptIds: tooManyIds }],
      ['invalid promptId chars', { endpointUrl: upstreamOrigin, promptIds: ['prompt_valid_01', 'bad!id'] }],
      ['too-short promptId', { endpointUrl: upstreamOrigin, promptIds: ['short'] }],
    ] as const) {
      const r = await fetch(`${baseUrl}/api/cloud-gpu/status/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 400, `Expected HTTP 400 for ${label}, got ${r.status}`);
    }
    assert.equal(queueCalls, 0, 'Validation failures must not hit upstream /queue');

    // 2. 12-job batch where all 12 jobs are in /queue (plus duplicate IDs) -> 1 /queue, 0 /history
    const batch12Res = await fetch(`${baseUrl}/api/cloud-gpu/status/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptIds: [...queuedIds, queuedIds[0], queuedIds[5]],
      }),
    });
    assert.equal(batch12Res.status, 200);
    const batch12Json = (await batch12Res.json()) as {
      results: Array<{ promptId: string; state: string; artifacts: unknown[] }>;
    };
    assert.equal(batch12Json.results.length, 12, 'Expected deduplicated 12 results');
    assert.deepEqual(
      batch12Json.results.map((r) => r.promptId),
      queuedIds,
      'Expected request order to be preserved after deduplication'
    );
    assert.equal(batch12Json.results[0].state, 'running');
    assert.equal(batch12Json.results[1].state, 'running');
    for (let i = 2; i < 12; i += 1) {
      assert.equal(batch12Json.results[i].state, 'queued');
      assert.deepEqual(batch12Json.results[i].artifacts, []);
    }
    assert.equal(queueCalls, 1, 'Expected exactly 1 /queue call for 12 active jobs');
    assert.equal(historyCalls, 0, 'Expected 0 /history calls when all 12 jobs are in /queue');

    // 3. 12-job batch where 2 jobs leave /queue -> 1 /queue + 2 /history calls
    queueCalls = 0;
    historyCalls = 0;
    activeQueueRunning = [[2, queuedIds[2]]];
    activeQueuePending = queuedIds.slice(3).map((id, idx) => [idx + 3, id]);

    const twoMissRes = await fetch(`${baseUrl}/api/cloud-gpu/status/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptIds: queuedIds,
      }),
    });
    assert.equal(twoMissRes.status, 200);
    const twoMissJson = (await twoMissRes.json()) as {
      results: Array<{
        promptId: string;
        state?: string;
        artifacts?: Array<{ filename: string; mediaKind: string }>;
        error?: string;
      }>;
    };
    assert.equal(queueCalls, 1, 'Expected 1 /queue call for 12 jobs with 2 misses');
    assert.equal(historyCalls, 2, 'Expected 2 /history calls for the 2 jobs missing from /queue');
    assert.equal(twoMissJson.results[0].promptId, 'prompt_batch_01');
    assert.equal(twoMissJson.results[0].state, 'done');
    assert.equal(twoMissJson.results[0].artifacts?.[0]?.filename, 'prompt_batch_01.mp4');
    assert.equal(twoMissJson.results[0].artifacts?.[0]?.mediaKind, 'video');
    assert.equal(twoMissJson.results[1].promptId, 'prompt_batch_02');
    assert.equal(twoMissJson.results[1].state, 'error');
    assert.match(twoMissJson.results[1].error ?? '', /node history/i);
    assert.equal(twoMissJson.results[2].state, 'running');
    assert.equal(twoMissJson.results[3].state, 'queued');

    // 4. Per-job /history error isolation + bounded concurrency <= 4 across 7 misses
    queueCalls = 0;
    historyCalls = 0;
    peakHistoryConcurrency = 0;
    const mixedMissIds = [
      queuedIds[2], // still running in /queue
      'prompt_hist_500', // /history returns 500 -> ok: false isolated
      'prompt_dropped_404', // missing from /queue and /history -> state: 'error'
      'prompt_conc_01',
      'prompt_conc_02',
      'prompt_conc_03',
      'prompt_conc_04',
      'prompt_conc_05',
      'prompt_conc_06',
    ];
    const isolatedRes = await fetch(`${baseUrl}/api/cloud-gpu/status/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptIds: mixedMissIds,
      }),
    });
    assert.equal(isolatedRes.status, 200);
    const isolatedJson = (await isolatedRes.json()) as {
      results: Array<{
        promptId: string;
        ok?: boolean;
        state?: string;
        error?: string;
        artifacts?: Array<{ filename: string }>;
      }>;
    };
    assert.equal(queueCalls, 1);
    assert.equal(historyCalls, 8);
    assert.ok(
      peakHistoryConcurrency <= 4,
      `Expected /history concurrency <= 4, observed ${peakHistoryConcurrency}`
    );
    assert.equal(isolatedJson.results[0].state, 'running');
    assert.equal(isolatedJson.results[1].promptId, 'prompt_hist_500');
    assert.equal(isolatedJson.results[1].ok, false);
    assert.match(isolatedJson.results[1].error ?? '', /HTTP 500/);
    assert.equal(isolatedJson.results[2].promptId, 'prompt_dropped_404');
    assert.equal(isolatedJson.results[2].state, 'error');
    assert.match(isolatedJson.results[2].error ?? '', /not found in ComfyUI \/history or \/queue/i);
    assert.equal(isolatedJson.results[3].state, 'done');
    assert.equal(isolatedJson.results[3].artifacts?.[0]?.filename, 'prompt_conc_01.mp4');

    // 5. Upstream /queue failures return HTTP 502
    for (const mode of ['http_500', 'invalid_json', 'invalid_array'] as const) {
      queueMode = mode;
      const failRes = await fetch(`${baseUrl}/api/cloud-gpu/status/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: upstreamOrigin,
          promptIds: ['prompt_batch_01'],
        }),
      });
      assert.equal(failRes.status, 502, `Expected HTTP 502 for /queue mode=${mode}, got ${failRes.status}`);
    }

    // 6. Upstream down returns HTTP 502/504
    await new Promise<void>((resolve) => {
      mockUpstream.closeAllConnections?.();
      mockUpstream.close(() => resolve());
    });
    const downRes = await fetch(`${baseUrl}/api/cloud-gpu/status/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: upstreamOrigin,
        promptIds: ['prompt_batch_01'],
      }),
    });
    assert.ok(
      downRes.status === 502 || downRes.status === 504,
      `Expected HTTP 502/504 when upstream is down, got ${downRes.status}`
    );
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockUpstream.closeAllConnections?.();
      mockUpstream.close(() => resolve());
    });
    fs.rmSync(tmpDir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

test('createCloudGpuPollLoop supports pollBatch with overlap protection, AbortSignal cancellation, and referential-equality batch updates', async () => {
  let jobsRef: ActiveCloudJob[] = [
    {
      promptId: 'prompt_b_01',
      pipelineId: 'wan22_vace_48gb',
      title: 'Batch Job 1',
      submittedAt: 1000,
      state: 'queued',
      artifacts: [],
    },
    {
      promptId: 'prompt_b_02',
      pipelineId: 'wan22_s2v_48gb',
      title: 'Batch Job 2',
      submittedAt: 1001,
      state: 'running',
      artifacts: [],
    },
    {
      promptId: 'prompt_b_03',
      pipelineId: 'trellis2_glb_48gb',
      title: 'Batch Job 3',
      submittedAt: 1002,
      state: 'queued',
      artifacts: [],
    },
  ];

  // 1. applyCloudJobBatchPollResults preserves referential equality for unchanged jobs
  const unchanged = applyCloudJobBatchPollResults(
    jobsRef,
    ['prompt_b_01', 'prompt_b_02', 'prompt_b_03'],
    [
      { promptId: 'prompt_b_01', state: 'queued', artifacts: [] },
      { promptId: 'prompt_b_02', state: 'running', artifacts: [] },
      { promptId: 'prompt_b_03', state: 'queued', artifacts: [] },
    ]
  );
  assert.equal(unchanged, jobsRef, 'Expected identical array reference when no job changed');

  const partialUpdated = applyCloudJobBatchPollResults(
    jobsRef,
    ['prompt_b_01', 'prompt_b_02', 'prompt_b_03'],
    [
      { promptId: 'prompt_b_01', state: 'done', artifacts: [] },
      { promptId: 'prompt_b_02', state: 'running', artifacts: [] },
      { promptId: 'prompt_b_03', ok: false, error: 'ComfyUI /history returned HTTP 500.' },
    ]
  );
  assert.notEqual(partialUpdated, jobsRef);
  assert.equal(partialUpdated[0].state, 'done');
  assert.equal(partialUpdated[1], jobsRef[1], 'Unchanged job must preserve object identity');
  assert.equal(partialUpdated[2].pollFailureCount, 1);

  // 2. createCloudGpuPollLoop with pollBatch executes once per tick without overlap
  const batchCalls: string[][] = [];
  let activeTicks = 0;
  let maxConcurrentTicks = 0;
  let tick1EndedAt = 0;
  let tick2StartedAt = 0;
  let resolveTwoTicks!: () => void;
  const twoTicksDone = new Promise<void>((resolve) => {
    resolveTwoTicks = resolve;
  });

  const loop = createCloudGpuPollLoop({
    intervalMs: 25,
    getPendingJobIds: () =>
      jobsRef
        .filter((j) => (j.state === 'queued' || j.state === 'running') && !j.pollPaused)
        .map((j) => j.promptId),
    pollBatch: async (promptIds, signal) => {
      const tickNum = batchCalls.length + 1;
      batchCalls.push([...promptIds]);
      if (tickNum === 2) {
        tick2StartedAt = Date.now();
      }
      activeTicks += 1;
      maxConcurrentTicks = Math.max(maxConcurrentTicks, activeTicks);

      // Sleep longer than intervalMs (55ms > 25ms) to verify zero overlap
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 55);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            resolve();
          },
          { once: true }
        );
      });

      activeTicks -= 1;
      if (signal.aborted) return;

      if (tickNum === 1) {
        tick1EndedAt = Date.now();
        jobsRef = applyCloudJobBatchPollResults(jobsRef, promptIds, [
          { promptId: 'prompt_b_01', state: 'done', artifacts: [] },
          { promptId: 'prompt_b_02', state: 'running', artifacts: [] },
          { promptId: 'prompt_b_03', state: 'queued', artifacts: [] },
        ]);
      } else if (tickNum === 2) {
        resolveTwoTicks();
      }
    },
  });

  try {
    await twoTicksDone;
    assert.equal(batchCalls.length, 2, 'Expected exactly 2 batch calls across 2 ticks');
    assert.deepEqual(batchCalls[0], ['prompt_b_01', 'prompt_b_02', 'prompt_b_03']);
    assert.deepEqual(batchCalls[1], ['prompt_b_02', 'prompt_b_03']);
    assert.equal(maxConcurrentTicks, 1, 'Expected zero overlapping pollBatch ticks');
    assert.ok(
      tick2StartedAt >= tick1EndedAt,
      `Expected tick 2 (${tick2StartedAt}) to start only after tick 1 ended (${tick1EndedAt})`
    );
  } finally {
    loop.stop();
  }

  // 3. stop() aborts in-flight pollBatch AbortSignal immediately
  let abortedObserved = false;
  let resolveStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    resolveStarted = resolve;
  });
  const abortLoop = createCloudGpuPollLoop({
    intervalMs: 10,
    getPendingJobIds: () => ['prompt_batch_abort_01', 'prompt_batch_abort_02'],
    pollBatch: async (_promptIds, signal) => {
      resolveStarted();
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            abortedObserved = true;
            resolve();
          },
          { once: true }
        );
      });
    },
  });
  await started;
  abortLoop.stop();
  assert.equal(abortedObserved, true, 'Expected stop() to abort in-flight pollBatch AbortSignal');
});

test('compileShotPackTo48GbWorkflows pads short VACE and S2V Shot Packs with trim metadata while keeping exact-floor and multi-segment plans unpadded', async () => {
  const {
    buildRunPodAntigravityShotPack,
    createInitialNorthBarnMultiStudioState,
  } = await import('../hub/northBarnStudioStore');
  const { normalizeShotPackToV3 } = await import('../hub/shotPackV3');

  const state = createInitialNorthBarnMultiStudioState();
  const filmRoom = state.studios.film;
  const singingRoom = {
    ...filmRoom,
    teaMix: {
      ...filmRoom.teaMix,
      silentActingLocked: false,
    },
  };

  // 1. Padded VACE single-segment (1.0s = 24 frames -> 33 rendered, 9 padded)
  const vace24V2 = buildRunPodAntigravityShotPack(filmRoom, {
    ...filmRoom.filmScenes[0],
    startSec: 0,
    endSec: 1,
  });
  const vace24V3 = normalizeShotPackToV3(vace24V2).shotPack!;
  assert.equal(vace24V3.pipelineId, 'wan22_vace_48gb');
  assert.equal(vace24V3.timing.frameCount, 24);

  const vace24Plan = compileShotPackTo48GbWorkflows(vace24V3, {
    inputImageName: 'quick_cut_start.png',
    vramTotalMiB: 48000,
    seed: 2026,
  });
  assert.equal(vace24Plan.totalFrames, 24);
  assert.equal(vace24Plan.requestedFrameCount, 24);
  assert.equal(vace24Plan.renderedFrameCount, 33);
  assert.equal(vace24Plan.paddedFrames, 9);
  assert.equal(vace24Plan.trimRequired, true);
  assert.deepEqual(vace24Plan.trimRange, { startFrame: 0, endFrame: 23 });
  assert.equal(vace24Plan.allowHighVramFlag, false);
  assert.equal(vace24Plan.minVramFloorMiB, 44000);
  assert.ok(vace24Plan.estimatedPeakVramGb <= 36.4);
  assert.equal(vace24Plan.segments.length, 1);
  const vace24Seg = vace24Plan.segments[0];
  assert.equal(vace24Seg.startFrame, 0);
  assert.equal(vace24Seg.endFrame, 23);
  assert.equal(vace24Seg.frameCount, 33);
  assert.equal(vace24Seg.requestedFrameCount, 24);
  assert.equal(vace24Seg.renderedFrameCount, 33);
  assert.equal(vace24Seg.paddedFrames, 9);
  assert.equal(vace24Seg.trimRequired, true);
  assert.deepEqual(vace24Seg.trimRange, { startFrame: 0, endFrame: 23 });
  assert.equal(vace24Seg.workflow.promptGraph['8'].class_type, 'WanVaceToVideo');
  assert.equal(vace24Seg.workflow.promptGraph['8'].inputs.length, 33);

  // 2. Padded S2V single-segment (1.5s = 36 frames -> 49 rendered, 13 padded)
  const s2v36V2 = buildRunPodAntigravityShotPack(singingRoom, {
    ...singingRoom.filmScenes[0],
    startSec: 0,
    endSec: 1.5,
  });
  const s2v36V3 = normalizeShotPackToV3(s2v36V2).shotPack!;
  assert.equal(s2v36V3.pipelineId, 'wan22_s2v_48gb');
  assert.equal(s2v36V3.timing.frameCount, 36);

  const s2v36Plan = compileShotPackTo48GbWorkflows(s2v36V3, {
    inputImageName: 'vocal_beat_start.png',
    vramTotalMiB: 48000,
    seed: 2027,
  });
  assert.equal(s2v36Plan.totalFrames, 36);
  assert.equal(s2v36Plan.requestedFrameCount, 36);
  assert.equal(s2v36Plan.renderedFrameCount, 49);
  assert.equal(s2v36Plan.paddedFrames, 13);
  assert.equal(s2v36Plan.trimRequired, true);
  assert.deepEqual(s2v36Plan.trimRange, { startFrame: 0, endFrame: 35 });
  assert.equal(s2v36Plan.segments.length, 1);
  const s2v36Seg = s2v36Plan.segments[0];
  assert.equal(s2v36Seg.startFrame, 0);
  assert.equal(s2v36Seg.endFrame, 35);
  assert.equal(s2v36Seg.frameCount, 49);
  assert.equal(s2v36Seg.requestedFrameCount, 36);
  assert.equal(s2v36Seg.renderedFrameCount, 49);
  assert.equal(s2v36Seg.paddedFrames, 13);
  assert.equal(s2v36Seg.trimRequired, true);
  assert.deepEqual(s2v36Seg.trimRange, { startFrame: 0, endFrame: 35 });
  assert.equal(s2v36Seg.workflow.promptGraph['10'].class_type, 'WanSoundImageToVideo');
  assert.equal(s2v36Seg.workflow.promptGraph['10'].inputs.length, 49);

  // 3. Clamped fallback timings (inverted, zero, negative, NaN -> 24 frames) compile cleanly for VACE & S2V
  const clampedTimingCases: Array<{ label: string; startSec: number; endSec: number }> = [
    { label: 'inverted', startSec: 12, endSec: 4 },
    { label: 'zero', startSec: 0, endSec: 0 },
    { label: 'negative', startSec: -5, endSec: -1 },
    { label: 'NaN', startSec: Number.NaN, endSec: Number.NaN },
  ];
  for (const tc of clampedTimingCases) {
    const clampedVaceV2 = buildRunPodAntigravityShotPack(filmRoom, {
      ...filmRoom.filmScenes[0],
      startSec: tc.startSec,
      endSec: tc.endSec,
    });
    const clampedVacePlan = compileShotPackTo48GbWorkflows(clampedVaceV2, {
      inputImageName: 'clamped_vace.png',
    });
    assert.equal(clampedVacePlan.requestedFrameCount, 24, `VACE ${tc.label} requestedFrameCount`);
    assert.equal(clampedVacePlan.renderedFrameCount, 33, `VACE ${tc.label} renderedFrameCount`);
    assert.equal(clampedVacePlan.paddedFrames, 9, `VACE ${tc.label} paddedFrames`);
    assert.equal(clampedVacePlan.trimRequired, true, `VACE ${tc.label} trimRequired`);
    assert.deepEqual(clampedVacePlan.trimRange, { startFrame: 0, endFrame: 23 });
    assert.equal(clampedVacePlan.segments[0].workflow.promptGraph['8'].inputs.length, 33);

    const clampedS2vV2 = buildRunPodAntigravityShotPack(singingRoom, {
      ...singingRoom.filmScenes[0],
      startSec: tc.startSec,
      endSec: tc.endSec,
    });
    const clampedS2vPlan = compileShotPackTo48GbWorkflows(clampedS2vV2, {
      inputImageName: 'clamped_s2v.png',
    });
    assert.equal(clampedS2vPlan.requestedFrameCount, 24, `S2V ${tc.label} requestedFrameCount`);
    assert.equal(clampedS2vPlan.renderedFrameCount, 49, `S2V ${tc.label} renderedFrameCount`);
    assert.equal(clampedS2vPlan.paddedFrames, 25, `S2V ${tc.label} paddedFrames`);
    assert.equal(clampedS2vPlan.trimRequired, true, `S2V ${tc.label} trimRequired`);
    assert.deepEqual(clampedS2vPlan.trimRange, { startFrame: 0, endFrame: 23 });
    assert.equal(clampedS2vPlan.segments[0].workflow.promptGraph['10'].inputs.length, 49);
  }

  // 4. Exact-floor Shot Packs (33 frames VACE, 49 frames S2V) have zero padding and trimRequired: false
  const exactVaceV3 = {
    ...vace24V3,
    timing: {
      startSec: 0,
      endSec: 1.38,
      durationSec: 1.38,
      fps: 24 as const,
      frameCount: 33,
    },
  };
  const exactVacePlan = compileShotPackTo48GbWorkflows(exactVaceV3, {
    inputImageName: 'exact_vace.png',
  });
  assert.equal(exactVacePlan.requestedFrameCount, 33);
  assert.equal(exactVacePlan.renderedFrameCount, 33);
  assert.equal(exactVacePlan.paddedFrames, 0);
  assert.equal(exactVacePlan.trimRequired, false);
  assert.deepEqual(exactVacePlan.trimRange, { startFrame: 0, endFrame: 32 });
  assert.equal(exactVacePlan.segments.length, 1);
  assert.equal(exactVacePlan.segments[0].paddedFrames, 0);
  assert.equal(exactVacePlan.segments[0].trimRequired, false);
  assert.equal(exactVacePlan.segments[0].workflow.promptGraph['8'].inputs.length, 33);

  const exactS2vV3 = {
    ...s2v36V3,
    timing: {
      startSec: 0,
      endSec: 2.04,
      durationSec: 2.04,
      fps: 24 as const,
      frameCount: 49,
    },
  };
  const exactS2vPlan = compileShotPackTo48GbWorkflows(exactS2vV3, {
    inputImageName: 'exact_s2v.png',
  });
  assert.equal(exactS2vPlan.requestedFrameCount, 49);
  assert.equal(exactS2vPlan.renderedFrameCount, 49);
  assert.equal(exactS2vPlan.paddedFrames, 0);
  assert.equal(exactS2vPlan.trimRequired, false);
  assert.deepEqual(exactS2vPlan.trimRange, { startFrame: 0, endFrame: 48 });
  assert.equal(exactS2vPlan.segments.length, 1);
  assert.equal(exactS2vPlan.segments[0].paddedFrames, 0);
  assert.equal(exactS2vPlan.segments[0].trimRequired, false);
  assert.equal(exactS2vPlan.segments[0].workflow.promptGraph['10'].inputs.length, 49);

  // 5. Canonical 15-second (360-frame) multi-segment plan has paddedFrames: 0 and trimRequired: false
  const beat360V2 = buildRunPodAntigravityShotPack(filmRoom, {
    ...filmRoom.filmScenes[0],
    startSec: 0,
    endSec: 15,
  });
  const beat360Plan = compileShotPackTo48GbWorkflows(beat360V2, {
    inputImageName: 'beat360.png',
  });
  assert.equal(beat360Plan.totalFrames, 360);
  assert.equal(beat360Plan.requestedFrameCount, 360);
  assert.equal(beat360Plan.renderedFrameCount, 360);
  assert.equal(beat360Plan.paddedFrames, 0);
  assert.equal(beat360Plan.trimRequired, false);
  assert.deepEqual(beat360Plan.trimRange, { startFrame: 0, endFrame: 359 });
  assert.ok(beat360Plan.segments.length >= 3);
  for (const seg of beat360Plan.segments) {
    assert.equal(seg.paddedFrames, 0);
    assert.equal(seg.trimRequired, false);
    assert.equal(seg.requestedFrameCount, seg.frameCount);
    assert.equal(seg.renderedFrameCount, seg.frameCount);
    assert.deepEqual(seg.trimRange, {
      startFrame: 0,
      endFrame: seg.requestedFrameCount - 1,
    });
  }
});

test('POST /api/cloud-gpu/submit propagates trim metadata for short padded VACE (24->33) and S2V (36->49) Shot Packs', async () => {
  const {
    buildRunPodAntigravityShotPack,
    createInitialNorthBarnMultiStudioState,
  } = await import('../hub/northBarnStudioStore');
  const { normalizeShotPackToV3 } = await import('../hub/shotPackV3');

  const state = createInitialNorthBarnMultiStudioState();
  const filmRoom = state.studios.film;
  const singingRoom = {
    ...filmRoom,
    teaMix: {
      ...filmRoom.teaMix,
      silentActingLocked: false,
    },
  };

  const vace24V3 = normalizeShotPackToV3(
    buildRunPodAntigravityShotPack(filmRoom, {
      ...filmRoom.filmScenes[0],
      startSec: 0,
      endSec: 1,
    })
  ).shotPack!;

  const s2v36V3 = normalizeShotPackToV3(
    buildRunPodAntigravityShotPack(singingRoom, {
      ...singingRoom.filmScenes[0],
      startSec: 0,
      endSec: 1.5,
    })
  ).shotPack!;

  const submittedPrompts: Array<Record<string, { class_type: string; inputs: Record<string, unknown> }>> = [];
  let promptCounter = 0;

  const { server: mockComfy, port: comfyPort } =
    await bindTrustedLoopbackComfyServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        const bodyStr = Buffer.concat(chunks).toString('utf8');
        if (req.url === '/upload/image') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ name: 'guide_short.png' }));
          return;
        }
        if (req.url === '/prompt') {
          const parsed = JSON.parse(bodyStr) as {
            prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
          };
          submittedPrompts.push(parsed.prompt);
          promptCounter += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              prompt_id: `trim_prompt_${promptCounter}`,
              number: promptCounter,
            })
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

  const serverPort = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-short-pack-submit-'));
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

  const validOnePxPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  try {
    await waitForServerReady(serverPort, child);
    const baseUrl = `http://127.0.0.1:${serverPort}`;

    // 1. Submit 24-frame VACE Shot Pack -> HTTP 200 with 33-frame padded graph + trim metadata
    const vaceRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: comfyOrigin,
        pipelineId: 'wan22_vace_48gb',
        frameDataUrl: validOnePxPng,
        shotPack: vace24V3,
      }),
    });
    assert.equal(vaceRes.status, 200);
    const vaceJson = (await vaceRes.json()) as {
      promptId: string;
      segmentCount: number;
      requestedFrameCount: number;
      renderedFrameCount: number;
      paddedFrames: number;
      trimRequired: boolean;
      trimRange: { startFrame: number; endFrame: number };
      segments: Array<{
        frameCount: number;
        requestedFrameCount: number;
        renderedFrameCount: number;
        paddedFrames: number;
        trimRequired: boolean;
        trimRange: { startFrame: number; endFrame: number };
      }>;
    };
    assert.equal(vaceJson.segmentCount, 1);
    assert.equal(vaceJson.requestedFrameCount, 24);
    assert.equal(vaceJson.renderedFrameCount, 33);
    assert.equal(vaceJson.paddedFrames, 9);
    assert.equal(vaceJson.trimRequired, true);
    assert.deepEqual(vaceJson.trimRange, { startFrame: 0, endFrame: 23 });
    assert.equal(vaceJson.segments[0].frameCount, 33);
    assert.equal(vaceJson.segments[0].requestedFrameCount, 24);
    assert.equal(vaceJson.segments[0].renderedFrameCount, 33);
    assert.equal(vaceJson.segments[0].paddedFrames, 9);
    assert.equal(vaceJson.segments[0].trimRequired, true);
    assert.deepEqual(vaceJson.segments[0].trimRange, { startFrame: 0, endFrame: 23 });
    assert.equal(submittedPrompts[0]['8'].inputs.length, 33);

    // 2. Submit 36-frame S2V Shot Pack -> HTTP 200 with 49-frame padded graph + trim metadata
    const s2vRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: comfyOrigin,
        pipelineId: 'wan22_s2v_48gb',
        frameDataUrl: validOnePxPng,
        shotPack: s2v36V3,
      }),
    });
    assert.equal(s2vRes.status, 200);
    const s2vJson = (await s2vRes.json()) as typeof vaceJson;
    assert.equal(s2vJson.segmentCount, 1);
    assert.equal(s2vJson.requestedFrameCount, 36);
    assert.equal(s2vJson.renderedFrameCount, 49);
    assert.equal(s2vJson.paddedFrames, 13);
    assert.equal(s2vJson.trimRequired, true);
    assert.deepEqual(s2vJson.trimRange, { startFrame: 0, endFrame: 35 });
    assert.equal(s2vJson.segments[0].frameCount, 49);
    assert.equal(s2vJson.segments[0].requestedFrameCount, 36);
    assert.equal(s2vJson.segments[0].renderedFrameCount, 49);
    assert.equal(s2vJson.segments[0].paddedFrames, 13);
    assert.equal(s2vJson.segments[0].trimRequired, true);
    assert.deepEqual(s2vJson.segments[0].trimRange, { startFrame: 0, endFrame: 35 });
    assert.equal(submittedPrompts[1]['10'].inputs.length, 49);
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => {
      mockComfy.closeAllConnections?.();
      mockComfy.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});





