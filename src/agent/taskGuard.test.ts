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
