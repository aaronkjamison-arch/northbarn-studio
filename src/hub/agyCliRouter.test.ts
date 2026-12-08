import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  AgyCliError,
  getAgyCliStatus,
  runAgyJsonTurn,
  runAgyTextTurn,
  type AgySpawnRunner,
} from './agyCliRouter';

test('runAgyTextTurn pipes prompt strictly over stream-json stdin (zero -p/--print args), extracts response, and cleans conversation_id', async () => {
  const calls: Array<{ args: string[]; cwd: string; stdinInput?: string }> = [];
  const fakeRunner: AgySpawnRunner = async (_file, args, opts) => {
    calls.push({ args, cwd: opts.cwd, stdinInput: opts.stdinInput });
    if (args[0] === 'conversations') {
      return { stdout: 'Deleted 1 conversation.', stderr: '', exitCode: 0, timedOut: false };
    }
    return {
      stdout: [
        JSON.stringify({ event: 'init', conversation_id: 'conv_text_123' }),
        JSON.stringify({
          event: 'result',
          result: {
            conversation_id: 'conv_text_123',
            status: 'SUCCESS',
            response: '  Aragorn and Arwen share a mortal choice in the Appendices.  ',
            duration_seconds: 1.42,
            usage: {
              input_tokens: 1200,
              output_tokens: 85,
              cache_read_tokens: 900,
            },
          },
        }),
      ].join('\n'),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    };
  };

  const result = await runAgyTextTurn({
    model: 'gemini-4-carbon-high',
    systemInstruction: 'You are Jarvis.',
    userText: 'Explain the book arc.',
    spawnRunner: fakeRunner,
  });

  assert.equal(calls.length, 2);
  const firstArgs = calls[0]!.args;
  assert.ok(firstArgs.includes('--disable-slash-commands'));
  assert.ok(firstArgs.includes('--model'));
  assert.ok(firstArgs.includes('gemini-4-carbon-high'));
  assert.ok(firstArgs.includes('--input-format'));
  assert.ok(firstArgs.includes('--output-format'));
  assert.ok(!firstArgs.includes('-p'));
  assert.ok(!firstArgs.includes('--print'));
  assert.ok(!firstArgs.join(' ').includes('Explain the book arc.'));

  const sentNdjson = JSON.parse((calls[0]!.stdinInput ?? '').trim());
  assert.equal(sentNdjson.event, 'user');
  assert.equal(sentNdjson.message.role, 'user');
  assert.ok(sentNdjson.message.content.includes('You are Jarvis.'));
  assert.ok(sentNdjson.message.content.includes('Explain the book arc.'));

  assert.deepEqual(calls[1]!.args, [
    'conversations',
    'clean',
    '-y',
    'conv_text_123',
  ]);
  assert.equal(fs.existsSync(calls[0]!.cwd), false);
  assert.equal(
    result.text,
    'Aragorn and Arwen share a mortal choice in the Appendices.'
  );
  assert.equal(result.model, 'gemini-4-carbon-high');
  assert.equal(result.latencyMs, 1420);
  assert.equal(result.promptTokens, 1200);
  assert.equal(result.outputTokens, 85);
  assert.equal(result.cachedTokens, 900);
});

test('runAgyJsonTurn writes schema.json inside isolated temp dir, parses stream-json result.structured_output, and cleans up', async () => {
  let sawSchemaPath = '';
  let schemaContentsDuringRun = '';
  let callDirDuringRun = '';
  const cleanedIds: string[] = [];

  const fakeRunner: AgySpawnRunner = async (_file, args, opts) => {
    if (args[0] === 'conversations') {
      cleanedIds.push(args[3]!);
      return { stdout: '', stderr: '', exitCode: 0, timedOut: false };
    }
    callDirDuringRun = opts.cwd;
    const idx = args.indexOf('--json-schema');
    assert.ok(idx >= 0);
    sawSchemaPath = args[idx + 1]!;
    schemaContentsDuringRun = fs.readFileSync(sawSchemaPath, 'utf8');
    return {
      stdout: [
        JSON.stringify({ event: 'init', conversation_id: 'conv_json_456' }),
        JSON.stringify({
          event: 'result',
          result: {
            conversation_id: 'conv_json_456',
            status: 'SUCCESS',
            response: '{"ok":true}',
            structured_output: { ok: true, count: 3 },
            usage: { input_tokens: 400, output_tokens: 20, cache_read_tokens: 0 },
          },
        }),
      ].join('\n'),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    };
  };

  const res = await runAgyJsonTurn<{ ok: boolean; count: number }>({
    model: 'gemini-4-carbon-high',
    systemInstruction: 'Compile JSON.',
    userText: 'Emit count=3.',
    jsonSchema: {
      type: 'object',
      properties: { ok: { type: 'boolean' }, count: { type: 'integer' } },
      required: ['ok', 'count'],
    },
    spawnRunner: fakeRunner,
  });

  assert.equal(JSON.parse(schemaContentsDuringRun).required[1], 'count');
  assert.equal(fs.existsSync(sawSchemaPath), false);
  assert.equal(fs.existsSync(callDirDuringRun), false);
  assert.deepEqual(cleanedIds, ['conv_json_456']);
  assert.deepEqual(res.data, { ok: true, count: 3 });
});

test('image attachments stage safely into temp dir with --add-dir and clean up afterwards', async () => {
  let stagedFileExistsDuringRun = false;
  let addDirArg = '';
  let callDir = '';

  const fakeRunner: AgySpawnRunner = async (_file, args, opts) => {
    if (args[0] === 'conversations') {
      return { stdout: '', stderr: '', exitCode: 0, timedOut: false };
    }
    callDir = opts.cwd;
    const addIdx = args.indexOf('--add-dir');
    assert.ok(addIdx >= 0);
    addDirArg = args[addIdx + 1]!;
    const files = fs.readdirSync(addDirArg);
    stagedFileExistsDuringRun = files.includes('attachment_1.png');
    return {
      stdout: JSON.stringify({
        event: 'result',
        result: {
          conversation_id: 'conv_img_789',
          status: 'SUCCESS',
          response: 'Inspected attached frame cleanly.',
        },
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    };
  };

  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const out = await runAgyTextTurn({
    systemInstruction: 'Inspect image.',
    userText: 'Describe the frame.',
    images: [{ mimeType: 'image/png', base64Data: pngBytes.toString('base64') }],
    spawnRunner: fakeRunner,
  });

  assert.equal(stagedFileExistsDuringRun, true);
  assert.equal(addDirArg, callDir);
  assert.equal(fs.existsSync(callDir), false);
  assert.equal(out.text, 'Inspected attached frame cleanly.');
});

test('runAgyTextTurn fails closed with AgyCliError on timeout (504), ENOENT (503), non-SUCCESS (502), and empty response (422)', async () => {
  await assert.rejects(
    () =>
      runAgyTextTurn({
        systemInstruction: 'Sys',
        userText: 'Hi',
        spawnRunner: async () => ({
          stdout: '',
          stderr: '',
          exitCode: null,
          timedOut: true,
        }),
      }),
    (err: unknown) => err instanceof AgyCliError && err.statusCode === 504
  );

  await assert.rejects(
    () =>
      runAgyTextTurn({
        systemInstruction: 'Sys',
        userText: 'Hi',
        spawnRunner: async () => {
          const err = new Error('not found') as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        },
      }),
    (err: unknown) => err instanceof AgyCliError && err.statusCode === 503
  );

  await assert.rejects(
    () =>
      runAgyTextTurn({
        systemInstruction: 'Sys',
        userText: 'Hi',
        spawnRunner: async () => ({
          stdout: JSON.stringify({
            event: 'result',
            result: { status: 'FAILED', error: 'Quota exceeded' },
          }),
          stderr: '',
          exitCode: 1,
          timedOut: false,
        }),
      }),
    (err: unknown) => err instanceof AgyCliError && err.statusCode === 502
  );

  await assert.rejects(
    () =>
      runAgyTextTurn({
        systemInstruction: 'Sys',
        userText: 'Hi',
        spawnRunner: async (_file, args) => {
          if (args[0] === 'conversations') {
            return { stdout: '', stderr: '', exitCode: 0, timedOut: false };
          }
          return {
            stdout: JSON.stringify({
              event: 'result',
              result: {
                conversation_id: 'conv_empty',
                status: 'SUCCESS',
                response: '   ',
              },
            }),
            stderr: '',
            exitCode: 0,
            timedOut: false,
          };
        },
      }),
    (err: unknown) => err instanceof AgyCliError && err.statusCode === 422
  );
});

test('server.ts film-scope studio-chat prompt retains full 6-rule Where Starlight Falls World Bible and passes it via agy stdin', async () => {
  const serverSource = fs.readFileSync(
    path.resolve(process.cwd(), 'server.ts'),
    'utf8'
  );
  assert.ok(serverSource.includes('runAgyJsonTurn'), 'server.ts must route studio-chat through runAgyJsonTurn');
  assert.ok(serverSource.includes('Silent Acting'), 'server.ts must preserve Silent Acting rule');
  assert.ok(serverSource.includes('ZERO torches'), 'server.ts must preserve ZERO torches rule');
  assert.ok(serverSource.includes('Crystal Teardrop'), 'server.ts must preserve Crystal Teardrop rule');
  assert.ok(serverSource.includes('two separate foes'), 'server.ts must preserve two separate foes rule');

  const filmMatch = serverSource.match(/film:\s*`([\s\S]*?)`,/);
  assert.ok(filmMatch && filmMatch[1], 'server.ts must define film World Bible prompt');
  let capturedStdin = '';
  const captureRunner: AgySpawnRunner = async (_file, args, opts) => {
    if (args[0] === 'conversations') {
      return { stdout: '', stderr: '', exitCode: 0, timedOut: false };
    }
    capturedStdin = opts.stdinInput ?? '';
    return {
      stdout: JSON.stringify({
        event: 'result',
        result: {
          conversation_id: 'conv_wb_test',
          status: 'SUCCESS',
          response: '{"reply":"Checked World Bible."}',
          structured_output: { reply: 'Checked World Bible.' },
        },
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    };
  };

  await runAgyJsonTurn({
    model: 'gemini-4-carbon-high',
    systemInstruction: filmMatch[1],
    userText: 'Review Beat 1.',
    jsonSchema: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] },
    spawnRunner: captureRunner,
  });

  const payload = JSON.parse(capturedStdin.trim());
  assert.ok(payload.message.content.includes('Silent Acting'));
  assert.ok(payload.message.content.includes('ZERO torches'));
  assert.ok(payload.message.content.includes('Crystal Teardrop'));
  assert.ok(payload.message.content.includes('two separate foes'));
});

test('getAgyCliStatus parses available Carbon, Hydrogen, and Neon models', async () => {
  const status = await getAgyCliStatus(async () => ({
    stdout: `Available models:\n  gemini-4-carbon-high  Carbon High\n  gemini-4-hydrogen-high\n  gemini-4-hydrogen-low\n  gemini-4-neon-high\n`,
    stderr: '',
    exitCode: 0,
    timedOut: false,
  }));

  assert.equal(status.reachable, true);
  assert.equal(status.hasCarbonHigh, true);
  assert.equal(status.hasHydrogenHigh, true);
  assert.equal(status.hasHydrogenLow, true);
  assert.equal(status.hasNeonHigh, true);
});
