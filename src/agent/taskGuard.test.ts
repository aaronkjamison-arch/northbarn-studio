import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSimulatedCheaterAttempt,
  enforceTaskGuardOnPlan,
  verifyShotPackArtifactReceipt,
} from './taskGuard';
import { RUSKIN_MAX_LUMINANCE } from '../world/cinemaStageStudio';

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
});
