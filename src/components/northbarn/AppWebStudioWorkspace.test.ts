import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  approveStudioStage,
  autoFinishStudioStages,
  canApproveAppStage7,
  createInitialNorthBarnMultiStudioState,
  isStudioStageUnlocked,
  reconcileAppStudioRoomState,
  selectStudioProjectPreset,
} from '../../hub/northBarnStudioStore';
import {
  ContinuityImageRejectedError,
  validateContinuityImageUrl,
} from '../../hub/sqliteHubDb';
import { runDeterministicAntiCheatSweep } from '../../physics-engine/aiTrainer';
import {
  deriveSqlitePersistenceStatus,
  type ClientSqliteHubStatus,
} from '../../hub/studioSqlitePersistence';
import {
  AppWebStudioWorkspace,
  buildAppBrandSvgMarkup,
  buildDualThemeBundleHtml,
  buildStage4PersistenceFeedback,
  classifyWcagContrast,
  computeAppThemeContrastAudit,
  computeRelativeLuminance,
  computeWcagContrastRatio,
  DEFAULT_APP_ACCENT_HEX,
  escapeHtmlSvg,
  executeAppStudioHydrationRetry,
  getRequiredContrastFailures,
  getWcagGradeTextColorClass,
  rasterizeSvgDataUrlToPng,
  resolveAppStudioPersistenceBadge,
  sanitizeAccentHex,
  type SvgBadgeShape,
} from './AppWebStudioWorkspace';
import {
  GameStudioWorkspace,
  getGameStage6AntiCheatBanner,
} from './GameStudioWorkspace';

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

test('Stage 2 SVG Vector Forge rasterizes to a 120x120 PNG accepted by validateContinuityImageUrl while SVG remains rejected', async () => {
  const svgMarkup = buildAppBrandSvgMarkup({
    appAccentHex: '#F59E0B',
    appSvgBadgeText: 'NORTH BARN',
    svgShape: 'hex',
  });
  const svgDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(svgMarkup)}`;

  // sqliteHubDb.ts must remain strict and reject inline SVG data URLs for XSS safety
  assert.throws(
    () => validateContinuityImageUrl(svgDataUrl, 'app_svg_raw'),
    ContinuityImageRejectedError
  );

  // 1x1 transparent PNG
  const validPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  let drawnArgs: { w: number; h: number; src: string } | null = null;
  const pngUrl = await rasterizeSvgDataUrlToPng(svgDataUrl, {
    createImage: () => {
      const img = {
        onload: null as (() => void) | null,
        onerror: null as ((err?: unknown) => void) | null,
        _src: '',
        get src() {
          return this._src;
        },
        set src(val: string) {
          this._src = val;
          queueMicrotask(() => this.onload?.());
        },
      };
      return img;
    },
    createCanvas: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          clearRect: () => {},
          drawImage: (image: unknown, _dx: number, _dy: number, dw: number, dh: number) => {
            drawnArgs = {
              w: dw,
              h: dh,
              src: (image as { src: string }).src,
            };
          },
        }),
        toDataURL: (type: 'image/png') => {
          assert.equal(type, 'image/png');
          assert.equal(canvas.width, 120);
          assert.equal(canvas.height, 120);
          return validPngDataUrl;
        },
      };
      return canvas;
    },
  });

  assert.deepEqual(drawnArgs, { w: 120, h: 120, src: svgDataUrl });
  assert.equal(
    validateContinuityImageUrl(pngUrl, 'app_svg_rasterized'),
    validPngDataUrl
  );

  // Honest failure: image decode error rejects instead of returning an invalid URL
  await assert.rejects(
    () =>
      rasterizeSvgDataUrlToPng(svgDataUrl, {
        createImage: () => {
          const img = {
            onload: null as (() => void) | null,
            onerror: null as ((err?: unknown) => void) | null,
            _src: '',
            get src() {
              return this._src;
            },
            set src(val: string) {
              this._src = val;
              queueMicrotask(() => this.onerror?.(new Error('decode failed')));
            },
          };
          return img;
        },
      }),
    /Failed to decode SVG vector/
  );

  // Honest failure: non-PNG canvas output rejects
  await assert.rejects(
    () =>
      rasterizeSvgDataUrlToPng(svgDataUrl, {
        createImage: () => {
          const img = {
            onload: null as (() => void) | null,
            onerror: null as ((err?: unknown) => void) | null,
            _src: '',
            get src() {
              return this._src;
            },
            set src(val: string) {
              this._src = val;
              queueMicrotask(() => this.onload?.());
            },
          };
          return img;
        },
        createCanvas: () => ({
          width: 0,
          height: 0,
          getContext: () => ({
            clearRect: () => {},
            drawImage: () => {},
          }),
          toDataURL: () => 'data:,',
        }),
      }),
    /valid PNG data URL/
  );
});

test('App Stage 1 CTA contrast badge color uses Dual-Theme semantic status ink classes (AAA/AA, AA Large, Fail)', () => {
  assert.equal(
    getWcagGradeTextColorClass('AAA'),
    'text-[var(--color-status-ok-ink)]'
  );
  assert.equal(
    getWcagGradeTextColorClass('AA'),
    'text-[var(--color-status-ok-ink)]'
  );
  assert.equal(
    getWcagGradeTextColorClass('AA Large'),
    'text-[var(--color-accent-amber-ink)]'
  );
  assert.equal(
    getWcagGradeTextColorClass('Fail'),
    'text-[var(--color-status-danger-ink)]'
  );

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

  const renderStage1Badge = (accentHex: string) => {
    const markup = renderToStaticMarkup(
      React.createElement(AppWebStudioWorkspace, {
        room: { ...initialState.studios.app, activeStage: 1, appAccentHex: accentHex },
        ...baseHandlers,
      })
    );
    const match = markup.match(
      /<span[^>]*data-testid="app-stage1-cta-contrast-badge"[^>]*>[\s\S]*?<\/span>/
    );
    assert.ok(match, `expected Stage 1 CTA contrast badge for ${accentHex}`);
    return match[0];
  };

  const aaaBadge = renderStage1Badge('#F59E0B');
  assert.ok(aaaBadge.includes('text-[var(--color-status-ok-ink)]'));
  assert.ok(aaaBadge.includes('AAA'));

  // #666666 on #09090B is 3.45:1 -> AA Large
  assert.equal(computeAppThemeContrastAudit('#666666').accentCtaButton.grade, 'AA Large');
  const aaLargeBadge = renderStage1Badge('#666666');
  assert.ok(aaLargeBadge.includes('text-[var(--color-accent-amber-ink)]'));
  assert.ok(!aaLargeBadge.includes('text-[var(--color-status-ok-ink)]'));
  assert.ok(aaLargeBadge.includes('AA Large'));

  // #1E1B4B on #09090B -> Fail
  assert.equal(computeAppThemeContrastAudit('#1E1B4B').accentCtaButton.grade, 'Fail');
  const failBadge = renderStage1Badge('#1E1B4B');
  assert.ok(failBadge.includes('text-[var(--color-status-danger-ink)]'));
  assert.ok(!failBadge.includes('text-[var(--color-status-ok-ink)]'));
  assert.ok(failBadge.includes('Fail'));
});

test('Game Stage 6 anti-cheat banner honestly reflects unaudited, PASS, and FLAGGED sweep states', () => {
  const unaudited = getGameStage6AntiCheatBanner(null);
  assert.equal(unaudited.status, 'unaudited');
  assert.ok(unaudited.toneClass.includes('border-[#F59E0B]'));
  assert.ok(unaudited.antiCheatSummary.includes('not audited yet'));

  const passingSweep = runDeterministicAntiCheatSweep({
    cartridgeOrClub: 'BSM · Barnstormers U14',
    ruleFence: 'hbhl_sim',
    ageTier: 'U14',
    iceGlideRetention: 0.985,
    hiddenAssistPct: 0,
  });
  assert.equal(passingSweep.passed, true);
  const passBanner = getGameStage6AntiCheatBanner(passingSweep);
  assert.equal(passBanner.status, 'pass');
  assert.ok(passBanner.toneClass.includes('border-[#34D399]'));
  assert.ok(passBanner.antiCheatSummary.includes('PASS'));

  const flaggedSweep = runDeterministicAntiCheatSweep({
    cartridgeOrClub: 'ECS · Starfighter Canyon Run',
    ruleFence: 'pure_beef',
    ageTier: 'U14',
    iceGlideRetention: 0.985,
    hiddenAssistPct: 15,
  });
  assert.equal(flaggedSweep.passed, false);
  const flaggedBanner = getGameStage6AntiCheatBanner(flaggedSweep);
  assert.equal(flaggedBanner.status, 'flagged');
  assert.ok(flaggedBanner.toneClass.includes('border-[#F87171]'));
  assert.ok(flaggedBanner.antiCheatSummary.includes('FLAGGED'));
  assert.ok(
    flaggedBanner.antiCheatSummary.includes(String(flaggedSweep.violations.length))
  );

  // SSR Stage 6 with initial null sweepReport must NOT falsely claim anti-cheat passing
  const initialState = createInitialNorthBarnMultiStudioState();
  const stage6Markup = renderToStaticMarkup(
    React.createElement(GameStudioWorkspace, {
      room: { ...initialState.studios.game, activeStage: 6 },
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
  assert.ok(stage6Markup.includes('data-anticheat-status="unaudited"'));
  assert.ok(stage6Markup.includes('Fair-Play Anti-Cheat not audited yet'));
  assert.ok(!stage6Markup.includes('Fair-Play Anti-Cheat passing'));
});

test('Initial studio seeds set appOfflineReady false across all studios and remove propAmberLantern from App Studio', () => {
  const initialState = createInitialNorthBarnMultiStudioState();

  assert.equal(initialState.studios.film.appOfflineReady, false);
  assert.equal(initialState.studios.game.appOfflineReady, false);
  assert.equal(initialState.studios.app.appOfflineReady, false);

  const crest = initialState.studios.app.vaultEntities.find(
    (e) => e.id === 'vault_nb_crest'
  );
  assert.ok(crest, 'expected default vault_nb_crest entry in App Studio vault');
  assert.equal(crest.imageUrl, '', 'vault_nb_crest should have empty imageUrl for honest VaultImage placeholder');

  const dualPack = initialState.studios.app.stylePacks.find(
    (s) => s.id === 'app_dual_obsidian_sunlight'
  );
  assert.ok(dualPack, 'expected default app_dual_obsidian_sunlight style pack');
  assert.equal(dualPack.previewUrl, '', 'app_dual_obsidian_sunlight must not reuse Film Studio propAmberLantern');

  const serializedApp = JSON.stringify(initialState.studios.app);
  assert.ok(
    !serializedApp.includes('prop_amber_lantern'),
    'initial studios.app must contain zero prop_amber_lantern references'
  );
});

test('Stage 6 and Stage 7 display honest session-only labels without false offline or sync claims when appOfflineReady is false', () => {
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

  const stage6Markup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: { ...initialState.studios.app, activeStage: 6, appOfflineReady: false },
      ...baseHandlers,
    })
  );

  const offlineCardMatch = stage6Markup.match(
    /<div[^>]*data-testid="stage6-offline-status"[^>]*>[\s\S]*?<\/div>/
  );
  assert.ok(offlineCardMatch, 'expected Stage 6 offline status card');
  assert.ok(stage6Markup.includes('Session Only · Not Offline Verified'));
  assert.ok(stage6Markup.includes('Manual Keyboard Check Required'));
  assert.ok(!stage6Markup.includes('Synced · Verified'));
  assert.ok(
    !offlineCardMatch[0].includes('color-status-ok-bg'),
    'Stage 6 offline card must not use green verified styling when appOfflineReady is false'
  );
  assert.ok(
    offlineCardMatch[0].includes('color-accent-amber-bg'),
    'Stage 6 offline card should use amber caution styling when appOfflineReady is false'
  );

  const stage7Markup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: { ...initialState.studios.app, activeStage: 7, appOfflineReady: false },
      ...baseHandlers,
    })
  );

  assert.ok(stage7Markup.includes('Checked (Local)'));
  assert.ok(stage7Markup.includes('Open (Session)'));
  assert.ok(stage7Markup.includes('Session Only · No SW'));
  assert.ok(!stage7Markup.includes('Synced ✓'));
  assert.ok(!stage7Markup.includes('Records Synced'));
  assert.ok(!stage7Markup.includes('>Offline Ready<'));
});

test('Stage 7 disables Sign Off App Build and renders plain-English remediation alert on required WCAG AA contrast failure, and enables when passing', () => {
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

  // Passing curated accent (#F59E0B) -> zero required failures, enabled sign-off
  const passingAudit = computeAppThemeContrastAudit('#F59E0B');
  assert.equal(getRequiredContrastFailures(passingAudit).length, 0);

  const passingMarkup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: { ...initialState.studios.app, activeStage: 7, appAccentHex: '#F59E0B' },
      ...baseHandlers,
    })
  );
  const passingSignoffBtn = passingMarkup.match(
    /<button[^>]*data-testid="stage7-signoff-button"[^>]*>[\s\S]*?<\/button>/
  );
  assert.ok(passingSignoffBtn, 'expected Stage 7 sign-off button for passing accent');
  assert.ok(
    !passingSignoffBtn[0].includes('disabled=""'),
    'Stage 7 sign-off button must be enabled when all required WCAG AA checks pass'
  );
  assert.ok(passingSignoffBtn[0].includes('Sign Off App Build ✓'));
  assert.ok(!passingMarkup.includes('data-testid="stage7-contrast-remediation-alert"'));

  // Failing accent (#1E1B4B) -> disabled sign-off + remediation alert with ratios and Stage 1 jump button
  const failingAudit = computeAppThemeContrastAudit('#1E1B4B');
  const failures = getRequiredContrastFailures(failingAudit);
  assert.ok(failures.length >= 2, 'expected CTA and Accent-on-Dark failures for #1E1B4B');

  const failingMarkup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: { ...initialState.studios.app, activeStage: 7, appAccentHex: '#1E1B4B' },
      ...baseHandlers,
    })
  );
  const failingSignoffBtn = failingMarkup.match(
    /<button[^>]*data-testid="stage7-signoff-button"[^>]*>[\s\S]*?<\/button>/
  );
  assert.ok(failingSignoffBtn, 'expected Stage 7 sign-off button for failing accent');
  assert.ok(
    failingSignoffBtn[0].includes('disabled=""'),
    'Stage 7 sign-off button must be disabled when required WCAG AA checks fail'
  );
  assert.ok(failingMarkup.includes('data-testid="stage7-contrast-remediation-alert"'));
  assert.ok(failingMarkup.includes('role="alert"'));
  assert.ok(
    failingMarkup.includes(`${failingAudit.accentCtaButton.ratio.toFixed(2)}:1`),
    'remediation alert must list failing CTA contrast ratio'
  );
  assert.ok(
    failingMarkup.includes(`${failingAudit.accentOnDark.ratio.toFixed(2)}:1`),
    'remediation alert must list failing Accent-on-Dark contrast ratio'
  );
  assert.ok(failingMarkup.includes('data-testid="stage7-fix-accent-stage1-button"'));
  assert.ok(failingMarkup.includes('Fix Accent in Stage 1'));
});

test('Stage 2 renders honest No image yet placeholder plus accessible >=44px Pin/Pinned and Remove vault controls wired in App.tsx', () => {
  const initialState = createInitialNorthBarnMultiStudioState();
  const vaultEntities = [
    ...initialState.studios.app.vaultEntities,
    {
      id: 'vault_app_unpinned',
      studioId: 'app' as const,
      kind: 'prop' as const,
      name: 'Secondary Layout Spec',
      angleLabel: 'UI Reference',
      description: 'Unpinned reference card',
      reasonWhy: 'Verify Pin button state',
      imageUrl: '',
      pinnedToWorldBible: false,
      sourceLabel: 'App Vault',
    },
  ];

  const stage2Markup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: {
        ...initialState.studios.app,
        activeStage: 2,
        vaultEntities,
      },
      onUpdateRoom: () => {},
      onSelectDirectorMode: () => {},
      onOpenSnapTab: () => {},
      onAskJarvisQuickPrompt: () => {},
      onAutoFinishAllStages: () => {},
      onApproveCurrentStage: () => {},
      onBounceBackStage: () => {},
      onAddVaultEntity: () => {},
      onTogglePinVaultEntity: () => {},
      onRemoveVaultEntity: () => {},
    })
  );

  // Honest VaultImage empty state for vault_nb_crest
  assert.ok(stage2Markup.includes('data-vault-image-state="empty"'));
  assert.ok(stage2Markup.includes('No image yet'));

  // Pinned card controls (state-invariant aria-label + visible Pin ✓ satisfying WCAG 2.5.3)
  const pinnedBtn = stage2Markup.match(
    /<button[^>]*data-testid="app-vault-pin-vault_nb_crest"[^>]*>[\s\S]*?<\/button>/
  );
  assert.ok(pinnedBtn, 'expected Pin toggle button on vault_nb_crest');
  assert.ok(pinnedBtn[0].includes('aria-pressed="true"'));
  assert.ok(pinnedBtn[0].includes('aria-label="Pin Port Clock &amp; North Barn Layered SVG Kit"'));
  assert.ok(pinnedBtn[0].includes('min-h-[44px] min-w-[44px]'));
  assert.ok(pinnedBtn[0].includes('studio-focus-ring'));
  assert.ok(pinnedBtn[0].includes('>Pin ✓<'));

  // Unpinned card controls
  const unpinnedBtn = stage2Markup.match(
    /<button[^>]*data-testid="app-vault-pin-vault_app_unpinned"[^>]*>[\s\S]*?<\/button>/
  );
  assert.ok(unpinnedBtn, 'expected Pin toggle button on unpinned card');
  assert.ok(unpinnedBtn[0].includes('aria-pressed="false"'));
  assert.ok(unpinnedBtn[0].includes('aria-label="Pin Secondary Layout Spec"'));
  assert.ok(unpinnedBtn[0].includes('>Pin<'));

  // Remove button
  const removeBtn = stage2Markup.match(
    /<button[^>]*data-testid="app-vault-remove-vault_nb_crest"[^>]*>[\s\S]*?<\/button>/
  );
  assert.ok(removeBtn, 'expected Remove button on vault_nb_crest');
  assert.ok(removeBtn[0].includes('aria-label="Remove Port Clock &amp; North Barn Layered SVG Kit"'));
  assert.ok(removeBtn[0].includes('min-h-[44px] min-w-[44px]'));
  assert.ok(removeBtn[0].includes('studio-focus-ring'));
  assert.ok(removeBtn[0].includes('>Remove<'));

  // Verify App.tsx wires App Studio vault handlers to SQLite-backed callbacks
  const appTsxSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );
  assert.ok(
    appTsxSource.includes("handleRemoveStudioVaultEntity('app', id)"),
    'src/App.tsx must wire onRemoveVaultEntity to handleRemoveStudioVaultEntity(\'app\', id)'
  );
  assert.ok(
    appTsxSource.includes("handleTogglePinVaultEntity('app', id)"),
    'src/App.tsx must wire onTogglePinVaultEntity to handleTogglePinVaultEntity(\'app\', id)'
  );
});

test('Unrounded WCAG 4.5:1 threshold and #141923 Dark Card contrast check catch borderline failing accents while passing curated presets', () => {
  // #0A82A5 vs #09090B has unrounded contrast ~4.49946:1 (< 4.5), even though .toFixed(2) rounds to "4.50"
  const borderlineAudit = computeAppThemeContrastAudit('#0A82A5');
  assert.equal(borderlineAudit.accentCtaButton.ratio.toFixed(2), '4.50');
  assert.equal(
    borderlineAudit.accentCtaButton.passesAa,
    false,
    'unrounded 4.499:1 ratio must NOT falsely pass 4.5:1 AA threshold via .toFixed(2) rounding'
  );
  assert.equal(borderlineAudit.accentCtaButton.grade, 'AA Large');
  assert.ok(
    getRequiredContrastFailures(borderlineAudit).some(
      (f) => f.id === 'accent-cta'
    ),
    'expected #0A82A5 to trigger required accent-cta failure'
  );

  // #7E7E7E passes CTA (#09090B -> 4.90:1) and Obsidian Dark (#0B0E14 -> 4.79:1)
  // but fails exported Dark Card surface (#141923 -> 4.35:1)
  const darkCardEdgeAudit = computeAppThemeContrastAudit('#7E7E7E');
  assert.equal(darkCardEdgeAudit.accentCtaButton.passesAa, true);
  assert.equal(darkCardEdgeAudit.accentOnDark.passesAa, true);
  assert.equal(darkCardEdgeAudit.accentOnDarkSurface.passesAa, false);
  const darkCardFailures = getRequiredContrastFailures(darkCardEdgeAudit);
  assert.equal(darkCardFailures.length, 1);
  assert.equal(darkCardFailures[0].id, 'accent-dark-surface');
  assert.ok(darkCardFailures[0].label.includes('#141923'));

  // All three curated App Studio accents pass >= 8.1:1 on #141923 with 0 required failures
  for (const curatedHex of ['#F59E0B', '#38BDF8', '#2DD4BF']) {
    const audit = computeAppThemeContrastAudit(curatedHex);
    assert.ok(
      audit.accentOnDarkSurface.ratio >= 8.1,
      `expected ${curatedHex} on #141923 >= 8.1:1, got ${audit.accentOnDarkSurface.ratio}`
    );
    assert.equal(
      getRequiredContrastFailures(audit).length,
      0,
      `expected 0 required contrast failures for curated accent ${curatedHex}`
    );
  }
});

test('Store-level App Stage 7 contrast gate blocks sign-off on failing accents, revokes post-sign-off edits to 6, and caps Auto-Finish honestly', () => {
  const initial = createInitialNorthBarnMultiStudioState();

  // Unlock up to Stage 7 (highestApprovedStage: 6, activeStage: 7)
  let stateAtStage7 = {
    ...initial,
    studios: {
      ...initial.studios,
      app: {
        ...initial.studios.app,
        activeStage: 7,
        highestApprovedStage: 6,
        appAccentHex: '#1E1B4B',
      },
    },
  };
  assert.equal(canApproveAppStage7(stateAtStage7.studios.app), false);

  // approveStudioStage blocks Stage 7 when contrast fails
  const blockedApprove = approveStudioStage(stateAtStage7, 'app', 7);
  assert.equal(blockedApprove, stateAtStage7);
  assert.equal(blockedApprove.studios.app.highestApprovedStage, 6);

  // Passing accent (#F59E0B) approves Stage 7
  stateAtStage7 = {
    ...stateAtStage7,
    studios: {
      ...stateAtStage7.studios,
      app: {
        ...stateAtStage7.studios.app,
        appAccentHex: '#F59E0B',
      },
    },
  };
  assert.equal(canApproveAppStage7(stateAtStage7.studios.app), true);
  const approvedState = approveStudioStage(stateAtStage7, 'app', 7);
  assert.equal(approvedState.studios.app.highestApprovedStage, 7);

  // Post-sign-off edit to failing accent revokes highestApprovedStage 7 -> 6 while keeping Stage 7 unlocked
  const reconciledAfterEdit = reconcileAppStudioRoomState({
    ...approvedState.studios.app,
    appAccentHex: '#1E1B4B',
  });
  assert.equal(reconciledAfterEdit.highestApprovedStage, 6);
  assert.equal(isStudioStageUnlocked(reconciledAfterEdit, 7), true);

  // autoFinishStudioStages approves Stage 7 on passing accent and pauses at 6 on failing accent
  const autoPass = autoFinishStudioStages(initial, 'app');
  assert.equal(autoPass.studios.app.activeStage, 7);
  assert.equal(autoPass.studios.app.highestApprovedStage, 7);
  assert.equal(autoPass.studios.app.directorMode, 'one_shot');

  const failingStart = {
    ...initial,
    studios: {
      ...initial.studios,
      app: {
        ...initial.studios.app,
        appAccentHex: '#1E1B4B',
      },
    },
  };
  const autoPaused = autoFinishStudioStages(failingStart, 'app');
  assert.equal(autoPaused.studios.app.activeStage, 7);
  assert.equal(autoPaused.studios.app.highestApprovedStage, 6);
  assert.equal(autoPaused.studios.app.directorMode, 'one_shot');
  assert.match(autoPaused.studios.app.historyLog[0].summary, /paused/i);

  // selectStudioProjectPreset resets appOfflineReady to false on App preset switch
  const withOfflineFlag = {
    ...approvedState,
    studios: {
      ...approvedState.studios,
      app: {
        ...approvedState.studios.app,
        appOfflineReady: true,
      },
    },
  };
  const switchedPreset = selectStudioProjectPreset(
    withOfflineFlag,
    'app',
    'prj_nb_storefront'
  );
  assert.equal(switchedPreset.studios.app.appOfflineReady, false);
  assert.equal(switchedPreset.studios.app.highestApprovedStage, 7);

  // Verify src/App.tsx wires canApproveAppStage7 and reconcileAppStudioRoomState across TopBar & room handlers
  const appTsxSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );
  assert.ok(
    appTsxSource.includes('canApproveAppStage7'),
    'src/App.tsx must guard Stage 7 sign-off with canApproveAppStage7'
  );
  assert.ok(
    appTsxSource.includes('reconcileAppStudioRoomState'),
    'src/App.tsx must reconcile App Studio room updates with reconcileAppStudioRoomState'
  );
});

test('Honest Stage 3/4 offline copy, Sunlight >=3:1 CTA borders, and >=44px interactive controls hold across AppWebStudioWorkspace', () => {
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

  // Stage 3 honest local session copy when !appOfflineReady
  const stage3LocalMarkup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: { ...initialState.studios.app, activeStage: 3, appOfflineReady: false },
      ...baseHandlers,
    })
  );
  assert.ok(
    stage3LocalMarkup.includes(
      'Tracks local session tasks (Service Worker not yet enabled)'
    )
  );
  assert.ok(
    !stage3LocalMarkup.includes('Syncs straight to IndexedDB &amp; Cloud Vault')
  );

  // Stage 4 honest local session copy when !appOfflineReady
  const stage4LocalMarkup = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: { ...initialState.studios.app, activeStage: 4, appOfflineReady: false },
      ...baseHandlers,
    })
  );
  assert.ok(stage4LocalMarkup.includes('3 local session field records'));
  assert.ok(!stage4LocalMarkup.includes('synced field records'));

  // Exported Dual-Theme HTML bundle CTA includes >= 3:1 dark border for Sunlight surfaces
  const bundleHtml = buildDualThemeBundleHtml({
    projectTitle: 'Port Companion',
    appAccentHex: '#F59E0B',
    appHeadline: 'Ship vs Port Clock',
    storyOrConceptText: 'Offline buffer',
    appPrimaryCta: 'Start Buffer',
    appSvgBadgeText: 'PORT',
    svgShape: 'hex',
  });
  assert.ok(
    bundleHtml.includes('border: 1.5px solid rgba(17, 24, 39, 0.65);'),
    'exported .cta must render a >= 3:1 dark border for light surface contrast'
  );
  assert.ok(!bundleHtml.includes('border: 0;'));

  // Source-level guardrail: zero sub-44px min-h classes remain in AppWebStudioWorkspace.tsx
  const appWorkspaceSource = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'src/components/northbarn/AppWebStudioWorkspace.tsx'
    ),
    'utf8'
  );
  assert.doesNotMatch(
    appWorkspaceSource,
    /min-h-\[(?:30|34|36|38|40)px\]/,
    'AppWebStudioWorkspace.tsx must not contain sub-44px min-h interactive controls'
  );
  assert.ok(appWorkspaceSource.includes('border-[#111827]/60'));
  assert.ok(appWorkspaceSource.includes('border-[#111827]/65'));
});

test('AppWebStudioWorkspace Stage 2 and bounce-back forms render persistent visible labels and pre-mounted FormField alert regions', () => {
  const initialState = createInitialNorthBarnMultiStudioState();
  const stage2Html = renderToStaticMarkup(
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

  // Persistent visible label for SVG emblem input
  assert.match(
    stage2Html,
    /<label[^>]*for="app-svg-badge-text-input"[^>]*>SVG Vector Emblem Text<\/label>/
  );
  assert.match(stage2Html, /id="app-svg-badge-text-input"/);

  // Stage 2 vault asset name FormField
  assert.match(
    stage2Html,
    /<label[^>]*for="app-vault-asset-name-input"[^>]*>App Vault Asset Name<\/label>/
  );
  assert.match(stage2Html, /id="app-vault-asset-name-input"[^>]*aria-required="true"/);
  assert.match(
    stage2Html,
    /role="alert"[^>]*aria-live="assertive"[^>]*id="app-vault-asset-name-input-error"/
  );

  // Bounce-back revision note FormField
  assert.match(
    stage2Html,
    /<label[^>]*for="app-bounce-note-input"[^>]*>Revision Note<\/label>/
  );
  assert.match(stage2Html, /id="app-bounce-note-input"[^>]*aria-required="true"/);
  assert.match(
    stage2Html,
    /role="alert"[^>]*aria-live="assertive"[^>]*id="app-bounce-note-input-error"/
  );
});

test('AppWebStudioWorkspace reads persisted appPrototypeTasks without solar battery demo text and renders live Stage 4 previews', () => {
  const initialState = createInitialNorthBarnMultiStudioState();
  const customTasks = [
    { id: 'custom_1', title: 'Verify ship-vs-port offline clock', done: true },
    { id: 'custom_2', title: 'Audit walk-back buffer alert', done: false },
  ];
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

  const stage4Html = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      ...baseHandlers,
      room: {
        ...initialState.studios.app,
        activeStage: 4,
        appPrototypeTasks: customTasks,
      },
    })
  );
  assert.match(stage4Html, /data-testid="stage4-live-preview"/);
  assert.match(stage4Html, /Live Component Preview/);
  assert.match(stage4Html, /2 Items/);
  assert.match(stage4Html, /Verify ship-vs-port offline clock/);
  assert.match(stage4Html, /Audit walk-back buffer alert/);
  assert.equal(
    stage4Html.includes('Inspect North Barn solar battery bank'),
    false
  );

  const stage5StandaloneHtml = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      ...baseHandlers,
      room: {
        ...initialState.studios.app,
        activeStage: 5,
        appPrototypeTasks: customTasks,
      },
    })
  );
  // Standalone renders without persistence props fail closed to amber SQLite Offline
  assert.match(stage5StandaloneHtml, /SQLite Offline/);
  assert.equal(stage5StandaloneHtml.includes('Saved to SQLite'), false);
  assert.match(
    stage5StandaloneHtml,
    /aria-label="Remove Verify ship-vs-port offline clock"/
  );
  assert.match(
    stage5StandaloneHtml,
    /aria-label="Remove Audit walk-back buffer alert"/
  );

  const stage5EmptyHtml = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      ...baseHandlers,
      room: {
        ...initialState.studios.app,
        activeStage: 5,
        appPrototypeTasks: [],
      },
    })
  );
  assert.match(stage5EmptyHtml, /No prototype tasks yet/);
});

test('AppWebStudioWorkspace Stage 5 badge renders truthful status across synced, save-error, boot-load-error, read-only, unsaved, and offline states', () => {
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

  const healthySqliteStatus: ClientSqliteHubStatus = {
    engine: 'node:sqlite',
    dbPath: '/tmp/northbarn-hub.db',
    runpodTargetDbPath: '/workspace/data/northbarn-hub.db',
    journalMode: 'wal',
    foreignKeysEnabled: true,
    strictTables: ['studio_rooms', 'continuity_entities', 'jarvis_memories'],
    counts: {
      rooms: 3,
      entities: 5,
      memories: 10,
      total: 18,
    },
  };

  const renderStage5 = (
    extraProps: Partial<React.ComponentProps<typeof AppWebStudioWorkspace>>
  ) =>
    renderToStaticMarkup(
      React.createElement(AppWebStudioWorkspace, {
        ...baseHandlers,
        room: {
          ...initialState.studios.app,
          activeStage: 5,
        },
        ...extraProps,
      })
    );

  // 1. Synced + clean room -> green Saved to SQLite
  const syncedStatus = deriveSqlitePersistenceStatus({
    sqliteStatus: healthySqliteStatus,
    sqliteSaveError: null,
    readOnlyMode: false,
  });
  const syncedHtml = renderStage5({
    sqlitePersistenceStatus: syncedStatus,
    isRoomUnsaved: false,
    sqliteSaveError: null,
    sqliteReadOnlyMode: false,
  });
  assert.match(syncedHtml, /data-sqlite-health="synced"/);
  assert.match(syncedHtml, /bg-\[var\(--color-status-emerald\)\]/);
  assert.match(syncedHtml, /Saved to SQLite/);

  // 2. Save error -> red SQLite Save Failed (never green)
  const saveErrorStatus = deriveSqlitePersistenceStatus({
    sqliteStatus: healthySqliteStatus,
    sqliteSaveError: 'SQLITE_BUSY: database is locked',
    sqliteErrorKind: 'save',
    unsavedRoomStudios: ['app'],
    readOnlyMode: false,
  });
  const saveErrorHtml = renderStage5({
    sqlitePersistenceStatus: saveErrorStatus,
    isRoomUnsaved: true,
    sqliteSaveError: 'SQLITE_BUSY: database is locked',
    sqliteReadOnlyMode: false,
  });
  assert.match(saveErrorHtml, /data-sqlite-health="error"/);
  assert.match(saveErrorHtml, /bg-\[var\(--color-status-danger\)\]/);
  assert.match(saveErrorHtml, /SQLite Save Failed/);
  assert.equal(saveErrorHtml.includes('Saved to SQLite'), false);

  // 3. Boot load error -> red SQLite Load Failed
  const bootLoadErrorStatus = deriveSqlitePersistenceStatus({
    sqliteStatus: null,
    sqliteSaveError: 'Failed to hydrate SQLite hub',
    sqliteErrorKind: 'boot_load',
    readOnlyMode: false,
  });
  const bootLoadErrorHtml = renderStage5({
    sqlitePersistenceStatus: bootLoadErrorStatus,
    isRoomUnsaved: false,
    sqliteSaveError: 'Failed to hydrate SQLite hub',
    sqliteReadOnlyMode: false,
  });
  assert.match(bootLoadErrorHtml, /data-sqlite-health="error"/);
  assert.match(bootLoadErrorHtml, /bg-\[var\(--color-status-danger\)\]/);
  assert.match(bootLoadErrorHtml, /SQLite Load Failed/);
  assert.equal(bootLoadErrorHtml.includes('Saved to SQLite'), false);

  // 4. Read-only mode -> amber SQLite Read-Only
  const readOnlyStatus = deriveSqlitePersistenceStatus({
    sqliteStatus: healthySqliteStatus,
    sqliteSaveError: null,
    readOnlyMode: true,
  });
  const readOnlyHtml = renderStage5({
    sqlitePersistenceStatus: readOnlyStatus,
    isRoomUnsaved: false,
    sqliteSaveError: null,
    sqliteReadOnlyMode: true,
  });
  assert.match(readOnlyHtml, /data-sqlite-health="read_only"/);
  assert.match(readOnlyHtml, /bg-\[var\(--color-accent-container\)\]/);
  assert.match(readOnlyHtml, /SQLite Read-Only/);
  assert.equal(readOnlyHtml.includes('Saved to SQLite'), false);

  // 5. Unsaved app room (including during 350ms write debounce) -> amber SQLite Unsaved
  const unsavedStatus = deriveSqlitePersistenceStatus({
    sqliteStatus: healthySqliteStatus,
    sqliteSaveError: null,
    unsavedRoomStudios: ['app'],
    readOnlyMode: false,
  });
  const unsavedHtml = renderStage5({
    sqlitePersistenceStatus: unsavedStatus,
    isRoomUnsaved: true,
    sqliteSaveError: null,
    sqliteReadOnlyMode: false,
  });
  assert.match(unsavedHtml, /data-sqlite-health="unsaved"/);
  assert.match(unsavedHtml, /bg-\[var\(--color-accent-container\)\]/);
  assert.match(unsavedHtml, /SQLite Unsaved/);
  assert.equal(unsavedHtml.includes('Saved to SQLite'), false);

  // Even if root status were passed as synced, isRoomUnsaved=true must still render amber unsaved
  const dirtyOverrideHtml = renderStage5({
    sqlitePersistenceStatus: syncedStatus,
    isRoomUnsaved: true,
    sqliteSaveError: null,
    sqliteReadOnlyMode: false,
  });
  assert.match(dirtyOverrideHtml, /data-sqlite-health="unsaved"/);
  assert.match(dirtyOverrideHtml, /SQLite Unsaved/);
  assert.equal(dirtyOverrideHtml.includes('Saved to SQLite'), false);

  // 6. Offline (sqliteStatus === null) -> amber SQLite Offline
  const offlineStatus = deriveSqlitePersistenceStatus({
    sqliteStatus: null,
    sqliteSaveError: null,
    readOnlyMode: false,
  });
  const offlineHtml = renderStage5({
    sqlitePersistenceStatus: offlineStatus,
    isRoomUnsaved: false,
    sqliteSaveError: null,
    sqliteReadOnlyMode: false,
  });
  assert.match(offlineHtml, /data-sqlite-health="offline"/);
  assert.match(offlineHtml, /bg-\[var\(--color-accent-container\)\]/);
  assert.match(offlineHtml, /SQLite Offline/);
  assert.equal(offlineHtml.includes('Saved to SQLite'), false);
});

test('Stage 4 persistence feedback and Retry Local Hydration helper report real SQLite outcomes without false save claims', async () => {
  const healthySqliteStatus: ClientSqliteHubStatus = {
    engine: 'node:sqlite',
    dbPath: '/tmp/northbarn-hub.db',
    runpodTargetDbPath: '/workspace/data/northbarn-hub.db',
    journalMode: 'wal',
    foreignKeysEnabled: true,
    strictTables: ['studio_rooms', 'continuity_entities', 'jarvis_memories'],
    counts: { rooms: 3, entities: 5, memories: 10, total: 18 },
  };

  const syncedBadge = resolveAppStudioPersistenceBadge({
    sqlitePersistenceStatus: deriveSqlitePersistenceStatus({
      sqliteStatus: healthySqliteStatus,
      sqliteSaveError: null,
      readOnlyMode: false,
    }),
    isRoomUnsaved: false,
  });
  const errorBadge = resolveAppStudioPersistenceBadge({
    sqliteSaveError: 'disk I/O error',
  });
  const readOnlyBadge = resolveAppStudioPersistenceBadge({
    sqliteReadOnlyMode: true,
  });
  const offlineBadge = resolveAppStudioPersistenceBadge({});

  // Even when synced, add/toggle edits are queued for the 350ms debounced save (never claiming immediate persistence)
  const addQueued = buildStage4PersistenceFeedback(
    { kind: 'add_first' },
    syncedBadge
  );
  assert.match(addQueued.text, /queued for SQLite save/i);
  assert.equal(addQueued.text.includes('persisted prototype checklist record to SQLite'), false);

  const toggleError = buildStage4PersistenceFeedback(
    { kind: 'toggle', title: 'Audit offline clock', nextDone: true },
    errorBadge,
    'disk I/O error'
  );
  assert.equal(toggleError.tone, 'danger');
  assert.match(toggleError.text, /SQLite Save Failed/);
  assert.match(toggleError.text, /disk I\/O error/);

  const addReadOnly = buildStage4PersistenceFeedback(
    { kind: 'add_first' },
    readOnlyBadge
  );
  assert.equal(addReadOnly.tone, 'warn');
  assert.match(addReadOnly.text, /paused in read-only mode/i);

  const ctaOffline = buildStage4PersistenceFeedback(
    {
      kind: 'trigger_cta',
      ctaLabel: 'Launch Check',
      completedCount: 1,
      totalCount: 2,
    },
    offlineBadge
  );
  assert.equal(ctaOffline.tone, 'warn');
  assert.match(ctaOffline.text, /SQLite offline/i);

  // Retry Local Hydration: wired success
  let retryCalls = 0;
  const okOutcome = await executeAppStudioHydrationRetry(async () => {
    retryCalls += 1;
    return { ok: true, message: 'SQLite state hydrated' };
  });
  assert.equal(retryCalls, 1);
  assert.equal(okOutcome.recovered, true);
  assert.equal(okOutcome.feedback.tone, 'healthy');
  assert.equal(okOutcome.feedback.text, 'SQLite state hydrated');

  // Retry Local Hydration: wired failure
  const failOutcome = await executeAppStudioHydrationRetry(async () => ({
    ok: false,
    message: 'SQLITE_BUSY: database locked',
  }));
  assert.equal(failOutcome.recovered, false);
  assert.equal(failOutcome.feedback.tone, 'danger');
  assert.equal(failOutcome.feedback.text, 'SQLITE_BUSY: database locked');

  // Retry Local Hydration: thrown error
  const throwOutcome = await executeAppStudioHydrationRetry(async () => {
    throw new Error('Network unreachable');
  });
  assert.equal(throwOutcome.recovered, false);
  assert.equal(throwOutcome.feedback.tone, 'danger');
  assert.equal(throwOutcome.feedback.text, 'Network unreachable');

  // Retry Local Hydration: standalone omitted handler fails closed
  const standaloneOutcome = await executeAppStudioHydrationRetry(undefined);
  assert.equal(standaloneOutcome.recovered, false);
  assert.equal(standaloneOutcome.feedback.tone, 'warn');
  assert.match(standaloneOutcome.feedback.text, /unavailable/i);
});

test('App.tsx marks rooms unsaved before the 350ms debounce and wires canonical SQLite status props into AppWebStudioWorkspace', () => {
  const appSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );

  // scheduleSaveRoomBlueprint sets unsavedRooms[room.studioId] = true before scheduling the 350ms timer
  const scheduleStart = appSource.indexOf('const scheduleSaveRoomBlueprint = useCallback(');
  assert.ok(scheduleStart !== -1, 'scheduleSaveRoomBlueprint must exist in src/App.tsx');
  const scheduleBlock = appSource.slice(scheduleStart, scheduleStart + 700);
  const unsavedIdx = scheduleBlock.indexOf('setUnsavedRooms(');
  const scheduleCallIdx = scheduleBlock.indexOf('blueprintSaveSchedulerRef.current.schedule(');
  assert.ok(unsavedIdx !== -1, 'scheduleSaveRoomBlueprint must call setUnsavedRooms');
  assert.ok(
    scheduleCallIdx !== -1 && unsavedIdx < scheduleCallIdx,
    'scheduleSaveRoomBlueprint must mark room unsaved before scheduling the 350ms save timer'
  );

  // AppWebStudioWorkspace render site receives canonical persistence props
  const workspaceStart = appSource.indexOf('<AppWebStudioWorkspace');
  assert.ok(workspaceStart !== -1, '<AppWebStudioWorkspace must be rendered in src/App.tsx');
  const workspaceEnd = appSource.indexOf('/>', workspaceStart);
  assert.ok(workspaceEnd !== -1, '<AppWebStudioWorkspace JSX closing tag must exist');
  const workspaceBlock = appSource.slice(workspaceStart, workspaceEnd + 2);
  assert.ok(workspaceBlock.includes('sqlitePersistenceStatus={sqlitePersistenceStatus}'));
  assert.ok(workspaceBlock.includes('isRoomUnsaved={unsavedRooms.app}'));
  assert.ok(workspaceBlock.includes('sqliteSaveError={sqliteSaveError}'));
  assert.ok(workspaceBlock.includes('sqliteReadOnlyMode={sqliteReadOnlyMode}'));
  assert.ok(workspaceBlock.includes('onRetrySqlitePersistence={handleRetrySqlitePersistence}'));
});
