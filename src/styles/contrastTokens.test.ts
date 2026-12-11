import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const SRC_DIR = path.resolve(process.cwd(), 'src');
const INDEX_CSS_PATH = path.resolve(process.cwd(), 'src/index.css');
const APP_TSX_PATH = path.resolve(process.cwd(), 'src/App.tsx');
const NORTHBARN_COMPONENTS_DIR = path.resolve(process.cwd(), 'src', 'components', 'northbarn');

const REQUIRED_TOKENS = [
  '--color-text-muted',
  '--color-text-placeholder',
  '--color-icon-subtle',
  '--color-border-control',
  '--color-slider-track',
  '--color-focus-ring',
] as const;

const OBSIDIAN_SURFACE_TOKENS = [
  '--color-surface-lowest',
  '--color-surface-canvas',
  '--color-surface-low',
  '--color-surface-container',
  '--color-surface-high',
  '--color-surface-highest',
  '--color-surface-bright',
  '--color-ink-primary',
  '--color-ink-soft',
  '--color-accent-primary',
  '--color-accent-container',
  '--color-accent-amber-ink',
  '--color-accent-amber-on-fill',
  '--color-accent-sky',
  '--color-accent-sky-ink',
  '--color-accent-sky-on-fill',
  '--color-status-healthy',
  '--color-status-ok-ink',
  '--color-status-danger',
  '--color-status-danger-ink',
] as const;

type SemanticTokenName = (typeof REQUIRED_TOKENS)[number];

/**
 * Parse a 6-digit hex color string (#RRGGBB) into normalized [0, 1] RGB channels.
 */
function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  assert.match(clean, /^[0-9a-fA-F]{6}$/, `Expected 6-digit hex color, got "${hex}"`);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

/**
 * Compute WCAG 2.2 relative luminance for an sRGB hex color.
 * https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
 */
function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex).map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Compute WCAG 2.2 contrast ratio between two hex colors.
 * https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
 */
function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Extract CSS custom property hex values from a selector block in src/index.css.
 */
function extractBlockTokens(css: string, blockHeaderPattern: RegExp): Record<string, string> {
  const match = css.match(blockHeaderPattern);
  assert.ok(match && match[1], `Could not find CSS block matching ${blockHeaderPattern}`);
  const body = match[1];
  const tokens: Record<string, string> = {};
  const propRe = /(--color-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g;
  let propMatch: RegExpExecArray | null;
  while ((propMatch = propRe.exec(body)) !== null) {
    tokens[propMatch[1]] = propMatch[2].toUpperCase();
  }
  return tokens;
}

/**
 * Extract CSS custom property rgba(...) values from a selector block in src/index.css.
 */
function extractBlockRgbaTokens(
  css: string,
  blockHeaderPattern: RegExp
): Record<string, [number, number, number, number]> {
  const match = css.match(blockHeaderPattern);
  assert.ok(match && match[1], `Could not find CSS block matching ${blockHeaderPattern}`);
  const body = match[1];
  const tokens: Record<string, [number, number, number, number]> = {};
  const propRe =
    /(--color-[a-z0-9-]+)\s*:\s*rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9]*\.?[0-9]+)\s*\)\s*;/g;
  let propMatch: RegExpExecArray | null;
  while ((propMatch = propRe.exec(body)) !== null) {
    tokens[propMatch[1]] = [
      Number(propMatch[2]),
      Number(propMatch[3]),
      Number(propMatch[4]),
      Number(propMatch[5]),
    ];
  }
  return tokens;
}

/**
 * Alpha-composite an sRGB rgba(...) color over an opaque 6-digit hex background.
 */
function compositeRgbaOverHex(
  rgba: [number, number, number, number],
  bgHex: string
): string {
  const [fgR, fgG, fgB, alpha] = rgba;
  const [bgR, bgG, bgB] = parseHexColor(bgHex).map((channel) => channel * 255);
  const blend = (fg: number, bg: number): string =>
    Math.round(fg * alpha + bg * (1 - alpha))
      .toString(16)
      .padStart(2, '0');
  return `#${blend(fgR, bgR)}${blend(fgG, bgG)}${blend(fgB, bgB)}`.toUpperCase();
}

const cssContent = fs.readFileSync(INDEX_CSS_PATH, 'utf8');
const themeTokens = extractBlockTokens(cssContent, /@theme\s*\{([\s\S]*?)\}/);
const darkTokens = extractBlockTokens(
  cssContent,
  /:root\s*,\s*\[data-theme=['"]dark['"]\]\s*\{([\s\S]*?)\}/
);
const darkRgbaTokens = extractBlockRgbaTokens(
  cssContent,
  /:root\s*,\s*\[data-theme=['"]dark['"]\]\s*\{([\s\S]*?)\}/
);
const lightTokens = extractBlockTokens(
  cssContent,
  /\[data-theme=['"]light['"]\]\s*\{([\s\S]*?)\}/
);
const lightRgbaTokens = extractBlockRgbaTokens(
  cssContent,
  /\[data-theme=['"]light['"]\]\s*\{([\s\S]*?)\}/
);

test('src/index.css defines all semantic contrast tokens in @theme, dark, and light scopes', () => {
  for (const token of [...REQUIRED_TOKENS, ...OBSIDIAN_SURFACE_TOKENS]) {
    assert.ok(themeTokens[token], `Missing ${token} in @theme`);
    assert.ok(darkTokens[token], `Missing ${token} in [data-theme="dark"]`);
    assert.ok(lightTokens[token], `Missing ${token} in [data-theme="light"]`);
  }
  assert.equal(darkTokens['--color-surface-lowest'], '#0E0E10');
  assert.equal(darkTokens['--color-surface-canvas'], '#131315');
  assert.equal(darkTokens['--color-surface-low'], '#1C1B1D');
  assert.equal(darkTokens['--color-surface-container'], '#201F22');
  assert.equal(darkTokens['--color-surface-high'], '#2A2A2C');
  assert.equal(darkTokens['--color-surface-highest'], '#353437');
  assert.equal(darkTokens['--color-surface-bright'], '#39393B');
  assert.equal(darkTokens['--color-focus-ring'], '#F59E0B');
  assert.equal(darkTokens['--color-accent-amber-on-fill'], '#09090B');
  assert.equal(lightTokens['--color-surface-canvas'], '#F4F5F7');
  assert.equal(lightTokens['--color-focus-ring'], '#B45309');
  assert.equal(lightTokens['--color-accent-container'], '#B45309');
  assert.equal(lightTokens['--color-accent-amber-on-fill'], '#FFFFFF');
  assert.match(
    cssContent,
    /:root\s*,\s*\[data-theme=['"]dark['"]\]\s*\{[\s\S]*?color-scheme:\s*dark;/,
    'Dark theme scope must declare color-scheme: dark'
  );
  assert.match(
    cssContent,
    /\[data-theme=['"]light['"]\]\s*\{[\s\S]*?color-scheme:\s*light;/,
    'Light theme scope must declare color-scheme: light'
  );
});

test('dark theme semantic tokens meet WCAG 2.2 Level AA contrast thresholds', () => {
  const obsidianSurfaces = ['#0E0E10', '#131315', '#1C1B1D'] as const;
  const textChecks: Array<{ token: SemanticTokenName; bg: string; minRatio: number }> = [
    ...obsidianSurfaces.map((bg) => ({
      token: '--color-text-muted' as const,
      bg,
      minRatio: 4.5,
    })),
    ...obsidianSurfaces.map((bg) => ({
      token: '--color-text-placeholder' as const,
      bg,
      minRatio: 4.5,
    })),
    { token: '--color-text-muted', bg: '#0D0D12', minRatio: 4.5 },
    { token: '--color-text-muted', bg: '#17171F', minRatio: 4.5 },
    { token: '--color-text-muted', bg: '#080C16', minRatio: 4.5 },
    { token: '--color-text-muted', bg: '#0B0E14', minRatio: 4.5 },
    { token: '--color-text-muted', bg: '#14171D', minRatio: 4.5 },
    { token: '--color-text-placeholder', bg: '#141924', minRatio: 4.5 },
    { token: '--color-text-placeholder', bg: '#0F172A', minRatio: 4.5 },
    { token: '--color-text-placeholder', bg: '#121722', minRatio: 4.5 },
    { token: '--color-text-placeholder', bg: '#14171D', minRatio: 4.5 },
    { token: '--color-text-placeholder', bg: '#11141B', minRatio: 4.5 },
    { token: '--color-text-placeholder', bg: '#0B0E14', minRatio: 4.5 },
    { token: '--color-text-placeholder', bg: '#111621', minRatio: 4.5 },
  ];

  const nonTextChecks: Array<{ token: SemanticTokenName; bg: string; minRatio: number }> = [
    ...obsidianSurfaces.map((bg) => ({
      token: '--color-icon-subtle' as const,
      bg,
      minRatio: 3.0,
    })),
    ...obsidianSurfaces.map((bg) => ({
      token: '--color-border-control' as const,
      bg,
      minRatio: 3.0,
    })),
    ...obsidianSurfaces.map((bg) => ({
      token: '--color-slider-track' as const,
      bg,
      minRatio: 3.0,
    })),
    { token: '--color-icon-subtle', bg: '#0B0E14', minRatio: 3.0 },
    { token: '--color-icon-subtle', bg: '#0D0D12', minRatio: 3.0 },
    { token: '--color-icon-subtle', bg: '#17171F', minRatio: 3.0 },
    { token: '--color-border-control', bg: '#0D0D12', minRatio: 3.0 },
    { token: '--color-border-control', bg: '#17171F', minRatio: 3.0 },
    { token: '--color-border-control', bg: '#141924', minRatio: 3.0 },
    { token: '--color-border-control', bg: '#0F172A', minRatio: 3.0 },
    { token: '--color-border-control', bg: '#14171D', minRatio: 3.0 },
    { token: '--color-border-control', bg: '#11141B', minRatio: 3.0 },
    { token: '--color-border-control', bg: '#0B0E14', minRatio: 3.0 },
    { token: '--color-slider-track', bg: '#0D0D12', minRatio: 3.0 },
    { token: '--color-slider-track', bg: '#17171F', minRatio: 3.0 },
    { token: '--color-slider-track', bg: '#141924', minRatio: 3.0 },
    { token: '--color-slider-track', bg: '#0B0E14', minRatio: 3.0 },
  ];

  for (const check of [...textChecks, ...nonTextChecks]) {
    const fg = darkTokens[check.token];
    const ratio = contrastRatio(fg, check.bg);
    assert.ok(
      ratio >= check.minRatio,
      `Dark ${check.token} (${fg}) on ${check.bg} has contrast ${ratio.toFixed(2)}:1, expected >= ${check.minRatio}:1`
    );
  }

  // Primary ink, soft ink, amber primary, and emerald healthy ink on Obsidian Studio surfaces
  for (const bg of obsidianSurfaces) {
    for (const token of [
      '--color-ink-primary',
      '--color-ink-soft',
      '--color-accent-primary',
      '--color-accent-amber-ink',
      '--color-accent-sky',
      '--color-accent-sky-ink',
      '--color-status-healthy',
      '--color-status-ok-ink',
      '--color-status-danger',
      '--color-status-danger-ink',
    ] as const) {
      const fg = darkTokens[token];
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= 4.5,
        `Obsidian dark ${token} (${fg}) on ${bg} has contrast ${ratio.toFixed(2)}:1, expected >= 4.5:1`
      );
    }
  }

  // Bright #F4F4F5 ink pill on #39393B (--color-surface-bright) passes WCAG AA
  assert.ok(
    contrastRatio(darkTokens['--color-ink-primary'], darkTokens['--color-surface-bright']) >= 4.5,
    'Primary ink on --color-surface-bright (#39393B) must pass WCAG AA'
  );

  // Semantic --color-focus-ring must meet >= 3.0:1 across all dark surface tiers (WCAG 2.2 SC 1.4.11 & 2.4.7)
  const allDarkSurfaceTiers = [
    darkTokens['--color-surface-lowest'],
    darkTokens['--color-surface-canvas'],
    darkTokens['--color-surface-low'],
    darkTokens['--color-surface-container'],
    darkTokens['--color-surface-high'],
    darkTokens['--color-surface-highest'],
    darkTokens['--color-surface-bright'],
  ] as const;
  for (const bg of allDarkSurfaceTiers) {
    const ratio = contrastRatio(darkTokens['--color-focus-ring'], bg);
    assert.ok(
      ratio >= 3.0,
      `Dark --color-focus-ring (${darkTokens['--color-focus-ring']}) on ${bg} has contrast ${ratio.toFixed(2)}:1, expected >= 3.0:1`
    );

    const accentContainerRatio = contrastRatio(darkTokens['--color-accent-container'], bg);
    assert.ok(
      accentContainerRatio >= 3.0,
      `Dark --color-accent-container (${darkTokens['--color-accent-container']}) on ${bg} has contrast ${accentContainerRatio.toFixed(2)}:1, expected >= 3.0:1`
    );
  }
});

test('light theme semantic tokens meet WCAG 2.2 Level AA contrast thresholds', () => {
  const lightSurfaces = [
    lightTokens['--color-surface-low'],
    lightTokens['--color-surface-canvas'],
    lightTokens['--color-surface-container'],
    lightTokens['--color-surface-high'],
    lightTokens['--color-surface-highest'],
    lightTokens['--color-surface-lowest'],
  ] as const;

  assert.equal(lightTokens['--color-surface-lowest'], '#E5E7EB');
  assert.equal(lightTokens['--color-surface-highest'], '#E2E8F0');

  const textTokens: SemanticTokenName[] = [
    '--color-text-muted',
    '--color-text-placeholder',
  ];
  const nonTextTokens: SemanticTokenName[] = [
    '--color-icon-subtle',
    '--color-border-control',
    '--color-slider-track',
    '--color-focus-ring',
  ];

  for (const bg of lightSurfaces) {
    for (const token of textTokens) {
      const fg = lightTokens[token];
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= 4.5,
        `Light ${token} (${fg}) on ${bg} has contrast ${ratio.toFixed(2)}:1, expected >= 4.5:1`
      );
    }

    for (const token of nonTextTokens) {
      const fg = lightTokens[token];
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= 3.0,
        `Light ${token} (${fg}) on ${bg} has contrast ${ratio.toFixed(2)}:1, expected >= 3.0:1`
      );
    }

    const accentContainerRatio = contrastRatio(lightTokens['--color-accent-container'], bg);
    assert.ok(
      accentContainerRatio >= 3.0,
      `Light --color-accent-container (${lightTokens['--color-accent-container']}) on ${bg} has contrast ${accentContainerRatio.toFixed(2)}:1, expected >= 3.0:1`
    );

    for (const token of [
      '--color-ink-primary',
      '--color-ink-soft',
      '--color-accent-primary',
      '--color-accent-amber-ink',
      '--color-accent-sky',
      '--color-accent-sky-ink',
      '--color-status-healthy',
      '--color-status-ok-ink',
      '--color-status-danger',
      '--color-status-danger-ink',
    ] as const) {
      const fg = lightTokens[token];
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= 4.5,
        `Sunlight Paper light ${token} (${fg}) on ${bg} has contrast ${ratio.toFixed(2)}:1, expected >= 4.5:1`
      );
    }
  }

  // Also verify --color-focus-ring and --color-accent-container against --color-surface-bright (#CBD5E1) in light mode
  const brightLightRatio = contrastRatio(
    lightTokens['--color-focus-ring'],
    lightTokens['--color-surface-bright']
  );
  assert.ok(
    brightLightRatio >= 3.0,
    `Light --color-focus-ring (${lightTokens['--color-focus-ring']}) on --color-surface-bright (${lightTokens['--color-surface-bright']}) has contrast ${brightLightRatio.toFixed(2)}:1, expected >= 3.0:1`
  );

  const brightAccentContainerRatio = contrastRatio(
    lightTokens['--color-accent-container'],
    lightTokens['--color-surface-bright']
  );
  assert.ok(
    brightAccentContainerRatio >= 3.0,
    `Light --color-accent-container (${lightTokens['--color-accent-container']}) on --color-surface-bright (${lightTokens['--color-surface-bright']}) has contrast ${brightAccentContainerRatio.toFixed(2)}:1, expected >= 3.0:1`
  );
});

test('paired sky fill and alpha-composited danger button tokens meet WCAG 2.2 AA in both themes', () => {
  const themes = [
    { name: 'dark', hex: darkTokens, rgba: darkRgbaTokens },
    { name: 'light', hex: lightTokens, rgba: lightRgbaTokens },
  ] as const;

  for (const theme of themes) {
    const skyRatio = contrastRatio(
      theme.hex['--color-accent-sky-on-fill'],
      theme.hex['--color-accent-sky']
    );
    assert.ok(
      skyRatio >= 4.5,
      `${theme.name} --color-accent-sky-on-fill (${theme.hex['--color-accent-sky-on-fill']}) on --color-accent-sky (${theme.hex['--color-accent-sky']}) has contrast ${skyRatio.toFixed(2)}:1, expected >= 4.5:1`
    );

    const amberOnFillRatio = contrastRatio(
      theme.hex['--color-accent-amber-on-fill'],
      theme.hex['--color-accent-container']
    );
    assert.ok(
      amberOnFillRatio >= 4.5,
      `${theme.name} --color-accent-amber-on-fill (${theme.hex['--color-accent-amber-on-fill']}) on --color-accent-container (${theme.hex['--color-accent-container']}) has contrast ${amberOnFillRatio.toFixed(2)}:1, expected >= 4.5:1`
    );

    const dangerBgRgba = theme.rgba['--color-status-danger-bg'];
    assert.ok(dangerBgRgba, `Missing rgba --color-status-danger-bg in ${theme.name} theme`);
    const compositedDangerBg = compositeRgbaOverHex(
      dangerBgRgba,
      theme.hex['--color-surface-low']
    );
    const dangerInkRatio = contrastRatio(
      theme.hex['--color-status-danger-ink'],
      compositedDangerBg
    );
    assert.ok(
      dangerInkRatio >= 4.5,
      `${theme.name} --color-status-danger-ink (${theme.hex['--color-status-danger-ink']}) on composited --color-status-danger-bg (${compositedDangerBg} over ${theme.hex['--color-surface-low']}) has contrast ${dangerInkRatio.toFixed(2)}:1, expected >= 4.5:1`
    );
  }
});

test('theme-switching northbarn components avoid hardcoded text-red-400 and sky+white utility pairings', () => {
  const componentFiles = fs
    .readdirSync(NORTHBARN_COMPONENTS_DIR)
    .filter((file) => file.endsWith('.tsx'))
    .sort();
  assert.ok(componentFiles.length > 0, 'Expected .tsx files in src/components/northbarn');

  for (const file of componentFiles) {
    const fullPath = path.join(NORTHBARN_COMPONENTS_DIR, file);
    const source = fs.readFileSync(fullPath, 'utf8');
    assert.doesNotMatch(
      source,
      /\btext-red-400\b/,
      `${file} must use semantic --color-status-danger tokens instead of hardcoded text-red-400`
    );
    assert.doesNotMatch(
      source,
      /bg-\[var\(--color-accent-sky\)\]\s+text-white\b|\btext-white\s+bg-\[var\(--color-accent-sky\)\]/,
      `${file} must use text-[var(--color-accent-sky-on-fill)] instead of text-white on --color-accent-sky`
    );
  }
});

test('.studio-slider binds var(--color-slider-track) across WebKit/Firefox and supports forced-colors', () => {
  assert.match(
    cssContent,
    /input\[type='range'\]\.studio-slider::-webkit-slider-runnable-track\s*\{[\s\S]*?background:\s*var\(--color-slider-track\);/,
    'WebKit slider track must use var(--color-slider-track)'
  );
  assert.match(
    cssContent,
    /input\[type='range'\]\.studio-slider::-moz-range-track\s*\{[\s\S]*?background:\s*var\(--color-slider-track\);/,
    'Firefox ::-moz-range-track must use var(--color-slider-track)'
  );
  assert.match(
    cssContent,
    /input\[type='range'\]\.studio-slider:focus-visible::-webkit-slider-thumb\s*\{[\s\S]*?outline:\s*2px solid var\(--color-focus-ring\);/,
    'WebKit slider thumb must use var(--color-focus-ring) on focus-visible'
  );
  assert.match(
    cssContent,
    /input\[type='range'\]\.studio-slider:focus-visible::-moz-range-thumb\s*\{[\s\S]*?outline:\s*2px solid var\(--color-focus-ring\);/,
    'Firefox slider thumb must use var(--color-focus-ring) on focus-visible'
  );
  assert.match(
    cssContent,
    /main\[tabindex='-1'\]:focus-visible\s*\{[\s\S]*?outline:\s*2px solid var\(--color-focus-ring\);/,
    'main[tabindex="-1"]:focus-visible must use var(--color-focus-ring)'
  );
  assert.match(
    cssContent,
    /\.studio-focus-ring:focus-visible\s*\{[\s\S]*?outline:\s*2px solid var\(--color-focus-ring\);[\s\S]*?outline-offset:\s*2px;/,
    '.studio-focus-ring:focus-visible must apply 2px solid var(--color-focus-ring) with 2px offset'
  );

  const forcedColorsMatch = cssContent.match(/@media\s*\(forced-colors:\s*active\)\s*\{([\s\S]*)\}\s*$/);
  assert.ok(forcedColorsMatch, 'src/index.css must include an @media (forced-colors: active) block');
  const forcedColorsBlock = forcedColorsMatch[1];
  assert.match(forcedColorsBlock, /\bCanvasText\b/, 'forced-colors block must reference CanvasText');
  assert.match(forcedColorsBlock, /\bButtonBorder\b/, 'forced-colors block must reference ButtonBorder');
  assert.match(forcedColorsBlock, /\bHighlight\b/, 'forced-colors block must reference Highlight');
  assert.match(
    forcedColorsBlock,
    /\.studio-focus-ring:focus-visible[\s\S]*?outline-color:\s*Highlight;/,
    'forced-colors block must set outline-color: Highlight on .studio-focus-ring:focus-visible'
  );
  assert.match(
    forcedColorsBlock,
    /\[class\*='border-border-control'\]\s*\{\s*border-color:\s*ButtonBorder;\s*\}/,
    'forced-colors block must map border-border-control to ButtonBorder'
  );
  assert.match(
    forcedColorsBlock,
    /\.studio-splitter-grip\s*\{[\s\S]*?background-color:\s*ButtonBorder;/,
    'forced-colors block must map .studio-splitter-grip to ButtonBorder'
  );
});

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(?:tsx?|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function extractNativeFormOpeningTags(source: string): Array<{ tag: string; line: number; text: string }> {
  const results: Array<{ tag: string; line: number; text: string }> = [];
  let i = 0;
  while (i < source.length) {
    if (source[i] === '<') {
      const match = source.slice(i).match(/^<(input|select|textarea)(?=[\s/>])/);
      if (match) {
        const start = i;
        i += match[0].length;
        let braceDepth = 0;
        let quote: string | null = null;
        while (i < source.length) {
          const ch = source[i];
          if (quote) {
            if (ch === '\\' && quote !== '`') {
              i += 2;
              continue;
            }
            if (ch === quote) quote = null;
          } else {
            if (ch === '"' || ch === '\'' || ch === '`') {
              quote = ch;
            } else if (ch === '{') {
              braceDepth += 1;
            } else if (ch === '}') {
              braceDepth = Math.max(0, braceDepth - 1);
            } else if (ch === '>' && braceDepth === 0) {
              i += 1;
              break;
            }
          }
          i += 1;
        }
        const line = source.slice(0, start).split(/\r?\n/).length;
        results.push({ tag: match[1], line, text: source.slice(start, i) });
        continue;
      }
    }
    i += 1;
  }
  return results;
}

test('src/ forbids hardcoded #F59E0B focus outlines and hairline-bordered native form controls', () => {
  const allFiles = walkSourceFiles(SRC_DIR);
  const nonTestFiles = allFiles.filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'));

  for (const file of nonTestFiles) {
    const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
    const source = fs.readFileSync(file, 'utf8');

    assert.doesNotMatch(
      source,
      /focus-visible:outline-\[#f59e0b\]/i,
      `${rel} must use .studio-focus-ring instead of hardcoded focus-visible:outline-[#F59E0B]`
    );

    if (file.endsWith('.css')) {
      assert.doesNotMatch(
        source,
        /outline\s*:[^;]*#f59e0b/i,
        `${rel} must use var(--color-focus-ring) instead of hardcoded #f59e0b in outline rules`
      );
    }

    if (file.endsWith('.tsx')) {
      const formTags = extractNativeFormOpeningTags(source);
      for (const control of formTags) {
        assert.doesNotMatch(
          control.text,
          /border-\[var\(--border-hairline\)\]/,
          `${rel}:${control.line} <${control.tag}> must use border-border-control instead of border-[var(--border-hairline)]`
        );
        assert.doesNotMatch(
          control.text,
          /border-\[#252530\]/i,
          `${rel}:${control.line} <${control.tag}> must use border-border-control instead of low-contrast border-[#252530]`
        );
      }
    }
  }
});

test('dark-surface previews and accessibility primitives preserve >= 3:1 focus rings under Sunlight Paper mode', () => {
  const splitterSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/a11y/KeyboardResizableSplitter.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    splitterSource,
    /focus-visible:outline-sky-400/,
    'KeyboardResizableSplitter must use .studio-focus-ring instead of hardcoded focus-visible:outline-sky-400'
  );
  assert.doesNotMatch(
    splitterSource,
    /\bbg-slate-500\/70\b/,
    'KeyboardResizableSplitter grip must use bg-[var(--color-border-control)] instead of low-contrast bg-slate-500/70'
  );
  assert.match(
    splitterSource,
    /bg-\[var\(--color-border-control\)\]/,
    'KeyboardResizableSplitter grip must bind bg-[var(--color-border-control)]'
  );
  assert.match(
    splitterSource,
    /group-hover:bg-\[var\(--color-accent-sky\)\]/,
    'KeyboardResizableSplitter grip hover must bind group-hover:bg-[var(--color-accent-sky)]'
  );
  assert.equal(
    (splitterSource.match(/\bstudio-focus-ring\b/g) ?? []).length >= 3,
    true,
    'KeyboardResizableSplitter separator and both width step buttons must use .studio-focus-ring'
  );

  const padSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/a11y/Accessible2DPad.tsx'),
    'utf8'
  );
  assert.match(
    padSource,
    /focus-visible:outline-blue-600/,
    'Accessible2DPad must branch focus rings to high-contrast blue-600 on light surfaces'
  );

  const appWebSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/AppWebStudioWorkspace.tsx'),
    'utf8'
  );
  assert.match(
    appWebSource,
    /data-theme="dark"\s+className="xl:col-span-8 rounded-2xl bg-\[#0B0E14\]/,
    'AppWebStudioWorkspace Stage 7 Obsidian Dark preview must isolate data-theme="dark"'
  );

  const teaRideSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/TeaRide3DStageCards.tsx'),
    'utf8'
  );
  assert.match(
    teaRideSource,
    /<div data-theme="dark" className="space-y-4">/,
    'TeaRide3DStageCards must isolate data-theme="dark" for its hardcoded dark cinema surfaces'
  );

  const forgeModalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CharacterForgeModal.tsx'),
    'utf8'
  );
  assert.match(
    forgeModalSource,
    /data-testid="character-forge-modal"\s+data-theme="dark"/,
    'CharacterForgeModal must isolate data-theme="dark" for its dark modal shell'
  );
});

test('src/App.tsx binds data-theme from isDarkTheme on root workspace containers', () => {
  const appSource = fs.readFileSync(APP_TSX_PATH, 'utf8');
  const matches = appSource.match(/data-theme=\{isDarkTheme \? 'dark' : 'light'\}/g) ?? [];
  assert.ok(
    matches.length >= 2,
    `Expected data-theme={isDarkTheme ? 'dark' : 'light'} on hub and workbench root containers, found ${matches.length}`
  );
});

test('all non-test TSX files forbid hardcoded amber-container dark text and low-contrast filled buttons', () => {
  const allTsxFiles = walkSourceFiles(SRC_DIR).filter(
    (file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx')
  );
  const lowContrastFillPatterns: Array<{ pattern: RegExp; label: string }> = [
    {
      pattern:
        /bg-\[var\(--color-accent-container\)\][^\n]*text-\[#09090b\]|text-\[#09090b\][^\n]*bg-\[var\(--color-accent-container\)\]/i,
      label:
        'bg-[var(--color-accent-container)] text-[#09090B] (use text-[var(--color-accent-amber-on-fill)])',
    },
    {
      pattern: /\bbg-blue-600\b[^\n]*\btext-blue-100\b|\btext-blue-100\b[^\n]*\bbg-blue-600\b/,
      label: 'bg-blue-600 with text-blue-100 (use bg-blue-700 with text-white or text-blue-50)',
    },
    {
      pattern: /\bbg-emerald-600\b[^\n]*\btext-white\b|\btext-white\b[^\n]*\bbg-emerald-600\b/,
      label: 'bg-emerald-600 text-white (use bg-emerald-700 text-white)',
    },
    {
      pattern: /\bbg-sky-600\b[^\n]*\btext-white\b|\btext-white\b[^\n]*\bbg-sky-600\b/,
      label: 'bg-sky-600 text-white (use bg-[var(--color-accent-sky)] text-[var(--color-accent-sky-on-fill)])',
    },
    {
      pattern: /\bbg-rose-500\b[^\n]*\btext-white\b|\btext-white\b[^\n]*\bbg-rose-500\b/,
      label: 'bg-rose-500 text-white (use bg-rose-700 text-white)',
    },
  ];

  const buttonWithBlue600Re = /<button\b[\s\S]*?<\/button>/g;

  for (const file of allTsxFiles) {
    const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
    const source = fs.readFileSync(file, 'utf8');
    for (const { pattern, label } of lowContrastFillPatterns) {
      assert.doesNotMatch(
        source,
        pattern,
        `${rel} contains forbidden low-contrast button pairing: ${label}`
      );
    }

    for (const match of source.matchAll(buttonWithBlue600Re)) {
      const buttonBlock = match[0];
      if (/\bbg-blue-600\b/.test(buttonBlock)) {
        assert.doesNotMatch(
          buttonBlock,
          /\btext-blue-100\b/,
          `${rel} pairs bg-blue-600 button with low-contrast text-blue-100 sublabel (use bg-blue-700 with text-white or text-blue-50)`
        );
      }
    }
  }
});

test('export modals, Stage 4 checklist, muted stem canvas labels, and ECS accents enforce WCAG 2.2 AA contrast', async () => {
  const exportModalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'ExportModal.tsx'),
    'utf8'
  );
  assert.match(
    exportModalSource,
    /bg-blue-700 text-white hover:bg-blue-800/,
    'ExportModal Animated Rigged GLB button must use bg-blue-700'
  );
  assert.doesNotMatch(
    exportModalSource,
    /\btext-blue-100\b/,
    'ExportModal must not use low-contrast text-blue-100'
  );
  const exportModalControlBorders =
    exportModalSource.match(/\bborder-border-control\b/g) ?? [];
  assert.ok(
    exportModalControlBorders.length >= 3,
    `ExportModal secondary export buttons must use border-border-control, found ${exportModalControlBorders.length}`
  );

  const worldExportModalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'WorldExportModal.tsx'),
    'utf8'
  );
  assert.match(
    worldExportModalSource,
    /bg-blue-700 text-white hover:bg-blue-800/,
    'WorldExportModal WebM record button must use bg-blue-700'
  );
  assert.doesNotMatch(
    worldExportModalSource,
    /\btext-blue-100\b/,
    'WorldExportModal must not use low-contrast text-blue-100'
  );
  const worldControlBorders =
    worldExportModalSource.match(/\bborder-border-control\b/g) ?? [];
  assert.ok(
    worldControlBorders.length >= 4,
    `WorldExportModal interactive export controls must use border-border-control, found ${worldControlBorders.length}`
  );

  const appWebSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'northbarn', 'AppWebStudioWorkspace.tsx'),
    'utf8'
  );
  assert.match(
    appWebSource,
    /border border-border-control bg-\[var\(--color-surface-lowest\)\]/,
    'AppWebStudioWorkspace unchecked Stage 4 checklist box must use border-border-control'
  );

  const filmSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'northbarn', 'FilmStudioWorkspace.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    filmSource,
    /#52525B/i,
    'FilmStudioWorkspace must not draw muted stem canvas labels with low-contrast #52525B'
  );
  const mutedLabelRatio = contrastRatio('#8E8E93', '#09090B');
  assert.ok(
    mutedLabelRatio >= 4.5,
    `Muted stem canvas label #8E8E93 on #09090B must meet >= 4.5:1, got ${mutedLabelRatio.toFixed(2)}:1`
  );

  const ecsWireSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'ecs-engine', 'ecsWire.ts'),
    'utf8'
  );
  assert.doesNotMatch(
    ecsWireSource,
    /accentColor:\s*'#64748b'/i,
    'ecsWire.ts must not ship low-contrast #64748b accentColor presets'
  );

  const { ensureAccessibleEcsAccent } = await import('../components/EcsGraphViewport');
  for (const rawHex of ['#64748b', '#a855f7', '#1e293b', '#000000', '#38bdf8', 'invalid']) {
    const safeHex = ensureAccessibleEcsAccent(rawHex);
    const onOverlay = contrastRatio(safeHex, '#0a0f1c');
    const onSlate950 = contrastRatio(safeHex, '#020617');
    assert.ok(
      onOverlay >= 4.5,
      `ensureAccessibleEcsAccent(${rawHex}) -> ${safeHex} must meet >= 4.5:1 on #0a0f1c, got ${onOverlay.toFixed(2)}:1`
    );
    assert.ok(
      onSlate950 >= 4.5,
      `ensureAccessibleEcsAccent(${rawHex}) -> ${safeHex} must meet >= 4.5:1 against text-slate-950 (#020617), got ${onSlate950.toFixed(2)}:1`
    );
  }
});
