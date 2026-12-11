import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  captureViewportCanvasPng,
  postSynthesisJson,
  resolveEcsSynthesisTelemetry,
  type CaptureCapableCanvas,
} from './workbenchSynthesis';
import { EngineDock } from '../components/EngineDock';
import { ECS_GAME_CARTRIDGES } from '../ecs-engine/ecsWire';
import { GAME_TEMPLATES } from '../physics-engine/spgWire';
import {
  DEFAULT_ANTI_CHEAT_RULES,
  DEFAULT_TRAINED_POLICY,
} from '../physics-engine/aiTrainer';
import { HBHL_CLUBS, SIGNATURE_HBHL_PLAYS } from '../physics-engine/hbhlData';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function makeResponse(
  body: string,
  init: { status: number; statusText?: string; headers?: Record<string, string> }
): Response {
  return new Response(body, {
    status: init.status,
    statusText: init.statusText ?? '',
    headers: init.headers,
  });
}

test('postSynthesisJson surfaces HTTP 500/502 non-JSON responses with status code instead of network error', async () => {
  const html502 = '<!doctype html><html><body><h1>502 Bad Gateway</h1><p>nginx</p></body></html>';
  const res502 = await postSynthesisJson<{ genome?: { name: string } }, 'genome'>({
    url: '/api/synthesize',
    body: { prompt: 'lantern' },
    requiredKey: 'genome',
    label: 'asset synthesis',
    fallbackHttpError: 'Synthesis request failed.',
    networkError: 'Network error while contacting the synthesis server.',
    fetchFn: async () =>
      makeResponse(html502, {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'Content-Type': 'text/html' },
      }),
  });

  assert.equal(res502.ok, false);
  assert.equal(res502.kind, 'http');
  assert.equal(res502.status, 502);
  assert.match(res502.error, /HTTP 502/);
  assert.match(res502.error, /502 Bad Gateway/);
  assert.doesNotMatch(res502.error, /Network error/i);

  const res500 = await postSynthesisJson<{ world?: { name: string } }, 'world'>({
    url: '/api/synthesize-world',
    body: { prompt: 'canyon' },
    requiredKey: 'world',
    label: 'world synthesis',
    fallbackHttpError: 'World synthesis request failed.',
    networkError: 'Network error while contacting the world synthesis server.',
    fetchFn: async () =>
      makeResponse('', {
        status: 500,
        statusText: 'Internal Server Error',
      }),
  });

  assert.equal(res500.ok, false);
  assert.equal(res500.kind, 'http');
  assert.equal(res500.status, 500);
  assert.match(res500.error, /HTTP 500 Internal Server Error/);
  assert.doesNotMatch(res500.error, /Network error/i);
});

test('postSynthesisJson extracts JSON error bodies on non-OK HTTP responses', async () => {
  const res = await postSynthesisJson<{ ecsGenome?: { name: string } }, 'ecsGenome'>({
    url: '/api/synthesize-ecs',
    body: { prompt: 'broken game' },
    requiredKey: 'ecsGenome',
    label: 'Universal ECS synthesis',
    fallbackHttpError: 'Universal ECS game synthesis failed.',
    networkError: 'Network error while contacting the Universal ECS synthesis server.',
    fetchFn: async () =>
      makeResponse(JSON.stringify({ error: '3-second playability audit failed' }), {
        status: 422,
        statusText: 'Unprocessable Entity',
        headers: { 'Content-Type': 'application/json' },
      }),
  });

  assert.equal(res.ok, false);
  assert.equal(res.kind, 'http');
  assert.equal(res.status, 422);
  assert.equal(res.error, '3-second playability audit failed');
});

test('postSynthesisJson rejects HTTP 200 malformed JSON and missing required payload keys', async () => {
  const malformed = await postSynthesisJson<{ game?: { name: string } }, 'game'>({
    url: '/api/synthesize-game',
    body: { prompt: 'hockey' },
    requiredKey: 'game',
    label: 'physics game synthesis',
    fallbackHttpError: 'Physics game synthesis failed.',
    networkError: 'Network error while contacting the physics game synthesis server.',
    fetchFn: async () => makeResponse('{not valid json', { status: 200 }),
  });

  assert.equal(malformed.ok, false);
  assert.equal(malformed.kind, 'parse');
  assert.match(malformed.error, /Invalid JSON response/);
  assert.doesNotMatch(malformed.error, /Network error/i);

  for (const requiredKey of ['genome', 'world', 'ecsGenome', 'game'] as const) {
    const missing = await postSynthesisJson<
      Record<string, unknown>,
      typeof requiredKey
    >({
      url: '/api/test',
      body: { prompt: 'test' },
      requiredKey,
      label: 'synthesis',
      fallbackHttpError: 'Synthesis failed.',
      networkError: 'Network error.',
      fetchFn: async () =>
        makeResponse(JSON.stringify({ latencyMs: 42, outputTokens: 90 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    assert.equal(missing.ok, false);
    assert.equal(missing.kind, 'payload');
    assert.match(missing.error, new RegExp(`missing required "${requiredKey}" payload`));
  }
});

test('postSynthesisJson returns network error only when fetch rejects and succeeds with valid payload', async () => {
  const netErr = await postSynthesisJson<{ genome?: { name: string } }, 'genome'>({
    url: '/api/synthesize',
    body: { prompt: 'lantern' },
    requiredKey: 'genome',
    label: 'asset synthesis',
    fallbackHttpError: 'Synthesis request failed.',
    networkError: 'Network error while contacting the synthesis server.',
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });

  assert.equal(netErr.ok, false);
  assert.equal(netErr.kind, 'network');
  assert.equal(
    netErr.error,
    'Network error while contacting the synthesis server.'
  );

  const okRes = await postSynthesisJson<
    { genome?: { name: string }; latencyMs?: number; outputTokens?: number },
    'genome'
  >({
    url: '/api/synthesize',
    body: { prompt: 'lantern' },
    requiredKey: 'genome',
    label: 'asset synthesis',
    fallbackHttpError: 'Synthesis request failed.',
    networkError: 'Network error while contacting the synthesis server.',
    fetchFn: async () =>
      makeResponse(
        JSON.stringify({
          genome: { name: 'Amber Lantern' },
          latencyMs: 215,
          outputTokens: 140,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  assert.equal(okRes.ok, true);
  assert.equal(okRes.data.genome.name, 'Amber Lantern');
  assert.equal(okRes.data.latencyMs, 215);
  assert.equal(okRes.data.outputTokens, 140);
});

test('resolveEcsSynthesisTelemetry uses measured duration and 0 tokens instead of hardcoded 120ms/180 tokens', () => {
  const missingBoth = resolveEcsSynthesisTelemetry({
    latencyMs: undefined,
    outputTokens: undefined,
    measuredElapsedMs: 47.6,
  });
  assert.equal(missingBoth.durationMs, 48);
  assert.equal(missingBoth.outputTokens, 0);
  assert.equal(missingBoth.latencyFromServer, false);
  assert.equal(missingBoth.tokensFromServer, false);
  assert.ok(missingBoth.telemetryNote?.includes('telemetry unavailable'));

  // Explicit zero telemetry from server must remain 0 (never coerced to 120 or 180)
  const explicitZero = resolveEcsSynthesisTelemetry({
    latencyMs: 0,
    outputTokens: 0,
    measuredElapsedMs: 350,
  });
  assert.equal(explicitZero.durationMs, 0);
  assert.equal(explicitZero.outputTokens, 0);
  assert.equal(explicitZero.latencyFromServer, true);
  assert.equal(explicitZero.tokensFromServer, true);
  assert.equal(explicitZero.telemetryNote, null);

  // Invalid / negative values fall back to local measurement & 0 tokens
  const invalidValues = resolveEcsSynthesisTelemetry({
    latencyMs: Number.NaN,
    outputTokens: -10,
    measuredElapsedMs: 83.2,
  });
  assert.equal(invalidValues.durationMs, 83);
  assert.equal(invalidValues.outputTokens, 0);
  assert.equal(invalidValues.latencyFromServer, false);
  assert.equal(invalidValues.tokensFromServer, false);
  assert.ok(invalidValues.telemetryNote !== null);

  // Valid server values are preserved without a missing-telemetry note
  const validServer = resolveEcsSynthesisTelemetry({
    latencyMs: 412,
    outputTokens: 256,
    measuredElapsedMs: 500,
  });
  assert.equal(validServer.durationMs, 412);
  assert.equal(validServer.outputTokens, 256);
  assert.equal(validServer.telemetryNote, null);
});

test('captureViewportCanvasPng distinguishes missing canvas from readback exceptions', () => {
  const missing = captureViewportCanvasPng(null);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'canvas_not_ready');
  assert.match(missing.message, /3D canvas is still initializing/);

  const loomThrowsCanvas: CaptureCapableCanvas = {
    __loomCapturePng: () => {
      throw new Error('WebGPU readback buffer unmapped');
    },
    toDataURL: () => 'data:image/png;base64,unused',
  };
  const loomErr = captureViewportCanvasPng(loomThrowsCanvas);
  assert.equal(loomErr.ok, false);
  assert.equal(loomErr.reason, 'capture_failed');
  assert.match(loomErr.message, /WebGPU readback buffer unmapped/);
  assert.doesNotMatch(loomErr.message, /still initializing/);

  const toDataUrlThrowsCanvas: CaptureCapableCanvas = {
    toDataURL: () => {
      throw new Error('SecurityError: Tainted canvas');
    },
  };
  const dataUrlErr = captureViewportCanvasPng(toDataUrlThrowsCanvas);
  assert.equal(dataUrlErr.ok, false);
  assert.equal(dataUrlErr.reason, 'capture_failed');
  assert.match(dataUrlErr.message, /SecurityError: Tainted canvas/);
  assert.doesNotMatch(dataUrlErr.message, /still initializing/);

  const emptyCanvas: CaptureCapableCanvas = {
    toDataURL: () => '',
  };
  const emptyErr = captureViewportCanvasPng(emptyCanvas);
  assert.equal(emptyErr.ok, false);
  assert.equal(emptyErr.reason, 'capture_failed');

  const okCanvas: CaptureCapableCanvas = {
    toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
  };
  const okResult = captureViewportCanvasPng(okCanvas);
  assert.deepEqual(okResult, {
    ok: true,
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  });
});

test('App.tsx synthesis handlers use postSynthesisJson and avoid hardcoded ECS trace fallbacks', () => {
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');

  assert.match(appSrc, /requiredKey:\s*'genome'/);
  assert.match(appSrc, /requiredKey:\s*'world'/);
  assert.match(appSrc, /requiredKey:\s*'ecsGenome'/);
  assert.match(appSrc, /requiredKey:\s*'game'/);
  assert.doesNotMatch(appSrc, /Number\(data\.latencyMs\)\s*\|\|\s*120/);
  assert.doesNotMatch(appSrc, /Number\(data\.outputTokens\)\s*\|\|\s*180/);
  assert.match(appSrc, /resolveEcsSynthesisTelemetry\(/);
  assert.match(appSrc, /captureViewportCanvasPng\(/);
});

test('CloudGpuDrawer.tsx handles ViewportCaptureResult failures with alert error semantics across capture, export, and queue flows', () => {
  const drawerSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/CloudGpuDrawer.tsx'),
    'utf8'
  );

  assert.match(drawerSrc, /onCaptureViewportPng:\s*\(\)\s*=>\s*ViewportCaptureResult/);

  const captureIdx = drawerSrc.indexOf('const handleCaptureFrame = () => {');
  const captureEnd = drawerSrc.indexOf('const handleProbePod = async () => {');
  assert.ok(captureIdx >= 0 && captureEnd > captureIdx);
  const captureBlock = drawerSrc.slice(captureIdx, captureEnd);
  assert.match(captureBlock, /if \(capture\.ok\)/);
  assert.match(captureBlock, /setSubmitMessageIsError\(true\)/);
  assert.match(captureBlock, /setSubmitMessage\(capture\.message\)/);

  const exportIdx = drawerSrc.indexOf('const handleExportWorkflowBundle = () => {');
  const queueIdx = drawerSrc.indexOf('const handleQueueOnPod = async () => {');
  const queueFetchIdx = drawerSrc.indexOf("await fetch('/api/cloud-gpu/submit'", queueIdx);
  assert.ok(exportIdx >= 0 && queueIdx > exportIdx && queueFetchIdx > queueIdx);

  const exportBlock = drawerSrc.slice(exportIdx, queueIdx);
  assert.match(exportBlock, /else if \(captureFailure\)/);
  assert.match(exportBlock, /setSubmitMessageIsError\(true\)/);

  const queuePreSubmitBlock = drawerSrc.slice(queueIdx, queueFetchIdx);
  assert.match(queuePreSubmitBlock, /if \(capture\.ok\)/);
  assert.match(queuePreSubmitBlock, /setSubmitMessageIsError\(true\)/);
  assert.match(queuePreSubmitBlock, /setSubmitMessage\(capture\.message\)/);
});

test('EngineDock renders role="alert" on both ecsSynthError and synthError messages', () => {
  const baseProps = {
    activeTab: 'synthesize' as const,
    collapsed: false,
    onToggleCollapsed: () => {},
    onChangeEngineMode: () => {},
    ecsGenome: ECS_GAME_CARTRIDGES[0]!,
    onReplaceEcsGenome: () => {},
    onPatchEcsGenome: () => {},
    ecsCameraOverride: null,
    onChangeEcsCameraOverride: () => {},
    ecsAudit: null,
    onRunEcsAudit: () => {},
    onResetEcsGame: () => {},
    onSynthesizeEcs: async () => {},
    ecsSynthesizing: false,
    lastEcsSynthMeta: null,
    genome: GAME_TEMPLATES[0]!,
    onReplaceGenome: () => {},
    onPatchGenome: () => {},
    cameraMode: 'broadcast' as const,
    onChangeCameraMode: () => {},
    timeScale: 1,
    onChangeTimeScale: () => {},
    showVectors: false,
    onToggleVectors: () => {},
    aiDemoMode: false,
    onToggleAiDemo: () => {},
    onAutoTune: () => {},
    lastTuneReport: null,
    onSynthesizeGame: async () => {},
    synthesizing: false,
    lastSynthMeta: null,
    antiCheatRules: DEFAULT_ANTI_CHEAT_RULES,
    onChangeAntiCheatRules: () => {},
    activePolicy: DEFAULT_TRAINED_POLICY,
    lastTrainResult: null,
    onRunTrainer: () => {},
    customHeroScope: 'off' as const,
    customHeroName: 'Hero',
    onCycleCustomHeroScope: () => {},
    worldMounted: false,
    worldName: 'World',
    onToggleMountWorld: () => {},
    onResetMatch: () => {},
    ageTierId: 'u14' as const,
    onSelectAgeTier: () => {},
    activeClub: HBHL_CLUBS[0]!,
    onSelectClub: () => {},
    activePlay: SIGNATURE_HBHL_PLAYS[0]!,
    onSelectPlay: () => {},
    showPlaybookOverlay: false,
    onTogglePlaybookOverlay: () => {},
    mirrorPlayY: false,
    onToggleMirrorPlayY: () => {},
    physicsSubTab: 'dials' as const,
    onChangePhysicsSubTab: () => {},
    timelineMeta: {
      frameCount: 0,
      currentIndex: 0,
      currentElapsed: 0,
      durationSec: 0,
    },
    forkReport: null,
    selectedForkId: null,
    groundTruthPacket: null,
    adoptedBranchBanner: null,
    onCaptureLiveBurst: () => {},
    onScrubFrame: () => {},
    onForkFutures: () => {},
    onSelectForkBranch: () => {},
    onAdoptForkBranch: () => {},
    onResumeFromFrame: () => {},
    onAiMutateFromTelemetry: () => {},
  };

  const ecsHtml = renderToStaticMarkup(
    React.createElement(EngineDock, {
      ...baseProps,
      engineMode: 'ecs',
      ecsSynthError: 'ECS synthesis failed (HTTP 502 Bad Gateway)',
      synthError: null,
    })
  );
  assert.match(
    ecsHtml,
    /<p[^>]*role="alert"[^>]*>ECS synthesis failed \(HTTP 502 Bad Gateway\)<\/p>/
  );

  const hbhlHtml = renderToStaticMarkup(
    React.createElement(EngineDock, {
      ...baseProps,
      engineMode: 'hbhl',
      ecsSynthError: null,
      synthError: 'Physics game synthesis failed (HTTP 500)',
    })
  );
  assert.match(
    hbhlHtml,
    /<p[^>]*role="alert"[^>]*>Physics game synthesis failed \(HTTP 500\)<\/p>/
  );
});
