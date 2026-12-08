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
