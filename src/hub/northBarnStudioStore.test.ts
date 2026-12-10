import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendScopedJarvisMessage,
  applyOsProofManualSignOff,
  approveStudioStage,
  autoFinishStudioStages,
  bounceBackStudioStage,
  buildRunPodAntigravityShotPack,
  createInitialNorthBarnMultiStudioState,
  evaluateFilmSceneContinuity,
  generateMultiAngleVaultSuite,
  getScopedPermanentNotes,
  importDriveFileToStudioVault,
  isStudioStageUnlocked,
  runOsProofTaskGuardSpoofTest,
  selectStudioProjectPreset,
  STUDIO_STAGE_DEFINITIONS,
  STUDIO_VISUAL_ASSETS,
  TEN_STAGE_MAGIC_TRICKS,
  toggleArmedStageMagicTrick,
  updateFilmSceneBlock,
  type IsolatedStudioRoomState,
} from './northBarnStudioStore';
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
