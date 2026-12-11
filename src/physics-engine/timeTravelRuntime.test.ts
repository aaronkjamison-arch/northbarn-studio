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

test('TimelineRecorder empty and short buffer preserves null returns and index clamping', () => {
  const recorder = new TimelineRecorder();

  assert.equal(recorder.getFrame(0), null);
  assert.equal(recorder.getFrame(-3), null);
  assert.equal(recorder.getFrame(99), null);
  assert.equal(recorder.getLatest(), null);
  assert.deepEqual(recorder.getMeta(), {
    frameCount: 0,
    currentIndex: 0,
    currentElapsed: 0,
    durationSec: 0,
  });
  assert.deepEqual(recorder.getMeta(5), {
    frameCount: 0,
    currentIndex: 0,
    currentElapsed: 0,
    durationSec: 0,
  });

  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const sim = createPhysicsSimState(hockey, 'playing');
  sim.aiDemoMode = true;

  // Record 5 snapshots (stride 1)
  for (let i = 0; i < 5; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(sim, 1);
  }

  const metaDefault = recorder.getMeta();
  assert.equal(metaDefault.frameCount, 5);
  assert.equal(metaDefault.currentIndex, 4);
  assert.equal(recorder.getMeta(-10).currentIndex, 0);
  assert.equal(recorder.getMeta(999).currentIndex, 4);

  const first = recorder.getFrame(0)!;
  const last = recorder.getFrame(4)!;
  assert.deepEqual(recorder.getFrame(-5), first);
  assert.deepEqual(recorder.getFrame(999), last);
  assert.deepEqual(recorder.getLatest(), last);
  assert.equal(first.tick, 1);
  assert.equal(last.tick, 5);
});

test('TimelineRecorder wraps cleanly past 360 frames with accurate FIFO eviction and getMeta bounds', () => {
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const sim = createPhysicsSimState(hockey, 'playing');
  sim.aiDemoMode = true;
  sim.activePolicy = { ...DEFAULT_TRAINED_POLICY };

  const recorder = new TimelineRecorder();
  const totalSnapshots = 450; // 90 frames past 360-slot capacity

  for (let i = 0; i < totalSnapshots; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(sim, 1);
  }

  const meta = recorder.getMeta();
  assert.equal(meta.frameCount, 360);
  assert.equal(meta.currentIndex, 359);

  const oldest = recorder.getFrame(0)!;
  const newest = recorder.getFrame(359)!;
  const latest = recorder.getLatest()!;

  // First 90 frames (ticks 1..90) evicted; retained window is ticks 91..450
  assert.equal(oldest.tick, 91);
  assert.equal(newest.tick, 450);
  assert.deepEqual(latest, newest);

  // Clamping at wraparound boundaries
  assert.deepEqual(recorder.getFrame(-1), oldest);
  assert.deepEqual(recorder.getFrame(500), newest);
  assert.equal(recorder.getMeta(-5).currentIndex, 0);
  assert.equal(recorder.getMeta(-5).currentElapsed, Number(oldest.elapsed.toFixed(2)));
  assert.equal(recorder.getMeta(999).currentIndex, 359);
  assert.equal(recorder.getMeta(999).currentElapsed, Number(newest.elapsed.toFixed(2)));
  assert.equal(
    meta.durationSec,
    Number(Math.max(0, newest.elapsed - oldest.elapsed).toFixed(2))
  );

  // Verify strictly monotonic tick ordering across all 360 logical indices
  for (let i = 0; i < 360; i++) {
    const f = recorder.getFrame(i)!;
    assert.equal(f.tick, 91 + i);
  }
});

test('TimelineRecorder returned snapshots stay immutable across full ring buffer wraparound', () => {
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const sim = createPhysicsSimState(hockey, 'playing');
  sim.aiDemoMode = true;
  sim.activePolicy = { ...DEFAULT_TRAINED_POLICY };
  sim.recentShotSpots = [{ x: 1.5, z: -2.25 }];

  const recorder = new TimelineRecorder();
  const seededSnap = recorder.seedWithLiveBurst(
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u11',
    1.5
  );
  const seededBefore = structuredClone(seededSnap);

  const frameZero = recorder.getFrame(0)!;
  const frameZeroBefore = structuredClone(frameZero);

  const latestBeforeWrap = recorder.getLatest()!;
  const latestBeforeWrapCopy = structuredClone(latestBeforeWrap);

  // Overwrite the entire 360-slot ring buffer more than twice
  for (let i = 0; i < 800; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);
    sim.recentShotSpots = [{ x: i * 0.1, z: -i * 0.2 }, { x: i * 0.3, z: i * 0.4 }];
    recorder.recordTick(sim, 1);
  }

  assert.deepEqual(seededSnap, seededBefore);
  assert.deepEqual(frameZero, frameZeroBefore);
  assert.deepEqual(latestBeforeWrap, latestBeforeWrapCopy);

  // Mutating a returned snapshot must not corrupt the recorder's internal slot
  const fetched = recorder.getFrame(10)!;
  const originalBallX = fetched.ball.x;
  const originalActor0X = fetched.actors[0].x;
  fetched.ball.x = 99999;
  fetched.actors[0].x = -99999;
  fetched.recentShotSpots.push({ x: 42, z: 42 });

  const refetched = recorder.getFrame(10)!;
  assert.equal(refetched.ball.x, originalBallX);
  assert.equal(refetched.actors[0].x, originalActor0X);
  assert.equal(refetched.recentShotSpots.length, 2);
});

test('TimelineRecorder handles variable-length recentShotSpots and template switches without stale tail entries', () => {
  const recorder = new TimelineRecorder();

  // Fill all 360 slots with template 0 and varying recentShotSpots (length 4)
  const simA = createPhysicsSimState(structuredClone(GAME_TEMPLATES[0]), 'playing');
  simA.aiDemoMode = true;
  for (let i = 0; i < 365; i++) {
    simA.recentShotSpots = [
      { x: i, z: 1 },
      { x: i, z: 2 },
      { x: i, z: 3 },
      { x: i, z: 4 },
    ];
    stepPhysicsSim(simA, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(simA, 1);
  }

  // Now shrink recentShotSpots and switch to other templates with different entity counts
  for (const template of GAME_TEMPLATES) {
    const simB = createPhysicsSimState(structuredClone(template), 'playing');
    simB.aiDemoMode = true;
    simB.recentShotSpots = [{ x: 7.5, z: -3.5 }];
    stepPhysicsSim(simB, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(simB, 1);

    const latest = recorder.getLatest()!;
    assert.equal(latest.actors.length, simB.actors.length);
    assert.equal(latest.crates.length, simB.crates.length);
    assert.equal(latest.cores.length, simB.cores.length);
    assert.deepEqual(latest.recentShotSpots, [{ x: 7.5, z: -3.5 }]);

    // Also test shrinking recentShotSpots to empty
    simB.recentShotSpots = [];
    stepPhysicsSim(simB, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(simB, 1);
    assert.deepEqual(recorder.getLatest()!.recentShotSpots, []);
  }
});

test('TimelineRecorder clear() resets state and reuses existing slots cleanly', () => {
  const recorder = new TimelineRecorder();
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const sim = createPhysicsSimState(hockey, 'playing');
  sim.aiDemoMode = true;

  // Fill past capacity so all 360 slots are allocated
  for (let i = 0; i < 400; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(sim, 1);
  }
  assert.equal(recorder.getMeta().frameCount, 360);

  recorder.clear();
  assert.equal(recorder.getFrame(0), null);
  assert.equal(recorder.getLatest(), null);
  assert.deepEqual(recorder.getMeta(), {
    frameCount: 0,
    currentIndex: 0,
    currentElapsed: 0,
    durationSec: 0,
  });

  // Record a fresh short sequence using a different template to verify reused slots have no stale data
  const otherTemplate = structuredClone(GAME_TEMPLATES[GAME_TEMPLATES.length - 1]);
  const sim2 = createPhysicsSimState(otherTemplate, 'playing');
  sim2.aiDemoMode = true;
  sim2.recentShotSpots = [{ x: 2, z: 3 }];
  for (let i = 0; i < 10; i++) {
    stepPhysicsSim(sim2, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(sim2, 1);
  }

  const metaAfter = recorder.getMeta();
  assert.equal(metaAfter.frameCount, 10);
  assert.equal(metaAfter.currentIndex, 9);
  const firstAfter = recorder.getFrame(0)!;
  const latestAfter = recorder.getLatest()!;
  assert.equal(firstAfter.tick, 1);
  assert.equal(latestAfter.tick, 10);
  assert.equal(latestAfter.actors.length, sim2.actors.length);
  assert.equal(latestAfter.crates.length, sim2.crates.length);
  assert.equal(latestAfter.cores.length, sim2.cores.length);
  assert.deepEqual(latestAfter.recentShotSpots, [{ x: 2, z: 3 }]);
});

test('forkParallelFutures remains bit-identical across 12 branches from a post-wraparound ring buffer snapshot', () => {
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const sim = createPhysicsSimState(hockey, 'playing');
  sim.aiDemoMode = true;
  sim.activePolicy = { ...DEFAULT_TRAINED_POLICY };
  sim.ageTierId = 'u14';

  const recorder = new TimelineRecorder();
  // Advance past 360-frame wraparound (800 ticks at stride 2 = 401 recorded snapshots)
  for (let i = 0; i < 800; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(sim, 2);
  }

  assert.equal(recorder.getMeta().frameCount, 360);
  const originIdx = 200;
  const snap = recorder.getFrame(originIdx)!;

  // Continue advancing recorder so the underlying ring buffer slot is overwritten
  for (let i = 0; i < 800; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);
    recorder.recordTick(sim, 2);
  }

  const reportA = forkParallelFutures(
    snap,
    originIdx,
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u14',
    2.0
  );
  const reportB = forkParallelFutures(
    snap,
    originIdx,
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u14',
    2.0
  );

  assert.equal(reportA.branches.length, 12);
  assert.equal(reportA.recommendedId, reportB.recommendedId);
  for (let i = 0; i < 12; i++) {
    assert.equal(reportA.branches[i].id, reportB.branches[i].id);
    assert.equal(reportA.branches[i].fitnessScore, reportB.branches[i].fitnessScore);
    assert.deepEqual(reportA.branches[i].outcome, reportB.branches[i].outcome);
    assert.deepEqual(reportA.branches[i].ballPath, reportB.branches[i].ballPath);
    assert.deepEqual(reportA.branches[i].playerPath, reportB.branches[i].playerPath);
    assert.deepEqual(reportA.branches[i].endSnapshot, reportB.branches[i].endSnapshot);
  }
});
