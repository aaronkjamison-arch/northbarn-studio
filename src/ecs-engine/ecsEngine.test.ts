import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import type { SemanticGenome } from '../engine/semanticGenome';
import {
  buildEcsArchetypeGroup,
  buildEcsEnvironmentGroup,
  createEcsArchetypeAssetCache,
  disposeEcsObject3D,
  getEcsArchetypeCacheKey,
  getRadialContactShadowTexture,
} from './ecsBuilders3D';
import {
  computeEcsTokenEconomy,
  ECS_GAME_CARTRIDGES,
  encodeEcsWire,
  parseEcsWire,
  parseEcsWireStrict,
  sanitizeEcsGenome,
  type EcsWorldConfig,
} from './ecsWire';
import {
  auditEcsWorldPlayability,
  createEcsSimState,
  getPlayerEntity,
  IDLE_ECS_INPUT,
  MAX_ACTIVE_PROJECTILES,
  rebuildEcsRuleIndex,
  stepEcsSim,
} from './ecsSim';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '..', '..');

test('ECS-Wire round-trips all 4 multi-genre cartridges (Space 6DoF, 3D Platformer, Dungeon, Hover-Raid) cleanly', () => {
  assert.equal(ECS_GAME_CARTRIDGES.length, 4);
  for (const cart of ECS_GAME_CARTRIDGES) {
    const wire = encodeEcsWire(cart);
    const parsed = parseEcsWire(wire, cart.name);
    assert.equal(parsed.name, cart.name);
    assert.equal(parsed.world.spaceType, cart.world.spaceType);
    assert.equal(parsed.archetypes.length, cart.archetypes.length);
    assert.equal(parsed.rules.length, cart.rules.length);

    const econ = computeEcsTokenEconomy(cart);
    assert.ok(econ.wireTokens > 80 && econ.wireTokens < 750);
    assert.ok(econ.compressionRatio >= 25);
  }
});

test('All 4 multi-genre ECS cartridges pass the 3-second headless survival & zero-NaN playability audit', () => {
  for (const cart of ECS_GAME_CARTRIDGES) {
    const audit = auditEcsWorldPlayability(cart);
    assert.equal(
      audit.status,
      'PASS',
      `${cart.name} failed playability audit: ${audit.notes.join('; ')}`
    );
    assert.equal(audit.survivedOpening3s, true);
    assert.equal(audit.nanCount, 0);
    assert.ok(audit.entityCount >= 4);
  }
});

test('6DoF Space Dogfighter fires plasma bolts and ON_COLLIDE + ON_DESTROY behavior rules award score', () => {
  const space = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const sim = createEcsSimState(space, 'playing');
  const player = getPlayerEntity(sim)!;
  assert.ok(player);

  // Place an enemy drone directly in front of player's nose for deterministic blaster test
  const drone = sim.entities.find((e) => e.team === 'enemy')!;
  player.yaw = 0;
  player.pitch = 0;
  drone.x = player.x + 8;
  drone.y = player.y;
  drone.z = player.z;
  drone.vx = 0;
  drone.vz = 0;
  drone.hp = 20;

  for (let i = 0; i < 45; i++) {
    stepEcsSim(sim, 1 / 60, {
      ...IDLE_ECS_INPUT,
      jumpOrFireHeld: true,
    });
  }

  assert.ok(sim.score >= 100, `Expected score >= 100 from ON_DESTROY rule, got ${sim.score}`);
  assert.ok(sim.totalRuleFires >= 2, 'Expected ON_COLLIDE and ON_DESTROY rules to fire');
});

test('3D Sky-Island Platformer enforces landing, coyote jump takeoff, and variable jump cut', () => {
  const plat = structuredClone(ECS_GAME_CARTRIDGES[1]);
  const sim = createEcsSimState(plat, 'playing');

  // Settle onto starting island
  for (let i = 0; i < 30; i++) {
    stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  }
  const hero = getPlayerEntity(sim)!;
  assert.equal(hero.grounded, true, 'Hero should land flush on starting sky island');

  // Press jump edge
  stepEcsSim(sim, 1 / 60, {
    ...IDLE_ECS_INPUT,
    jumpOrFireHeld: true,
    jumpOrFireJustPressed: true,
  });
  assert.ok(hero.vy > 8, 'Jump should impart crisp upward velocity');
  assert.equal(hero.grounded, false);

  const vyBeforeCut = hero.vy;
  stepEcsSim(sim, 1 / 60, {
    ...IDLE_ECS_INPUT,
    jumpOrFireJustReleased: true,
  });
  assert.ok(hero.vy < vyBeforeCut * 0.6, 'Early jump release should cut upward velocity');
});

test('Spatial hash broadphase detects large-radius multi-cell collisions and preserves deterministic (i, j) order', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const asteroidArch = genome.archetypes.find((a) => a.id === 'iron_asteroid')!;
  asteroidArch.radius = 8.0; // spans multiple 6m spatial hash cells

  const simA = createEcsSimState(genome, 'playing');
  const simB = createEcsSimState(structuredClone(genome), 'playing');

  for (const sim of [simA, simB]) {
    const player = getPlayerEntity(sim)!;
    const asteroid = sim.entities.find((e) => e.archetypeId === 'iron_asteroid')!;
    // Place asteroid center at (0, 4, 0) and player near its outer edge at x = 8.5 (different XZ cell)
    asteroid.x = 0;
    asteroid.y = 4;
    asteroid.z = 0;
    asteroid.radius = 8.0;
    player.x = 8.5;
    player.y = 4;
    player.z = 0;
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.invulnTimer = 0;
  }

  stepEcsSim(simA, 1 / 60, IDLE_ECS_INPUT);
  stepEcsSim(simB, 1 / 60, IDLE_ECS_INPUT);

  const pA = getPlayerEntity(simA)!;
  const pB = getPlayerEntity(simB)!;
  // Solid separation must have pushed player outward beyond asteroid.radius + player.radius
  assert.ok(
    pA.x > 8.9,
    `Expected large-radius multi-cell solid separation to push player outward, got x=${pA.x}`
  );
  // Strict determinism across identical runs
  assert.equal(pA.x, pB.x);
  assert.equal(pA.y, pB.y);
  assert.equal(pA.z, pB.z);
  assert.equal(simA.rngState, simB.rngState);
  assert.equal(simA.score, simB.score);
  assert.equal(simA.totalRuleFires, simB.totalRuleFires);
});

test('Precomputed rule index preserves original rule order across specific tags, any wildcards, and ON_TIMER rules', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[2]);
  const playerArchId = genome.archetypes.find((a) => a.team === 'player')!.id;
  // Clear existing rules and install order-sensitive SCORE rules (combo multiplier makes order observable)
  genome.rules = [
    {
      id: 'r_any_first',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'any',
      targetTag: 'enemy',
      effect: 'SCORE',
      amount: 100, // combo 1 -> +100, combo becomes 2
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_team_second',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'player',
      targetTag: 'enemy',
      effect: 'SCORE',
      amount: 200, // combo 2 -> +Math.round(200 * 1.15) = +230, combo becomes 3
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_arch_third',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: playerArchId,
      targetTag: 'enemy',
      effect: 'SCORE',
      amount: 400, // combo 3 -> +Math.round(400 * 1.30) = +520, combo becomes 4
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_timer_a',
      enabled: true,
      trigger: 'ON_TIMER',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 1.0,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_timer_b',
      enabled: true,
      trigger: 'ON_TIMER',
      subjectTag: 'any',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 1.5,
      spawnArchetypeId: 'none',
    },
  ];

  const sim = createEcsSimState(genome, 'playing');
  const player = getPlayerEntity(sim)!;
  const enemy = sim.entities.find((e) => e.team === 'enemy')!;
  // Isolate a single player-enemy collision
  sim.entities = [player, enemy];
  player.x = 0;
  player.y = 0;
  player.z = 0;
  enemy.x = 0.2;
  enemy.y = 0;
  enemy.z = 0;

  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  // 100 (combo 1) + 230 (combo 2) + 520 (combo 3) = 850; any other order produces a different total!
  assert.equal(sim.score, 850, `Expected combo-ordered score 850, got ${sim.score}`);
  assert.equal(sim.ruleFireCounts['r_any_first'], 1);
  assert.equal(sim.ruleFireCounts['r_team_second'], 1);
  assert.equal(sim.ruleFireCounts['r_arch_third'], 1);

  // Move enemy far away and step 2.6s so ON_TIMER rules fire
  enemy.x = 25;
  enemy.z = 25;
  const scoreBeforeTimer = sim.score;
  for (let i = 0; i < 55; i++) {
    stepEcsSim(sim, 0.05, IDLE_ECS_INPUT);
  }
  assert.ok(sim.ruleFireCounts['r_timer_a'] >= 1, 'Expected r_timer_a to fire');
  assert.ok(sim.ruleFireCounts['r_timer_b'] >= 1, 'Expected r_timer_b to fire');
  assert.ok(sim.score > scoreBeforeTimer, 'Expected ON_TIMER SCORE rules to increase score');
});

test('fireWeaponProjectile caps active projectiles/hazards at MAX_ACTIVE_PROJECTILES', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const playerArch = genome.archetypes.find((a) => a.team === 'player')!;
  playerArch.weapon = 'spread_pulse';
  playerArch.fireCooldown = 0.01;

  const sim = createEcsSimState(genome, 'playing');
  const player = getPlayerEntity(sim)!;
  // Keep only player so projectiles never collide and stay alive until TTL
  sim.entities = [player];

  for (let i = 0; i < 45; i++) {
    player.weaponCooldown = 0;
    stepEcsSim(sim, 1 / 60, {
      ...IDLE_ECS_INPUT,
      jumpOrFireHeld: true,
    });
    const activeProj = sim.entities.filter(
      (e) => (e.team === 'projectile' || e.team === 'hazard') && e.hp > 0 && e.koTimer <= 0
    ).length;
    assert.ok(
      activeProj <= MAX_ACTIVE_PROJECTILES,
      `Active projectiles (${activeProj}) exceeded MAX_ACTIVE_PROJECTILES (${MAX_ACTIVE_PROJECTILES})`
    );
  }

  const finalProj = sim.entities.filter(
    (e) => e.team === 'projectile' || e.team === 'hazard'
  ).length;
  assert.equal(finalProj, MAX_ACTIVE_PROJECTILES);
});

test('rebuildEcsRuleIndex updates cached rule lookup after live genome hot-patch', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[2]);
  genome.rules = [
    {
      id: 'r_hotpatch_timer',
      enabled: false,
      trigger: 'ON_TIMER',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 1.0,
      spawnArchetypeId: 'none',
    },
  ];

  const sim = createEcsSimState(genome, 'playing');
  assert.equal(sim.ruleIndex.onTimerRules.length, 0);

  // Step 3s while disabled -> should not fire
  for (let i = 0; i < 60; i++) {
    stepEcsSim(sim, 0.05, IDLE_ECS_INPUT);
  }
  assert.equal(sim.score, 0);

  // Hot-patch genome enabling the rule and rebuild the cached index
  sim.genome = {
    ...sim.genome,
    rules: sim.genome.rules.map((r) => ({ ...r, enabled: true })),
  };
  rebuildEcsRuleIndex(sim);
  assert.equal(sim.ruleIndex.onTimerRules.length, 1);

  for (let i = 0; i < 60; i++) {
    stepEcsSim(sim, 0.05, IDLE_ECS_INPUT);
  }
  assert.equal(sim.ruleFireCounts['r_hotpatch_timer'], 3);
  assert.ok(sim.score >= 3, `Expected hot-patched rule to award >= 3 score, got ${sim.score}`);
});

test('auditEcsWorldPlayability caches by EcsGameGenome reference, supports bypassCache, and App/Viewport avoid duplicate switch audits', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const first = auditEcsWorldPlayability(genome);
  const second = auditEcsWorldPlayability(genome);
  assert.equal(first, second, 'Repeated audit on same EcsGameGenome reference must return cached result');

  const cloned = structuredClone(genome);
  const clonedAudit = auditEcsWorldPlayability(cloned);
  assert.notEqual(clonedAudit, first, 'Distinct EcsGameGenome object must compute its own audit');
  assert.deepEqual(clonedAudit, first, 'Cloned genome must produce identical audit output');

  const manualAudit = auditEcsWorldPlayability(genome, { bypassCache: true });
  assert.notEqual(manualAudit, first, 'Manual bypassCache audit must recompute a fresh result object');
  assert.deepEqual(manualAudit, first);

  // Verify App.tsx and EcsGraphViewport.tsx deduplication & hot-patch wiring (Windows-safe paths)
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'App.tsx'), 'utf8');
  const viewportSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'EcsGraphViewport.tsx'),
    'utf8'
  );

  const onReplaceMatch = appSrc.match(/onReplaceEcsGenome=\{\(next\)\s*=>\s*\{[\s\S]*?\}\}/);
  assert.ok(onReplaceMatch, 'Expected onReplaceEcsGenome handler in src/App.tsx');
  assert.ok(
    !onReplaceMatch[0].includes('auditEcsWorldPlayability'),
    'onReplaceEcsGenome must not run a redundant synchronous auditEcsWorldPlayability call'
  );

  const launchMatch = appSrc.match(/const handleLaunchGameStudioEngine = useCallback\([\s\S]*?\n  \);/);
  assert.ok(launchMatch, 'Expected handleLaunchGameStudioEngine in src/App.tsx');
  assert.ok(
    !launchMatch[0].includes('auditEcsWorldPlayability'),
    'handleLaunchGameStudioEngine must not run a redundant synchronous auditEcsWorldPlayability call'
  );

  assert.match(
    viewportSrc,
    /rebuildEcsRuleIndex\(simRef\.current\)/,
    'EcsGraphViewport must rebuild the cached rule index when hot-patching simRef.current.genome'
  );
  assert.match(
    viewportSrc,
    /auditEcsWorldPlayability\(genomeRef\.current,\s*\{\s*bypassCache:\s*true\s*,?\s*\}\)/,
    'Manual runPlayabilityAudit in EcsGraphViewport must bypass the WeakMap cache'
  );
});

test('ON_TIMER rules fire independently at configured rule.amount intervals (>= 0.5s clamp) without N-squared broadcast', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[2]);
  genome.rules = [
    {
      id: 'r_fast',
      enabled: true,
      trigger: 'ON_TIMER',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 0.2, // clamped to 0.5s
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_slow',
      enabled: true,
      trigger: 'ON_TIMER',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 1.5,
      spawnArchetypeId: 'none',
    },
  ];

  const sim = createEcsSimState(genome, 'playing');
  const player = getPlayerEntity(sim)!;
  sim.entities = [player];

  // Step 1.0s (20 ticks x 0.05s): r_fast (0.5s) fires twice, r_slow (1.5s) fires 0 times
  for (let i = 0; i < 20; i++) {
    stepEcsSim(sim, 0.05, IDLE_ECS_INPUT);
  }
  assert.equal(sim.ruleFireCounts['r_fast'], 2, 'r_fast should fire twice at 0.5s clamp in 1.0s');
  assert.equal(sim.ruleFireCounts['r_slow'], 0, 'r_slow must not fire when r_fast expires');

  // Step another 1.0s (2.0s total): r_fast fires 4 times total, r_slow fires 1 time total
  for (let i = 0; i < 20; i++) {
    stepEcsSim(sim, 0.05, IDLE_ECS_INPUT);
  }
  assert.equal(sim.ruleFireCounts['r_fast'], 4, 'r_fast should fire 4 times in 2.0s');
  assert.equal(sim.ruleFireCounts['r_slow'], 1, 'r_slow should fire once in 2.0s');
});

test('Null-prototype tracking maps allow Object.prototype rule IDs like toString and constructor to fire cleanly', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[2]);
  genome.rules = [
    {
      id: 'toString',
      enabled: true,
      trigger: 'ON_TIMER',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 1.0,
      spawnArchetypeId: 'none',
    },
    {
      id: 'constructor',
      enabled: true,
      trigger: 'ON_TIMER',
      subjectTag: 'any',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 1.5,
      spawnArchetypeId: 'none',
    },
  ];

  const sim = createEcsSimState(genome, 'playing');
  assert.equal(Object.getPrototypeOf(sim.timerRuleAccum), null);
  assert.equal(Object.getPrototypeOf(sim.ruleFireCounts), null);
  assert.equal(Object.getPrototypeOf(sim.spawnerTimers), null);

  const player = getPlayerEntity(sim)!;
  sim.entities = [player];

  for (let i = 0; i < 40; i++) {
    stepEcsSim(sim, 0.05, IDLE_ECS_INPUT); // 2.0s
  }

  assert.equal(typeof sim.timerRuleAccum['toString'], 'number');
  assert.equal(sim.ruleFireCounts['toString'], 2, 'toString timer rule should fire twice in 2.0s');
  assert.equal(sim.ruleFireCounts['constructor'], 1, 'constructor timer rule should fire once in 2.0s');
  assert.ok(sim.score >= 3);
});

test('ON_LOW_HP dispatches once when HP drops from >30% to <=30% while >0 and resets after healing >30%', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[2]);
  genome.rules = [
    {
      id: 'r_low_hp_score',
      enabled: true,
      trigger: 'ON_LOW_HP',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 75,
      spawnArchetypeId: 'none',
    },
  ];

  const sim = createEcsSimState(genome, 'playing');
  const player = getPlayerEntity(sim)!;
  sim.entities = [player];
  player.maxHp = 100;
  player.hp = 100;

  // Above 30% -> should not fire
  player.hp = 31;
  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(sim.ruleFireCounts['r_low_hp_score'], 0);
  assert.equal(player.lowHpTriggered, false);

  // Drop to exactly 30% -> fires once
  player.hp = 30;
  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(sim.ruleFireCounts['r_low_hp_score'], 1);
  assert.equal(player.lowHpTriggered, true);
  assert.equal(sim.score, 75);

  // Stay at <= 30% (even if damaged further while > 0) -> must not re-fire
  player.hp = 15;
  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(sim.ruleFireCounts['r_low_hp_score'], 1);

  // Heal above 30% -> resets flag without firing
  player.hp = 50;
  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(player.lowHpTriggered, false);
  assert.equal(sim.ruleFireCounts['r_low_hp_score'], 1);

  // Drop to <= 30% again -> fires a second time
  player.hp = 20;
  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(sim.ruleFireCounts['r_low_hp_score'], 2);
  assert.equal(player.lowHpTriggered, true);

  // Heal above 30% then drop straight to 0 -> must NOT fire ON_LOW_HP
  player.hp = 80;
  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(player.lowHpTriggered, false);
  player.hp = 0;
  stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(sim.ruleFireCounts['r_low_hp_score'], 2);
  assert.equal(sim.phase, 'gameover');
  assert.equal(sim.outcome, 'defeat');
});

test('Zero-speed patrol_sweeper AI actor zeroes velocity and has zero position drift', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[1]);
  const sweeperArch = genome.archetypes.find((a) => a.aiBrain === 'patrol_sweeper')!;
  assert.ok(sweeperArch, 'Expected patrol_sweeper archetype in skyspire_ruins');
  sweeperArch.speed = 0;

  const sim = createEcsSimState(genome, 'playing');
  const sweeper = sim.entities.find((e) => e.archetypeId === sweeperArch.id)!;
  assert.ok(sweeper);
  const startX = sweeper.x;
  const startZ = sweeper.z;

  for (let i = 0; i < 60; i++) {
    stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT);
  }

  assert.equal(sweeper.vx, 0);
  assert.equal(sweeper.vz, 0);
  assert.equal(sweeper.x, startX);
  assert.equal(sweeper.z, startZ);
});

test('survive_timer awards victory at elapsed >= winTarget and at timeRemaining <= 0', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  genome.world.winRule = 'survive_timer';
  genome.world.winTarget = 10;
  genome.world.timeLimitSec = 60;
  genome.rules = [];

  const sim = createEcsSimState(genome, 'playing');
  const player = getPlayerEntity(sim)!;
  sim.entities = [player];

  // Step 9.5s (190 * 0.05s) -> still playing
  for (let i = 0; i < 190; i++) {
    stepEcsSim(sim, 0.05, IDLE_ECS_INPUT);
  }
  assert.equal(sim.phase, 'playing');
  assert.ok(sim.elapsed < 10);

  // Step remaining 0.5s -> reaches elapsed >= 10 while timeRemaining ~ 50 -> victory
  for (let i = 0; i < 10; i++) {
    stepEcsSim(sim, 0.05, IDLE_ECS_INPUT);
  }
  assert.equal(sim.phase, 'gameover');
  assert.equal(sim.outcome, 'victory');
  assert.ok(sim.timeRemaining > 45);

  // Also verify timeRemaining <= 0 still awards victory even when elapsed < winTarget
  const sim2 = createEcsSimState(structuredClone(genome), 'playing');
  const player2 = getPlayerEntity(sim2)!;
  sim2.entities = [player2];
  sim2.timeRemaining = 0.02;
  stepEcsSim(sim2, 0.05, IDLE_ECS_INPUT);
  assert.equal(sim2.phase, 'gameover');
  assert.equal(sim2.outcome, 'victory');
});

test('reach_goal awards victory on player/goal overlap without WIN_MATCH and preserves explicit WIN_MATCH bonus score', () => {
  // 1. Built-in reach_goal fallback with zero rules
  const fallbackGenome = structuredClone(ECS_GAME_CARTRIDGES[1]);
  fallbackGenome.world.winRule = 'reach_goal';
  fallbackGenome.rules = [];

  const simFallback = createEcsSimState(fallbackGenome, 'playing');
  const player1 = getPlayerEntity(simFallback)!;
  const goal1 = simFallback.entities.find((e) => e.team === 'goal')!;
  assert.ok(player1 && goal1);
  simFallback.entities = [player1, goal1];
  player1.x = goal1.x;
  player1.y = goal1.y;
  player1.z = goal1.z;
  player1.vx = 0;
  player1.vy = 0;
  player1.vz = 0;

  stepEcsSim(simFallback, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(simFallback.phase, 'gameover');
  assert.equal(simFallback.outcome, 'victory');

  // 2. Explicit ON_COLLIDE WIN_MATCH rule still runs first for custom bonus score
  const bonusGenome = structuredClone(ECS_GAME_CARTRIDGES[1]);
  bonusGenome.world.winRule = 'reach_goal';
  bonusGenome.rules = [
    {
      id: 'r_goal_bonus',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'player',
      targetTag: 'goal',
      effect: 'WIN_MATCH',
      amount: 750,
      spawnArchetypeId: 'none',
    },
  ];
  const simBonus = createEcsSimState(bonusGenome, 'playing');
  const player2 = getPlayerEntity(simBonus)!;
  const goal2 = simBonus.entities.find((e) => e.team === 'goal')!;
  simBonus.entities = [player2, goal2];
  player2.x = goal2.x;
  player2.y = goal2.y;
  player2.z = goal2.z;
  player2.vx = 0;
  player2.vy = 0;
  player2.vz = 0;

  stepEcsSim(simBonus, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(simBonus.phase, 'gameover');
  assert.equal(simBonus.outcome, 'victory');
  assert.equal(simBonus.score, 750);
  assert.equal(simBonus.ruleFireCounts['r_goal_bonus'], 1);
});

test('ON_COLLIDE DAMAGE resolves victims and consumes projectiles/hazards symmetrically in reversed tag orders', () => {
  // 1. Reversed enemy -> projectile damages enemy and consumes projectile
  const projGenome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  projGenome.rules = [
    {
      id: 'r_rev_proj',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'enemy',
      targetTag: 'projectile',
      effect: 'DAMAGE',
      amount: 25,
      spawnArchetypeId: 'none',
    },
  ];
  const simProj = createEcsSimState(projGenome, 'playing');
  const playerA = getPlayerEntity(simProj)!;
  const enemy = simProj.entities.find((e) => e.team === 'enemy')!;
  const projArch = projGenome.archetypes.find((a) => a.team === 'projectile')!;
  assert.ok(playerA && enemy && projArch);
  enemy.hp = 60;
  enemy.maxHp = 60;
  enemy.x = 12;
  enemy.y = 4;
  enemy.z = 0;
  enemy.vx = 0;
  enemy.vy = 0;
  enemy.vz = 0;
  const bolt = {
    ...enemy,
    uid: 9991,
    archetypeId: projArch.id,
    team: 'projectile' as const,
    x: 12,
    y: 4,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    hp: 10,
    maxHp: 10,
    ttl: 2.0,
    koTimer: 0,
    invulnTimer: 0,
  };
  simProj.entities = [playerA, enemy, bolt];

  stepEcsSim(simProj, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(enemy.hp, 35, 'enemy -> projectile DAMAGE must damage enemy');
  assert.equal(bolt.hp, 0, 'enemy -> projectile DAMAGE must consume projectile');
  assert.ok(!simProj.entities.includes(bolt), 'consumed projectile must be compacted out');

  // 2. Reversed hazard -> player damages player and consumes hazard
  const hazGenome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  hazGenome.rules = [
    {
      id: 'r_rev_haz',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'hazard',
      targetTag: 'player',
      effect: 'DAMAGE',
      amount: 20,
      spawnArchetypeId: 'none',
    },
  ];
  const simHaz = createEcsSimState(hazGenome, 'playing');
  const playerB = getPlayerEntity(simHaz)!;
  playerB.hp = 100;
  playerB.maxHp = 100;
  playerB.invulnTimer = 0;
  playerB.x = 0;
  playerB.y = 4;
  playerB.z = 0;
  playerB.vx = 0;
  playerB.vy = 0;
  playerB.vz = 0;
  const hazard = {
    ...playerB,
    uid: 9992,
    archetypeId: projArch.id,
    team: 'hazard' as const,
    x: 0,
    y: 4,
    z: 0,
    hp: 10,
    maxHp: 10,
    ttl: 2.0,
    koTimer: 0,
    invulnTimer: 0,
  };
  simHaz.entities = [playerB, hazard];

  stepEcsSim(simHaz, 1 / 60, IDLE_ECS_INPUT);
  assert.equal(playerB.hp, 80, 'hazard -> player DAMAGE must damage player');
  assert.equal(hazard.hp, 0, 'hazard -> player DAMAGE must consume hazard');
  assert.ok(!simHaz.entities.includes(hazard), 'consumed hazard must be compacted out');
});

test('ON_DESTROY fires for pickup, ally, goal, and hazard without incrementing hostilesCleared, while TTL expiry does not fire ON_DESTROY', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const pickupArch = genome.archetypes.find((a) => a.team === 'pickup')!;
  const projArch = genome.archetypes.find((a) => a.team === 'projectile')!;
  genome.archetypes.push(
    { ...pickupArch, id: 'escort_ally', name: 'Escort Ally', team: 'ally' },
    { ...pickupArch, id: 'warp_beacon', name: 'Warp Beacon', team: 'goal' },
    { ...projArch, id: 'mine_hazard', name: 'Mine Hazard', team: 'hazard' }
  );
  genome.rules = [
    {
      id: 'r_pickup_destroy',
      enabled: true,
      trigger: 'ON_DESTROY',
      subjectTag: 'pickup',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 10,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_ally_destroy',
      enabled: true,
      trigger: 'ON_DESTROY',
      subjectTag: 'ally',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 20,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_goal_destroy',
      enabled: true,
      trigger: 'ON_DESTROY',
      subjectTag: 'goal',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 30,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_hazard_destroy',
      enabled: true,
      trigger: 'ON_DESTROY',
      subjectTag: 'hazard',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 40,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_proj_destroy',
      enabled: true,
      trigger: 'ON_DESTROY',
      subjectTag: 'projectile',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 500,
      spawnArchetypeId: 'none',
    },
  ];

  const sim = createEcsSimState(genome, 'playing');
  const player = getPlayerEntity(sim)!;
  const baseEntity = {
    ...player,
    vx: 0,
    vy: 0,
    vz: 0,
    koTimer: 0,
    invulnTimer: 0,
    ttl: -1,
  };
  const deadPickup = { ...baseEntity, uid: 5001, archetypeId: pickupArch.id, team: 'pickup' as const, x: 20, hp: 0 };
  const deadAlly = { ...baseEntity, uid: 5002, archetypeId: 'escort_ally', team: 'ally' as const, x: 25, hp: 0 };
  const deadGoal = { ...baseEntity, uid: 5003, archetypeId: 'warp_beacon', team: 'goal' as const, x: 30, hp: 0 };
  const deadHazard = { ...baseEntity, uid: 5004, archetypeId: 'mine_hazard', team: 'hazard' as const, x: 35, hp: 0 };
  const expiringBolt = {
    ...baseEntity,
    uid: 5005,
    archetypeId: projArch.id,
    team: 'projectile' as const,
    x: -20,
    hp: 10,
    ttl: 0.01,
  };
  const expiringHazard = {
    ...baseEntity,
    uid: 5006,
    archetypeId: 'mine_hazard',
    team: 'hazard' as const,
    x: -25,
    hp: 10,
    ttl: 0.01,
  };
  sim.entities = [player, deadPickup, deadAlly, deadGoal, deadHazard, expiringBolt, expiringHazard];

  stepEcsSim(sim, 0.05, IDLE_ECS_INPUT);

  assert.equal(sim.ruleFireCounts['r_pickup_destroy'], 1);
  assert.equal(sim.ruleFireCounts['r_ally_destroy'], 1);
  assert.equal(sim.ruleFireCounts['r_goal_destroy'], 1);
  assert.equal(sim.ruleFireCounts['r_hazard_destroy'], 1, 'Defeated hazard should fire ON_DESTROY once, TTL-expired hazard must not');
  assert.equal(sim.ruleFireCounts['r_proj_destroy'], 0, 'TTL-expired projectile must not fire ON_DESTROY');
  assert.equal(sim.hostilesCleared, 0, 'Non-enemy defeats must not increment hostilesCleared');
  assert.equal(sim.entities.length, 1, 'All defeated and TTL-expired non-enemy entities must be removed');
});

test('sanitizeEcsGenome deduplicates colliding archetype IDs, protects fallback player, validateEcsWire rejects duplicates, and createEcsSimState protects player archetypeMap entry', () => {
  const base = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const playerArch = structuredClone(base.archetypes.find((a) => a.team === 'player')!);
  const enemyArch = structuredClone(base.archetypes.find((a) => a.team === 'enemy')!);

  // 1. hero-1 (player) vs hero1 (enemy)
  const collidingInput = {
    ...base,
    archetypes: [
      { ...playerArch, id: 'hero-1' },
      { ...enemyArch, id: 'hero1' },
    ],
    spawners: [
      { ...base.spawners[0], id: 'sp_p', archetypeId: 'hero-1', count: 1 },
      { ...base.spawners[1], id: 'sp_e', archetypeId: 'hero1', count: 2 },
    ],
    rules: [
      {
        id: 'r_hit',
        enabled: true,
        trigger: 'ON_COLLIDE' as const,
        subjectTag: 'hero-1',
        targetTag: 'hero1',
        effect: 'DAMAGE' as const,
        amount: 10,
        spawnArchetypeId: 'none',
      },
    ],
  };

  const sanitized = sanitizeEcsGenome(collidingInput);
  assert.deepEqual(
    sanitized.archetypes.map((a) => a.id),
    ['hero1', 'hero1_2']
  );
  assert.equal(sanitized.spawners[0].archetypeId, 'hero1');
  assert.equal(sanitized.spawners[1].archetypeId, 'hero1_2');
  assert.equal(sanitized.rules[0].subjectTag, 'hero1');
  assert.equal(sanitized.rules[0].targetTag, 'hero1_2');

  const sim = createEcsSimState(sanitized, 'playing');
  assert.ok(getPlayerEntity(sim), 'Player must spawn when hero-1 and hero1 are deduplicated');
  assert.equal(sim.entities.filter((e) => e.team === 'enemy').length, 2);

  // 2. 24-character collision stays within 24 characters
  const longBase = 'abcdefghijklmnopqrstuvwx'; // 24 chars
  const longSanitized = sanitizeEcsGenome({
    ...base,
    archetypes: [
      { ...playerArch, id: `${longBase}-` },
      { ...enemyArch, id: longBase },
    ],
  });
  assert.equal(longSanitized.archetypes[0].id.length, 24);
  assert.equal(longSanitized.archetypes[1].id.length, 24);
  assert.notEqual(longSanitized.archetypes[0].id, longSanitized.archetypes[1].id);
  assert.ok(longSanitized.archetypes[1].id.endsWith('_2'));

  // 3. Fallback player archetype does not collide with an enemy already using base player's ID
  const fallbackCollision = sanitizeEcsGenome({
    ...base,
    archetypes: [{ ...enemyArch, id: base.archetypes[0].id, team: 'enemy' }],
    spawners: [{ ...base.spawners[1], id: 'sp_e', archetypeId: base.archetypes[0].id, count: 1 }],
  });
  const ids = fallbackCollision.archetypes.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, 'Fallback player ID must not collide with enemy ID');
  const fallbackSim = createEcsSimState(fallbackCollision, 'playing');
  assert.ok(getPlayerEntity(fallbackSim), 'Fallback player must spawn cleanly');

  // 4. parseEcsWireStrict reports an error when two A: lines normalize to the same canonical ID
  const validWire = encodeEcsWire(base);
  const lines = validWire.split('\n');
  let replacedFirst = false;
  let replacedSecond = false;
  const dupWire = lines
    .map((line) => {
      if (line.startsWith('A:') && !replacedFirst) {
        replacedFirst = true;
        const parts = line.slice(2).split('|');
        parts[0] = 'hero-1';
        return `A:${parts.join('|')}`;
      }
      if (line.startsWith('A:') && !replacedSecond) {
        replacedSecond = true;
        const parts = line.slice(2).split('|');
        parts[0] = 'hero1';
        return `A:${parts.join('|')}`;
      }
      return line;
    })
    .join('\n');
  const validation = parseEcsWireStrict(dupWire);
  assert.equal(validation.ok, false);
  assert.ok(
    validation.errors.some((e) => e.section === 'A' && e.field === 'id' && /duplicate/i.test(e.message)),
    `Expected duplicate archetype id validation error, got: ${JSON.stringify(validation.errors)}`
  );

  // 5. createEcsSimState guards archetypeMap so a duplicate ID never overwrites an existing player archetype
  const rawDupGenome = {
    ...base,
    archetypes: [
      { ...playerArch, id: 'dup_id', team: 'player' as const },
      { ...enemyArch, id: 'dup_id', team: 'enemy' as const },
    ],
    spawners: [{ ...base.spawners[0], id: 'sp_p', archetypeId: 'dup_id', count: 1 }],
  };
  const guardedSim = createEcsSimState(rawDupGenome, 'playing');
  assert.equal(guardedSim.archetypeMap.get('dup_id')?.team, 'player');
  assert.ok(getPlayerEntity(guardedSim), 'Guarded archetypeMap must still spawn player');
});

function withMockCanvasDocument<T>(fn: () => T): T {
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 64,
          height: 64,
          getContext: () => null,
        };
      }
      return {};
    },
  };
  try {
    return fn();
  } finally {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  }
}

test('createEcsArchetypeAssetCache bounds geometry and material allocations to O(N_archetypes) across 200 spawn-despawn cycles', () => {
  withMockCanvasDocument(() => {
    const pairs = ECS_GAME_CARTRIDGES.flatMap((cart) =>
      cart.archetypes.map((arch) => ({
        arch,
        spaceType: cart.world.spaceType,
      }))
    );
    assert.equal(pairs.length, 26, 'Expected 26 total archetypes across all 4 cartridges');

    const cache = createEcsArchetypeAssetCache();
    const uniqueGeos = new Set<THREE.BufferGeometry>();
    const uniqueNormalMats = new Set<THREE.Material>();
    const uniqueFlashMats = new Set<THREE.MeshStandardMaterial>();
    const spawnedGroups: THREE.Group[] = [];

    for (let cycle = 0; cycle < 200; cycle++) {
      const { arch, spaceType } = pairs[cycle % pairs.length];
      const built = buildEcsArchetypeGroup(arch, spaceType, {
        assetCache: cache,
      });
      assert.equal(built.ownedDisposable, false);
      assert.ok(built.flashBindings.length > 0);
      spawnedGroups.push(built.group);

      built.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          uniqueGeos.add(obj.geometry);
          uniqueNormalMats.add(obj.material as THREE.Material);
        }
      });
      for (const binding of built.flashBindings) {
        uniqueFlashMats.add(binding.flashMaterial);
      }
    }

    assert.equal(spawnedGroups.length, 200);
    assert.equal(cache.size, pairs.length);
    // Bounded O(N_archetypes) rather than O(200 cycles): uncached allocates 1,015 geos & 681 mats
    assert.ok(
      uniqueGeos.size <= pairs.length * 8,
      `Expected O(N_archetypes) geometries, got ${uniqueGeos.size}`
    );
    assert.ok(
      uniqueNormalMats.size <= pairs.length * 4,
      `Expected O(N_archetypes) normal materials, got ${uniqueNormalMats.size}`
    );
    assert.equal(
      uniqueFlashMats.size,
      pairs.length * 2,
      'Each cached archetype should allocate exactly 2 flash-state materials (hull + accent)'
    );

    // Changing radius, height, or spaceType must produce distinct cache keys
    const sample = pairs[0];
    const baseKey = getEcsArchetypeCacheKey(sample.arch, sample.spaceType);
    assert.notEqual(
      getEcsArchetypeCacheKey({ ...sample.arch, radius: sample.arch.radius + 0.5 }, sample.spaceType),
      baseKey
    );
    assert.notEqual(
      getEcsArchetypeCacheKey({ ...sample.arch, height: sample.arch.height + 0.5 }, sample.spaceType),
      baseKey
    );
    assert.notEqual(
      getEcsArchetypeCacheKey(sample.arch, 'ground_plane'),
      baseKey
    );

    // Backward-compatible uncached call still returns ownedDisposable: true
    const uncached = buildEcsArchetypeGroup(sample.arch, sample.spaceType);
    assert.equal(uncached.ownedDisposable, true);
    disposeEcsObject3D(uncached.group);

    cache.dispose();
    assert.equal(cache.size, 0);
  });
});

test('Shared cached archetype hit-flash swapping isolates entity A from entity B', () => {
  withMockCanvasDocument(() => {
    const cache = createEcsArchetypeAssetCache();
    const cart = ECS_GAME_CARTRIDGES[2]; // mech_dungeon
    const enemyArch = cart.archetypes.find((a) => a.team === 'enemy')!;

    const entityA = buildEcsArchetypeGroup(enemyArch, cart.world.spaceType, {
      assetCache: cache,
    });
    const entityB = buildEcsArchetypeGroup(enemyArch, cart.world.spaceType, {
      assetCache: cache,
    });

    assert.ok(entityA.flashBindings.length > 0);
    assert.equal(entityA.flashBindings.length, entityB.flashBindings.length);
    // Both entities share the exact same cached normal and flash materials
    assert.equal(
      entityA.flashBindings[0].normalMaterial,
      entityB.flashBindings[0].normalMaterial
    );
    assert.equal(
      entityA.flashBindings[0].flashMaterial,
      entityB.flashBindings[0].flashMaterial
    );

    // Flash entity A only
    for (const binding of entityA.flashBindings) {
      binding.mesh.material = binding.flashMaterial;
    }

    for (let i = 0; i < entityA.flashBindings.length; i++) {
      const matA = entityA.flashBindings[i].mesh.material as THREE.MeshStandardMaterial;
      const matB = entityB.flashBindings[i].mesh.material as THREE.MeshStandardMaterial;
      assert.equal(matA, entityA.flashBindings[i].flashMaterial);
      assert.equal(matA.emissive.getHex(), 0xffffff);
      assert.equal(matA.emissiveIntensity, 1.4);

      assert.equal(matB, entityB.flashBindings[i].normalMaterial);
      assert.notEqual(matB.emissive.getHex(), 0xffffff);
    }

    // Restore entity A back to normal
    for (const binding of entityA.flashBindings) {
      binding.mesh.material = binding.normalMaterial;
      assert.equal(binding.mesh.material, binding.normalMaterial);
    }

    cache.dispose();
  });
});

test('disposeEcsObject3D disposes envGroup geometries, deduplicated materials, and CanvasTextures without disposing singleton contact shadow texture', () => {
  withMockCanvasDocument(() => {
    const spaceTypes: EcsWorldConfig['spaceType'][] = [
      'void_space',
      'sky_islands',
      'dungeon_grid',
      'canyon_corridor',
      'ground_plane',
    ];
    const baseWorld = ECS_GAME_CARTRIDGES[0].world;
    const shadowTex = getRadialContactShadowTexture();
    let shadowDisposeCount = 0;
    const origShadowDispose = shadowTex.dispose.bind(shadowTex);
    shadowTex.dispose = () => {
      shadowDisposeCount += 1;
      origShadowDispose();
    };

    try {
      for (const spaceType of spaceTypes) {
        const envGroup = buildEcsEnvironmentGroup(
          { ...baseWorld, spaceType },
          4
        );

        const geoDisposeCounts = new Map<THREE.BufferGeometry, number>();
        const matDisposeCounts = new Map<THREE.Material, number>();
        const texDisposeCounts = new Map<THREE.Texture, number>();

        envGroup.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            if (!geoDisposeCounts.has(obj.geometry)) {
              geoDisposeCounts.set(obj.geometry, 0);
              const orig = obj.geometry.dispose.bind(obj.geometry);
              obj.geometry.dispose = () => {
                geoDisposeCounts.set(
                  obj.geometry,
                  (geoDisposeCounts.get(obj.geometry) ?? 0) + 1
                );
                orig();
              };
            }
            const mats = Array.isArray(obj.material)
              ? obj.material
              : [obj.material];
            for (const mat of mats) {
              if (!matDisposeCounts.has(mat)) {
                matDisposeCounts.set(mat, 0);
                const orig = mat.dispose.bind(mat);
                mat.dispose = () => {
                  matDisposeCounts.set(mat, (matDisposeCounts.get(mat) ?? 0) + 1);
                  orig();
                };
              }
              const map = (mat as THREE.MeshStandardMaterial).map;
              if (map instanceof THREE.Texture && !texDisposeCounts.has(map)) {
                texDisposeCounts.set(map, 0);
                const origTex = map.dispose.bind(map);
                map.dispose = () => {
                  texDisposeCounts.set(map, (texDisposeCounts.get(map) ?? 0) + 1);
                  origTex();
                };
              }
            }
          }
        });

        disposeEcsObject3D(envGroup);

        assert.ok(geoDisposeCounts.size > 0, `${spaceType} should have geometries`);
        for (const count of geoDisposeCounts.values()) {
          assert.equal(count, 1, `${spaceType} geometry must be disposed exactly once`);
        }
        for (const count of matDisposeCounts.values()) {
          assert.equal(count, 1, `${spaceType} shared material must be disposed exactly once`);
        }
        if (
          spaceType === 'dungeon_grid' ||
          spaceType === 'canyon_corridor' ||
          spaceType === 'ground_plane'
        ) {
          assert.equal(
            texDisposeCounts.size,
            1,
            `${spaceType} should create and dispose its CanvasTexture map`
          );
          for (const count of texDisposeCounts.values()) {
            assert.equal(count, 1);
          }
        }
      }

      // Disposing an uncached grounded actor group must never dispose cachedShadowTexture
      const groundedArch = ECS_GAME_CARTRIDGES[2].archetypes[0];
      const groundedBuilt = buildEcsArchetypeGroup(groundedArch, 'dungeon_grid');
      disposeEcsObject3D(groundedBuilt.group);
      assert.equal(
        shadowDisposeCount,
        0,
        'Singleton contact shadow texture must never be disposed'
      );
    } finally {
      shadowTex.dispose = origShadowDispose;
    }
  });
});

test('importedGlb clones are never disposed (ownedDisposable: false) while customSculpt heroes are disposed (ownedDisposable: true)', () => {
  withMockCanvasDocument(() => {
    const cache = createEcsArchetypeAssetCache();
    const playerArch = ECS_GAME_CARTRIDGES[2].archetypes.find(
      (a) => a.team === 'player'
    )!;

    // 1. importedGlb ownership
    const glbGeo = new THREE.BoxGeometry(1, 2, 1);
    const glbMat = new THREE.MeshStandardMaterial({ color: '#38bdf8' });
    let glbGeoDisposed = 0;
    let glbMatDisposed = 0;
    const origGlbGeoDispose = glbGeo.dispose.bind(glbGeo);
    const origGlbMatDispose = glbMat.dispose.bind(glbMat);
    glbGeo.dispose = () => {
      glbGeoDisposed += 1;
      origGlbGeoDispose();
    };
    glbMat.dispose = () => {
      glbMatDisposed += 1;
      origGlbMatDispose();
    };
    const glbRoot = new THREE.Group();
    glbRoot.add(new THREE.Mesh(glbGeo, glbMat));
    const mockGlb: ImportedGlbAsset = {
      id: 'glb_test_hero',
      name: 'Test GLB Hero',
      filename: 'test.glb',
      object: glbRoot,
      animations: [],
      clipNames: [],
      boneCount: 0,
      triangleCount: 12,
      widthM: 1,
      heightM: 2,
      depthM: 1,
    };

    const builtGlb = buildEcsArchetypeGroup(playerArch, 'dungeon_grid', {
      mountCustomOnPlayer: true,
      importedGlb: mockGlb,
      assetCache: cache,
    });
    assert.equal(builtGlb.ownedDisposable, false);
    if (builtGlb.ownedDisposable) {
      disposeEcsObject3D(builtGlb.group);
    }
    assert.equal(glbGeoDisposed, 0, 'importedGlb shared geometry must not be disposed');
    assert.equal(glbMatDisposed, 0, 'importedGlb shared material must not be disposed');

    // Clean up test fixture manually after assertion
    origGlbGeoDispose();
    origGlbMatDispose();

    // 2. customSculpt ownership
    const customSculpt: SemanticGenome = {
      id: 'sculpt_test_hero',
      name: 'Test Sculpt Hero',
      category: 'character',
      description: 'Test sculpt fixture',
      latentCoords: [0, 0],
      parts: [
        {
          id: 'torso',
          name: 'Torso',
          role: 'core',
          mirrorX: false,
          topology: 'loft',
          blendSmoothness: 0.2,
          material: {
            color: '#f59e0b',
            roughness: 0.45,
            metalness: 0.2,
          },
          nodes: [
            { id: 'n0', pos: [0, 0, 0], radius: 0.35, profile: 'circle' },
            { id: 'n1', pos: [0, 1.0, 0], radius: 0.4, profile: 'circle' },
            { id: 'n2', pos: [0, 1.8, 0], radius: 0.25, profile: 'circle' },
          ],
        },
      ],
    };

    const builtSculpt = buildEcsArchetypeGroup(playerArch, 'dungeon_grid', {
      mountCustomOnPlayer: true,
      customSculpt,
      assetCache: cache,
    });
    assert.equal(builtSculpt.ownedDisposable, true);

    const sculptGeoDisposes = new Map<THREE.BufferGeometry, number>();
    const sculptMatDisposes = new Map<THREE.Material, number>();
    builtSculpt.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (!sculptGeoDisposes.has(obj.geometry)) {
          sculptGeoDisposes.set(obj.geometry, 0);
          const orig = obj.geometry.dispose.bind(obj.geometry);
          obj.geometry.dispose = () => {
            sculptGeoDisposes.set(
              obj.geometry,
              (sculptGeoDisposes.get(obj.geometry) ?? 0) + 1
            );
            orig();
          };
        }
        const mat = obj.material as THREE.Material;
        if (!sculptMatDisposes.has(mat)) {
          sculptMatDisposes.set(mat, 0);
          const orig = mat.dispose.bind(mat);
          mat.dispose = () => {
            sculptMatDisposes.set(mat, (sculptMatDisposes.get(mat) ?? 0) + 1);
            orig();
          };
        }
      }
    });

    assert.ok(sculptGeoDisposes.size > 0);
    assert.ok(sculptMatDisposes.size > 0);
    if (builtSculpt.ownedDisposable) {
      disposeEcsObject3D(builtSculpt.group);
    }
    for (const count of sculptGeoDisposes.values()) {
      assert.equal(count, 1, 'customSculpt geometry must be disposed once');
    }
    for (const count of sculptMatDisposes.values()) {
      assert.equal(count, 1, 'customSculpt material must be disposed once');
    }

    cache.dispose();
  });
});

test('createEcsArchetypeAssetCache.dispose() disposes every cached geometry and normal/flash material without disposing singleton shadow texture, and EcsGraphViewport wires full cleanup', () => {
  withMockCanvasDocument(() => {
    const cache = createEcsArchetypeAssetCache();
    const shadowTex = getRadialContactShadowTexture();
    let shadowDisposeCount = 0;
    const origShadowDispose = shadowTex.dispose.bind(shadowTex);
    shadowTex.dispose = () => {
      shadowDisposeCount += 1;
      origShadowDispose();
    };

    try {
      const geoCounts = new Map<THREE.BufferGeometry, number>();
      const matCounts = new Map<THREE.Material, number>();

      for (const cart of ECS_GAME_CARTRIDGES) {
        for (const arch of cart.archetypes) {
          const built = buildEcsArchetypeGroup(arch, cart.world.spaceType, {
            assetCache: cache,
          });
          built.group.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              if (!geoCounts.has(obj.geometry)) {
                geoCounts.set(obj.geometry, 0);
                const orig = obj.geometry.dispose.bind(obj.geometry);
                obj.geometry.dispose = () => {
                  geoCounts.set(obj.geometry, (geoCounts.get(obj.geometry) ?? 0) + 1);
                  orig();
                };
              }
              const mat = obj.material as THREE.Material;
              if (!matCounts.has(mat)) {
                matCounts.set(mat, 0);
                const orig = mat.dispose.bind(mat);
                mat.dispose = () => {
                  matCounts.set(mat, (matCounts.get(mat) ?? 0) + 1);
                  orig();
                };
              }
            }
          });
          for (const binding of built.flashBindings) {
            if (!matCounts.has(binding.flashMaterial)) {
              matCounts.set(binding.flashMaterial, 0);
              const orig = binding.flashMaterial.dispose.bind(binding.flashMaterial);
              binding.flashMaterial.dispose = () => {
                matCounts.set(
                  binding.flashMaterial,
                  (matCounts.get(binding.flashMaterial) ?? 0) + 1
                );
                orig();
              };
            }
          }
        }
      }

      assert.equal(cache.size, 26);
      cache.dispose();
      assert.equal(cache.size, 0);

      for (const count of geoCounts.values()) {
        assert.equal(count, 1, 'Every cached geometry must be disposed exactly once on cache teardown');
      }
      for (const count of matCounts.values()) {
        assert.equal(count, 1, 'Every cached normal and flash material must be disposed exactly once on cache teardown');
      }
      assert.equal(shadowDisposeCount, 0, 'Singleton contact shadow texture must survive cache teardown');
    } finally {
      shadowTex.dispose = origShadowDispose;
    }

    // Verify EcsGraphViewport wires cache, roomEnv disposal, flashBindings swap, envGroup & telegraphLines disposal, and scene.environment = null
    const viewportSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'components', 'EcsGraphViewport.tsx'),
      'utf8'
    );
    assert.match(viewportSrc, /createEcsArchetypeAssetCache\(\)/);
    assert.match(viewportSrc, /roomEnv\.dispose\(\)/);
    assert.match(viewportSrc, /getEcsArchetypeCacheKey\(/);
    assert.match(viewportSrc, /binding\.mesh\.material\s*=\s*shouldFlash/);
    assert.match(viewportSrc, /disposeEcsObject3D\(envGroup\)/);
    assert.match(viewportSrc, /archetypeAssetCache\.clear\(\)/);
    assert.match(viewportSrc, /archetypeAssetCache\.dispose\(\)/);
    assert.match(viewportSrc, /disposeEcsObject3D\(line\)/);
    assert.match(viewportSrc, /scene\.environment\s*=\s*null/);
  });
});

test('stepEcsSim treats NaN, Infinity, -Infinity, zero, and negative dt/timeScale as safe no-ops without poisoning state', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const sim = createEcsSimState(genome, 'playing');

  // Advance one valid tick first to establish non-zero velocities/elapsed
  stepEcsSim(sim, 1 / 60, { ...IDLE_ECS_INPUT, moveZ: 1 }, 1.0);
  sim.trauma = 0.65;
  sim.hitstop = 0.12;

  const snapshot = () => ({
    trauma: sim.trauma,
    hitstop: sim.hitstop,
    elapsed: sim.elapsed,
    timeRemaining: sim.timeRemaining,
    spawnerTimers: { ...sim.spawnerTimers },
    timerRuleAccum: { ...sim.timerRuleAccum },
    entities: sim.entities.map((e) => ({
      uid: e.uid,
      x: e.x,
      y: e.y,
      z: e.z,
      vx: e.vx,
      vy: e.vy,
      vz: e.vz,
    })),
  });

  const beforeHitstop = snapshot();
  const invalidValues = [NaN, Infinity, -Infinity, 0, -1 / 60, -1];

  for (const badDt of invalidValues) {
    stepEcsSim(sim, badDt, IDLE_ECS_INPUT, 1.0);
    assert.deepEqual(snapshot(), beforeHitstop, `Invalid rawDt=${String(badDt)} must be a no-op`);
  }

  for (const badScale of invalidValues) {
    stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT, badScale);
    assert.deepEqual(
      snapshot(),
      beforeHitstop,
      `Invalid timeScale=${String(badScale)} must be a no-op`
    );
  }

  // Also verify no-op when hitstop === 0 so elapsed, timeRemaining, timers, and entities are checked
  sim.hitstop = 0;
  const beforePlaying = snapshot();

  for (const badDt of invalidValues) {
    stepEcsSim(sim, badDt, IDLE_ECS_INPUT, 1.0);
    assert.deepEqual(
      snapshot(),
      beforePlaying,
      `Invalid rawDt=${String(badDt)} with hitstop=0 must be a no-op`
    );
  }

  for (const badScale of invalidValues) {
    stepEcsSim(sim, 1 / 60, IDLE_ECS_INPUT, badScale);
    assert.deepEqual(
      snapshot(),
      beforePlaying,
      `Invalid timeScale=${String(badScale)} with hitstop=0 must be a no-op`
    );
  }

  // Subsequent valid finite tick advances cleanly with all finite coordinates
  stepEcsSim(sim, 1 / 60, { ...IDLE_ECS_INPUT, moveZ: 1 }, 1.0);
  assert.ok(Number.isFinite(sim.elapsed) && sim.elapsed > beforePlaying.elapsed);
  assert.ok(Number.isFinite(sim.timeRemaining) && sim.timeRemaining < beforePlaying.timeRemaining);
  assert.ok(Number.isFinite(sim.trauma) && sim.trauma < beforePlaying.trauma);
  for (const entity of sim.entities) {
    assert.ok(Number.isFinite(entity.x), `entity ${entity.uid} x must remain finite`);
    assert.ok(Number.isFinite(entity.y), `entity ${entity.uid} y must remain finite`);
    assert.ok(Number.isFinite(entity.z), `entity ${entity.uid} z must remain finite`);
  }
});
