import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ECS_WIRE_LIMITS,
  SMG_WIRE_LIMITS,
  SPG_WIRE_LIMITS,
  SWG_WIRE_LIMITS,
  allocateUniqueWireId,
  clampWireNumberInward,
  decodeTrimmedWireField,
  escapeWireField,
  fmtWireNumber,
  isStrictHexColor,
  parseStrictFiniteNumber,
  parseStrictWireBoolean,
  parseWireBoolean,
  prependCappedRecord,
  splitIndexedWireLines,
  splitWireLines,
  stripWireCodeFences,
  unescapeWireField,
  validateWireBoolean,
  validateWireColumnCount,
  validateWireEnum,
  validateWireHexColor,
  validateWireNumberRange,
  validateWireRecordCap,
  type WireValidationError,
} from './wireCodecCore';
import { SEED_ARCHETYPES } from '../engine/archetypes';
import { sanitizeGenome } from '../engine/semanticGenome';
import { encodeSmgWire, parseSmgWire, parseSmgWireStrict } from '../engine/smgWire';
import { WORLD_ARCHETYPES } from '../world/worldArchetypes';
import {
  ACTOR_ARCHETYPE_ALIASES,
  CANONICAL_ACTOR_ARCHETYPES,
  resolveActorArchetypeId,
  sanitizeWorldGenome,
} from '../world/worldGenome';
import { encodeSwgWire, parseSwgWire, parseSwgWireStrict } from '../world/swgWire';
import {
  GAME_TEMPLATES,
  encodeSpgWire,
  parseSpgWire,
  parseSpgWireStrict,
  sanitizeGameGenome,
} from '../physics-engine/spgWire';
import {
  ECS_GAME_CARTRIDGES,
  encodeEcsWire,
  parseEcsWire,
  parseEcsWireStrict,
  sanitizeEcsGenome,
} from '../ecs-engine/ecsWire';
import {
  LocalAiError,
  assertValidEcsWireOutput,
  assertValidSmgWireOutput,
  assertValidSpgWireOutput,
  assertValidSwgWireOutput,
} from '../hub/localAiRouter';

const ADVERSARIAL_SAMPLES = [
  'Alpha|Beta,Gamma;Delta%25',
  'Line1\nP:spoof|Spoof|core|0|S|0.1|#ffffff,.2,.2,.1|0,0,0,.5,1,C;0,1,0,.5,1,C',
  'Win\r\nG:spoof|ON_COLLIDE|player|enemy|WIN_MATCH|1|none',
  'Pipe|Comma,Semi;Percent%7C%2C%3B%0A%0D%25',
  '100% pure · no-delimiter text',
];

test('wireCodecCore escaping, formatting, boolean, and strict number primitives', () => {
  // Plain text without reserved delimiters passes through unchanged
  assert.equal(escapeWireField('Northstar Pro Hockey'), 'Northstar Pro Hockey');
  assert.equal(unescapeWireField('100% pure text'), '100% pure text');

  // All reserved delimiters round-trip losslessly in a single pass
  for (const sample of ADVERSARIAL_SAMPLES) {
    const encoded = escapeWireField(sample);
    assert.ok(!/[\r\n|,;]/.test(encoded), `Escaped field must not contain raw delimiters: ${encoded}`);
    assert.equal(unescapeWireField(encoded), sample);
  }
  assert.equal(unescapeWireField(escapeWireField('%7C')), '%7C');
  assert.equal(unescapeWireField(escapeWireField('%25')), '%25');
  assert.equal(escapeWireField('`'), '%60');
  assert.equal(escapeWireField('```'), '%60%60%60');
  assert.equal(escapeWireField('%60'), '%2560');
  assert.equal(unescapeWireField('%60'), '`');
  assert.equal(unescapeWireField('%60%60%60'), '```');
  assert.equal(unescapeWireField('%2560'), '%60');
  assert.equal(unescapeWireField(escapeWireField('`inline` and ```triple``` and %60')), '`inline` and ```triple``` and %60');
  // Unescaped raw backticks from legacy or LLM output remain unchanged on decode
  assert.equal(unescapeWireField('Legacy `code` and ```fence```'), 'Legacy `code` and ```fence```');

  // Decimal-safe fmtWireNumber never truncates integer trailing zeros
  assert.equal(fmtWireNumber(100, 0), '100');
  assert.equal(fmtWireNumber(120, 0), '120');
  assert.equal(fmtWireNumber(100, 2), '100');
  assert.equal(fmtWireNumber(100.5, 2), '100.5');
  assert.equal(fmtWireNumber(0.025, 3), '0.025');
  assert.equal(fmtWireNumber(0.025, 3, true), '.025');
  assert.equal(fmtWireNumber(-0.15, 2, true), '-.15');
  assert.equal(fmtWireNumber(-0, 2), '0');
  assert.equal(fmtWireNumber(-0.0001, 2), '0');
  assert.equal(fmtWireNumber(Number.NaN, 2), '0');
  assert.equal(fmtWireNumber(Number.POSITIVE_INFINITY, 2), '0');
  assert.equal(fmtWireNumber(Number.NEGATIVE_INFINITY, 2), '0');

  // Shared boolean parser
  assert.equal(parseWireBoolean('false', true), false);
  assert.equal(parseWireBoolean('FALSE', true), false);
  assert.equal(parseWireBoolean('0', true), false);
  assert.equal(parseWireBoolean('no', true), false);
  assert.equal(parseWireBoolean('off', true), false);
  assert.equal(parseWireBoolean('true', false), true);
  assert.equal(parseWireBoolean('1', false), true);
  assert.equal(parseWireBoolean(undefined, true), true);
  assert.equal(parseWireBoolean('', false), false);

  // Strict finite number parser rejects empty/whitespace strings
  assert.equal(parseStrictFiniteNumber(''), null);
  assert.equal(parseStrictFiniteNumber('   '), null);
  assert.equal(parseStrictFiniteNumber(undefined), null);
  assert.equal(parseStrictFiniteNumber('NaN'), null);
  assert.equal(parseStrictFiniteNumber('Infinity'), null);
  assert.equal(parseStrictFiniteNumber('abc'), null);
  assert.equal(parseStrictFiniteNumber('0'), 0);
  assert.equal(parseStrictFiniteNumber('.15'), 0.15);
  assert.equal(parseStrictFiniteNumber('-120.5'), -120.5);

  // Fence stripping (outer fence lines only; preserves inline/trailing triple backticks and is idempotent)
  assert.equal(stripWireCodeFences('```smg-wire\n#A|B|0,0|C\n```'), '#A|B|0,0|C');
  assert.equal(stripWireCodeFences('```smg-wire\r\n#A|B|0,0|C\r\n```'), '#A|B|0,0|C');
  assert.equal(stripWireCodeFences('```\n```'), '');
  const interiorBackticks = '#A|B|0,0|Inline ```code``` and trailing ```\nP:1|Part|core|0|S|0.1|#fff,.2,.2,.1|0,0,0,.5,1,C;0,1,0,.4,1,C';
  assert.equal(stripWireCodeFences(interiorBackticks), interiorBackticks);
  assert.equal(
    stripWireCodeFences(`\`\`\`smg-wire\n${interiorBackticks}\n\`\`\``),
    interiorBackticks
  );
  assert.equal(
    stripWireCodeFences(stripWireCodeFences(`\`\`\`smg-wire\r\n${interiorBackticks}\r\n\`\`\``)),
    interiorBackticks
  );
  assert.deepEqual(splitWireLines('```\n#A\n\n  P:1  \n```'), ['#A', 'P:1']);
  assert.deepEqual(splitWireLines(`\`\`\`\n${interiorBackticks}\n\`\`\``), interiorBackticks.split('\n'));
});

test('SMG-Wire round-trips all SEED_ARCHETYPES with zero drift on sharpness and 3-decimal radii', () => {
  for (const arch of SEED_ARCHETYPES) {
    const expected = sanitizeGenome(arch, arch.name);
    const wire = encodeSmgWire(arch);
    assert.ok(assertValidSmgWireOutput(wire).startsWith('#'));

    const parsed = parseSmgWire(wire, arch.name);
    assert.equal(parsed.name, expected.name);
    assert.equal(parsed.category, expected.category);
    assert.equal(parsed.description, expected.description);
    assert.deepEqual(parsed.latentCoords, expected.latentCoords);
    assert.equal(parsed.parts.length, expected.parts.length);

    for (let pi = 0; pi < expected.parts.length; pi++) {
      const ep = expected.parts[pi];
      const pp = parsed.parts[pi];
      assert.equal(pp.id, ep.id);
      assert.equal(pp.name, ep.name);
      assert.equal(pp.role, ep.role);
      assert.equal(pp.mirrorX, ep.mirrorX);
      assert.equal(pp.topology, ep.topology);
      assert.equal(pp.booleanOp, ep.booleanOp);
      assert.equal(pp.blendSmoothness, ep.blendSmoothness);
      assert.deepEqual(pp.material, ep.material);
      assert.equal(pp.nodes.length, ep.nodes.length);

      for (let ni = 0; ni < ep.nodes.length; ni++) {
        const en = ep.nodes[ni];
        const pn = pp.nodes[ni];
        assert.deepEqual(pn.pos, en.pos, `${arch.id}.${ep.id}[${ni}].pos`);
        assert.equal(pn.radius, en.radius, `${arch.id}.${ep.id}[${ni}].radius`);
        assert.equal(pn.aspect, en.aspect, `${arch.id}.${ep.id}[${ni}].aspect`);
        assert.equal(pn.profile, en.profile, `${arch.id}.${ep.id}[${ni}].profile`);
        assert.equal(pn.sharpness, en.sharpness, `${arch.id}.${ep.id}[${ni}].sharpness`);
        assert.equal(pn.roll, en.roll, `${arch.id}.${ep.id}[${ni}].roll`);
      }
    }
  }
});

test('SWG-Wire round-trips all WORLD_ARCHETYPES with zero unintended diffs and canonical actor IDs', () => {
  for (const world of WORLD_ARCHETYPES) {
    const expected = sanitizeWorldGenome(world, world.name);
    const wire = encodeSwgWire(world);
    assert.ok(assertValidSwgWireOutput(wire).startsWith('#'));

    const parsed = parseSwgWire(wire, world.name);
    assert.equal(parsed.name, expected.name);
    assert.equal(parsed.genre, expected.genre);
    assert.equal(parsed.description, expected.description);
    assert.deepEqual(parsed.latentCoords, expected.latentCoords);
    assert.deepEqual(parsed.terrain, expected.terrain);
    assert.deepEqual(parsed.atmosphere, expected.atmosphere);
    assert.deepEqual(parsed.biome, expected.biome);
    assert.deepEqual(parsed.landmarks, expected.landmarks);
    assert.deepEqual(parsed.actors, expected.actors);
  }
});

test('SPG-Wire round-trips all GAME_TEMPLATES with zero unintended diffs and derived IDs', () => {
  const derivedIds = new Set<string>();
  for (const tmpl of GAME_TEMPLATES) {
    const expected = sanitizeGameGenome(tmpl, tmpl.name);
    const wire = encodeSpgWire(tmpl);
    assert.ok(assertValidSpgWireOutput(wire).startsWith('#'));

    const parsed = parseSpgWire(wire, tmpl.name);
    assert.notEqual(
      parsed.id,
      'pro_ice_hockey',
      `parseSpgWire must not hardcode pro_ice_hockey for ${tmpl.id}`
    );
    assert.equal(
      parsed.id,
      `spg_${expected.rules.mode}_${Math.round(expected.arena.length)}`
    );
    derivedIds.add(parsed.id);

    assert.equal(parsed.name, expected.name);
    assert.equal(parsed.genre, expected.genre);
    assert.equal(parsed.pitch, expected.pitch);
    assert.deepEqual(parsed.arena, expected.arena);
    assert.deepEqual(parsed.physics, expected.physics);
    assert.deepEqual(parsed.actor, expected.actor);
    assert.deepEqual(parsed.ball, expected.ball);
    assert.deepEqual(parsed.rules, expected.rules);
    assert.equal(parsed.props.length, expected.props.length);
    for (let i = 0; i < expected.props.length; i++) {
      const ep = expected.props[i];
      const pp = parsed.props[i];
      assert.equal(pp.id, ep.id);
      assert.equal(pp.kind, ep.kind);
      assert.equal(pp.x, ep.x);
      assert.equal(pp.z, ep.z);
      assert.equal(pp.radius, ep.radius);
      assert.equal(pp.height, ep.height);
      assert.ok(
        Math.abs(pp.angle - ep.angle) <= 0.005,
        `${tmpl.id}.${ep.id}.angle drift: ${pp.angle} vs ${ep.angle}`
      );
      assert.equal(pp.strength, ep.strength);
    }
    // Second round-trip must be strictly identical (idempotent)
    assert.deepEqual(parseSpgWire(encodeSpgWire(parsed), parsed.name), parsed);
    assert.deepEqual(parsed.homeTeam, expected.homeTeam);
    assert.deepEqual(parsed.awayTeam, expected.awayTeam);
  }
  assert.equal(derivedIds.size, GAME_TEMPLATES.length);
});

test('ECS-Wire round-trips all ECS_GAME_CARTRIDGES with zero unintended diffs (including boundZ=120)', () => {
  for (const cart of ECS_GAME_CARTRIDGES) {
    const expected = sanitizeEcsGenome(cart, cart.name);
    const wire = encodeEcsWire(cart);
    assert.ok(assertValidEcsWireOutput(wire).startsWith('#'));

    const parsed = parseEcsWire(wire, cart.name);
    assert.equal(parsed.name, expected.name);
    assert.equal(parsed.genre, expected.genre);
    assert.equal(parsed.pitch, expected.pitch);
    assert.equal(parsed.controlsHint, expected.controlsHint);
    assert.deepEqual(parsed.world, expected.world);
    assert.deepEqual(parsed.archetypes, expected.archetypes);
    assert.deepEqual(parsed.spawners, expected.spawners);
    assert.deepEqual(parsed.rules, expected.rules);
  }

  // Explicit check for Canyon Hover-Raid boundZ = 120 (regression for trailing-zero truncation)
  const canyon = ECS_GAME_CARTRIDGES.find((c) => c.id === 'canyon_hover_raid')!;
  const parsedCanyon = parseEcsWire(encodeEcsWire(canyon), canyon.name);
  assert.equal(parsedCanyon.world.boundZ, 120);
});

test('ECS-Wire preserves disabled rules, empty rule sets, and useGravity=false without nebula_viper_6dof fallback', () => {
  const platformer = structuredClone(ECS_GAME_CARTRIDGES[1]);

  // 1. Disable some rules
  platformer.rules[0].enabled = false;
  platformer.rules[2].enabled = false;
  const partialWire = encodeEcsWire(platformer);
  const partialParsed = parseEcsWire(partialWire, platformer.name);
  assert.equal(partialParsed.rules.length, platformer.rules.length);
  assert.deepEqual(
    partialParsed.rules.map((r) => r.enabled),
    platformer.rules.map((r) => r.enabled)
  );

  // 2. Disable ALL rules
  for (const rule of platformer.rules) {
    rule.enabled = false;
  }
  const allDisabledParsed = parseEcsWire(encodeEcsWire(platformer), platformer.name);
  assert.equal(allDisabledParsed.rules.length, platformer.rules.length);
  assert.ok(allDisabledParsed.rules.every((r) => r.enabled === false));

  // 3. Empty rule set must stay empty (never inject nebula_viper_6dof's 7 rules)
  platformer.rules = [];
  const emptyRulesWire = encodeEcsWire(platformer);
  assert.ok(!emptyRulesWire.split('\n').some((l) => l.startsWith('G:')));
  const emptyRulesParsed = parseEcsWire(emptyRulesWire, platformer.name);
  assert.equal(emptyRulesParsed.rules.length, 0);

  // 4. Backward-compatible 7-column G: defaults to enabled: true; 'false' for useGravity and enabled parses as false
  const explicitFalseWire = [
    '#Bool Test|Sci-Fi|Testing booleans|WASD',
    'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
    'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,false|flight_3d,18,6|none|rapid_blaster,none,0.2|100|#38bdf8,#e0f2fe',
    'S:s_hero|hero|origin|1|0|0|0',
    'G:r_legacy|ON_DESTROY|enemy|any|SCORE|50|none',
    'G:r_off|ON_DESTROY|enemy|any|SCORE|25|none|false',
  ].join('\n');
  const boolParsed = parseEcsWire(explicitFalseWire);
  assert.equal(boolParsed.archetypes[0].useGravity, false);
  assert.equal(boolParsed.rules.length, 2);
  assert.equal(boolParsed.rules[0].enabled, true);
  assert.equal(boolParsed.rules[1].enabled, false);
});

test('SPG-Wire treats false and 0 as false for includeKeepers', () => {
  const wireWithFalse = [
    '#No Keepers|Hockey|Test false flag',
    'A:stadium_rink|ice|54|26|6|1.4|4.3|2.65|1.25|1.38|#121a28|#38bdf8',
    'W:9.81|0.32|7.6|0.22|0.8|0.38',
    'C:skater|1|15.5|32|1.32|9.4|38|24|16',
    'B:puck|0.34|0.22|0.86|0.24',
    'R:goals|3|false|120|5|0.74|0.62|balanced_122',
  ].join('\n');
  assert.equal(parseSpgWire(wireWithFalse).rules.includeKeepers, false);
  assert.equal(
    parseSpgWire(wireWithFalse.replace('|false|', '|0|')).rules.includeKeepers,
    false
  );
});

test('SWG actor archetype aliases resolve both canonical SEED_ARCHETYPES IDs and legacy aliases', () => {
  const seedIds = new Set(SEED_ARCHETYPES.map((a) => a.id));
  for (const canonical of CANONICAL_ACTOR_ARCHETYPES) {
    assert.ok(seedIds.has(canonical), `Canonical archetype ${canonical} must exist in SEED_ARCHETYPES`);
  }
  assert.equal(ACTOR_ARCHETYPE_ALIASES.kestrel_mech, 'kestrel_walker');
  assert.equal(ACTOR_ARCHETYPE_ALIASES.monolith_sentinel, 'monolith_vessel');

  assert.equal(resolveActorArchetypeId('kestrel_walker'), 'kestrel_walker');
  assert.equal(resolveActorArchetypeId('kestrel_mech'), 'kestrel_walker');
  assert.equal(resolveActorArchetypeId('monolith_vessel'), 'monolith_vessel');
  assert.equal(resolveActorArchetypeId('monolith_sentinel'), 'monolith_vessel');
  assert.equal(resolveActorArchetypeId('unknown_actor'), null);
  assert.equal(resolveActorArchetypeId(''), null);
  assert.equal(resolveActorArchetypeId('   '), null);
  assert.equal(resolveActorArchetypeId(undefined), null);

  const warnings: unknown[][] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    const sanitized = sanitizeWorldGenome({
      name: 'Alias Test',
      actors: [
        { id: 'a1', archetypeId: 'kestrel_walker', motionMode: 'walk', count: 1, patrolRadius: 15, altitudeOffset: 0, scale: 1.2 },
        { id: 'a2', archetypeId: 'kestrel_mech', motionMode: 'walk', count: 1, patrolRadius: 15, altitudeOffset: 0, scale: 1.2 },
        { id: 'a3', archetypeId: 'monolith_sentinel', motionMode: 'flight', count: 1, patrolRadius: 20, altitudeOffset: 10, scale: 1.4 },
      ],
    });
    assert.deepEqual(
      sanitized.actors.map((a) => a.archetypeId),
      ['kestrel_walker', 'kestrel_walker', 'monolith_vessel']
    );

    const sanitizedCanonicalVessel = sanitizeWorldGenome({
      name: 'Canonical Vessel Test',
      actors: [
        { id: 'a4', archetypeId: 'monolith_vessel', motionMode: 'flight', count: 1, patrolRadius: 20, altitudeOffset: 10, scale: 1.4 },
      ],
    });
    assert.equal(sanitizedCanonicalVessel.actors[0].archetypeId, 'monolith_vessel');

    // Preserves custom_asset and aliases while dropping invalid actors with a warning
    const sanitizedMixed = sanitizeWorldGenome({
      name: 'Mixed Actor Test',
      actors: [
        { id: 'hero', archetypeId: 'custom_asset', motionMode: 'walk', count: 1, patrolRadius: 12, altitudeOffset: 0, scale: 1.1 },
        { id: 'bad', archetypeId: 'unknown_actor', motionMode: 'flight', count: 1, patrolRadius: 20, altitudeOffset: 8, scale: 1.0 },
        { id: 'alias', archetypeId: 'kestrel_mech', motionMode: 'walk', count: 1, patrolRadius: 16, altitudeOffset: 0, scale: 1.0 },
      ],
    });
    assert.deepEqual(
      sanitizedMixed.actors.map((a) => ({ id: a.id, archetypeId: a.archetypeId })),
      [
        { id: 'hero', archetypeId: 'custom_asset' },
        { id: 'alias', archetypeId: 'kestrel_walker' },
      ]
    );
    assert.ok(
      warnings.some((w) => String(w[0]).includes('unknown_actor')),
      'sanitizeWorldGenome must log a console.warn when dropping an unknown actor'
    );

    // Explicit actors array with only unknown IDs returns [] rather than injecting valkyrie_vtol
    const sanitizedOnlyUnknown = sanitizeWorldGenome({
      name: 'Only Unknown Actors',
      actors: [
        { id: 'bad1', archetypeId: 'nonexistent_rig', motionMode: 'flight', count: 1, patrolRadius: 20, altitudeOffset: 8, scale: 1.0 },
        { id: 'bad2', archetypeId: '   ', motionMode: 'walk', count: 1, patrolRadius: 15, altitudeOffset: 0, scale: 1.0 },
      ],
    });
    assert.deepEqual(sanitizedOnlyUnknown.actors, []);

    // Omitted actors still receives default valkyrie_vtol
    const sanitizedOmitted = sanitizeWorldGenome({ name: 'Omitted Actors' });
    assert.equal(sanitizedOmitted.actors.length, 1);
    assert.equal(sanitizedOmitted.actors[0].archetypeId, 'valkyrie_vtol');
  } finally {
    console.warn = origWarn;
  }
});

test('Deterministic fuzz test: reserved delimiters in string fields never inject records or shift columns across all 4 engines', () => {
  // 1. SMG
  for (const payload of ADVERSARIAL_SAMPLES) {
    const smg = structuredClone(SEED_ARCHETYPES[0]);
    smg.name = payload;
    smg.category = payload;
    smg.description = payload;
    smg.parts[0].id = payload;
    smg.parts[0].name = payload;
    const expected = sanitizeGenome(smg, smg.name);
    const wire = encodeSmgWire(smg);
    const lines = wire.split('\n');
    assert.equal(lines.length, 1 + expected.parts.length, 'SMG must not inject extra lines');
    assert.equal(lines[0].split('|').length, 4, 'SMG header must keep exact 4 columns');
    for (let i = 1; i < lines.length; i++) {
      assert.equal(lines[i].split('|').length, 8, 'SMG P: line must keep exact 8 columns');
    }
    const parsed = parseSmgWire(wire, expected.name);
    assert.equal(parsed.name, expected.name);
    assert.equal(parsed.category, expected.category);
    assert.equal(parsed.description, expected.description);
    assert.equal(parsed.parts.length, expected.parts.length);
    assert.equal(parsed.parts[0].id, expected.parts[0].id);
    assert.equal(parsed.parts[0].name, expected.parts[0].name);
  }

  // 2. SWG
  for (const payload of ADVERSARIAL_SAMPLES) {
    const swg = structuredClone(WORLD_ARCHETYPES[0]);
    swg.name = payload;
    swg.description = payload;
    swg.landmarks[0].id = payload;
    swg.landmarks[0].name = payload;
    swg.actors[0].id = payload;
    const expected = sanitizeWorldGenome(swg, swg.name);
    const wire = encodeSwgWire(swg);
    const lines = wire.split('\n');
    assert.equal(
      lines.length,
      4 + expected.landmarks.length + expected.actors.length,
      'SWG must not inject extra lines'
    );
    assert.equal(lines[0].split('|').length, 4, 'SWG header must keep exact 4 columns');
    const parsed = parseSwgWire(wire, expected.name);
    assert.equal(parsed.name, expected.name);
    assert.equal(parsed.description, expected.description);
    assert.equal(parsed.landmarks.length, expected.landmarks.length);
    assert.equal(parsed.landmarks[0].id, expected.landmarks[0].id);
    assert.equal(parsed.landmarks[0].name, expected.landmarks[0].name);
    assert.equal(parsed.actors.length, expected.actors.length);
    assert.equal(parsed.actors[0].id, expected.actors[0].id);
  }

  // 3. SPG
  for (const payload of ADVERSARIAL_SAMPLES) {
    const spg = structuredClone(GAME_TEMPLATES[1]); // has props
    spg.name = payload;
    spg.genre = payload;
    spg.pitch = payload;
    spg.homeTeam.name = payload;
    spg.awayTeam.name = payload;
    spg.props[0].id = payload;
    const expected = sanitizeGameGenome(spg, spg.name);
    const wire = encodeSpgWire(spg);
    const lines = wire.split('\n');
    assert.equal(lines.length, 8 + expected.props.length, 'SPG must not inject extra lines');
    assert.equal(lines[0].split('|').length, 3, 'SPG header must keep exact 3 columns');
    const parsed = parseSpgWire(wire, expected.name);
    assert.equal(parsed.name, expected.name);
    assert.equal(parsed.genre, expected.genre);
    assert.equal(parsed.pitch, expected.pitch);
    assert.equal(parsed.homeTeam.name, expected.homeTeam.name);
    assert.equal(parsed.awayTeam.name, expected.awayTeam.name);
    assert.equal(parsed.props.length, expected.props.length);
    assert.equal(parsed.props[0].id, expected.props[0].id);
  }

  // 4. ECS
  for (const payload of ADVERSARIAL_SAMPLES) {
    const ecs = structuredClone(ECS_GAME_CARTRIDGES[0]);
    ecs.name = payload;
    ecs.genre = payload;
    ecs.pitch = payload;
    ecs.controlsHint = payload;
    ecs.archetypes[0].name = payload;
    ecs.spawners[0].id = payload;
    ecs.rules[0].id = payload;
    ecs.rules[0].subjectTag = payload;
    const expected = sanitizeEcsGenome(ecs, ecs.name);
    const wire = encodeEcsWire(ecs);
    const lines = wire.split('\n');
    assert.equal(
      lines.length,
      2 + expected.archetypes.length + expected.spawners.length + expected.rules.length,
      'ECS must not inject extra lines'
    );
    assert.equal(lines[0].split('|').length, 4, 'ECS header must keep exact 4 columns');
    const parsed = parseEcsWire(wire, expected.name);
    assert.equal(parsed.name, expected.name);
    assert.equal(parsed.genre, expected.genre);
    assert.equal(parsed.pitch, expected.pitch);
    assert.equal(parsed.controlsHint, expected.controlsHint);
    assert.equal(parsed.archetypes.length, expected.archetypes.length);
    assert.equal(parsed.archetypes[0].name, expected.archetypes[0].name);
    assert.equal(parsed.spawners.length, expected.spawners.length);
    assert.equal(parsed.spawners[0].id, expected.spawners[0].id);
    assert.equal(parsed.rules.length, expected.rules.length);
    assert.equal(parsed.rules[0].id, expected.rules[0].id);
    assert.equal(parsed.rules[0].subjectTag, expected.rules[0].subjectTag);
  }
});

test('localAiRouter Wire validators fail closed with LocalAiError(422) on empty delimiters and non-numeric subfields', () => {
  const is422 = (err: unknown) => err instanceof LocalAiError && err.statusCode === 422;

  // SMG: empty coordinate subfields (,,,1) and non-numeric blend/material
  assert.throws(
    () =>
      assertValidSmgWireOutput(
        '#EmptyCoords|Prop|0,0|Bad\nP:core|Core|core|0|S|0.1|#ffffff,.4,.2,.1|,,,0.5,1,C;,,,0.4,1,C'
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidSmgWireOutput(
        '#BadBlend|Prop|0,0|Bad\nP:core|Core|core|0|S|NaN|#ffffff,.4,.2,.1|0,0,0,0.5,1,C;0,1,0,0.4,1,C'
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidSmgWireOutput(
        '#BadMat|Prop|0,0|Bad\nP:core|Core|core|0|S|0.1|#ffffff,rough,.2,.1|0,0,0,0.5,1,C;0,1,0,0.4,1,C'
      ),
    is422
  );

  // SWG: empty terrain delimiters T:,,,,,,, and non-numeric A:/B:/L: fields
  assert.throws(
    () =>
      assertValidSwgWireOutput(
        [
          '#EmptyTerrain|Mythic|0,0|Bad terrain',
          'T:,,,,,,,',
          'A:16.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
          'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
          'L:arch_1|Mirror Arch|MA|0,-16,1.3,0',
        ].join('\n')
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidSwgWireOutput(
        [
          '#BadLandmarkCoords|Mythic|0,0|Bad landmark',
          'T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35',
          'A:16.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
          'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
          'L:arch_1|Mirror Arch|MA|x,y,z,w',
        ].join('\n')
      ),
    is422
  );

  // SPG: empty physics delimiters W:||||| and non-numeric arena fields
  assert.throws(
    () =>
      assertValidSpgWireOutput(
        [
          '#EmptyPhysics|Hockey|Bad W',
          'A:stadium_rink|ice|54|26|6|1.4|22|3.2|1.2|1.8|#0b1020|#38bdf8',
          'W:|||||',
          'C:skater|78|14|32|1.35|7.5|16|10|18',
          'B:puck|0.28|0.32|0.4|0.2',
          'R:goals|3|1|180|5|0.7|0.6|balanced_122',
        ].join('\n')
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidSpgWireOutput(
        [
          '#BadArena|Hockey|Non-numeric arena',
          'A:stadium_rink|ice|wide|26|6|1.4|22|3.2|1.2|1.8|#0b1020|#38bdf8',
          'W:9.8|0.18|7.5|0.12|0.82|0.76',
          'C:skater|78|14|32|1.35|7.5|16|10|18',
          'B:puck|0.28|0.32|0.4|0.2',
          'R:goals|3|1|180|5|0.7|0.6|balanced_122',
        ].join('\n')
      ),
    is422
  );

  // ECS: non-numeric W: bounds, A: physics, S: count, G: amount
  assert.throws(
    () =>
      assertValidEcsWireOutput(
        [
          '#BadBounds|Space|Non-numeric bounds|WASD',
          'W:void_space|0|x,y,z|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
          'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,bolt,0.2|100|#38bdf8,#e0f2fe',
          'S:s_hero|hero|origin|1|0|0|0',
          'G:g_score|ON_DESTROY|enemy|any|SCORE|50|none',
        ].join('\n')
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidEcsWireOutput(
        [
          '#BadArchPhys|Space|Non-numeric physics|WASD',
          'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
          'A:hero|Viper|player|starfighter|dynamic|bad,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,bolt,0.2|100|#38bdf8,#e0f2fe',
          'S:s_hero|hero|origin|1|0|0|0',
          'G:g_score|ON_DESTROY|enemy|any|SCORE|50|none',
        ].join('\n')
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidEcsWireOutput(
        [
          '#BadRuleAmount|Space|Non-numeric rule amount|WASD',
          'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
          'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,bolt,0.2|100|#38bdf8,#e0f2fe',
          'S:s_hero|hero|origin|1|0|0|0',
          'G:g_score|ON_DESTROY|enemy|any|SCORE|fifty|none',
        ].join('\n')
      ),
    is422
  );
});

test('Inline and trailing triple backticks round-trip losslessly and pass validation across SMG, SWG, SPG, and ECS', () => {
  const backtickPayloads = [
    'Use ```code``` inline and literal %60',
    'Trailing fence ```',
    'Single `tick` plus ```block``` ending with ```',
  ];

  for (const text of backtickPayloads) {
    // 1. SMG
    const smg = structuredClone(SEED_ARCHETYPES[0]);
    smg.description = text;
    const expectedSmg = sanitizeGenome(smg, smg.name);
    const smgWire = encodeSmgWire(smg);
    assert.ok(!smgWire.includes('`'), `Encoded SMG-Wire must escape backticks: ${smgWire}`);
    for (const candidate of [smgWire, `\`\`\`smg-wire\n${smgWire}\n\`\`\``, `\`\`\`smg-wire\r\n${smgWire.replace(/\n/g, '\r\n')}\r\n\`\`\``]) {
      const validated = assertValidSmgWireOutput(candidate);
      assert.equal(validated, smgWire);
      const parsed = parseSmgWire(validated, expectedSmg.name);
      assert.equal(parsed.description, expectedSmg.description);
      assert.equal(parsed.parts.length, expectedSmg.parts.length);
    }

    // 2. SWG
    const swg = structuredClone(WORLD_ARCHETYPES[0]);
    swg.description = text;
    const expectedSwg = sanitizeWorldGenome(swg, swg.name);
    const swgWire = encodeSwgWire(swg);
    assert.ok(!swgWire.includes('`'), `Encoded SWG-Wire must escape backticks: ${swgWire}`);
    for (const candidate of [swgWire, `\`\`\`swg-wire\n${swgWire}\n\`\`\``, `\`\`\`swg-wire\r\n${swgWire.replace(/\n/g, '\r\n')}\r\n\`\`\``]) {
      const validated = assertValidSwgWireOutput(candidate);
      assert.equal(validated, swgWire);
      const parsed = parseSwgWire(validated, expectedSwg.name);
      assert.equal(parsed.description, expectedSwg.description);
      assert.deepEqual(parsed.terrain, expectedSwg.terrain);
      assert.equal(parsed.landmarks.length, expectedSwg.landmarks.length);
      assert.equal(parsed.actors.length, expectedSwg.actors.length);
    }

    // 3. SPG
    const spg = structuredClone(GAME_TEMPLATES[0]);
    spg.pitch = text;
    const expectedSpg = sanitizeGameGenome(spg, spg.name);
    const spgWire = encodeSpgWire(spg);
    assert.ok(!spgWire.includes('`'), `Encoded SPG-Wire must escape backticks: ${spgWire}`);
    for (const candidate of [spgWire, `\`\`\`spg-wire\n${spgWire}\n\`\`\``, `\`\`\`spg-wire\r\n${spgWire.replace(/\n/g, '\r\n')}\r\n\`\`\``]) {
      const validated = assertValidSpgWireOutput(candidate);
      assert.equal(validated, spgWire);
      const parsed = parseSpgWire(validated, expectedSpg.name);
      assert.equal(parsed.pitch, expectedSpg.pitch);
      assert.deepEqual(parsed.arena, expectedSpg.arena);
      assert.equal(parsed.props.length, expectedSpg.props.length);
    }

    // 4. ECS
    const ecs = structuredClone(ECS_GAME_CARTRIDGES[0]);
    ecs.controlsHint = text;
    const expectedEcs = sanitizeEcsGenome(ecs, ecs.name);
    const ecsWire = encodeEcsWire(ecs);
    assert.ok(!ecsWire.includes('`'), `Encoded ECS-Wire must escape backticks: ${ecsWire}`);
    for (const candidate of [ecsWire, `\`\`\`ecs-wire\n${ecsWire}\n\`\`\``, `\`\`\`ecs-wire\r\n${ecsWire.replace(/\n/g, '\r\n')}\r\n\`\`\``]) {
      const validated = assertValidEcsWireOutput(candidate);
      assert.equal(validated, ecsWire);
      const parsed = parseEcsWire(validated, expectedEcs.name);
      assert.equal(parsed.controlsHint, expectedEcs.controlsHint);
      assert.deepEqual(parsed.world, expectedEcs.world);
      assert.equal(parsed.archetypes.length, expectedEcs.archetypes.length);
      assert.equal(parsed.spawners.length, expectedEcs.spawners.length);
      assert.equal(parsed.rules.length, expectedEcs.rules.length);
    }
  }

  // Raw unescaped LLM output with inline and trailing triple backticks inside outer fences
  const rawFencedSmg = [
    '```smg-wire',
    '#Backtick Lantern|Prop|0.2,-0.1|Inline ```glow``` trailing ```',
    'P:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H',
    '```',
  ].join('\n');
  const validatedRawSmg = assertValidSmgWireOutput(rawFencedSmg);
  const parsedRawSmg = parseSmgWire(validatedRawSmg, 'Backtick Lantern');
  assert.equal(parsedRawSmg.description, 'Inline ```glow``` trailing ```');
  assert.equal(parsedRawSmg.parts.length, 1);
});

test('sanitizeEcsGenome normalizes hyphenated, punctuation-only, and duplicate IDs while remapping references and passing assertValidEcsWireOutput', () => {
  const base = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const playerTemplate = base.archetypes[0];
  const enemyTemplate = base.archetypes[1];
  const projTemplate = base.archetypes.find((a) => a.team === 'projectile')!;
  const pickupTemplate = base.archetypes.find((a) => a.team === 'pickup')!;

  const input = {
    ...base,
    name: 'Hyphen & Punctuation Remap',
    archetypes: [
      { ...playerTemplate, id: 'hero-ship', projectileId: 'plasma-bolt' },
      { ...projTemplate, id: 'plasma-bolt', projectileId: 'nonexistent-proj' },
      { ...enemyTemplate, id: '---', name: 'Punctuation Enemy', projectileId: 'none' },
      { ...enemyTemplate, id: '---', name: 'Duplicate Punctuation Enemy', projectileId: 'none' },
      { ...pickupTemplate, id: 'shield-cell!', projectileId: 'none' },
    ],
    spawners: [
      { ...base.spawners[0], id: 'sp_hero', archetypeId: 'hero-ship' },
      { ...base.spawners[1], id: 'sp_punct', archetypeId: '---', count: 4 },
      { ...base.spawners[1], id: 'sp_missing', archetypeId: 'missing-arch', count: 2 },
    ],
    rules: [
      {
        id: 'r_drop',
        enabled: true,
        trigger: 'ON_DESTROY' as const,
        subjectTag: '---',
        targetTag: 'hero-ship',
        effect: 'SPAWN_BURST' as const,
        amount: 1,
        spawnArchetypeId: 'shield-cell!',
      },
      {
        id: 'r_team_tags',
        enabled: true,
        trigger: 'ON_COLLIDE' as const,
        subjectTag: 'player',
        targetTag: 'enemy',
        effect: 'SCORE' as const,
        amount: 50,
        spawnArchetypeId: 'unknown-spawn',
      },
    ],
  };

  const sanitized = sanitizeEcsGenome(input, input.name);

  // Hyphenated and punctuation-only IDs produce non-empty canonical IDs; duplicates get unique fallback indices
  assert.deepEqual(
    sanitized.archetypes.map((a) => a.id),
    ['heroship', 'plasmabolt', 'arch_3', 'arch_4', 'shieldcell']
  );

  // projectileId remapped to canonical ID, unresolved falls back to 'none'
  assert.equal(sanitized.archetypes[0].projectileId, 'plasmabolt');
  assert.equal(sanitized.archetypes[1].projectileId, 'none');

  // Spawners retain valid references with canonical IDs (first mapping kept for duplicate "---") and drop unknown ones
  assert.deepEqual(
    sanitized.spawners.map((s) => ({ id: s.id, archetypeId: s.archetypeId })),
    [
      { id: 'sp_hero', archetypeId: 'heroship' },
      { id: 'sp_punct', archetypeId: 'arch_3' },
    ]
  );

  // Rules remap spawnArchetypeId and subjectTag/targetTag matching raw archetype IDs, while preserving team tags
  assert.equal(sanitized.rules[0].subjectTag, 'arch_3');
  assert.equal(sanitized.rules[0].targetTag, 'heroship');
  assert.equal(sanitized.rules[0].spawnArchetypeId, 'shieldcell');
  assert.equal(sanitized.rules[1].subjectTag, 'player');
  assert.equal(sanitized.rules[1].targetTag, 'enemy');
  assert.equal(sanitized.rules[1].spawnArchetypeId, 'none');

  // Encoded Wire must pass strict validator and round-trip cleanly
  const wire = encodeEcsWire(input);
  const validated = assertValidEcsWireOutput(wire);
  assert.equal(validated, wire);
  const parsed = parseEcsWire(validated, input.name);
  assert.deepEqual(parsed.archetypes, sanitized.archetypes);
  assert.deepEqual(parsed.spawners, sanitized.spawners);
  assert.deepEqual(parsed.rules, sanitized.rules);
});

test('sanitizeEcsGenome ignores null and primitive elements in world, archetypes, spawners, and rules without throwing', () => {
  const base = structuredClone(ECS_GAME_CARTRIDGES[0]);

  // Mixed valid + invalid entries
  const mixedInput = {
    ...base,
    world: null,
    archetypes: [null, 42, 'bad', ['nested'], base.archetypes[0], base.archetypes[1]],
    spawners: [null, 'oops', base.spawners[0]],
    rules: [null, 99, base.rules[0]],
  } as unknown as Parameters<typeof sanitizeEcsGenome>[0];

  const mixedSanitized = sanitizeEcsGenome(mixedInput, 'Mixed Guard Test');
  assert.equal(mixedSanitized.world.spaceType, base.world.spaceType);
  assert.equal(mixedSanitized.archetypes.length, 2);
  assert.equal(mixedSanitized.spawners.length, 1);
  assert.equal(mixedSanitized.rules.length, 1);
  const mixedWire = encodeEcsWire(mixedInput as unknown as Parameters<typeof encodeEcsWire>[0]);
  assert.equal(assertValidEcsWireOutput(mixedWire), mixedWire);

  // All-invalid archetypes and spawners fall back to playable defaults, while explicit empty rules stays empty
  const allInvalidInput = {
    name: 'All Invalid Arrays',
    world: 'not-an-object',
    archetypes: [null, undefined, 123, 'str'],
    spawners: [null, false, []],
    rules: [],
  } as unknown as Parameters<typeof sanitizeEcsGenome>[0];

  const fallbackSanitized = sanitizeEcsGenome(allInvalidInput, 'All Invalid Arrays');
  assert.ok(fallbackSanitized.archetypes.some((a) => a.team === 'player'));
  assert.ok(fallbackSanitized.spawners.length >= 1);
  assert.equal(fallbackSanitized.rules.length, 0);
});

test('parseSpgWireStrict round-trips all GAME_TEMPLATES and rejects empty input, missing sections, all 7 invalid enums, and non-finite/out-of-range numbers without cloning Northstar Pro Hockey', () => {
  // 1. All built-in templates round-trip cleanly through parseSpgWireStrict
  for (const tmpl of GAME_TEMPLATES) {
    const wire = encodeSpgWire(tmpl);
    const res = parseSpgWireStrict(wire, tmpl.name);
    assert.equal(
      res.ok,
      true,
      `Expected ${tmpl.id} to pass parseSpgWireStrict: ${!res.ok ? JSON.stringify(res.errors) : ''}`
    );
    if (res.ok) {
      assert.equal(res.genome.name, tmpl.name);
      assert.deepEqual(res.genome.arena, sanitizeGameGenome(tmpl, tmpl.name).arena);
      assert.deepEqual(res.genome.physics, sanitizeGameGenome(tmpl, tmpl.name).physics);
      assert.deepEqual(res.genome.actor, sanitizeGameGenome(tmpl, tmpl.name).actor);
      assert.deepEqual(res.genome.ball, sanitizeGameGenome(tmpl, tmpl.name).ball);
      assert.deepEqual(res.genome.rules, sanitizeGameGenome(tmpl, tmpl.name).rules);
      assert.equal(res.genome.props.length, tmpl.props.length);
    }
  }

  // 2. Empty and whitespace-only input fails closed
  for (const empty of ['', '   \n  ', '```spg-wire\n```']) {
    const res = parseSpgWireStrict(empty);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.errors.length >= 1);
      assert.equal(res.errors[0].section, 'document');
    }
  }

  const validLines = [
    '#Arena Test|Sports|Strict test',
    'A:stadium_rink|ice|54|26|6|1.4|4.3|2.65|1.25|1.38|#121a28|#38bdf8',
    'W:9.81|0.32|7.6|0.22|0.8|0.38',
    'C:skater|1|15.5|32|1.32|9.4|38|24|16',
    'B:puck|0.34|0.22|0.86|0.24',
    'R:goals|3|1|120|5|0.74|0.62|balanced_122',
    'P:bm1|bumper|0|0|1.5|1.2|0|1.3',
  ];

  // 3. Missing required sections A:, W:, C:, B:, R:
  for (const prefix of ['A:', 'W:', 'C:', 'B:', 'R:']) {
    const truncated = validLines.filter((l) => !l.startsWith(prefix)).join('\n');
    const res = parseSpgWireStrict(truncated);
    assert.equal(res.ok, false, `Expected missing ${prefix} to fail`);
    if (!res.ok) {
      assert.ok(
        res.errors.some((e) => e.field === 'section' && e.message.includes(prefix)),
        `Expected missing section error for ${prefix}, got ${JSON.stringify(res.errors)}`
      );
    }
  }

  // 4. All 7 SPG-Wire enum violations fail with line number and allowedValues
  const spgEnumMutations: Array<{
    label: string;
    lineIdx: number;
    from: string;
    to: string;
    field: string;
  }> = [
    { label: 'ArenaShape', lineIdx: 1, from: 'stadium_rink', to: 'hex_dome', field: 'shape' },
    { label: 'SurfaceMaterial', lineIdx: 1, from: '|ice|', to: '|lava|', field: 'surface' },
    { label: 'ActorChassis', lineIdx: 3, from: 'skater', to: 'dragon', field: 'chassis' },
    { label: 'BallKind', lineIdx: 4, from: 'puck', to: 'cube', field: 'kind' },
    { label: 'GameRuleMode', lineIdx: 5, from: 'goals', to: 'capture_flag', field: 'mode' },
    { label: 'TacticalPolicyId', lineIdx: 5, from: 'balanced_122', to: 'yolo_rush', field: 'tactic' },
    { label: 'ArenaPropKind', lineIdx: 6, from: 'bumper', to: 'black_hole', field: 'kind' },
  ];

  for (const m of spgEnumMutations) {
    const mutated = [...validLines];
    mutated[m.lineIdx] = mutated[m.lineIdx].replace(m.from, m.to);
    const res = parseSpgWireStrict(mutated.join('\n'));
    assert.equal(res.ok, false, `Expected invalid ${m.label} to fail`);
    if (!res.ok) {
      const err = res.errors.find((e) => e.field === m.field);
      assert.ok(err, `Expected error on field ${m.field}, got ${JSON.stringify(res.errors)}`);
      assert.equal(err.line, m.lineIdx + 1);
      assert.ok(Array.isArray(err.allowedValues) && err.allowedValues.length > 0);
    }
  }

  // 5. Non-finite and out-of-range numbers fail closed
  const badNumeric = [...validLines];
  badNumeric[1] = badNumeric[1].replace('|54|', '|999|');
  badNumeric[2] = badNumeric[2].replace('9.81', 'NaN');
  const numRes = parseSpgWireStrict(badNumeric.join('\n'));
  assert.equal(numRes.ok, false);
  if (!numRes.ok) {
    assert.ok(numRes.errors.some((e) => e.line === 2 && e.field === 'length'));
    assert.ok(numRes.errors.some((e) => e.line === 3 && e.field === 'gravity'));
  }
});

test('parseEcsWireStrict round-trips all ECS_GAME_CARTRIDGES and rejects empty input, missing sections/player, all 12 invalid enums, and non-finite/out-of-range numbers without cloning Nebula Viper 6DoF', () => {
  // 1. All built-in cartridges round-trip cleanly through parseEcsWireStrict
  for (const cart of ECS_GAME_CARTRIDGES) {
    const wire = encodeEcsWire(cart);
    const res = parseEcsWireStrict(wire, cart.name);
    assert.equal(
      res.ok,
      true,
      `Expected ${cart.id} to pass parseEcsWireStrict: ${!res.ok ? JSON.stringify(res.errors) : ''}`
    );
    if (res.ok) {
      const expected = sanitizeEcsGenome(cart, cart.name);
      assert.equal(res.genome.name, expected.name);
      assert.deepEqual(res.genome.world, expected.world);
      assert.deepEqual(res.genome.archetypes, expected.archetypes);
      assert.deepEqual(res.genome.spawners, expected.spawners);
      assert.deepEqual(res.genome.rules, expected.rules);
    }
  }

  // 2. Empty / whitespace input fails closed
  for (const empty of ['', '  \n\t ', '```ecs-wire\n```']) {
    const res = parseEcsWireStrict(empty);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.errors.length >= 1);
      assert.equal(res.errors[0].section, 'document');
    }
  }

  const validLines = [
    '#Strict ECS|Space|Testing strict parser|WASD',
    'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
    'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,none,0.2|100|#38bdf8,#e0f2fe',
    'A:drone|Drone|enemy|drone_orbiter|dynamic|1.0,1.0,1,0.4,0.3,0|none,10,0|orbiter_kiter|none,none,0.5|40|#f43f5e,#fda4af',
    'S:s_hero|hero|origin|1|0|0|0',
    'G:g_score|ON_DESTROY|enemy|any|SCORE|50|none',
  ];

  // 3. Missing required sections W:, A:, S: (zero G: rules is valid to match sanitizeEcsGenome)
  for (const prefix of ['W:', 'A:', 'S:']) {
    const truncated = validLines.filter((l) => !l.startsWith(prefix)).join('\n');
    const res = parseEcsWireStrict(truncated);
    assert.equal(res.ok, false, `Expected missing ${prefix} to fail`);
    if (!res.ok) {
      assert.ok(
        res.errors.some((e) => e.field === 'section' && e.message.includes(prefix)),
        `Expected missing section error for ${prefix}, got ${JSON.stringify(res.errors)}`
      );
    }
  }

  // 4. Missing player archetype fails closed without substituting Nebula Viper 6DoF
  const noPlayer = validLines.map((l) => l.replace('|player|', '|enemy|')).join('\n');
  const noPlayerRes = parseEcsWireStrict(noPlayer);
  assert.equal(noPlayerRes.ok, false);
  if (!noPlayerRes.ok) {
    assert.ok(
      noPlayerRes.errors.some(
        (e) => e.section === 'A' && e.field === 'team' && /player/i.test(e.message)
      ),
      `Expected missing player archetype error, got ${JSON.stringify(noPlayerRes.errors)}`
    );
  }

  // 5. All 12 ECS-Wire enum violations fail with accurate line number and allowedValues
  const ecsEnumMutations: Array<{
    label: string;
    lineIdx: number;
    from: string;
    to: string;
    field: string;
  }> = [
    { label: 'EcsSpaceType', lineIdx: 1, from: 'void_space', to: 'void_arena', field: 'spaceType' },
    { label: 'EcsCameraRig', lineIdx: 1, from: 'flight_6dof', to: 'vr_helmet', field: 'cameraRig' },
    { label: 'EcsWinRule', lineIdx: 1, from: 'score_target', to: 'infinite_loop', field: 'winRule' },
    { label: 'EcsTeamTag', lineIdx: 3, from: '|enemy|', to: '|boss_mob|', field: 'team' },
    { label: 'EcsSilhouetteKind', lineIdx: 2, from: 'starfighter', to: 'submarine', field: 'silhouette' },
    { label: 'EcsBodyKind', lineIdx: 2, from: 'dynamic', to: 'ethereal', field: 'body' },
    { label: 'EcsControllerKind', lineIdx: 2, from: 'flight_3d', to: 'tank_treads', field: 'controller' },
    { label: 'EcsAiBrainKind', lineIdx: 3, from: 'orbiter_kiter', to: 'hive_mind', field: 'aiBrain' },
    { label: 'EcsWeaponKind', lineIdx: 2, from: 'rapid_blaster', to: 'bfg_9000', field: 'weapon' },
    { label: 'EcsSpawnPattern', lineIdx: 4, from: 'origin', to: 'spiral_galaxy', field: 'pattern' },
    { label: 'EcsTriggerKind', lineIdx: 5, from: 'ON_DESTROY', to: 'ON_JUMP', field: 'trigger' },
    { label: 'EcsEffectKind', lineIdx: 5, from: 'SCORE', to: 'TELEPORT', field: 'effect' },
  ];

  for (const m of ecsEnumMutations) {
    const mutated = [...validLines];
    mutated[m.lineIdx] = mutated[m.lineIdx].replace(m.from, m.to);
    const res = parseEcsWireStrict(mutated.join('\n'));
    assert.equal(res.ok, false, `Expected invalid ${m.label} to fail`);
    if (!res.ok) {
      const err = res.errors.find((e) => e.field === m.field);
      assert.ok(err, `Expected error on field ${m.field}, got ${JSON.stringify(res.errors)}`);
      assert.equal(err.line, m.lineIdx + 1);
      assert.ok(Array.isArray(err.allowedValues) && err.allowedValues.length > 0);
    }
  }

  // 6. Non-finite and out-of-range numbers fail closed
  const badNum = [...validLines];
  badNum[1] = badNum[1].replace('50,30,50', '50,Infinity,50');
  badNum[2] = badNum[2].replace('|100|', '|9999|');
  const badNumRes = parseEcsWireStrict(badNum.join('\n'));
  assert.equal(badNumRes.ok, false);
  if (!badNumRes.ok) {
    assert.ok(badNumRes.errors.some((e) => e.line === 2 && e.field === 'boundY'));
    assert.ok(badNumRes.errors.some((e) => e.line === 3 && e.field === 'hp'));
  }
});

test('wireCodecCore strict validation helpers preserve line numbers and reject invalid booleans, hex colors, enums, and ranges', () => {
  const indexed = splitIndexedWireLines('\n```smg-wire\n#Header|Cat|0,0|Desc\n\nP:core|Core|core|0|S|0.1|#112233,.4,.2,.1|0,0,0,.3,1,C;0,1,0,.2,1,C\n```\n');
  assert.deepEqual(indexed, [
    { lineNumber: 3, text: '#Header|Cat|0,0|Desc' },
    { lineNumber: 5, text: 'P:core|Core|core|0|S|0.1|#112233,.4,.2,.1|0,0,0,.3,1,C;0,1,0,.2,1,C' },
  ]);

  assert.equal(parseStrictWireBoolean('0'), false);
  assert.equal(parseStrictWireBoolean('false'), false);
  assert.equal(parseStrictWireBoolean('NO'), false);
  assert.equal(parseStrictWireBoolean('off'), false);
  assert.equal(parseStrictWireBoolean('1'), true);
  assert.equal(parseStrictWireBoolean('TRUE'), true);
  assert.equal(parseStrictWireBoolean('yes'), true);
  assert.equal(parseStrictWireBoolean('on'), true);
  assert.equal(parseStrictWireBoolean('maybe'), null);
  assert.equal(parseStrictWireBoolean(''), null);
  assert.equal(parseStrictWireBoolean(undefined), null);

  assert.equal(isStrictHexColor('#a1B2c3'), true);
  assert.equal(isStrictHexColor('#fff'), false);
  assert.equal(isStrictHexColor('112233'), false);
  assert.equal(isStrictHexColor('#gggggg'), false);

  const errors: WireValidationError[] = [];
  assert.equal(validateWireEnum(errors, 2, 'P', 'role', 'core', ['core', 'limb'] as const), 'core');
  assert.equal(validateWireEnum(errors, 2, 'P', 'role', 'invalid', ['core', 'limb'] as const), null);
  assert.equal(validateWireNumberRange(errors, 3, 'T', 'elevation', '18', 6, 34), 18);
  assert.equal(validateWireNumberRange(errors, 3, 'T', 'elevation', '99', 6, 34), null);
  assert.equal(validateWireNumberRange(errors, 3, 'T', 'elevation', 'NaN', 6, 34), null);
  assert.equal(validateWireHexColor(errors, 4, 'A', 'fogColor', '#123456'), '#123456');
  assert.equal(validateWireHexColor(errors, 4, 'A', 'fogColor', '#123'), null);
  assert.equal(validateWireBoolean(errors, 5, 'P', 'mirrorX', '1'), true);
  assert.equal(validateWireBoolean(errors, 5, 'P', 'mirrorX', 'yep'), null);
  assert.equal(errors.length, 5);
});

test('parseSmgWireStrict round-trips all SEED_ARCHETYPES and fails closed on empty, unknown prefix, malformed columns/nodes, invalid enums/booleans/hex/numbers, and zero-part documents', () => {
  // 1. All built-in SEED_ARCHETYPES round-trip cleanly (raw and fenced)
  for (const arch of SEED_ARCHETYPES) {
    const expected = sanitizeGenome(arch, arch.name);
    const wire = encodeSmgWire(arch);
    for (const candidate of [wire, `\`\`\`smg-wire\n${wire}\n\`\`\``]) {
      const res = parseSmgWireStrict(candidate, arch.name);
      assert.equal(
        res.ok,
        true,
        `Expected ${arch.id} to pass parseSmgWireStrict: ${!res.ok ? JSON.stringify(res.errors) : ''}`
      );
      if (res.ok) {
        assert.equal(res.genome.name, expected.name);
        assert.equal(res.genome.category, expected.category);
        assert.equal(res.genome.description, expected.description);
        assert.deepEqual(res.genome.latentCoords, expected.latentCoords);
        assert.equal(res.genome.parts.length, expected.parts.length);
      }
    }
  }

  // 2. Empty / whitespace / empty fence fails closed
  for (const empty of ['', '  \n\t ', '```smg-wire\n```']) {
    const res = parseSmgWireStrict(empty);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errors[0].section, 'document');
    }
  }

  // 3. Zero-part document fails closed without fabricating Central Core
  const headerOnly = parseSmgWireStrict('#Ghost|Prop|0,0|No parts here');
  assert.equal(headerOnly.ok, false);
  if (!headerOnly.ok) {
    assert.ok(headerOnly.errors.some((e) => e.section === 'document' && e.field === 'parts'));
  }

  const validPart =
    'P:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H';

  // 4. Unknown prefix
  const unknownPrefix = parseSmgWireStrict(`#Test|Prop|0,0|Desc\nX:bogus|line\n${validPart}`);
  assert.equal(unknownPrefix.ok, false);
  if (!unknownPrefix.ok) {
    assert.ok(unknownPrefix.errors.some((e) => e.line === 2 && e.field === 'prefix'));
  }

  // 5. Fewer than 8 columns on P: and P-:
  for (const shortLine of ['P:body|Body|core|0|S', 'P-:cut|Cut|armor|0']) {
    const res = parseSmgWireStrict(`#Test|Prop|0,0|Desc\n${shortLine}`);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.errors.some((e) => e.line === 2 && e.field === 'columns'));
    }
  }

  // 6. Fewer than 2 valid nodes
  const singleNode = parseSmgWireStrict(
    '#Test|Prop|0,0|Desc\nP:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H'
  );
  assert.equal(singleNode.ok, false);
  if (!singleNode.ok) {
    assert.ok(singleNode.errors.some((e) => e.line === 2 && e.field === 'nodes'));
  }

  // 7. Unknown profile, unknown role, invalid topology, invalid boolean, invalid hex, non-finite & out-of-range numbers
  const badFields = parseSmgWireStrict(
    '#Test|Prop|2.5,0|Desc\nP:body|Body|wingman|maybe|Q|9.9|nothex,2.0,-0.5,NaN|0,0.2,0,0.35,1,Z;0,99,0,0,1,H'
  );
  assert.equal(badFields.ok, false);
  if (!badFields.ok) {
    const fields = new Set(badFields.errors.map((e) => e.field));
    assert.ok(fields.has('latentCoords.x'));
    assert.ok(fields.has('role'));
    assert.ok(fields.has('mirrorX'));
    assert.ok(fields.has('topology'));
    assert.ok(fields.has('blendSmoothness'));
    assert.ok(fields.has('material.color'));
    assert.ok(fields.has('material.roughness'));
    assert.ok(fields.has('material.metalness'));
    assert.ok(fields.has('material.clearcoat'));
    assert.ok(fields.has('nodes[0].profile'));
    assert.ok(fields.has('nodes[1].y'));
    assert.ok(fields.has('nodes[1].radius'));
  }
});

test('parseSwgWireStrict round-trips all WORLD_ARCHETYPES, resolves actor aliases, allows zero E: lines, and fails closed on missing sections or invalid tokens', () => {
  // 1. All built-in WORLD_ARCHETYPES round-trip cleanly (raw and fenced)
  for (const world of WORLD_ARCHETYPES) {
    const expected = sanitizeWorldGenome(world, world.name);
    const wire = encodeSwgWire(world);
    for (const candidate of [wire, `\`\`\`swg-wire\n${wire}\n\`\`\``]) {
      const res = parseSwgWireStrict(candidate, world.name);
      assert.equal(
        res.ok,
        true,
        `Expected ${world.id} to pass parseSwgWireStrict: ${!res.ok ? JSON.stringify(res.errors) : ''}`
      );
      if (res.ok) {
        assert.equal(res.genome.name, expected.name);
        assert.deepEqual(res.genome.terrain, expected.terrain);
        assert.deepEqual(res.genome.atmosphere, expected.atmosphere);
        assert.deepEqual(res.genome.biome, expected.biome);
        assert.deepEqual(res.genome.landmarks, expected.landmarks);
        assert.deepEqual(res.genome.actors, expected.actors);
      }
    }
  }

  // 2. Empty / whitespace / empty fence fails closed
  for (const empty of ['', '   \n ', '```swg-wire\n```']) {
    const res = parseSwgWireStrict(empty);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.errors[0].section, 'document');
    }
  }

  const validLines = [
    '#Starlight Basin|Alpine Fantasy|-0.2,0.5|Alpine basin under indigo stars',
    'T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35',
    'A:22.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
    'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
    'L:arch_1|Mirror Arch|MA|0,-16,1.3,0',
    'E:act_1|kestrel_mech|walk|1,18,0,1.2',
    'E:act_2|monolith_sentinel|flight|2,24,10,1.4',
  ];

  // 3. Resolves legacy actor aliases kestrel_mech -> kestrel_walker and monolith_sentinel -> monolith_vessel
  const aliasRes = parseSwgWireStrict(validLines.join('\n'));
  assert.equal(aliasRes.ok, true);
  if (aliasRes.ok) {
    assert.deepEqual(
      aliasRes.genome.actors.map((a) => a.archetypeId),
      ['kestrel_walker', 'monolith_vessel']
    );
  }

  // 4. Zero E: actor lines is valid and does NOT fabricate valkyrie_vtol
  const noActorsRes = parseSwgWireStrict(validLines.filter((l) => !l.startsWith('E:')).join('\n'));
  assert.equal(noActorsRes.ok, true);
  if (noActorsRes.ok) {
    assert.deepEqual(noActorsRes.genome.actors, []);
  }

  // 5. Missing required sections T:, A:, B:, L:
  for (const prefix of ['T:', 'A:', 'B:', 'L:']) {
    const truncated = validLines.filter((l) => !l.startsWith(prefix)).join('\n');
    const res = parseSwgWireStrict(truncated);
    assert.equal(res.ok, false, `Expected missing ${prefix} to fail`);
    if (!res.ok) {
      assert.ok(
        res.errors.some((e) => e.field === 'section' && e.message.includes(prefix)),
        `Expected missing section error for ${prefix}, got ${JSON.stringify(res.errors)}`
      );
    }
  }

  // 6. Unknown prefix
  const badPrefix = parseSwgWireStrict([...validLines, 'Z:unexpected|line'].join('\n'));
  assert.equal(badPrefix.ok, false);
  if (!badPrefix.ok) {
    assert.ok(badPrefix.errors.some((e) => e.line === 8 && e.field === 'prefix'));
  }

  // 7. Unknown water, flora, landmark, motion, actor tokens, invalid hex, and out-of-range numbers
  const swgMutations: Array<{
    label: string;
    lineIdx: number;
    from: string;
    to: string;
    field: string;
  }> = [
    { label: 'WaterStyle', lineIdx: 2, from: ',OC,', to: ',XX,', field: 'waterStyle' },
    { label: 'FloraStyle', lineIdx: 3, from: ',PN,', to: ',ZZ,', field: 'floraStyle' },
    { label: 'LandmarkKind', lineIdx: 4, from: '|MA|', to: '|QQ|', field: 'kind' },
    { label: 'MotionMode', lineIdx: 5, from: '|walk|', to: '|teleport|', field: 'motionMode' },
    { label: 'ActorArchetype', lineIdx: 5, from: '|kestrel_mech|', to: '|dragon_boss|', field: 'archetypeId' },
    { label: 'HexColor', lineIdx: 2, from: '#0b132b', to: '#123', field: 'skyZenith' },
    { label: 'OutOfRangeElevation', lineIdx: 1, from: ',22,', to: ',999,', field: 'elevation' },
  ];

  for (const m of swgMutations) {
    const mutated = [...validLines];
    mutated[m.lineIdx] = mutated[m.lineIdx].replace(m.from, m.to);
    const res = parseSwgWireStrict(mutated.join('\n'));
    assert.equal(res.ok, false, `Expected invalid ${m.label} to fail`);
    if (!res.ok) {
      const err = res.errors.find((e) => e.field === m.field);
      assert.ok(err, `Expected error on field ${m.field}, got ${JSON.stringify(res.errors)}`);
      assert.equal(err.line, m.lineIdx + 1);
    }
  }
});

test('escapeWireField defensively coerces non-string inputs and sanitizeWorldGenome guards null/non-object/non-string genre for encodeSwgWire', () => {
  // escapeWireField never throws TypeError on non-string values
  assert.equal(escapeWireField(null), '');
  assert.equal(escapeWireField(undefined), '');
  assert.equal(escapeWireField(123), '123');
  assert.equal(escapeWireField(0), '0');
  assert.equal(escapeWireField(false), 'false');
  assert.equal(escapeWireField({ toString: () => 'a|b,c;d' }), 'a%7Cb%2Cc%3Bd');

  // sanitizeWorldGenome handles { genre: 123 }, null, undefined, and non-object inputs safely
  const numericGenre = sanitizeWorldGenome(
    { genre: 123 } as unknown as Parameters<typeof sanitizeWorldGenome>[0]
  );
  assert.equal(numericGenre.genre, 'Alpine Fantasy');
  const numericGenreWire = encodeSwgWire(numericGenre);
  const parsedNumeric = parseSwgWireStrict(numericGenreWire);
  assert.equal(parsedNumeric.ok, true);

  const nullWorld = sanitizeWorldGenome(null);
  assert.equal(nullWorld.genre, 'Alpine Fantasy');
  const nullWorldWire = encodeSwgWire(nullWorld);
  const parsedNull = parseSwgWireStrict(nullWorldWire);
  assert.equal(parsedNull.ok, true);

  const primitiveWorld = sanitizeWorldGenome(
    'not-an-object' as unknown as Parameters<typeof sanitizeWorldGenome>[0]
  );
  assert.equal(primitiveWorld.genre, 'Alpine Fantasy');
  assert.equal(parseSwgWireStrict(encodeSwgWire(primitiveWorld)).ok, true);
});

test('all four strict Wire parsers reject duplicate singleton sections and trailing corrupted W:NaN lines', () => {
  const trailingBadW = 'W:NaN|NaN|NaN|NaN|NaN|NaN';

  // 1. SMG: duplicate # header and trailing W:NaN
  const smgWire = encodeSmgWire(SEED_ARCHETYPES[0]);
  const smgDupHeader = parseSmgWireStrict(`${smgWire}\n#Duplicate|Prop|0,0|Extra header`);
  assert.equal(smgDupHeader.ok, false);
  if (!smgDupHeader.ok) {
    assert.ok(smgDupHeader.errors.some((e) => e.section === '#' && e.field === 'section'));
  }
  assert.equal(parseSmgWireStrict(`${smgWire}\n${trailingBadW}`).ok, false);

  // 2. SWG: duplicate #, T:, A:, B: and trailing W:NaN
  const swgLines = encodeSwgWire(WORLD_ARCHETYPES[0]).split('\n');
  for (const prefix of ['#', 'T:', 'A:', 'B:'] as const) {
    const dupLine = swgLines.find((l) => l.startsWith(prefix))!;
    const res = parseSwgWireStrict([...swgLines, dupLine].join('\n'));
    assert.equal(res.ok, false, `Expected duplicate SWG ${prefix} to fail`);
    if (!res.ok) {
      assert.ok(res.errors.some((e) => e.field === 'section' && /duplicate/i.test(e.message)));
    }
  }
  assert.equal(parseSwgWireStrict([...swgLines, trailingBadW].join('\n')).ok, false);

  // 3. SPG: duplicate #, A:, W:, C:, B:, R:, H:, V: and trailing W:NaN
  const spgLines = encodeSpgWire(GAME_TEMPLATES[0]).split('\n');
  for (const prefix of ['#', 'A:', 'W:', 'C:', 'B:', 'R:', 'H:', 'V:'] as const) {
    const dupLine = spgLines.find((l) => l.startsWith(prefix))!;
    const res = parseSpgWireStrict([...spgLines, dupLine].join('\n'));
    assert.equal(res.ok, false, `Expected duplicate SPG ${prefix} to fail`);
    if (!res.ok) {
      assert.ok(res.errors.some((e) => e.field === 'section' && /duplicate/i.test(e.message)));
    }
  }
  const spgTrailingBadW = parseSpgWireStrict([...spgLines, trailingBadW].join('\n'));
  assert.equal(spgTrailingBadW.ok, false);
  if (!spgTrailingBadW.ok) {
    assert.ok(spgTrailingBadW.errors.some((e) => e.section === 'W' && e.field === 'section'));
  }

  // 4. ECS: duplicate #, W: and trailing W:NaN
  const ecsLines = encodeEcsWire(ECS_GAME_CARTRIDGES[0]).split('\n');
  for (const prefix of ['#', 'W:'] as const) {
    const dupLine = ecsLines.find((l) => l.startsWith(prefix))!;
    const res = parseEcsWireStrict([...ecsLines, dupLine].join('\n'));
    assert.equal(res.ok, false, `Expected duplicate ECS ${prefix} to fail`);
    if (!res.ok) {
      assert.ok(res.errors.some((e) => e.field === 'section' && /duplicate/i.test(e.message)));
    }
  }
  const ecsTrailingBadW = parseEcsWireStrict([...ecsLines, trailingBadW].join('\n'));
  assert.equal(ecsTrailingBadW.ok, false);
  if (!ecsTrailingBadW.ok) {
    assert.ok(ecsTrailingBadW.errors.some((e) => e.section === 'W' && e.field === 'section'));
  }
});

test('wireCodecCore hardens numeric parsing (decimal-only, -0 -> 0), non-string stripWireCodeFences, and decodeTrimmedWireField', () => {
  // Reject non-decimal radix literals
  for (const nonDecimal of ['0x10', '0X1F', '0o10', '0O77', '0b101', '0B11', ' 0x10 ', '-0x10']) {
    assert.equal(
      parseStrictFiniteNumber(nonDecimal),
      null,
      `Expected non-decimal literal '${nonDecimal}' to be rejected`
    );
  }

  // Normalize -0 to +0
  for (const negZero of ['-0', '-0.0', '-0.00', '-0e5', ' -0 ']) {
    const parsed = parseStrictFiniteNumber(negZero);
    assert.equal(parsed, 0);
    assert.ok(Object.is(parsed, 0), `Expected '${negZero}' to normalize to +0, not -0`);
  }

  // Valid decimal and scientific notation still parse
  assert.equal(parseStrictFiniteNumber('1e-3'), 0.001);
  assert.equal(parseStrictFiniteNumber('2.5E+2'), 250);
  assert.equal(parseStrictFiniteNumber('+.25'), 0.25);

  // stripWireCodeFences and splitWireLines/splitIndexedWireLines are null/non-string safe
  for (const nonStr of [null, undefined, 42, {}, []]) {
    assert.equal(stripWireCodeFences(nonStr), '');
    assert.deepEqual(splitWireLines(nonStr), []);
    assert.deepEqual(splitIndexedWireLines(nonStr), []);
  }

  // decodeTrimmedWireField unescapes BEFORE trimming so escaped whitespace cannot bypass empty checks
  assert.equal(decodeTrimmedWireField('%0A'), '');
  assert.equal(decodeTrimmedWireField('  %0D%0A  '), '');
  assert.equal(decodeTrimmedWireField('  hello%7Cworld%0A  '), 'hello|world');
  assert.equal(decodeTrimmedWireField(null), '');
});

test('SMG-Wire preserves branching SemanticPart.edges and custom SemanticNode.id while omitting defaults and staying backwards-compatible with 8-column P: lines', () => {
  const branching = structuredClone(SEED_ARCHETYPES[0]);
  branching.name = 'Branching Coral';
  branching.parts = [
    {
      id: 'trunk',
      name: 'Forked Trunk',
      role: 'core',
      mirrorX: false,
      topology: 'sdf_smooth',
      booleanOp: 'add',
      blendSmoothness: 0.14,
      material: { color: '#3b5c7d', roughness: 0.35, metalness: 0.5, clearcoat: 0.2 },
      nodes: [
        { id: 'root_base', pos: [0, 0.1, 0], radius: 0.28, aspect: 1, profile: 'circle', sharpness: 0.15, roll: 0 },
        { id: 'fork_hub', pos: [0, 0.8, 0], radius: 0.22, aspect: 1, profile: 'hex', sharpness: 0.25, roll: 0.1 },
        { id: 'left,tip|1', pos: [-0.45, 1.4, 0], radius: 0.12, aspect: 1, profile: 'diamond', sharpness: 0.4, roll: 0 },
        { id: 'right_tip', pos: [0.45, 1.4, 0], radius: 0.12, aspect: 1, profile: 'diamond', sharpness: 0.4, roll: 0 },
      ],
      edges: [
        [0, 1],
        [1, 2],
        [1, 3],
      ],
    },
    {
      id: 'simple',
      name: 'Default Spine',
      role: 'limb',
      mirrorX: true,
      topology: 'loft',
      booleanOp: 'add',
      blendSmoothness: 0.1,
      material: { color: '#aeb7c2', roughness: 0.3, metalness: 0.8, clearcoat: 0.1 },
      nodes: [
        { id: 'simple_0', pos: [0.2, 0.2, 0], radius: 0.1, aspect: 1, profile: 'circle', sharpness: 0.15, roll: 0 },
        { id: 'simple_1', pos: [0.2, 0.9, 0], radius: 0.08, aspect: 1, profile: 'circle', sharpness: 0.15, roll: 0 },
      ],
    },
  ];

  const expected = sanitizeGenome(branching, branching.name);
  const wire = encodeSmgWire(branching);
  const wireLines = wire.split('\n');

  // Part 0 has edges (9 pipe columns) and custom node IDs (9 comma fields)
  assert.equal(wireLines[1].split('|').length, 9);
  assert.equal(wireLines[1].split('|')[8], '0-1,1-2,1-3');

  // Part 1 matches defaults: omits 9th pipe column and 9th node field for token economy
  const defaultPartCols = wireLines[2].split('|');
  assert.equal(defaultPartCols.length, 8);
  for (const nodeToken of defaultPartCols[7].split(';')) {
    assert.equal(nodeToken.split(',').length, 6);
  }

  // Round-trip through lenient, strict, and router validator
  assert.equal(assertValidSmgWireOutput(wire), wire);
  const lenient = parseSmgWire(wire, branching.name);
  const strict = parseSmgWireStrict(wire, branching.name);
  assert.equal(strict.ok, true);

  assert.deepEqual(lenient.parts[0].edges, expected.parts[0].edges);
  assert.deepEqual(
    lenient.parts[0].nodes.map((n) => n.id),
    expected.parts[0].nodes.map((n) => n.id)
  );
  assert.equal(lenient.parts[1].edges, undefined);
  assert.deepEqual(
    lenient.parts[1].nodes.map((n) => n.id),
    ['simple_0', 'simple_1']
  );

  if (strict.ok) {
    assert.deepEqual(strict.genome.parts[0].edges, expected.parts[0].edges);
    assert.deepEqual(
      strict.genome.parts[0].nodes.map((n) => n.id),
      expected.parts[0].nodes.map((n) => n.id)
    );
    assert.equal(strict.genome.parts[1].edges, undefined);
  }

  // Backwards compatibility with legacy 8-column SMG-Wire documents
  const legacy8Col = [
    '#Legacy Form|Prop|0,0|Eight column document',
    'P:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H',
  ].join('\n');
  const legacyStrict = parseSmgWireStrict(legacy8Col);
  assert.equal(legacyStrict.ok, true);
  if (legacyStrict.ok) {
    assert.deepEqual(
      legacyStrict.genome.parts[0].nodes.map((n) => n.id),
      ['body_0', 'body_1']
    );
    assert.equal(legacyStrict.genome.parts[0].edges, undefined);
  }

  // Strict SMG rejections: invalid edges, extra columns, %0A empty fields
  assert.equal(
    parseSmgWireStrict(
      '#BadEdge|Prop|0,0|Desc\nP:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H|0-5'
    ).ok,
    false
  );
  assert.equal(
    parseSmgWireStrict(
      '#SelfLoop|Prop|0,0|Desc\nP:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H|0-0'
    ).ok,
    false
  );
  assert.equal(
    parseSmgWireStrict(
      '#ExtraCol|Prop|0,0|Desc\nP:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H|0-1|extra'
    ).ok,
    false
  );
  assert.equal(
    parseSmgWireStrict(
      '#EscapedEmpty|Prop|0,0|Desc\nP:%0A|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H'
    ).ok,
    false
  );
  assert.equal(
    parseSmgWireStrict(
      '#EscapedNodeId|Prop|0,0|Desc\nP:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H,0.15,0,%0A;0,1.1,0,0.25,1,H'
    ).ok,
    false
  );
});

test('SWG-Wire is strictly idempotent on whitespace-only landmark, actor, and genre fields and guards null input', () => {
  const nullWorld = sanitizeWorldGenome(null);
  assert.equal(nullWorld.genre, 'Alpine Fantasy');
  assert.ok(nullWorld.landmarks.length >= 1);
  assert.ok(nullWorld.actors.length >= 1);

  const wsWorld = sanitizeWorldGenome({
    name: '   ',
    genre: '   \t\n  ' as unknown as NonNullable<Parameters<typeof sanitizeWorldGenome>[0]>['genre'],
    description: '   ',
    landmarks: [
      { id: '   ', name: '  \t  ', kind: 'monolith_arch', x: 5, z: -10, scale: 1.2, rotationY: 0.5 },
    ],
    actors: [
      { id: '  \n ', archetypeId: 'valkyrie_vtol', motionMode: 'flight', count: 2, patrolRadius: 20, altitudeOffset: 10, scale: 1.1 },
    ],
  });

  assert.equal(wsWorld.genre, 'Alpine Fantasy');
  assert.equal(wsWorld.landmarks[0].id, 'lm_0');
  assert.equal(wsWorld.landmarks[0].name, 'Landmark 1');
  assert.equal(wsWorld.actors[0].id, 'act_0');

  const wire1 = encodeSwgWire(wsWorld);
  const parsed1 = parseSwgWire(wire1, wsWorld.name);
  const wire2 = encodeSwgWire(parsed1);
  assert.equal(wire2, wire1);
  assert.deepEqual(parsed1.landmarks, wsWorld.landmarks);
  assert.deepEqual(parsed1.actors, wsWorld.actors);
  assert.equal(parsed1.genre, wsWorld.genre);
});

test('parseEcsWire("") falls back to playable default rules and all lenient parsers are crash-free on non-string inputs', () => {
  const emptyEcs = parseEcsWire('');
  assert.ok(emptyEcs.archetypes.some((a) => a.team === 'player'));
  assert.ok(emptyEcs.spawners.length >= 1);
  assert.ok(emptyEcs.rules.length > 0, 'parseEcsWire("") must fall back to non-empty default rules');

  // Lenient parsers never throw on null, undefined, or non-string inputs
  for (const badInput of [null, undefined, 123, {}] as unknown as string[]) {
    const smg = parseSmgWire(badInput);
    assert.ok(smg.parts.length >= 1);
    const swg = parseSwgWire(badInput);
    assert.ok(swg.landmarks.length >= 1);
    const spg = parseSpgWire(badInput);
    assert.ok(spg.arena.length >= 30);
    const ecs = parseEcsWire(badInput);
    assert.ok(ecs.archetypes.some((a) => a.team === 'player'));
    assert.ok(ecs.rules.length > 0);
  }
});

test('parseEcsWireStrict rejects missing player spawner, dangling refs, duplicate IDs, excess records, extra columns, %0A fields, and matches lenient tag canonicalization', () => {
  const validLines = [
    '#Strict ECS|Space|Testing hardened strict parser|WASD',
    'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
    'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,bolt,0.2|100|#38bdf8,#e0f2fe',
    'A:bolt|Bolt|projectile|plasma_bolt|dynamic|0.3,0.3,0.2,0,0.2,0|none,40,0|none|none,none,0.2|10|#38bdf8,#ffffff',
    'A:drone|Drone|enemy|drone_orbiter|dynamic|1.0,1.0,1,0.4,0.3,0|none,10,0|orbiter_kiter|none,none,0.5|40|#f43f5e,#fda4af',
    'S:s_hero|hero|origin|1|0|0|0',
    'S:s_drone|drone|ring|4|25|4|3',
    'G:g_score|ON_DESTROY|enemy|any|SCORE|50|none',
  ];

  assert.equal(parseEcsWireStrict(validLines.join('\n')).ok, true);

  const is422 = (err: unknown) => err instanceof LocalAiError && err.statusCode === 422;
  const assertRejectedWithRouterParity = (wire: string, expectedField: string, label: string) => {
    const res = parseEcsWireStrict(wire);
    assert.equal(res.ok, false, `Expected parseEcsWireStrict to reject ${label}`);
    if (!res.ok) {
      assert.ok(
        res.errors.some((e) => e.field === expectedField),
        `Expected error on field '${expectedField}' for ${label}, got ${JSON.stringify(res.errors)}`
      );
    }
    assert.throws(() => assertValidEcsWireOutput(wire), is422, `Router must also reject ${label}`);
  };

  // 1. Zero player spawners (only enemy spawner present)
  assertRejectedWithRouterParity(
    validLines.filter((l) => !l.startsWith('S:s_hero|')).join('\n'),
    'archetypeId',
    'zero player spawners'
  );

  // 2. Dangling projectileId
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('rapid_blaster,bolt,0.2', 'rapid_blaster,ghost_bolt,0.2'),
    'projectileId',
    'dangling projectileId'
  );

  // 3. Dangling spawnArchetypeId
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('SCORE|50|none', 'SPAWN_BURST|1|ghost_drop'),
    'spawnArchetypeId',
    'dangling spawnArchetypeId'
  );

  // 4. Duplicate spawner ID and duplicate rule ID
  assertRejectedWithRouterParity(
    [...validLines, 'S:s_drone|drone|ring|2|20|4|3'].join('\n'),
    'id',
    'duplicate spawner id'
  );
  assertRejectedWithRouterParity(
    [...validLines, 'G:g_score|ON_DESTROY|enemy|any|SCORE|25|none'].join('\n'),
    'id',
    'duplicate rule id'
  );

  // 5. Excess records (>12 archetypes, >12 spawners, >14 rules)
  const excessArchs = [...validLines];
  for (let i = 0; i < 10; i++) {
    excessArchs.splice(
      5,
      0,
      `A:extra_${i}|Extra ${i}|enemy|drone_orbiter|dynamic|1,1,1,0.4,0.3,0|none,10,0|orbiter_kiter|none,none,0.5|40|#f43f5e,#fda4af`
    );
  }
  assertRejectedWithRouterParity(excessArchs.join('\n'), 'section', '>12 archetypes');

  const excessSpawners = [...validLines];
  for (let i = 0; i < 11; i++) {
    excessSpawners.push(`S:sp_extra_${i}|drone|ring|1|20|4|3`);
  }
  assertRejectedWithRouterParity(excessSpawners.join('\n'), 'section', '>12 spawners');

  const excessRules = [...validLines];
  for (let i = 0; i < 14; i++) {
    excessRules.push(`G:g_extra_${i}|ON_DESTROY|enemy|any|SCORE|10|none`);
  }
  assertRejectedWithRouterParity(excessRules.join('\n'), 'section', '>14 rules');

  // 6. Extra columns on #, W:, A:, S:, G:
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('WASD', 'WASD|extra'),
    'columns',
    'extra # column'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('#38bdf8', '#38bdf8|extra'),
    'columns',
    'extra W: column'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('#e0f2fe', '#e0f2fe|extra'),
    'columns',
    'extra A: column'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('S:s_hero|hero|origin|1|0|0|0', 'S:s_hero|hero|origin|1|0|0|0|extra'),
    'columns',
    'extra S: column'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('SCORE|50|none', 'SCORE|50|none|1|extra'),
    'columns',
    'extra G: column'
  );

  // 7. Escaped-whitespace (%0A) empty fields
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('A:drone|Drone|', 'A:drone|%0A|'),
    'name',
    '%0A archetype name'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('S:s_drone|', 'S:%0A|'),
    'id',
    '%0A spawner id'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('G:g_score|ON_DESTROY|enemy|', 'G:g_score|ON_DESTROY|%0A|'),
    'subjectTag',
    '%0A rule subjectTag'
  );

  // 8. Long (>24-char) punctuated archetype ID tag canonicalization matches lenient parser
  const longRawId = 'hyper-nova---interceptor---mk9!!';
  const longTagWire = [
    '#Long Tag Parity|Space|Tag lookup before 24-char slice|WASD',
    'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
    `A:${longRawId}|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,none,0.2|100|#38bdf8,#e0f2fe`,
    `S:s_hero|${longRawId}|origin|1|0|0|0`,
    `G:g_hit|ON_COLLIDE|${longRawId}|enemy|SCORE|50|none`,
  ].join('\n');
  const strictLong = parseEcsWireStrict(longTagWire);
  const lenientLong = parseEcsWire(longTagWire);
  assert.equal(strictLong.ok, true);
  if (strictLong.ok) {
    assert.equal(strictLong.genome.archetypes[0].id, lenientLong.archetypes[0].id);
    assert.equal(strictLong.genome.rules[0].subjectTag, lenientLong.rules[0].subjectTag);
    assert.equal(strictLong.genome.rules[0].subjectTag, strictLong.genome.archetypes[0].id);
  }
});

test('parseSpgWireStrict rejects %0A fields, duplicate prop IDs, >12 props, extra columns, and cross-field violations with router parity', () => {
  const validLines = [
    '#Strict Arena|Sports|Hardened strict SPG',
    'A:stadium_rink|ice|54|26|6|1.4|4.3|2.65|1.25|1.38|#121a28|#38bdf8',
    'W:9.81|0.32|7.6|0.22|0.8|0.38',
    'C:skater|1|15.5|32|1.32|9.4|38|24|16',
    'B:puck|0.34|0.22|0.86|0.24',
    'R:goals|3|1|120|5|0.74|0.62|balanced_122',
    'H:HOM|Home Squad|#1d4ed8|#f8fafc|#38bdf8',
    'V:AWY|Away Squad|#b91c1c|#fef2f2|#f59e0b',
    'P:bm1|bumper|0|0|1.5|1.2|0|1.3',
  ];

  assert.equal(parseSpgWireStrict(validLines.join('\n')).ok, true);

  const is422 = (err: unknown) => err instanceof LocalAiError && err.statusCode === 422;
  const assertRejectedWithRouterParity = (wire: string, expectedField: string, label: string) => {
    const res = parseSpgWireStrict(wire);
    assert.equal(res.ok, false, `Expected parseSpgWireStrict to reject ${label}`);
    if (!res.ok) {
      assert.ok(
        res.errors.some((e) => e.field === expectedField),
        `Expected error on field '${expectedField}' for ${label}, got ${JSON.stringify(res.errors)}`
      );
    }
    assert.throws(() => assertValidSpgWireOutput(wire), is422, `Router must also reject ${label}`);
  };

  // 1. Escaped-whitespace (%0A) fields
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('P:bm1|', 'P:%0A|'),
    'id',
    '%0A prop id'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('H:HOM|Home Squad|', 'H:%0A|Home Squad|'),
    'abbr',
    '%0A home abbr'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('#Strict Arena|', '#%0A|'),
    'name',
    '%0A header name'
  );

  // 2. Duplicate prop IDs
  assertRejectedWithRouterParity(
    [...validLines, 'P:bm1|bumper|4|4|1.5|1.2|0|1.3'].join('\n'),
    'id',
    'duplicate prop id'
  );

  // 3. Excess props (>12)
  const excessProps = [...validLines];
  for (let i = 2; i <= 13; i++) {
    excessProps.push(`P:bm${i}|bumper|0|0|1.5|1.2|0|1.3`);
  }
  assertRejectedWithRouterParity(excessProps.join('\n'), 'section', '>12 props');

  // 4. Extra columns
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('Hardened strict SPG', 'Hardened strict SPG|extra'),
    'columns',
    'extra # column'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('#38bdf8', '#38bdf8|extra'),
    'columns',
    'extra A: column'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('W:9.81|0.32|7.6|0.22|0.8|0.38', 'W:9.81|0.32|7.6|0.22|0.8|0.38|extra'),
    'columns',
    'extra W: column'
  );
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('P:bm1|bumper|0|0|1.5|1.2|0|1.3', 'P:bm1|bumper|0|0|1.5|1.2|0|1.3|extra'),
    'columns',
    'extra P: column'
  );

  // 5. Cross-field violations
  // ball.kind === 'none' in goals mode
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('B:puck|', 'B:none|'),
    'kind',
    "ball.kind='none' in goals mode"
  );
  // includeKeepers=true in knockout mode
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('R:goals|3|1|', 'R:knockout|3|1|'),
    'includeKeepers',
    'includeKeepers=true in knockout mode'
  );
  // wallHeight !== 0 on floating_platform
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('A:stadium_rink|ice|54|26|6|1.4|', 'A:floating_platform|ice|54|26|10|1.4|'),
    'wallHeight',
    'non-zero wallHeight on floating_platform'
  );
  // wallHeight < 0.5 on walled arena
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('A:stadium_rink|ice|54|26|6|1.4|', 'A:stadium_rink|ice|54|26|6|0.2|'),
    'wallHeight',
    'wallHeight < 0.5 on stadium_rink'
  );
  // cornerRadius > maxCorner (26 * 0.44 = 11.44)
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('A:stadium_rink|ice|54|26|6|1.4|', 'A:stadium_rink|ice|54|26|14|1.4|'),
    'cornerRadius',
    'cornerRadius exceeding arena maxCorner'
  );
  // prop x outside ±0.42 * length (54 * 0.42 = 22.68)
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('P:bm1|bumper|0|0|', 'P:bm1|bumper|30|0|'),
    'x',
    'prop x outside arena bounds'
  );
  // prop z outside ±0.42 * width (26 * 0.42 = 10.92)
  assertRejectedWithRouterParity(
    validLines.join('\n').replace('P:bm1|bumper|0|0|', 'P:bm1|bumper|0|18|'),
    'z',
    'prop z outside arena bounds'
  );

  // Router SWG header rejects #%0A escaped-whitespace-only header and non-string input
  assert.throws(
    () =>
      assertValidSwgWireOutput(
        [
          '#%0A',
          'T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35',
          'A:16.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
          'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
          'L:arch_1|Mirror Arch|MA|0,-16,1.3,0',
        ].join('\n')
      ),
    is422
  );
  assert.throws(() => assertValidSmgWireOutput(null as unknown as string), is422);
  assert.throws(() => assertValidSwgWireOutput(null as unknown as string), is422);
  assert.throws(() => assertValidSpgWireOutput(null as unknown as string), is422);
  assert.throws(() => assertValidEcsWireOutput(null as unknown as string), is422);
});

test('wireCodecCore shared contract helpers (inward clamping, unique IDs, capped prepend, column/cap validators)', () => {
  // Inward-rounded clamping keeps formatted values strictly inside [min, max]
  assert.equal(clampWireNumberInward(-22.68, -22.68, 22.68, 1), -22.6);
  assert.equal(clampWireNumberInward(22.68, -22.68, 22.68, 1), 22.6);
  assert.equal(clampWireNumberInward(7.35, 7.35, 9.68, 1), 7.4);
  assert.equal(clampWireNumberInward(9.68, 7.35, 9.68, 1), 9.6);
  assert.equal(clampWireNumberInward(8.2, 7.35, 9.68, 1), 8.2);
  assert.equal(clampWireNumberInward(Number.NaN, 1, 5, 1, 2.5), 2.5);
  assert.equal(Object.is(clampWireNumberInward(-0, -1, 1, 1), -0), false);

  // Unique identifier allocation respects maxLen and resolves collisions deterministically
  const used = new Set<string>();
  assert.equal(allocateUniqueWireId('prop', used, 6, 'pr'), 'prop');
  assert.equal(allocateUniqueWireId('prop', used, 6, 'pr'), 'prop_2');
  assert.equal(allocateUniqueWireId('prop', used, 6, 'pr'), 'prop_3');
  assert.equal(allocateUniqueWireId('long_identifier_name', used, 8, 'pr'), 'long_ide');
  assert.equal(allocateUniqueWireId('long_identifier_name', used, 8, 'pr'), 'long_i_2');
  assert.equal(allocateUniqueWireId('   ', used, 8, 'pr'), 'pr');

  // Capped record prepend reserves capacity
  const items = [1, 2, 3];
  prependCappedRecord(items, 0, 3);
  assert.deepEqual(items, [0, 1, 2]);
  prependCappedRecord(items, -1, 5);
  assert.deepEqual(items, [-1, 0, 1, 2]);

  // Exact column count & record cap validators
  const errors: WireValidationError[] = [];
  assert.equal(validateWireColumnCount(errors, 2, 'T', 10, 10), true);
  assert.equal(validateWireColumnCount(errors, 2, 'T', 11, 10), false);
  assert.equal(validateWireRecordCap(errors, 3, 'L', 7, 7, 'landmark records'), true);
  assert.equal(validateWireRecordCap(errors, 4, 'L', 8, 7, 'landmark records'), false);
  assert.equal(errors.length, 2);
  assert.equal(errors[0].field, 'columns');
  assert.equal(errors[1].field, 'section');

  // Shared limit constants match contract bounds
  assert.equal(SMG_WIRE_LIMITS.maxParts, 18);
  assert.equal(SMG_WIRE_LIMITS.maxNodesPerPart, 12);
  assert.equal(SWG_WIRE_LIMITS.maxLandmarks, 7);
  assert.equal(SWG_WIRE_LIMITS.maxActors, 3);
  assert.deepEqual(SWG_WIRE_LIMITS.landmarkCoord, [-46, 46]);
  assert.equal(SPG_WIRE_LIMITS.maxProps, 12);
  assert.equal(ECS_WIRE_LIMITS.maxArchetypes, 12);
  assert.equal(ECS_WIRE_LIMITS.maxSpawners, 12);
  assert.equal(ECS_WIRE_LIMITS.maxRules, 14);
});

test('canonical templates across SMG, SWG, SPG, and ECS pass strict parsing with idempotent second round-trips', () => {
  for (const tmpl of SEED_ARCHETYPES) {
    const w1 = encodeSmgWire(tmpl);
    const p1 = parseSmgWireStrict(w1, tmpl.name);
    assert.equal(p1.ok, true, `SMG template ${tmpl.id} failed strict parse`);
    if (p1.ok) {
      const w2 = encodeSmgWire(p1.genome);
      const p2 = parseSmgWireStrict(w2, tmpl.name);
      assert.equal(p2.ok, true, `SMG template ${tmpl.id} failed 2nd strict parse`);
      if (p2.ok) {
        assert.equal(encodeSmgWire(p2.genome), w2, `SMG template ${tmpl.id} not idempotent`);
      }
    }
  }

  for (const tmpl of WORLD_ARCHETYPES) {
    const w1 = encodeSwgWire(tmpl);
    const p1 = parseSwgWireStrict(w1, tmpl.name);
    assert.equal(p1.ok, true, `SWG template ${tmpl.id} failed strict parse`);
    if (p1.ok) {
      const w2 = encodeSwgWire(p1.genome);
      const p2 = parseSwgWireStrict(w2, tmpl.name);
      assert.equal(p2.ok, true, `SWG template ${tmpl.id} failed 2nd strict parse`);
      if (p2.ok) {
        assert.equal(encodeSwgWire(p2.genome), w2, `SWG template ${tmpl.id} not idempotent`);
      }
    }
  }

  for (const tmpl of GAME_TEMPLATES) {
    const w1 = encodeSpgWire(tmpl);
    const p1 = parseSpgWireStrict(w1, tmpl.name);
    assert.equal(p1.ok, true, `SPG template ${tmpl.id} failed strict parse`);
    if (p1.ok) {
      const w2 = encodeSpgWire(p1.genome);
      const p2 = parseSpgWireStrict(w2, tmpl.name);
      assert.equal(p2.ok, true, `SPG template ${tmpl.id} failed 2nd strict parse`);
      if (p2.ok) {
        assert.equal(encodeSpgWire(p2.genome), w2, `SPG template ${tmpl.id} not idempotent`);
      }
    }
  }

  for (const tmpl of ECS_GAME_CARTRIDGES) {
    const w1 = encodeEcsWire(tmpl);
    const p1 = parseEcsWireStrict(w1, tmpl.name);
    assert.equal(p1.ok, true, `ECS template ${tmpl.id} failed strict parse`);
    if (p1.ok) {
      const w2 = encodeEcsWire(p1.genome);
      const p2 = parseEcsWireStrict(w2, tmpl.name);
      assert.equal(p2.ok, true, `ECS template ${tmpl.id} failed 2nd strict parse`);
      if (p2.ok) {
        assert.equal(encodeEcsWire(p2.genome), w2, `ECS template ${tmpl.id} not idempotent`);
      }
    }
  }
});

test('SPG, ECS, SWG, and SMG unified contract rules: boundary rounding, record caps, deduplication, tag validation, and strict rejections', () => {
  const is422 = (err: unknown) => err instanceof LocalAiError && err.statusCode === 422;

  // --- 1. SPG: boundary rounding and prop ID deduplication ---
  const spgBoundary = sanitizeGameGenome({
    name: 'Boundary Arena',
    arena: {
      ...GAME_TEMPLATES[0].arena,
      shape: 'floating_platform',
      length: 54.049,
      width: 21,
      cornerRadius: 7.35, // 21 * 0.35 = 7.35; 21 * 0.44 = 9.24
    },
    props: [
      { id: 'dup', kind: 'bumper', x: -22.68, z: -8.82, radius: 1.5, height: 1.0, angle: 0, strength: 1.2 },
      { id: 'dup', kind: 'bumper', x: 22.68, z: 8.82, radius: 1.5, height: 1.0, angle: 0, strength: 1.2 },
    ],
  });
  assert.notEqual(spgBoundary.props[0].id, spgBoundary.props[1].id);
  const spgBoundaryStrict = parseSpgWireStrict(encodeSpgWire(spgBoundary));
  assert.equal(
    spgBoundaryStrict.ok,
    true,
    `SPG boundary rounding failed strict parse: ${!spgBoundaryStrict.ok ? JSON.stringify(spgBoundaryStrict.errors) : ''}`
  );

  // Floating platform with large width (43 * 0.35 = 15.05 > maxCorner 14.5) must still satisfy strict bounds
  const spgWideFloat = sanitizeGameGenome({
    name: 'Wide Float',
    arena: { ...GAME_TEMPLATES[0].arena, shape: 'floating_platform', length: 60, width: 43, cornerRadius: 99 },
  });
  const spgWideFloatStrict = parseSpgWireStrict(encodeSpgWire(spgWideFloat));
  assert.equal(
    spgWideFloatStrict.ok,
    true,
    `SPG wide floating_platform failed strict parse: ${!spgWideFloatStrict.ok ? JSON.stringify(spgWideFloatStrict.errors) : ''}`
  );

  // --- 2. ECS: 12-cap fallback reservation, spawner/rule ID dedup, empty rules parity, rule tag validation ---
  const twelveEnemies = Array.from({ length: 12 }, (_, i) => ({
    ...ECS_GAME_CARTRIDGES[0].archetypes[1],
    id: `foe_${i}`,
    team: 'enemy' as const,
  }));
  const twelveSpawners = Array.from({ length: 12 }, (_, i) => ({
    id: i === 0 ? 'sp_player' : 'dup_sp',
    archetypeId: `foe_${i}`,
    pattern: 'ring' as const,
    count: 2,
    spreadRadius: 20,
    baseY: 2,
    respawnSec: 4,
  }));
  const dupRules = [
    { id: 'same_r', enabled: true, trigger: 'ON_COLLIDE' as const, subjectTag: 'ghost_tag', targetTag: 'bogus_target', effect: 'SCORE' as const, amount: 10, spawnArchetypeId: 'none' },
    { id: 'same_r', enabled: true, trigger: 'ON_DESTROY' as const, subjectTag: 'enemy', targetTag: 'any', effect: 'SCORE' as const, amount: 20, spawnArchetypeId: 'none' },
  ];
  const ecsSanitized = sanitizeEcsGenome({
    name: 'Capped ECS',
    archetypes: twelveEnemies,
    spawners: twelveSpawners,
    rules: dupRules,
  });
  assert.equal(ecsSanitized.archetypes.length, 12);
  assert.ok(ecsSanitized.archetypes.some((a) => a.team === 'player'));
  assert.equal(ecsSanitized.spawners.length, 12);
  assert.equal(new Set(ecsSanitized.spawners.map((s) => s.id)).size, 12);
  assert.equal(new Set(ecsSanitized.rules.map((r) => r.id)).size, 2);
  assert.equal(ecsSanitized.rules[0].subjectTag, 'player');
  assert.equal(ecsSanitized.rules[0].targetTag, 'enemy');
  const ecsSanitizedStrict = parseEcsWireStrict(encodeEcsWire(ecsSanitized));
  assert.equal(
    ecsSanitizedStrict.ok,
    true,
    `Sanitized ECS failed strict parse: ${!ecsSanitizedStrict.ok ? JSON.stringify(ecsSanitizedStrict.errors) : ''}`
  );

  // Empty rules pass strict parse
  const ecsEmptyRules = sanitizeEcsGenome({ ...ECS_GAME_CARTRIDGES[0], rules: [] });
  assert.equal(ecsEmptyRules.rules.length, 0);
  assert.equal(parseEcsWireStrict(encodeEcsWire(ecsEmptyRules)).ok, true);

  // Unknown rule tags rejected by parseEcsWireStrict
  const ecsBaseWire = [
    '#Tag Check|Space|Rule tag validation|WASD',
    'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
    'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,none,0.2|100|#38bdf8,#e0f2fe',
    'S:s_hero|hero|origin|1|0|0|0',
  ];
  const badSubTag = parseEcsWireStrict([...ecsBaseWire, 'G:r1|ON_COLLIDE|nonexistent_sub|enemy|SCORE|10|none'].join('\n'));
  assert.equal(badSubTag.ok, false);
  if (!badSubTag.ok) assert.ok(badSubTag.errors.some((e) => e.field === 'subjectTag'));
  const badTarTag = parseEcsWireStrict([...ecsBaseWire, 'G:r1|ON_COLLIDE|player|nonexistent_tar|SCORE|10|none'].join('\n'));
  assert.equal(badTarTag.ok, false);
  if (!badTarTag.ok) assert.ok(badTarTag.errors.some((e) => e.field === 'targetTag'));
  const validArchTag = parseEcsWireStrict([...ecsBaseWire, 'G:r1|ON_COLLIDE|hero|any|SCORE|10|none'].join('\n'));
  assert.equal(validArchTag.ok, true);

  // --- 3. SWG: %0A/%0D rejection, extra columns, record caps, [-46, 46] bounds, rotationY, custom_asset ---
  const swgValid = [
    '#Strict World|Alpine Fantasy|0.1,-0.2|Test world description',
    'T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35',
    'A:16.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
    'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
    'L:lm_0|Horizon Gate|MA|0,-16,1.3,0.5',
    'E:act_0|custom_asset|walk|1,20,0,1.2',
  ];
  assert.equal(parseSwgWireStrict(swgValid.join('\n')).ok, true);
  assert.ok(assertValidSwgWireOutput(swgValid.join('\n')).startsWith('#'));

  // %0A and %0D whitespace identifiers rejected
  for (const ws of ['%0A', '%0D']) {
    assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('L:lm_0|', `L:${ws}|`)).ok, false);
    assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('E:act_0|', `E:${ws}|`)).ok, false);
    assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('#Strict World|', `#${ws}|`)).ok, false);
  }
  // Extra trailing columns rejected
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('0.35', '0.35,99')).ok, false);
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('#e2e8f0', '#e2e8f0,extra')).ok, false);
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('#b48752', '#b48752,extra')).ok, false);
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('0.5', '0.5|extra')).ok, false);
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('0,-16,1.3,0.5', '0,-16,1.3,0.5,9')).ok, false);
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('1,20,0,1.2', '1,20,0,1.2,9')).ok, false);
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('Test world description', 'Test world description|extra')).ok, false);
  // >7 landmarks and >3 actors rejected
  const eightLandmarks = [...swgValid.slice(0, 4), ...Array.from({ length: 8 }, (_, i) => `L:lm_${i}|Gate ${i}|MA|${i},-10,1.2,0`)];
  assert.equal(parseSwgWireStrict(eightLandmarks.join('\n')).ok, false);
  assert.throws(() => assertValidSwgWireOutput(eightLandmarks.join('\n')), is422);
  const fourActors = [...swgValid.slice(0, 5), ...Array.from({ length: 4 }, (_, i) => `E:act_${i}|valkyrie_vtol|flight|1,20,10,1.2`)];
  assert.equal(parseSwgWireStrict(fourActors.join('\n')).ok, false);
  assert.throws(() => assertValidSwgWireOutput(fourActors.join('\n')), is422);
  // Coordinates outside [-46, 46] rejected
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('0,-16,1.3,0.5', '47,-16,1.3,0.5')).ok, false);
  assert.equal(parseSwgWireStrict(swgValid.join('\n').replace('0,-16,1.3,0.5', '0,-47.5,1.3,0.5')).ok, false);
  // Sanitizer normalizes rotationY (including unbounded values and 7th landmark default) & keeps custom_asset
  const swgWild = sanitizeWorldGenome({
    name: 'Wild World',
    landmarks: Array.from({ length: 9 }, (_, i) => ({
      id: `lm_${i}`,
      name: `L${i}`,
      kind: 'monolith_arch' as const,
      x: 99,
      z: -99,
      scale: 1.2,
      rotationY: i === 6 ? Number.NaN : 100 * (i % 2 === 0 ? 1 : -1),
    })),
    actors: [
      { id: 'c1', archetypeId: 'custom_asset', motionMode: 'walk', count: 1, patrolRadius: 15, altitudeOffset: 0, scale: 1.1 },
    ],
  });
  assert.equal(swgWild.landmarks.length, 7);
  const swgWildStrict = parseSwgWireStrict(encodeSwgWire(swgWild));
  assert.equal(
    swgWildStrict.ok,
    true,
    `Sanitized SWG failed strict parse: ${!swgWildStrict.ok ? JSON.stringify(swgWildStrict.errors) : ''}`
  );

  // --- 4. SMG: max 18 parts, max 12 nodes per part, duplicate part IDs ---
  const smgPart = (id: string, nodeCount = 2) => {
    const nodes = Array.from({ length: nodeCount }, (_, i) => `0,${(i * 0.2).toFixed(2)},0,0.3,1,C`).join(';');
    return `P:${id}|Part ${id}|core|0|S|0.12|#334155,.5,.6,.2|${nodes}`;
  };
  const nineteenParts = ['#Too Many Parts|Prop|0,0|Desc', ...Array.from({ length: 19 }, (_, i) => smgPart(`p_${i}`))].join('\n');
  const res19 = parseSmgWireStrict(nineteenParts);
  assert.equal(res19.ok, false);
  if (!res19.ok) assert.ok(res19.errors.some((e) => e.field === 'section'));
  assert.throws(() => assertValidSmgWireOutput(nineteenParts), is422);

  const thirteenNodes = ['#Too Many Nodes|Prop|0,0|Desc', smgPart('p_0', 13)].join('\n');
  const res13 = parseSmgWireStrict(thirteenNodes);
  assert.equal(res13.ok, false);
  if (!res13.ok) assert.ok(res13.errors.some((e) => e.field === 'nodes'));
  assert.throws(() => assertValidSmgWireOutput(thirteenNodes), is422);

  const dupPartIds = ['#Dup Parts|Prop|0,0|Desc', smgPart('same_p'), smgPart('same_p')].join('\n');
  const resDup = parseSmgWireStrict(dupPartIds);
  assert.equal(resDup.ok, false);
  if (!resDup.ok) assert.ok(resDup.errors.some((e) => e.field === 'id'));
  assert.throws(() => assertValidSmgWireOutput(dupPartIds), is422);

  // sanitizeGenome deduplicates part IDs and caps parts/nodes so strict parse succeeds
  const smgSanitized = sanitizeGenome({
    name: 'Dup SMG',
    parts: Array.from({ length: 20 }, () => ({
      id: 'dup_part',
      name: 'Dup',
      role: 'core',
      mirrorX: false,
      topology: 'sdf_smooth',
      blendSmoothness: 0.12,
      material: { color: '#334155', roughness: 0.5, metalness: 0.4, clearcoat: 0.1 },
      nodes: Array.from({ length: 15 }, (_, ni) => ({
        id: `n${ni}`,
        pos: [0, ni * 0.2, 0] as [number, number, number],
        radius: 0.3,
        roll: 99,
      })),
    })),
  });
  assert.equal(smgSanitized.parts.length, 18);
  assert.equal(new Set(smgSanitized.parts.map((p) => p.id)).size, 18);
  assert.ok(smgSanitized.parts.every((p) => p.nodes.length === 12));
  const smgSanitizedStrict = parseSmgWireStrict(encodeSmgWire(smgSanitized));
  assert.equal(
    smgSanitizedStrict.ok,
    true,
    `Sanitized SMG failed strict parse: ${!smgSanitizedStrict.ok ? JSON.stringify(smgSanitizedStrict.errors) : ''}`
  );
});

test('Deterministic 400-trial fuzz and synthesis-route parity across SPG, ECS, SWG, and SMG (zero strict parse failures)', () => {
  // Deterministic Mulberry32 PRNG
  let seed = 0x51a7f00d;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const randRange = (min: number, max: number) => min + rand() * (max - min);
  const randInt = (min: number, max: number) => Math.floor(randRange(min, max + 1));
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)];
  const NOISY_STRINGS = ['', '   ', '%0A', '%0D', 'dup', 'a|b,c;d\nX:1', 'valid_name', 'hero-mk2!!', '```', '   \t\n  '];

  const TRIALS = 400;
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    // 1. SPG (400 trials: sanitize->encode->strict AND parse->encode->strict + route parity)
    const spgShapes = ['stadium_rink', 'walled_court', 'floating_platform', 'open_circuit', 'bogus'] as const;
    const spgSurfaces = ['ice', 'turf', 'asphalt', 'lunar_regolith', 'neon_grid', 'bogus'] as const;
    const spgModes = ['goals', 'knockout', 'collect', 'checkpoints', 'bogus'] as const;
    const spgBalls = ['puck', 'ball', 'orb', 'none', 'bogus'] as const;
    const spgPropKinds = ['bumper', 'ramp', 'crate', 'spinner', 'boost_pad', 'bogus'] as const;

    for (let t = 0; t < TRIALS; t++) {
      const propCount = randInt(0, 16);
      const rawInput = {
        name: pick(NOISY_STRINGS),
        genre: pick(NOISY_STRINGS),
        pitch: pick(NOISY_STRINGS),
        arena: {
          shape: pick(spgShapes),
          surface: pick(spgSurfaces),
          length: randRange(10, 90),
          width: randRange(10, 60),
          cornerRadius: randRange(-5, 25),
          wallHeight: randRange(-1, 6),
          goalLineOffset: randRange(-2, 10),
          goalWidth: randRange(-1, 12),
          goalDepth: randRange(-1, 6),
          goalHeight: randRange(-1, 6),
          skyColor: rand() < 0.5 ? '#123456' : 'bad',
          accentColor: rand() < 0.5 ? '#abcdef' : '#fff',
        },
        physics: {
          gravity: randRange(-5, 30),
          glideFriction: randRange(-1, 5),
          lateralGrip: randRange(-1, 25),
          objectDrag: randRange(-1, 3),
          wallRestitution: randRange(-1, 2),
          objectRestitution: randRange(-1, 2),
        },
        ball: {
          kind: pick(spgBalls),
          radius: randRange(-1, 3),
          mass: randRange(-1, 3),
          magneticCarry: randRange(-1, 2),
          liftFactor: randRange(-1, 2),
        },
        rules: {
          mode: pick(spgModes),
          teamSize: randRange(-2, 6),
          includeKeepers: rand() < 0.5,
          matchSeconds: randRange(0, 400),
          scoreTarget: randRange(-5, 40),
          aiSkill: randRange(-1, 2),
          aiAggression: randRange(-1, 2),
          tactic: 'balanced_122',
        },
        props: Array.from({ length: propCount }, () => ({
          id: pick(['dup', 'p1', '   ', '%0A', 'long_prop_identifier_12345']),
          kind: pick(spgPropKinds),
          x: randRange(-50, 50),
          z: randRange(-40, 40),
          radius: randRange(-1, 15),
          height: randRange(-1, 6),
          angle: rand() < 0.2 ? Number.NaN : randRange(-10, 10),
          strength: randRange(-2, 40),
        })),
      };

      const sanitized = sanitizeGameGenome(rawInput as never);
      const wire = encodeSpgWire(sanitized);
      const strict = parseSpgWireStrict(wire);
      assert.equal(
        strict.ok,
        true,
        `SPG sanitize fuzz trial ${t} failed: ${!strict.ok ? JSON.stringify(strict.errors) : ''}\n${wire}`
      );
      if (strict.ok) {
        const reEncoded = encodeSpgWire(strict.genome);
        const strict2 = parseSpgWireStrict(reEncoded);
        assert.equal(strict2.ok, true, `SPG route parity trial ${t} failed`);
        if (strict2.ok) assert.equal(encodeSpgWire(strict2.genome), reEncoded);
      }

      // Lenient parse of noisy wire -> encode -> strict
      const noisyWire = `${wire}\nP:dup|bumper|999|-999|99|99|NaN|99\nGARBAGE|LINE`;
      const lenient = parseSpgWire(noisyWire);
      const strictFromLenient = parseSpgWireStrict(encodeSpgWire(lenient));
      assert.equal(
        strictFromLenient.ok,
        true,
        `SPG lenient fuzz trial ${t} failed: ${!strictFromLenient.ok ? JSON.stringify(strictFromLenient.errors) : ''}`
      );
    }

    // 2. ECS (400 trials)
    const ecsTeams = ['player', 'enemy', 'neutral', 'pickup', 'hazard', 'projectile', 'goal', 'bogus'] as const;
    const ecsSpaces = ['void_space', 'ground_plane', 'sky_islands', 'dungeon_grid', 'canyon_corridor', 'bogus'] as const;
    for (let t = 0; t < TRIALS; t++) {
      const archCount = randInt(0, 16);
      const spawnerCount = randInt(0, 16);
      const ruleCount = randInt(0, 18);
      const rawInput = {
        name: pick(NOISY_STRINGS),
        genre: pick(NOISY_STRINGS),
        pitch: pick(NOISY_STRINGS),
        controlsHint: pick(NOISY_STRINGS),
        world: {
          spaceType: pick(ecsSpaces),
          gravity: randRange(-5, 40),
          boundX: randRange(0, 200),
          boundY: randRange(0, 100),
          boundZ: randRange(0, 200),
          winTarget: randRange(-10, 9000),
          timeLimitSec: randRange(0, 500),
        },
        archetypes: Array.from({ length: archCount }, (_, i) => ({
          id: pick(['dup', 'hero-1', '!!!', '   ', `arch_${i}`]),
          name: pick(NOISY_STRINGS),
          team: rand() < 0.15 ? 'player' : pick(ecsTeams),
          radius: randRange(-1, 12),
          height: randRange(-1, 12),
          mass: randRange(-1, 25),
          drag: randRange(-1, 12),
          restitution: randRange(-1, 3),
          useGravity: rand() < 0.5,
          speed: randRange(-5, 100),
          jumpOrBoost: randRange(-5, 40),
          projectileId: pick(['none', 'dup', 'ghost_proj', `arch_${i}`]),
          fireCooldown: randRange(-1, 10),
          hp: randRange(-5, 2000),
        })),
        spawners: Array.from({ length: spawnerCount }, () => ({
          id: pick(['sp_player', 'dup_sp', '   ', '%0A', 'sp_long_identifier_123456']),
          archetypeId: pick(['dup', 'hero-1', 'ghost_arch', 'arch_0', 'arch_1']),
          count: randRange(-2, 50),
          spreadRadius: randRange(-5, 150),
          baseY: randRange(-20, 60),
          respawnSec: randRange(-5, 50),
        })),
        rules: Array.from({ length: ruleCount }, () => ({
          id: pick(['r_dup', '   ', '%0A', 'very_long_rule_identifier_99']),
          enabled: rand() < 0.8,
          subjectTag: pick(['player', 'enemy', 'any', 'dup', 'nonexistent_tag', '   ']),
          targetTag: pick(['enemy', 'pickup', 'any', 'arch_0', 'nonexistent_target', '   ']),
          amount: randRange(-50, 5000),
          spawnArchetypeId: pick(['none', 'dup', 'ghost_spawn']),
        })),
      };

      const sanitized = sanitizeEcsGenome(rawInput as never);
      const wire = encodeEcsWire(sanitized);
      const strict = parseEcsWireStrict(wire);
      assert.equal(
        strict.ok,
        true,
        `ECS sanitize fuzz trial ${t} failed: ${!strict.ok ? JSON.stringify(strict.errors) : ''}\n${wire}`
      );
      if (strict.ok) {
        const reEncoded = encodeEcsWire(strict.genome);
        const strict2 = parseEcsWireStrict(reEncoded);
        assert.equal(strict2.ok, true, `ECS route parity trial ${t} failed`);
        if (strict2.ok) assert.equal(encodeEcsWire(strict2.genome), reEncoded);
      }

      const noisyWire = `${wire}\nS:dup_sp|ghost|ring|99|999|99|99\nG:r_dup|ON_COLLIDE|ghost_a|ghost_b|SCORE|9999|ghost_c\nBOGUS`;
      const lenient = parseEcsWire(noisyWire);
      const strictFromLenient = parseEcsWireStrict(encodeEcsWire(lenient));
      assert.equal(
        strictFromLenient.ok,
        true,
        `ECS lenient fuzz trial ${t} failed: ${!strictFromLenient.ok ? JSON.stringify(strictFromLenient.errors) : ''}`
      );
    }

    // 3. SWG (400 trials)
    const swgArchetypes = ['valkyrie_vtol', 'kestrel_mech', 'monolith_sentinel', 'custom_asset', 'unknown_rig', '   '] as const;
    for (let t = 0; t < TRIALS; t++) {
      const lmCount = randInt(0, 11);
      const actCount = randInt(0, 6);
      const rawInput = {
        name: pick(NOISY_STRINGS),
        genre: pick(NOISY_STRINGS),
        description: pick(NOISY_STRINGS),
        latentCoords: [randRange(-3, 3), randRange(-3, 3)] as [number, number],
        terrain: {
          seed: randRange(-50, 150000),
          elevation: randRange(-5, 60),
          roughness: randRange(-1, 2),
          frequency: randRange(-0.1, 0.2),
          ridgeWeight: randRange(-1, 2),
          terraceSteps: randRange(-2, 25),
          basinDepth: randRange(-1, 2),
          waterLevel: randRange(-10, 30),
          erosionPasses: randRange(-2, 25),
          pathCarveStrength: randRange(-1, 2),
        },
        atmosphere: {
          timeOfDay: randRange(-5, 35),
          sunAzimuth: randRange(-50, 450),
          fogDensity: randRange(-0.01, 0.1),
        },
        biome: {
          floraDensity: randRange(-1, 3),
        },
        landmarks: Array.from({ length: lmCount }, () => ({
          id: pick(NOISY_STRINGS),
          name: pick(NOISY_STRINGS),
          x: randRange(-80, 80),
          z: randRange(-80, 80),
          scale: randRange(-1, 5),
          rotationY: rand() < 0.2 ? Number.NaN : randRange(-100, 100),
        })),
        actors: Array.from({ length: actCount }, () => ({
          id: pick(NOISY_STRINGS),
          archetypeId: pick(swgArchetypes),
          motionMode: pick(['walk', 'flight', 'surge', 'bogus']),
          count: randRange(-2, 10),
          patrolRadius: randRange(-5, 90),
          altitudeOffset: randRange(-5, 50),
          scale: randRange(-1, 5),
        })),
      };

      const sanitized = sanitizeWorldGenome(rawInput as never);
      const wire = encodeSwgWire(sanitized);
      const strict = parseSwgWireStrict(wire);
      assert.equal(
        strict.ok,
        true,
        `SWG sanitize fuzz trial ${t} failed: ${!strict.ok ? JSON.stringify(strict.errors) : ''}\n${wire}`
      );
      if (strict.ok) {
        const reEncoded = encodeSwgWire(strict.genome);
        const strict2 = parseSwgWireStrict(reEncoded);
        assert.equal(strict2.ok, true, `SWG route parity trial ${t} failed`);
        if (strict2.ok) assert.equal(encodeSwgWire(strict2.genome), reEncoded);
      }

      const noisyWire = `${wire}\nL:%0A|%0D|MA|99,-99,9,99|extra\nE:%0A|custom_asset|walk|9,99,99,9|extra\nBOGUS`;
      const lenient = parseSwgWire(noisyWire);
      const strictFromLenient = parseSwgWireStrict(encodeSwgWire(lenient));
      assert.equal(
        strictFromLenient.ok,
        true,
        `SWG lenient fuzz trial ${t} failed: ${!strictFromLenient.ok ? JSON.stringify(strictFromLenient.errors) : ''}`
      );
    }

    // 4. SMG (400 trials)
    const smgProfiles = ['circle', 'oval', 'box', 'hex', 'airfoil', 'diamond', 'crescent', 'bogus'] as const;
    const smgRoles = ['core', 'limb', 'appendage', 'crest', 'armor', 'engine', 'sensor', 'bogus'] as const;
    for (let t = 0; t < TRIALS; t++) {
      const partCount = randInt(0, 22);
      const rawInput = {
        name: pick(NOISY_STRINGS),
        category: pick(NOISY_STRINGS),
        description: pick(NOISY_STRINGS),
        latentCoords: [randRange(-3, 3), randRange(-3, 3)],
        parts: Array.from({ length: partCount }, () => {
          const nodeCount = randInt(0, 15);
          return {
            id: pick(['dup_p', '   ', '%0A', 'part|pipe', 'core_a']),
            name: pick(NOISY_STRINGS),
            role: pick(smgRoles),
            mirrorX: rand() < 0.5,
            topology: rand() < 0.5 ? 'sdf_smooth' : 'loft',
            booleanOp: rand() < 0.15 ? 'subtract' : 'add',
            blendSmoothness: randRange(-1, 2),
            material: {
              color: rand() < 0.5 ? '#aabbcc' : 'bad',
              roughness: randRange(-1, 2),
              metalness: randRange(-1, 2),
              clearcoat: randRange(-1, 2),
            },
            nodes: Array.from({ length: nodeCount }, () => ({
              id: pick(NOISY_STRINGS),
              pos: [randRange(-8, 8), randRange(-4, 10), randRange(-8, 8)],
              radius: randRange(-1, 4),
              aspect: randRange(-1, 6),
              profile: pick(smgProfiles),
              sharpness: randRange(-1, 3),
              roll: randRange(-30, 30),
            })),
          };
        }),
      };

      const sanitized = sanitizeGenome(rawInput);
      const wire = encodeSmgWire(sanitized);
      const strict = parseSmgWireStrict(wire);
      assert.equal(
        strict.ok,
        true,
        `SMG sanitize fuzz trial ${t} failed: ${!strict.ok ? JSON.stringify(strict.errors) : ''}\n${wire}`
      );
      if (strict.ok) {
        const reEncoded = encodeSmgWire(strict.genome);
        const strict2 = parseSmgWireStrict(reEncoded);
        assert.equal(strict2.ok, true, `SMG route parity trial ${t} failed`);
        if (strict2.ok) assert.equal(encodeSmgWire(strict2.genome), reEncoded);
      }

      const noisyWire = `${wire}\nP:dup_p|Dup|core|0|S|9|#fff,9,9,9|9,9,9,9;0,1,0,.3\nBOGUS`;
      const lenient = parseSmgWire(noisyWire);
      const strictFromLenient = parseSmgWireStrict(encodeSmgWire(lenient));
      assert.equal(
        strictFromLenient.ok,
        true,
        `SMG lenient fuzz trial ${t} failed: ${!strictFromLenient.ok ? JSON.stringify(strictFromLenient.errors) : ''}`
      );
    }
  } finally {
    console.warn = origWarn;
  }
});

