import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInitialNorthBarnMultiStudioState } from '../../hub/northBarnStudioStore';
import {
  AppWebStudioWorkspace,
  buildAppBrandSvgMarkup,
  buildDualThemeBundleHtml,
  classifyWcagContrast,
  computeAppThemeContrastAudit,
  computeRelativeLuminance,
  computeWcagContrastRatio,
  DEFAULT_APP_ACCENT_HEX,
  escapeHtmlSvg,
  sanitizeAccentHex,
  type SvgBadgeShape,
} from './AppWebStudioWorkspace';
import { GameStudioWorkspace } from './GameStudioWorkspace';

test('escapeHtmlSvg escapes <, >, &, double quotes, and single quotes', () => {
  const payload = `<script>alert("xss" & 'boom')</script>`;
  assert.equal(
    escapeHtmlSvg(payload),
    '&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;boom&#39;)&lt;/script&gt;'
  );
  assert.equal(escapeHtmlSvg('Plain North Barn 123'), 'Plain North Barn 123');
});

test('sanitizeAccentHex accepts strict #RRGGBB values and rejects injection payloads', () => {
  assert.equal(sanitizeAccentHex('#F59E0B'), '#F59E0B');
  assert.equal(sanitizeAccentHex('#38bdf8'), '#38bdf8');
  assert.equal(sanitizeAccentHex('#00aB9F'), '#00aB9F');

  const invalidAccents = [
    '',
    '#fff',
    '#12345',
    '#1234567',
    '#12345678',
    'F59E0B',
    '#GGGGGG',
    ' #F59E0B',
    '#F59E0B\n',
    'red',
    '#F59E0B; } </style><script>alert(1)</script>',
    '#F59E0B" onload="alert(1)',
    "#F59E0B' onerror='alert(1)",
    'url(javascript:alert(1))',
    undefined,
    null,
  ];

  for (const invalid of invalidAccents) {
    assert.equal(
      sanitizeAccentHex(invalid),
      DEFAULT_APP_ACCENT_HEX,
      `expected invalid accent ${JSON.stringify(invalid)} to fall back to ${DEFAULT_APP_ACCENT_HEX}`
    );
  }
});

test('buildAppBrandSvgMarkup escapes XSS payloads in badge text and sanitizes accent hex across all shapes', () => {
  const shapes: SvgBadgeShape[] = ['hex', 'shield', 'circle'];
  const maliciousAccent = '#F59E0B" onload="alert(1)';

  for (const shape of shapes) {
    const svg = buildAppBrandSvgMarkup({
      appAccentHex: maliciousAccent,
      appSvgBadgeText: `</svg><script>x</script>`,
      svgShape: shape,
    });

    assert.ok(svg.startsWith('<svg '), `expected valid <svg> root for ${shape}`);
    assert.ok(svg.endsWith('</svg>'), `expected closing </svg> for ${shape}`);
    assert.equal(svg.match(/<\/svg>/g)?.length, 1, 'must not contain injected </svg> closing tag');
    assert.ok(!svg.includes('<script>'), 'must not contain raw <script>');
    assert.ok(!svg.includes('onload='), 'must not contain injected onload= attribute');
    assert.ok(
      svg.includes(`stroke="${DEFAULT_APP_ACCENT_HEX}"`),
      `expected fallback accent stroke for ${shape}`
    );
    assert.ok(
      svg.includes('&lt;/svg&gt;&lt;script&gt;x&lt;/scri'),
      'expected badge text to be sliced before escaping without breaking entities'
    );
  }

  const eventHandlerSvg = buildAppBrandSvgMarkup({
    appAccentHex: '#38BDF8',
    appSvgBadgeText: `<img onerror="a('&')">`,
    svgShape: 'hex',
  });
  assert.ok(!eventHandlerSvg.includes('<img'), 'must escape <img tag');
  assert.ok(
    eventHandlerSvg.includes('&lt;img onerror=&quot;a(&#39;&amp;&#39;)&quot;&gt;'),
    'must escape quotes, apostrophes, ampersands, and angle brackets'
  );
  assert.ok(eventHandlerSvg.includes('stroke="#38BDF8"'), 'must preserve valid #RRGGBB accent');
});

test('buildDualThemeBundleHtml escapes all user-controlled fields and rejects invalid appAccentHex', () => {
  const html = buildDualThemeBundleHtml({
    projectTitle: `Barn </title><script>alert("title")</script>`,
    appAccentHex: `#F59E0B; } </style><script>alert('css')</script>`,
    appHeadline: `<img src=x onerror="alert('headline')">`,
    storyOrConceptText: `Line & "quote" 'single' <script>alert(1)</script>`,
    appPrimaryCta: `Go </button><svg onload="alert(1)">`,
    appSvgBadgeText: `</text><svg onerror=1>`,
    svgShape: 'shield',
  });

  // No unescaped XSS payloads anywhere in the bundle
  assert.ok(!html.includes('<script>'), 'bundle must not contain any <script> tags');
  assert.ok(!html.includes('<img '), 'bundle must not contain injected <img> tags');
  assert.ok(!html.includes('onerror="alert'), 'bundle must not contain unescaped onerror attribute');
  assert.ok(!html.includes('onload="alert'), 'bundle must not contain unescaped onload attribute');
  assert.equal(html.match(/<\/title>/g)?.length, 1, 'bundle must contain exactly one </title>');
  assert.equal(html.match(/<\/style>/g)?.length, 1, 'bundle must contain exactly one </style>');
  assert.equal(html.match(/<\/button>/g)?.length, 1, 'bundle must contain exactly one </button>');
  assert.equal(html.match(/<\/svg>/g)?.length, 1, 'bundle must contain exactly one </svg>');

  // Escaped text is preserved cleanly
  assert.ok(
    html.includes(
      '<title>Barn &lt;/title&gt;&lt;script&gt;alert(&quot;title&quot;)&lt;/script&gt;</title>'
    )
  );
  assert.ok(
    html.includes(
      '<h1>&lt;img src=x onerror=&quot;alert(&#39;headline&#39;)&quot;&gt;</h1>'
    )
  );
  assert.ok(
    html.includes(
      '<p>Line &amp; &quot;quote&quot; &#39;single&#39; &lt;script&gt;alert(1)&lt;/script&gt;</p>'
    )
  );
  assert.ok(
    html.includes(
      '<button class="cta">Go &lt;/button&gt;&lt;svg onload=&quot;alert(1)&quot;&gt;</button>'
    )
  );
  assert.ok(html.includes('&lt;/text&gt;&lt;svg onerror=1&gt;'));

  // Accent CSS variable and SVG strokes fall back to safe default
  assert.ok(html.includes(`--accent: ${DEFAULT_APP_ACCENT_HEX};`));
  assert.ok(html.includes(`stroke="${DEFAULT_APP_ACCENT_HEX}"`));
});

test('AppWebStudioWorkspace renders sanitized accent hex and escaped SVG data URL in SSR markup', () => {
  const initialState = createInitialNorthBarnMultiStudioState();
  const maliciousRoom = {
    ...initialState.studios.app,
    activeStage: 7,
    appAccentHex: '#F59E0B; background: url(javascript:alert(1))',
    appSvgBadgeText: '</svg><script>x</script>',
  };

  const markup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: maliciousRoom,
      onUpdateRoom: () => {},
      onSelectDirectorMode: () => {},
      onOpenSnapTab: () => {},
      onAskJarvisQuickPrompt: () => {},
      onAutoFinishAllStages: () => {},
      onApproveCurrentStage: () => {},
      onBounceBackStage: () => {},
      onAddVaultEntity: () => {},
    })
  );

  assert.ok(
    markup.includes(`background-color:${DEFAULT_APP_ACCENT_HEX}`),
    'inline accent background should fall back to safe #RRGGBB default'
  );
  assert.ok(
    !markup.includes('javascript:alert(1)'),
    'malicious accent payload must not appear in rendered markup'
  );

  const imgSrcMatch = markup.match(/src="(data:image\/svg\+xml;utf8,[^"]+)"/);
  assert.ok(imgSrcMatch, 'expected rendered SVG data URL in Stage 7 preview');
  const decodedSvg = decodeURIComponent(
    imgSrcMatch[1].replace('data:image/svg+xml;utf8,', '')
  );
  assert.ok(!decodedSvg.includes('<script>'), 'decoded SVG data URL must not contain <script>');
  assert.equal(decodedSvg.match(/<\/svg>/g)?.length, 1, 'decoded SVG must have only one </svg>');
});

test('WCAG contrast helpers compute real luminance, ratios, and grades from appAccentHex', () => {
  assert.equal(computeRelativeLuminance('#000000'), 0);
  assert.equal(computeRelativeLuminance('#FFFFFF'), 1);
  assert.equal(computeWcagContrastRatio('#FFFFFF', '#000000'), 21);
  assert.equal(classifyWcagContrast(7.1), 'AAA');
  assert.equal(classifyWcagContrast(4.5), 'AA');
  assert.equal(classifyWcagContrast(3.2), 'AA Large');
  assert.equal(classifyWcagContrast(2.1), 'Fail');

  const amberAudit = computeAppThemeContrastAudit('#F59E0B');
  assert.equal(amberAudit.accentHex, '#F59E0B');
  assert.ok(amberAudit.obsidianDarkText.ratio > 17);
  assert.equal(amberAudit.obsidianDarkText.grade, 'AAA');
  assert.ok(amberAudit.sunlightPaperText.ratio > 16);
  assert.equal(amberAudit.sunlightPaperText.grade, 'AAA');
  assert.ok(amberAudit.accentCtaButton.ratio >= 9);
  assert.equal(amberAudit.accentCtaButton.passesAa, true);

  const darkIndigoAudit = computeAppThemeContrastAudit('#1E1B4B');
  assert.ok(darkIndigoAudit.accentCtaButton.ratio < 3);
  assert.equal(darkIndigoAudit.accentCtaButton.grade, 'Fail');
  assert.equal(darkIndigoAudit.accentCtaButton.passesAa, false);
  assert.ok(darkIndigoAudit.accentOnLight.ratio > 10);
  assert.equal(darkIndigoAudit.accentOnLight.grade, 'AAA');
});

test('App Stage 6 renders computed WCAG ratios from appAccentHex and Stage 7 renders interactive tabs and CTA buttons', () => {
  const initialState = createInitialNorthBarnMultiStudioState();
  const baseHandlers = {
    onUpdateRoom: () => {},
    onSelectDirectorMode: () => {},
    onOpenSnapTab: () => {},
    onAskJarvisQuickPrompt: () => {},
    onAutoFinishAllStages: () => {},
    onApproveCurrentStage: () => {},
    onBounceBackStage: () => {},
    onAddVaultEntity: () => {},
  };

  const stage6SkyMarkup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: {
        ...initialState.studios.app,
        activeStage: 6,
        appAccentHex: '#38BDF8',
      },
      ...baseHandlers,
    })
  );
  const skyAudit = computeAppThemeContrastAudit('#38BDF8');
  assert.ok(
    stage6SkyMarkup.includes(`${skyAudit.accentCtaButton.ratio.toFixed(2)}:1`),
    'Stage 6 must display real computed CTA contrast ratio for #38BDF8'
  );
  assert.ok(
    !stage6SkyMarkup.includes('15.8:1'),
    'Stage 6 must not display stale hardcoded 15.8:1 ratio'
  );

  const stage7Markup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: {
        ...initialState.studios.app,
        activeStage: 7,
      },
      ...baseHandlers,
    })
  );
  assert.ok(stage7Markup.includes('role="tablist"'));
  assert.ok(stage7Markup.includes('role="tab"'));
  assert.ok(stage7Markup.includes('data-testid="stage7-desktop-cta"'));
  assert.ok(stage7Markup.includes('data-testid="stage7-mobile-cta"'));
});

test('Game and App Studios render PNG/JPEG/WEBP vault upload inputs and contain zero stock image fallbacks', () => {
  const initialState = createInitialNorthBarnMultiStudioState();

  const appStage2Markup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: { ...initialState.studios.app, activeStage: 2 },
      onUpdateRoom: () => {},
      onSelectDirectorMode: () => {},
      onOpenSnapTab: () => {},
      onAskJarvisQuickPrompt: () => {},
      onAutoFinishAllStages: () => {},
      onApproveCurrentStage: () => {},
      onBounceBackStage: () => {},
      onAddVaultEntity: () => {},
    })
  );
  assert.ok(appStage2Markup.includes('data-testid="app-vault-image-input"'));
  assert.ok(appStage2Markup.includes('accept="image/png,image/jpeg,image/webp"'));

  const gameStage2Markup = renderToStaticMarkup(
    React.createElement(GameStudioWorkspace, {
      room: { ...initialState.studios.game, activeStage: 2 },
      onUpdateRoom: () => {},
      onSelectDirectorMode: () => {},
      onChangeRuleFence: () => {},
      onOpenSnapTab: () => {},
      onAskJarvisQuickPrompt: () => {},
      onAutoFinishAllStages: () => {},
      onApproveCurrentStage: () => {},
      onBounceBackStage: () => {},
      onAddVaultEntity: () => {},
      onToggleStageMagicArm: () => null,
      onLaunchLive60fpsEngine: () => {},
      onOpen3DSculptor: () => {},
    })
  );
  assert.ok(gameStage2Markup.includes('data-testid="game-vault-image-input"'));
  assert.ok(gameStage2Markup.includes('accept="image/png,image/jpeg,image/webp"'));

  const appSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/AppWebStudioWorkspace.tsx'),
    'utf8'
  );
  const gameSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/GameStudioWorkspace.tsx'),
    'utf8'
  );
  assert.ok(!appSource.includes('propAmberLantern'), 'AppWebStudioWorkspace must not use propAmberLantern fallback');
  assert.ok(!gameSource.includes('castTwilightRanger'), 'GameStudioWorkspace must not use castTwilightRanger fallback');
});
