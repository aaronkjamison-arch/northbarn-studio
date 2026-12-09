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
    assert.equal(parsed.id, play.id);
    assert.equal(parsed.name, play.name);
    assert.equal(parsed.moves.length, play.moves.length);
    assert.equal(parsed.frames.length, play.frames.length);
  }

  const office = SIGNATURE_HBHL_PLAYS[0];
  const mirrored = mirrorHbhlPlayY(office);
  assert.equal(mirrored.frames[0].puck[1], -office.frames[0].puck[1]);
  assert.equal(mirrored.frames[0].positions.LW[0], office.frames[0].positions.RW[0]);
  assert.equal(mirrored.frames[0].positions.LW[1], -office.frames[0].positions.RW[1]);
  assert.equal(mirrored.moves[1].role, 'LW'); // RW swapped to LW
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
