import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeEcsTokenEconomy,
  ECS_GAME_CARTRIDGES,
  encodeEcsWire,
  parseEcsWire,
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
