import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

function extractRouteBlock(source: string, routeSignature: string): string {
  const startIdx = source.indexOf(routeSignature);
  assert.notEqual(
    startIdx,
    -1,
    `Expected server.ts to define route "${routeSignature}".`
  );
  const afterStart = source.slice(startIdx + routeSignature.length);
  const nextRouteMatch = /\r?\n  app\.(?:get|post|put|delete|patch)\(/.exec(
    afterStart
  );
  return nextRouteMatch
    ? source.slice(startIdx, startIdx + routeSignature.length + nextRouteMatch.index)
    : source.slice(startIdx);
}

test('AI Engine Boundary: server.ts contains zero imports or calls to runLocalOllamaChat, runLocalOllamaJson, or getOllamaStatus', () => {
  const serverSource = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
  const forbiddenSymbols = [
    'runLocalOllamaChat',
    'runLocalOllamaJson',
    'getOllamaStatus',
  ] as const;

  for (const symbol of forbiddenSymbols) {
    assert.equal(
      new RegExp(`\\b${symbol}\\b`).test(serverSource),
      false,
      `Forbidden Ollama symbol "${symbol}" found in server.ts. All Jarvis, Pair-Driver, Synthesis, and AI status routes MUST use src/hub/agyCliRouter.ts.`
    );
  }
});

test('AI Engine Boundary: server.ts routes all Jarvis, Pair-Driver, Synthesis, and AI status endpoints through agyCliRouter.ts', () => {
  const serverSource = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');

  assert.match(
    serverSource,
    /from\s+['"]\.\/src\/hub\/agyCliRouter['"]/,
    'server.ts must import Antigravity CLI helpers from ./src/hub/agyCliRouter.'
  );

  const routeExpectations: ReadonlyArray<{
    signature: string;
    requiredHelper: 'getAgyCliStatus' | 'runAgyJsonTurn' | 'runAgyTextTurn';
  }> = [
    { signature: "app.get('/api/ai/status',", requiredHelper: 'getAgyCliStatus' },
    { signature: "app.post('/api/jarvis/studio-chat',", requiredHelper: 'runAgyJsonTurn' },
    { signature: "app.post('/api/jarvis/plan-video',", requiredHelper: 'runAgyJsonTurn' },
    { signature: "app.post('/api/jarvis/critic-scene',", requiredHelper: 'runAgyJsonTurn' },
    { signature: "app.post('/api/agent-drive',", requiredHelper: 'runAgyJsonTurn' },
    { signature: "app.post('/api/synthesize',", requiredHelper: 'runAgyTextTurn' },
    { signature: "app.post('/api/synthesize-world',", requiredHelper: 'runAgyTextTurn' },
    { signature: "app.post('/api/synthesize-game',", requiredHelper: 'runAgyTextTurn' },
    { signature: "app.post('/api/synthesize-ecs',", requiredHelper: 'runAgyTextTurn' },
  ];

  for (const { signature, requiredHelper } of routeExpectations) {
    const block = extractRouteBlock(serverSource, signature);
    assert.ok(
      new RegExp(`\\b${requiredHelper}\\b`).test(block),
      `Route "${signature}" must call ${requiredHelper} from src/hub/agyCliRouter.ts.`
    );
  }
});

test('AI Engine Boundary: AGENTS.md does not list Jarvis, Pair-Driver, or Synthesis routes under Ollama', () => {
  const agentsDoc = fs.readFileSync(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8');

  assert.equal(
    /Remaining Synthesis,\s*Driver\s*&\s*Critic Routes\s*\([^)]*Ollama[^)]*\)/i.test(
      agentsDoc
    ),
    false,
    'AGENTS.md must not contain an Ollama section for Synthesis, Driver, or Critic routes.'
  );

  const lines = agentsDoc.split(/\r?\n/);
  const protectedRoutes = [
    '/api/jarvis/plan-video',
    '/api/jarvis/critic-scene',
    '/api/agent-drive',
    '/api/synthesize',
  ] as const;

  let inOllamaSubsection = false;
  for (const line of lines) {
    if (/^#{2,4}\s+/.test(line) || /^-\s+\*\*/.test(line)) {
      const mentionsOllamaAsSection =
        /ollama/i.test(line) &&
        !/zero\s+ollama|not\s+local\s+ollama|never\s+be\s+wired|fenced/i.test(line);
      if (/^#{2,4}\s+/.test(line)) {
        inOllamaSubsection = mentionsOllamaAsSection;
      } else if (/^-\s+\*\*/.test(line)) {
        inOllamaSubsection = mentionsOllamaAsSection;
      }
    }

    if (inOllamaSubsection) {
      for (const route of protectedRoutes) {
        assert.equal(
          line.includes(route),
          false,
          `AGENTS.md must not list "${route}" under an Ollama section: ${line}`
        );
      }
    }
  }
});
