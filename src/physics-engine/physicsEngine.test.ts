import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GAME_TEMPLATES,
  computeGameTokenEconomy,
  encodeSpgWire,
  parseSpgWire,
} from './spgWire';
import {
  arenaSignedDistance,
  autoTuneGamePhysics,
  createPhysicsSimState,
  stepPhysicsSim,
  type PlayerInputState,
} from './physicsEngine';

const IDLE_INPUT: PlayerInputState = {
  moveX: 0,
  moveZ: 0,
  sprint: false,
  actionHeld: false,
  actionJustReleased: false,
  ramPressed: false,
  switchPressed: false,
};

test('SPG-Wire round-trips all 5 diverse physics game templates cleanly', () => {
  for (const tmpl of GAME_TEMPLATES) {
    const wire = encodeSpgWire(tmpl);
    const parsed = parseSpgWire(wire, tmpl.name);
    assert.equal(parsed.name, tmpl.name);
    assert.equal(parsed.arena.shape, tmpl.arena.shape);
    assert.equal(parsed.arena.surface, tmpl.arena.surface);
    assert.equal(parsed.rules.mode, tmpl.rules.mode);
    assert.equal(parsed.actor.chassis, tmpl.actor.chassis);
    assert.equal(parsed.props.length, tmpl.props.length);

    const econ = computeGameTokenEconomy(parsed);
    assert.ok(econ.wireTokens > 50 && econ.wireTokens < 260, `Expected compact token budget, got ${econ.wireTokens}`);
    assert.ok(econ.compressionRatio >= 60, `Expected strong compression ratio, got ${econ.compressionRatio}`);
  }
});

test('Anisotropic ice physics damps lateral drift faster than forward glide', () => {
  const hockey = GAME_TEMPLATES[0];
  const sim = createPhysicsSimState(hockey, 'playing');
  const player = sim.actors.find((a) => a.isPlayer)!;
  // Move player to clear ice with equal forward (+X) and lateral (+Z) velocity
  player.x = 0;
  player.z = 0;
  player.heading = 0;
  player.vx = 10;
  player.vz = 10;
  // Move other actors out of the way
  for (const a of sim.actors) {
    if (!a.isPlayer) {
      a.x = -20;
      a.z = 8;
    }
  }
  sim.ball.active = false;

  for (let i = 0; i < 18; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_INPUT);
  }

  assert.ok(
    player.vx > player.vz * 2.5,
    `Expected strong anisotropic edge-carving: vx=${player.vx.toFixed(2)}, vz=${player.vz.toFixed(2)}`
  );
});

test('High-speed puck never tunnels through stadium boards and rebounds with restitution', () => {
  const hockey = GAME_TEMPLATES[0];
  const sim = createPhysicsSimState(hockey, 'playing');
  sim.ball.x = 0;
  sim.ball.z = 11.5;
  sim.ball.vx = 0;
  sim.ball.vz = 45; // 162 km/h slapshot straight at side boards!
  sim.ball.carrierId = null;

  for (let i = 0; i < 15; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_INPUT);
  }

  const halfL = hockey.arena.length * 0.5;
  const halfW = hockey.arena.width * 0.5;
  const sdf = arenaSignedDistance(
    sim.ball.x,
    sim.ball.z,
    halfL,
    halfW,
    hockey.arena.cornerRadius
  );
  assert.ok(sdf.dist <= 0.05, `Puck tunneled outside boards! dist=${sdf.dist}`);
  assert.ok(sim.ball.vz < -15, `Expected crisp rebound off boards, got vz=${sim.ball.vz}`);
});

test('Goal scoring triggers score increment and goalpost deflects edge shots', () => {
  const hockey = GAME_TEMPLATES[0];
  const sim = createPhysicsSimState(hockey, 'playing');
  // Clear goalie out of crease for clean shot test
  for (const a of sim.actors) {
    a.x = -18;
    a.z = 8;
  }
  const goalX = hockey.arena.length * 0.5 - hockey.arena.goalLineOffset;
  sim.ball.x = goalX - 2.0;
  sim.ball.z = 0;
  sim.ball.vx = 28;
  sim.ball.vz = 0;
  sim.ball.carrierId = null;

  for (let i = 0; i < 12; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_INPUT);
  }

  assert.equal(sim.stats.homeScore, 1, 'Home score should increment when puck enters away goal');
  assert.ok(sim.goalBannerTimer > 0, 'Goal celebration timer should activate');
});

test('Knockout mode detects floating platform fall-off and awards score', () => {
  const sumo = GAME_TEMPLATES.find((g) => g.id === 'sumo_knockout')!;
  const sim = createPhysicsSimState(sumo, 'playing');
  const enemy = sim.actors.find((a) => a.team === 'away')!;
  enemy.x = 24; // Outside the 36m floating platform
  enemy.z = 0;
  enemy.y = -3.8;
  enemy.lastHitByTeam = 'home';
  enemy.lastHitTimer = 3.0;

  stepPhysicsSim(sim, 1 / 60, IDLE_INPUT);

  assert.equal(enemy.fallen, true);
  assert.equal(sim.stats.homeScore, 1, 'Home team should earn knockout point');
});

test('Collect mode awards points when actor collects an active energy core', () => {
  const rush = GAME_TEMPLATES.find((g) => g.id === 'orbital_core_rush')!;
  const sim = createPhysicsSimState(rush, 'playing');
  const player = sim.actors.find((a) => a.isPlayer)!;
  const core = sim.cores[0];
  player.x = core.x;
  player.z = core.z;

  stepPhysicsSim(sim, 1 / 60, IDLE_INPUT);

  assert.equal(core.active, false);
  assert.equal(sim.stats.homeScore, 1);
});

test('Checkpoint racing advances gate index and increments team score', () => {
  const drift = GAME_TEMPLATES.find((g) => g.id === 'apex_drift_circuit')!;
  const sim = createPhysicsSimState(drift, 'playing');
  const player = sim.actors.find((a) => a.isPlayer)!;
  const gate0 = sim.checkpoints[0];
  player.x = gate0.x;
  player.z = gate0.z;

  stepPhysicsSim(sim, 1 / 60, IDLE_INPUT);

  assert.equal(player.nextGateIdx, 1);
  assert.equal(sim.stats.homeScore, 1);
});

import {
  DEFAULT_ANTI_CHEAT_RULES,
  DEFAULT_TRAINED_POLICY,
  auditAiPolicyInSim,
  runDeterministicAntiCheatSweep,
  trainFairPlayPolicy,
} from './aiTrainer';

test('Zero-token autoTuneGamePhysics produces valid playfeel metrics across templates', () => {
  for (const tmpl of GAME_TEMPLATES) {
    const res = autoTuneGamePhysics(tmpl);
    assert.ok(res.measuredTopSpeedKmh > 25);
    assert.ok(res.measuredShotSpeedKmh >= 80);
    assert.ok(res.carveRatio >= 4);
    assert.ok(res.summary.length > 12);
  }
});

test('Anti-Cheat AI Auditor actively catches and disqualifies superhuman reflex & rubber-banding cheats', () => {
  const hockey = GAME_TEMPLATES[0];
  const cheaterPolicy = {
    ...DEFAULT_TRAINED_POLICY,
    reactionDelayMs: 15, // 15ms superhuman input-reading!
    physicsParityLocked: false, // hidden rubber-banding speed hack!
    creaseClearance: 0.5, // goal camping!
  };
  const audit = auditAiPolicyInSim(hockey, cheaterPolicy, DEFAULT_ANTI_CHEAT_RULES, 60);
  assert.equal(audit.disqualified, true, 'Cheating policy MUST be disqualified');
  assert.ok(audit.fairPlayScore < 50, `Expected harsh fair-play penalty, got ${audit.fairPlayScore}`);
  const kinds = audit.violations.map((v) => v.kind);
  assert.ok(kinds.includes('PHYSICS_PARITY_BREACH'));
  assert.ok(kinds.includes('SUPERHUMAN_REFLEX'));
  assert.ok(kinds.includes('GOAL_CAMP'));
});

test('Anti-Cheat AI Trainer blocks adversarial exploit mutants and certifies a high-integrity Fair-Play policy', () => {
  const hockey = GAME_TEMPLATES[0];
  const result = trainFairPlayPolicy(hockey, DEFAULT_ANTI_CHEAT_RULES, DEFAULT_TRAINED_POLICY, 3);
  assert.ok(result.exploitsBlocked >= 2, `Expected adversarial exploits blocked, got ${result.exploitsBlocked}`);
  assert.ok(result.fairPlayScore >= 90, `Expected high Fair-Play Integrity, got ${result.fairPlayScore}`);
  assert.ok(result.policy.reactionDelayMs >= DEFAULT_ANTI_CHEAT_RULES.humanReactionFloorMs);
  assert.equal(result.policy.physicsParityLocked, true);
  assert.equal(result.generations.length, 3);
});

test('runDeterministicAntiCheatSweep runs deterministic rigid-body audit and flags hidden assist cheats', () => {
  const honestInput = {
    cartridgeOrClub: 'BSM · Barnstormers U14',
    ruleFence: 'hbhl_sim' as const,
    ageTier: 'U14' as const,
    iceGlideRetention: 0.985,
    hiddenAssistPct: 0,
    simTicks: 60,
  };
  const first = runDeterministicAntiCheatSweep(honestInput);
  const second = runDeterministicAntiCheatSweep(honestInput);

  assert.equal(first.passed, true);
  assert.equal(first.deterministicVerified, true);
  assert.equal(first.physicsParityLocked, true);
  assert.equal(first.violations.length, 0);
  assert.equal(first.fairPlayScore, second.fairPlayScore);
  assert.equal(first.skillScore, second.skillScore);
  assert.equal(first.summary, second.summary);

  const u10 = runDeterministicAntiCheatSweep({
    ...honestInput,
    ageTier: 'U10',
    iceGlideRetention: 0.96,
  });
  assert.ok(u10.reactionDelayMs > first.reactionDelayMs);
  assert.ok(u10.effectiveGlideFriction > first.effectiveGlideFriction);

  const cheated = runDeterministicAntiCheatSweep({
    cartridgeOrClub: 'ECS · Iron Timber Mech Arena',
    ruleFence: 'pure_beef',
    ageTier: 'U18',
    iceGlideRetention: 0.985,
    hiddenAssistPct: 15,
    simTicks: 60,
  });
  assert.equal(cheated.passed, false);
  assert.equal(cheated.physicsParityLocked, false);
  assert.ok(cheated.fairPlayScore < 50);
  assert.ok(
    cheated.violations.some((v) => v.kind === 'PHYSICS_PARITY_BREACH'),
    'Expected hidden assist to trigger PHYSICS_PARITY_BREACH'
  );
});

import {
  AGE_COACHING_TIERS,
  HBHL_CLUBS,
  SIGNATURE_HBHL_PLAYS,
  buildEuhBrainExports,
  encodePlayWire,
  mirrorHbhlPlayY,
  parsePlayWire,
} from './hbhlData';
import { computeTransferredWorldAtmosphere } from './arenaBuilders3D';
import { WORLD_ARCHETYPES } from '../world/worldArchetypes';

test('HBHL Play-Wire round-trips all signature plays and mirrors Y roles accurately', () => {
  for (const play of SIGNATURE_HBHL_PLAYS) {
    const wire = encodePlayWire(play);
    const parsed = parsePlayWire(wire);
    assert.deepEqual(parsed, play);
  }

  const office = SIGNATURE_HBHL_PLAYS[0];
  const mirrored = mirrorHbhlPlayY(office);
  assert.equal(mirrored.frames[0].puck[1], -office.frames[0].puck[1]);
  assert.equal(mirrored.frames[0].positions.LW[0], office.frames[0].positions.RW[0]);
  assert.equal(mirrored.frames[0].positions.LW[1], -office.frames[0].positions.RW[1]);
  assert.equal(mirrored.moves[1].role, 'LW'); // RW swapped to LW
});

test('HBHL Play-Wire escapes delimiters, sanitizes non-finite numbers, blocks prototype leakage, and supports legacy 6-field headers', () => {
  const basePlay = structuredClone(SIGNATURE_HBHL_PLAYS[0]);
  basePlay.id = 'office|v2';
  basePlay.name = 'Office | Line 1\nLine 2';
  basePlay.category = 'Power play';
  basePlay.trigger = 'Center | behind net\nO:99|Injected|Always';
  basePlay.fallback = 'Cycle 100% up wall; reset, `point`';
  basePlay.minAgeTier = 'u18';
  basePlay.lessonSummary = 'Read seam | Layer 1\nLayer 2, 100% tape-to-tape';
  basePlay.options[0].label = 'Slot | Feed\nO:99|Fake|Injected';
  basePlay.options[0].when = 'RW slips | weak-side\nM:9|H|1|C|0,0>89,0';
  basePlay.frames[0].label = 'Frame | A\nB;C,D';

  const escapedWire = encodePlayWire(basePlay);
  const parsedEscaped = parsePlayWire(escapedWire);
  assert.deepEqual(parsedEscaped, basePlay);
  assert.equal(parsedEscaped.options.length, basePlay.options.length);
  assert.equal(parsedEscaped.moves.length, basePlay.moves.length);

  // Non-finite numeric sanitization on encode and parse
  const nonFinitePlay = structuredClone(SIGNATURE_HBHL_PLAYS[0]);
  nonFinitePlay.options[0].index = Number.NaN;
  nonFinitePlay.frames[0].index = Number.POSITIVE_INFINITY;
  nonFinitePlay.frames[0].puck = [Number.NaN, Number.POSITIVE_INFINITY];
  nonFinitePlay.frames[0].positions.C = [Number.NEGATIVE_INFINITY, Number.NaN];
  nonFinitePlay.moves[0].step = Number.NaN;
  nonFinitePlay.moves[0].option = Number.POSITIVE_INFINITY;
  nonFinitePlay.moves[0].path = [
    [Number.NaN, Number.POSITIVE_INFINITY],
    [Number.NEGATIVE_INFINITY, 12.5],
  ];

  const sanitizedWire = encodePlayWire(nonFinitePlay);
  assert.equal(sanitizedWire.includes('NaN'), false);
  assert.equal(sanitizedWire.includes('Infinity'), false);

  const parsedSanitized = parsePlayWire(sanitizedWire);
  assert.equal(parsedSanitized.options[0].index, 1);
  assert.equal(parsedSanitized.frames[0].index, 1);
  assert.deepEqual(parsedSanitized.frames[0].puck, [0, 0]);
  assert.deepEqual(parsedSanitized.frames[0].positions.C, [0, 0]);
  assert.equal(parsedSanitized.moves[0].step, 1);
  assert.equal(parsedSanitized.moves[0].option, 1);
  assert.deepEqual(parsedSanitized.moves[0].path, [
    [0, 0],
    [0, 12.5],
  ]);

  // Prototype property names and invalid allowlist values must fall back safely
  const adversarialWire = [
    '```playwire',
    '#adv-play|Adversarial Play|constructor|5v5|Trigger|Fallback|toString|Custom lesson',
    'O:NaN|Primary Option|Open seam',
    'F:Infinity|Setup|NaN,Infinity|1,2;NaN,3;4,Infinity;0x10,5;6,7',
    'M:1|constructor|1|__proto__|10,20>NaN,5>30,40',
    'M:2|toString|NaN|valueOf|5,6>Infinity,8',
    '```',
  ].join('\n');

  const parsedAdversarial = parsePlayWire(adversarialWire);
  assert.equal(parsedAdversarial.id, 'adv-play');
  assert.equal(parsedAdversarial.category, 'Offense');
  assert.equal(parsedAdversarial.minAgeTier, 'u11');
  assert.equal(parsedAdversarial.lessonSummary, 'Custom lesson');
  assert.equal(parsedAdversarial.options[0].index, 1);
  assert.equal(parsedAdversarial.frames[0].index, 1);
  assert.deepEqual(parsedAdversarial.frames[0].puck, [0, 0]);
  assert.deepEqual(parsedAdversarial.frames[0].positions.LW, [0, 3]);
  assert.deepEqual(parsedAdversarial.frames[0].positions.RW, [4, 0]);
  assert.deepEqual(parsedAdversarial.frames[0].positions.LD, [0, 5]);
  assert.equal(parsedAdversarial.moves[0].kind, 'Skate');
  assert.equal(typeof parsedAdversarial.moves[0].kind, 'string');
  assert.equal(parsedAdversarial.moves[0].role, 'C');
  assert.deepEqual(parsedAdversarial.moves[0].path, [
    [10, 20],
    [30, 40],
  ]);
  assert.equal(parsedAdversarial.moves[1].kind, 'Skate');
  assert.equal(typeof parsedAdversarial.moves[1].kind, 'string');
  assert.equal(parsedAdversarial.moves[1].option, 1);
  assert.equal(parsedAdversarial.moves[1].role, 'C');
  assert.deepEqual(parsedAdversarial.moves[1].path, [[5, 6]]);

  // Legacy 6-field '#' header remains compatible with safe fallbacks
  const legacyWire = [
    '#legacy-breakout|Legacy Breakout|Breakout|5v5|LD retrieves rim|Reverse behind net',
    'O:1|Wall Outlet|Strong side open',
    'F:1|Retrieval|-80,-20|-50,-4;-58,-34;-34,26;-80,-20;-84,14',
    'M:1|P|1|LD|-80,-20>-58,-34',
  ].join('\n');

  const parsedLegacy = parsePlayWire(legacyWire);
  assert.equal(parsedLegacy.id, 'legacy-breakout');
  assert.equal(parsedLegacy.name, 'Legacy Breakout');
  assert.equal(parsedLegacy.category, 'Breakout');
  assert.equal(parsedLegacy.manpower, '5v5');
  assert.equal(parsedLegacy.trigger, 'LD retrieves rim');
  assert.equal(parsedLegacy.fallback, 'Reverse behind net');
  assert.equal(parsedLegacy.minAgeTier, 'u11');
  assert.equal(parsedLegacy.lessonSummary, '');
  assert.equal(parsedLegacy.options.length, 1);
  assert.equal(parsedLegacy.frames.length, 1);
  assert.equal(parsedLegacy.moves.length, 1);
  assert.equal(parsedLegacy.moves[0].kind, 'Pass');
  assert.equal(parsedLegacy.moves[0].role, 'LD');
});

test('buildEuhBrainExports emits exact 200x85 ft schema and whistle-only coaching invariants', () => {
  const exports = buildEuhBrainExports(
    SIGNATURE_HBHL_PLAYS,
    SIGNATURE_HBHL_PLAYS[0],
    HBHL_CLUBS[0],
    AGE_COACHING_TIERS.u11,
    {
      gravityFt: 32,
      puckFriction: 1.5,
      puckDrag: 0.0025,
      edgeGrip: 8.5,
      wallRestitution: 0.72,
      reactionMs: 230,
    }
  );
  assert.equal(exports.aaronPlaysJson.schemaVersion, 1);
  assert.equal(exports.aaronPlaysJson.units, 'feet');
  assert.equal(exports.aaronPlaysJson.orientation, 'own net left, attacking right');
  assert.equal(exports.aaronPlaysJson.rink.halfLength, 100);
  assert.equal(exports.aaronPlaysJson.rink.halfWidth, 42.5);
  assert.equal(exports.coachPlanJson.liveAtChange, false);
  assert.equal(exports.physicsDialsJson.tickHz, 60);
  assert.equal(exports.labPlayJson.playId, 'the-office');
});

test('Smart pass [F] increments Teamwork IQ, switches receiver, and one-timer beats repeat solo glitch shot', () => {
  const hockey = GAME_TEMPLATES[0];
  const sim = createPhysicsSimState(hockey, 'playing');
  const passer = sim.actors.find((a) => a.isPlayer)!;
  passer.x = 4;
  passer.z = -3;
  sim.ball.x = passer.x + 0.5;
  sim.ball.z = passer.z;
  sim.ball.carrierId = passer.id;

  // Trigger smart pass [F]
  stepPhysicsSim(sim, 1 / 60, { ...IDLE_INPUT, passPressed: true });
  assert.ok(sim.teamworkIQ >= 20, `Expected Teamwork IQ boost after pass, got ${sim.teamworkIQ}`);
  assert.equal(sim.passStreak, 1);
  const receiver = sim.actors.find((a) => a.isPlayer)!;
  assert.notEqual(receiver.id, passer.id, 'Player control should auto-switch to pass receiver');

  // Immediate Royal Road one-timer shot by receiver rewards Teamwork IQ
  const iqBeforeShot = sim.teamworkIQ;
  sim.ball.x = receiver.x + 0.4;
  sim.ball.z = receiver.z;
  sim.ball.carrierId = receiver.id;
  stepPhysicsSim(sim, 1 / 60, { ...IDLE_INPUT, actionJustReleased: true });
  assert.ok(sim.teamworkIQ > iqBeforeShot, 'Royal Road one-timer should reward extra Teamwork IQ');

  // Now simulate two solo shots from the exact same spot (>3.5s after pass) -> anti-glitch goalie adaptation!
  sim.elapsed += 5.0;
  sim.lastPassTime = -10;
  sim.ball.x = receiver.x + 0.4;
  sim.ball.z = receiver.z;
  sim.ball.carrierId = receiver.id;
  stepPhysicsSim(sim, 1 / 60, { ...IDLE_INPUT, actionJustReleased: true });
  assert.equal(sim.glitchBlocksCount, 0);

  sim.ball.x = receiver.x + 0.4;
  sim.ball.z = receiver.z;
  sim.ball.carrierId = receiver.id;
  stepPhysicsSim(sim, 1 / 60, { ...IDLE_INPUT, actionJustReleased: true });
  assert.equal(sim.glitchBlocksCount, 1, 'Repeating same solo shot spot should trigger anti-glitch goalie adaptation');
  assert.ok(sim.glitchDefenseBoostActive > 0, 'Goalie should gain anti-glitch memory read boost');
});

test('Cinema world transfer atmosphere helper handles all world archetypes cleanly', () => {
  for (const w of WORLD_ARCHETYPES) {
    const atmo = computeTransferredWorldAtmosphere(w);
    assert.ok(atmo.skyColor.startsWith('#'));
    assert.ok(atmo.fogDensity > 0 && atmo.fogDensity < 0.02);
    assert.ok(atmo.sunIntensity > 0.5);
  }
});

import {
  forkParallelFutures,
  IDLE_AI_INPUT,
  restoreSimSnapshot,
  TimelineRecorder,
} from './timeTravelRuntime';

test('60Hz hoisted AI intent preserves bit-identical Mulberry32 deterministic snapshot replay and 12-branch forks', () => {
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const recorder = new TimelineRecorder();
  const snap = recorder.seedWithLiveBurst(
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u14',
    2.5
  );

  const simA = createPhysicsSimState(hockey, 'playing');
  const simB = createPhysicsSimState(hockey, 'playing');
  simA.aiDemoMode = true;
  simB.aiDemoMode = true;
  restoreSimSnapshot(simA, snap);
  restoreSimSnapshot(simB, snap);

  for (let t = 0; t < 180; t++) {
    stepPhysicsSim(simA, 1 / 60, IDLE_AI_INPUT, 1.0);
    stepPhysicsSim(simB, 1 / 60, IDLE_AI_INPUT, 1.0);
  }

  assert.equal(simA.rngState, simB.rngState, 'Mulberry32 rngState must be bit-identical');
  assert.equal(simA.elapsed, simB.elapsed);
  assert.deepEqual(simA.stats, simB.stats);
  assert.equal(simA.ball.x, simB.ball.x);
  assert.equal(simA.ball.z, simB.ball.z);
  assert.equal(simA.ball.vx, simB.ball.vx);
  assert.equal(simA.ball.vz, simB.ball.vz);
  assert.equal(simA.ball.carrierId, simB.ball.carrierId);
  assert.equal(simA.actors.length, simB.actors.length);
  for (let i = 0; i < simA.actors.length; i++) {
    assert.equal(simA.actors[i].x, simB.actors[i].x);
    assert.equal(simA.actors[i].z, simB.actors[i].z);
    assert.equal(simA.actors[i].vx, simB.actors[i].vx);
    assert.equal(simA.actors[i].vz, simB.actors[i].vz);
    assert.equal(simA.actors[i].heading, simB.actors[i].heading);
    assert.equal(simA.actors[i].stamina, simB.actors[i].stamina);
  }

  const originIdx = recorder.getMeta().currentIndex;
  const forkA = forkParallelFutures(snap, originIdx, hockey, DEFAULT_TRAINED_POLICY, 'u14', 2.0);
  const forkB = forkParallelFutures(snap, originIdx, hockey, DEFAULT_TRAINED_POLICY, 'u14', 2.0);

  assert.equal(forkA.recommendedId, forkB.recommendedId);
  assert.equal(forkA.branches.length, 12);
  for (let i = 0; i < forkA.branches.length; i++) {
    assert.equal(forkA.branches[i].id, forkB.branches[i].id);
    assert.equal(forkA.branches[i].fitnessScore, forkB.branches[i].fitnessScore);
    assert.deepEqual(forkA.branches[i].outcome, forkB.branches[i].outcome);
    assert.deepEqual(forkA.branches[i].ballPath, forkB.branches[i].ballPath);
  }
});

test('Zero-allocation SDF preserves puck anti-tunneling on corners and exported arenaSignedDistance parity', () => {
  const hockey = GAME_TEMPLATES[0];
  const halfL = hockey.arena.length * 0.5;
  const halfW = hockey.arena.width * 0.5;
  const cornerR = hockey.arena.cornerRadius;

  // Verify exported arenaSignedDistance contract (inside, wall, corner)
  const centerSdf = arenaSignedDistance(0, 0, halfL, halfW, cornerR);
  assert.ok(centerSdf.dist < 0, 'Center of arena must have negative SDF');
  const wallSdf = arenaSignedDistance(halfL + 1, 0, halfL, halfW, cornerR);
  assert.ok(Math.abs(wallSdf.dist - 1) < 1e-6);
  assert.equal(wallSdf.nx, 1);
  assert.equal(wallSdf.nz, 0);
  const cornerSdf = arenaSignedDistance(halfL, halfW, halfL, halfW, cornerR);
  assert.ok(cornerSdf.dist > 0);
  assert.ok(Math.abs(Math.hypot(cornerSdf.nx, cornerSdf.nz) - 1) < 1e-6);

  // Fire a 198 km/h diagonal slapshot straight into the rounded corner boards
  const sim = createPhysicsSimState(hockey, 'playing');
  for (const a of sim.actors) {
    a.x = -18;
    a.z = -8;
  }
  sim.ball.x = halfL - 5;
  sim.ball.z = halfW - 5;
  sim.ball.vx = 42;
  sim.ball.vz = 36;
  sim.ball.carrierId = null;

  for (let i = 0; i < 30; i++) {
    stepPhysicsSim(sim, 1 / 60, IDLE_INPUT);
    const sdf = arenaSignedDistance(sim.ball.x, sim.ball.z, halfL, halfW, cornerR);
    assert.ok(
      Number.isFinite(sim.ball.x) && Number.isFinite(sim.ball.z),
      'Ball coordinates must remain finite'
    );
    assert.ok(
      sdf.dist <= 0.05,
      `High-speed puck tunneled through corner boards on tick ${i}! dist=${sdf.dist}`
    );
  }
});

test('60Hz AI intent preserves anti-cheat parity and allocation-free prop collisions across templates', () => {
  const hockey = GAME_TEMPLATES[0];
  const fairAudit = auditAiPolicyInSim(hockey, DEFAULT_TRAINED_POLICY, DEFAULT_ANTI_CHEAT_RULES, 90);
  assert.equal(fairAudit.disqualified, false, 'Certified fair-play policy must pass audit');
  assert.ok(fairAudit.fairPlayScore >= 90, `Expected >= 90 fair-play score, got ${fairAudit.fairPlayScore}`);

  const illegalPolicy = {
    ...DEFAULT_TRAINED_POLICY,
    reactionDelayMs: 25,
    physicsParityLocked: false,
    creaseClearance: 0.4,
  };
  const cheatAudit = auditAiPolicyInSim(hockey, illegalPolicy, DEFAULT_ANTI_CHEAT_RULES, 90);
  assert.equal(cheatAudit.disqualified, true, 'Illegal policy must remain disqualified after 60Hz AI hoisting');
  const violationKinds = new Set(cheatAudit.violations.map((v) => v.kind));
  assert.ok(violationKinds.has('PHYSICS_PARITY_BREACH'));
  assert.ok(violationKinds.has('SUPERHUMAN_REFLEX'));
  assert.ok(violationKinds.has('GOAL_CAMP'));

  // Simulate templates with spinners, bumpers, boost pads, and ramps in aiDemoMode
  for (const tmpl of GAME_TEMPLATES) {
    const sim = createPhysicsSimState(tmpl, 'playing');
    sim.aiDemoMode = true;
    for (let t = 0; t < 90; t++) {
      stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);
    }
    for (const actor of sim.actors) {
      assert.ok(
        Number.isFinite(actor.x) && Number.isFinite(actor.z) && Number.isFinite(actor.vx) && Number.isFinite(actor.vz),
        `Actor ${actor.id} in ${tmpl.id} must remain finite`
      );
    }
    if (sim.ball.active) {
      assert.ok(
        Number.isFinite(sim.ball.x) && Number.isFinite(sim.ball.z),
        `Ball in ${tmpl.id} must remain finite`
      );
    }
  }
});

test('runDeterministicAntiCheatSweep explicitly resolves all GAME_TEMPLATES, HBHL clubs, and supported ECS cartridges with auditedTemplateId', () => {
  // 1. All five GAME_TEMPLATES IDs and names resolve explicitly and pass
  for (const tmpl of GAME_TEMPLATES) {
    for (const identifier of [tmpl.id, tmpl.name, `  ${tmpl.id.toUpperCase()}  `]) {
      const report = runDeterministicAntiCheatSweep({
        cartridgeOrClub: identifier,
        ruleFence: 'standard',
        ageTier: 'U14',
        iceGlideRetention: 0.985,
        hiddenAssistPct: 0,
      });
      assert.equal(
        report.passed,
        true,
        `Expected ${identifier} to pass sweep, got: ${report.summary}`
      );
      assert.equal(report.deterministicVerified, true);
      assert.equal(report.ticksSimulated, 90);
      assert.equal(report.auditedTemplateId, tmpl.id);
      assert.equal(report.violations.length, 0);
      assert.ok(
        report.summary.includes(tmpl.id),
        `Expected PASS summary to include audited template ID "${tmpl.id}": ${report.summary}`
      );
    }
  }

  // 2. All HBHL_CLUBS identifiers and Game Studio HBHL presets resolve to pro_ice_hockey
  for (const club of HBHL_CLUBS) {
    for (const clubInput of [
      club.abbr,
      club.name,
      `${club.abbr} · ${club.name} U14`,
    ]) {
      const report = runDeterministicAntiCheatSweep({
        cartridgeOrClub: clubInput,
        ruleFence: 'hbhl_sim',
        ageTier: 'U14',
        iceGlideRetention: 0.985,
        hiddenAssistPct: 0,
      });
      assert.equal(
        report.passed,
        true,
        `Expected HBHL club "${clubInput}" to pass sweep, got: ${report.summary}`
      );
      assert.equal(report.auditedTemplateId, 'pro_ice_hockey');
      assert.ok(report.summary.includes('pro_ice_hockey'));
    }
  }

  for (const { studioClub, ageTier, iceGlideRetention } of [
    { studioClub: 'BSM · Barnstormers U14', ageTier: 'U10' as const, iceGlideRetention: 0.985 },
    { studioClub: 'BSM · Barnstormers U14', ageTier: 'U14' as const, iceGlideRetention: 0.985 },
    { studioClub: 'HBH · Harbour Huskies U16', ageTier: 'U18' as const, iceGlideRetention: 0.975 },
  ]) {
    const report = runDeterministicAntiCheatSweep({
      cartridgeOrClub: studioClub,
      ruleFence: 'hbhl_sim',
      ageTier,
      iceGlideRetention,
      hiddenAssistPct: 0,
    });
    assert.equal(
      report.passed,
      true,
      `Expected ${studioClub} (${ageTier}) to pass sweep, got: ${report.summary}`
    );
    assert.equal(report.auditedTemplateId, 'pro_ice_hockey');
    assert.ok(report.summary.includes('pro_ice_hockey'));
  }

  // 3. Supported ECS cartridges map explicitly to their matching physics templates
  const supportedEcsCases: Array<{ input: string; expectedTemplateId: string }> = [
    { input: 'ECS · Starfighter Canyon Run', expectedTemplateId: 'orbital_core_rush' },
    { input: 'nebula_viper_6dof', expectedTemplateId: 'orbital_core_rush' },
    { input: 'Nebula Viper 6DoF', expectedTemplateId: 'orbital_core_rush' },
    { input: 'canyon_hover_raid', expectedTemplateId: 'orbital_core_rush' },
    { input: 'Redline Canyon Raid', expectedTemplateId: 'orbital_core_rush' },
    { input: 'ECS · Iron Timber Mech Arena', expectedTemplateId: 'sumo_knockout' },
    { input: 'iron_crypt_tactics', expectedTemplateId: 'sumo_knockout' },
    { input: 'Iron Crypt Mechs', expectedTemplateId: 'sumo_knockout' },
  ];
  for (const { input, expectedTemplateId } of supportedEcsCases) {
    const report = runDeterministicAntiCheatSweep({
      cartridgeOrClub: input,
      ruleFence: 'pure_beef',
      ageTier: 'U14',
      iceGlideRetention: 0.985,
      hiddenAssistPct: 0,
    });
    assert.equal(
      report.passed,
      true,
      `Expected ECS cartridge "${input}" to pass sweep, got: ${report.summary}`
    );
    assert.equal(report.auditedTemplateId, expectedTemplateId);
    assert.ok(report.summary.includes(expectedTemplateId));
  }
});

test('runDeterministicAntiCheatSweep rejects skyspire_ruins, unknown/empty cartridges, and invalid ageTier with 0 ticks', () => {
  // Unsupported / unknown / empty / whitespace cartridges fail closed with UNSUPPORTED_TEMPLATE
  const unsupportedInputs = [
    'skyspire_ruins',
    'Skyspire Ruins',
    'ECS · Skyspire Ruins',
    'unknown_cartridge_v99',
    'mystery_platformer',
    '',
    '   ',
    '\t\n',
  ];
  for (const badCartridge of unsupportedInputs) {
    const report = runDeterministicAntiCheatSweep({
      cartridgeOrClub: badCartridge,
      ruleFence: 'pure_beef',
      ageTier: 'U14',
      iceGlideRetention: 0.985,
      hiddenAssistPct: 0,
      simTicks: 90,
    });
    assert.equal(report.passed, false, `Expected "${badCartridge}" to fail`);
    assert.equal(report.deterministicVerified, false);
    assert.equal(report.ticksSimulated, 0);
    assert.equal(report.fairPlayScore, 0);
    assert.equal(report.skillScore, 0);
    assert.equal(report.auditedTemplateId, undefined);
    assert.equal(report.violations.length, 1);
    assert.equal(report.violations[0].kind, 'UNSUPPORTED_TEMPLATE');
    assert.equal(report.violations[0].severity, 'rejected');
  }

  // Invalid ageTier values fail closed with INVALID_AGE_TIER instead of silently falling through to U14
  const invalidTiers = ['U8', 'U11', 'U12', 'U16', 'PRO', '', '   ', 'toString'];
  for (const badTier of invalidTiers) {
    const report = runDeterministicAntiCheatSweep({
      cartridgeOrClub: 'BSM · Barnstormers U14',
      ruleFence: 'hbhl_sim',
      ageTier: badTier as 'U10' | 'U14' | 'U18',
      iceGlideRetention: 0.985,
      hiddenAssistPct: 0,
      simTicks: 90,
    });
    assert.equal(report.passed, false, `Expected invalid ageTier "${badTier}" to fail`);
    assert.equal(report.deterministicVerified, false);
    assert.equal(report.ticksSimulated, 0);
    assert.equal(report.fairPlayScore, 0);
    assert.equal(report.skillScore, 0);
    assert.equal(report.auditedTemplateId, 'pro_ice_hockey');
    assert.equal(report.violations.length, 1);
    assert.equal(report.violations[0].kind, 'INVALID_AGE_TIER');
    assert.equal(report.violations[0].severity, 'rejected');
  }

  // Combined invalid template + invalid ageTier reports both rejected violations
  const bothInvalid = runDeterministicAntiCheatSweep({
    cartridgeOrClub: 'skyspire_ruins',
    ruleFence: 'pure_beef',
    ageTier: 'U99' as 'U10' | 'U14' | 'U18',
    iceGlideRetention: 0.985,
    hiddenAssistPct: 0,
  });
  assert.equal(bothInvalid.passed, false);
  assert.equal(bothInvalid.ticksSimulated, 0);
  assert.equal(bothInvalid.auditedTemplateId, undefined);
  assert.deepEqual(
    bothInvalid.violations.map((v) => ({ kind: v.kind, severity: v.severity })),
    [
      { kind: 'UNSUPPORTED_TEMPLATE', severity: 'rejected' },
      { kind: 'INVALID_AGE_TIER', severity: 'rejected' },
    ]
  );
});
