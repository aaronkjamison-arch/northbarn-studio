import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { IconButton } from './IconButton';
import { CompactPillButton } from './CompactPillButton';
import { ColorSwatchButton } from './ColorSwatchButton';
import {
  formatWaveformTimecode,
  WaveformScrubberSlider,
} from './WaveformScrubberSlider';
import { LatentWorldPad } from '../LatentWorldPad';

const REPO_ROOT = process.cwd();

function readRepoFile(...segments: string[]): string {
  return fs.readFileSync(path.join(REPO_ROOT, ...segments), 'utf8');
}

function findRawButtonsMatching(source: string, pattern: RegExp): string[] {
  const matches: string[] = [];
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (!/<button\b/.test(lines[i]!)) continue;
    let block = '';
    for (let j = i; j < Math.min(lines.length, i + 20); j += 1) {
      block += `${lines[j]!}\n`;
      if (/(?:^|[^=])>\s*$/.test(lines[j]!) || /\/>\s*$/.test(lines[j]!)) {
        break;
      }
    }
    if (pattern.test(block)) {
      matches.push(`L${i + 1}: ${block.replace(/\s+/g, ' ').trim()}`);
    }
  }
  return matches;
}

test('IconButton defaults type="button", enforces 24x24px min-h-6 min-w-6, and forwards aria-label', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      IconButton,
      {
        'aria-label': 'Delete active scene',
        className: 'rounded-md border text-rose-400',
      },
      'X'
    )
  );
  assert.match(html, /<button\b[^>]*type="button"/);
  assert.match(html, /aria-label="Delete active scene"/);
  assert.match(html, /\bmin-h-6\b/);
  assert.match(html, /\bmin-w-6\b/);
  assert.match(html, /focus-visible:outline-2/);
  assert.doesNotMatch(html, /\boutline-none\b/);
});

test('CompactPillButton defaults type="button", enforces min-h-6 and px-2.5, and forwards aria-pressed', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      CompactPillButton,
      {
        'aria-pressed': true,
        className: 'rounded text-[11px]',
      },
      'Keep'
    )
  );
  assert.match(html, /<button\b[^>]*type="button"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /\bmin-h-6\b/);
  assert.match(html, /\bmin-w-6\b/);
  assert.match(html, /\bpx-2\.5\b/);
  assert.match(html, /focus-visible:outline-2/);
  assert.doesNotMatch(html, /\boutline-none\b/);
});

test('ColorSwatchButton enforces 24x24px swatch dimensions, color fill, and selected state', () => {
  const selectedHtml = renderToStaticMarkup(
    React.createElement(ColorSwatchButton, {
      color: '#F59E0B',
      selected: true,
      'aria-label': 'Apply Amber Anodized material',
    })
  );
  assert.match(selectedHtml, /<button\b[^>]*type="button"/);
  assert.match(selectedHtml, /aria-label="Apply Amber Anodized material"/);
  assert.match(selectedHtml, /aria-pressed="true"/);
  assert.match(selectedHtml, /\bmin-h-6\b/);
  assert.match(selectedHtml, /\bmin-w-6\b/);
  assert.match(selectedHtml, /\bh-6\b/);
  assert.match(selectedHtml, /\bw-6\b/);
  assert.match(selectedHtml, /background-color:#F59E0B/i);
  assert.match(selectedHtml, /motion-reduce:transition-none/);

  const unselectedHtml = renderToStaticMarkup(
    React.createElement(ColorSwatchButton, {
      color: '#111827',
      selected: false,
      'aria-label': 'Apply Obsidian Matte material',
    })
  );
  assert.match(unselectedHtml, /aria-pressed="false"/);
});

test('WaveformScrubberSlider renders one native range input over decorative aria-hidden RMS bars', () => {
  assert.equal(formatWaveformTimecode(0), '0:00');
  assert.equal(formatWaveformTimecode(42), '0:42');
  assert.equal(formatWaveformTimecode(168), '2:48');
  assert.equal(formatWaveformTimecode(-5), '0:00');
  assert.equal(formatWaveformTimecode(Number.NaN), '0:00');

  const bars64 = Array.from({ length: 64 }, (_, i) => ((i % 8) + 1) / 8);
  const html = renderToStaticMarkup(
    React.createElement(WaveformScrubberSlider, {
      bars: bars64,
      min: 0,
      max: 168,
      step: 1,
      value: 42,
      onChange: () => {},
      ariaLabel: 'Song Beat Waveform Scrubber',
    })
  );

  // Single native range input, zero <button> elements
  const rangeInputs = html.match(/<input\b[^>]*type="range"[^>]*>/g) ?? [];
  assert.equal(rangeInputs.length, 1, 'must render exactly one native range input');
  assert.doesNotMatch(html, /<button\b/i, 'must not render 64 individual waveform buttons');

  const inputTag = rangeInputs[0]!;
  assert.match(inputTag, /\bmin="0"/);
  assert.match(inputTag, /\bmax="168"/);
  assert.match(inputTag, /\bstep="1"/);
  assert.match(inputTag, /\bvalue="42"/);
  assert.match(inputTag, /aria-label="Song Beat Waveform Scrubber"/);
  assert.match(inputTag, /aria-valuetext="0:42 of 2:48"/);

  // Decorative RMS bars container must be aria-hidden="true"
  assert.match(html, /<div[^>]*aria-hidden="true"[^>]*class="[^"]*pointer-events-none[^"]*"/);
  const barDivs = html.match(/style="height:\d+%"/g) ?? [];
  assert.equal(barDivs.length, 64, 'must render all 64 decorative RMS bars');

  // Out-of-range values clamp safely
  const clampedHtml = renderToStaticMarkup(
    React.createElement(WaveformScrubberSlider, {
      bars: [0.5, 0.8],
      min: 0,
      max: 100,
      value: 250,
      onChange: () => {},
    })
  );
  assert.match(clampedHtml, /\bvalue="100"/);
  assert.match(clampedHtml, /aria-valuetext="1:40 of 1:40"/);
});

test('src/index.css styles .studio-slider with >=24px height and 24x24px WebKit + Firefox thumbs', () => {
  const css = readRepoFile('src', 'index.css');

  const sliderRule = css.match(/input\[type='range'\]\.studio-slider\s*\{([^}]+)\}/);
  assert.ok(sliderRule, 'src/index.css must define input[type="range"].studio-slider');
  assert.match(sliderRule[1]!, /min-height:\s*24px/);

  const webkitThumb = css.match(
    /input\[type='range'\]\.studio-slider::-webkit-slider-thumb\s*\{([^}]+)\}/
  );
  assert.ok(webkitThumb, 'src/index.css must define ::-webkit-slider-thumb');
  assert.match(webkitThumb[1]!, /width:\s*24px/);
  assert.match(webkitThumb[1]!, /height:\s*24px/);

  const mozThumb = css.match(
    /input\[type='range'\]\.studio-slider::-moz-range-thumb\s*\{([^}]+)\}/
  );
  assert.ok(mozThumb, 'src/index.css must define ::-moz-range-thumb');
  assert.match(mozThumb[1]!, /width:\s*24px/);
  assert.match(mozThumb[1]!, /height:\s*24px/);

  assert.match(
    css,
    /input\[type='range'\]\.studio-slider::-webkit-slider-runnable-track\s*\{/,
    'src/index.css must define ::-webkit-slider-runnable-track'
  );
  assert.match(
    css,
    /input\[type='range'\]\.studio-slider::-moz-range-track\s*\{/,
    'src/index.css must define ::-moz-range-track'
  );
});

test('audited studio components adopt shared 24x24px primitives and eliminate undersized buttons', () => {
  const filmWorkspace = readRepoFile(
    'src',
    'components',
    'northbarn',
    'FilmStudioWorkspace.tsx'
  );
  assert.match(filmWorkspace, /<WaveformScrubberSlider\b/);
  assert.match(filmWorkspace, /<CompactPillButton\b/);
  assert.match(
    filmWorkspace,
    /function FilmWaveformScrubber[\s\S]*?useFilmPlayheadSec\(\)[\s\S]*?<WaveformScrubberSlider/,
    'FilmWaveformScrubber must preserve useFilmPlayheadSec() subscription isolation'
  );
  assert.match(
    filmWorkspace,
    /data-testid="audio-status-badge"/,
    'Non-interactive audio-status-badge must remain untouched'
  );
  assert.deepEqual(
    findRawButtonsMatching(filmWorkspace, /\bpy-0\.5\b/),
    [],
    'FilmStudioWorkspace must have no raw <button> with py-0.5'
  );

  const studioDock = readRepoFile('src', 'components', 'StudioDock.tsx');
  assert.match(studioDock, /<IconButton\b/);
  assert.match(studioDock, /<CompactPillButton\b/);
  assert.match(studioDock, /<ColorSwatchButton\b/);
  assert.match(
    studioDock,
    /flex items-center gap-2 flex-wrap[\s\S]*?<ColorSwatchButton/,
    'StudioDock material swatches must use gap-2 spacing'
  );
  assert.deepEqual(
    findRawButtonsMatching(studioDock, /\bpy-0\.5\b|\bp-0\.5\b|\bw-5\b|\bh-5\b/),
    [],
    'StudioDock must have no undersized raw buttons or 20x20px swatches'
  );

  const jarvisDock = readRepoFile(
    'src',
    'components',
    'northbarn',
    'JarvisSideSnapDock.tsx'
  );
  assert.match(jarvisDock, /<IconButton\b/);
  assert.match(jarvisDock, /<CompactPillButton\b/);
  assert.deepEqual(
    findRawButtonsMatching(jarvisDock, /\bpy-0\.5\b|\bh-5\b|\bw-5\b/),
    [],
    'JarvisSideSnapDock must have no undersized raw buttons'
  );

  const filmDirector = readRepoFile('src', 'components', 'FilmDirectorPanel.tsx');
  assert.match(filmDirector, /<IconButton\b/);
  assert.match(filmDirector, /<CompactPillButton\b/);
  assert.deepEqual(
    findRawButtonsMatching(filmDirector, /\bpy-0\.5\b|\bp-1(?![.\d])/),
    [],
    'FilmDirectorPanel must have no undersized raw buttons'
  );

  const studioHub = readRepoFile('src', 'components', 'StudioHubWorkspace.tsx');
  assert.match(studioHub, /<IconButton\b/);
  assert.match(studioHub, /<CompactPillButton\b/);
  assert.deepEqual(
    findRawButtonsMatching(studioHub, /\bpy-0\.5\b/),
    [],
    'StudioHubWorkspace must have no raw <button> with py-0.5'
  );

  const aiXray = readRepoFile('src', 'components', 'AiXRayDrawer.tsx');
  assert.match(aiXray, /<CompactPillButton\b/);
  assert.deepEqual(
    findRawButtonsMatching(aiXray, /\bpy-0\.5\b/),
    [],
    'AiXRayDrawer must have no raw <button> with py-0.5'
  );

  // LatentWorldPad delegates interactive presets to Accessible2DPad (>=44x44px)
  const latentHtml = renderToStaticMarkup(
    React.createElement(LatentWorldPad, {
      coords: [0, 0],
      onChange: () => {},
      blendSummary: 'Balanced',
      isDark: true,
    })
  );
  const latentButtons = latentHtml.match(/<button\b[^>]*>/g) ?? [];
  assert.ok(latentButtons.length > 0, 'LatentWorldPad must render interactive preset buttons');
  for (const btn of latentButtons) {
    assert.doesNotMatch(btn, /\bpy-0\.5\b/, 'LatentWorldPad buttons must not use py-0.5');
    assert.match(btn, /min-h-\[44px\]|min-h-6/, 'LatentWorldPad buttons must enforce >=24px min-height');
  }
});
