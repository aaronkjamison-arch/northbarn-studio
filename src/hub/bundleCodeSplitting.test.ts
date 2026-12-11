import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { installLazyHeadlessCharacterForgeApi } from '../engine/characterForge/headlessCharacterForgeBridge';
import { mapRigAngleLabelToCameraPreset } from '../components/studioCameraPresets';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const MAX_ENTRY_CHUNK_BYTES = 1_000_000;
const FORBIDDEN_ENTRY_SYMBOLS = [
  'WebGLRenderer',
  'WebGPURenderer',
  'validateBytes',
  'ACCESSOR_INDEX_OOB',
] as const;

interface OutputChunkLike {
  type: 'chunk';
  fileName: string;
  name: string;
  isEntry: boolean;
  code: string;
  imports: string[];
  dynamicImports: string[];
}

function isOutputChunk(item: unknown): item is OutputChunkLike {
  return (
    typeof item === 'object' &&
    item !== null &&
    (item as { type?: unknown }).type === 'chunk'
  );
}

test('production Vite build keeps entry chunk < 1,000 kB and excludes Three.js and gltf-validator', async () => {
  const result = await build({
    configFile: path.resolve(REPO_ROOT, 'vite.config.ts'),
    logLevel: 'silent',
    build: {
      write: false,
    },
  });

  const outputs = Array.isArray(result) ? result : [result];
  const chunks: OutputChunkLike[] = [];
  for (const output of outputs) {
    if (output && typeof output === 'object' && 'output' in output && Array.isArray(output.output)) {
      for (const item of output.output) {
        if (isOutputChunk(item)) {
          chunks.push(item);
        }
      }
    }
  }

  const entryChunks = chunks.filter((c) => c.isEntry);
  assert.equal(entryChunks.length, 1, 'Expected exactly one production entry chunk');
  const entry = entryChunks[0]!;

  const entryByteLength = Buffer.byteLength(entry.code, 'utf8');
  assert.ok(
    entryByteLength < MAX_ENTRY_CHUNK_BYTES,
    `Entry chunk ${entry.fileName} is ${entryByteLength} bytes, exceeding ${MAX_ENTRY_CHUNK_BYTES} bytes`
  );

  for (const symbol of FORBIDDEN_ENTRY_SYMBOLS) {
    assert.equal(
      entry.code.includes(symbol),
      false,
      `Entry chunk ${entry.fileName} must not contain ${symbol}`
    );
  }

  for (const staticImport of entry.imports) {
    assert.equal(
      staticImport.includes('vendor-three'),
      false,
      `Entry chunk must not statically import vendor-three (${staticImport})`
    );
    assert.equal(
      staticImport.includes('vendor-gltf-validator'),
      false,
      `Entry chunk must not statically import vendor-gltf-validator (${staticImport})`
    );
  }

  const asyncChunkNames = chunks.filter((c) => !c.isEntry).map((c) => c.fileName);
  const expectedAsyncPrefixes = [
    'vendor-three',
    'vendor-gltf-validator',
    'EcsGraphViewport',
    'PhysicsEngineViewport',
    'StudioViewport',
    'WorldViewport',
    'FilmStudioWorkspace',
    'GameStudioWorkspace',
    'AppWebStudioWorkspace',
    'CharacterForgeModal',
    'importedGlbStore',
  ];

  for (const prefix of expectedAsyncPrefixes) {
    assert.ok(
      asyncChunkNames.some((fileName) => fileName.includes(prefix)),
      `Expected async chunk matching "${prefix}" in emitted chunks: ${asyncChunkNames.join(', ')}`
    );
  }
});

test('installLazyHeadlessCharacterForgeApi synchronously provides sample spec and lazy methods', () => {
  const api = installLazyHeadlessCharacterForgeApi();
  assert.equal(typeof api.build, 'function');
  assert.equal(typeof api.validateGlb, 'function');
  assert.equal(typeof api.getElvenQueenSampleSpec, 'function');

  const specA = api.getElvenQueenSampleSpec();
  const specB = api.getElvenQueenSampleSpec();
  assert.equal(specA.id, 'hero_elven_queen');
  assert.equal(specA.targetTriangles, 60000);
  assert.notEqual(specA, specB, 'getElvenQueenSampleSpec must return a fresh clone');
});

test('studioCameraPresets helper maps rig angle labels without Three.js dependency', () => {
  assert.equal(mapRigAngleLabelToCameraPreset('Front'), 'front');
  assert.equal(mapRigAngleLabelToCameraPreset('3/4 Hero'), 'three_quarter');
  assert.equal(mapRigAngleLabelToCameraPreset('Close-Up'), 'closeup');
  assert.equal(mapRigAngleLabelToCameraPreset('unknown'), 'studio');
});
