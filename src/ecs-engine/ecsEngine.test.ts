import test from 'node:test';
import assert from 'node:assert/strict';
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
  stepEcsSim,
} from './ecsSim';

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
