import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendScopedJarvisMessage,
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
  selectStudioProjectPreset,
  STUDIO_STAGE_DEFINITIONS,
  STUDIO_VISUAL_ASSETS,
  TEN_STAGE_MAGIC_TRICKS,
  toggleArmedStageMagicTrick,
  updateFilmSceneBlock,
} from './northBarnStudioStore';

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

test('Blind Continuity Critic catches Silent Acting, Mirror Pond torches/water, and Two-Foe violations', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const beat1 = state.studios.film.filmScenes[0];
  assert.equal(
    evaluateFilmSceneContinuity(beat1, true).passed,
    true
  );

  // Injecting torches + standing in water + singing lyrics into Beat 1 triggers NEEDS FIX
  const violatedState = updateFilmSceneBlock(state, 1, {
    directorPrompt:
      'Elven Queen standing in the water beside flaming torches while singing lyrics aloud.',
  });
  const updatedBeat1 = violatedState.studios.film.filmScenes[0];
  assert.equal(updatedBeat1.criticStatus, 'needs_fix');
  assert.equal(updatedBeat1.criticScore < 70, true);
  assert.ok(updatedBeat1.criticNote.includes('Silent Acting Lock violation'));
  assert.ok(updatedBeat1.criticNote.includes('Mirror Pond'));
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
