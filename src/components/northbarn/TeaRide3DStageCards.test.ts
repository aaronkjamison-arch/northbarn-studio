import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { createInitialNorthBarnMultiStudioState } from '../../hub/northBarnStudioStore';
import { DEFAULT_CINEMA_STAGE_CONFIG } from '../../world/cinemaStageStudio';
import {
  requireStageConfigForBeat,
  runBeatAovControlVideoCapture,
} from '../../world/teaRide3DStageBaker';
import {
  TeaRide3DStageCards,
  cancelPendingStageBake,
  parseBlindCriticResponsePayload,
  scheduleChunkedStageBake,
  shouldSkipInitialCastSync,
  type BakeTimerApi,
  type RefLike,
} from './TeaRide3DStageCards';
import { dispatchRunpodShotPackWithBackup } from './FilmStudioWorkspace';

interface FakeTimerEntry {
  id: number;
  cb: () => void;
  delayMs: number;
  cleared: boolean;
  fired: boolean;
}

function createFakeTimerHarness() {
  let nextId = 1;
  const entries = new Map<number, FakeTimerEntry>();
  const clearedIds: number[] = [];

  const timers: BakeTimerApi<number> = {
    setTimeout(cb, delayMs) {
      const id = nextId++;
      entries.set(id, { id, cb, delayMs, cleared: false, fired: false });
      return id;
    },
    clearTimeout(id) {
      clearedIds.push(id);
      const entry = entries.get(id);
      if (entry) {
        entry.cleared = true;
      }
    },
  };

  function pendingEntries(): FakeTimerEntry[] {
    return Array.from(entries.values()).filter((e) => !e.cleared && !e.fired);
  }

  function runNext(): FakeTimerEntry | undefined {
    const next = pendingEntries()[0];
    if (!next) return undefined;
    next.fired = true;
    next.cb();
    return next;
  }

  function runAll(maxSteps = 100): number {
    let count = 0;
    while (count < maxSteps) {
      const ran = runNext();
      if (!ran) break;
      count++;
    }
    return count;
  }

  function getEntry(id: number): FakeTimerEntry | undefined {
    return entries.get(id);
  }

  return {
    timers,
    clearedIds,
    pendingEntries,
    runNext,
    runAll,
    getEntry,
  };
}

interface MockScene {
  beatNumber: number;
  title: string;
}

interface MockSnapBundle {
  beatNumber: number;
  controllerId: string;
  passTag: string;
}

function createTwelveScenes(): MockScene[] {
  return Array.from({ length: 12 }, (_, idx) => ({
    beatNumber: idx + 1,
    title: `Beat ${idx + 1}`,
  }));
}

interface MockController {
  id: string;
  bakeCalls: number[];
  updateCastCalls: number;
  disposed: boolean;
  bakeBeatSnaps: (scene: MockScene) => MockSnapBundle;
  updateCastInputs: () => void;
  dispose: () => void;
}

function createMockController(
  id: string,
  passTagRef: RefLike<string>
): MockController {
  const ctrl: MockController = {
    id,
    bakeCalls: [],
    updateCastCalls: 0,
    disposed: false,
    bakeBeatSnaps(scene) {
      ctrl.bakeCalls.push(scene.beatNumber);
      return {
        beatNumber: scene.beatNumber,
        controllerId: id,
        passTag: passTagRef.current,
      };
    },
    updateCastInputs() {
      ctrl.updateCastCalls += 1;
    },
    dispose() {
      ctrl.disposed = true;
    },
  };
  return ctrl;
}

function createStageMountHarness() {
  const harness = createFakeTimerHarness();
  const scenes = createTwelveScenes();
  const controllerRef: RefLike<MockController | null> = { current: null };
  const bakeGenerationRef: RefLike<number> = { current: 0 };
  const bakeTimerIdRef: RefLike<number | null> = { current: null };
  const skipInitialCastSyncRef: RefLike<boolean> = { current: false };
  const passTagRef: RefLike<string> = { current: 'mount' };
  const patches: Array<Record<number, MockSnapBundle>> = [];
  const snapsByBeat: Record<number, MockSnapBundle> = {};
  const controllersCreated: MockController[] = [];

  const applyPatch = (patch: Record<number, MockSnapBundle>) => {
    patches.push(patch);
    Object.assign(snapsByBeat, patch);
  };

  const cancelPendingBake = () =>
    cancelPendingStageBake(bakeGenerationRef, bakeTimerIdRef, harness.timers);

  const bakeAllTwelveBeats = () =>
    scheduleChunkedStageBake({
      generationRef: bakeGenerationRef,
      timerIdRef: bakeTimerIdRef,
      getController: () => controllerRef.current,
      getScenes: () => scenes,
      onPatchBatch: applyPatch,
      timers: harness.timers,
      chunkSize: 3,
      chunkDelayMs: 24,
    });

  // Mirrors Effect 1 in TeaRide3DStageCards.tsx
  const runMountEffect = () => {
    const ctrl = createMockController(
      `ctrl-${controllersCreated.length + 1}`,
      passTagRef
    );
    controllersCreated.push(ctrl);
    controllerRef.current = ctrl;
    skipInitialCastSyncRef.current = true;

    scheduleChunkedStageBake({
      generationRef: bakeGenerationRef,
      timerIdRef: bakeTimerIdRef,
      getController: () => controllerRef.current,
      getScenes: () => scenes,
      onPatchBatch: applyPatch,
      timers: harness.timers,
      chunkSize: 3,
      chunkDelayMs: 24,
      initialDelayMs: 40,
    });

    return () => {
      cancelPendingBake();
      skipInitialCastSyncRef.current = false;
      controllerRef.current = null;
      ctrl.dispose();
    };
  };

  // Mirrors Effect 2 in TeaRide3DStageCards.tsx
  const runCastSyncEffect = () => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (shouldSkipInitialCastSync(skipInitialCastSyncRef)) {
      return;
    }
    ctrl.updateCastInputs();
    bakeAllTwelveBeats();
  };

  return {
    harness,
    scenes,
    controllerRef,
    bakeGenerationRef,
    bakeTimerIdRef,
    skipInitialCastSyncRef,
    passTagRef,
    patches,
    snapsByBeat,
    controllersCreated,
    cancelPendingBake,
    bakeAllTwelveBeats,
    runMountEffect,
    runCastSyncEffect,
  };
}

test('mount deduplication: Effect 1 + Effect 2 run 1 bake pass (12 bakeBeatSnaps calls, not 24)', () => {
  const stage = createStageMountHarness();

  const cleanup = stage.runMountEffect();
  stage.runCastSyncEffect();

  const ctrl = stage.controllersCreated[0]!;
  assert.equal(
    ctrl.updateCastCalls,
    0,
    'Effect 2 should skip redundant initial updateCastInputs on mount'
  );
  assert.equal(
    ctrl.bakeCalls.length,
    0,
    'Mount bake should wait for the 40ms deferred timeout before baking'
  );
  assert.equal(stage.harness.pendingEntries().length, 1);
  assert.equal(stage.harness.pendingEntries()[0]!.delayMs, 40);
  assert.equal(stage.bakeTimerIdRef.current, stage.harness.pendingEntries()[0]!.id);

  const ticks = stage.harness.runAll();
  assert.equal(
    ticks,
    4,
    'Expected 1 initial 40ms timer + 3 subsequent 24ms chunk timers for 12 beats'
  );
  assert.equal(
    ctrl.bakeCalls.length,
    12,
    'Mount should execute exactly 12 bakeBeatSnaps calls instead of 24'
  );
  assert.deepEqual(
    ctrl.bakeCalls,
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    'All 12 beats should be baked once in order'
  );
  assert.equal(stage.patches.length, 4, 'Should commit 4 chunk batches of 3 beats');
  assert.equal(Object.keys(stage.snapsByBeat).length, 12);
  assert.equal(stage.bakeTimerIdRef.current, null);

  cleanup();
});

test('overlap cancellation: re-triggering cancels in-flight chunked batch and ignores stale ticks', () => {
  const stage = createStageMountHarness();
  stage.runMountEffect();
  stage.runCastSyncEffect();

  // Fire the 40ms mount timer -> bakes chunk 1 (beats 1..3) and queues chunk 2 (24ms)
  const mountTick = stage.harness.runNext();
  assert.ok(mountTick);
  assert.equal(mountTick.delayMs, 40);

  const ctrl = stage.controllersCreated[0]!;
  assert.deepEqual(ctrl.bakeCalls, [1, 2, 3]);

  const staleChunkTimerId = stage.bakeTimerIdRef.current;
  assert.notEqual(staleChunkTimerId, null);
  const staleChunkEntry = stage.harness.getEntry(staleChunkTimerId!);
  assert.ok(staleChunkEntry);
  assert.equal(staleChunkEntry.delayMs, 24);

  // Trigger a new bake (e.g. manual Re-Snap All or cast change) mid-chunk
  stage.passTagRef.current = 'manual-resnap';
  stage.bakeAllTwelveBeats();

  assert.equal(
    staleChunkEntry.cleared,
    true,
    'New bake trigger must cancel the in-flight chunk timeout'
  );
  assert.deepEqual(
    ctrl.bakeCalls,
    [1, 2, 3, 1, 2, 3],
    'New trigger starts chunk 1 immediately'
  );

  // Even if the stale timer callback fires late, generation check must ignore it
  const activeTimerIdBeforeStaleTick = stage.bakeTimerIdRef.current;
  staleChunkEntry.cb();
  assert.equal(
    stage.bakeTimerIdRef.current,
    activeTimerIdBeforeStaleTick,
    'Stale callback must not clear the active timer ID'
  );
  assert.deepEqual(
    ctrl.bakeCalls,
    [1, 2, 3, 1, 2, 3],
    'Stale tick must not bake additional beats'
  );

  // Finish remaining chunks of the latest pass
  stage.harness.runAll();
  assert.equal(
    ctrl.bakeCalls.length,
    15,
    '3 beats from cancelled pass + 12 beats from latest pass = 15 total'
  );
  for (let beat = 1; beat <= 12; beat++) {
    assert.equal(
      stage.snapsByBeat[beat]?.passTag,
      'manual-resnap',
      `Beat ${beat} should reflect the latest bake pass`
    );
  }
});

test('cast update during 40ms mount delay cancels deferred mount timer so only updated bake runs', () => {
  const stage = createStageMountHarness();
  stage.runMountEffect();
  stage.runCastSyncEffect();

  const mountTimerId = stage.bakeTimerIdRef.current;
  assert.notEqual(mountTimerId, null);
  const mountEntry = stage.harness.getEntry(mountTimerId!);
  assert.ok(mountEntry);

  // Cast prop updates before the 40ms mount delay expires
  stage.passTagRef.current = 'cast-update';
  stage.runCastSyncEffect();

  const ctrl = stage.controllersCreated[0]!;
  assert.equal(ctrl.updateCastCalls, 1);
  assert.equal(
    mountEntry.cleared,
    true,
    'Cast update during 40ms delay must cancel deferred mount timer'
  );

  // Late invocation of the cancelled 40ms mount timer must be ignored
  mountEntry.cb();

  stage.harness.runAll();
  assert.equal(ctrl.bakeCalls.length, 12);
  for (let beat = 1; beat <= 12; beat++) {
    assert.equal(stage.snapsByBeat[beat]?.passTag, 'cast-update');
  }
});

test('React StrictMode double-mount: unmount resets mount-skip ref and remount still runs exactly 1 initial bake', () => {
  const stage = createStageMountHarness();

  // First mount
  const cleanupFirstMount = stage.runMountEffect();
  stage.runCastSyncEffect();

  const firstCtrl = stage.controllersCreated[0]!;
  const firstMountTimerId = stage.bakeTimerIdRef.current;
  assert.notEqual(firstMountTimerId, null);
  const firstMountTimer = stage.harness.getEntry(firstMountTimerId!);
  assert.ok(firstMountTimer);

  // StrictMode simulated unmount
  cleanupFirstMount();
  assert.equal(firstCtrl.disposed, true);
  assert.equal(firstMountTimer.cleared, true);
  assert.equal(stage.skipInitialCastSyncRef.current, false);
  assert.equal(stage.bakeTimerIdRef.current, null);

  // StrictMode remount
  const cleanupSecondMount = stage.runMountEffect();
  stage.runCastSyncEffect();

  const secondCtrl = stage.controllersCreated[1]!;
  assert.equal(
    secondCtrl.updateCastCalls,
    0,
    'Remount Effect 2 should still skip redundant initial cast sync'
  );

  // Even if first mount timer somehow fired late, it must be ignored
  firstMountTimer.cb();

  stage.harness.runAll();
  assert.equal(
    firstCtrl.bakeCalls.length,
    0,
    'Disposed first-mount controller must run 0 bakeBeatSnaps calls'
  );
  assert.equal(
    secondCtrl.bakeCalls.length,
    12,
    'Remounted controller must run exactly 1 initial 12-beat bake pass'
  );
  assert.equal(
    stage.snapsByBeat[1]?.controllerId,
    secondCtrl.id,
    'Snaps should come from the remounted controller'
  );

  cleanupSecondMount();
});

test('unmount cleanup cancels both pending 40ms mount timeout and pending 24ms chunk timeout', () => {
  // Case 1: unmount during 40ms mount timeout
  const stageDuringMountDelay = createStageMountHarness();
  const cleanup1 = stageDuringMountDelay.runMountEffect();
  stageDuringMountDelay.runCastSyncEffect();

  const pendingMountTimerId = stageDuringMountDelay.bakeTimerIdRef.current;
  assert.notEqual(pendingMountTimerId, null);
  const pendingMountEntry =
    stageDuringMountDelay.harness.getEntry(pendingMountTimerId!)!;

  cleanup1();
  assert.equal(pendingMountEntry.cleared, true);
  assert.equal(stageDuringMountDelay.bakeTimerIdRef.current, null);
  assert.equal(stageDuringMountDelay.harness.pendingEntries().length, 0);
  pendingMountEntry.cb();
  assert.equal(stageDuringMountDelay.controllersCreated[0]!.bakeCalls.length, 0);

  // Case 2: unmount mid-chunk (during 24ms chunk timeout)
  const stageMidChunk = createStageMountHarness();
  const cleanup2 = stageMidChunk.runMountEffect();
  stageMidChunk.runCastSyncEffect();

  stageMidChunk.harness.runNext(); // fires 40ms timer -> bakes 1..3, schedules 24ms timer
  const pendingChunkTimerId = stageMidChunk.bakeTimerIdRef.current;
  assert.notEqual(pendingChunkTimerId, null);
  const pendingChunkEntry =
    stageMidChunk.harness.getEntry(pendingChunkTimerId!)!;
  assert.equal(pendingChunkEntry.delayMs, 24);

  cleanup2();
  assert.equal(pendingChunkEntry.cleared, true);
  assert.equal(stageMidChunk.bakeTimerIdRef.current, null);
  assert.equal(stageMidChunk.harness.pendingEntries().length, 0);
  pendingChunkEntry.cb();
  assert.deepEqual(
    stageMidChunk.controllersCreated[0]!.bakeCalls,
    [1, 2, 3],
    'No further beats should bake after unmount cleanup'
  );
});

test('TeaRide3DStageCards.tsx wires generation/timer cancellation and preserves single-beat re-snap, PR #51, PR #53, and PR #55 behavior', () => {
  const sourcePath = path.resolve(
    process.cwd(),
    'src',
    'components',
    'northbarn',
    'TeaRide3DStageCards.tsx'
  );
  const source = fs.readFileSync(sourcePath, 'utf8');

  assert.ok(
    source.includes('bakeGenerationRef') &&
      source.includes('bakeTimerIdRef') &&
      source.includes('cancelPendingBake'),
    'TeaRide3DStageCards.tsx must track bakeGenerationRef, bakeTimerIdRef, and cancelPendingBake'
  );
  assert.ok(
    source.includes('skipInitialCastSyncRef') &&
      source.includes('shouldSkipInitialCastSync'),
    'TeaRide3DStageCards.tsx must skip redundant initial cast sync on mount'
  );
  // Preserve single-beat re-snap paths
  assert.ok(
    source.includes('const handleResnapSingleBeat =') &&
      source.includes('ctrl.bakeBeatSnaps(scene, { aspect })'),
    'Single-beat re-snap handler must remain intact'
  );
  // Preserve PR #51 honest unverified badges
  assert.ok(
    source.includes("criticStatus: audit.passed ? 'unverified' : 'needs_fix'") &&
      source.includes(": 'Unverified'"),
    'PR #51 honest unverified badge behavior must remain intact'
  );
  // Preserve PR #53 native 9:16 FOV 40 & dynamic room.filmScenes.length
  assert.ok(
    source.includes('Capture 9:16 (FOV 40)') &&
      source.includes('Re-Snap All {room.filmScenes.length} Beats (3D)'),
    'PR #53 native 9:16 FOV 40 and dynamic room.filmScenes.length must remain intact'
  );
  // Preserve PR #55 studio-focus-ring
  assert.ok(
    source.includes('studio-focus-ring'),
    'PR #55 studio-focus-ring focus styling must remain intact'
  );
});

test('TeaRideBeatJumpStrip beat jump buttons follow WCAG 2.2 SC 2.5.3 Label in Name with sr-only context', () => {
  const sourcePath = path.resolve(
    process.cwd(),
    'src',
    'components',
    'northbarn',
    'TeaRide3DStageCards.tsx'
  );
  const source = fs.readFileSync(sourcePath, 'utf8');
  const stripMatch = source.match(
    /function TeaRideBeatJumpStrip\([\s\S]*?\r?\n\}\r?\n/
  );
  assert.ok(stripMatch, 'TeaRide3DStageCards.tsx must define TeaRideBeatJumpStrip');
  const stripBlock = stripMatch[0];

  const buttonMatches = stripBlock.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
  assert.equal(
    buttonMatches.length,
    1,
    'TeaRideBeatJumpStrip should render a single mapped beat jump <button> template'
  );
  const beatJumpButton = buttonMatches[0]!;
  assert.doesNotMatch(
    beatJumpButton,
    /\baria-label=/,
    'TeaRideBeatJumpStrip beat jump buttons must not override visible B{beatNumber} label with aria-label'
  );
  assert.match(
    beatJumpButton,
    /B\{sc\.beatNumber\}\s*<span className="sr-only"> Jump 3D Stage to Beat \{sc\.beatNumber\} \{sc\.title\}<\/span>/,
    'TeaRideBeatJumpStrip beat jump buttons must append sr-only context with leading space after B{sc.beatNumber}'
  );
});

test('TeaRide3DStageCards pre-mounts status and alert StatusRegions with collapseWhenEmpty at rest', () => {
  const initialState = createInitialNorthBarnMultiStudioState();
  const html = renderToStaticMarkup(
    React.createElement(TeaRide3DStageCards, {
      room: initialState.studios.film,
      driveConnected: false,
      runpodConfigured: false,
      onUpdateScene: () => {},
      onSeekPlayhead: () => {},
      onOpenLive3DStage: () => {},
      onExportOrQueueShotPack: async () => '',
    })
  );
  assert.match(
    html,
    /role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*class="!m-0"/
  );
  assert.match(
    html,
    /role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"[^>]*class="!m-0"/
  );
  // Honest unmounted/uncaptured states: never fabricate 4 Cast Marks Synced or z:5.4m/z:3.9m
  assert.ok(html.includes('No Custom .GLB Mounted'));
  assert.equal(html.includes('4 Cast Marks Synced'), false);
  assert.ok(html.includes('Pending capture'));
  assert.equal(html.includes('z:5.4m'), false);
  assert.equal(html.includes('z:3.9m'), false);
});

test('parseBlindCriticResponsePayload rejects malformed HTTP 200 payloads and accepts valid verdicts', () => {
  const emptyObj = parseBlindCriticResponsePayload({});
  assert.equal(emptyObj.ok, false);

  const nullPayload = parseBlindCriticResponsePayload(null);
  assert.equal(nullPayload.ok, false);

  const arrayPayload = parseBlindCriticResponsePayload([]);
  assert.equal(arrayPayload.ok, false);

  const missingSummary = parseBlindCriticResponsePayload({
    passed: true,
    score: 94,
    summary: '   ',
  });
  assert.equal(missingSummary.ok, false);

  const invalidScore = parseBlindCriticResponsePayload({
    passed: true,
    score: Number.NaN,
    summary: 'All locks passed.',
  });
  assert.equal(invalidScore.ok, false);

  const valid = parseBlindCriticResponsePayload({
    passed: true,
    score: 95,
    summary: 'All 5 Continuity Locks verified.',
    model: 'qwen3:14b',
  });
  assert.deepEqual(valid, {
    ok: true,
    passed: true,
    score: 95,
    summary: 'All 5 Continuity Locks verified.',
    model: 'qwen3:14b',
  });
});

test('TeaRide3DStageCards marks WebM recording failures as error alerts and fails closed on Blind Critic JSON errors', () => {
  const sourcePath = path.resolve(
    process.cwd(),
    'src',
    'components',
    'northbarn',
    'TeaRide3DStageCards.tsx'
  );
  const source = fs.readFileSync(sourcePath, 'utf8');

  const webmMatch = source.match(
    /const handleRecordTeaRideWebM = \(\) => \{[\s\S]*?\r?\n  \};\r?\n/
  );
  assert.ok(webmMatch, 'Expected handleRecordTeaRideWebM in TeaRide3DStageCards.tsx');
  const webmBlock = webmMatch[0];
  const errorCalls = webmBlock.match(/setStatusBannerIsError\(true\)/g) ?? [];
  assert.ok(
    errorCalls.length >= 2,
    `Expected setStatusBannerIsError(true) on both unsupported MediaRecorder and catch paths, found ${errorCalls.length}`
  );

  const criticMatch = source.match(
    /const handleRunLiveBlindCritic = async \(scene: FilmSceneBlockCard\) => \{[\s\S]*?\r?\n  \};\r?\n/
  );
  assert.ok(criticMatch, 'Expected handleRunLiveBlindCritic in TeaRide3DStageCards.tsx');
  const criticBlock = criticMatch[0];
  assert.equal(
    criticBlock.includes('.catch(() => ({}))'),
    false,
    'handleRunLiveBlindCritic must not swallow invalid JSON into an empty object'
  );
  assert.ok(
    criticBlock.includes('parseBlindCriticResponsePayload('),
    'handleRunLiveBlindCritic must validate HTTP 200 payloads with parseBlindCriticResponsePayload'
  );
});

test('requireStageConfigForBeat fails closed when stageConfig is missing instead of substituting defaults', () => {
  const beatScene = createInitialNorthBarnMultiStudioState().studios.film.filmScenes[0]!;
  assert.throws(
    () => requireStageConfigForBeat(undefined, beatScene),
    /Missing stageConfig in TeaRide3DStageCastInputs/i
  );

  const resolved = requireStageConfigForBeat(DEFAULT_CINEMA_STAGE_CONFIG, beatScene);
  assert.equal(resolved, DEFAULT_CINEMA_STAGE_CONFIG);
});

test('runBeatAovControlVideoCapture rejects on early disposal and restores scene/camera state in finally', async () => {
  const beatScene = createInitialNorthBarnMultiStudioState().studios.film.filmScenes[0]!;
  const initialBg = new THREE.Color(0x081224);
  const aovMat = new THREE.MeshBasicMaterial();
  const scene3D: {
    background: THREE.Color | THREE.Texture | THREE.CubeTexture | null;
    overrideMaterial: THREE.Material | null;
  } = {
    background: initialBg,
    overrideMaterial: null,
  };
  let projectionUpdates = 0;
  const camera = {
    aspect: 2.19,
    fov: 38,
    updateProjectionMatrix() {
      projectionUpdates += 1;
    },
  };
  let recorderStopped = 0;
  let recorderState = 'inactive';
  const recorder = {
    get state() {
      return recorderState;
    },
    start() {
      recorderState = 'recording';
    },
    stop() {
      recorderStopped += 1;
      recorderState = 'inactive';
    },
  };

  let disposed = false;
  let renderedCount = 0;
  let drawMasterCalls = 0;

  await assert.rejects(
    runBeatAovControlVideoCapture({
      scene3D,
      camera,
      aovOverrideMat: aovMat,
      recorder,
      stoppedPromise: Promise.resolve(new Blob(['partial'], { type: 'video/webm' })),
      isDisposed: () => disposed,
      isVertical: true,
      targetFov: 40,
      totalFrames: 6,
      fps: 24,
      beatScene,
      renderFrame() {
        renderedCount += 1;
        if (renderedCount === 2) {
          disposed = true;
        }
      },
      drawMasterNow() {
        drawMasterCalls += 1;
      },
      waitFrame: async () => {},
    }),
    /Aborted AOV control_video capture for Beat 1: rendered 2 of 6 frames/i
  );

  assert.equal(scene3D.overrideMaterial, null, 'overrideMaterial must be cleared in finally');
  assert.equal(scene3D.background, initialBg, 'scene background must be restored in finally');
  assert.equal(camera.aspect, 2.19, 'camera.aspect must be restored in finally');
  assert.ok(projectionUpdates >= 3, 'camera.updateProjectionMatrix must be called on restore');
  assert.equal(recorderStopped, 1, 'active MediaRecorder must be stopped on abort');
  assert.equal(drawMasterCalls, 0, 'drawMasterNow must not run after stage disposal');

  // Happy path resolves with truthful renderedFrames and restores scene state
  disposed = false;
  renderedCount = 0;
  drawMasterCalls = 0;
  recorderStopped = 0;
  recorderState = 'inactive';
  const expectedBlob = new Blob(['complete-webm'], { type: 'video/webm' });

  const completed = await runBeatAovControlVideoCapture({
    scene3D,
    camera,
    aovOverrideMat: aovMat,
    recorder,
    stoppedPromise: Promise.resolve(expectedBlob),
    isDisposed: () => disposed,
    isVertical: false,
    targetFov: 34,
    totalFrames: 4,
    fps: 24,
    beatScene,
    renderFrame() {
      renderedCount += 1;
    },
    drawMasterNow() {
      drawMasterCalls += 1;
    },
    waitFrame: async () => {},
  });

  assert.equal(completed.renderedFrames, 4);
  assert.equal(completed.blob, expectedBlob);
  assert.equal(scene3D.overrideMaterial, null);
  assert.equal(scene3D.background, initialBg);
  assert.equal(camera.aspect, 2.19);
  assert.equal(drawMasterCalls, 1);

  aovMat.dispose();
});

test('dispatchRunpodShotPackWithBackup downloads backup strictly once and rejects on RunPod HTTP/payload/network errors', async () => {
  const samplePack = { schema: 'northbarn.shotpack.v3', beatNumber: 3 };

  // 1. RunPod HTTP 502 error -> backup downloaded ONCE, error flag true, promise rejects
  const httpErrDownloads: string[] = [];
  const httpErrFlags: boolean[] = [];
  let httpErrQueued = 0;
  await assert.rejects(
    () =>
      dispatchRunpodShotPackWithBackup({
        beatNumber: 3,
        fileName: 'starlight-beat-03-shotpack.json',
        shotPack: samplePack,
        fetchImpl: (async () =>
          ({
            ok: false,
            status: 502,
            json: async () => ({ error: 'RunPod endpoint returned HTTP 502.' }),
          }) as Response) as typeof fetch,
        downloadBackup: (name) => httpErrDownloads.push(name),
        onQueued: () => {
          httpErrQueued += 1;
        },
        onNoticeErrorChange: (isErr) => httpErrFlags.push(isErr),
      }),
    /RunPod dispatch failed: RunPod endpoint returned HTTP 502\. Local Shot Pack starlight-beat-03-shotpack\.json was downloaded as backup\./
  );
  assert.equal(
    httpErrDownloads.length,
    1,
    'HTTP error must trigger local Shot Pack backup download strictly once'
  );
  assert.deepEqual(httpErrFlags, [true]);
  assert.equal(httpErrQueued, 0);

  // 2. RunPod HTTP 200 with dispatched:true but missing jobId -> backup downloaded ONCE, promise rejects
  const missingJobDownloads: string[] = [];
  await assert.rejects(
    () =>
      dispatchRunpodShotPackWithBackup({
        beatNumber: 3,
        fileName: 'starlight-beat-03-shotpack.json',
        shotPack: samplePack,
        fetchImpl: (async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({ dispatched: true, jobId: '' }),
          }) as Response) as typeof fetch,
        downloadBackup: (name) => missingJobDownloads.push(name),
      }),
    /RunPod dispatch failed: RunPod dispatch succeeded without returning a valid jobId\./
  );
  assert.equal(
    missingJobDownloads.length,
    1,
    'Malformed dispatched response must trigger backup download strictly once'
  );

  // 3. Network failure -> backup downloaded ONCE, error flag true, promise rejects
  const netErrDownloads: string[] = [];
  const netErrFlags: boolean[] = [];
  await assert.rejects(
    () =>
      dispatchRunpodShotPackWithBackup({
        beatNumber: 3,
        fileName: 'starlight-beat-03-shotpack.json',
        shotPack: samplePack,
        fetchImpl: (async () => {
          throw new TypeError('Failed to fetch');
        }) as typeof fetch,
        downloadBackup: (name) => netErrDownloads.push(name),
        onNoticeErrorChange: (isErr) => netErrFlags.push(isErr),
      }),
    /RunPod dispatch error \(Failed to fetch\) — exported starlight-beat-03-shotpack\.json locally as backup\./
  );
  assert.equal(
    netErrDownloads.length,
    1,
    'Network failure must trigger backup download strictly once'
  );
  assert.deepEqual(netErrFlags, [true]);

  // 4. Queued outcome -> backup downloaded once, error flag false, onQueued called, resolves string
  const queuedDownloads: string[] = [];
  const queuedFlags: boolean[] = [];
  const queuedJobs: string[] = [];
  const queuedMsg = await dispatchRunpodShotPackWithBackup({
    beatNumber: 3,
    fileName: 'starlight-beat-03-shotpack.json',
    shotPack: samplePack,
    fetchImpl: (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({ dispatched: true, jobId: 'rp_job_99' }),
      }) as Response) as typeof fetch,
    downloadBackup: (name) => queuedDownloads.push(name),
    onQueued: (jobId) => queuedJobs.push(jobId),
    onNoticeErrorChange: (isErr) => queuedFlags.push(isErr),
  });
  assert.equal(queuedDownloads.length, 1);
  assert.deepEqual(queuedFlags, [false]);
  assert.deepEqual(queuedJobs, ['rp_job_99']);
  assert.match(queuedMsg, /Job rp_job_99/);

  // 5. Local-only outcome -> backup downloaded once, error flag false, resolves string
  const localDownloads: string[] = [];
  const localFlags: boolean[] = [];
  const localMsg = await dispatchRunpodShotPackWithBackup({
    beatNumber: 3,
    fileName: 'starlight-beat-03-shotpack.json',
    shotPack: samplePack,
    fetchImpl: (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          dispatched: false,
          message: 'RunPod Serverless not configured; exported locally.',
        }),
      }) as Response) as typeof fetch,
    downloadBackup: (name) => localDownloads.push(name),
    onNoticeErrorChange: (isErr) => localFlags.push(isErr),
  });
  assert.equal(localDownloads.length, 1);
  assert.deepEqual(localFlags, [false]);
  assert.equal(localMsg, 'RunPod Serverless not configured; exported locally.');
});

test('Stage 3 TeaRide3DStageCards routes rejected RunPod exports to alert StatusRegion and resolved exports to status StatusRegion', async () => {
  const stageCardsPath = path.resolve(
    process.cwd(),
    'src',
    'components',
    'northbarn',
    'TeaRide3DStageCards.tsx'
  );
  const stageCardsSource = fs.readFileSync(stageCardsPath, 'utf8');
  const exportIdx = stageCardsSource.indexOf(
    'const msg = await onExportOrQueueShotPack(hydratedScene, mode);'
  );
  assert.ok(exportIdx >= 0, 'Expected Stage 3 export handler in TeaRide3DStageCards.tsx');
  const exportBlock = stageCardsSource.slice(exportIdx, exportIdx + 420);
  assert.ok(
    exportBlock.includes('setStatusBannerIsError(false);') &&
      exportBlock.includes('setStatusBannerIsError(true);'),
    'Stage 3 export handler must route resolved strings to status and rejected errors to alert'
  );

  // Verify end-to-end promise routing contract: RunPod error rejection triggers catch -> alert banner
  let bannerText = '';
  let bannerIsError = false;
  const runStage3ExportContract = async (
    exportFn: () => Promise<string>
  ): Promise<void> => {
    try {
      const msg = await exportFn();
      bannerIsError = false;
      bannerText = msg;
    } catch (err) {
      bannerIsError = true;
      bannerText =
        err instanceof Error
          ? err.message
          : 'Failed to export or queue Shot Pack.';
    }
  };

  await runStage3ExportContract(() =>
    dispatchRunpodShotPackWithBackup({
      beatNumber: 1,
      fileName: 'beat-01.json',
      shotPack: {},
      fetchImpl: (async () =>
        ({
          ok: false,
          status: 500,
          json: async () => ({ error: 'GPU queue unavailable' }),
        }) as Response) as typeof fetch,
      downloadBackup: () => {},
    })
  );
  assert.equal(bannerIsError, true);
  assert.match(bannerText, /GPU queue unavailable/);

  await runStage3ExportContract(() =>
    dispatchRunpodShotPackWithBackup({
      beatNumber: 1,
      fileName: 'beat-01.json',
      shotPack: {},
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ dispatched: false }),
        }) as Response) as typeof fetch,
      downloadBackup: () => {},
    })
  );
  assert.equal(bannerIsError, false);
  assert.match(bannerText, /Exported beat-01\.json locally/);
});

test('TeaRide3DStageCards renders VaultImage empty state with Unrendered Beat badge when paintedPreviewUrl is empty and Painted Target when populated', () => {
  const baseState = createInitialNorthBarnMultiStudioState();
  const noop = () => {};

  const unrenderedScene = {
    ...baseState.studios.film.filmScenes[0]!,
    beatNumber: 1,
    title: 'Custom Opening Beat',
    paintedPreviewUrl: '',
  };
  const renderedScene = {
    ...baseState.studios.film.filmScenes[0]!,
    beatNumber: 1,
    title: 'Canonical Starlight Beat',
    paintedPreviewUrl: '/api/vault/images/painted_beat_01.png',
  };

  const emptyHtml = renderToStaticMarkup(
    React.createElement(TeaRide3DStageCards, {
      room: {
        ...baseState.studios.film,
        activeProjectId: 'prj_custom_midnight_tram',
        filmScenes: [unrenderedScene],
      },
      runpodConfigured: false,
      onUpdateScene: noop,
      onSeekPlayhead: noop,
      onOpenLive3DStage: noop,
      onExportOrQueueShotPack: async () => 'ok',
    })
  );

  assert.match(emptyHtml, /data-vault-image-state="empty"/);
  assert.ok(emptyHtml.includes('Unrendered Beat'));
  assert.equal(
    emptyHtml.includes('Painted Target'),
    false,
    'Empty paintedPreviewUrl must not display Painted Target badge'
  );
  assert.doesNotMatch(emptyHtml, /<img\b[^>]*\bsrc=""/i);

  const paintedHtml = renderToStaticMarkup(
    React.createElement(TeaRide3DStageCards, {
      room: {
        ...baseState.studios.film,
        activeProjectId: 'prj_90f9526b6de8',
        filmScenes: [renderedScene],
      },
      runpodConfigured: false,
      onUpdateScene: noop,
      onSeekPlayhead: noop,
      onOpenLive3DStage: noop,
      onExportOrQueueShotPack: async () => 'ok',
    })
  );

  assert.ok(paintedHtml.includes('Painted Target'));
  assert.equal(
    paintedHtml.includes('Unrendered Beat'),
    false,
    'Populated paintedPreviewUrl must not display Unrendered Beat badge'
  );
  assert.ok(paintedHtml.includes('/api/vault/images/painted_beat_01.png'));
});


