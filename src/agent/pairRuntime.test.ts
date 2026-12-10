import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalDirectorPlan,
  computeContextBreakdown,
  DIRECTOR_MISSION_PRESETS,
  parseAgentToolPlan,
  summarizeToolStats,
  type TraceTurn,
} from './pairRuntime';

test('parseAgentToolPlan handles markdown fences and caps valid plans at 6 steps', () => {
  const raw = '```json\n' + JSON.stringify({
    steps: [
      { tool: 'set_workspace', args: { workspace: 'engine' }, reason: 'Open rink' },
      { tool: 'capture_sim_burst', args: { seconds: 6 }, reason: 'Record 6s' },
      { tool: 'fork_12_futures', args: {}, reason: 'Fork futures' },
      { tool: 'adopt_best_future', args: {}, reason: 'Adopt winner' },
      { tool: 'train_fair_play_ai', args: { generations: 4 }, reason: 'Train AI' },
      { tool: 'set_age_tier', args: { tierId: 'u14' }, reason: 'U14' },
      { tool: 'set_cinema_rig', args: { rigMode: 'crane' }, reason: '7th step capped' },
    ],
  }) + '\n```';

  const parsed = parseAgentToolPlan(raw);
  assert.equal(parsed.length, 6);
  assert.equal(parsed[0].tool, 'set_workspace');
  assert.equal(parsed[1].tool, 'capture_sim_burst');
  assert.equal(parsed[5].tool, 'set_age_tier');
});

test('parseAgentToolPlan throws DomainValidationError with allowedValues when any step references an unknown tool', async () => {
  const { DomainValidationError } = await import('../hub/studioValidators');

  assert.throws(
    () =>
      parseAgentToolPlan({
        steps: [
          { tool: 'set_workspace', args: { workspace: 'engine' }, reason: 'Open rink' },
          { tool: 'drop_database', args: {}, reason: 'Unauthorized tool' },
        ],
      }),
    (err: unknown) =>
      err instanceof DomainValidationError &&
      err.field === 'steps[1].tool' &&
      /drop_database/.test(err.message) &&
      Array.isArray(err.allowedValues) &&
      err.allowedValues.includes('set_workspace') &&
      err.allowedValues.includes('build_wan22_shot_pack')
  );

  assert.throws(
    () =>
      parseAgentToolPlan({
        steps: [{ tool: '', args: {}, reason: 'Empty tool name' }],
      }),
    (err: unknown) =>
      err instanceof DomainValidationError &&
      err.field === 'steps[0].tool' &&
      Array.isArray(err.allowedValues) &&
      err.allowedValues.length === 14
  );
});

test('buildLocalDirectorPlan maps Cinema and HBHL director intents cleanly', () => {
  const cinemaSteps = buildLocalDirectorPlan('Stage sculpt in cinema and roll a dolly blocking shot');
  assert.equal(cinemaSteps[0].tool, 'stage_sculpt_in_cinema');
  assert.equal(cinemaSteps[1].tool, 'set_workspace');
  assert.equal(cinemaSteps[2].tool, 'set_cinema_rig');
  assert.equal(cinemaSteps[2].args.rigMode, 'dolly');

  const hockeySteps = buildLocalDirectorPlan('Test U14 Royal Road one-timer, fork 12 futures and adopt winner');
  assert.equal(hockeySteps.some((s) => s.tool === 'set_age_tier' && s.args.tierId === 'u14'), true);
  assert.equal(hockeySteps.some((s) => s.tool === 'select_hbhl_play'), true);
  assert.equal(hockeySteps.some((s) => s.tool === 'fork_12_futures'), true);
  assert.equal(hockeySteps.some((s) => s.tool === 'adopt_best_future'), true);

  const ecsSteps = buildLocalDirectorPlan('Switch to space fighter and sky island platformer in ECS');
  assert.equal(ecsSteps.some((s) => s.tool === 'load_ecs_cartridge' && s.args.cartridgeId === 'nebula_viper_6dof'), true);
  assert.equal(ecsSteps.some((s) => s.tool === 'load_ecs_cartridge' && s.args.cartridgeId === 'skyspire_ruins'), true);

  const blenderFreeSteps = buildLocalDirectorPlan(
    'Stage the soundstage indoor room with duet cast, 128 bpm aurora beat fx, and build a Wan 2.2 shot pack for 48 GB GPU'
  );
  assert.equal(
    blenderFreeSteps.some(
      (s) =>
        s.tool === 'set_cinema_stage_and_cast' &&
        s.args.roomId === 'obsidian_soundstage' &&
        s.args.formationId === 'duet_conversation'
    ),
    true
  );
  assert.equal(
    blenderFreeSteps.some(
      (s) =>
        s.tool === 'set_cinema_beat_fx' &&
        s.args.preset === 'aurora_ribbons' &&
        s.args.bpm === 128
    ),
    true
  );
  assert.equal(
    blenderFreeSteps.some((s) => s.tool === 'build_wan22_shot_pack'),
    true
  );
});

test('computeContextBreakdown and summarizeToolStats aggregate turns accurately', () => {
  const turns: TraceTurn[] = [
    {
      id: 't1',
      timestamp: 1000,
      prompt: DIRECTOR_MISSION_PRESETS[0].prompt,
      source: 'mission_preset',
      workspace: 'engine',
      totalDurationMs: 420,
      promptTokens: 32,
      outputTokens: 140,
      cachedTokens: 380,
      status: 'ok',
      spans: [
        {
          id: 's1',
          tool: 'capture_sim_burst',
          label: 'Capture 60Hz Burst',
          workspace: 'engine',
          status: 'ok',
          startOffsetMs: 0,
          durationMs: 110,
          argsSummary: 'seconds=6',
          resultSummary: '181 frames captured',
          tokensIn: 14,
          tokensOut: 28,
        },
        {
          id: 's2',
          tool: 'fork_12_futures',
          label: 'Fork 12 Futures',
          workspace: 'engine',
          status: 'ok',
          startOffsetMs: 110,
          durationMs: 280,
          argsSummary: '()',
          resultSummary: '12 branches (2,160 ticks)',
          tokensIn: 12,
          tokensOut: 64,
        },
      ],
    },
  ];

  const breakdown = computeContextBreakdown(turns, 1200, 145);
  assert.equal(breakdown.buckets.length, 5);
  assert.ok(breakdown.totalTokens > 800);
  assert.ok(breakdown.utilizationPct > 0 && breakdown.utilizationPct < 100);
  assert.ok(breakdown.estimatedCostUsd >= 0);

  const stats = summarizeToolStats(turns);
  assert.equal(stats.length, 2);
  assert.equal(stats[0].tool, 'fork_12_futures');
  assert.equal(stats[0].avgMs, 280);
});

test('parseAgentToolPlan throws DomainValidationError on malformed JSON and invalid argument shapes instead of silently returning []', async () => {
  const { DomainValidationError } = await import('../hub/studioValidators');

  // Malformed JSON string
  assert.throws(
    () => parseAgentToolPlan('{ "steps": [ { "tool": "set_workspace" '),
    (err: unknown) =>
      err instanceof DomainValidationError &&
      err.field === 'raw' &&
      /malformed JSON/i.test(err.message)
  );

  // Empty string
  assert.throws(
    () => parseAgentToolPlan('   '),
    (err: unknown) => err instanceof DomainValidationError && err.field === 'raw'
  );

  // Non-array / missing steps property
  assert.throws(
    () => parseAgentToolPlan({ wrongKey: [] }),
    (err: unknown) => err instanceof DomainValidationError && err.field === 'steps'
  );

  // Step item is not a plain object
  assert.throws(
    () => parseAgentToolPlan({ steps: ['not_an_object'] }),
    (err: unknown) => err instanceof DomainValidationError && err.field === 'steps[0]'
  );

  // Invalid args shape (array, null, or primitive)
  for (const badArgs of [null, ['array'], 'string_args', 42]) {
    assert.throws(
      () =>
        parseAgentToolPlan({
          steps: [{ tool: 'set_workspace', args: badArgs, reason: 'Bad args' }],
        }),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.field === 'steps[0].args' &&
        /args/i.test(err.message)
    );
  }
});
