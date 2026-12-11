import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_KEEP_ALIVE,
  DEFAULT_OLLAMA_TEXT_MODEL,
  DEFAULT_OLLAMA_VISION_MODEL,
  LocalAiError,
  assertValidEcsWireOutput,
  assertValidSmgWireOutput,
  assertValidSpgWireOutput,
  assertValidSwgWireOutput,
  fetchLoadedOllamaModels,
  getOllamaStatus,
  resolveLocalOllamaConfig,
  runLocalOllamaChat,
  runLocalOllamaJson,
  stripBase64DataUrlPrefix,
  unloadOllamaModels,
} from './localAiRouter';

test('resolveLocalOllamaConfig enforces loopback URL unless OLLAMA_ALLOW_REMOTE=1', () => {
  const defaults = resolveLocalOllamaConfig({} as NodeJS.ProcessEnv);
  assert.equal(defaults.baseUrl, DEFAULT_OLLAMA_BASE_URL);
  assert.equal(defaults.textModel, DEFAULT_OLLAMA_TEXT_MODEL);
  assert.equal(defaults.visionModel, DEFAULT_OLLAMA_VISION_MODEL);
  assert.equal(defaults.keepAlive, DEFAULT_OLLAMA_KEEP_ALIVE);

  const trailingSlash = resolveLocalOllamaConfig({
    OLLAMA_BASE_URL: 'http://localhost:11434///',
  } as NodeJS.ProcessEnv);
  assert.equal(trailingSlash.baseUrl, 'http://localhost:11434');

  assert.throws(
    () =>
      resolveLocalOllamaConfig({
        OLLAMA_BASE_URL: 'http://10.0.0.55:11434',
      } as NodeJS.ProcessEnv),
    (err: unknown) =>
      err instanceof LocalAiError && err.statusCode === 400
  );

  const remoteAllowed = resolveLocalOllamaConfig({
    OLLAMA_BASE_URL: 'https://pod-11434.proxy.runpod.net/',
    OLLAMA_ALLOW_REMOTE: '1',
  } as NodeJS.ProcessEnv);
  assert.equal(remoteAllowed.baseUrl, 'https://pod-11434.proxy.runpod.net');
});

async function withCleanOllamaEnv<T>(fn: () => Promise<T>): Promise<T> {
  const keys = [
    'OLLAMA_BASE_URL',
    'OLLAMA_TEXT_MODEL',
    'OLLAMA_VISION_MODEL',
    'OLLAMA_KEEP_ALIVE',
    'OLLAMA_ALLOW_REMOTE',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = saved[k];
      }
    }
  }
}

test('runLocalOllamaJson selects qwen3:14b with think:false, keep_alive:5m, and parses JSON', async () => {
  await withCleanOllamaEnv(async () => {
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          message: { content: '{"ok":true,"count":3}' },
          prompt_eval_count: 112,
          eval_count: 14,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const schema = {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        count: { type: 'integer' },
      },
      required: ['ok', 'count'],
    };

    const res = await runLocalOllamaJson<{ ok: boolean; count: number }>(
      {
        systemInstruction: 'Return JSON only.',
        userText: 'Confirm status.',
        jsonSchema: schema,
      },
      mockFetch
    );

    assert.equal(capturedUrl, 'http://127.0.0.1:11434/api/chat');
    assert.equal(capturedBody.model, 'qwen3:14b');
    assert.equal(capturedBody.think, false);
    assert.equal(capturedBody.stream, false);
    assert.equal(capturedBody.keep_alive, '5m');
    assert.deepEqual(capturedBody.format, schema);
    assert.deepEqual(res.data, { ok: true, count: 3 });
    assert.equal(res.model, 'qwen3:14b');
    assert.equal(res.promptTokens, 112);
    assert.equal(res.outputTokens, 14);
  });
});

test('runLocalOllamaChat switches to qwen3-vl:8b for images and strips data URL prefix', async () => {
  let capturedBody: Record<string, unknown> = {};

  const mockFetch: typeof fetch = async (_input, init) => {
    capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        message: { content: 'Vision trace ready.' },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  assert.equal(
    stripBase64DataUrlPrefix('data:image/png;base64,iVBORw0KGgo='),
    'iVBORw0KGgo='
  );

  const res = await runLocalOllamaChat(
    {
      systemInstruction: 'Inspect image.',
      userText: 'Describe silhouette.',
      imagesBase64: ['data:image/png;base64,AAAA1234'],
    },
    mockFetch
  );

  assert.equal(capturedBody.model, 'qwen3-vl:8b');
  assert.equal(res.model, 'qwen3-vl:8b');
  const messages = capturedBody.messages as Array<{ images?: string[] }>;
  assert.deepEqual(messages[1]?.images, ['AAAA1234']);
});

test('runLocalOllamaChat and runLocalOllamaJson fail closed on ECONNREFUSED, 404 model, and bad JSON', async () => {
  await assert.rejects(
    () =>
      runLocalOllamaChat(
        { systemInstruction: 's', userText: 'u' },
        async () => {
          throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
        }
      ),
    (err: unknown) =>
      err instanceof LocalAiError &&
      err.statusCode === 503 &&
      err.message.includes('unreachable')
  );

  await assert.rejects(
    () =>
      runLocalOllamaChat(
        { systemInstruction: 's', userText: 'u' },
        async () =>
          new Response(JSON.stringify({ error: "model 'qwen3:14b' not found" }), {
            status: 404,
          })
      ),
    (err: unknown) =>
      err instanceof LocalAiError &&
      err.statusCode === 503 &&
      err.message.includes('ollama pull qwen3:14b')
  );

  await assert.rejects(
    () =>
      runLocalOllamaJson(
        {
          systemInstruction: 's',
          userText: 'u',
          jsonSchema: { type: 'object' },
        },
        async () =>
          new Response(
            JSON.stringify({ message: { content: '{not-valid-json' } }),
            { status: 200 }
          )
      ),
    (err: unknown) =>
      err instanceof LocalAiError &&
      err.statusCode === 502 &&
      err.message.includes('malformed JSON')
  );
});

test('Wire structural validators fail closed on invalid payloads and pass valid payloads', () => {
  assert.throws(
    () => assertValidSmgWireOutput('#Bad|Prop|0,0|Missing parts'),
    (err: unknown) => err instanceof LocalAiError && err.statusCode === 422
  );
  assert.throws(
    () =>
      assertValidSmgWireOutput(
        '#ZeroRadius|Prop|0,0|Bad radius\nP:core|Core|core|0|S|0.1|#ffffff,.4,.2,.1|0,1,0,0,1,C;0,2,0,0.4,1,C'
      ),
    (err: unknown) => err instanceof LocalAiError && err.statusCode === 422
  );
  const validSmg =
    '```smg\n#Lantern|Prop|0.2,-0.1|Iron lantern\nP:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H\n```';
  assert.ok(assertValidSmgWireOutput(validSmg).startsWith('#Lantern'));

  assert.throws(
    () => assertValidSwgWireOutput('#Incomplete\nT:1,2,3'),
    (err: unknown) => err instanceof LocalAiError && err.statusCode === 422
  );
  const validSwg = [
    '#Starlight Basin|Mythic|-0.2,0.5|Alpine basin under indigo stars',
    'T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35',
    'A:22.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
    'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
    'L:arch_1|Mirror Arch|MA|0,-16,1.3,0',
  ].join('\n');
  assert.ok(assertValidSwgWireOutput(validSwg).includes('L:arch_1'));

  assert.throws(
    () => assertValidSpgWireOutput('#BrokenGame|Sport|No sections'),
    (err: unknown) => err instanceof LocalAiError && err.statusCode === 422
  );
  const validSpg = [
    '#Barn Ice|Hockey|Fast 3v3 pond hockey',
    'A:stadium_rink|ice|54|26|6|1.4|4.3|3.2|1.2|1.8|#0b1020|#38bdf8',
    'W:9.8|0.18|7.5|0.12|0.82|0.76',
    'C:skater|1.2|14|32|1.35|7.5|16|10|18',
    'B:puck|0.28|0.32|0.4|0.2',
    'R:goals|3|1|180|5|0.7|0.6|balanced_122',
  ].join('\n');
  assert.ok(assertValidSpgWireOutput(validSpg).includes('W:9.8'));

  assert.throws(
    () =>
      assertValidEcsWireOutput(
        [
          '#NoPlayer|Sci-Fi|Missing player team|WASD',
          'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
          'A:foe|Drone|enemy|drone_orbiter|dynamic|1,1,1,0.2,0.5,0|none,8,0|chaser|none,none,0|20|#ef4444,#fca5a5',
          'S:s1|foe|ring|3|20|0|5',
          'G:g1|ON_COLLIDE|enemy|any|SCORE|10|none',
        ].join('\n')
      ),
    (err: unknown) => err instanceof LocalAiError && err.statusCode === 422
  );
  const validEcs = [
    '#Star Skirmish|Space 6DoF|Dogfight through asteroid belt|WASD + Space',
    'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
    'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,bolt,0.2|100|#38bdf8,#e0f2fe',
    'S:s_hero|hero|origin|1|0|0|0',
    'G:g_score|ON_DESTROY|enemy|any|SCORE|50|none',
  ].join('\n');
  assert.ok(assertValidEcsWireOutput(validEcs).includes('A:hero'));
});

test('Wire structural validators accept inline and trailing triple backticks both raw and wrapped in outer fences', () => {
  const smgRaw = [
    '#Lantern|Prop|0.2,-0.1|Iron ```lantern``` trailing ```',
    'P:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H',
  ].join('\n');
  const swgRaw = [
    '#Starlight Basin|Mythic|-0.2,0.5|Alpine ```basin``` trailing ```',
    'T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35',
    'A:22.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
    'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
    'L:arch_1|Mirror Arch|MA|0,-16,1.3,0',
  ].join('\n');
  const spgRaw = [
    '#Barn Ice|Hockey|Fast ```3v3``` pond hockey ```',
    'A:stadium_rink|ice|54|26|6|1.4|4.3|3.2|1.2|1.8|#0b1020|#38bdf8',
    'W:9.8|0.18|7.5|0.12|0.82|0.76',
    'C:skater|1.2|14|32|1.35|7.5|16|10|18',
    'B:puck|0.28|0.32|0.4|0.2',
    'R:goals|3|1|180|5|0.7|0.6|balanced_122',
  ].join('\n');
  const ecsRaw = [
    '#Star Skirmish|Space 6DoF|Dogfight ```belt```|WASD + Space ```',
    'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
    'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,bolt,0.2|100|#38bdf8,#e0f2fe',
    'S:s_hero|hero|origin|1|0|0|0',
    'G:g_score|ON_DESTROY|enemy|any|SCORE|50|none',
  ].join('\n');

  const cases: Array<{
    tag: string;
    raw: string;
    validate: (input: string) => string;
  }> = [
    { tag: 'smg-wire', raw: smgRaw, validate: assertValidSmgWireOutput },
    { tag: 'swg-wire', raw: swgRaw, validate: assertValidSwgWireOutput },
    { tag: 'spg-wire', raw: spgRaw, validate: assertValidSpgWireOutput },
    { tag: 'ecs-wire', raw: ecsRaw, validate: assertValidEcsWireOutput },
  ];

  for (const { tag, raw, validate } of cases) {
    assert.equal(validate(raw), raw);
    const fencedLf = `\`\`\`${tag}\n${raw}\n\`\`\``;
    const fencedCrlf = `\`\`\`${tag}\r\n${raw.replace(/\n/g, '\r\n')}\r\n\`\`\``;
    const cleanedLf = validate(fencedLf);
    const cleanedCrlf = validate(fencedCrlf);
    assert.equal(cleanedLf, raw);
    assert.equal(cleanedCrlf, raw);
    // Idempotent across repeated validation
    assert.equal(validate(cleanedLf), raw);
  }
});

test('getOllamaStatus and unloadOllamaModels inspect /api/tags, /api/ps, and unload active models', async () => {
  let psCalls = 0;
  const unloadedModels: Array<Record<string, unknown>> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/tags')) {
      return new Response(
        JSON.stringify({
          models: [{ name: 'qwen3:14b' }, { name: 'qwen3-vl:8b' }],
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/api/ps')) {
      psCalls += 1;
      return new Response(
        JSON.stringify({
          models: psCalls <= 2 ? [{ name: 'qwen3:14b' }] : [],
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/api/chat')) {
      unloadedModels.push(
        JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      );
      return new Response(JSON.stringify({ done: true }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  const status = await getOllamaStatus(mockFetch);
  assert.equal(status.reachable, true);
  assert.equal(status.textModelInstalled, true);
  assert.equal(status.visionModelInstalled, true);
  assert.deepEqual(status.loadedModels, ['qwen3:14b']);
  assert.equal(status.error, undefined);

  const unloadRes = await unloadOllamaModels(mockFetch);
  assert.deepEqual(unloadRes.unloaded, ['qwen3:14b']);
  assert.deepEqual(unloadRes.activeModelsAfter, []);
  assert.equal(unloadedModels.length, 1);
  assert.equal(unloadedModels[0]?.model, 'qwen3:14b');
  assert.equal(unloadedModels[0]?.keep_alive, 0);
});

test('fetchLoadedOllamaModels throws LocalAiError and getOllamaStatus returns reachable: false on malformed JSON', async () => {
  await assert.rejects(
    () =>
      fetchLoadedOllamaModels(
        DEFAULT_OLLAMA_BASE_URL,
        async () =>
          new Response('{not-json', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
      ),
    (err: unknown) =>
      err instanceof LocalAiError &&
      err.statusCode === 502 &&
      err.message.includes('malformed JSON')
  );

  // Also verified through unloadOllamaModels
  await assert.rejects(
    () =>
      unloadOllamaModels(
        async () =>
          new Response('{not-json', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
      ),
    (err: unknown) =>
      err instanceof LocalAiError &&
      err.statusCode === 502 &&
      err.message.includes('malformed JSON')
  );

  // getOllamaStatus when /api/tags returns malformed JSON
  const badTagsStatus = await getOllamaStatus(async (input) => {
    const url = String(input);
    if (url.endsWith('/api/tags')) {
      return new Response('<html>bad gateway</html>', { status: 200 });
    }
    return new Response(JSON.stringify({ models: [] }), { status: 200 });
  });
  assert.equal(badTagsStatus.reachable, false);
  assert.ok(
    typeof badTagsStatus.error === 'string' &&
      badTagsStatus.error.includes('/api/tags') &&
      badTagsStatus.error.includes('malformed JSON')
  );

  // getOllamaStatus when /api/ps returns malformed JSON
  const badPsStatus = await getOllamaStatus(async (input) => {
    const url = String(input);
    if (url.endsWith('/api/tags')) {
      return new Response(
        JSON.stringify({ models: [{ name: 'qwen3:14b' }, { name: 'qwen3-vl:8b' }] }),
        { status: 200 }
      );
    }
    return new Response('not-json-ps', { status: 200 });
  });
  assert.equal(badPsStatus.reachable, false);
  assert.ok(
    typeof badPsStatus.error === 'string' &&
      badPsStatus.error.includes('/api/ps') &&
      badPsStatus.error.includes('malformed JSON')
  );
});

test('assertValidSmgWireOutput and assertValidSwgWireOutput enforce strict enum, hex, and prefix rules via parseSmgWireStrict and parseSwgWireStrict', () => {
  const is422 = (err: unknown) => err instanceof LocalAiError && err.statusCode === 422;

  // SMG: unknown profile code, unknown role, invalid hex color, and unknown prefix fail closed with 422
  assert.throws(
    () =>
      assertValidSmgWireOutput(
        '#BadProfile|Prop|0,0|Bad\nP:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,Z;0,1.1,0,0.25,1,H'
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidSmgWireOutput(
        '#BadRole|Prop|0,0|Bad\nP:body|Body|unknown_role|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H'
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidSmgWireOutput(
        '#BadHex|Prop|0,0|Bad\nP:body|Body|core|0|S|0.12|#fff,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H'
      ),
    is422
  );
  assert.throws(
    () =>
      assertValidSmgWireOutput(
        '#BadPrefix|Prop|0,0|Bad\nQ:garbage\nP:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H'
      ),
    is422
  );

  // SWG: unknown water/flora/landmark/actor tokens and invalid hex fail closed with 422, while legacy actor aliases pass
  const baseSwg = [
    '#Starlight Basin|Alpine Fantasy|-0.2,0.5|Alpine basin',
    'T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35',
    'A:22.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
    'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
    'L:arch_1|Mirror Arch|MA|0,-16,1.3,0',
    'E:act_1|kestrel_mech|walk|1,18,0,1.2',
  ];
  assert.equal(assertValidSwgWireOutput(baseSwg.join('\n')), baseSwg.join('\n'));

  assert.throws(
    () => assertValidSwgWireOutput(baseSwg.join('\n').replace(',OC,', ',XX,')),
    is422
  );
  assert.throws(
    () => assertValidSwgWireOutput(baseSwg.join('\n').replace(',PN,', ',ZZ,')),
    is422
  );
  assert.throws(
    () => assertValidSwgWireOutput(baseSwg.join('\n').replace('|MA|', '|QQ|')),
    is422
  );
  assert.throws(
    () => assertValidSwgWireOutput(baseSwg.join('\n').replace('|kestrel_mech|', '|dragon_boss|')),
    is422
  );
  assert.throws(
    () => assertValidSwgWireOutput(baseSwg.join('\n').replace('#0b132b', 'not-hex')),
    is422
  );
});

test('all four assertValid*WireOutput validators reject trailing W:NaN duplicates, invalid enums, non-hex colors, out-of-range numbers, and garbage lines with structured LocalAiError.errors', () => {
  const isStructured422 = (err: unknown): boolean =>
    err instanceof LocalAiError &&
    err.statusCode === 422 &&
    Array.isArray(err.errors) &&
    err.errors.length > 0;

  const validSmg = [
    '#Lantern|Prop|0.2,-0.1|Iron lantern',
    'P:body|Body|core|0|S|0.12|#334155,.5,.6,.2|0,0.2,0,0.35,1,H;0,1.1,0,0.25,1,H',
  ].join('\n');
  const validSwg = [
    '#Starlight Basin|Alpine Fantasy|-0.2,0.5|Alpine basin',
    'T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35',
    'A:22.5,50,0.006,#0b132b,#1c2541,#1b263b,#cbd5e1,#1e3a5f,OC,#e2e8f0',
    'B:#3b4d3b,#4d7049,#5b6370,#dbe4ee,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752',
    'L:arch_1|Mirror Arch|MA|0,-16,1.3,0',
  ].join('\n');
  const validSpg = [
    '#Barn Ice|Hockey|Fast 3v3 pond hockey',
    'A:stadium_rink|ice|54|26|6|1.4|4.3|3.2|1.2|1.8|#0b1020|#38bdf8',
    'W:9.8|0.18|7.5|0.12|0.82|0.76',
    'C:skater|1.2|14|32|1.35|7.5|16|10|18',
    'B:puck|0.28|0.32|0.4|0.2',
    'R:goals|3|1|180|5|0.7|0.6|balanced_122',
  ].join('\n');
  const validEcs = [
    '#Star Skirmish|Space 6DoF|Dogfight through asteroid belt|WASD + Space',
    'W:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8',
    'A:hero|Viper|player|starfighter|dynamic|1.1,0.9,2,0.3,0.4,0|flight_3d,18,6|none|rapid_blaster,none,0.2|100|#38bdf8,#e0f2fe',
    'S:s_hero|hero|origin|1|0|0|0',
    'G:g_score|ON_DESTROY|enemy|any|SCORE|50|none',
  ].join('\n');

  // Trailing corrupted W:NaN|... line must fail closed across all four Wire formats
  const trailingBadW = 'W:NaN|NaN|NaN|NaN|NaN|NaN';
  assert.throws(() => assertValidSmgWireOutput(`${validSmg}\n${trailingBadW}`), isStructured422);
  assert.throws(() => assertValidSwgWireOutput(`${validSwg}\n${trailingBadW}`), isStructured422);
  assert.throws(() => assertValidSpgWireOutput(`${validSpg}\n${trailingBadW}`), isStructured422);
  assert.throws(() => assertValidEcsWireOutput(`${validEcs}\n${trailingBadW}`), isStructured422);

  // SPG: invalid enum, non-hex color, out-of-range number, garbage line, and duplicate singleton fail closed
  assert.throws(
    () => assertValidSpgWireOutput(validSpg.replace('stadium_rink', 'hex_dome')),
    isStructured422
  );
  assert.throws(
    () => assertValidSpgWireOutput(validSpg.replace('#0b1020', 'blue')),
    isStructured422
  );
  assert.throws(
    () => assertValidSpgWireOutput(validSpg.replace('|54|', '|999|')),
    isStructured422
  );
  assert.throws(
    () => assertValidSpgWireOutput(`${validSpg}\nGARBAGE_LINE`),
    isStructured422
  );
  assert.throws(
    () => assertValidSpgWireOutput(`${validSpg}\nW:9.8|0.18|7.5|0.12|0.82|0.76`),
    isStructured422
  );

  // ECS: invalid enum, non-hex color, out-of-range number, garbage line, and duplicate W: fail closed
  assert.throws(
    () => assertValidEcsWireOutput(validEcs.replace('void_space', 'unknown_space')),
    isStructured422
  );
  assert.throws(
    () => assertValidEcsWireOutput(validEcs.replace('#0b1020', '#123')),
    isStructured422
  );
  assert.throws(
    () => assertValidEcsWireOutput(validEcs.replace('|100|', '|9999|')),
    isStructured422
  );
  assert.throws(
    () => assertValidEcsWireOutput(`${validEcs}\nGARBAGE_LINE`),
    isStructured422
  );
  assert.throws(
    () =>
      assertValidEcsWireOutput(
        `${validEcs}\nW:void_space|0|50,30,50|flight_6dof|score_target|300|90|#0b1020,#1e293b,#38bdf8`
      ),
    isStructured422
  );
});
