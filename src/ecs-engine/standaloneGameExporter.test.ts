import test from 'node:test';
import assert from 'node:assert/strict';
import { ECS_GAME_CARTRIDGES } from './ecsWire';
import { buildStandalonePlayable3DGameHtml } from './standaloneGameExporter';

test('buildStandalonePlayable3DGameHtml emits self-contained HTML5 3D WebGL game with ECS-Wire & Three.js importmap', () => {
  const cartridge = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const html = buildStandalonePlayable3DGameHtml(cartridge);

  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('<script type="importmap">'));
  assert.ok(html.includes('RoomEnvironment'));
  assert.ok(html.includes('data-start="true"'));
  assert.ok(html.includes(cartridge.name));
  assert.ok(html.includes('const GENOME ='));
});

test('buildStandalonePlayable3DGameHtml escapes unsafe HTML characters in titles and pitches', () => {
  const cartridge = {
    ...structuredClone(ECS_GAME_CARTRIDGES[1]),
    name: 'Sky <script>alert(1)</script> Spires',
  };
  const html = buildStandalonePlayable3DGameHtml(cartridge);

  assert.ok(!html.includes('<title>Sky <script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('buildStandalonePlayable3DGameHtml prevents HTML comment breakout via --!> in pitch', () => {
  const inertMarker = '--!><meta name="nb-comment-breakout" content="1"><!--';
  const genome = {
    ...structuredClone(ECS_GAME_CARTRIDGES[0]),
    pitch: `Arena test ${inertMarker} tail`,
  };
  const html = buildStandalonePlayable3DGameHtml(genome);
  const headContent = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1] ?? '';

  assert.ok(headContent.length > 0);
  assert.ok(!headContent.includes('--!><meta name="nb-comment-breakout" content="1">'));
  assert.ok(!headContent.includes('<meta name="nb-comment-breakout"'));
  assert.equal((headContent.match(/<!--/g) ?? []).length, 1);
  assert.equal((headContent.match(/-->/g) ?? []).length, 1);
  assert.equal((headContent.match(/--!>/g) ?? []).length, 0);

  const genomeMatch = html.match(/const GENOME = (\{[\s\S]*?\});/);
  assert.ok(genomeMatch, 'Expected live GENOME JSON payload in module script');
  const parsedGenome = JSON.parse(genomeMatch[1]);
  assert.equal(parsedGenome.pitch, genome.pitch);
});

test('buildStandalonePlayable3DGameHtml escapes comment sequences and raw HTML tags across genome fields without altering GENOME JSON', () => {
  const base = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const mutatedArchetypes = base.archetypes.map((arch, index) => {
    if (index === 0) {
      return { ...arch, name: 'Ace --!><svg> <!--' };
    }
    if (index === 1) {
      return { ...arch, name: 'Bot ---->---!><b>' };
    }
    return arch;
  });

  const genome = {
    ...base,
    name: 'Nova --!><b>X</b> <!-- -->',
    genre: 'Sim ---><i>Y</i> ---!>',
    pitch: 'Pitch --!> --> <!-- ---!> ----> <img src=x onerror=alert(1)> end',
    controlsHint: 'WASD ---!> ----> <!-- --!> <span>Go</span>',
    archetypes: mutatedArchetypes,
  };

  const html = buildStandalonePlayable3DGameHtml(genome);
  const headContent = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1] ?? '';
  const commentMatch = headContent.match(/<!--([\s\S]*?)-->/);

  assert.ok(commentMatch, 'Expected ECS-Wire HTML comment in <head>');
  const commentBody = commentMatch[1];

  // Exactly one opening and closing comment delimiter in <head>, and no comment-end-bang
  assert.equal((headContent.match(/<!--/g) ?? []).length, 1);
  assert.equal((headContent.match(/-->/g) ?? []).length, 1);
  assert.equal((headContent.match(/--!>/g) ?? []).length, 0);

  // Comment body itself must not contain any unescaped angle brackets or comment sequences
  assert.ok(!commentBody.includes('<'));
  assert.ok(!commentBody.includes('>'));
  assert.ok(!commentBody.includes('--!>'));
  assert.ok(!commentBody.includes('-->'));
  assert.ok(!commentBody.includes('<!--'));
  assert.ok(!commentBody.includes('---!>'));
  assert.ok(!commentBody.includes('---->'));

  // Escaped forms should appear in the comment body
  assert.ok(commentBody.includes('--!&gt;'));
  assert.ok(commentBody.includes('--&gt;'));
  assert.ok(commentBody.includes('&lt;!--'));
  assert.ok(commentBody.includes('---!&gt;'));
  assert.ok(commentBody.includes('----&gt;'));
  assert.ok(commentBody.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(commentBody.includes('&lt;svg&gt;'));

  // Live GENOME JSON payload must remain unaltered
  const genomeMatch = html.match(/const GENOME = (\{[\s\S]*?\});/);
  assert.ok(genomeMatch, 'Expected live GENOME JSON payload in module script');
  const parsedGenome = JSON.parse(genomeMatch[1]);
  assert.equal(parsedGenome.name, genome.name);
  assert.equal(parsedGenome.genre, genome.genre);
  assert.equal(parsedGenome.pitch, genome.pitch);
  assert.equal(parsedGenome.controlsHint, genome.controlsHint);
  assert.equal(parsedGenome.archetypes[0].name, genome.archetypes[0].name);
  if (genome.archetypes.length > 1) {
    assert.equal(parsedGenome.archetypes[1].name, genome.archetypes[1].name);
  }
});
