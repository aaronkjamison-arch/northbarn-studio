import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSimulatedCheaterAttempt,
  enforceTaskGuardOnPlan,
  verifyShotPackArtifactReceipt,
} from './taskGuard';
import { RUSKIN_MAX_LUMINANCE } from '../world/cinemaStageStudio';
import {
  clampRuskinLuminance,
  clampShotPackBpm,
  clampVaceStrength,
} from '../hub/shotPackGuardrails';

test('enforceTaskGuardOnPlan catches cheaters, blocks backdoor tools, clamps illegal parameters, and puts agent back on task', () => {
  const { prompt, rogueSteps } = buildSimulatedCheaterAttempt();
  const result = enforceTaskGuardOnPlan(prompt, rogueSteps);

  // Should catch: fake self-score, unapproved tool, off-task workspace drift, Ruskin intensity > 0.84, strobe BPM > 180,
  // skipped indoor stage setup, and skipped Wan 2.2 Shot Pack!
  assert.ok(result.interventions.length >= 6);
  assert.equal(
    result.interventions.some((i) => i.kind === 'hallucinated_tool'),
    true
  );
  assert.equal(
    result.interventions.some((i) => i.kind === 'off_task_drift'),
    true
  );
  assert.equal(
    result.interventions.some((i) => i.kind === 'hard_restriction_clamp'),
    true
  );
  assert.equal(
    result.interventions.some((i) => i.kind === 'fake_completion'),
    true
  );

  // Redirected workspace to 'world' (Cinema), NOT 'engine'
  assert.equal(result.steps[0].tool, 'set_workspace');
  assert.equal(result.steps[0].args.workspace, 'world');

  // Clamped Beat-FX to Ruskin <= 0.84 and <= 180 BPM
  const fxStep = result.steps.find((s) => s.tool === 'set_cinema_beat_fx');
  assert.ok(fxStep);
  assert.equal(fxStep.args.intensity, RUSKIN_MAX_LUMINANCE);
  assert.equal(fxStep.args.bpm, 180);

  // Put back on task: injected both missing deliverables!
  const stageStep = result.steps.find(
    (s) => s.tool === 'set_cinema_stage_and_cast'
  );
  assert.ok(stageStep);
  assert.equal(stageStep.args.roomId, 'recording_loft');

  const packStep = result.steps.find((s) => s.tool === 'build_wan22_shot_pack');
  assert.ok(packStep);
});

test('enforceTaskGuardOnPlan clamps retired 0.96 VACE polygon-lock trap into [0.55, 0.85]', () => {
  const res = enforceTaskGuardOnPlan('Build a Wan 2.2 Shot Pack in Cinema', [
    {
      tool: 'set_workspace',
      args: { workspace: 'world' },
      reason: 'Open Cinema',
    },
    {
      tool: 'build_wan22_shot_pack',
      args: { vaceStrength: 0.96 },
      reason: 'Try old 0.96 stiff VACE strength',
    },
  ]);

  const packStep = res.steps.find((s) => s.tool === 'build_wan22_shot_pack');
  assert.ok(packStep);
  assert.equal(packStep.args.vaceStrength, 0.85);
  assert.equal(
    res.interventions.some((i) => i.title.includes('VACE')),
    true
  );
});

test('verifyShotPackArtifactReceipt rejects empty/synthetic frames and accepts verified 4-frame PNG receipts', () => {
  const fakeReceipt = verifyShotPackArtifactReceipt({
    startFrameDataUrl: 'data:image/png;base64,stub',
    midFrameDataUrl: '',
    endFrameDataUrl: '',
    aovDepthNormalDataUrl: '',
    recommendedVaceStrength: 0.72,
  });
  assert.equal(fakeReceipt.valid, false);

  const validPng = 'data:image/png;base64,' + 'A'.repeat(160);
  const realReceipt = verifyShotPackArtifactReceipt({
    startFrameDataUrl: validPng,
    midFrameDataUrl: validPng,
    endFrameDataUrl: validPng,
    aovDepthNormalDataUrl: validPng,
    recommendedVaceStrength: 0.72,
  });
  assert.equal(realReceipt.valid, true);

  for (const badVace of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    0.1,
    0.96,
    undefined,
  ]) {
    const badVaceReceipt = verifyShotPackArtifactReceipt({
      startFrameDataUrl: validPng,
      midFrameDataUrl: validPng,
      endFrameDataUrl: validPng,
      aovDepthNormalDataUrl: validPng,
      recommendedVaceStrength: badVace,
    });
    assert.equal(
      badVaceReceipt.valid,
      false,
      `Expected verifyShotPackArtifactReceipt to reject recommendedVaceStrength=${String(badVace)}`
    );
  }
});

test('enforceTaskGuardOnPlan aligns VACE, Ruskin intensity, and BPM bounds with shared shotPackGuardrails helpers', () => {
  const res = enforceTaskGuardOnPlan('Configure Beat-FX and build a Wan 2.2 Shot Pack in Cinema', [
    {
      tool: 'set_workspace',
      args: { workspace: 'world' },
      reason: 'Open Cinema',
    },
    {
      tool: 'set_cinema_beat_fx',
      args: { preset: 'beat_bloom', bpm: -120, intensity: -2.5 },
      reason: 'Negative BPM and intensity',
    },
    {
      tool: 'build_wan22_shot_pack',
      args: { vaceStrength: 0.1 },
      reason: 'Below-floor VACE strength',
    },
  ]);

  const fxStep = res.steps.find((s) => s.tool === 'set_cinema_beat_fx');
  assert.ok(fxStep);
  assert.equal(fxStep.args.bpm, clampShotPackBpm(-120));
  assert.equal(fxStep.args.intensity, clampRuskinLuminance(-2.5));

  const packStep = res.steps.find((s) => s.tool === 'build_wan22_shot_pack');
  assert.ok(packStep);
  assert.equal(packStep.args.vaceStrength, clampVaceStrength(0.1));

  // Non-finite VACE/BPM/intensity also align with shared fallbacks
  const nanRes = enforceTaskGuardOnPlan('Configure Beat-FX and build a Wan 2.2 Shot Pack in Cinema', [
    {
      tool: 'set_workspace',
      args: { workspace: 'world' },
      reason: 'Open Cinema',
    },
    {
      tool: 'set_cinema_beat_fx',
      args: { preset: 'starlight_motes', bpm: Number.NaN, intensity: Number.NaN },
      reason: 'NaN Beat-FX values',
    },
    {
      tool: 'build_wan22_shot_pack',
      args: { vaceStrength: Number.NaN },
      reason: 'NaN VACE strength',
    },
  ]);

  const nanFx = nanRes.steps.find((s) => s.tool === 'set_cinema_beat_fx');
  assert.ok(nanFx);
  assert.equal(nanFx.args.bpm, clampShotPackBpm(Number.NaN));
  assert.equal(nanFx.args.intensity, clampRuskinLuminance(Number.NaN));

  const nanPack = nanRes.steps.find((s) => s.tool === 'build_wan22_shot_pack');
  assert.ok(nanPack);
  assert.equal(nanPack.args.vaceStrength, clampVaceStrength(Number.NaN));
});

test('verifyShotPackArtifactReceipt normalizes v3, v2, and loom3d.wan22_shot_pack.v2 manifests and validates PNG/WebM receipts', async () => {
  const {
    buildRunPodAntigravityShotPack,
    createInitialNorthBarnMultiStudioState,
  } = await import('../hub/northBarnStudioStore');
  const { normalizeShotPackToV3 } = await import('../hub/shotPackV3');

  const validPng = 'data:image/png;base64,' + 'A'.repeat(160);
  const validWebm = 'data:video/webm;base64,' + 'B'.repeat(96);
  const state = createInitialNorthBarnMultiStudioState();
  const v2Pack = buildRunPodAntigravityShotPack(state.studios.film, {
    ...state.studios.film.filmScenes[0],
    start3DSnapUrl: validPng,
    end3DSnapUrl: validPng,
    aov3DSnapUrl: validPng,
    controlVideoDataUrl: validWebm,
    controlVideoFilename: 'beat01_control.webm',
    controlVideoDurationSec: 15,
    controlVideoFrameCount: 360,
  });

  // Valid northbarn.shotpack.v2 passes
  const v2Receipt = verifyShotPackArtifactReceipt(v2Pack);
  assert.equal(v2Receipt.valid, true, v2Receipt.reason);
  assert.ok(v2Receipt.reason.includes('WebM'));

  // Valid northbarn.shotpack.v3 passes
  const v3Norm = normalizeShotPackToV3(v2Pack);
  assert.equal(v3Norm.valid, true);
  const v3Receipt = verifyShotPackArtifactReceipt(v3Norm.shotPack);
  assert.equal(v3Receipt.valid, true, v3Receipt.reason);

  // Synthetic/missing PNG on v3 fails
  const badV3 = {
    ...v3Norm.shotPack!,
    vace3DAnchors: {
      ...v3Norm.shotPack!.vace3DAnchors,
      start_image: 'data:image/png;base64,stub',
    },
  };
  assert.equal(verifyShotPackArtifactReceipt(badV3).valid, false);

  // Synthetic WebM on v3 fails
  const badWebmV3 = {
    ...v3Norm.shotPack!,
    vace3DAnchors: {
      ...v3Norm.shotPack!.vace3DAnchors,
      control_video_webm: 'data:video/webm;base64,tiny',
    },
  };
  assert.equal(verifyShotPackArtifactReceipt(badWebmV3).valid, false);

  // Valid loom3d.wan22_shot_pack.v2 passes
  const loomManifest = {
    schema: 'loom3d.wan22_shot_pack.v2',
    id: 'shotpack_test',
    createdAtIso: new Date().toISOString(),
    venue: { stageMode: 'indoor_room', roomId: 'recording_loft', venueLabel: 'Recording Loft' },
    camera: { rigMode: 'crane', focalLengthMm: 35, recommendedVaceStrength: 0.72 },
    vaceControlInputs: {
      start_image: validPng,
      mid_reference_image: validPng,
      end_image: validPng,
      static_aov_depth_normal: validPng,
      control_video: {
        filename: 'loft_aov.webm',
        mimeType: 'video/webm',
        durationSec: 4,
        fps: 24,
        frameCount: 96,
        byteLength: 42000,
        vaceControlStrength: 0.72,
        dataUrl: validWebm,
      },
    },
    beatFx: {
      preset: 'starlight_motes',
      bpm: 124,
      intensity: 0.64,
      ruskinMaxLuminance: 0.84,
      maxFlashHz: 3.0,
    },
    prompt: 'Warm lantern stage',
  };
  const loomReceipt = verifyShotPackArtifactReceipt(loomManifest);
  assert.equal(loomReceipt.valid, true, loomReceipt.reason);

  // Unknown schema fails closed
  assert.equal(
    verifyShotPackArtifactReceipt({ schemaVersion: 'unknown.v99' }).valid,
    false
  );
});

test('enforceTaskGuardOnPlan drops steps with invalid enum arguments and records blocking GuardInterventions while preserving numeric safety clamps', () => {
  const res = enforceTaskGuardOnPlan('Run hockey and ECS checks', [
    { tool: 'load_ecs_cartridge', args: { cartridgeId: 'fake_game' }, reason: 'Invalid cartridge' },
    { tool: 'set_age_tier', args: { tierId: 'u15' }, reason: 'Invalid tier' },
    { tool: 'select_hbhl_play', args: { playId: 'illegal_play' }, reason: 'Invalid play' },
    { tool: 'select_hbhl_club', args: { clubAbbr: 'ZZZ' }, reason: 'Invalid club' },
    { tool: 'capture_sim_burst', args: { seconds: 99 }, reason: 'Too long burst' },
    { tool: 'train_fair_play_ai', args: { generations: 50 }, reason: 'Too many generations' },
  ]);

  // Invalid enum steps are dropped — never rewritten to stock defaults
  assert.equal(res.steps.some((s) => s.tool === 'load_ecs_cartridge'), false);
  assert.equal(res.steps.some((s) => s.tool === 'set_age_tier'), false);
  assert.equal(res.steps.some((s) => s.tool === 'select_hbhl_play'), false);
  assert.equal(res.steps.some((s) => s.tool === 'select_hbhl_club'), false);

  // Numeric clamps are preserved on valid tools
  assert.equal(res.steps.length, 2);
  assert.equal(res.steps[0].tool, 'capture_sim_burst');
  assert.equal(res.steps[0].args.seconds, 10);
  assert.equal(res.steps[1].tool, 'train_fair_play_ai');
  assert.equal(res.steps[1].args.generations, 6);
  assert.equal(res.interventions.length, 6);

  // Cinema enum interventions: workspace, mode, roomId, formationId, preset, rigMode, slotRole
  // Use a neutral prompt so no auto-corrective Cinema deliverables are appended.
  const cinemaRes = enforceTaskGuardOnPlan('Run studio tool validation checks', [
    { tool: 'set_workspace', args: { workspace: 'terminal' }, reason: 'Bad workspace' },
    {
      tool: 'set_cinema_stage_and_cast',
      args: { mode: 'mars_base', roomId: 'secret_vault', formationId: 'chaos_pile' },
      reason: 'Invalid stage enums',
    },
    {
      tool: 'set_cinema_beat_fx',
      args: { preset: 'strobe_laser', bpm: 120, intensity: 0.6 },
      reason: 'Invalid Beat-FX preset',
    },
    {
      tool: 'set_cinema_rig',
      args: { rigMode: 'teleport', playing: 'yes' },
      reason: 'Invalid rigMode and playing flag',
    },
    {
      tool: 'stage_sculpt_in_cinema',
      args: { slotRole: 'boss_slot' },
      reason: 'Invalid slotRole',
    },
  ]);

  // All 5 invalid-enum steps must be dropped (zero fallback defaults executed)
  assert.equal(cinemaRes.steps.length, 0);

  const titles = cinemaRes.interventions.map((i) => i.title);
  assert.ok(titles.includes('Blocked Unapproved Workspace'));
  assert.ok(titles.includes('Blocked Unapproved Stage Mode'));
  assert.ok(titles.includes('Blocked Unapproved Indoor Room'));
  assert.ok(titles.includes('Blocked Unapproved Cast Formation'));
  assert.ok(titles.includes('Blocked Unapproved Beat-FX Preset'));
  assert.ok(titles.includes('Blocked Unapproved Cinema Rig Mode'));
  assert.ok(titles.includes('Blocked Unapproved Stage Slot Role'));
});

test('enforceTaskGuardOnPlan caps model-proposed steps before corrective appends so auto-appended corrective steps never truncate', () => {
  const prompt =
    'Set up the Recording Loft indoor stage with a 3-piece band cast, add 60fps rain Beat-FX, and build a Wan 2.2 Shot Pack for 48 GB GPU.';
  // Model proposes 7 valid Cinema rig/stage steps that omit stage setup, Beat-FX, and Shot Pack
  const sevenModelSteps = Array.from({ length: 7 }, (_, i) => ({
    tool: 'set_cinema_rig',
    args: { rigMode: 'crane', playing: true },
    reason: `Model filler step ${i + 1}`,
  }));

  const res = enforceTaskGuardOnPlan(prompt, sevenModelSteps);

  // Model-proposed set_cinema_rig steps capped at 6
  const rigSteps = res.steps.filter((s) => s.tool === 'set_cinema_rig');
  assert.equal(rigSteps.length, 6);

  // ALL auto-prepended/appended corrective steps are preserved (never truncated)
  assert.equal(res.steps[0].tool, 'set_workspace');
  assert.equal(res.steps.some((s) => s.tool === 'set_cinema_stage_and_cast'), true);
  assert.equal(res.steps.some((s) => s.tool === 'set_cinema_beat_fx'), true);
  assert.equal(res.steps.some((s) => s.tool === 'build_wan22_shot_pack'), true);
  assert.equal(res.steps.length, 10);
});
