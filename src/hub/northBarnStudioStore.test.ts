import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  appendScopedJarvisMessage,
  applyOsProofBounce,
  applyOsProofManualSignOff,
  approveStudioStage,
  autoFinishStudioStages,
  bounceBackStudioStage,
  buildGameAntiCheatReceipt,
  buildRunPodAntigravityShotPack,
  canApproveFilmStage7,
  createInitialNorthBarnMultiStudioState,
  evaluateFilmSceneContinuity,
  generateMultiAngleVaultSuite,
  getFilmStage7MissingRequirements,
  getScopedPermanentNotes,
  getStageApprovalGate,
  importDriveFileToStudioVault,
  isStudioStageUnlocked,
  reconcileFilmStudioRoomState,
  runOsProofTaskGuardSpoofTest,
  selectStudioProjectPreset,
  STUDIO_PROJECTS_CATALOG,
  STUDIO_STAGE_DEFINITIONS,
  STUDIO_VISUAL_ASSETS,
  TEN_STAGE_MAGIC_TRICKS,
  toggleArmedStageMagicTrick,
  updateFilmSceneBlock,
  type ArtStylePackCard,
  type IsolatedStudioRoomState,
  type StitchedMasterReceipt,
} from './northBarnStudioStore';
import {
  buildCustomStyleDraftUpdate,
  FilmStudioWorkspace,
} from '../components/northbarn/FilmStudioWorkspace';
import { JarvisSideSnapDock } from '../components/northbarn/JarvisSideSnapDock';
import { NorthBarnTopBar } from '../components/northbarn/NorthBarnTopBar';
import { TeaRide3DStageCards } from '../components/northbarn/TeaRide3DStageCards';
import { UnifiedHubLanding } from '../components/northbarn/UnifiedHubLanding';
import { VaultImage } from '../components/northbarn/VaultImage';
import { copyTextToClipboard } from '../components/EngineDock';
import { mapRigAngleLabelToCameraPreset } from '../components/StudioViewport';
import { loadAllPersistedStudioStateFromSqlite } from './studioSqlitePersistence';
import {
  RUSKIN_MAX_LUMINANCE,
  SHOT_PACK_BPM_MAX,
  SHOT_PACK_BPM_MIN,
  VACE_STRENGTH_DEFAULT,
  VACE_STRENGTH_MAX,
  VACE_STRENGTH_MIN,
  validateNorthBarnShotPackV2,
} from './shotPackGuardrails';

test('initial state opens on the Unified Studio Hub and creates 3 isolated studios with 6 Film Art Styles, 15 World Bible sheets, and 12 paired 3D-to-Paint scenes', () => {
  const state = createInitialNorthBarnMultiStudioState();
  assert.equal(state.activeRoute, 'hub');
  assert.equal(state.studios.film.stylePacks.length, 6);
  assert.equal(state.studios.film.vaultEntities.length, 15);
  assert.equal(state.studios.film.filmScenes.length, 12);
  assert.equal(state.studios.game.vaultEntities.length, 2);
  assert.equal(state.studios.app.vaultEntities.length, 1);

  const withFilmMsg = appendScopedJarvisMessage(state, 'film', {
    id: 'm1',
    role: 'user',
    stageContext: 1,
    timestamp: 'Now',
    text: 'Tighten Beat 1 Mirror Pond camera push-in',
  });

  assert.equal(withFilmMsg.studios.film.chatLog.length, 2);
  assert.equal(withFilmMsg.studios.game.chatLog.length, 1);
  assert.equal(withFilmMsg.studios.app.chatLog.length, 1);
  assert.equal(withFilmMsg.hubChatLog.length, 1);
});

test('sequential stage gates keep future stages locked until earlier stages are approved', () => {
  let state = createInitialNorthBarnMultiStudioState();
  assert.equal(isStudioStageUnlocked(state.studios.film, 1), true);
  assert.equal(isStudioStageUnlocked(state.studios.film, 2), false);
  assert.equal(isStudioStageUnlocked(state.studios.film, 3), false);

  const blocked = approveStudioStage(state, 'film', 3);
  assert.equal(blocked.studios.film.highestApprovedStage, 0);

  state = approveStudioStage(state, 'film', 1);
  assert.equal(state.studios.film.highestApprovedStage, 1);
  assert.equal(state.studios.film.activeStage, 2);
  assert.equal(isStudioStageUnlocked(state.studios.film, 2), true);
  assert.equal(isStudioStageUnlocked(state.studios.film, 3), false);
  assert.equal(state.studios.game.activeStage, 1);
  assert.equal(state.studios.game.highestApprovedStage, 0);
});

test('non-destructive bounce-back re-opens earlier stage while preserving all saved vault sheets', () => {
  let state = createInitialNorthBarnMultiStudioState();
  state = approveStudioStage(state, 'film', 1);
  state = approveStudioStage(state, 'film', 2);
  assert.equal(state.studios.film.activeStage, 3);

  const beforeVaultCount = state.studios.film.vaultEntities.length;
  const bounced = bounceBackStudioStage(
    state,
    'film',
    3,
    1,
    'Shift shoreline chorus mist slightly warmer before re-staging'
  );

  assert.equal(bounced.studios.film.activeStage, 1);
  assert.equal(bounced.studios.film.vaultEntities.length, beforeVaultCount);
  assert.ok(
    bounced.studios.film.historyLog[0].summary.includes(
      'Shift shoreline chorus mist'
    )
  );
});

test('auto-finish approves all stages for target studio only while preserving locked style', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const finished = autoFinishStudioStages(state, 'game');
  assert.equal(finished.studios.game.highestApprovedStage, 6);
  assert.equal(finished.studios.game.activeStage, 6);
  assert.equal(finished.studios.film.highestApprovedStage, 0);
});

test('10-trick stage magic library enforces HBHL Honest Physics rule fence', () => {
  assert.equal(TEN_STAGE_MAGIC_TRICKS.length, 10);
  const state = createInitialNorthBarnMultiStudioState();

  const blockedRes = toggleArmedStageMagicTrick(
    state,
    'game',
    'magic_hit_stop_freeze'
  );
  assert.ok(blockedRes.conflictError?.includes('Blocked by HBHL Honest Physics'));
  assert.equal(
    blockedRes.nextState.studios.game.armedMagicTrickIds.includes(
      'magic_hit_stop_freeze'
    ),
    false
  );

  const allowedRes = toggleArmedStageMagicTrick(
    state,
    'game',
    'magic_peppers_ghost'
  );
  assert.equal(allowedRes.conflictError, null);
  assert.equal(
    allowedRes.nextState.studios.game.armedMagicTrickIds.includes(
      'magic_peppers_ghost'
    ),
    true
  );
});

test('scoped permanent rules, project presets, and Drive imports stay isolated per studio', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const filmNotes = getScopedPermanentNotes(state.permanentNotes, 'film');
  assert.ok(filmNotes.some((n) => n.id === 'rule_ruskin'));
  assert.equal(
    filmNotes.some((n) => n.id === 'rule_hbhl_honest'),
    false
  );

  const imported = importDriveFileToStudioVault(state, 'app', {
    id: 'drv_flow_sheet',
    name: 'google-flow-ui-contact-sheet.png',
    mimeType: 'image/png',
    sizeBytes: 240000,
    modifiedTime: '2026-12-07T17:00:00Z',
    category: 'reference_image',
  });
  assert.equal(imported.studios.app.vaultEntities.length, 2);
  assert.equal(imported.studios.film.vaultEntities.length, 15);
  // No preview -> honest empty imageUrl (UI shows "No image yet"), never a stock picture
  assert.equal(imported.studios.app.vaultEntities[0]?.imageUrl, '');

  const switchedGame = selectStudioProjectPreset(
    imported,
    'game',
    'prj_cyborg_dj'
  );
  assert.equal(switchedGame.studios.game.activeProjectId, 'prj_cyborg_dj');
  assert.equal(switchedGame.studios.film.activeProjectId, 'prj_90f9526b6de8');
});

test('Blind Continuity Critic catches Silent Acting, Mirror Pond torches/water, and Two-Foe violations without fabricating scores', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const beat1 = state.studios.film.filmScenes[0];
  const passAudit = evaluateFilmSceneContinuity(beat1, true);
  assert.equal(passAudit.passed, true);
  assert.equal(passAudit.score, null);
  assert.equal(passAudit.summary.includes('Ruskin <= 84% verified'), false);

  // Injecting torches + standing in water + singing lyrics into Beat 1 triggers NEEDS FIX
  const violatedState = updateFilmSceneBlock(state, 1, {
    directorPrompt:
      'Elven Queen standing in the water beside flaming torches while singing lyrics aloud.',
  });
  const updatedBeat1 = violatedState.studios.film.filmScenes[0];
  assert.equal(updatedBeat1.criticStatus, 'needs_fix');
  assert.equal(updatedBeat1.criticScore, null);
  assert.ok(updatedBeat1.criticNote.includes('Silent Acting Lock violation'));
  assert.ok(updatedBeat1.criticNote.includes('Mirror Pond'));

  // Fixing the prompt clears NEEDS FIX back to unverified (never fabricating 'verified' without a real critic run)
  const fixedState = updateFilmSceneBlock(violatedState, 1, {
    directorPrompt: beat1.directorPrompt,
  });
  const fixedBeat1 = fixedState.studios.film.filmScenes[0];
  assert.equal(fixedBeat1.criticStatus, 'unverified');
  assert.equal(fixedBeat1.criticScore, null);
  assert.equal(fixedBeat1.criticNote.includes('Ruskin <= 84% verified'), false);
});

test('Multi-Angle Suite generator and RunPod/Antigravity Shot Pack builder produce deterministic artifacts', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const suite = generateMultiAngleVaultSuite('film', {
    name: 'Winged Silver Crown',
    kind: 'prop',
    description: 'Mithril-silver crown with white sea-bird wings.',
    reasonWhy: 'Beats 8, 9 & 11 prop lock.',
    imageUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
    lockedStyleTitle: 'Mythic Oil & Chiaroscuro',
  });
  assert.equal(suite.length, 3);
  assert.deepEqual(
    suite.map((s) => s.angleLabel),
    ['Front', 'Side (90° Profile)', 'Back / Reverse Angle']
  );
  // Only index 0 receives params.imageUrl; indices 1 and 2 remain empty with pending capture labels
  assert.equal(suite[0].imageUrl, STUDIO_VISUAL_ASSETS.propAmberLantern);
  assert.equal(suite[1].imageUrl, '');
  assert.equal(suite[2].imageUrl, '');
  assert.match(suite[1].sourceLabel ?? '', /Pending Capture/i);
  assert.match(suite[2].sourceLabel ?? '', /Pending Capture/i);

  const placeSuite = generateMultiAngleVaultSuite('film', {
    name: 'Mirror Pond Clearing',
    kind: 'place',
    description: 'Dry mossy bank under cool indigo starlight.',
    reasonWhy: 'Act I & IV spatial continuity.',
    imageUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
    lockedStyleTitle: 'Mythic Oil & Chiaroscuro',
  });
  assert.equal(placeSuite[0].angleLabel, 'Wide Establishing');
  assert.equal(placeSuite[0].imageUrl, STUDIO_VISUAL_ASSETS.starlightClearingHero);
  assert.equal(placeSuite[1].imageUrl, '');
  assert.equal(placeSuite[2].imageUrl, '');
  assert.match(placeSuite[1].sourceLabel ?? '', /Pending Capture/i);
  assert.match(placeSuite[2].sourceLabel ?? '', /Pending Capture/i);

  const pack = buildRunPodAntigravityShotPack(
    state.studios.film,
    state.studios.film.filmScenes[0]
  );
  assert.equal(pack.schemaVersion, 'northbarn.shotpack.v2');
  assert.equal(pack.projectId, 'prj_90f9526b6de8');
  assert.equal(pack.performanceRules.allowSinging, 0);
  assert.equal(pack.lockedStyle.ruskinLuminanceCap, 0.84);
  assert.equal(pack.dualMasterCameras.masterA_16x9.resolution, '3840x2160');
  assert.equal(pack.dualMasterCameras.masterB_9x16.resolution, '1080x1920');
});

test('Film Stage 5 definition uses 48 GB RunPod label and never references stale 96 GB wording', () => {
  const filmStage5 = STUDIO_STAGE_DEFINITIONS.film.find((s) => s.stage === 5);
  assert.ok(filmStage5, 'Expected Film Stage 5 definition');
  assert.ok(
    filmStage5.fullTitle.includes('48 GB RunPod'),
    `Expected fullTitle to mention 48 GB RunPod, got: ${filmStage5.fullTitle}`
  );
  assert.ok(
    filmStage5.coachSummary.includes('48 GB RunPod'),
    `Expected coachSummary to mention 48 GB RunPod, got: ${filmStage5.coachSummary}`
  );
  assert.ok(!filmStage5.fullTitle.includes('96 GB'));
  assert.ok(!filmStage5.coachSummary.includes('96 GB'));
});

test('buildRunPodAntigravityShotPack clamps out-of-bounds VACE/BPM, normalizes inverted or non-finite timing, guards null collections, and locks Silent Acting', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const baseRoom = state.studios.film;
  const baseScene = baseRoom.filmScenes[0];

  // High VACE (0.96), high BPM (260), inverted timing (30 -> 10)
  const highPack = buildRunPodAntigravityShotPack(
    { ...baseRoom, bpm: 260 },
    {
      ...baseScene,
      vaceStrength: 0.96 as unknown as typeof baseScene.vaceStrength,
      startSec: 30,
      endSec: 10,
    }
  );
  assert.equal(highPack.spatial3DGuide.vaceControlStrength, VACE_STRENGTH_MAX);
  assert.equal(highPack.bpm, SHOT_PACK_BPM_MAX);
  assert.equal(highPack.timing.startSec, 30);
  assert.equal(highPack.timing.endSec, 31);
  assert.equal(highPack.timing.durationSec, 1);
  assert.equal(highPack.timing.frameCount, 24);
  assert.equal(highPack.lockedStyle.ruskinLuminanceCap, RUSKIN_MAX_LUMINANCE);
  assert.equal(highPack.performanceRules.silentActingLocked, true);
  assert.equal(highPack.performanceRules.allowSinging, 0);
  assert.equal(validateNorthBarnShotPackV2(highPack).valid, true);

  // Low VACE (0.10), negative BPM (-120)
  const lowPack = buildRunPodAntigravityShotPack(
    { ...baseRoom, bpm: -120 },
    {
      ...baseScene,
      vaceStrength: 0.1 as unknown as typeof baseScene.vaceStrength,
    }
  );
  assert.equal(lowPack.spatial3DGuide.vaceControlStrength, VACE_STRENGTH_MIN);
  assert.equal(lowPack.bpm, SHOT_PACK_BPM_MIN);
  assert.equal(validateNorthBarnShotPackV2(lowPack).valid, true);

  // NaN / Infinity inputs and null stylePacks / vaultEntities (must not throw TypeError)
  const corruptedRoom = {
    ...baseRoom,
    bpm: Number.NaN,
    stylePacks: null,
    vaultEntities: null,
    teaMix: { ...baseRoom.teaMix, silentActingLocked: true },
  } as unknown as IsolatedStudioRoomState;

  const corruptedPack = buildRunPodAntigravityShotPack(corruptedRoom, {
    ...baseScene,
    beatNumber: Number.NaN,
    vaceStrength: Number.POSITIVE_INFINITY as unknown as typeof baseScene.vaceStrength,
    startSec: Number.NaN,
    endSec: Number.NEGATIVE_INFINITY,
    controlVideoDurationSec: Number.NaN,
    controlVideoFrameCount: Number.POSITIVE_INFINITY,
  });

  assert.equal(corruptedPack.spatial3DGuide.vaceControlStrength, VACE_STRENGTH_DEFAULT);
  assert.equal(corruptedPack.beatNumber, 1);
  assert.equal(corruptedPack.timing.startSec, 0);
  assert.equal(corruptedPack.timing.endSec, 1);
  assert.equal(corruptedPack.timing.durationSec, 1);
  assert.equal(corruptedPack.timing.frameCount, 24);
  assert.deepEqual(corruptedPack.pinnedWorldBibleRefs, []);
  assert.equal(corruptedPack.lockedStyle.id, 'style_mythic_oil_chiaroscuro');
  assert.equal(corruptedPack.performanceRules.silentActingLocked, true);
  assert.equal(corruptedPack.performanceRules.allowSinging, 0);
  assert.equal(corruptedPack.vace3DAnchors?.control_video_duration_sec, null);
  assert.equal(corruptedPack.vace3DAnchors?.control_video_frames, null);
  assert.equal(validateNorthBarnShotPackV2(corruptedPack).valid, true);

  // JSON round-trip contains zero NaN/Infinity or unexpected null numeric fields
  const serialized = JSON.parse(JSON.stringify(corruptedPack));
  assert.equal(validateNorthBarnShotPackV2(serialized).valid, true);
});

test('canonical 12-scene manifests from createInitialNorthBarnMultiStudioState preserve timings, styles, and camera transforms and pass validation', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  assert.equal(room.filmScenes.length, 12);

  for (const scene of room.filmScenes) {
    const pack = buildRunPodAntigravityShotPack(room, scene);
    assert.equal(pack.schemaVersion, 'northbarn.shotpack.v2');
    assert.equal(pack.beatNumber, scene.beatNumber);
    assert.equal(pack.bpm, room.bpm);
    assert.equal(pack.timing.startSec, scene.startSec);
    assert.equal(pack.timing.endSec, scene.endSec);
    assert.equal(pack.timing.durationSec, Number((scene.endSec - scene.startSec).toFixed(2)));
    assert.equal(pack.timing.frameCount, Math.round(pack.timing.durationSec * 24));
    assert.equal(pack.spatial3DGuide.vaceControlStrength, scene.vaceStrength);
    assert.equal(pack.lockedStyle.id, room.lockedStyleId);
    assert.equal(pack.performanceRules.silentActingLocked, true);
    assert.equal(pack.performanceRules.allowSinging, 0);

    const validation = validateNorthBarnShotPackV2(pack);
    assert.equal(
      validation.valid,
      true,
      `Canonical beat ${scene.beatNumber} failed validation: ${JSON.stringify(validation.violations)}`
    );
  }
});

test('fresh store initializes all 12 Film scenes as unverified with null criticScore and never fabricates OS Proof SHAs', () => {
  const state = createInitialNorthBarnMultiStudioState();

  assert.equal(state.studios.film.filmScenes.length, 12);
  for (const scene of state.studios.film.filmScenes) {
    assert.equal(scene.criticStatus, 'unverified');
    assert.equal(scene.criticScore, null);
    assert.equal(scene.criticNote.includes('Ruskin <= 84% verified'), false);
    assert.match(scene.criticNote, /pending/i);
  }

  const forbiddenShas = new Set([
    'a91c4e2',
    'b48f19d',
    'c72e80a',
    'd15a93c',
    'e64b01f',
    'f09a44b',
  ]);
  assert.equal(state.osProofSpoofsBlocked, 0);
  assert.equal(state.osProofLastGuardReport, null);
  assert.equal(state.osProofStages.length, 6);
  for (const st of state.osProofStages) {
    assert.notEqual(st.status, 'verified');
    assert.equal(st.shaShort, null);
    assert.equal(forbiddenShas.has(String(st.shaShort)), false);
  }
  assert.deepEqual(
    state.osProofStages.map((s) => s.status),
    ['pending', 'pending', 'pending', 'pending', 'pending', 'awaiting_human']
  );
});

test('applyOsProofManualSignOff records timestamped local sign-off without fabricated git SHA', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const signedIso = '2026-12-09T18:00:00.000Z';
  const signed = applyOsProofManualSignOff(initial, signedIso);

  const stage6 = signed.osProofStages.find((s) => s.stage === 6);
  assert.ok(stage6);
  assert.equal(stage6.status, 'verified');
  assert.equal(stage6.shaShort, null);
  assert.ok(stage6.receiptOutput.includes(signedIso));
  assert.equal(stage6.receiptOutput.includes('f09a44b'), false);
  // Stages 1..5 remain pending
  for (const st of signed.osProofStages.filter((s) => s.stage < 6)) {
    assert.equal(st.status, 'pending');
    assert.equal(st.shaShort, null);
  }
});

test('runOsProofTaskGuardSpoofTest runs real taskGuard enforcement and only increments when violations are caught', () => {
  const initial = createInitialNorthBarnMultiStudioState();

  // Default simulated cheater attempt must trigger real Task Guard interventions
  const spoofRun = runOsProofTaskGuardSpoofTest(initial);
  assert.ok(spoofRun.caughtCount > 0);
  assert.equal(spoofRun.nextState.osProofSpoofsBlocked, 1);
  assert.ok(spoofRun.nextState.osProofLastGuardReport);
  assert.ok(
    spoofRun.nextState.osProofLastGuardReport.includes('Task Guard caught')
  );

  // Clean payload with zero violations must NOT increment osProofSpoofsBlocked
  const cleanRun = runOsProofTaskGuardSpoofTest(spoofRun.nextState, {
    prompt: 'Switch workspace to cinema',
    rogueSteps: [
      {
        tool: 'set_workspace',
        args: { workspace: 'world' },
        reason: 'Valid workspace switch',
      },
    ],
  });
  assert.equal(cleanRun.caughtCount, 0);
  assert.equal(cleanRun.nextState.osProofSpoofsBlocked, 1);
  assert.ok(
    cleanRun.nextState.osProofLastGuardReport?.includes('0 spoof violations')
  );
});

test('SQLite persistence hydration preserves unverified filmScenes with null criticScore', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const base = createInitialNorthBarnMultiStudioState();
  const persistedScenes = base.studios.film.filmScenes;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: {
          engine: 'node:sqlite',
          dbPath: '/tmp/test.db',
          runpodTargetDbPath: '/workspace/data/northbarn-hub.db',
          journalMode: 'wal',
          foreignKeysEnabled: true,
          strictTables: ['studio_rooms', 'continuity_entities', 'agent_memories'],
          counts: { rooms: 1, entities: 0, memories: 0, total: 1 },
        },
        rooms: [
          {
            studioId: 'film',
            projectTitle: base.studios.film.projectTitle,
            kindTag: base.studios.film.kindTag,
            activeStage: 4,
            highestApprovedStage: 3,
            directorMode: 'co_direct',
            storyOrConceptText: base.studios.film.storyOrConceptText,
            lockedStyleId: base.studios.film.lockedStyleId,
            gameRuleFence: 'standard',
            appHeadline: '',
            appPrimaryCta: '',
            roomExtraJson: JSON.stringify({ filmScenes: persistedScenes }),
            updatedAt: '2026-12-09T18:00:00.000Z',
          },
        ],
        entities: [],
        memories: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const res = await loadAllPersistedStudioStateFromSqlite(base);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.hydratedState.studios.film.filmScenes.length, 12);
    for (const sc of res.hydratedState.studios.film.filmScenes) {
      assert.equal(sc.criticStatus, 'unverified');
      assert.equal(sc.criticScore, null);
    }
  }
});

test('applyOsProofBounce increments strikes (capped at 3), clears shaShort, and keeps Stage 3 & 5 pending receipts honest', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const stage3 = initial.osProofStages.find((s) => s.stage === 3);
  const stage5 = initial.osProofStages.find((s) => s.stage === 5);
  assert.equal(
    stage3?.receiptOutput,
    'Stage 3 Scope Gate Pending · No automated scope gate receipt recorded in this session yet.'
  );
  assert.equal(
    stage5?.receiptOutput,
    'Stage 5 Blind Critic Pending · No automated Blind Continuity Critic receipt recorded in this session yet.'
  );

  // Sign off first, then bounce back -> shaShort stays null, status becomes 'bounced', strikes 0 -> 1
  const signed = applyOsProofManualSignOff(
    initial,
    '2026-12-10T01:00:00.000Z'
  );
  const bounced1 = applyOsProofBounce(
    signed,
    '  Tighten Beat 1 Mirror Pond starlight contrast  ',
    '2026-12-10T01:05:00.000Z'
  );
  const stage6After1 = bounced1.osProofStages.find((s) => s.stage === 6);
  assert.equal(bounced1.osProofStrikes, 1);
  assert.equal(stage6After1?.status, 'bounced');
  assert.equal(stage6After1?.shaShort, null);
  assert.equal(
    stage6After1?.receiptOutput,
    'Stage 6 Sent Back for Fixes at 2026-12-10T01:05:00.000Z: "Tighten Beat 1 Mirror Pond starlight contrast" (local session bounce; no git SHA attached).'
  );

  // Empty note falls back to 'Needs revision' and strikes cap at 3
  const bounced2 = applyOsProofBounce(bounced1, '   ', '2026-12-10T01:06:00.000Z');
  assert.equal(bounced2.osProofStrikes, 2);
  assert.ok(
    bounced2.osProofStages
      .find((s) => s.stage === 6)
      ?.receiptOutput.includes('"Needs revision"')
  );

  const bounced3 = applyOsProofBounce(bounced2, 'Check 2', '2026-12-10T01:07:00.000Z');
  const bounced4 = applyOsProofBounce(bounced3, 'Check 3', '2026-12-10T01:08:00.000Z');
  assert.equal(bounced3.osProofStrikes, 3);
  assert.equal(bounced4.osProofStrikes, 3);
});

test('evaluateFilmSceneContinuity reports scene audit and updateFilmSceneBlock invalidates verified status on title, shotScale, cameraMove, or vaceStrength edits', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const beat1 = initial.studios.film.filmScenes[0];
  const continuity = evaluateFilmSceneContinuity(beat1, true);
  assert.equal(continuity.passed, true);
  assert.equal(continuity.score, null);
  assert.ok(continuity.summary.includes('scene audit'));
  assert.equal(continuity.summary.includes('visual audit'), false);

  const verifiedState = updateFilmSceneBlock(initial, 1, {
    criticStatus: 'verified',
    criticScore: 95,
    criticNote: 'Blind Continuity Critic 95/100 verified.',
  });
  assert.equal(verifiedState.studios.film.filmScenes[0].criticStatus, 'verified');
  assert.equal(verifiedState.studios.film.filmScenes[0].criticScore, 95);

  const editsToInvalidate = [
    { title: 'Mirror-Pond Crystal Tear (Reframed)' },
    { shotScale: 'Extreme Close-Up (85mm)' },
    { cameraMove: 'Locked-Off Tripod Hold' },
    { vaceStrength: 0.82 as const },
  ];

  for (const patch of editsToInvalidate) {
    const afterEdit = updateFilmSceneBlock(verifiedState, 1, patch);
    const updated = afterEdit.studios.film.filmScenes[0];
    assert.equal(
      updated.criticStatus,
      'unverified',
      `Expected edit ${JSON.stringify(patch)} to invalidate verified status`
    );
    assert.equal(updated.criticScore, null);
    assert.ok(updated.criticNote.includes('scene audit'));
  }

  // Capturing 3D snap URLs alone without changing continuity inputs preserves verified status
  const afterSnapOnly = updateFilmSceneBlock(verifiedState, 1, {
    start3DSnapUrl: 'data:image/png;base64,iVBORw0KGgo=',
  });
  assert.equal(afterSnapOnly.studios.film.filmScenes[0].criticStatus, 'verified');
  assert.equal(afterSnapOnly.studios.film.filmScenes[0].criticScore, 95);
});

test('SSR verification of FilmStudioWorkspace, TeaRide3DStageCards, and UnifiedHubLanding renders honest unverified states and zero empty img src attributes', () => {
  const noop = () => {};
  const baseState = createInitialNorthBarnMultiStudioState();
  const customEmptyStyle: ArtStylePackCard = {
    id: 'style_custom_woodcut',
    title: 'Northern Woodcut & Starlight Ink',
    subtitle: 'Custom Director Look-Dev Pack',
    categoryBadge: 'Custom Look',
    sourceBadge: 'Director Preset',
    curatedBadge: 'North Barn Custom Look',
    mediumPrompt: 'Hand-carved woodcut prints washed with indigo starlight.',
    previewUrl: '',
    isCustom: true,
  };

  const renderFilmRoom = (roomOverride: Partial<IsolatedStudioRoomState>) =>
    renderToStaticMarkup(
      React.createElement(FilmStudioWorkspace, {
        room: {
          ...baseState.studios.film,
          stylePacks: [...baseState.studios.film.stylePacks, customEmptyStyle],
          lockedStyleId: customEmptyStyle.id,
          ...roomOverride,
        },
        filmPlan: baseState.filmPlan,
        hasCapturedShotPack: false,
        driveConnected: true,
        onUpdateRoom: noop,
        onUpdateFilmScene: noop,
        onSelectDirectorMode: noop,
        onOpenSnapTab: noop,
        onAskJarvisQuickPrompt: noop,
        onAutoFinishAllStages: noop,
        onApproveCurrentStage: noop,
        onBounceBackStage: noop,
        onAddVaultEntity: noop,
        onTogglePinVaultEntity: noop,
        onUpdateThoughtDecision: noop,
        onToggleBeatToolMix: noop,
        onUpdateBeatVace: noop,
        onStageBeatIn3D: noop,
        onOpenLive3DStage: noop,
        onOpen3DSculptor: noop,
        onCapture3DShotPack: noop,
      })
    );

  // 1. Stage 1 Cinema Cockpit + Art Style tab with empty custom style previewUrl
  const stage1CockpitHtml = renderFilmRoom({
    activeStage: 1,
    stage1SubStep: 'cockpit',
  });
  assert.doesNotMatch(stage1CockpitHtml, /<img\b[^>]*\bsrc=""/i);
  assert.match(
    stage1CockpitHtml,
    /data-testid="cockpit-style-empty-preview-style_custom_woodcut"/
  );
  assert.ok(stage1CockpitHtml.includes('No preview image yet'));

  const stage1ArtStyleHtml = renderFilmRoom({
    activeStage: 1,
    stage1SubStep: 'art_style',
  });
  assert.doesNotMatch(stage1ArtStyleHtml, /<img\b[^>]*\bsrc=""/i);
  assert.match(
    stage1ArtStyleHtml,
    /data-testid="custom-style-empty-preview-style_custom_woodcut"/
  );
  assert.ok(stage1ArtStyleHtml.includes('pb-12'));
  assert.ok(stage1ArtStyleHtml.includes('No preview image rendered yet'));

  // 2. Stage 3 TeaRide3DStageCards SSR: unverified badges, contrast classes, 44x44 targets, zero empty img src
  const stage3CardsHtml = renderToStaticMarkup(
    React.createElement(TeaRide3DStageCards, {
      room: baseState.studios.film,
      driveConnected: true,
      runpodConfigured: false,
      onUpdateScene: noop,
      onSeekPlayhead: noop,
      onOpenLive3DStage: noop,
      onExportOrQueueShotPack: async () => 'ok',
    })
  );
  assert.doesNotMatch(stage3CardsHtml, /<img\b[^>]*\bsrc=""/i);
  assert.match(stage3CardsHtml, /data-critic-status="unverified"/);
  assert.ok(stage3CardsHtml.includes('border-[#64748B]'));
  assert.equal(stage3CardsHtml.includes('text-text-muted'), false);

  // 3. Stage 4 unverified + pending 3D Start/Depth/End capture placeholders (zero paintedPreviewUrl fallback)
  const stage4Html = renderFilmRoom({
    activeStage: 4,
    highestApprovedStage: 3,
  });
  assert.doesNotMatch(stage4Html, /<img\b[^>]*\bsrc=""/i);
  assert.match(stage4Html, /data-critic-status="unverified"/);
  assert.match(stage4Html, /data-testid="pending-start-placeholder-1"/);
  assert.match(stage4Html, /data-testid="pending-depth-placeholder-1"/);
  assert.match(stage4Html, /data-testid="pending-end-placeholder-1"/);
  assert.ok(stage4Html.includes('Pending Start Capture'));
  assert.ok(stage4Html.includes('Pending 3D Depth Capture'));
  assert.ok(stage4Html.includes('Pending End Capture'));

  // 4. Stage 6 panel dynamic project BPM (Harmonic Frequencies 128 BPM) with honest unloaded-audio badge
  const harmonicState = selectStudioProjectPreset(
    baseState,
    'film',
    'prj_harmonic_frequencies_track2'
  );
  const stage6Html = renderFilmRoom({
    ...harmonicState.studios.film,
    guideVisible: false,
    activeStage: 6,
    highestApprovedStage: 5,
  });
  assert.ok(stage6Html.includes('12 Scenes @ 128 BPM'));
  assert.ok(stage6Html.includes('128 BPM Target · Audio Not Loaded'));
  assert.equal(stage6Html.includes('BPM Downbeat Locked'), false);
  assert.equal(stage6Html.includes('157.89 BPM'), false);

  // 5. Stage 7 unverified, partial queued_runpod, and full audited+queued banners + fail-closed master gate
  const stage7UnverifiedHtml = renderFilmRoom({
    activeStage: 7,
    highestApprovedStage: 6,
  });
  assert.doesNotMatch(stage7UnverifiedHtml, /<img\b[^>]*\bsrc=""/i);
  assert.ok(
    stage7UnverifiedHtml.includes('Unverified · 0/12 Scenes Audited')
  );
  assert.ok(
    stage7UnverifiedHtml.includes('Stage 7 Blocked · 0/2 Stitched Masters Ready')
  );
  assert.ok(stage7UnverifiedHtml.includes('No 16:9 Stitched Master on Disk'));
  assert.ok(stage7UnverifiedHtml.includes('No 9:16 Stitched Master on Disk'));
  assert.ok(stage7UnverifiedHtml.includes('Return to Stage 6 Stitcher'));
  assert.ok(stage7UnverifiedHtml.includes('Sign Off Blocked'));
  assert.ok(stage7UnverifiedHtml.includes('w-full max-w-[225px]'));

  const partialQueuedScenes = baseState.studios.film.filmScenes.map((sc) =>
    sc.beatNumber <= 2
      ? {
          ...sc,
          criticStatus: 'queued_runpod' as const,
          criticScore: 93,
          runpodJobId: `job_${sc.beatNumber}`,
        }
      : sc
  );
  const stage7QueuedHtml = renderFilmRoom({
    activeStage: 7,
    highestApprovedStage: 6,
    filmScenes: partialQueuedScenes,
  });
  assert.ok(
    stage7QueuedHtml.includes('Queued (2/12) · 2/12 Critic-Audited')
  );

  const allAuditedWithQueuedScenes = baseState.studios.film.filmScenes.map(
    (sc) =>
      sc.beatNumber <= 3
        ? {
            ...sc,
            criticStatus: 'queued_runpod' as const,
            criticScore: 94,
            runpodJobId: `job_${sc.beatNumber}`,
          }
        : {
            ...sc,
            criticStatus: 'verified' as const,
            criticScore: 92,
          }
  );
  const stage7PassedWithQueuedHtml = renderFilmRoom({
    activeStage: 7,
    highestApprovedStage: 6,
    filmScenes: allAuditedWithQueuedScenes,
  });
  assert.ok(
    stage7PassedWithQueuedHtml.includes(
      'Audits Passed (12/12) · 3 Queued · Silent Acting ON'
    )
  );

  // 6. UnifiedHubLanding SSR: Verified 0/6 Stages, Session-only badge, zero fabricated SHAs, zero empty img src
  const hubHtml = renderToStaticMarkup(
    React.createElement(UnifiedHubLanding, {
      state: baseState,
      driveConnected: false,
      driveUserEmail: null,
      driveAuthBusy: false,
      driveScanBusy: false,
      driveError: null,
      driveScan: null,
      driveSearchResults: null,
      sqliteSyncedCount: 0,
      hubJarvisBusy: false,
      onOpenStudio: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      onGoogleSignIn: noop,
      onGoogleSignOut: noop,
      onScanDrive: noop,
      onSearchDrive: noop,
      onImportDriveToStudio: noop,
      onAddPermanentNote: noop,
      onDeletePermanentNote: noop,
      onCreateOrAutoProduceProject: noop,
      onToggleStageMagicArm: () => null,
      onChangeGameRuleFence: noop,
      onMarkOsProofDone: noop,
      onBounceOsProof: noop,
      onTestTaskGuardSpoofBlock: noop,
      onToggleHubJarvis: noop,
      onSendHubJarvisMessage: noop,
      onStopHubJarvis: noop,
    })
  );
  assert.doesNotMatch(hubHtml, /<img\b[^>]*\bsrc=""/i);
  assert.ok(hubHtml.includes('Verified 0/6 Stages'));
  assert.ok(hubHtml.includes('Session-only (not persisted to SQLite)'));
  assert.equal(hubHtml.includes('focus-visible:outline-[#F59E0B]'), false);
  for (const stage of baseState.osProofStages) {
    assert.equal(stage.shaShort, null);
  }

  const hubWithOpenReceiptHtml = renderToStaticMarkup(
    React.createElement(UnifiedHubLanding, {
      state: baseState,
      initialSelectedReceiptStage: 3,
      driveConnected: false,
      driveUserEmail: null,
      driveAuthBusy: false,
      driveScanBusy: false,
      driveError: null,
      driveScan: null,
      driveSearchResults: null,
      sqliteSyncedCount: 0,
      hubJarvisBusy: false,
      onOpenStudio: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      onGoogleSignIn: noop,
      onGoogleSignOut: noop,
      onScanDrive: noop,
      onSearchDrive: noop,
      onImportDriveToStudio: noop,
      onAddPermanentNote: noop,
      onDeletePermanentNote: noop,
      onCreateOrAutoProduceProject: noop,
      onToggleStageMagicArm: () => null,
      onChangeGameRuleFence: noop,
      onMarkOsProofDone: noop,
      onBounceOsProof: noop,
      onTestTaskGuardSpoofBlock: noop,
      onToggleHubJarvis: noop,
      onSendHubJarvisMessage: noop,
      onStopHubJarvis: noop,
    })
  );
  assert.ok(hubWithOpenReceiptHtml.includes('No git SHA recorded yet'));
  assert.ok(
    hubWithOpenReceiptHtml.includes(
      'Stage 3 Scope Gate Pending · No automated scope gate receipt recorded in this session yet.'
    )
  );
});

test('Film Stage 7 fail-closed readiness gate blocks sign-off and Auto-Finish without verified 16:9 and 9:16 receipts', () => {
  const validMaster16x9: StitchedMasterReceipt = {
    aspect: '16:9',
    fileName: 'where-starlight-falls-16x9.mp4',
    url: '/api/film/prj_90f9526b6de8/masters/16x9',
    sizeBytes: 42_000_000,
    durationSec: 180,
    colorLook: 'Mythic Chiaroscuro',
    clipCount: 12,
    stitchedAtIso: '2026-12-10T12:00:00.000Z',
  };
  const validMaster9x16: StitchedMasterReceipt = {
    aspect: '9:16',
    fileName: 'where-starlight-falls-9x16.mp4',
    url: '/api/film/prj_90f9526b6de8/masters/9x16',
    sizeBytes: 24_000_000,
    durationSec: 180,
    colorLook: 'Mythic Chiaroscuro',
    clipCount: 12,
    stitchedAtIso: '2026-12-10T12:01:00.000Z',
  };

  let state = createInitialNorthBarnMultiStudioState();
  // Verify catalog and Jarvis welcome message contain no hardcoded "4 Stems Ready"
  assert.equal(
    STUDIO_PROJECTS_CATALOG.film[0].hubSubtitle.toLowerCase().includes('4 stems ready'),
    false
  );
  assert.equal(
    state.studios.film.chatLog[0].text.toLowerCase().includes('4 stems ready'),
    false
  );

  // Without stitched masters, canApproveFilmStage7 is false and reports both missing masters
  assert.equal(canApproveFilmStage7(state.studios.film), false);
  assert.equal(getFilmStage7MissingRequirements(state.studios.film).length, 2);

  // Auto-Finish stops highestApprovedStage at 6 and logs missing masters
  const autoBlocked = autoFinishStudioStages(state, 'film');
  assert.equal(autoBlocked.studios.film.highestApprovedStage, 6);
  assert.equal(autoBlocked.studios.film.activeStage, 7);
  assert.match(
    autoBlocked.studios.film.historyLog[0]?.summary ?? '',
    /Stage 7 sign-off paused.*missing/i
  );

  // Direct approveStudioStage(state, 'film', 7) is blocked, leaves highestApprovedStage at 6, and logs reason
  const approveBlocked = approveStudioStage(autoBlocked, 'film', 7);
  assert.equal(approveBlocked.studios.film.highestApprovedStage, 6);
  assert.match(
    approveBlocked.studios.film.historyLog[0]?.summary ?? '',
    /Stage 7 sign-off blocked/i
  );

  // Only 16:9 master present is still blocked
  const partialMastersState = {
    ...autoBlocked,
    studios: {
      ...autoBlocked.studios,
      film: {
        ...autoBlocked.studios.film,
        stitchedMasters: { master16x9: validMaster16x9, master9x16: null },
      },
    },
  };
  assert.equal(canApproveFilmStage7(partialMastersState.studios.film), false);
  assert.equal(
    approveStudioStage(partialMastersState, 'film', 7).studios.film
      .highestApprovedStage,
    6
  );

  // reconcileFilmStudioRoomState revokes stale highestApprovedStage: 7 -> 6 when masters are missing
  const revoked = reconcileFilmStudioRoomState({
    ...state.studios.film,
    highestApprovedStage: 7,
    stitchedMasters: undefined,
  });
  assert.equal(revoked.highestApprovedStage, 6);

  // With both valid 16:9 and 9:16 receipts, approveStudioStage and autoFinishStudioStages allow Stage 7
  const readyState = {
    ...autoBlocked,
    studios: {
      ...autoBlocked.studios,
      film: {
        ...autoBlocked.studios.film,
        stitchedMasters: {
          master16x9: validMaster16x9,
          master9x16: validMaster9x16,
        },
      },
    },
  };
  assert.equal(canApproveFilmStage7(readyState.studios.film), true);
  const approved = approveStudioStage(readyState, 'film', 7);
  assert.equal(approved.studios.film.highestApprovedStage, 7);

  const autoReady = autoFinishStudioStages(readyState, 'film');
  assert.equal(autoReady.studios.film.highestApprovedStage, 7);
});

test('Film Stage 1 uses Save Style Draft and honest project thumbnail placeholder without stock fallback', () => {
  const baseState = createInitialNorthBarnMultiStudioState();
  const noop = () => {};
  const renderStage1 = (stage1SubStep: 'cockpit' | 'art_style') =>
    renderToStaticMarkup(
      React.createElement(FilmStudioWorkspace, {
        room: { ...baseState.studios.film, activeStage: 1, stage1SubStep },
        filmPlan: baseState.filmPlan,
        hasCapturedShotPack: false,
        driveConnected: false,
        onUpdateRoom: noop,
        onUpdateFilmScene: noop,
        onSelectDirectorMode: noop,
        onOpenSnapTab: noop,
        onAskJarvisQuickPrompt: noop,
        onAutoFinishAllStages: noop,
        onApproveCurrentStage: noop,
        onBounceBackStage: noop,
        onAddVaultEntity: noop,
        onTogglePinVaultEntity: noop,
        onUpdateThoughtDecision: noop,
        onToggleBeatToolMix: noop,
        onUpdateBeatVace: noop,
        onStageBeatIn3D: noop,
        onOpenLive3DStage: noop,
        onOpen3DSculptor: noop,
        onCapture3DShotPack: noop,
      })
    );

  const stage1CockpitHtml = renderStage1('cockpit');
  assert.match(stage1CockpitHtml, /data-testid="stage1-project-thumbnail-placeholder"/);
  assert.equal(
    stage1CockpitHtml.includes('alt="Active music video thumbnail"'),
    false
  );

  const stage1ArtHtml = renderStage1('art_style');
  assert.ok(stage1ArtHtml.includes('Save Style Draft'));
  assert.equal(stage1ArtHtml.includes('Generate Style Sample'), false);
});

test('getStageApprovalGate returns plain-English reasons for blocked Game Stage 6, App Stage 7, and Film Stage 7 and allows passing rooms', () => {
  const base = createInitialNorthBarnMultiStudioState();

  // Game Stage 6: unaudited
  const gameStage6 = {
    ...base.studios.game,
    activeStage: 6,
    highestApprovedStage: 5,
    gameAuditReceipt: null,
  };
  const gameUnaudited = getStageApprovalGate(gameStage6);
  assert.equal(gameUnaudited.allowed, false);
  assert.match(gameUnaudited.reason ?? '', /90-tick Fair-Play Anti-Cheat sweep/i);

  // Game Stage 6: passing receipt
  const passingReceipt = buildGameAntiCheatReceipt(gameStage6);
  const gamePassing = getStageApprovalGate({
    ...gameStage6,
    gameAuditReceipt: passingReceipt,
  });
  assert.equal(gamePassing.allowed, true);
  assert.equal(gamePassing.reason, null);

  // Game Stage 6: stale receipt after parameter change
  const gameStale = getStageApprovalGate({
    ...gameStage6,
    iceFriction: 0.99,
    gameAuditReceipt: passingReceipt,
  });
  assert.equal(gameStale.allowed, false);
  assert.match(gameStale.reason ?? '', /changed since the last audit/i);

  // App Stage 7: failing contrast accent
  const appBlocked = getStageApprovalGate({
    ...base.studios.app,
    activeStage: 7,
    highestApprovedStage: 6,
    appAccentHex: '#1E1B4B',
  });
  assert.equal(appBlocked.allowed, false);
  assert.match(appBlocked.reason ?? '', /WCAG AA contrast check/i);

  // App Stage 7: passing contrast accent
  const appPassing = getStageApprovalGate({
    ...base.studios.app,
    activeStage: 7,
    highestApprovedStage: 6,
    appAccentHex: '#F59E0B',
  });
  assert.equal(appPassing.allowed, true);
  assert.equal(appPassing.reason, null);
});

test('NorthBarnTopBar renders blocked sign-off styling and pre-mounted StatusRegion alert when final stage gate fails', () => {
  const base = createInitialNorthBarnMultiStudioState();
  const noop = () => {};
  const blockedAppRoom = {
    ...base.studios.app,
    activeStage: 7,
    highestApprovedStage: 6,
    appAccentHex: '#1E1B4B',
  };
  const html = renderToStaticMarkup(
    React.createElement(NorthBarnTopBar, {
      activeRoute: 'app',
      activeRoom: blockedAppRoom,
      onNavigateRoute: noop,
      onSelectStage: noop,
      onApproveCurrentStage: noop,
      onToggleGuide: noop,
      snapDockOpen: false,
      snapDockTab: 'jarvis',
      onToggleSnapTab: noop,
      hubJarvisOpen: false,
      onToggleHubJarvis: noop,
      onOpenHistoryModal: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      driveConnected: false,
      onGoogleSignIn: noop,
    })
  );

  assert.match(html, /Sign Off Stage 7 \(Blocked\)/);
  assert.match(html, /aria-disabled="true"/);
  assert.match(html, /data-testid="stage-gate-alert-region"/);
  assert.match(html, /role="alert"/);
  assert.match(html, /WCAG AA contrast check/);
});

test('Game Studio vault entries and style packs start with empty image paths and render honest No image yet tiles', () => {
  const base = createInitialNorthBarnMultiStudioState();
  for (const entity of base.studios.game.vaultEntities) {
    assert.equal(
      entity.imageUrl,
      '',
      `expected Game Studio vault entity ${entity.id} to have empty imageUrl`
    );
    const tileHtml = renderToStaticMarkup(
      React.createElement(VaultImage, { src: entity.imageUrl, alt: entity.name })
    );
    assert.match(tileHtml, /No image yet/);
    assert.match(tileHtml, /data-vault-image-state="empty"/);
  }
  for (const pack of base.studios.game.stylePacks) {
    assert.equal(
      pack.previewUrl,
      '',
      `expected Game Studio style pack ${pack.id} to have empty previewUrl`
    );
  }
});

test('UnifiedHubLanding computes Stage Magic summary guard badge from gameRuleFence', () => {
  const base = createInitialNorthBarnMultiStudioState();
  const noop = () => {};
  const renderHub = (gameRuleFence: IsolatedStudioRoomState['gameRuleFence']) =>
    renderToStaticMarkup(
      React.createElement(UnifiedHubLanding, {
        state: {
          ...base,
          studios: {
            ...base.studios,
            game: { ...base.studios.game, gameRuleFence },
          },
        },
        driveConnected: false,
        driveUserEmail: null,
        driveAuthBusy: false,
        driveScanBusy: false,
        driveError: null,
        driveScan: null,
        driveSearchResults: null,
        sqliteSyncedCount: 0,
        hubJarvisBusy: false,
        onOpenStudio: noop,
        onOpen3DCinemaStage: noop,
        onOpen3DSculptor: noop,
        onOpen3DGameEngine: noop,
        onGoogleSignIn: noop,
        onGoogleSignOut: noop,
        onScanDrive: noop,
        onSearchDrive: noop,
        onImportDriveToStudio: noop,
        onAddPermanentNote: noop,
        onDeletePermanentNote: noop,
        onCreateOrAutoProduceProject: noop,
        onToggleStageMagicArm: () => null,
        onChangeGameRuleFence: noop,
        onMarkOsProofDone: noop,
        onBounceOsProof: noop,
        onTestTaskGuardSpoofBlock: noop,
        onToggleHubJarvis: noop,
        onSendHubJarvisMessage: noop,
        onStopHubJarvis: noop,
      })
    );

  assert.match(renderHub('hbhl_sim'), /10 Tricks · HBHL Honest Sim Guard Active/);
  assert.match(renderHub('pure_beef'), /10 Tricks · Pure Beef Arcade Fence/);
  assert.match(renderHub('standard'), /10 Tricks · Standard Division Fence/);
});

test('JarvisSideSnapDock disables voice when SpeechRecognition is absent and marks only the active rig angle', () => {
  const base = createInitialNorthBarnMultiStudioState();
  const noop = () => {};
  const chatHtml = renderToStaticMarkup(
    React.createElement(JarvisSideSnapDock, {
      open: true,
      floating: false,
      activeTab: 'jarvis',
      widthPx: 380,
      room: base.studios.film,
      permanentNotes: [],
      driveFiles: [],
      driveConnected: false,
      jarvisBusy: false,
      jarvisError: null,
      onSelectTab: noop,
      onChangeWidthPx: noop,
      onToggleFloating: noop,
      onClose: noop,
      onSendMessage: noop,
      onStopJarvis: noop,
      onAddPermanentMemory: noop,
      onAutoFinishAllStages: noop,
      onImportDriveFileToVault: noop,
      onTogglePinVaultEntity: noop,
      onUpdateTeaMix: noop,
      onOpen3DSculptorWithAngle: noop,
      onGoogleSignIn: noop,
    })
  );

  assert.match(chatHtml, /Voice N\/A/);
  assert.match(chatHtml, /Browser dictation is unavailable in this browser\./);
  assert.equal(
    chatHtml.includes('Plan every scene and character connection for this stage.'),
    false
  );

  const toolsHtml = renderToStaticMarkup(
    React.createElement(JarvisSideSnapDock, {
      open: true,
      floating: false,
      activeTab: 'tools',
      widthPx: 380,
      room: base.studios.film,
      permanentNotes: [],
      driveFiles: [],
      driveConnected: false,
      jarvisBusy: false,
      jarvisError: null,
      onSelectTab: noop,
      onChangeWidthPx: noop,
      onToggleFloating: noop,
      onClose: noop,
      onSendMessage: noop,
      onStopJarvis: noop,
      onAddPermanentMemory: noop,
      onAutoFinishAllStages: noop,
      onImportDriveFileToVault: noop,
      onTogglePinVaultEntity: noop,
      onUpdateTeaMix: noop,
      onOpen3DSculptorWithAngle: noop,
      onGoogleSignIn: noop,
    })
  );

  const rigSection = toolsHtml.slice(toolsHtml.indexOf('Open 3D Sculptor') - 2500);
  const checkmarks = rigSection.match(/aria-hidden="true">✓<\/span>/g) ?? [];
  assert.equal(
    checkmarks.length,
    1,
    'expected checkmark only on the single selected rig view button'
  );
});

test('mapRigAngleLabelToCameraPreset maps all six rig angles to distinct StudioViewport presets', () => {
  assert.equal(mapRigAngleLabelToCameraPreset('Front'), 'front');
  assert.equal(mapRigAngleLabelToCameraPreset('Left Side'), 'left');
  assert.equal(mapRigAngleLabelToCameraPreset('Right Side'), 'right');
  assert.equal(mapRigAngleLabelToCameraPreset('Back'), 'back');
  assert.equal(mapRigAngleLabelToCameraPreset('3/4 Hero'), 'three_quarter');
  assert.equal(mapRigAngleLabelToCameraPreset('Close-Up'), 'closeup');
});

test('EngineDock copyTextToClipboard confirms only after writeText resolves and reports rejection or missing API', async () => {
  let written = '';
  const okRes = await copyTextToClipboard('ECS-WIRE-TEST', {
    writeText: async (val) => {
      written = val;
    },
  });
  assert.deepEqual(okRes, { ok: true });
  assert.equal(written, 'ECS-WIRE-TEST');

  const failRes = await copyTextToClipboard('ECS-WIRE-TEST', {
    writeText: async () => {
      throw new Error('Permission denied');
    },
  });
  assert.equal(failRes.ok, false);
  if (!failRes.ok) {
    assert.match(failRes.error, /Permission denied/);
  }

  const missingRes = await copyTextToClipboard('ECS-WIRE-TEST', null);
  assert.equal(missingRes.ok, false);
  if (!missingRes.ok) {
    assert.match(missingRes.error, /unavailable/i);
  }
});

test('buildCustomStyleDraftUpdate validates empty inputs and appends draft card without changing lockedStyleId', () => {
  const baseState = createInitialNorthBarnMultiStudioState();
  const initialPacks = baseState.studios.film.stylePacks;

  const emptyResult = buildCustomStyleDraftUpdate({
    existingStylePacks: initialPacks,
    name: '   ',
    prompt: '  ',
  });
  assert.equal(emptyResult.ok, false);
  assert.equal(emptyResult.nextStylePacks, undefined);
  assert.match(emptyResult.message, /brushwork|medium|lighting/i);

  const validResult = buildCustomStyleDraftUpdate({
    existingStylePacks: initialPacks,
    name: 'Northern Woodcut Draft',
    prompt: 'Hand-carved woodcut washed with twilight indigo',
    nowMs: 1700000123456,
  });
  assert.equal(validResult.ok, true);
  assert.ok(validResult.draftPack);
  assert.ok(validResult.nextStylePacks);
  assert.equal(validResult.nextStylePacks!.length, initialPacks.length + 1);
  assert.equal(validResult.draftPack!.id, 'style_draft_1700000123456');
  assert.equal(validResult.draftPack!.isCustom, true);
  assert.equal(validResult.draftPack!.isDraft, true);
  assert.equal(validResult.draftPack!.previewUrl, '');
  assert.equal(validResult.draftPack!.title, 'Northern Woodcut Draft');
});

test('FilmStudioWorkspace renders VaultImage empty state in cinema monitor and Stage 3 annotation canvas for non-Starlight projects without paintedPreviewUrl', () => {
  const noop = () => {};
  const baseState = createInitialNorthBarnMultiStudioState();
  const emptyScenes = baseState.studios.film.filmScenes.map((sc) => ({
    ...sc,
    paintedPreviewUrl: '',
  }));

  const renderRoom = (roomOverride: Partial<IsolatedStudioRoomState>) =>
    renderToStaticMarkup(
      React.createElement(FilmStudioWorkspace, {
        room: {
          ...baseState.studios.film,
          ...roomOverride,
        },
        filmPlan: baseState.filmPlan,
        hasCapturedShotPack: false,
        driveConnected: true,
        onUpdateRoom: noop,
        onUpdateFilmScene: noop,
        onSelectDirectorMode: noop,
        onOpenSnapTab: noop,
        onAskJarvisQuickPrompt: noop,
        onAutoFinishAllStages: noop,
        onApproveCurrentStage: noop,
        onBounceBackStage: noop,
        onAddVaultEntity: noop,
        onTogglePinVaultEntity: noop,
        onUpdateThoughtDecision: noop,
        onToggleBeatToolMix: noop,
        onUpdateBeatVace: noop,
        onStageBeatIn3D: noop,
        onOpenLive3DStage: noop,
        onOpen3DSculptor: noop,
        onCapture3DShotPack: noop,
      })
    );

  // Non-Starlight Stage 1 cockpit cinema monitor shows honest empty state
  const nonStarlightStage1 = renderRoom({
    activeProjectId: 'prj_custom_midnight_tram',
    projectTitle: 'Midnight Tram',
    activeStage: 1,
    stage1SubStep: 'cockpit',
    filmScenes: emptyScenes,
  });
  const monitorMatch = nonStarlightStage1.match(
    /<div data-theme="dark" class="relative aspect-video bg-\[#09090B\] overflow-hidden">[\s\S]*?<\/div><\/div>/
  );
  assert.ok(monitorMatch, 'Expected Stage 1 cinema monitor container');
  assert.match(monitorMatch[0], /data-vault-image-state="empty"/);
  assert.doesNotMatch(monitorMatch[0], /<img\b/i);
  assert.equal(
    monitorMatch[0].includes(STUDIO_VISUAL_ASSETS.starlightClearingHero),
    false,
    'Non-Starlight Stage 1 monitor must not fall back to Starlight hero artwork'
  );
  assert.doesNotMatch(nonStarlightStage1, /<img\b[^>]*\bsrc=""/i);

  // Non-Starlight Stage 3 annotation canvas shows honest empty state
  const nonStarlightStage3 = renderRoom({
    activeProjectId: 'prj_custom_midnight_tram',
    projectTitle: 'Midnight Tram',
    activeStage: 3,
    filmScenes: emptyScenes,
  });
  assert.match(nonStarlightStage3, /data-vault-image-state="empty"/);
  assert.doesNotMatch(nonStarlightStage3, /<img\b[^>]*\bsrc=""/i);
  assert.ok(nonStarlightStage3.includes('Unrendered Beat'));

  // Canonical Where Starlight Falls project preserves Starlight artwork
  const starlightStage1 = renderRoom({
    activeProjectId: 'prj_90f9526b6de8',
    activeStage: 1,
    stage1SubStep: 'cockpit',
  });
  assert.ok(
    starlightStage1.includes(STUDIO_VISUAL_ASSETS.starlightClearingHero),
    'Canonical prj_90f9526b6de8 must preserve Starlight hero preview'
  );
});

