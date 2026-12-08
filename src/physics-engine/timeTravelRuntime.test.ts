import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TRAINED_POLICY } from './aiTrainer';
import {
  createPhysicsSimState,
  stepPhysicsSim,
} from './physicsEngine';
import { GAME_TEMPLATES } from './spgWire';
import {
  buildAiGroundTruthPacket,
  forkParallelFutures,
  IDLE_AI_INPUT,
  restoreSimSnapshot,
  TimelineRecorder,
} from './timeTravelRuntime';

test('TimelineRecorder captures 60 Hz burst and restores exact deterministic state with zero drift', () => {
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const recorder = new TimelineRecorder();
  const lastSnap = recorder.seedWithLiveBurst(
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u11',
    3.0
  );

  const meta = recorder.getMeta();
  assert.ok(meta.frameCount >= 80, 'should record dense timeline snapshots');
  assert.ok(lastSnap.elapsed >= 2.2, 'timeline should advance multiple seconds of live sim');

  const midIdx = Math.floor(meta.frameCount / 2);
  const midSnap = recorder.getFrame(midIdx)!;
  assert.ok(midSnap, 'mid frame should exist');

  // Restore into two independent simulation instances and advance 60 ticks identically
  const simA = createPhysicsSimState(hockey, 'playing');
  const simB = createPhysicsSimState(hockey, 'playing');
  simA.aiDemoMode = true;
  simB.aiDemoMode = true;
  restoreSimSnapshot(simA, midSnap);
  restoreSimSnapshot(simB, midSnap);

  for (let i = 0; i < 60; i++) {
    stepPhysicsSim(simA, 1 / 60, IDLE_AI_INPUT, 1.0);
    stepPhysicsSim(simB, 1 / 60, IDLE_AI_INPUT, 1.0);
  }

  assert.equal(simA.ball.x, simB.ball.x);
  assert.equal(simA.ball.z, simB.ball.z);
  assert.equal(simA.actors[0].x, simB.actors[0].x);
  assert.equal(simA.actors[0].z, simB.actors[0].z);
});

test('forkParallelFutures evaluates 12 branches with 3D ghost paths and zero physics invariant errors', () => {
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const recorder = new TimelineRecorder();
  const snap = recorder.seedWithLiveBurst(
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u14',
    2.5
  );

  const report = forkParallelFutures(
    snap,
    recorder.getMeta().currentIndex,
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u14',
    2.5
  );

  assert.equal(report.branches.length, 12);
  assert.ok(report.totalSimulatedTicks >= 12 * 150);
  const winners = report.branches.filter((b) => b.isRecommended);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].id, report.recommendedId);

  for (const branch of report.branches) {
    assert.ok(
      branch.ballPath.length >= 20,
      `branch ${branch.id} should have rich 3D ball trajectory points`
    );
    assert.equal(
      branch.outcome.invariantErrors,
      0,
      `branch ${branch.id} must have 0 NaN/out-of-bounds invariant errors`
    );
    assert.ok(Number.isFinite(branch.fitnessScore));
  }
});

test('buildAiGroundTruthPacket produces compact PASS telemetry packet with top fork summary', () => {
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const recorder = new TimelineRecorder();
  const snap = recorder.seedWithLiveBurst(
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u11',
    2.0
  );

  const sim = createPhysicsSimState(hockey, 'playing');
  restoreSimSnapshot(sim, snap);
  const report = forkParallelFutures(
    snap,
    recorder.getMeta().currentIndex,
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u11',
    2.0
  );

  const packet = buildAiGroundTruthPacket(sim, report);
  assert.equal(packet.schema, 'loom3d.ground_truth.v1');
  assert.equal(packet.invariants.status, 'PASS');
  assert.equal(packet.invariants.nanCount, 0);
  assert.equal(packet.ball.inBounds, true);
  assert.ok(packet.topForkWinner?.label.length);
  assert.ok(JSON.stringify(packet).length < 1400, 'ground-truth packet stays compact for LLM consumption');
});
