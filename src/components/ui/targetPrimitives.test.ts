import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { IconButton, type IconButtonProps } from './IconButton';
import {
  CompactPillButton,
  type CompactPillButtonProps,
} from './CompactPillButton';
import {
  ColorSwatchButton,
  type ColorSwatchButtonProps,
} from './ColorSwatchButton';
import {
  flushWaveformScrubCommit,
  formatWaveformTimecode,
  recordWaveformScrubChange,
  WAVEFORM_SCRUB_COMMIT_KEYS,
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

test('IconButton defaults type="button", enforces 44x44px min-h-[44px] min-w-[44px], supports React 19 ref, and forwards aria-label', () => {
  const btnRef = React.createRef<HTMLButtonElement>();
  const propsWithRef: IconButtonProps = {
    ref: btnRef,
    'aria-label': 'Delete active scene',
    className: 'rounded-md border text-rose-400',
  };
  const html = renderToStaticMarkup(
    React.createElement(IconButton, propsWithRef, 'X')
  );
  assert.match(html, /<button\b[^>]*type="button"/);
  assert.match(html, /aria-label="Delete active scene"/);
  assert.match(html, /min-h-\[44px\]/);
  assert.match(html, /min-w-\[44px\]/);
  assert.match(html, /disabled:opacity-40/);
  assert.match(html, /disabled:cursor-not-allowed/);
  assert.match(html, /focus-visible:outline-2/);
  assert.match(html, /focus-visible:outline-\[var\(--color-accent-sky,#38bdf8\)\]/);
  assert.doesNotMatch(html, /\boutline-none\b/);
});

test('CompactPillButton defaults type="button", enforces 44x44px min-h-[44px] min-w-[44px] and px-2.5, supports React 19 ref, and forwards aria-pressed', () => {
  const pillRef = React.createRef<HTMLButtonElement>();
  const propsWithRef: CompactPillButtonProps = {
    ref: pillRef,
    'aria-pressed': true,
    className: 'rounded text-[11px]',
  };
  const html = renderToStaticMarkup(
    React.createElement(CompactPillButton, propsWithRef, 'Keep')
  );
  assert.match(html, /<button\b[^>]*type="button"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /min-h-\[44px\]/);
  assert.match(html, /min-w-\[44px\]/);
  assert.match(html, /\bpx-2\.5\b/);
  assert.match(html, /disabled:opacity-40/);
  assert.match(html, /disabled:cursor-not-allowed/);
  assert.match(html, /focus-visible:outline-2/);
  assert.match(html, /focus-visible:outline-\[var\(--color-accent-sky,#38bdf8\)\]/);
  assert.doesNotMatch(html, /\boutline-none\b/);
  assert.doesNotMatch(html, /\bsr-only\b/);
  assert.doesNotMatch(html, /\bsrcontext=/i);

  const withSrContextHtml = renderToStaticMarkup(
    React.createElement(
      CompactPillButton,
      {
        ref: pillRef,
        'aria-pressed': false,
        srContext: '  for Beat 3, nudge cut earlier  ',
      },
      '-1 Beat'
    )
  );
  assert.match(withSrContextHtml, /<button\b[^>]*type="button"/);
  assert.match(withSrContextHtml, /aria-pressed="false"/);
  assert.match(withSrContextHtml, /min-h-\[44px\]/);
  assert.match(withSrContextHtml, /min-w-\[44px\]/);
  assert.doesNotMatch(withSrContextHtml, /\bsrcontext=/i);
  assert.doesNotMatch(withSrContextHtml, /\baria-label=/);
  assert.match(
    withSrContextHtml,
    />-1 Beat<span class="sr-only"> for Beat 3, nudge cut earlier<\/span><\/button>/,
    'CompactPillButton must append trimmed srContext in an sr-only span with leading whitespace after visible children'
  );

  const emptySrContextHtml = renderToStaticMarkup(
    React.createElement(
      CompactPillButton,
      { srContext: '   ' },
      'Split on Beat'
    )
  );
  assert.doesNotMatch(
    emptySrContextHtml,
    /\bsr-only\b/,
    'CompactPillButton must omit sr-only span when srContext is empty or whitespace-only'
  );
});

test('ColorSwatchButton enforces 44x44px outer hit target, 24x24px inner swatch, --color-border-control boundary, and React 19 ref', () => {
  const swatchRef = React.createRef<HTMLButtonElement>();
  const selectedProps: ColorSwatchButtonProps = {
    ref: swatchRef,
    color: '#F59E0B',
    selected: true,
    'aria-label': 'Apply Amber Anodized material',
  };
  const selectedHtml = renderToStaticMarkup(
    React.createElement(ColorSwatchButton, selectedProps)
  );
  assert.match(selectedHtml, /<button\b[^>]*type="button"/);
  assert.match(selectedHtml, /aria-label="Apply Amber Anodized material"/);
  assert.match(selectedHtml, /aria-pressed="true"/);
  assert.match(selectedHtml, /min-h-\[44px\]/);
  assert.match(selectedHtml, /min-w-\[44px\]/);
  assert.match(selectedHtml, /\bp-2\.5\b/);
  assert.match(selectedHtml, /disabled:opacity-40/);
  assert.match(
    selectedHtml,
    /<span[^>]*aria-hidden="true"[^>]*style="background-color:#F59E0B"[^>]*class="[^"]*\bh-6\b[^"]*\bw-6\b/i
  );
  assert.match(selectedHtml, /group-enabled:group-hover:scale-110/);
  assert.match(selectedHtml, /motion-reduce:transition-none/);

  const unselectedHtml = renderToStaticMarkup(
    React.createElement(ColorSwatchButton, {
      color: '#111827',
      selected: false,
      'aria-label': 'Apply Obsidian Matte material',
    })
  );
  assert.match(unselectedHtml, /aria-pressed="false"/);
  assert.match(
    unselectedHtml,
    /border-\[var\(--color-border-control,#64748b\)\]/,
    'unselected swatch must use >=3:1 --color-border-control boundary token'
  );
});

test('WaveformScrubberSlider renders one 44px native range input, keeps 0:00 bars unplayed in Sunlight-visible bg-zinc-600, and flushes onCommit once per gesture', () => {
  assert.equal(formatWaveformTimecode(0), '0:00');
  assert.equal(formatWaveformTimecode(41.6), '0:42');
  assert.equal(formatWaveformTimecode(42), '0:42');
  assert.equal(formatWaveformTimecode(168), '2:48');
  assert.equal(formatWaveformTimecode(-5), '0:00');
  assert.equal(formatWaveformTimecode(Number.NaN), '0:00');

  const bars64 = Array.from({ length: 64 }, (_, i) => ((i % 8) + 1) / 8);

  // At rest (0:00), bar 0 and all 64 bars must stay unplayed (bg-zinc-600, zero amber bar fills)
  const atRestHtml = renderToStaticMarkup(
    React.createElement(WaveformScrubberSlider, {
      bars: bars64,
      min: 0,
      max: 168,
      step: 0.1,
      value: 0,
      onChange: () => {},
      ariaLabel: 'Song Beat Waveform Scrubber',
    })
  );
  const restBarMatches = atRestHtml.match(/style="height:\d+%"[^>]*class="([^"]*)"/g) ?? [];
  assert.equal(restBarMatches.length, 64);
  for (const [idx, barMarkup] of restBarMatches.entries()) {
    assert.match(
      barMarkup,
      /\bbg-zinc-600\b/,
      `bar ${idx} at 0:00 must use Sunlight-visible bg-zinc-600`
    );
    assert.doesNotMatch(
      barMarkup,
      /bg-\[#F59E0B\]/,
      `bar ${idx} at 0:00 must not light amber before playback starts`
    );
  }
  assert.doesNotMatch(
    atRestHtml,
    /bg-\[var\(--border-hairline\)\]/,
    'waveform bars and zero-line must not use bg-[var(--border-hairline)] on dark #09090B surface'
  );
  assert.match(atRestHtml, /\bbg-white\/15\b/, 'center zero-line must use bg-white/15');
  assert.match(atRestHtml, /\bpx-4\b/, 'outer container must reserve 16px px-4 horizontal padding');
  assert.match(atRestHtml, /focus-within:border-\[var\(--color-accent-sky\)\]/);
  assert.match(
    atRestHtml,
    /left-4 right-4 z-10 flex items-center forced-colors:hidden/,
    'decorative thumb overlay must inset left-4 right-4 and hide in forced-colors mode'
  );

  // Mid-song scrub (42s of 168s)
  const html = renderToStaticMarkup(
    React.createElement(WaveformScrubberSlider, {
      bars: bars64,
      min: 0,
      max: 168,
      step: 0.1,
      value: 42,
      onChange: () => {},
      ariaLabel: 'Song Beat Waveform Scrubber',
    })
  );

  const rangeInputs = html.match(/<input\b[^>]*type="range"[^>]*>/g) ?? [];
  assert.equal(rangeInputs.length, 1, 'must render exactly one native range input');
  assert.doesNotMatch(html, /<button\b/i, 'must not render 64 individual waveform buttons');

  const inputTag = rangeInputs[0]!;
  assert.match(inputTag, /\bmin="0"/);
  assert.match(inputTag, /\bmax="168"/);
  assert.match(inputTag, /\bstep="0\.1"/);
  assert.match(inputTag, /\bvalue="42"/);
  assert.match(inputTag, /min-h-\[44px\]/);
  assert.match(inputTag, /aria-label="Song Beat Waveform Scrubber"/);
  assert.match(inputTag, /aria-valuetext="0:42 of 2:48"/);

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

  // Drag / click-jump / keyboard commit tracking flushes onCommit once per gesture
  const previewCalls: number[] = [];
  const commitCalls: number[] = [];
  const pendingRef: { current: number | null } = { current: null };

  // 1) Continuous drag previews multiple frames, commits once on pointerup, and does not double-commit on blur
  recordWaveformScrubChange(pendingRef, '12.4', (v) => previewCalls.push(v));
  recordWaveformScrubChange(pendingRef, '28.7', (v) => previewCalls.push(v));
  assert.deepEqual(previewCalls, [12.4, 28.7]);
  assert.equal(commitCalls.length, 0);
  flushWaveformScrubCommit(pendingRef, (v) => commitCalls.push(v), 0, '28.7');
  assert.deepEqual(commitCalls, [28.7]);
  assert.equal(pendingRef.current, null);
  flushWaveformScrubCommit(pendingRef, (v) => commitCalls.push(v), 28.7);
  assert.deepEqual(commitCalls, [28.7], 'blur after pointerup must not double-commit');

  // 2) Keyboard scrub commits on navigation keyup (ArrowLeft/Right/Up/Down, Home, End, PageUp, PageDown)
  for (const key of [
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
  ]) {
    assert.ok(WAVEFORM_SCRUB_COMMIT_KEYS.has(key), `${key} must flush onCommit on keyup`);
  }
  assert.equal(WAVEFORM_SCRUB_COMMIT_KEYS.has('Tab'), false);
  recordWaveformScrubChange(pendingRef, '64.2', (v) => previewCalls.push(v));
  flushWaveformScrubCommit(pendingRef, (v) => commitCalls.push(v), 28.7, '64.2');
  assert.deepEqual(commitCalls, [28.7, 64.2]);

  // 3) Click-jump fallback on pointerup commits if target value differs from clampedValue
  flushWaveformScrubCommit(pendingRef, (v) => commitCalls.push(v), 64.2, '91.5');
  assert.deepEqual(commitCalls, [28.7, 64.2, 91.5]);

  const sliderSrc = readRepoFile('src', 'components', 'ui', 'WaveformScrubberSlider.tsx');
  assert.match(sliderSrc, /onPointerUp=/);
  assert.match(sliderSrc, /onPointerCancel=/);
  assert.match(sliderSrc, /onBlur=/);
  assert.match(sliderSrc, /onKeyUp=/);
});

test('src/index.css styles .studio-slider with 44px hit height, 24x24px thumbs, and dual-theme --color-focus-ring focus ring', () => {
  const css = readRepoFile('src', 'index.css');

  const sliderRule = css.match(/input\[type='range'\]\.studio-slider\s*\{([^}]+)\}/);
  assert.ok(sliderRule, 'src/index.css must define input[type="range"].studio-slider');
  assert.match(sliderRule[1]!, /min-height:\s*44px/);
  assert.match(sliderRule[1]!, /(?:^|;|\s)height:\s*44px/);

  const webkitThumb = css.match(
    /input\[type='range'\]\.studio-slider::-webkit-slider-thumb\s*\{([^}]+)\}/
  );
  assert.ok(webkitThumb, 'src/index.css must define ::-webkit-slider-thumb');
  assert.match(webkitThumb[1]!, /width:\s*24px/);
  assert.match(webkitThumb[1]!, /height:\s*24px/);
  assert.match(webkitThumb[1]!, /margin-top:\s*-10px/);

  const mozThumb = css.match(
    /input\[type='range'\]\.studio-slider::-moz-range-thumb\s*\{([^}]+)\}/
  );
  assert.ok(mozThumb, 'src/index.css must define ::-moz-range-thumb');
  assert.match(mozThumb[1]!, /width:\s*24px/);
  assert.match(mozThumb[1]!, /height:\s*24px/);

  assert.match(
    css,
    /input\[type='range'\]\.studio-slider:focus-visible::-webkit-slider-thumb\s*\{[^}]*outline:\s*2px solid var\(--color-focus-ring\);/,
    'WebKit focus-visible thumb must use dual-theme var(--color-focus-ring)'
  );
  assert.match(
    css,
    /input\[type='range'\]\.studio-slider:focus-visible::-moz-range-thumb\s*\{[^}]*outline:\s*2px solid var\(--color-focus-ring\);/,
    'Firefox focus-visible thumb must use dual-theme var(--color-focus-ring)'
  );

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

test('audited studio components enforce 44x44px primitives, drag isolation, 320px reflow, and state-invariant ARIA toggle parity', () => {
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
    /function FilmWaveformScrubber[\s\S]*?onPreviewPlayhead\s*=\s*setPlayheadSec[\s\S]*?useFilmPlayheadSec\(\)[\s\S]*?<WaveformScrubberSlider[\s\S]*?step=\{0\.1\}[\s\S]*?value=\{playheadSec\}[\s\S]*?onChange=\{\(sec\)\s*=>\s*onPreviewPlayhead\(sec\)\}[\s\S]*?onCommit=\{onJumpPlayhead\}/,
    'FilmWaveformScrubber must isolate live drag scrubbing to setPlayheadSec and commit via onCommit={onJumpPlayhead}'
  );
  assert.match(
    filmWorkspace,
    /aria-pressed=\{ent\.pinnedToWorldBible\}\s+aria-label=\{`Pin \$\{ent\.name\} \(\$\{ent\.angleLabel\}\)`\}[\s\S]*?\{ent\.pinnedToWorldBible \? 'Pin ✓' : 'Pin'\}/,
    'FilmStudioWorkspace Stage 2 Pin button must pair aria-pressed with state-invariant label matching visible Pin text'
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
    /flex items-center gap-1\.5 min-h-\[44px\] pl-1 pr-2 rounded-lg border shrink-0/,
    'StudioDock reference image chip must allow min-h-[44px] for its 44x44px IconButton'
  );
  assert.match(
    studioDock,
    /aria-pressed=\{modulators\.radialSymmetry === n\}/,
    'StudioDock Radial Fold pills must expose aria-pressed'
  );
  assert.match(
    studioDock,
    /aria-pressed=\{modulators\.fractalDepth === d\}/,
    'StudioDock Phyllotaxis pills must expose aria-pressed'
  );
  assert.match(
    studioDock,
    /aria-pressed=\{activePart\.mirrorX\}/,
    'StudioDock Mirror X pill must expose aria-pressed'
  );
  assert.match(
    studioDock,
    /aria-pressed=\{selectedNodeIdx === ni\}/,
    'StudioDock Spine node pills must expose aria-pressed'
  );
  assert.doesNotMatch(
    studioDock,
    /\bmin-h-6\b/,
    'StudioDock must not leave 24px min-h-6 on spine profile select'
  );
  assert.match(
    studioDock,
    /flex items-center gap-2 flex-wrap[\s\S]*?<ColorSwatchButton/,
    'StudioDock material swatches must use gap-2 flex-wrap spacing'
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
  assert.match(
    jarvisDock,
    /flex flex-wrap gap-3 p-2 rounded-lg[\s\S]*?className="absolute -top-3 -right-3 rounded-full"[\s\S]*?className="h-6 w-6 rounded-full/,
    'JarvisSideSnapDock attachment strip must space thumbnails with gap-3 and wrap 24px badge inside 44x44px IconButton'
  );
  assert.match(
    jarvisDock,
    /aria-label=\{`Inspect \$\{ent\.name\}`\}/,
    'JarvisSideSnapDock Vault Inspect button must disambiguate entity name while starting with Inspect'
  );
  assert.match(
    jarvisDock,
    /aria-pressed=\{ent\.pinnedToWorldBible\}\s+aria-label=\{`Pin \$\{ent\.name\}`\}[\s\S]*?\{ent\.pinnedToWorldBible \? 'Pin ✓' : 'Pin'\}/,
    'JarvisSideSnapDock Vault Pin button must expose aria-pressed and state-invariant Pin label'
  );
  assert.deepEqual(
    findRawButtonsMatching(jarvisDock, /\bpy-0\.5\b|\bh-5\b|\bw-5\b/),
    [],
    'JarvisSideSnapDock must have no undersized raw buttons'
  );

  const filmDirector = readRepoFile('src', 'components', 'FilmDirectorPanel.tsx');
  assert.match(filmDirector, /<IconButton\b/);
  assert.match(filmDirector, /<CompactPillButton\b/);
  assert.match(
    filmDirector,
    /aria-pressed=\{project\.templateId === 'ai_pop_music_video'\}/
  );
  assert.match(
    filmDirector,
    /aria-pressed=\{project\.templateId === 'narrative_dialogue'\}/
  );
  assert.match(
    filmDirector,
    /aria-pressed=\{project\.vocalGuideAudio\}\s+aria-label="Synthesized vocal formant and beat audio guide"/,
    'FilmDirectorPanel vocal guide toggle must keep state-invariant aria-label after aria-pressed'
  );
  assert.match(filmDirector, /\btext-emerald-800\b/);
  assert.match(filmDirector, /\btext-rose-700\b/);
  assert.match(filmDirector, /\btext-amber-900\b/);
  assert.match(
    filmDirector,
    /aria-pressed=\{selectedActorDir\.vocalMode === vm\}/
  );
  assert.deepEqual(
    findRawButtonsMatching(filmDirector, /\bpy-0\.5\b|\bp-1(?![.\d])/),
    [],
    'FilmDirectorPanel must have no undersized raw buttons'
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
    assert.match(btn, /min-h-\[44px\]/, 'LatentWorldPad buttons must enforce 44px min-height');
  }
});

function findRawRangeInputsWithoutStudioSlider(source: string): string[] {
  const missing: string[] = [];
  const inputTags = source.matchAll(/<input\b[\s\S]*?\/>/g);
  for (const match of inputTags) {
    const tag = match[0];
    if (!/type=(?:"range"|'range')/.test(tag)) continue;
    if (!/\bstudio-slider\b/.test(tag)) {
      const line = source.slice(0, match.index).split(/\r?\n/).length;
      missing.push(`L${line}: ${tag.replace(/\s+/g, ' ').trim()}`);
    }
  }
  return missing;
}

test('missed compact buttons, range sliders, and checkbox labels adopt 44px target primitives', () => {
  const studioDock = readRepoFile('src', 'components', 'StudioDock.tsx');
  assert.match(
    studioDock,
    /<CompactPillButton\b[^>]*onClick=\{onResetModulators\}[\s\S]*?<span>Reset Fields<\/span>[\s\S]*?<\/CompactPillButton>/,
    'StudioDock Reset Fields must use CompactPillButton'
  );
  assert.doesNotMatch(
    studioDock,
    /<button\b[^>]*onClick=\{onResetModulators\}[\s\S]*?Reset Fields/,
    'StudioDock Reset Fields must not remain a raw <button>'
  );
  assert.deepEqual(
    findRawRangeInputsWithoutStudioSlider(studioDock),
    [],
    'Every native range input in StudioDock.tsx must include .studio-slider'
  );

  const worldDock = readRepoFile('src', 'components', 'WorldDock.tsx');
  assert.match(
    worldDock,
    /import\s*\{\s*CompactPillButton\s*\}\s*from\s*['"]\.\/ui\/CompactPillButton['"]/,
    'WorldDock must import CompactPillButton'
  );
  assert.match(
    worldDock,
    /<CompactPillButton\b[^>]*onClick=\{onResetOverview\}[\s\S]*?<span>Reset Camera<\/span>[\s\S]*?<\/CompactPillButton>/,
    'WorldDock Reset Camera must use CompactPillButton'
  );
  assert.doesNotMatch(
    worldDock,
    /<button\b[^>]*onClick=\{onResetOverview\}[\s\S]*?Reset Camera/,
    'WorldDock Reset Camera must not remain a raw <button>'
  );
  assert.deepEqual(
    findRawRangeInputsWithoutStudioSlider(worldDock),
    [],
    'Every native range input in WorldDock.tsx must include .studio-slider'
  );

  for (const workbenchFile of [
    'CharacterForgeModal.tsx',
    'EngineDock.tsx',
    'FilmDirectorPanel.tsx',
  ]) {
    const source = readRepoFile('src', 'components', workbenchFile);
    assert.deepEqual(
      findRawRangeInputsWithoutStudioSlider(source),
      [],
      `Every native range input in ${workbenchFile} must include .studio-slider`
    );
  }

  const jarvisDock = readRepoFile(
    'src',
    'components',
    'northbarn',
    'JarvisSideSnapDock.tsx'
  );
  assert.match(
    jarvisDock,
    /<CompactPillButton\b[^>]*onClick=\{\(\)\s*=>\s*onImportDriveFileToVault\(df\)\}[^>]*>\s*\+ Vault\s*<\/CompactPillButton>/,
    'JarvisSideSnapDock + Vault button must use CompactPillButton'
  );
  assert.doesNotMatch(
    jarvisDock,
    /<CompactPillButton\b[^>]*onClick=\{\(\)\s*=>\s*onImportDriveFileToVault\(df\)\}[^>]*\b(?:px-2|py-1)\b/,
    'JarvisSideSnapDock + Vault CompactPillButton must not override padding with px-2 or py-1'
  );
  assert.deepEqual(
    findRawRangeInputsWithoutStudioSlider(jarvisDock),
    [],
    'Every native range input in JarvisSideSnapDock.tsx must include .studio-slider'
  );

  const filmWorkspace = readRepoFile(
    'src',
    'components',
    'northbarn',
    'FilmStudioWorkspace.tsx'
  );
  assert.deepEqual(
    findRawRangeInputsWithoutStudioSlider(filmWorkspace),
    [],
    'Every native range input in FilmStudioWorkspace.tsx must include .studio-slider'
  );
  assert.match(
    filmWorkspace,
    /<label\b[^>]*\bmin-h-\[44px\][^>]*>[\s\S]*?type="checkbox"[\s\S]*?checked=\{autoStyleSwitchEnabled\}[\s\S]*?Auto-Switch ON/,
    'FilmStudioWorkspace Auto-Switch checkbox label must enforce min-h-[44px]'
  );

  const hubLanding = readRepoFile(
    'src',
    'components',
    'northbarn',
    'UnifiedHubLanding.tsx'
  );
  assert.match(
    hubLanding,
    /<label\b[^>]*\bmin-h-\[44px\][^>]*\bmin-w-\[44px\][^>]*>[\s\S]*?type="checkbox"[\s\S]*?checked=\{notePinned\}[\s\S]*?Pin\s*<\/label>/,
    'UnifiedHubLanding Pin checkbox label must enforce min-h-[44px] min-w-[44px]'
  );

  const engineDock = readRepoFile('src', 'components', 'EngineDock.tsx');
  assert.match(
    engineDock,
    /import\s*\{\s*CompactPillButton\s*\}\s*from\s*['"]\.\/ui\/CompactPillButton['"]/,
    'EngineDock must import CompactPillButton'
  );
  assert.match(
    engineDock,
    /<CompactPillButton\b(?:(?!<\/CompactPillButton>)[\s\S])*?srContext="step backward one frame"[\s\S]*?-1f\s*<\/CompactPillButton>/,
    'EngineDock -1f control must use CompactPillButton with srContext'
  );
  assert.match(
    engineDock,
    /<CompactPillButton\b(?:(?!<\/CompactPillButton>)[\s\S])*?srContext="step forward one frame"[\s\S]*?\+1f\s*<\/CompactPillButton>/,
    'EngineDock +1f control must use CompactPillButton with srContext'
  );
  assert.doesNotMatch(
    engineDock,
    /<button\b(?:(?!<\/button>)[\s\S])*?aria-label="Step (?:backward|forward) one frame"/,
    'EngineDock -1f/+1f controls must not remain raw <button> elements with mismatched aria-label'
  );

  const filmDirector = readRepoFile('src', 'components', 'FilmDirectorPanel.tsx');
  assert.match(
    filmDirector,
    /<CompactPillButton\b(?:(?!<\/CompactPillButton>)[\s\S])*?onClick=\{onTogglePlay\}[\s\S]*?srContext="directed film"[\s\S]*?\{playing \? 'Pause' : 'Play Film'\}[\s\S]*?<\/CompactPillButton>/,
    'FilmDirectorPanel Play Film / Pause control must use CompactPillButton with srContext'
  );
  assert.doesNotMatch(
    filmDirector,
    /<button\b(?:(?!<\/button>)[\s\S])*?onClick=\{onTogglePlay\}[\s\S]*?aria-label=\{playing \? 'Pause directed film' : 'Play directed film'\}/,
    'FilmDirectorPanel Play Film / Pause control must not remain a raw <button> with mismatched aria-label'
  );
});
