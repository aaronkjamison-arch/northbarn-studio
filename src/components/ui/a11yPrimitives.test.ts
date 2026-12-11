import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  resolveNextTabIndex,
  resolveTabValue,
  Tab,
  TabList,
  TabPanel,
  Tabs,
} from './Tabs';
import { ToggleButton } from './ToggleButton';
import { ControlVideoPreview } from './ControlVideoPreview';
import {
  MasterVideoPlayer,
  buildStarterWebVttTemplate,
  isSafeCaptionTrackUrl,
} from './MasterVideoPlayer';
import {
  PREFERS_REDUCED_MOTION_QUERY,
  getPrefersReducedMotionSnapshot,
  subscribePrefersReducedMotion,
} from '../../hooks/usePrefersReducedMotion';
import { CompactPillButton } from './CompactPillButton';
import {
  FilterResultStatus,
  StatusAlertPair,
  StatusRegion,
  formatFilterResultAnnouncement,
  isStatusRegionContentEmpty,
  shouldWarnStatusRegionVariantMutation,
} from './StatusRegion';
import {
  FormField,
  buildFormFieldAriaProps,
  buildFormFieldIds,
} from './FormField';
import { StudioAuthGate } from '../northbarn/StudioAuthGate';
import { SqliteSyncInspectorDrawer } from '../northbarn/SqliteSyncInspectorDrawer';
import {
  ModalDialog,
  shouldDismissModalOnBackdropClick,
  type ModalDialogProps,
} from './ModalDialog';
import { handleDialogKeyDown } from '../../hooks/useDialogA11y';
import { AiXRayDrawer, formatAiXRayLiveStatus } from '../AiXRayDrawer';
import { CloudGpuDrawer, detectCloudJobStateTransitions } from '../CloudGpuDrawer';
import { AgentManualModal } from '../northbarn/AgentManualModal';
import { TeaRide3DStageCards } from '../northbarn/TeaRide3DStageCards';
import { CharacterForgeModal } from '../CharacterForgeModal';
import { WorldExportModal } from '../WorldExportModal';
import { FilmDirectorPanel } from '../FilmDirectorPanel';
import { ContinuityVaultInspectorModal } from '../northbarn/ContinuityVaultInspectorModal';
import { NorthBarnTopBar } from '../northbarn/NorthBarnTopBar';
import { GameStudioWorkspace } from '../northbarn/GameStudioWorkspace';
import { AppWebStudioWorkspace } from '../northbarn/AppWebStudioWorkspace';
import {
  StudioPageShell,
  focusMainLandmark,
  resolveMainLandmarkId,
} from '../northbarn/StudioPageShell';
import {
  UnifiedHubLanding,
  computeHitStopShake,
} from '../northbarn/UnifiedHubLanding';
import {
  JarvisSideSnapDock,
  clampFloatPosition,
  nudgeFloatPosition,
} from '../northbarn/JarvisSideSnapDock';
import { SkipLink } from '../a11y/SkipLink';
import {
  Accessible2DPad,
  isClientPointInsideRect,
  resolveAccessible2DPadKey,
  resolveAccessible2DPadPointerUp,
} from '../a11y/Accessible2DPad';
import { WorldDock } from '../WorldDock';
import { shouldAcceptPlaytestKeyDown } from '../WorldViewport';
import { resolvePhysicsViewportControlKeyDown } from '../PhysicsEngineViewport';
import { resolveEcsViewportControlKeyDown } from '../EcsGraphViewport';
import { WORLD_ARCHETYPES } from '../../world/worldArchetypes';
import { compileWorldScene } from '../../world/terrainSolver';
import { DEFAULT_CINEMA_STAGE_CONFIG } from '../../world/cinemaStageStudio';
import { DEFAULT_CINEMA_STATE } from '../../world/worldGenome';
import { createDefaultMusicVideoFilmProject } from '../../world/filmDirectorStudio';
import {
  KeyboardResizableSplitter,
  SplitterStepControls,
  resolveSplitterKey,
} from '../a11y/KeyboardResizableSplitter';
import { LatentManifoldPad } from '../LatentManifoldPad';
import { LatentWorldPad } from '../LatentWorldPad';
import { TopBar } from '../TopBar';
import {
  formatShortcutBinding,
  isCharacterShortcutAllowed,
  isEditableTarget,
  isInteractiveControlTarget,
  KEYBOARD_SHORTCUT_MODE_STORAGE_KEY,
  matchesShortcutKey,
  readStoredShortcutMode,
  writeStoredShortcutMode,
} from '../../hooks/useKeyboardShortcuts';
import {
  ResponsiveAppShell,
  ResponsiveTopBar,
  ViewportOverlayFrame,
  type ViewportOverlayFrameProps,
} from '../a11y/ResponsiveLayout';
import { formatStudioDocumentTitle } from '../../hooks/useDocumentTitle';
import { createInitialNorthBarnMultiStudioState } from '../../hub/northBarnStudioStore';

test('Tabs pairs deterministic tab/panel IDs, roving tabIndex, and omits dangling aria-controls', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      Tabs,
      { value: 'second', onValueChange: () => {} },
      React.createElement(
        TabList,
        { 'aria-label': 'Sample tabs' },
        React.createElement(Tab, { value: 'first' }, 'First'),
        React.createElement(Tab, { value: 'second' }, 'Second'),
        React.createElement(Tab, { value: 'third' }, 'Third')
      ),
      React.createElement(TabPanel, { value: 'first' }, 'Panel 1'),
      React.createElement(TabPanel, { value: 'second' }, 'Panel 2'),
      React.createElement(TabPanel, { value: 'third' }, 'Panel 3')
    )
  );

  assert.match(html, /role="tablist"/);
  const tabTags = html.match(/<button\b[^>]*role="tab"[^>]*>/g) ?? [];
  assert.equal(tabTags.length, 3);

  // Inactive tabs have tabIndex=-1, aria-selected="false", and omit aria-controls when unmounted
  assert.match(tabTags[0], /aria-selected="false"/);
  assert.match(tabTags[0], /tabindex="-1"/i);
  assert.doesNotMatch(tabTags[0], /aria-controls=/);

  assert.match(tabTags[2], /aria-selected="false"/);
  assert.match(tabTags[2], /tabindex="-1"/i);
  assert.doesNotMatch(tabTags[2], /aria-controls=/);

  // Active tab has tabIndex=0, aria-selected="true", and matching id/aria-controls
  assert.match(tabTags[1], /aria-selected="true"/);
  assert.match(tabTags[1], /tabindex="0"/i);
  const tabId = tabTags[1].match(/\bid="([^"]+)"/)?.[1];
  const controlsId = tabTags[1].match(/\baria-controls="([^"]+)"/)?.[1];
  assert.ok(tabId, 'active tab must have an id');
  assert.ok(controlsId, 'active tab must have aria-controls');

  // Mounted panel matches active tab IDs in both directions
  const panelTags = html.match(/<div\b[^>]*role="tabpanel"[^>]*>/g) ?? [];
  assert.equal(panelTags.length, 1, 'only active panel should mount by default');
  assert.equal(panelTags[0].match(/\bid="([^"]+)"/)?.[1], controlsId);
  assert.equal(panelTags[0].match(/\baria-labelledby="([^"]+)"/)?.[1], tabId);
});

test('Tabs keepMounted keeps hidden TabPanels in the DOM with valid aria-controls on all tabs', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      Tabs,
      { value: 'first', onValueChange: () => {}, keepMounted: true },
      React.createElement(
        TabList,
        { 'aria-label': 'Mounted tabs' },
        React.createElement(Tab, { value: 'first' }, 'First'),
        React.createElement(Tab, { value: 'second' }, 'Second')
      ),
      React.createElement(TabPanel, { value: 'first' }, 'Panel 1'),
      React.createElement(TabPanel, { value: 'second' }, 'Panel 2')
    )
  );

  const tabTags = html.match(/<button\b[^>]*role="tab"[^>]*>/g) ?? [];
  const panelTags = html.match(/<div\b[^>]*role="tabpanel"[^>]*>/g) ?? [];
  assert.equal(tabTags.length, 2);
  assert.equal(panelTags.length, 2);

  for (let i = 0; i < 2; i += 1) {
    const controlsId = tabTags[i].match(/\baria-controls="([^"]+)"/)?.[1];
    const panelId = panelTags[i].match(/\bid="([^"]+)"/)?.[1];
    assert.ok(controlsId && panelId && controlsId === panelId);
  }
  assert.doesNotMatch(panelTags[0], /\bhidden\b/);
  assert.match(panelTags[1], /\bhidden(?:="")?/);
});

test('resolveNextTabIndex supports ArrowLeft, ArrowRight, Home, End with wrap-around and RTL', () => {
  // LTR wrap-around
  assert.equal(resolveNextTabIndex(0, 4, 'ArrowRight', 'ltr'), 1);
  assert.equal(resolveNextTabIndex(3, 4, 'ArrowRight', 'ltr'), 0);
  assert.equal(resolveNextTabIndex(0, 4, 'ArrowLeft', 'ltr'), 3);
  assert.equal(resolveNextTabIndex(2, 4, 'ArrowLeft', 'ltr'), 1);
  assert.equal(resolveNextTabIndex(2, 4, 'Home', 'ltr'), 0);
  assert.equal(resolveNextTabIndex(1, 4, 'End', 'ltr'), 3);

  // RTL reverses horizontal arrows while preserving Home and End
  assert.equal(resolveNextTabIndex(0, 4, 'ArrowLeft', 'rtl'), 1);
  assert.equal(resolveNextTabIndex(3, 4, 'ArrowLeft', 'rtl'), 0);
  assert.equal(resolveNextTabIndex(0, 4, 'ArrowRight', 'rtl'), 3);
  assert.equal(resolveNextTabIndex(2, 4, 'ArrowRight', 'rtl'), 1);
  assert.equal(resolveNextTabIndex(2, 4, 'Home', 'rtl'), 0);
  assert.equal(resolveNextTabIndex(1, 4, 'End', 'rtl'), 3);

  // Non-navigation keys and empty tablists return null
  assert.equal(resolveNextTabIndex(0, 4, 'Enter', 'ltr'), null);
  assert.equal(resolveNextTabIndex(0, 4, 'ArrowDown', 'ltr'), null);
  assert.equal(resolveNextTabIndex(0, 0, 'ArrowRight', 'ltr'), null);
});

test('Tabs valueAliases resolves WorldDock geology state to latent tab and panel IDs', () => {
  assert.equal(resolveTabValue('geology', { geology: 'latent' }), 'latent');
  assert.equal(resolveTabValue('stage', { geology: 'latent' }), 'stage');

  const html = renderToStaticMarkup(
    React.createElement(
      Tabs,
      {
        value: 'geology',
        onValueChange: () => {},
        valueAliases: { geology: 'latent' },
      },
      React.createElement(
        TabList,
        { 'aria-label': 'Cinema inspector sections' },
        React.createElement(Tab, { value: 'stage' }, 'Stage'),
        React.createElement(Tab, { value: 'latent' }, 'Terrain & Geology')
      ),
      React.createElement(TabPanel, { value: 'stage' }, 'Stage Panel'),
      React.createElement(TabPanel, { value: 'latent' }, 'Latent & Geology Panel')
    )
  );

  const tabTags = html.match(/<button\b[^>]*role="tab"[^>]*>/g) ?? [];
  assert.equal(tabTags.length, 2);
  assert.match(tabTags[0], /aria-selected="false"/);
  assert.match(tabTags[1], /aria-selected="true"/);
  assert.match(tabTags[1], /tabindex="0"/i);

  const latentTabId = tabTags[1].match(/\bid="([^"]+)"/)?.[1];
  const latentControlsId = tabTags[1].match(/\baria-controls="([^"]+)"/)?.[1];
  const panelTag = html.match(/<div\b[^>]*role="tabpanel"[^>]*>/)?.[0] ?? '';
  assert.ok(latentTabId && latentControlsId);
  assert.equal(panelTag.match(/\bid="([^"]+)"/)?.[1], latentControlsId);
  assert.equal(panelTag.match(/\baria-labelledby="([^"]+)"/)?.[1], latentTabId);
  assert.ok(html.includes('Latent &amp; Geology Panel'));
});

test('ToggleButton exposes aria-pressed or aria-current="true" cleanly without leaking the opposite attribute', () => {
  const pressedOn = renderToStaticMarkup(
    React.createElement(ToggleButton, { pressed: true }, 'On')
  );
  assert.match(pressedOn, /<button[^>]*type="button"/);
  assert.match(pressedOn, /aria-pressed="true"/);
  assert.doesNotMatch(pressedOn, /aria-current=/);

  const pressedOff = renderToStaticMarkup(
    React.createElement(ToggleButton, { pressed: false }, 'Off')
  );
  assert.match(pressedOff, /aria-pressed="false"/);
  assert.doesNotMatch(pressedOff, /aria-current=/);

  const currentOn = renderToStaticMarkup(
    React.createElement(ToggleButton, { current: true }, 'Beat 1')
  );
  assert.match(currentOn, /aria-current="true"/);
  assert.doesNotMatch(currentOn, /aria-pressed=/);

  const currentOff = renderToStaticMarkup(
    React.createElement(ToggleButton, { current: false }, 'Beat 2')
  );
  assert.doesNotMatch(currentOff, /aria-current=/);
  assert.doesNotMatch(currentOff, /aria-pressed=/);
});

test('StatusRegion renders status, alert, and log ARIA live attributes and stays pre-mounted when empty', () => {
  const statusEmpty = renderToStaticMarkup(
    React.createElement(StatusRegion, { variant: 'status' }, null)
  );
  assert.match(statusEmpty, /role="status"/);
  assert.match(statusEmpty, /aria-live="polite"/);
  assert.match(statusEmpty, /aria-atomic="true"/);

  const alertHtml = renderToStaticMarkup(
    React.createElement(StatusRegion, { variant: 'alert' }, 'Synthesis failed')
  );
  assert.match(alertHtml, /role="alert"/);
  assert.match(alertHtml, /aria-live="assertive"/);
  assert.match(alertHtml, /aria-atomic="true"/);
  assert.ok(alertHtml.includes('Synthesis failed'));

  const logHtml = renderToStaticMarkup(
    React.createElement(StatusRegion, { variant: 'log' }, 'Message 1')
  );
  assert.match(logHtml, /role="log"/);
  assert.match(logHtml, /aria-live="polite"/);
  assert.match(logHtml, /aria-relevant="additions text"/);
});

test('migrated drawers, modals, and studios emit connected Tabs, ToggleButton, and StatusRegion markup', () => {
  const xrayHtml = renderToStaticMarkup(
    React.createElement(AiXRayDrawer, {
      open: true,
      docked: true,
      onClose: () => {},
      isDarkTheme: true,
      paired: false,
      onTogglePaired: () => {},
      driving: false,
      activeStepLabel: null,
      onStopDriving: () => {},
      onRunDirectorPrompt: () => {},
      onRunMissionPreset: () => {},
      onTestCheaterCatch: () => {},
      guardHistory: [],
      turns: [],
      onClearTurns: () => {},
      contextBreakdown: {
        maxWindowTokens: 128000,
        totalTokens: 1000,
        cachedTokens: 0,
        utilizationPct: 1,
        estimatedCostUsd: 0,
        buckets: [],
      },
      toolStats: [],
      groundTruthSummary: null,
    })
  );
  assert.match(xrayHtml, /role="tablist"/);
  assert.match(xrayHtml, /role="tabpanel"/);
  assert.match(xrayHtml, /aria-controls="[^"]+-panel-pair"/);
  assert.match(xrayHtml, /aria-labelledby="[^"]+-tab-pair"/);

  const cloudHtml = renderToStaticMarkup(
    React.createElement(CloudGpuDrawer, {
      open: true,
      docked: true,
      onClose: () => {},
      isDarkTheme: true,
      workspace: 'world',
      defaultPromptSeed: 'prompt',
      defaultSlug: 'slug',
      onCaptureViewportPng: () => ({
        ok: false as const,
        reason: 'canvas_not_ready' as const,
        message: '3D canvas is still initializing—try again in a moment.',
      }),
      onMountForgedGlb: async () => {},
    })
  );
  assert.match(cloudHtml, /role="tablist"/);
  assert.match(cloudHtml, /role="tabpanel"/);
  assert.match(cloudHtml, /role="status"/);
  assert.match(cloudHtml, /aria-live="polite"/);

  const manualHtml = renderToStaticMarkup(
    React.createElement(AgentManualModal, {
      open: true,
      sqliteStatus: null,
      onClose: () => {},
    })
  );
  assert.match(manualHtml, /role="tablist"/);
  assert.match(manualHtml, /role="tabpanel"/);
  assert.match(manualHtml, /aria-controls="[^"]+-panel-playbooks"/);
  assert.match(manualHtml, /aria-labelledby="[^"]+-tab-playbooks"/);

  const initialState = createInitialNorthBarnMultiStudioState();
  const gameStage1Html = renderToStaticMarkup(
    React.createElement(GameStudioWorkspace, {
      room: { ...initialState.studios.game, activeStage: 1 },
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
  assert.match(gameStage1Html, /aria-pressed="true"/);
  assert.match(gameStage1Html, /aria-pressed="false"/);

  const gameStage3Html = renderToStaticMarkup(
    React.createElement(GameStudioWorkspace, {
      room: { ...initialState.studios.game, activeStage: 3 },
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
  assert.match(gameStage3Html, /aria-pressed="true"/);
  assert.match(gameStage3Html, /role="status"/);
  assert.match(gameStage3Html, /aria-live="polite"/);

  const appStage2Html = renderToStaticMarkup(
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
  assert.match(appStage2Html, /aria-pressed="true"/);
  assert.match(appStage2Html, /aria-pressed="false"/);

  const appStage7Html = renderToStaticMarkup(
    React.createElement(AppWebStudioWorkspace, {
      room: { ...initialState.studios.app, activeStage: 7 },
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
  const stage7Tablists = appStage7Html.match(/role="tablist"/g) ?? [];
  assert.equal(stage7Tablists.length, 2, 'Stage 7 must render two tablists');
  assert.match(appStage7Html, /aria-label="Desktop Dark Preview Navigation"/);
  assert.match(appStage7Html, /aria-label="Mobile Sunlight Preview Navigation"/);

  const stage7Tabpanels = appStage7Html.match(/role="tabpanel"/g) ?? [];
  assert.equal(stage7Tabpanels.length, 2, 'Stage 7 must render two active tabpanels');

  // Roving tabIndex: 2 selected tabs (tabIndex=0) and 4 unselected tabs (tabIndex=-1)
  const selectedTabs = [
    ...appStage7Html.matchAll(
      /<button[^>]*role="tab"[^>]*id="([^"]+)"[^>]*aria-selected="true"[^>]*aria-controls="([^"]+)"[^>]*tabindex="0"[^>]*>/g
    ),
  ];
  assert.equal(selectedTabs.length, 2, 'Stage 7 must have 2 selected tabs with tabIndex=0 and aria-controls');
  const unselectedTabs = [
    ...appStage7Html.matchAll(
      /<button[^>]*role="tab"[^>]*id="([^"]+)"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>/g
    ),
  ];
  assert.equal(unselectedTabs.length, 4, 'Stage 7 must have 4 unselected tabs with tabIndex=-1');

  const panelTags = [
    ...appStage7Html.matchAll(
      /<div[^>]*role="tabpanel"[^>]*id="([^"]+)"[^>]*aria-labelledby="([^"]+)"[^>]*>/g
    ),
  ];
  assert.equal(panelTags.length, 2, 'Stage 7 must have 2 tabpanels with id and aria-labelledby');

  const tabIds = selectedTabs.map((m) => m[1]);
  const controlledPanelIds = selectedTabs.map((m) => m[2]);
  const panelIds = panelTags.map((m) => m[1]);
  const panelLabelledByIds = panelTags.map((m) => m[2]);

  assert.equal(new Set(tabIds).size, 2, 'Desktop and Mobile active tabs must have distinct IDs');
  assert.equal(new Set(panelIds).size, 2, 'Desktop and Mobile active panels must have distinct IDs');
  assert.deepEqual(
    controlledPanelIds,
    panelIds,
    'Each active tab aria-controls must match its corresponding tabpanel id'
  );
  assert.deepEqual(
    panelLabelledByIds,
    tabIds,
    'Each tabpanel aria-labelledby must match its corresponding active tab id'
  );

  // DESIGN.md + WCAG 2.2 AA Stage 7 tablist checks: >=44x44px hit targets, theme-specific focus-visible rings, >=3:1 active indicator, 320px reflow
  assert.match(
    appStage7Html,
    /aria-label="Desktop Dark Preview Navigation"[^>]*class="[^"]*flex-wrap/,
    'Desktop Stage 7 TabList must wrap cleanly on 320px viewports'
  );
  const allStage7Tabs = [...appStage7Html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map(
    (m) => m[0]
  );
  assert.equal(allStage7Tabs.length, 6);
  for (const [idx, tabTag] of allStage7Tabs.entries()) {
    assert.match(tabTag, /min-h-\[44px\]/, `Stage 7 tab #${idx + 1} must meet 44px min-height`);
    assert.match(tabTag, /min-w-\[44px\]/, `Stage 7 tab #${idx + 1} must meet 44px min-width`);
    assert.doesNotMatch(
      tabTag,
      /\btruncate\b/,
      `Stage 7 tab #${idx + 1} must not clip labels via truncate at 320px`
    );
  }
  assert.match(
    allStage7Tabs[0],
    /border-\[#38BDF8\].*\bstudio-focus-ring\b|\bstudio-focus-ring\b.*border-\[#38BDF8\]/,
    'Desktop Dark active tab must expose >=3:1 sky border indicator and semantic studio-focus-ring'
  );
  assert.match(
    allStage7Tabs[3],
    /focus-visible:outline-\[#111827\]/,
    'Mobile Sunlight tabs must use high-contrast dark #111827 focus-visible ring on #F4F5F7'
  );

  // Static guardrail: all 9 migrated tablist files use shared Tabs primitives
  const migratedTablistFiles = [
    'src/components/northbarn/AppWebStudioWorkspace.tsx',
    'src/components/northbarn/FilmStudioWorkspace.tsx',
    'src/components/northbarn/JarvisSideSnapDock.tsx',
    'src/components/northbarn/AgentManualModal.tsx',
    'src/components/AiXRayDrawer.tsx',
    'src/components/CloudGpuDrawer.tsx',
    'src/components/EngineDock.tsx',
    'src/components/StudioDock.tsx',
    'src/components/WorldDock.tsx',
  ];
  for (const rel of migratedTablistFiles) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.match(src, /<TabList\b/, `${rel} must use shared <TabList>`);
    assert.match(src, /<TabPanel\b/, `${rel} must use shared <TabPanel>`);
    assert.doesNotMatch(
      src,
      /role="tablist"/,
      `${rel} must not use raw role="tablist" divs`
    );
  }
});

test('SkipLink renders visually hidden at rest and reveals on focus-visible targeting main landmark', () => {
  const studioSkipHtml = renderToStaticMarkup(
    React.createElement(SkipLink, { targetId: 'studio-main' })
  );
  assert.match(studioSkipHtml, /<a[^>]*href="#studio-main"/);
  assert.match(studioSkipHtml, /\bsr-only\b/);
  assert.match(studioSkipHtml, /focus-visible:not-sr-only/);
  assert.match(studioSkipHtml, /Skip to main content/);
  assert.doesNotMatch(studioSkipHtml, /\boutline-none\b/);

  const loomSkipHtml = renderToStaticMarkup(
    React.createElement(SkipLink, { targetId: 'loom-main' })
  );
  assert.match(loomSkipHtml, /<a[^>]*href="#loom-main"/);
});

test('StudioPageShell renders semantic main#studio-main landmark with visible h1 header strip', () => {
  const shellHtml = renderToStaticMarkup(
    React.createElement(
      StudioPageShell,
      {
        studioName: 'Music & Video Studio',
        projectTitle: 'Where Starlight Falls',
        activeStage: 1,
        totalStages: 7,
        stageTitle: 'World, 12-Beat Story, Song & Art Style',
      },
      React.createElement('h2', null, 'Stage 1')
    )
  );
  assert.match(shellHtml, /<main[^>]*id="studio-main"[^>]*tabindex="-1"/);
  assert.match(shellHtml, /<h1[^>]*>Music &amp; Video Studio — Where Starlight Falls<\/h1>/);
  assert.match(shellHtml, /Stage 1 of 7 · World, 12-Beat Story, Song &amp; Art Style/);
  assert.match(shellHtml, /<h2>Stage 1<\/h2>/);
});

test('formatStudioDocumentTitle produces descriptive per-mode and per-stage titles', () => {
  assert.equal(
    formatStudioDocumentTitle({ workspace: 'hub', activeRoute: 'hub' }),
    'Unified Studio Hub — North Barn Studio'
  );
  assert.equal(
    formatStudioDocumentTitle({
      workspace: 'hub',
      activeRoute: 'film',
      projectTitle: 'Where Starlight Falls',
      activeStage: 3,
      totalStages: 7,
    }),
    'Music & Video Studio — Where Starlight Falls (Stage 3 of 7) | North Barn Studio'
  );
  assert.equal(
    formatStudioDocumentTitle({
      workspace: 'asset',
      activeRoute: 'hub',
      assetName: 'Twilight Ranger',
    }),
    'Twilight Ranger — 3D Sculpt & Rig | North Barn Studio'
  );
  assert.equal(
    formatStudioDocumentTitle({
      workspace: 'world',
      activeRoute: 'hub',
      worldTitle: 'Starlight Clearing',
    }),
    'Starlight Clearing — 3D Cinema Stage | North Barn Studio'
  );
  assert.equal(
    formatStudioDocumentTitle({
      workspace: 'engine',
      activeRoute: 'hub',
      engineName: 'Starfighter Canyon Run',
      engineMode: 'ecs',
    }),
    'Starfighter Canyon Run — ECS 3D Engine | North Barn Studio'
  );
  assert.equal(
    formatStudioDocumentTitle({
      workspace: 'engine',
      activeRoute: 'hub',
      engineName: 'Home Barn Hockey League',
      engineMode: 'hbhl',
    }),
    'Home Barn Hockey League — 60Hz Game Engine | North Barn Studio'
  );
});

test('Responsive layout primitives and clampFloatPosition prevent overflow and off-screen drag on 320px viewports', () => {
  const shellHtml = renderToStaticMarkup(
    React.createElement(
      ResponsiveAppShell,
      { lockDesktopHeight: true },
      React.createElement(ResponsiveTopBar, null, 'Top'),
      React.createElement(
        ViewportOverlayFrame,
        { 'aria-label': 'Sample Overlay' },
        'Overlay'
      )
    )
  );
  assert.match(shellHtml, /min-h-screen/);
  assert.match(shellHtml, /min-h-dvh/);
  assert.match(shellHtml, /overflow-x-clip/);
  assert.match(shellHtml, /md:h-dvh/);
  assert.match(shellHtml, /<header[^>]*min-h-14[^>]*flex-wrap/);
  assert.match(shellHtml, /<aside[^>]*max-w-full[^>]*max-h-\[calc\(100dvh-2rem\)\]/);

  // Narrow 320x480 viewport drag clamping: x and y must never go negative or push header off-screen
  const narrowNeg = clampFloatPosition(-120, -50, 320, 480, 420);
  assert.ok(narrowNeg.x >= 0, `Expected non-negative x, got ${narrowNeg.x}`);
  assert.ok(narrowNeg.y >= 0, `Expected non-negative y, got ${narrowNeg.y}`);

  const narrowFar = clampFloatPosition(900, 900, 320, 480, 420);
  assert.ok(narrowFar.x >= 0 && narrowFar.x <= 320, `Expected clamped x, got ${narrowFar.x}`);
  assert.ok(narrowFar.y >= 0 && narrowFar.y <= 480 - 160, `Expected header visible y, got ${narrowFar.y}`);
});

test('NorthBarnTopBar hub action group and ContinuityVaultInspectorModal header actions allow 320px flex-wrap reflow', () => {
  const noop = () => {};
  const hubTopBarHtml = renderToStaticMarkup(
    React.createElement(NorthBarnTopBar, {
      activeRoute: 'hub',
      activeRoom: null,
      onNavigateRoute: noop,
      onSelectStage: noop,
      onApproveCurrentStage: noop,
      onToggleGuide: noop,
      snapDockOpen: false,
      snapDockTab: 'jarvis',
      onToggleSnapTab: noop,
      hubJarvisOpen: false,
      onToggleHubJarvis: noop,
      onOpenHistoryModal: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      driveConnected: false,
      onOpenSqliteInspector: noop,
      onOpenRunpodGpu: noop,
      onOpenAgentManual: noop,
      onToggleTheme: noop,
      onGoogleSignIn: noop,
    })
  );

  const hubActionGroupClass = hubTopBarHtml.match(
    /<div class="([^"]+)">\s*<button[^>]*title="Inspect Built-in Node 22 SQLite/
  )?.[1];
  assert.ok(
    hubActionGroupClass,
    'NorthBarnTopBar hub mode must render the right-side horizontal action container'
  );
  assert.match(hubActionGroupClass, /\bflex-wrap\b/);
  assert.match(hubActionGroupClass, /\bmin-w-0\b/);
  assert.match(hubActionGroupClass, /\bmax-w-full\b/);
  assert.doesNotMatch(
    hubActionGroupClass,
    /\bshrink-0\b/,
    'NorthBarnTopBar hub action group must not set shrink-0 so controls wrap at 320px'
  );

  const initialState = createInitialNorthBarnMultiStudioState();
  const sampleEntity = initialState.studios.film.vaultEntities[0];
  assert.ok(sampleEntity, 'Sample film vault entity must exist in initial state');

  const modalHtml = renderToStaticMarkup(
    React.createElement(ContinuityVaultInspectorModal, {
      entity: sampleEntity,
      onClose: noop,
      onTogglePin: noop,
      onOpenInStudio: noop,
    })
  );

  assert.doesNotMatch(
    modalHtml,
    /<header\b/i,
    'ContinuityVaultInspectorModal must not render a <header> landmark inside role="dialog"'
  );
  const modalHeaderClass = modalHtml.match(
    /<div class="([^"]*border-b border-\[var\(--border-divider\)\][^"]*)">\s*<div class="min-w-0 space-y-1">/
  )?.[1];
  assert.ok(
    modalHeaderClass,
    'ContinuityVaultInspectorModal must render its non-landmark header container'
  );
  assert.match(
    modalHeaderClass,
    /\bshrink-0\b/,
    'ContinuityVaultInspectorModal vertical header container must keep shrink-0 inside flex-col frame'
  );

  const modalActionGroupClass = modalHtml.match(
    /<div class="([^"]+)">\s*<button[^>]*aria-pressed="(?:true|false)"[^>]*aria-label="Lock to World Bible"[^>]*>Lock to World Bible(?: ✓)?<\/button>/
  )?.[1];
  assert.ok(
    modalActionGroupClass,
    'ContinuityVaultInspectorModal must render its header horizontal action group with state-invariant Lock to World Bible toggle'
  );
  assert.match(modalActionGroupClass, /\bflex-wrap\b/);
  assert.match(modalActionGroupClass, /\bmin-w-0\b/);
  assert.match(modalActionGroupClass, /\bmax-w-full\b/);
  assert.doesNotMatch(
    modalActionGroupClass,
    /\bshrink-0\b/,
    'ContinuityVaultInspectorModal header action group must not set shrink-0 so controls wrap at 320px'
  );
  assert.match(
    modalHtml,
    /focus-visible:outline-\[var\(--color-accent-sky\)\]/,
    'ContinuityVaultInspectorModal controls must use dual-theme --color-accent-sky focus ring'
  );
  assert.match(modalHtml, /Open in Music &amp; Video Studio →/);
  assert.match(modalHtml, />Close<\/button>/);

  // Studio-mode NorthBarnTopBar: state-invariant Stage Guide toggle, WCAG 2.5.3 SQLite compact label in aria-label, semantic danger dot, and dual-theme focus ring
  const studioTopBarHtml = renderToStaticMarkup(
    React.createElement(NorthBarnTopBar, {
      activeRoute: 'film',
      activeRoom: initialState.studios.film,
      onNavigateRoute: noop,
      onSelectStage: noop,
      onApproveCurrentStage: noop,
      onToggleGuide: noop,
      snapDockOpen: false,
      snapDockTab: 'jarvis',
      onToggleSnapTab: noop,
      hubJarvisOpen: false,
      onToggleHubJarvis: noop,
      onOpenHistoryModal: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      driveConnected: false,
      sqliteSaveError: 'disk full',
      readOnlyMode: true,
      onOpenSqliteInspector: noop,
      onToggleTheme: noop,
      onGoogleSignIn: noop,
    })
  );
  assert.match(
    studioTopBarHtml,
    /aria-pressed="true"[^>]*aria-label="Stage Guide"[^>]*>Stage Guide ✓<\/button>/
  );
  assert.match(
    studioTopBarHtml,
    /aria-label="Save Failed — SQLite WAL · Save Failed \(Open SQLite Sync Inspector\)"/
  );
  assert.match(studioTopBarHtml, /bg-\[var\(--color-status-danger\)\]/);
  assert.doesNotMatch(studioTopBarHtml, /\bbg-red-400\b/);
  assert.match(
    studioTopBarHtml,
    /focus-visible:outline-\[var\(--color-accent-sky\)\]/
  );
  const historyBtnMatch = studioTopBarHtml.match(
    /<button\b[^>]*class="([^"]*)"[^>]*>History<\/button>/
  );
  assert.ok(historyBtnMatch, 'Studio-mode NorthBarnTopBar must render a History button');
  const historyBtnTokens = new Set(historyBtnMatch[1].split(/\s+/).filter(Boolean));
  assert.equal(
    historyBtnTokens.has('hidden'),
    false,
    'History button must not use hidden so it remains reachable below 1536px (WCAG 1.4.10)'
  );
  assert.equal(
    historyBtnTokens.has('2xl:inline-flex'),
    false,
    'History button must not gate visibility on 2xl:inline-flex'
  );
  assert.equal(
    historyBtnTokens.has('inline-flex'),
    true,
    'History button must use inline-flex at all viewport widths'
  );
  assert.equal(
    historyBtnTokens.has('whitespace-nowrap'),
    true,
    'History button must keep whitespace-nowrap so its label stays on a single line'
  );
  assert.equal(
    historyBtnTokens.has('min-h-[44px]'),
    true,
    'History button must preserve 44px minimum target height'
  );
  assert.equal(
    historyBtnTokens.has('px-2.5'),
    true,
    'History button must preserve px-2.5 horizontal padding'
  );
  assert.match(
    studioTopBarHtml,
    /<div class="[^"]*\bflex-wrap\b[^"]*">[\s\S]*?<button\b[^>]*>History<\/button>/,
    'History button must stay inside a flex-wrap action group for 320px reflow'
  );
});

test('index.html and src/index.css enforce reflow and prefers-reduced-motion rules', () => {
  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.doesNotMatch(
    indexHtml,
    /<body[^>]*overflow-hidden/,
    'index.html body must not lock overflow-hidden'
  );

  const indexCss = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  const rmMatch = indexCss.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(rmMatch, 'src/index.css must include @media (prefers-reduced-motion: reduce)');
  assert.match(rmMatch[1], /animation-duration:\s*0\.01ms\s*!important/);
  assert.match(rmMatch[1], /transition-duration:\s*0\.01ms\s*!important/);
  assert.match(rmMatch[1], /animation-iteration-count:\s*1\s*!important/);
  assert.match(rmMatch[1], /scroll-behavior:\s*auto\s*!important/);
  assert.match(rmMatch[1], /studio-slider::-webkit-slider-thumb:hover/);
  assert.match(rmMatch[1], /transform:\s*none/);
});

test('UnifiedHubLanding and src/index.css reserve bottom scroll clearance above the fixed Jarvis bar', () => {
  const indexCss = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  assert.match(
    indexCss,
    /--hub-bottom-overlay-clearance:\s*7rem\s*;/,
    'src/index.css must define --hub-bottom-overlay-clearance: 7rem in :root'
  );
  assert.match(
    indexCss,
    /html\s*\{[^}]*scroll-padding-bottom:\s*var\(--hub-bottom-overlay-clearance\)\s*;/,
    'src/index.css must apply scroll-padding-bottom: var(--hub-bottom-overlay-clearance) on html'
  );
  assert.match(
    indexCss,
    /#studio-main\s+:is\(a,\s*button,\s*input,\s*select,\s*textarea,\s*summary,\s*\[tabindex\]\)\s*\{[^}]*scroll-margin-bottom:\s*var\(--hub-bottom-overlay-clearance\)\s*;/,
    'src/index.css must apply scroll-margin-bottom: var(--hub-bottom-overlay-clearance) on focusable controls in #studio-main'
  );

  const noop = () => {};
  const hubHtml = renderToStaticMarkup(
    React.createElement(UnifiedHubLanding, {
      state: createInitialNorthBarnMultiStudioState(),
      driveConnected: false,
      driveUserEmail: null,
      driveAuthBusy: false,
      driveScanBusy: false,
      driveError: null,
      driveScan: null,
      driveSearchResults: null,
      sqliteSyncedCount: 0,
      hubJarvisBusy: false,
      onOpenStudio: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      onGoogleSignIn: noop,
      onGoogleSignOut: noop,
      onScanDrive: noop,
      onSearchDrive: noop,
      onImportDriveToStudio: noop,
      onAddPermanentNote: noop,
      onDeletePermanentNote: noop,
      onCreateOrAutoProduceProject: noop,
      onToggleStageMagicArm: () => null,
      onChangeGameRuleFence: noop,
      onMarkOsProofDone: noop,
      onBounceOsProof: noop,
      onTestTaskGuardSpoofBlock: noop,
      onToggleHubJarvis: noop,
      onSendHubJarvisMessage: noop,
      onStopHubJarvis: noop,
    })
  );

  assert.match(
    hubHtml,
    /<div[^>]*class="[^"]*\boverflow-y-auto\b[^"]*\bscroll-pb-28\b[^"]*"/,
    'UnifiedHubLanding scroll container must include scroll-pb-28'
  );
  assert.match(
    hubHtml,
    /<main[^>]*id="studio-main"[^>]*class="[^"]*\bpb-28\b[^"]*"/,
    'UnifiedHubLanding main#studio-main must preserve pb-28 bottom padding'
  );
});

function extractSliderInnerHtml(html: string): string {
  const startMatch = /<div\b[^>]*role="slider"[^>]*>/.exec(html);
  assert.ok(startMatch, 'Expected role="slider" element in markup');
  const startIdx = startMatch.index + startMatch[0].length;
  let depth = 1;
  let idx = startIdx;
  const tagRe = /<\/?div\b[^>]*>/g;
  tagRe.lastIndex = startIdx;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    if (m[0].startsWith('</div')) {
      depth -= 1;
      if (depth === 0) {
        return html.slice(startIdx, m.index);
      }
    } else if (!m[0].endsWith('/>')) {
      depth += 1;
    }
    idx = tagRe.lastIndex;
  }
  return html.slice(startIdx, idx);
}

test('Accessible2DPad keyboard helper supports Arrow, Shift fine step, Home, End, PageUp, PageDown, and commit', () => {
  const baseOpts = {
    value: [0, 0] as [number, number],
    xRange: [-1, 1] as [number, number],
    yRange: [-1, 1] as [number, number],
    step: 0.1,
    fineStep: 0.02,
    largeStep: 0.25,
    invertY: true,
    precision: 2,
    hasCommit: true,
  };

  assert.deepEqual(
    resolveAccessible2DPadKey('ArrowRight', false, baseOpts).nextValue,
    [0.1, 0]
  );
  assert.deepEqual(
    resolveAccessible2DPadKey('ArrowLeft', true, baseOpts).nextValue,
    [-0.02, 0]
  );
  assert.deepEqual(
    resolveAccessible2DPadKey('ArrowUp', false, baseOpts).nextValue,
    [0, 0.1]
  );
  assert.deepEqual(
    resolveAccessible2DPadKey('ArrowDown', false, baseOpts).nextValue,
    [0, -0.1]
  );
  assert.deepEqual(
    resolveAccessible2DPadKey('PageUp', false, baseOpts).nextValue,
    [0, 0.25]
  );
  assert.deepEqual(
    resolveAccessible2DPadKey('PageDown', false, baseOpts).nextValue,
    [0, -0.25]
  );
  assert.deepEqual(
    resolveAccessible2DPadKey('Home', false, baseOpts).nextValue,
    [-1, 0]
  );
  assert.deepEqual(
    resolveAccessible2DPadKey('End', false, baseOpts).nextValue,
    [1, 0]
  );
  assert.equal(resolveAccessible2DPadKey('Enter', false, baseOpts).committed, true);
  assert.equal(resolveAccessible2DPadKey(' ', false, baseOpts).committed, true);

  // Screen-space (invertY: false) moves Y toward min on ArrowUp
  assert.deepEqual(
    resolveAccessible2DPadKey('ArrowUp', false, {
      ...baseOpts,
      value: [0.5, 0.5],
      xRange: [0.05, 0.92],
      yRange: [0.08, 0.9],
      invertY: false,
    }).nextValue,
    [0.5, 0.4]
  );
});

test('Accessible2DPad, LatentManifoldPad, and LatentWorldPad expose valid ARIA slider attributes with zero nested buttons', () => {
  const padHtml = renderToStaticMarkup(
    React.createElement(
      Accessible2DPad,
      {
        groupLabel: 'Test 2D Pad',
        padLabel: 'Test 2D Pad Surface',
        value: [0.24, -0.12],
        onChange: () => {},
        onCommit: () => {},
        defaultCoordinatesExpanded: true,
        presets: [
          { id: 'a', label: 'Alpha', coords: [0.5, 0.5], active: true },
          { id: 'b', label: 'Beta', coords: [-0.5, -0.5] },
        ],
      },
      React.createElement('div', { 'aria-hidden': 'true' }, 'Crosshair')
    )
  );
  assert.match(padHtml, /role="group"/);
  assert.match(padHtml, /role="slider"/);
  assert.match(padHtml, /aria-valuemin="-1"/);
  assert.match(padHtml, /aria-valuemax="1"/);
  assert.match(padHtml, /aria-valuenow="0\.24"/);
  assert.match(padHtml, /aria-valuetext="X 0\.24, Y -0\.12"/);
  assert.match(padHtml, /aria-live="polite"/);
  assert.match(padHtml, /type="number"/);
  assert.match(padHtml, /aria-label="Decrease X"/);
  assert.match(padHtml, /aria-label="Increase Y"/);
  assert.match(padHtml, /min-w-\[44px\] min-h-\[44px\]/);
  assert.doesNotMatch(extractSliderInnerHtml(padHtml), /<button\b/i);

  const padSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/a11y/Accessible2DPad.tsx'),
    'utf8'
  );
  assert.match(padSrc, /onPointerCancel=\{handlePointerCancel\}/);
  assert.match(padSrc, /onLostPointerCapture=\{handleLostPointerCapture\}/);

  const manifoldHtml = renderToStaticMarkup(
    React.createElement(LatentManifoldPad, {
      coords: [0.24, -0.12],
      onChange: () => {},
      blendSummary: 'Dragon 60% / Mech 40%',
      isDark: true,
    })
  );
  assert.match(manifoldHtml, /role="slider"/);
  assert.match(manifoldHtml, /aria-valuenow="0\.24"/);
  assert.match(manifoldHtml, /aria-valuemin="-1"/);
  assert.match(manifoldHtml, /aria-valuemax="1"/);
  assert.match(manifoldHtml, /aria-label="Snap latent space to /);
  assert.doesNotMatch(
    extractSliderInnerHtml(manifoldHtml),
    /<button\b/i,
    'LatentManifoldPad must not nest focusable buttons inside role="slider"'
  );

  const worldHtml = renderToStaticMarkup(
    React.createElement(LatentWorldPad, {
      coords: [-0.3, 0.4],
      onChange: () => {},
      blendSummary: 'Emerald Canyon 70%',
      isDark: true,
    })
  );
  assert.match(worldHtml, /role="slider"/);
  assert.match(worldHtml, /aria-valuenow="-0\.3"/);
  assert.match(worldHtml, /aria-valuemin="-1"/);
  assert.match(worldHtml, /aria-valuemax="1"/);
  assert.match(worldHtml, /aria-label="Snap world manifold to /);
  assert.doesNotMatch(
    extractSliderInnerHtml(worldHtml),
    /<button\b/i,
    'LatentWorldPad must not nest focusable buttons inside role="slider"'
  );
});

test('KeyboardResizableSplitter and nudgeFloatPosition support keyboard/single-pointer resize and floating dock nudging', () => {
  assert.equal(
    resolveSplitterKey('ArrowLeft', false, {
      value: 340,
      min: 300,
      max: 560,
      step: 20,
      growDirection: 'left',
    }).nextValue,
    360
  );
  assert.equal(
    resolveSplitterKey('ArrowRight', false, {
      value: 340,
      min: 300,
      max: 560,
      step: 20,
      growDirection: 'left',
    }).nextValue,
    320
  );
  assert.equal(
    resolveSplitterKey('Home', false, {
      value: 340,
      min: 300,
      max: 560,
      step: 20,
    }).nextValue,
    300
  );
  assert.equal(
    resolveSplitterKey('End', false, {
      value: 340,
      min: 300,
      max: 560,
      step: 20,
    }).nextValue,
    560
  );

  const splitterHtml = renderToStaticMarkup(
    React.createElement(KeyboardResizableSplitter, {
      value: 340,
      min: 300,
      max: 560,
      step: 20,
      label: 'Resize Jarvis Side Snap Dock',
      onChange: () => {},
    })
  );
  assert.match(splitterHtml, /role="separator"/);
  assert.match(splitterHtml, /aria-orientation="vertical"/);
  assert.match(splitterHtml, /aria-valuenow="340"/);
  assert.match(splitterHtml, /aria-valuemin="300"/);
  assert.match(splitterHtml, /aria-valuemax="560"/);
  assert.match(splitterHtml, /aria-label="Decrease dock width"/);
  assert.match(splitterHtml, /aria-label="Increase dock width"/);
  assert.match(splitterHtml, /w-11 min-w-\[44px\] min-h-\[44px\]/);
  assert.doesNotMatch(splitterHtml, /\bw-5 h-5\b/);

  const nudgedRight = nudgeFloatPosition({ x: 100, y: 100 }, 'right', 40, 1280, 800, 380);
  assert.deepEqual(nudgedRight, { x: 140, y: 100 });
  const nudgedUp = nudgeFloatPosition({ x: 100, y: 20 }, 'up', 40, 1280, 800, 380);
  assert.deepEqual(nudgedUp, { x: 100, y: 8 });
});

test('useKeyboardShortcuts helpers enforce single-key, alt-shift, and off modes with localStorage persistence', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  assert.equal(readStoredShortcutMode(mockStorage), 'single-key');
  writeStoredShortcutMode('alt-shift', mockStorage);
  assert.equal(store.get(KEYBOARD_SHORTCUT_MODE_STORAGE_KEY), 'alt-shift');
  assert.equal(readStoredShortcutMode(mockStorage), 'alt-shift');
  writeStoredShortcutMode('off', mockStorage);
  assert.equal(readStoredShortcutMode(mockStorage), 'off');

  assert.equal(matchesShortcutKey({ key: 'h', code: 'KeyH' }, 'h', 'single-key'), true);
  assert.equal(matchesShortcutKey({ key: 'h', code: 'KeyH', ctrlKey: true }, 'h', 'single-key'), false);
  assert.equal(matchesShortcutKey({ key: 'h', code: 'KeyH' }, 'h', 'alt-shift'), false);
  assert.equal(
    matchesShortcutKey({ key: 'H', code: 'KeyH', altKey: true, shiftKey: true }, 'h', 'alt-shift'),
    true
  );
  assert.equal(matchesShortcutKey({ key: 'h', code: 'KeyH' }, 'h', 'off'), false);
  assert.equal(
    matchesShortcutKey({ key: 'H', code: 'KeyH', altKey: true, shiftKey: true }, 'h', 'off'),
    false
  );

  assert.equal(formatShortcutBinding('h', 'single-key'), 'H');
  assert.equal(formatShortcutBinding('h', 'alt-shift'), 'Alt+Shift+H');
  assert.equal(formatShortcutBinding('h', 'off'), 'Off');

  assert.equal(isEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget), true);
  assert.equal(isEditableTarget({ tagName: 'BUTTON' } as unknown as EventTarget), false);
  assert.equal(isInteractiveControlTarget({ tagName: 'BUTTON' } as unknown as EventTarget), true);
  assert.equal(
    isInteractiveControlTarget({
      tagName: 'DIV',
      getAttribute: (n: string) => (n === 'role' ? 'slider' : null),
    } as unknown as EventTarget),
    true
  );
  assert.equal(
    isInteractiveControlTarget({
      tagName: 'SPAN',
      closest: (sel: string) =>
        sel.includes('[role="separator"]') && sel.includes('[role="radio"]')
          ? ({} as Element)
          : null,
    } as unknown as EventTarget),
    true
  );

  const topBarHtml = renderToStaticMarkup(
    React.createElement(TopBar, {
      workspace: 'world',
      onSelectWorkspace: () => {},
      assetTab: 'synthesize',
      onSelectAssetTab: () => {},
      worldTab: 'director',
      onSelectWorldTab: () => {},
      engineTab: 'play',
      onSelectEngineTab: () => {},
      onOpenExport: () => {},
      cloudGpuOpen: false,
      onToggleCloudGpu: () => {},
      xrayOpen: false,
      xrayPaired: true,
      xrayDriving: false,
      onToggleXRay: () => {},
      isDarkTheme: true,
    })
  );
  assert.match(topBarHtml, /aria-controls="shortcuts-popover"/);
  assert.match(topBarHtml, /aria-haspopup="dialog"/);
  assert.match(topBarHtml, /Shortcuts/);
  assert.match(topBarHtml, /min-h-\[44px\] min-w-\[44px\]/);
  assert.doesNotMatch(topBarHtml, /\bmin-h-9\b/);

  const topBarSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TopBar.tsx'),
    'utf8'
  );
  assert.match(
    topBarSrc,
    /isDarkTheme\s*\?\s*'text-amber-400'\s*:\s*'text-amber-700'/,
    'TopBar light theme must use WCAG AA text-amber-700 when shortcuts are Off'
  );
  assert.match(
    topBarSrc,
    /tabIndex=\{checked \? 0 : -1\}/,
    'TopBar radiogroup must enforce roving tabIndex'
  );
  assert.match(
    topBarSrc,
    /shortcutRadioRefs\.current\[nextIdx\]\?\.focus\(\)/,
    'TopBar radiogroup arrow/Home/End navigation must move DOM focus'
  );
});

test('FilmStudioWorkspace Stage 3 Accessible2DPad maps full-frame pointer coordinates and 44px controls', () => {
  const filmSrc = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'src/components/northbarn/FilmStudioWorkspace.tsx'
    ),
    'utf8'
  );
  assert.match(
    filmSrc,
    /clientToCoords=\{\(rect,\s*clientX,\s*clientY\)\s*=>\s*\[\s*\(clientX\s*-\s*rect\.left\)\s*\/\s*rect\.width,\s*\(clientY\s*-\s*rect\.top\)\s*\/\s*rect\.height,?\s*\]\}/,
    'Stage 3 Accessible2DPad must map clicks in full-frame [0,1] space before clamping to safe bounds'
  );

  const jarvisDockSrc = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'src/components/northbarn/JarvisSideSnapDock.tsx'
    ),
    'utf8'
  );
  assert.doesNotMatch(
    jarvisDockSrc,
    /Move floating dock[\s\S]{0,600}\bh-7\b/,
    'Floating dock nudge buttons must meet >= 44x44px target floor'
  );
});

test('PhysicsEngineViewport and EcsGraphViewport HUD buttons are >=44px, keyboard reachable, and guard editable/interactive keys', () => {
  const physicsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PhysicsEngineViewport.tsx'),
    'utf8'
  );
  assert.match(physicsSrc, /role="toolbar"/);
  assert.match(physicsSrc, /isEditableTarget/);
  assert.match(physicsSrc, /isInteractiveControlTarget/);
  assert.match(physicsSrc, /isWidgetNavOrActivateKey/);
  const physicsToolbar = physicsSrc.slice(physicsSrc.indexOf('role="toolbar"'));
  assert.match(physicsToolbar.slice(0, 3500), /w-11 h-11 min-w-\[44px\] min-h-\[44px\]/);
  assert.doesNotMatch(
    physicsToolbar.slice(0, 3500),
    /tabIndex=\{-1\}|e\.currentTarget\.blur\(\)|\bw-9 h-9\b/
  );

  const ecsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/EcsGraphViewport.tsx'),
    'utf8'
  );
  assert.match(ecsSrc, /role="toolbar"/);
  assert.match(ecsSrc, /isEditableTarget/);
  assert.match(ecsSrc, /isInteractiveControlTarget/);
  assert.match(ecsSrc, /isWidgetNavOrActivateKey/);
  const ecsToolbar = ecsSrc.slice(ecsSrc.indexOf('role="toolbar"'));
  assert.match(ecsToolbar.slice(0, 3000), /w-11 h-11 min-w-\[44px\] min-h-\[44px\]/);
  assert.doesNotMatch(
    ecsToolbar.slice(0, 3000),
    /tabIndex=\{-1\}|e\.currentTarget\.blur\(\)|\bw-9 h-9\b/
  );
});

test('ModalDialog enforces accessible name, dialog semantics, fixed/absolute overlays, and canClose gating', () => {
  // Compile-time accessible name union contract check (never executed)
  const _assertTypeContract = () => {
    // @ts-expect-error ModalDialog requires either ariaLabelledBy or ariaLabel
    const missingName: ModalDialogProps = {
      open: true,
      onClose: () => {},
      children: null,
    };
    // @ts-expect-error ModalDialog forbids passing both ariaLabelledBy and ariaLabel
    const bothNames: ModalDialogProps = {
      open: true,
      onClose: () => {},
      ariaLabelledBy: 'title-id',
      ariaLabel: 'Title',
      children: null,
    };
    return [missingName, bothNames];
  };
  assert.equal(typeof _assertTypeContract, 'function');

  // Closed modal renders nothing
  const closedHtml = renderToStaticMarkup(
    React.createElement(
      ModalDialog,
      {
        open: false,
        onClose: () => {},
        ariaLabel: 'Hidden Dialog',
      },
      React.createElement('p', null, 'Hidden')
    )
  );
  assert.equal(closedHtml, '');

  // Open modal with ariaLabelledBy and fixed backdrop
  const labelledByHtml = renderToStaticMarkup(
    React.createElement(
      ModalDialog,
      {
        open: true,
        onClose: () => {},
        ariaLabelledBy: 'sample-dialog-title',
        backdropClassName: 'fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4',
        panelClassName: 'max-w-lg w-full rounded-2xl p-6',
      },
      React.createElement('h2', { id: 'sample-dialog-title' }, 'Sample Title')
    )
  );
  assert.match(labelledByHtml, /class="fixed inset-0 z-50 bg-black\/80/);
  const labelledByDialogTag = labelledByHtml.match(/<div\b[^>]*role="dialog"[^>]*>/)?.[0] ?? '';
  assert.match(labelledByDialogTag, /\brole="dialog"/);
  assert.match(labelledByDialogTag, /\baria-modal="true"/);
  assert.match(labelledByDialogTag, /\baria-labelledby="sample-dialog-title"/);
  assert.doesNotMatch(labelledByDialogTag, /\baria-label=/);
  assert.match(labelledByDialogTag, /\btabindex="-1"/i);
  assert.match(labelledByDialogTag, /max-w-lg w-full rounded-2xl p-6/);

  // Open modal with ariaLabel and absolute viewport-scoped backdrop
  const labelledHtml = renderToStaticMarkup(
    React.createElement(
      ModalDialog,
      {
        open: true,
        onClose: () => {},
        ariaLabel: 'Game Paused',
        backdropClassName: 'absolute inset-0 z-20 flex items-center justify-center bg-slate-950/65 p-4',
        panelClassName: 'w-full max-w-sm rounded-xl p-6',
      },
      React.createElement('button', { type: 'button' }, 'Resume')
    )
  );
  assert.match(labelledHtml, /class="absolute inset-0 z-20 flex items-center justify-center/);
  const labelledDialogTag = labelledHtml.match(/<div\b[^>]*role="dialog"[^>]*>/)?.[0] ?? '';
  assert.match(labelledDialogTag, /\brole="dialog"/);
  assert.match(labelledDialogTag, /\baria-modal="true"/);
  assert.match(labelledDialogTag, /\baria-label="Game Paused"/);
  assert.doesNotMatch(labelledDialogTag, /\baria-labelledby=/);
  assert.match(labelledDialogTag, /\btabindex="-1"/i);

  // Backdrop click gating respects canClose, ignores clicks inside panel, and blocks drag-out releases
  const backdropNode = { id: 'backdrop' };
  const panelNode = { id: 'panel' };
  assert.equal(shouldDismissModalOnBackdropClick(true, backdropNode, backdropNode), true);
  assert.equal(shouldDismissModalOnBackdropClick(false, backdropNode, backdropNode), false);
  assert.equal(shouldDismissModalOnBackdropClick(true, panelNode, backdropNode), false);
  assert.equal(shouldDismissModalOnBackdropClick(true, backdropNode, backdropNode, false), false);
  assert.equal(shouldDismissModalOnBackdropClick(true, backdropNode, backdropNode, true), true);

  const modalDialogSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/ModalDialog.tsx'),
    'utf8'
  );
  assert.match(
    modalDialogSrc,
    /pointerDownOnBackdropRef/,
    'ModalDialog.tsx must track pointerDownOnBackdropRef to guard against drag-out accidental dismissal'
  );
  assert.match(modalDialogSrc, /onPointerDown=/);
  assert.match(modalDialogSrc, /onMouseDown=/);

  // Escape dismissal respects canClose via useDialogA11y's handleDialogKeyDown
  let closedCount = 0;
  const fakeContainer = {
    focus() {},
    contains() {
      return true;
    },
    querySelectorAll() {
      return [];
    },
  };
  assert.equal(
    handleDialogKeyDown(
      { key: 'Escape', preventDefault() {}, stopPropagation() {} },
      {
        container: fakeContainer,
        activeElement: fakeContainer,
        canClose: false,
        onClose: () => {
          closedCount += 1;
        },
      }
    ),
    false
  );
  assert.equal(closedCount, 0);

  assert.equal(
    handleDialogKeyDown(
      { key: 'Escape', preventDefault() {}, stopPropagation() {} },
      {
        container: fakeContainer,
        activeElement: fakeContainer,
        canClose: true,
        onClose: () => {
          closedCount += 1;
        },
      }
    ),
    true
  );
  assert.equal(closedCount, 1);
});

test('StatusRegion collapseWhenEmpty keeps empty live regions mounted with !m-0 and without display:none or hidden', () => {
  assert.equal(isStatusRegionContentEmpty(null), true);
  assert.equal(isStatusRegionContentEmpty(undefined), true);
  assert.equal(isStatusRegionContentEmpty(false), true);
  assert.equal(isStatusRegionContentEmpty('   '), true);
  assert.equal(isStatusRegionContentEmpty([null, false, '']), true);
  assert.equal(isStatusRegionContentEmpty('Saved'), false);

  const collapsedAlert = renderToStaticMarkup(
    React.createElement(StatusRegion, {
      variant: 'alert',
      collapseWhenEmpty: true,
    })
  );
  assert.match(collapsedAlert, /role="alert"/);
  assert.match(collapsedAlert, /aria-live="assertive"/);
  assert.match(collapsedAlert, /aria-atomic="true"/);
  assert.match(collapsedAlert, /class="(?:[^"]*\s)?!m-0(?:\s[^"]*)?"/);
  assert.doesNotMatch(collapsedAlert, /display\s*:\s*none/i);
  assert.doesNotMatch(collapsedAlert, /\bhidden\b/i);

  const populatedAlert = renderToStaticMarkup(
    React.createElement(
      StatusRegion,
      { variant: 'alert', collapseWhenEmpty: true },
      React.createElement('p', null, 'SQLite write failed')
    )
  );
  assert.match(populatedAlert, /role="alert"/);
  assert.doesNotMatch(populatedAlert, /!m-0/);
  assert.ok(populatedAlert.includes('SQLite write failed'));
});

test('FormField binds deterministic label/hint/error IDs, pre-mounts alert StatusRegion, and omits aria-describedby when empty', () => {
  assert.deepEqual(buildFormFieldIds('northbarn-access-token'), {
    inputId: 'northbarn-access-token',
    labelId: 'northbarn-access-token-label',
    hintId: 'northbarn-access-token-hint',
    errorId: 'northbarn-access-token-error',
  });

  assert.deepEqual(
    buildFormFieldAriaProps({
      fieldId: 'demo',
      required: true,
      hasHint: false,
      hasError: false,
    }),
    { id: 'demo', 'aria-required': 'true' }
  );

  assert.deepEqual(
    buildFormFieldAriaProps({
      fieldId: 'demo',
      required: true,
      hasHint: true,
      hasError: true,
    }),
    {
      id: 'demo',
      'aria-required': 'true',
      'aria-invalid': 'true',
      'aria-describedby': 'demo-hint demo-error',
    }
  );

  // Valid state: linked label + pre-mounted alert slot, NO aria-invalid or aria-describedby
  const validHtml = renderToStaticMarkup(
    React.createElement(FormField, {
      id: 'hub-new-title',
      label: 'Project Title',
      required: true,
      error: null,
      children: (controlProps) =>
        React.createElement('input', { ...controlProps, type: 'text' }),
    })
  );
  assert.match(validHtml, /<label[^>]*id="hub-new-title-label"[^>]*for="hub-new-title"/);
  const validInputTag = validHtml.match(/<input\b[^>]*>/)?.[0] ?? '';
  assert.match(validInputTag, /\bid="hub-new-title"/);
  assert.match(validInputTag, /\baria-required="true"/);
  assert.doesNotMatch(validInputTag, /\baria-invalid=/);
  assert.doesNotMatch(validInputTag, /\baria-describedby=/);
  assert.match(
    validHtml,
    /<div[^>]*role="alert"[^>]*aria-live="assertive"[^>]*id="hub-new-title-error"/
  );
  assert.doesNotMatch(validHtml, /display\s*:\s*none/i);
  assert.doesNotMatch(validHtml, /\bhidden\b/i);

  // Invalid state: aria-invalid="true" and aria-describedby pointing to pre-mounted error ID
  const invalidHtml = renderToStaticMarkup(
    React.createElement(FormField, {
      id: 'hub-new-title',
      label: 'Project Title',
      required: true,
      hint: 'Used across all stages',
      error: 'Enter a project title to start or auto-produce.',
      children: (controlProps) =>
        React.createElement('input', { ...controlProps, type: 'text' }),
    })
  );
  const invalidInputTag = invalidHtml.match(/<input\b[^>]*>/)?.[0] ?? '';
  assert.match(invalidInputTag, /\baria-invalid="true"/);
  assert.match(
    invalidInputTag,
    /\baria-describedby="hub-new-title-hint hub-new-title-error"/
  );
  assert.match(invalidHtml, /<p[^>]*id="hub-new-title-hint"[^>]*>Used across all stages<\/p>/);
  assert.ok(invalidHtml.includes('Enter a project title to start or auto-produce.'));
});

test('StudioAuthGate and all 7 migrated North Barn components keep live regions pre-mounted and associate form errors', () => {
  // StudioAuthGate renders a semantic <main> landmark in its initial checking state
  const authCheckingHtml = renderToStaticMarkup(
    React.createElement(StudioAuthGate, null, React.createElement('div', null, 'App'))
  );
  assert.match(authCheckingHtml, /<main[^>]*id="studio-main"/);

  const authGateSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/StudioAuthGate.tsx'),
    'utf8'
  );
  const mainTags = authGateSrc.match(/<main\b/g) ?? [];
  assert.equal(
    mainTags.length,
    1,
    'StudioAuthGate must use a single outer <main> shell so status and alert StatusRegions stay pre-mounted across connection transitions'
  );
  assert.match(authCheckingHtml, /role="status"[^>]*aria-live="polite"/);
  assert.match(authCheckingHtml, /role="alert"[^>]*aria-live="assertive"/);
  assert.match(authGateSrc, /<ToggleButton[\s\S]*?pressed=\{showToken\}/);
  assert.match(
    authGateSrc,
    /aria-label="Show access token"/,
    'StudioAuthGate token ToggleButton must keep a state-invariant aria-label'
  );
  assert.doesNotMatch(authGateSrc, /Hide access token/);
  assert.doesNotMatch(
    authGateSrc,
    /focus-visible:outline-\[#F59E0B\]/,
    'StudioAuthGate must use Dual-Theme --color-accent-sky focus-visible rings'
  );
  assert.match(authGateSrc, /focus-visible:outline-\[var\(--color-accent-sky\)\]/);

  // UnifiedHubLanding pre-mounts alert/status StatusRegions and links #hub-new-title via FormField at rest
  const noop = () => {};
  const hubHtml = renderToStaticMarkup(
    React.createElement(UnifiedHubLanding, {
      state: createInitialNorthBarnMultiStudioState(),
      driveConnected: false,
      driveUserEmail: null,
      driveAuthBusy: false,
      driveScanBusy: false,
      driveError: null,
      driveScan: null,
      driveSearchResults: null,
      sqliteSyncedCount: 0,
      hubJarvisBusy: false,
      onOpenStudio: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      onGoogleSignIn: noop,
      onGoogleSignOut: noop,
      onScanDrive: noop,
      onSearchDrive: noop,
      onImportDriveToStudio: noop,
      onAddPermanentNote: noop,
      onDeletePermanentNote: noop,
      onCreateOrAutoProduceProject: noop,
      onToggleStageMagicArm: () => null,
      onChangeGameRuleFence: noop,
      onMarkOsProofDone: noop,
      onBounceOsProof: noop,
      onTestTaskGuardSpoofBlock: noop,
      onToggleHubJarvis: noop,
      onSendHubJarvisMessage: noop,
      onStopHubJarvis: noop,
    })
  );
  assert.match(hubHtml, /role="alert"[^>]*aria-live="assertive"/);
  assert.match(hubHtml, /role="status"[^>]*aria-live="polite"/);
  assert.match(hubHtml, /<label[^>]*for="hub-new-title"/);
  assert.match(hubHtml, /id="hub-new-title-error"/);
  const hubNewTitleInput = hubHtml.match(/<input\b[^>]*id="hub-new-title"[^>]*>/)?.[0] ?? '';
  assert.match(
    hubNewTitleInput,
    /min-h-\[44px\]/,
    '#hub-new-title must meet DESIGN.md >= 44x44px hit target floor'
  );

  // SqliteSyncInspectorDrawer pre-mounts alert + 3 status live regions (unsaved, read-only, footer feedback) with Dual-Theme tokens
  const asyncNoop = async () => {};
  const sqliteDrawerHtml = renderToStaticMarkup(
    React.createElement(SqliteSyncInspectorDrawer, {
      open: true,
      docked: true,
      onClose: noop,
      sqliteStatus: null,
      sqliteSaveError: null,
      unsavedRoomStudios: [],
      readOnlyMode: false,
      onToggleReadOnlyMode: noop,
      onRefreshStatus: asyncNoop,
      onDismissSaveError: noop,
      onExportSnapshot: noop,
      walLog: [],
      verifiedProofCount: 0,
    })
  );
  assert.equal(
    (sqliteDrawerHtml.match(/role="alert"/g) ?? []).length,
    1,
    'SqliteSyncInspectorDrawer must pre-mount 1 alert StatusRegion'
  );
  assert.equal(
    (sqliteDrawerHtml.match(/role="status"/g) ?? []).length,
    3,
    'SqliteSyncInspectorDrawer must pre-mount 3 status StatusRegions (unsaved drafts, read-only banner, footer feedback)'
  );
  const sqliteDrawerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/SqliteSyncInspectorDrawer.tsx'),
    'utf8'
  );
  assert.doesNotMatch(sqliteDrawerSrc, /\bbg-red-400\b/);
  assert.doesNotMatch(sqliteDrawerSrc, /focus-visible:outline-\[#F59E0B\]/);

  // JarvisSideSnapDock must not nest StatusRegion variant="alert" inside StatusRegion variant="log"
  const jarvisDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/JarvisSideSnapDock.tsx'),
    'utf8'
  );
  const logRegionBlock =
    jarvisDockSrc.match(/<StatusRegion\s+variant="log"[\s\S]*?<\/StatusRegion>/)?.[0] ?? '';
  assert.ok(logRegionBlock.length > 0, 'JarvisSideSnapDock must render variant="log" chat stream');
  assert.doesNotMatch(
    logRegionBlock,
    /variant="alert"/,
    'JarvisSideSnapDock must not nest variant="alert" StatusRegions inside variant="log"'
  );

  // FilmStudioWorkspace film-vault-save-error Dismiss button meets >= 44x44px + Dual-Theme focus ring
  const filmWorkspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );
  const filmVaultErrorBlock =
    filmWorkspaceSrc.match(/data-testid="film-vault-save-error"[\s\S]{0,1200}<\/button>/)?.[0] ?? '';
  assert.match(filmVaultErrorBlock, /min-h-\[44px\] min-w-\[44px\]/);
  assert.match(filmVaultErrorBlock, /focus-visible:outline-\[var\(--color-accent-sky\)\]/);

  // Static guardrail: all 7 migrated North Barn files must never conditionally mount live regions
  const migratedLiveRegionFiles = [
    'src/components/northbarn/StudioAuthGate.tsx',
    'src/components/northbarn/SqliteSyncInspectorDrawer.tsx',
    'src/components/northbarn/UnifiedHubLanding.tsx',
    'src/components/northbarn/FilmStudioWorkspace.tsx',
    'src/components/northbarn/GameStudioWorkspace.tsx',
    'src/components/northbarn/AppWebStudioWorkspace.tsx',
    'src/components/northbarn/JarvisSideSnapDock.tsx',
  ];

  for (const rel of migratedLiveRegionFiles) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.doesNotMatch(
      src,
      /role="(?:alert|status)"/,
      `${rel} must use shared <StatusRegion> or <FormField> instead of raw role="alert" / role="status"`
    );
    assert.doesNotMatch(
      src,
      /(?:&&|[?:])\s*\(?\s*<StatusRegion\b/,
      `${rel} must not conditionally mount <StatusRegion>; keep the live region always mounted with collapseWhenEmpty`
    );
  }

  // Static guardrail: all 6 audited forms must use FormField and useFieldValidation
  const auditedForms: Array<{ file: string; fieldIds: string[] }> = [
    {
      file: 'src/components/northbarn/StudioAuthGate.tsx',
      fieldIds: ['northbarn-access-token'],
    },
    {
      file: 'src/components/northbarn/UnifiedHubLanding.tsx',
      fieldIds: ['os-bounce-input', 'hub-new-title', 'hub-jarvis-box'],
    },
    {
      file: 'src/components/northbarn/AppWebStudioWorkspace.tsx',
      fieldIds: ['app-prototype-task-input'],
    },
    {
      file: 'src/components/northbarn/JarvisSideSnapDock.tsx',
      fieldIds: ['studio-jarvis-input'],
    },
  ];

  for (const { file, fieldIds } of auditedForms) {
    const src = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
    assert.match(src, /\bFormField\b/, `${file} must use shared FormField`);
    assert.match(
      src,
      /\buseFieldValidation\b/,
      `${file} must use shared useFieldValidation`
    );
    for (const id of fieldIds) {
      assert.match(
        src,
        new RegExp(`<FormField[\\s\\S]{0,200}id="${id}"`),
        `${file} must migrate #${id} to <FormField id="${id}">`
      );
    }
  }
});

test('WCAG 2.2 SC 2.5.3 Label in Name: Film Studio Stage 6 overrides and Hub memory Remove use sr-only context without mismatched aria-label overrides', () => {
  const noop = () => {};
  const initialState = createInitialNorthBarnMultiStudioState();
  const sampleNote = initialState.permanentNotes[0] ?? {
    id: 'note-sc253-test',
    targetScope: 'hub' as const,
    kind: 'rule' as const,
    title: 'Keep Ruskin luminance safe',
    text: 'Never exceed 0.84 luminance.',
    pinned: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const hubStateWithNote = {
    ...initialState,
    permanentNotes:
      initialState.permanentNotes.length > 0
        ? initialState.permanentNotes
        : [sampleNote],
  };

  const hubHtml = renderToStaticMarkup(
    React.createElement(UnifiedHubLanding, {
      state: hubStateWithNote,
      driveConnected: false,
      driveUserEmail: null,
      driveAuthBusy: false,
      driveScanBusy: false,
      driveError: null,
      driveScan: null,
      driveSearchResults: null,
      sqliteSyncedCount: 0,
      hubJarvisBusy: false,
      onOpenStudio: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      onGoogleSignIn: noop,
      onGoogleSignOut: noop,
      onScanDrive: noop,
      onSearchDrive: noop,
      onImportDriveToStudio: noop,
      onAddPermanentNote: noop,
      onDeletePermanentNote: noop,
      onCreateOrAutoProduceProject: noop,
      onToggleStageMagicArm: () => null,
      onChangeGameRuleFence: noop,
      onMarkOsProofDone: noop,
      onBounceOsProof: noop,
      onTestTaskGuardSpoofBlock: noop,
      onToggleHubJarvis: noop,
      onSendHubJarvisMessage: noop,
      onStopHubJarvis: noop,
    })
  );

  const removeButtons =
    hubHtml.match(/<button\b[^>]*>Remove<span class="sr-only"> memory [^<]+<\/span><\/button>/g) ?? [];
  assert.ok(
    removeButtons.length >= 1,
    'UnifiedHubLanding permanent memory Remove button must render visible Remove followed by sr-only memory title context'
  );
  for (const btn of removeButtons) {
    assert.doesNotMatch(
      btn,
      /\baria-label=/,
      'UnifiedHubLanding Remove button must not override visible Remove label with aria-label'
    );
  }
  assert.doesNotMatch(
    hubHtml,
    /aria-label="Delete memory /,
    'UnifiedHubLanding must not render mismatched Delete memory aria-label'
  );

  // Static regression guardrails for FilmStudioWorkspace Stage 6 override buttons and UnifiedHubLanding
  const filmWorkspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );
  const stage6OverridesBlock =
    filmWorkspaceSrc.match(
      /\{\/\* Lightweight Human Overrides: Take Picker \+ -1\/\+1 Beat Nudge \+ Split on Beat \*\/\}[\s\S]*?<\/div>\s*<\/div>\s*\);\s*\}\)\}/
    )?.[0] ?? '';
  assert.ok(
    stage6OverridesBlock.length > 0,
    'FilmStudioWorkspace.tsx must contain Stage 6 Lightweight Human Overrides block'
  );
  assert.doesNotMatch(
    stage6OverridesBlock,
    /\baria-label=/,
    'FilmStudioWorkspace Stage 6 override buttons must use CompactPillButton srContext instead of aria-label overrides'
  );
  assert.match(
    stage6OverridesBlock,
    /srContext=\{`for Beat \$\{sc\.beatNumber\}, cycle active take`\}[\s\S]*?\{activeTakeLabel\}/
  );
  assert.match(
    stage6OverridesBlock,
    /srContext=\{`for Beat \$\{sc\.beatNumber\}, nudge cut earlier`\}[\s\S]*?-1 Beat/
  );
  assert.match(
    stage6OverridesBlock,
    /srContext=\{`for Beat \$\{sc\.beatNumber\}, nudge cut later`\}[\s\S]*?\+1 Beat/
  );
  assert.match(
    stage6OverridesBlock,
    /srContext=\{`for Beat \$\{sc\.beatNumber\}`\}[\s\S]*?Split on Beat/
  );

  const hubSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/UnifiedHubLanding.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    hubSrc,
    /aria-label=\{`Delete memory /,
    'UnifiedHubLanding.tsx must not use mismatched Delete memory aria-label'
  );
});

test('route and stage transitions resolve and focus the active main landmark (WCAG 2.4.3)', () => {
  assert.equal(resolveMainLandmarkId('hub'), 'studio-main');
  assert.equal(resolveMainLandmarkId('world'), 'loom-main');
  assert.equal(resolveMainLandmarkId('asset'), 'loom-main');
  assert.equal(resolveMainLandmarkId('engine'), 'loom-main');

  let focusCount = 0;
  const attrs = new Map<string, string>();
  const mockMain = {
    focus: () => {
      focusCount += 1;
      mockDoc.activeElement = mockMain;
    },
    hasAttribute: (name: string) => attrs.has(name),
    setAttribute: (name: string, value: string) => {
      attrs.set(name, value);
    },
  };
  const mockDoc: {
    activeElement: unknown;
    getElementById: (id: string) => typeof mockMain | null;
  } = {
    activeElement: null,
    getElementById: (id: string) => (id === 'studio-main' ? mockMain : null),
  };

  assert.equal(focusMainLandmark('missing-main', mockDoc), false);
  assert.equal(focusMainLandmark('studio-main', mockDoc), true);
  assert.equal(attrs.get('tabindex'), '-1');
  assert.equal(focusCount, 1);
  assert.equal(mockDoc.activeElement, mockMain);

  // Calling again while already focused is a no-op
  assert.equal(focusMainLandmark('studio-main', mockDoc), true);
  assert.equal(focusCount, 1);

  const appSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );
  assert.match(
    appSrc,
    /useRouteMainFocus\(\s*`\$\{workspace\}:\$\{nbState\.activeRoute\}:\$\{activeStudioRoom\?\.activeStage \?\? ''\}`\s*,\s*resolveMainLandmarkId\(workspace\)\s*\)/,
    'App.tsx must wire useRouteMainFocus across workspace, activeRoute, and activeStage transitions'
  );

  const shellSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/StudioPageShell.tsx'),
    'utf8'
  );
  assert.match(
    shellSrc,
    /useRouteMainFocus\(`\$\{studioName\}:\$\{activeStage\}`\s*,\s*'studio-main'\)/,
    'StudioPageShell.tsx must wire useRouteMainFocus for studio stage transitions'
  );
});

test('KeyboardResizableSplitter and JarvisSideSnapDock keep step controls in flow with zero floating overlay over #studio-main (WCAG 2.4.11)', () => {
  const splitterHtml = renderToStaticMarkup(
    React.createElement(KeyboardResizableSplitter, {
      value: 340,
      min: 300,
      max: 560,
      step: 20,
      label: 'Resize Jarvis Side Snap Dock',
      onChange: () => {},
    })
  );
  assert.doesNotMatch(
    splitterHtml,
    /\babsolute\b/,
    'KeyboardResizableSplitter must not render any absolute-positioned floating overlay'
  );
  assert.doesNotMatch(
    splitterHtml,
    /\bright-7\b/,
    'KeyboardResizableSplitter must not float step controls over #studio-main with right-7'
  );

  const separatorOnlyHtml = renderToStaticMarkup(
    React.createElement(KeyboardResizableSplitter, {
      value: 340,
      min: 300,
      max: 560,
      step: 20,
      label: 'Resize Jarvis Side Snap Dock',
      showStepControls: false,
      onChange: () => {},
    })
  );
  assert.match(separatorOnlyHtml, /role="separator"/);
  assert.doesNotMatch(separatorOnlyHtml, /aria-label="Decrease dock width"/);

  const stepControlsHtml = renderToStaticMarkup(
    React.createElement(SplitterStepControls, {
      value: 340,
      min: 300,
      max: 560,
      step: 20,
      label: 'Resize Jarvis Side Snap Dock',
      onChange: () => {},
    })
  );
  assert.match(stepControlsHtml, /role="group"/);
  assert.match(stepControlsHtml, /aria-label="Decrease dock width"/);
  assert.match(stepControlsHtml, /aria-label="Increase dock width"/);
  assert.match(stepControlsHtml, /w-11 h-11 min-w-\[44px\] min-h-\[44px\]/);
  assert.doesNotMatch(stepControlsHtml, /\babsolute\b/);

  const dockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/JarvisSideSnapDock.tsx'),
    'utf8'
  );
  assert.match(
    dockSrc,
    /<KeyboardResizableSplitter[\s\S]*?showStepControls=\{false\}/,
    'JarvisSideSnapDock must render KeyboardResizableSplitter with showStepControls={false}'
  );
  assert.match(
    dockSrc,
    /<SplitterStepControls[\s\S]*?value=\{widthPx\}/,
    'JarvisSideSnapDock must render SplitterStepControls in flow inside dock chrome'
  );
});

test('UnifiedHubLanding renders modal Hub Jarvis dialog with role="dialog" and aria-modal="true" when open', () => {
  const noop = () => {};
  const openState = {
    ...createInitialNorthBarnMultiStudioState(),
    hubJarvisOpen: true,
  };
  const hubOpenHtml = renderToStaticMarkup(
    React.createElement(UnifiedHubLanding, {
      state: openState,
      driveConnected: false,
      driveUserEmail: null,
      driveAuthBusy: false,
      driveScanBusy: false,
      driveError: null,
      driveScan: null,
      driveSearchResults: null,
      sqliteSyncedCount: 0,
      hubJarvisBusy: false,
      onOpenStudio: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      onGoogleSignIn: noop,
      onGoogleSignOut: noop,
      onScanDrive: noop,
      onSearchDrive: noop,
      onImportDriveToStudio: noop,
      onAddPermanentNote: noop,
      onDeletePermanentNote: noop,
      onCreateOrAutoProduceProject: noop,
      onToggleStageMagicArm: () => null,
      onChangeGameRuleFence: noop,
      onMarkOsProofDone: noop,
      onBounceOsProof: noop,
      onTestTaskGuardSpoofBlock: noop,
      onToggleHubJarvis: noop,
      onSendHubJarvisMessage: noop,
      onStopHubJarvis: noop,
    })
  );
  assert.match(
    hubOpenHtml,
    /role="dialog"[^>]*aria-modal="true"[^>]*aria-label="Hub Jarvis Chat Window"[^>]*tabindex="-1"/,
    'Open Hub Jarvis drawer must render as an accessible modal dialog'
  );
});

test('Accessible2DPad defers commitOnPointerClick to pointerup inside bounds and aborts on release outside or cancel (WCAG 2.5.2)', () => {
  const rect = { left: 100, right: 300, top: 50, bottom: 250 };

  assert.equal(isClientPointInsideRect(rect, 100, 50), true);
  assert.equal(isClientPointInsideRect(rect, 200, 150), true);
  assert.equal(isClientPointInsideRect(rect, 300, 250), true);
  assert.equal(isClientPointInsideRect(rect, 99, 150), false);
  assert.equal(isClientPointInsideRect(rect, 301, 150), false);
  assert.equal(isClientPointInsideRect(rect, 200, 49), false);
  assert.equal(isClientPointInsideRect(rect, 200, 251), false);

  // Release inside bounds commits upCoords
  assert.deepEqual(
    resolveAccessible2DPadPointerUp({
      commitOnPointerClick: true,
      pendingCommit: [0.25, 0.25],
      rect,
      clientX: 220,
      clientY: 180,
      upCoords: [0.6, 0.65],
    }),
    [0.6, 0.65]
  );

  // Release outside bounds aborts commit
  assert.equal(
    resolveAccessible2DPadPointerUp({
      commitOnPointerClick: true,
      pendingCommit: [0.25, 0.25],
      rect,
      clientX: 350,
      clientY: 180,
      upCoords: [1, 0.65],
    }),
    null
  );

  // Cleared pendingCommit (from pointercancel or lostpointercapture) aborts commit
  assert.equal(
    resolveAccessible2DPadPointerUp({
      commitOnPointerClick: true,
      pendingCommit: null,
      rect,
      clientX: 200,
      clientY: 150,
      upCoords: [0.5, 0.5],
    }),
    null
  );

  // Continuous drag mode (commitOnPointerClick: false) never triggers pointerup commit
  assert.equal(
    resolveAccessible2DPadPointerUp({
      commitOnPointerClick: false,
      pendingCommit: [0.25, 0.25],
      rect,
      clientX: 200,
      clientY: 150,
      upCoords: [0.5, 0.5],
    }),
    null
  );

  const padSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/a11y/Accessible2DPad.tsx'),
    'utf8'
  );
  const pointerDownBody =
    padSrc.match(/const handlePointerDown = [\s\S]*?\n  \};/)?.[0] ?? '';
  assert.ok(pointerDownBody.length > 0, 'Accessible2DPad must define handlePointerDown');
  assert.doesNotMatch(
    pointerDownBody,
    /\bonCommit\s*\(/,
    'handlePointerDown must not invoke onCommit on down-event (WCAG 2.5.2 F101)'
  );
  assert.match(pointerDownBody, /pendingCommitRef\.current\s*=\s*next/);
  assert.match(padSrc, /const handlePointerCancel = /);
  assert.match(padSrc, /onPointerCancel=\{handlePointerCancel\}/);
});

test('WorldDock adopts Accessible2DPad for the architectural floor plan without pointer-only role="application" SVG (WCAG 2.1.1)', () => {
  const sampleWorld = WORLD_ARCHETYPES[0];
  const compiled = compileWorldScene(sampleWorld);
  const noop = () => {};
  const asyncNoop = async () => {};

  const dockHtml = renderToStaticMarkup(
    React.createElement(WorldDock, {
      activeTab: 'stage',
      onSelectTab: noop,
      collapsed: false,
      onToggleCollapsed: noop,
      world: sampleWorld,
      compiled,
      isDarkSky: true,
      stageConfig: DEFAULT_CINEMA_STAGE_CONFIG,
      onChangeStageConfig: noop,
      sculptActorLabel: 'Hero Sculpt',
      latestShotPack: null,
      onCaptureShotPack: noop,
      onSendShotPackToCloudGpu: noop,
      onReplaceWorld: noop,
      onSampleLatent: noop,
      latentBlendSummary: 'Default',
      onSynthesizeWorld: asyncNoop,
      synthesizing: false,
      synthError: null,
      lastSynthMeta: null,
      showDiagnostics: false,
      onToggleDiagnostics: noop,
      onCoEvolveGeology: noop,
      lastGeologyResult: null,
      cinema: DEFAULT_CINEMA_STATE,
      onChangeCinema: noop,
      onToggleCinemaPlay: noop,
      liveActors: true,
      onToggleLiveActors: noop,
      onResetOverview: noop,
      onFocusLandmark: noop,
      onExitPlaytest: noop,
      onSendWorldToGameEngine: noop,
      filmProject: createDefaultMusicVideoFilmProject(),
      onChangeFilmProject: noop,
      filmPlaying: false,
      onToggleFilmPlay: noop,
      onSeekFilmPlayhead: noop,
      onBakeSceneToRealismOverlay: asyncNoop,
      onExportDirectedMovie: asyncNoop,
    })
  );

  assert.match(dockHtml, /data-testid="world-dock-floor-plan-pad"/);
  assert.match(dockHtml, /role="slider"/);
  assert.match(dockHtml, /tabindex="0"/i);
  assert.match(dockHtml, /aria-valuetext="[^"]*floor position:/);
  assert.match(dockHtml, />Coordinates<\/span>/);
  assert.doesNotMatch(dockHtml, /role="application"/);
  assert.doesNotMatch(extractSliderInnerHtml(dockHtml), /<button\b/i);

  const dockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WorldDock.tsx'),
    'utf8'
  );
  assert.match(dockSrc, /<Accessible2DPad\b/);
  assert.doesNotMatch(dockSrc, /\bfloorSvgRef\b/);
  assert.doesNotMatch(dockSrc, /\bdraggingFloorRef\b/);
  assert.doesNotMatch(dockSrc, /\bhandleFloorPointer\b/);
  assert.doesNotMatch(dockSrc, /role="application"/);
});

test('AgentManualModal makes all five overflow-x-auto scrollboxes keyboard focusable regions with studio-focus-ring (WCAG 2.1.1)', () => {
  const manualHtml = renderToStaticMarkup(
    React.createElement(AgentManualModal, {
      open: true,
      sqliteStatus: null,
      onClose: () => {},
    })
  );
  assert.match(
    manualHtml,
    /<pre[^>]*tabindex="0"[^>]*role="region"[^>]*aria-label="[^"]*code snippet"[^>]*class="[^"]*overflow-x-auto[^"]*studio-focus-ring/i
  );
  assert.match(
    manualHtml,
    /<div[^>]*tabindex="0"[^>]*role="region"[^>]*aria-label="Failure modes and deterministic recovery for [^"]+"[^>]*class="[^"]*overflow-x-auto[^"]*studio-focus-ring/i
  );

  const manualSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/AgentManualModal.tsx'),
    'utf8'
  );
  const overflowTags = [
    ...manualSrc.matchAll(/<(?:pre|div)\b[^>]*overflow-x-auto[^>]*>/g),
  ].map((m) => m[0]);
  assert.equal(
    overflowTags.length,
    5,
    'AgentManualModal.tsx must have exactly 5 overflow-x-auto scrollbox containers'
  );
  for (const [idx, tag] of overflowTags.entries()) {
    assert.match(tag, /tabIndex=\{0\}/, `Scrollbox #${idx + 1} must set tabIndex={0}`);
    assert.match(tag, /role="region"/, `Scrollbox #${idx + 1} must set role="region"`);
    assert.match(tag, /aria-label=/, `Scrollbox #${idx + 1} must set a descriptive aria-label`);
    assert.match(tag, /studio-focus-ring/, `Scrollbox #${idx + 1} must include studio-focus-ring`);
  }
});

test('WorldViewport Playtest keydown respects useKeyboardShortcuts modes, ignores editable/interactive targets, and clears keys on blur/visibilitychange (WCAG 2.1.4)', () => {
  // single-key mode: WASD and Arrows accepted on non-interactive targets
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'KeyW' }, 'single-key'), true);
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'KeyA', shiftKey: true }, 'single-key'), true);
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'KeyW', ctrlKey: true }, 'single-key'), false);
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'KeyW', metaKey: true }, 'single-key'), false);
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'KeyW', altKey: true }, 'single-key'), false);
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'ArrowUp' }, 'single-key'), true);

  // alt-shift mode: bare WASD blocked, Alt+Shift+WASD accepted, Arrows remain active
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'KeyW' }, 'alt-shift'), false);
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'KeyS', altKey: true }, 'alt-shift'), false);
  assert.equal(
    shouldAcceptPlaytestKeyDown({ code: 'KeyD', altKey: true, shiftKey: true }, 'alt-shift'),
    true
  );
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'ArrowLeft' }, 'alt-shift'), true);

  // off mode: WASD blocked even with Alt+Shift, Arrows remain active
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'KeyW' }, 'off'), false);
  assert.equal(
    shouldAcceptPlaytestKeyDown({ code: 'KeyW', altKey: true, shiftKey: true }, 'off'),
    false
  );
  assert.equal(shouldAcceptPlaytestKeyDown({ code: 'ArrowRight' }, 'off'), true);

  // Editable targets (including contenteditable) and interactive controls are always ignored
  const editableDiv = {
    tagName: 'DIV',
    isContentEditable: true,
  } as unknown as EventTarget;
  const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;
  const buttonTarget = { tagName: 'BUTTON' } as unknown as EventTarget;
  const sliderTarget = {
    tagName: 'DIV',
    getAttribute: (name: string) => (name === 'role' ? 'slider' : null),
  } as unknown as EventTarget;

  assert.equal(
    shouldAcceptPlaytestKeyDown({ code: 'KeyW', target: editableDiv }, 'single-key'),
    false
  );
  assert.equal(
    shouldAcceptPlaytestKeyDown({ code: 'ArrowUp', target: editableDiv }, 'single-key'),
    false
  );
  assert.equal(
    shouldAcceptPlaytestKeyDown({ code: 'KeyW', target: inputTarget }, 'single-key'),
    false
  );
  assert.equal(
    shouldAcceptPlaytestKeyDown({ code: 'KeyW', target: buttonTarget }, 'single-key'),
    false
  );
  assert.equal(
    shouldAcceptPlaytestKeyDown({ code: 'ArrowDown', target: sliderTarget }, 'single-key'),
    false
  );
  assert.equal(
    shouldAcceptPlaytestKeyDown({ code: 'KeyW' }, 'single-key', editableDiv),
    false
  );

  // Source verification for hook wiring and blur/visibilitychange key clearing
  const viewportSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WorldViewport.tsx'),
    'utf8'
  );
  assert.match(viewportSrc, /useKeyboardShortcuts/);
  assert.match(viewportSrc, /shortcutModeRef/);
  assert.match(viewportSrc, /isEditableTarget/);
  assert.match(viewportSrc, /isInteractiveControlTarget/);
  assert.match(viewportSrc, /window\.addEventListener\('blur',\s*clearPlaytestKeys\)/);
  assert.match(viewportSrc, /document\.addEventListener\('visibilitychange',\s*clearPlaytestKeys\)/);
  assert.match(viewportSrc, /window\.removeEventListener\('blur',\s*clearPlaytestKeys\)/);
  assert.match(viewportSrc, /document\.removeEventListener\('visibilitychange',\s*clearPlaytestKeys\)/);
});

test('CompactPillButton pressed prop emits aria-pressed="true" / "false" and omits it when undefined', () => {
  const onHtml = renderToStaticMarkup(
    React.createElement(CompactPillButton, { pressed: true }, 'KEEP')
  );
  assert.match(onHtml, /aria-pressed="true"/);

  const offHtml = renderToStaticMarkup(
    React.createElement(CompactPillButton, { pressed: false }, 'CUT')
  );
  assert.match(offHtml, /aria-pressed="false"/);

  const plainHtml = renderToStaticMarkup(
    React.createElement(CompactPillButton, null, 'Apply')
  );
  assert.doesNotMatch(plainHtml, /aria-pressed=/);
});

test('All nine migrated components adopt ToggleButton, non-color cues, role="group", and state-invariant labels (WCAG 4.1.2 & 1.4.1)', () => {
  const noop = () => {};
  const asyncNoop = async () => {};

  // 1. AgentManualModal: aria-current="page" on active chapter, omitted on inactive, non-color ✓ cue
  const manualHtml = renderToStaticMarkup(
    React.createElement(AgentManualModal, {
      open: true,
      sqliteStatus: null,
      onClose: noop,
    })
  );
  const currentPageBtns = manualHtml.match(/<button\b[^>]*aria-current="page"[^>]*>/g) ?? [];
  assert.equal(currentPageBtns.length, 1, 'AgentManualModal must emit exactly one aria-current="page" chapter button');
  assert.doesNotMatch(manualHtml, /aria-current="false"/, 'Inactive chapters must omit aria-current');
  assert.match(manualHtml, /aria-hidden="true"[^>]*>✓<\/span>/);

  // 2. TeaRide3DStageCards: aria-current="step" on active beat, omitted on inactive, non-color ✓ cue
  const initialState = createInitialNorthBarnMultiStudioState();
  const teaHtml = renderToStaticMarkup(
    React.createElement(TeaRide3DStageCards, {
      room: initialState.studios.film,
      driveConnected: false,
      runpodConfigured: false,
      onUpdateScene: noop,
      onSeekPlayhead: noop,
      onOpenLive3DStage: noop,
      onExportOrQueueShotPack: async () => 'ok',
    })
  );
  const currentStepBtns = teaHtml.match(/<button\b[^>]*aria-current="step"[^>]*>/g) ?? [];
  assert.equal(currentStepBtns.length, 1, 'TeaRide3DStageCards must emit exactly one aria-current="step" beat button');
  assert.doesNotMatch(teaHtml, /aria-current="false"/, 'Inactive beat buttons must omit aria-current');
  assert.match(teaHtml, /<span aria-hidden="true">✓ <\/span>B1/);

  // 3. AiXRayDrawer: state-invariant "Live Pair" label with aria-pressed="true" / "false" and non-color cue
  const baseXrayProps = {
    open: true,
    docked: true,
    onClose: noop,
    isDarkTheme: true,
    onTogglePaired: noop,
    driving: false,
    activeStepLabel: null,
    onStopDriving: noop,
    onRunDirectorPrompt: noop,
    onRunMissionPreset: noop,
    onTestCheaterCatch: noop,
    guardHistory: [],
    turns: [],
    onClearTurns: noop,
    contextBreakdown: {
      maxWindowTokens: 128000,
      totalTokens: 1000,
      cachedTokens: 0,
      utilizationPct: 1,
      estimatedCostUsd: 0,
      buckets: [],
    },
    toolStats: [],
    groundTruthSummary: null,
  };
  const xrayPairedHtml = renderToStaticMarkup(
    React.createElement(AiXRayDrawer, { ...baseXrayProps, paired: true })
  );
  const xrayUnpairedHtml = renderToStaticMarkup(
    React.createElement(AiXRayDrawer, { ...baseXrayProps, paired: false })
  );
  assert.match(
    xrayPairedHtml,
    /<button[^>]*aria-pressed="true"[^>]*>[\s\S]*?<span>Live Pair<\/span><span aria-hidden="true">✓<\/span><\/button>/
  );
  assert.match(
    xrayUnpairedHtml,
    /<button[^>]*aria-pressed="false"[^>]*>[\s\S]*?<span>Live Pair<\/span><\/button>/
  );
  assert.doesNotMatch(xrayPairedHtml, />Disconnect</);
  assert.doesNotMatch(xrayUnpairedHtml, />Reconnect</);

  // 4. WorldDock: aria-pressed on venue mode, room presets, and cast slots + non-color ✓ cue
  const sampleWorld = WORLD_ARCHETYPES[0]!;
  const compiledWorld = compileWorldScene(sampleWorld);
  const worldHtml = renderToStaticMarkup(
    React.createElement(WorldDock, {
      activeTab: 'stage',
      onSelectTab: noop,
      collapsed: false,
      onToggleCollapsed: noop,
      world: sampleWorld,
      compiled: compiledWorld,
      isDarkSky: true,
      stageConfig: DEFAULT_CINEMA_STAGE_CONFIG,
      onChangeStageConfig: noop,
      sculptActorLabel: 'Hero Sculpt',
      latestShotPack: null,
      onCaptureShotPack: noop,
      onSendShotPackToCloudGpu: noop,
      onReplaceWorld: noop,
      onSampleLatent: noop,
      latentBlendSummary: 'Default',
      onSynthesizeWorld: asyncNoop,
      synthesizing: false,
      synthError: null,
      lastSynthMeta: null,
      showDiagnostics: false,
      onToggleDiagnostics: noop,
      onCoEvolveGeology: noop,
      lastGeologyResult: null,
      cinema: DEFAULT_CINEMA_STATE,
      onChangeCinema: noop,
      onToggleCinemaPlay: noop,
      liveActors: false,
      onToggleLiveActors: noop,
      onResetOverview: noop,
      onFocusLandmark: noop,
      onExitPlaytest: noop,
      onSendWorldToGameEngine: noop,
      filmProject: createDefaultMusicVideoFilmProject(),
      onChangeFilmProject: noop,
      filmPlaying: false,
      onToggleFilmPlay: noop,
      onSeekFilmPlayhead: noop,
      onBakeSceneToRealismOverlay: asyncNoop,
      onExportDirectedMovie: asyncNoop,
    })
  );
  assert.match(worldHtml, /aria-label="Cinema stage venue mode"/);
  assert.match(worldHtml, /aria-label="Indoor room presets"/);
  assert.match(worldHtml, /aria-label="Cast stage marks"/);
  assert.match(worldHtml, /aria-pressed="true"/);
  assert.match(worldHtml, /aria-pressed="false"/);
  assert.match(worldHtml, /<span aria-hidden="true">✓ <\/span>Indoor Stage/);

  // 5. FilmDirectorPanel: aria-pressed on cuts, actors, and waypoint endpoints + non-color ✓ cue
  const directorHtml = renderToStaticMarkup(
    React.createElement(FilmDirectorPanel, {
      project: createDefaultMusicVideoFilmProject(),
      onChangeProject: noop,
      playing: false,
      onTogglePlay: noop,
      onSeekPlayhead: noop,
      stageMarks: DEFAULT_CINEMA_STAGE_CONFIG.marks,
      onBakeSceneToRealismOverlay: asyncNoop,
      onExportDirectedMovie: asyncNoop,
      recordingMovie: false,
      recordingPct: 0,
      isDarkSky: true,
    })
  );
  assert.match(directorHtml, /aria-label="Scene cuts"/);
  assert.match(directorHtml, /aria-label="Scene cast actors"/);
  assert.match(directorHtml, /aria-label="Waypoint drag endpoint"/);
  assert.match(directorHtml, /aria-pressed="true"/);
  assert.match(directorHtml, /aria-pressed="false"/);
  assert.match(directorHtml, /<span aria-hidden="true">✓ <\/span>● Drag End/);

  // 6. CharacterForgeModal: aria-pressed on reference view slot cards + non-color ✓ cue
  const forgeHtml = renderToStaticMarkup(
    React.createElement(CharacterForgeModal, {
      open: true,
      onClose: noop,
      onMountForgedGlbToWorldSlot: asyncNoop,
    })
  );
  assert.match(forgeHtml, /aria-label="Reference camera view slots"/);
  assert.match(forgeHtml, /aria-pressed="true"/);
  assert.match(forgeHtml, /aria-pressed="false"/);
  assert.match(forgeHtml, /<span aria-hidden="true">✓ <\/span>Front \(0°\)/);

  // 7. Static source guardrails across all 9 migrated files
  const migratedToggleFiles = [
    'src/components/northbarn/FilmStudioWorkspace.tsx',
    'src/components/northbarn/AgentManualModal.tsx',
    'src/components/StudioDock.tsx',
    'src/components/WorldDock.tsx',
    'src/components/EngineDock.tsx',
    'src/components/FilmDirectorPanel.tsx',
    'src/components/CharacterForgeModal.tsx',
    'src/components/AiXRayDrawer.tsx',
  ];
  for (const rel of migratedToggleFiles) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.match(src, /import\s+\{[^}]*\bToggleButton\b[^}]*\}\s+from/, `${rel} must import ToggleButton`);
    assert.match(src, /<ToggleButton\b/, `${rel} must render <ToggleButton>`);
  }
  const teaRideSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/TeaRide3DStageCards.tsx'),
    'utf8'
  );
  assert.match(teaRideSrc, /aria-current=\{isCurrent \? 'step' : undefined\}/);
  assert.match(teaRideSrc, /<span aria-hidden="true">✓ <\/span>/);

  // State-invariant labels in StudioDock.tsx and AiXRayDrawer.tsx
  const studioDockSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/StudioDock.tsx'), 'utf8');
  assert.doesNotMatch(studioDockSrc, /3D Skeleton Drag: On|3D Skeleton Drag: Off/);
  assert.doesNotMatch(studioDockSrc, /Physics Overlay: On|Physics Overlay: Off/);
  assert.match(studioDockSrc, /3D Skeleton Drag/);
  assert.match(studioDockSrc, /Physics Overlay/);

  const xraySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AiXRayDrawer.tsx'), 'utf8');
  assert.doesNotMatch(xraySrc, />\s*(Disconnect|Reconnect)\s*</);
  assert.match(xraySrc, /Live Pair/);
  assert.match(xraySrc, /aria-expanded=\{isExpanded\}/);
  assert.match(xraySrc, /aria-controls=\{isExpanded \? spanPanelId : undefined\}/);
  assert.match(xraySrc, /id=\{spanPanelId\}/);
  assert.match(xraySrc, /isExpanded \? '▾' : '▸'/);

  // FilmStudioWorkspace thought tuner CompactPillButton pressed prop
  const filmSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/northbarn/FilmStudioWorkspace.tsx'), 'utf8');
  assert.match(filmSrc, /<CompactPillButton[\s\S]*?pressed=\{active\}/);
  assert.match(filmSrc, /aria-label="Monitor aspect ratio"/);
  assert.match(filmSrc, /aria-label="Filter continuity vault by category"/);
  assert.match(filmSrc, /aria-label="Production tool mix overrides"/);
  assert.match(filmSrc, /aria-label="Draw-over-frame annotation tools"/);
  assert.match(filmSrc, /aria-label="Camera motion presets"/);

  // EngineDock groups
  const engineSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/EngineDock.tsx'), 'utf8');
  assert.match(engineSrc, /aria-label="ECS game cartridges"/);
  assert.match(engineSrc, /aria-label="ECS camera rig"/);
  assert.match(engineSrc, /aria-label="Physics game templates"/);
  assert.match(engineSrc, /aria-label="Engine camera mode"/);
  assert.match(engineSrc, /aria-label="ECS synthesis mode"/);
  assert.match(engineSrc, /aria-label="Physics synthesis mode"/);
});

test('FormField and StatusRegion migrations cover SC 3.3.1, SC 3.3.2, and SC 4.1.3 across all 12 target components', () => {
  // 1. FormField links label, hint, aria-invalid, and aria-describedby to pre-mounted error StatusRegion
  const fieldErrorHtml = renderToStaticMarkup(
    React.createElement(FormField, {
      id: 'test-endpoint',
      label: 'Endpoint URL',
      hint: 'Use HTTPS',
      error: 'Invalid URL',
      required: true,
      children: (controlProps) =>
        React.createElement('input', { type: 'url', ...controlProps }),
    })
  );
  assert.match(fieldErrorHtml, /<label[^>]*for="test-endpoint"[^>]*>Endpoint URL<\/label>/);
  assert.match(fieldErrorHtml, /aria-required="true"/);
  assert.match(fieldErrorHtml, /aria-invalid="true"/);
  assert.match(fieldErrorHtml, /aria-describedby="test-endpoint-hint test-endpoint-error"/);
  assert.match(fieldErrorHtml, /role="alert"[^>]*aria-live="assertive"[^>]*id="test-endpoint-error"/);

  // 2. CloudGpuDrawer: transition-only job status announcements + pre-mounted live region + FormField URL
  const prevStates = new Map<string, 'queued' | 'running' | 'done' | 'error'>();
  const firstTick = detectCloudJobStateTransitions(prevStates, [
    { promptId: 'job-1', title: 'Wan 2.2 VACE', state: 'queued' },
  ]);
  assert.equal(firstTick, 'Wan 2.2 VACE: queued.');
  const unchangedTick = detectCloudJobStateTransitions(prevStates, [
    { promptId: 'job-1', title: 'Wan 2.2 VACE', state: 'queued' },
  ]);
  assert.equal(unchangedTick, null, 'unchanged poll ticks must not re-announce job state');
  const runningTick = detectCloudJobStateTransitions(prevStates, [
    { promptId: 'job-1', title: 'Wan 2.2 VACE', state: 'running' },
  ]);
  assert.equal(runningTick, 'Wan 2.2 VACE: running.');

  const cloudHtml = renderToStaticMarkup(
    React.createElement(CloudGpuDrawer, {
      open: true,
      docked: true,
      onClose: () => {},
      isDarkTheme: true,
      workspace: 'world',
      defaultPromptSeed: 'prompt',
      defaultSlug: 'slug',
      onCaptureViewportPng: () => ({
        ok: false as const,
        reason: 'canvas_not_ready' as const,
        message: '3D canvas is still initializing—try again in a moment.',
      }),
      onMountForgedGlb: async () => {},
    })
  );
  assert.match(cloudHtml, /data-testid="cloud-gpu-job-status-live"/);
  assert.match(cloudHtml, /role="status"[^>]*aria-live="polite"[^>]*data-testid="cloud-gpu-job-status-live"/);
  const cloudSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CloudGpuDrawer.tsx'),
    'utf8'
  );
  assert.match(cloudSrc, /<FormField[\s\S]*?id="runpod-endpoint-url"/);

  // 3. AiXRayDrawer: pre-mounted StatusRegion as="p" and pure phase transition formatter
  assert.equal(
    formatAiXRayLiveStatus({
      driving: false,
      activeStepLabel: null,
      paired: false,
      guardCount: 0,
    }),
    'Disconnected (observe only)'
  );
  assert.equal(
    formatAiXRayLiveStatus({
      driving: true,
      activeStepLabel: 'Staging sculpt',
      paired: true,
      guardCount: 1,
    }),
    'Staging sculpt'
  );
  const xrayHtml = renderToStaticMarkup(
    React.createElement(AiXRayDrawer, {
      open: true,
      docked: true,
      onClose: () => {},
      isDarkTheme: true,
      paired: true,
      onTogglePaired: () => {},
      driving: false,
      activeStepLabel: null,
      onStopDriving: () => {},
      onRunDirectorPrompt: () => {},
      onRunMissionPreset: () => {},
      onTestCheaterCatch: () => {},
      guardHistory: [],
      turns: [],
      onClearTurns: () => {},
      contextBreakdown: {
        maxWindowTokens: 128000,
        totalTokens: 1000,
        cachedTokens: 0,
        utilizationPct: 1,
        estimatedCostUsd: 0,
        buckets: [],
      },
      toolStats: [],
      groundTruthSummary: null,
    })
  );
  assert.match(xrayHtml, /<p[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*>5 hard cages active/);

  // 4. CharacterForgeModal: FormField for #cf-character-name + pre-mounted alert & status StatusRegions
  const cfHtml = renderToStaticMarkup(
    React.createElement(CharacterForgeModal, {
      open: true,
      onClose: () => {},
      onMountForgedGlbToWorldSlot: async () => {},
    })
  );
  assert.match(cfHtml, /<label[^>]*for="cf-character-name"[^>]*>Character Name<\/label>/);
  assert.match(cfHtml, /id="cf-character-name"[^>]*aria-required="true"/);
  assert.match(cfHtml, /role="alert"[^>]*aria-live="assertive"[^>]*id="cf-character-name-error"/);
  const cfAlerts = cfHtml.match(/role="alert"[^>]*aria-live="assertive"/g) ?? [];
  assert.ok(cfAlerts.length >= 2, 'CharacterForgeModal must pre-mount both field error and buildError alert regions');
  assert.match(cfHtml, /role="status"[^>]*aria-live="polite"/);

  // 5. WorldExportModal: pre-mounted status & alert StatusRegions
  const sampleWorld = WORLD_ARCHETYPES[0]!;
  const sampleCompiled = compileWorldScene(sampleWorld);
  const exportHtml = renderToStaticMarkup(
    React.createElement(WorldExportModal, {
      open: true,
      onClose: () => {},
      world: sampleWorld,
      compiled: sampleCompiled,
      latestShotPack: null,
      onCaptureShotPack: () => null,
      onSendShotPackToCloudGpu: () => {},
      onExportGLB: async () => {},
      onRecordVideo: async () => ({ byteLength: 0, durationSec: 4, mimeType: 'video/webm' }),
    })
  );
  assert.match(exportHtml, /role="status"[^>]*aria-live="polite"/);
  assert.match(exportHtml, /role="alert"[^>]*aria-live="assertive"/);

  // 6. AgentManualModal: pre-mounted clipboard copy live region + reference filter StatusRegion
  const manualHtml = renderToStaticMarkup(
    React.createElement(AgentManualModal, {
      open: true,
      sqliteStatus: null,
      onClose: () => {},
    })
  );
  assert.match(manualHtml, /data-testid="agent-manual-copy-status"/);
  assert.match(manualHtml, /role="status"[^>]*aria-live="polite"[^>]*data-testid="agent-manual-copy-status"/);
  const manualSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/AgentManualModal.tsx'),
    'utf8'
  );
  assert.match(manualSrc, /<StatusRegion variant="status" collapseWhenEmpty>/);

  // 7. FilmStudioWorkspace, JarvisSideSnapDock, and App.tsx source guardrails
  const filmSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );
  assert.match(filmSrc, /id="film-beat-lock-trigger"/);
  assert.match(filmSrc, /id="film-beat-lock-action"/);
  assert.match(filmSrc, /<FormField[\s\S]*?id="film-ent-name"/);
  assert.match(filmSrc, /id="film-bounce-note"/);
  assert.match(filmSrc, /entityNameValidation\.validateOnSubmit\(entityName\)/);

  const jarvisSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/JarvisSideSnapDock.tsx'),
    'utf8'
  );
  assert.match(jarvisSrc, /id="jarvis-new-rule-title"/);
  assert.match(jarvisSrc, /id="jarvis-new-rule-text"/);
  assert.match(jarvisSrc, /newRuleTextValidation\.validateOnSubmit\(newRuleText\)/);

  const appSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8'
  );
  assert.match(
    appSrc,
    /nbState\.activeRoute !== 'hub' && \(\s*<div[\s\S]*?<StatusRegion variant="alert" collapseWhenEmpty>[\s\S]*?sqliteSaveError[\s\S]*?<StatusRegion[\s\S]*?variant="status"[\s\S]*?collapseWhenEmpty/
  );
});

test('usePrefersReducedMotion helpers guard SSR and listen to live matchMedia changes', () => {
  // SSR guard
  assert.equal(getPrefersReducedMotionSnapshot(undefined), false);
  assert.equal(getPrefersReducedMotionSnapshot({}), false);

  // Modern addEventListener / removeEventListener
  const listeners: Array<(event: MediaQueryListEvent) => void> = [];
  let queried = '';
  const modernWin = {
    matchMedia(query: string) {
      queried = query;
      return {
        matches: true,
        addEventListener(_type: 'change', fn: (event: MediaQueryListEvent) => void) {
          listeners.push(fn);
        },
        removeEventListener(_type: 'change', fn: (event: MediaQueryListEvent) => void) {
          const idx = listeners.indexOf(fn);
          if (idx >= 0) listeners.splice(idx, 1);
        },
      };
    },
  };
  assert.equal(getPrefersReducedMotionSnapshot(modernWin), true);
  assert.equal(queried, PREFERS_REDUCED_MOTION_QUERY);

  const observed: boolean[] = [];
  const unsubscribe = subscribePrefersReducedMotion(
    (matches) => observed.push(matches),
    modernWin
  );
  assert.equal(listeners.length, 1);
  listeners[0]!({ matches: false } as MediaQueryListEvent);
  listeners[0]!({ matches: true } as MediaQueryListEvent);
  assert.deepEqual(observed, [false, true]);
  unsubscribe();
  assert.equal(listeners.length, 0);

  // Legacy addListener / removeListener fallback
  const legacyListeners: Array<(event: MediaQueryListEvent) => void> = [];
  const legacyWin = {
    matchMedia() {
      return {
        matches: false,
        addListener(fn: (event: MediaQueryListEvent) => void) {
          legacyListeners.push(fn);
        },
        removeListener(fn: (event: MediaQueryListEvent) => void) {
          const idx = legacyListeners.indexOf(fn);
          if (idx >= 0) legacyListeners.splice(idx, 1);
        },
      };
    },
  };
  const legacyObserved: boolean[] = [];
  const legacyUnsub = subscribePrefersReducedMotion(
    (matches) => legacyObserved.push(matches),
    legacyWin
  );
  assert.equal(legacyListeners.length, 1);
  legacyListeners[0]!({ matches: true } as MediaQueryListEvent);
  assert.deepEqual(legacyObserved, [true]);
  legacyUnsub();
  assert.equal(legacyListeners.length, 0);
});

test('ControlVideoPreview respects reduced motion, exposes native controls + 44px ToggleButton, and replaces raw videos', () => {
  const normalHtml = renderToStaticMarkup(
    React.createElement(ControlVideoPreview, {
      src: 'blob:demo-control',
      label: 'Beat 1 control video',
      reducedMotionOverride: false,
    })
  );
  assert.match(normalHtml, /<video[^>]*controls/);
  assert.match(normalHtml, /<video[^>]*autoPlay/i);
  assert.match(normalHtml, /aria-pressed="false"/);
  assert.match(normalHtml, /aria-label="Pause Beat 1 control video"/);
  assert.match(normalHtml, /min-h-\[44px\]/);
  assert.match(normalHtml, /min-w-\[44px\]/);
  assert.match(normalHtml, /<span aria-hidden="true">⏸ <\/span>Pause preview/);
  assert.doesNotMatch(normalHtml, /\boutline-none\b/);

  const reducedHtml = renderToStaticMarkup(
    React.createElement(ControlVideoPreview, {
      src: 'blob:demo-control',
      label: 'Beat 1 control video',
      reducedMotionOverride: true,
    })
  );
  assert.match(reducedHtml, /<video[^>]*controls/);
  assert.doesNotMatch(reducedHtml, /<video[^>]*autoPlay/i);
  assert.match(reducedHtml, /aria-pressed="true"/);
  assert.match(reducedHtml, /aria-label="Pause Beat 1 control video"/);
  assert.match(reducedHtml, /<span aria-hidden="true">▶ <\/span>Pause preview/);
  assert.doesNotMatch(reducedHtml, /Play preview/);
  assert.doesNotMatch(reducedHtml, /aria-label="Play Beat 1 control video"/);

  // WorldExportModal with a recorded control video renders ControlVideoPreview (controls + ToggleButton)
  const sampleWorld = WORLD_ARCHETYPES[0]!;
  const sampleCompiled = compileWorldScene(sampleWorld);
  const exportWithVideoHtml = renderToStaticMarkup(
    React.createElement(WorldExportModal, {
      open: true,
      onClose: () => {},
      world: sampleWorld,
      compiled: sampleCompiled,
      latestShotPack: {
        id: 'pack_starlight_1',
        createdAtIso: '2026-01-01T00:00:00.000Z',
        title: 'Starlight Clearing',
        stageMode: 'indoor_room',
        venueLabel: 'Recording Loft',
        rigMode: 'orbit',
        focalLengthMm: 35,
        beatFxPreset: 'off',
        bpm: 96,
        activeCastCount: 1,
        recommendedVaceStrength: 0.72,
        enrichedPrompt: 'test',
        startFrameDataUrl: 'data:image/png;base64,AA==',
        midFrameDataUrl: 'data:image/png;base64,AA==',
        endFrameDataUrl: 'data:image/png;base64,AA==',
        aovDepthNormalDataUrl: 'data:image/png;base64,AA==',
        controlVideoDataUrl: 'data:video/webm;base64,AA==',
        controlVideoFilename: 'starlight_control.webm',
        controlVideoFrameCount: 96,
        controlVideoFps: 24,
        manifestJson: '{}',
      },
      onCaptureShotPack: () => null,
      onSendShotPackToCloudGpu: () => {},
      onExportGLB: async () => {},
      onRecordVideo: async () => ({
        byteLength: 0,
        durationSec: 4,
        mimeType: 'video/webm',
      }),
    })
  );
  assert.match(exportWithVideoHtml, /<video[^>]*controls/);
  assert.match(exportWithVideoHtml, /aria-pressed="(?:true|false)"/);
  assert.match(exportWithVideoHtml, /Pause preview/);
  assert.doesNotMatch(exportWithVideoHtml, /Play preview/);

  // Static guardrails: zero raw <video> elements left in TeaRide3DStageCards & WorldExportModal
  for (const rel of [
    'src/components/northbarn/TeaRide3DStageCards.tsx',
    'src/components/WorldExportModal.tsx',
  ]) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.match(src, /<ControlVideoPreview\b/, `${rel} must use ControlVideoPreview`);
    assert.doesNotMatch(src, /<video\b/, `${rel} must not contain raw <video> tags`);
  }
});

test('Stage Magic sandbox suppresses hit_stop_freeze shake under reduced motion and exposes Pause/Play ToggleButton', () => {
  assert.equal(computeHitStopShake(false, 1.23, 0.8, false), 0);
  assert.equal(computeHitStopShake(true, 1.23, 0.8, true), 0);
  assert.notEqual(computeHitStopShake(true, 1.23, 0.8, false), 0);

  const hubSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/UnifiedHubLanding.tsx'),
    'utf8'
  );
  assert.match(hubSrc, /usePrefersReducedMotion\(\)/);
  assert.match(hubSrc, /data-testid="stage-magic-pause-toggle"/);
  assert.match(hubSrc, /Pause animation/);
  assert.doesNotMatch(hubSrc, /Play animation/);
  assert.match(hubSrc, /sandboxElapsedRef/);
  assert.match(hubSrc, /computeHitStopShake\(/);
});

test('MasterVideoPlayer attaches native WebVTT track only when verified and renders honest No captions uploaded state otherwise', () => {
  assert.equal(
    isSafeCaptionTrackUrl('/api/film/prj_demo/master/master-captions.vtt'),
    true
  );
  assert.equal(
    isSafeCaptionTrackUrl('/api/film/prj_demo/master/master-16x9.vtt?v=2026-01-01T00:00:00Z'),
    true
  );
  assert.equal(isSafeCaptionTrackUrl('https://evil.example/a.vtt'), false);
  assert.equal(isSafeCaptionTrackUrl('/api/film/../secret/master/master-captions.vtt'), false);

  // Without verified .vtt: omits <track>, shows honest No captions uploaded + upload control
  const noCaptionsHtml = renderToStaticMarkup(
    React.createElement(MasterVideoPlayer, {
      src: '/api/film/prj_demo/master/master-16x9.mp4',
      label: '16:9 Cinema Master',
      aspect: '16:9',
      captionUrl: null,
      onUploadCaptions: () => {},
      onDownloadStarterTemplate: () => {},
    })
  );
  assert.match(noCaptionsHtml, /<video[^>]*controls/);
  assert.doesNotMatch(noCaptionsHtml, /<track\b/);
  assert.match(noCaptionsHtml, /No captions uploaded/);
  assert.match(noCaptionsHtml, /Upload \.vtt Captions/);
  assert.match(noCaptionsHtml, /Starter \.vtt Template/);
  assert.match(noCaptionsHtml, /<input[^>]*type="file"[^>]*aria-label="Upload WebVTT captions \(\.vtt\) for 16:9 master"/);

  // Unsafe caption URL is ignored (omits <track>)
  const unsafeCaptionHtml = renderToStaticMarkup(
    React.createElement(MasterVideoPlayer, {
      src: '/api/film/prj_demo/master/master-16x9.mp4',
      label: '16:9 Cinema Master',
      aspect: '16:9',
      captionUrl: 'https://evil.example/fake.vtt',
    })
  );
  assert.doesNotMatch(unsafeCaptionHtml, /<track\b/);
  assert.match(unsafeCaptionHtml, /No captions uploaded/);

  // With verified .vtt: renders native <track kind="captions" ... default/>
  const withCaptionsHtml = renderToStaticMarkup(
    React.createElement(MasterVideoPlayer, {
      src: '/api/film/prj_demo/master/master-16x9.mp4',
      label: '16:9 Cinema Master',
      aspect: '16:9',
      captionUrl: '/api/film/prj_demo/master/master-captions.vtt?v=123',
      captionFileName: 'master-captions.vtt',
      onUploadCaptions: () => {},
    })
  );
  assert.match(
    withCaptionsHtml,
    /<track[^>]*kind="captions"[^>]*src="\/api\/film\/prj_demo\/master\/master-captions\.vtt\?v=123"[^>]*srclang="en"[^>]*label="English captions"[^>]*default=""/i
  );
  assert.match(withCaptionsHtml, /CC Ready/);
  assert.match(withCaptionsHtml, /Verify dialogue and music cues/);

  // Starter WebVTT template derives from real filmScenes timestamps
  const template = buildStarterWebVttTemplate([
    { beatNumber: 1, title: 'Opening Mist', startSec: 0, endSec: 12.5 },
    { beatNumber: 2, title: 'Lantern Bridge', startSec: 12.5, endSec: 27 },
  ]);
  assert.ok(template.startsWith('WEBVTT\n'));
  assert.ok(template.includes('00:00:00.000 --> 00:00:12.500'));
  assert.ok(template.includes('00:00:12.500 --> 00:00:27.000'));
  assert.ok(template.includes('Beat 1: Opening Mist'));

  // FilmStudioWorkspace static guardrail: all 4 stitched players use MasterVideoPlayer
  const filmSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );
  const masterPlayerMatches = filmSrc.match(/<MasterVideoPlayer\b/g) ?? [];
  assert.equal(
    masterPlayerMatches.length,
    4,
    'FilmStudioWorkspace must use MasterVideoPlayer for all 4 stitched MP4 players'
  );
  assert.doesNotMatch(
    filmSrc,
    /<video\b/,
    'FilmStudioWorkspace must not contain raw <video> elements'
  );
});

test('isCharacterShortcutAllowed enforces single-key, alt-shift, and off rules across modifiers and repeat (WCAG 2.1.4)', () => {
  // single-key mode: bare, Shift, and repeat allowed; Alt, Ctrl, Meta rejected
  assert.equal(isCharacterShortcutAllowed({ code: 'KeyW' }, 'single-key'), true);
  assert.equal(
    isCharacterShortcutAllowed({ code: 'KeyW', shiftKey: true, repeat: true }, 'single-key'),
    true
  );
  assert.equal(isCharacterShortcutAllowed({ code: 'KeyW', altKey: true }, 'single-key'), false);
  assert.equal(isCharacterShortcutAllowed({ code: 'KeyW', ctrlKey: true }, 'single-key'), false);
  assert.equal(isCharacterShortcutAllowed({ code: 'KeyW', metaKey: true }, 'single-key'), false);

  // alt-shift mode: requires Alt+Shift and rejects Ctrl/Meta
  assert.equal(isCharacterShortcutAllowed({ code: 'KeyW' }, 'alt-shift'), false);
  assert.equal(isCharacterShortcutAllowed({ code: 'KeyW', altKey: true }, 'alt-shift'), false);
  assert.equal(isCharacterShortcutAllowed({ code: 'KeyW', shiftKey: true }, 'alt-shift'), false);
  assert.equal(
    isCharacterShortcutAllowed({ code: 'KeyW', altKey: true, shiftKey: true }, 'alt-shift'),
    true
  );
  assert.equal(
    isCharacterShortcutAllowed(
      { code: 'KeyW', altKey: true, shiftKey: true, repeat: true },
      'alt-shift'
    ),
    true
  );
  assert.equal(
    isCharacterShortcutAllowed(
      { code: 'KeyW', altKey: true, shiftKey: true, ctrlKey: true },
      'alt-shift'
    ),
    false
  );
  assert.equal(
    isCharacterShortcutAllowed(
      { code: 'KeyW', altKey: true, shiftKey: true, metaKey: true },
      'alt-shift'
    ),
    false
  );

  // off mode: always rejected
  assert.equal(isCharacterShortcutAllowed({ code: 'KeyW' }, 'off'), false);
  assert.equal(
    isCharacterShortcutAllowed({ code: 'KeyW', altKey: true, shiftKey: true }, 'off'),
    false
  );
});

test('PhysicsEngineViewport gates KeyE/Q/F and WASD by shortcutMode, preserves non-character keys, ignores editable/interactive targets, and clears held keys on mode change (WCAG 2.1.4)', () => {
  // single-key mode: KeyE/Q/F actions and WASD movement accepted
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyE', key: 'e' }, 'single-key'),
    { ram: true, switchPlayer: false, pass: false, holdCode: null }
  );
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyQ', key: 'q' }, 'single-key'),
    { ram: false, switchPlayer: true, pass: false, holdCode: null }
  );
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyF', key: 'f' }, 'single-key'),
    { ram: false, switchPlayer: false, pass: true, holdCode: null }
  );
  // One-shot actions ignore key repeat, Ctrl/Meta, and Alt in single-key mode
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyE', key: 'e', repeat: true }, 'single-key'),
    { ram: false, switchPlayer: false, pass: false, holdCode: null }
  );
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyQ', key: 'q', ctrlKey: true }, 'single-key'),
    { ram: false, switchPlayer: false, pass: false, holdCode: null }
  );
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyF', key: 'f', altKey: true }, 'single-key'),
    { ram: false, switchPlayer: false, pass: false, holdCode: null }
  );
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) {
    assert.equal(
      resolvePhysicsViewportControlKeyDown({ code }, 'single-key').holdCode,
      code
    );
    assert.equal(
      resolvePhysicsViewportControlKeyDown({ code, shiftKey: true, repeat: true }, 'single-key')
        .holdCode,
      code
    );
    assert.equal(
      resolvePhysicsViewportControlKeyDown({ code, altKey: true }, 'single-key').holdCode,
      null
    );
    assert.equal(
      resolvePhysicsViewportControlKeyDown({ code, metaKey: true }, 'single-key').holdCode,
      null
    );
  }

  // alt-shift mode: bare character keys blocked, Alt+Shift accepted
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyE', key: 'e' }, 'alt-shift'),
    { ram: false, switchPlayer: false, pass: false, holdCode: null }
  );
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown(
      { code: 'KeyE', key: 'E', altKey: true, shiftKey: true },
      'alt-shift'
    ),
    { ram: true, switchPlayer: false, pass: false, holdCode: null }
  );
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown(
      { code: 'KeyQ', key: 'Q', altKey: true, shiftKey: true },
      'alt-shift'
    ),
    { ram: false, switchPlayer: true, pass: false, holdCode: null }
  );
  assert.deepEqual(
    resolvePhysicsViewportControlKeyDown(
      { code: 'KeyF', key: 'F', altKey: true, shiftKey: true },
      'alt-shift'
    ),
    { ram: false, switchPlayer: false, pass: true, holdCode: null }
  );
  assert.equal(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyW' }, 'alt-shift').holdCode,
    null
  );
  assert.equal(
    resolvePhysicsViewportControlKeyDown({ code: 'KeyW', altKey: true }, 'alt-shift').holdCode,
    null
  );
  assert.equal(
    resolvePhysicsViewportControlKeyDown(
      { code: 'KeyD', altKey: true, shiftKey: true },
      'alt-shift'
    ).holdCode,
    'KeyD'
  );

  // off mode: all character keys blocked even with Alt+Shift
  for (const [code, key] of [
    ['KeyE', 'E'],
    ['KeyQ', 'Q'],
    ['KeyF', 'F'],
    ['KeyW', 'W'],
    ['KeyA', 'A'],
    ['KeyS', 'S'],
    ['KeyD', 'D'],
  ]) {
    assert.deepEqual(
      resolvePhysicsViewportControlKeyDown(
        { code, key, altKey: true, shiftKey: true },
        'off'
      ),
      { ram: false, switchPlayer: false, pass: false, holdCode: null }
    );
  }

  // Non-character keys (Arrow*, Space, Shift) stay active in all modes
  for (const mode of ['single-key', 'alt-shift', 'off'] as const) {
    for (const code of [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Space',
      'ShiftLeft',
      'ShiftRight',
    ]) {
      assert.equal(
        resolvePhysicsViewportControlKeyDown({ code }, mode).holdCode,
        code
      );
    }
  }

  // Editable and interactive targets are always ignored (event.target and activeElement)
  const editableDiv = {
    tagName: 'DIV',
    isContentEditable: true,
  } as unknown as EventTarget;
  const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;
  const buttonTarget = { tagName: 'BUTTON' } as unknown as EventTarget;
  const sliderTarget = {
    tagName: 'DIV',
    getAttribute: (name: string) => (name === 'role' ? 'slider' : null),
  } as unknown as EventTarget;

  for (const target of [editableDiv, inputTarget, buttonTarget, sliderTarget]) {
    assert.deepEqual(
      resolvePhysicsViewportControlKeyDown({ code: 'KeyE', key: 'e', target }, 'single-key'),
      { ram: false, switchPlayer: false, pass: false, holdCode: null }
    );
    assert.equal(
      resolvePhysicsViewportControlKeyDown({ code: 'KeyW', target }, 'single-key').holdCode,
      null
    );
    assert.equal(
      resolvePhysicsViewportControlKeyDown({ code: 'ArrowUp', target }, 'single-key').holdCode,
      null
    );
    assert.equal(
      resolvePhysicsViewportControlKeyDown({ code: 'KeyW' }, 'single-key', target).holdCode,
      null
    );
  }

  // Source verification for shared helper wiring and held-key cleanup on shortcutMode change
  const physicsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PhysicsEngineViewport.tsx'),
    'utf8'
  );
  assert.match(physicsSrc, /isCharacterShortcutAllowed/);
  assert.match(physicsSrc, /resolvePhysicsViewportControlKeyDown/);
  assert.match(
    physicsSrc,
    /useEffect\(\(\)\s*=>\s*\{\s*keysRef\.current\.clear\(\);\s*\},\s*\[shortcutMode\]\)/
  );
});

test('EcsGraphViewport gates KeyE dash and WASD/KeyF held keys by shortcutMode, preserves non-character keys, ignores editable/interactive targets, and clears held keys on mode change (WCAG 2.1.4)', () => {
  const emptyHeld = new Set<string>();
  const holdingE = new Set<string>(['KeyE']);
  const holdingSpace = new Set<string>(['Space']);

  // single-key mode: KeyE dash fires once when not already held; WASD and KeyF held allowed
  assert.deepEqual(
    resolveEcsViewportControlKeyDown({ code: 'KeyE', key: 'e' }, 'single-key', emptyHeld),
    { jumpJustPressed: false, dashJustPressed: true, holdCode: 'KeyE' }
  );
  assert.deepEqual(
    resolveEcsViewportControlKeyDown({ code: 'KeyE', key: 'e' }, 'single-key', holdingE),
    { jumpJustPressed: false, dashJustPressed: false, holdCode: 'KeyE' }
  );
  assert.deepEqual(
    resolveEcsViewportControlKeyDown(
      { code: 'KeyE', key: 'e', repeat: true },
      'single-key',
      emptyHeld
    ),
    { jumpJustPressed: false, dashJustPressed: false, holdCode: null }
  );
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF']) {
    assert.deepEqual(
      resolveEcsViewportControlKeyDown({ code }, 'single-key', emptyHeld),
      { jumpJustPressed: false, dashJustPressed: false, holdCode: code }
    );
    assert.equal(
      resolveEcsViewportControlKeyDown({ code, altKey: true }, 'single-key', emptyHeld).holdCode,
      null
    );
    assert.equal(
      resolveEcsViewportControlKeyDown({ code, ctrlKey: true }, 'single-key', emptyHeld).holdCode,
      null
    );
  }

  // alt-shift mode: bare character keys blocked, Alt+Shift accepted
  assert.deepEqual(
    resolveEcsViewportControlKeyDown({ code: 'KeyE', key: 'e' }, 'alt-shift', emptyHeld),
    { jumpJustPressed: false, dashJustPressed: false, holdCode: null }
  );
  assert.deepEqual(
    resolveEcsViewportControlKeyDown(
      { code: 'KeyE', key: 'E', altKey: true, shiftKey: true },
      'alt-shift',
      emptyHeld
    ),
    { jumpJustPressed: false, dashJustPressed: true, holdCode: 'KeyE' }
  );
  assert.deepEqual(
    resolveEcsViewportControlKeyDown(
      { code: 'KeyE', key: 'E', altKey: true, shiftKey: true },
      'alt-shift',
      holdingE
    ),
    { jumpJustPressed: false, dashJustPressed: false, holdCode: 'KeyE' }
  );
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF']) {
    assert.equal(
      resolveEcsViewportControlKeyDown({ code }, 'alt-shift', emptyHeld).holdCode,
      null
    );
    assert.equal(
      resolveEcsViewportControlKeyDown(
        { code, altKey: true, shiftKey: true },
        'alt-shift',
        emptyHeld
      ).holdCode,
      code
    );
  }

  // off mode: all character keys blocked even with Alt+Shift
  for (const [code, key] of [
    ['KeyE', 'E'],
    ['KeyW', 'W'],
    ['KeyA', 'A'],
    ['KeyS', 'S'],
    ['KeyD', 'D'],
    ['KeyF', 'F'],
  ]) {
    assert.deepEqual(
      resolveEcsViewportControlKeyDown(
        { code, key, altKey: true, shiftKey: true },
        'off',
        emptyHeld
      ),
      { jumpJustPressed: false, dashJustPressed: false, holdCode: null }
    );
  }

  // Non-character keys (Arrow*, Space, Shift) stay active in all modes
  for (const mode of ['single-key', 'alt-shift', 'off'] as const) {
    assert.deepEqual(
      resolveEcsViewportControlKeyDown({ code: 'Space' }, mode, emptyHeld),
      { jumpJustPressed: true, dashJustPressed: false, holdCode: 'Space' }
    );
    assert.deepEqual(
      resolveEcsViewportControlKeyDown({ code: 'Space' }, mode, holdingSpace),
      { jumpJustPressed: false, dashJustPressed: false, holdCode: 'Space' }
    );
    for (const code of [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ShiftLeft',
      'ShiftRight',
    ]) {
      assert.deepEqual(
        resolveEcsViewportControlKeyDown({ code }, mode, emptyHeld),
        { jumpJustPressed: false, dashJustPressed: false, holdCode: code }
      );
    }
  }

  // Editable and interactive targets are always ignored (event.target and activeElement)
  const editableDiv = {
    tagName: 'DIV',
    isContentEditable: true,
  } as unknown as EventTarget;
  const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;
  const buttonTarget = { tagName: 'BUTTON' } as unknown as EventTarget;
  const sliderTarget = {
    tagName: 'DIV',
    getAttribute: (name: string) => (name === 'role' ? 'slider' : null),
  } as unknown as EventTarget;

  for (const target of [editableDiv, inputTarget, buttonTarget, sliderTarget]) {
    assert.deepEqual(
      resolveEcsViewportControlKeyDown({ code: 'KeyE', key: 'e', target }, 'single-key', emptyHeld),
      { jumpJustPressed: false, dashJustPressed: false, holdCode: null }
    );
    assert.deepEqual(
      resolveEcsViewportControlKeyDown({ code: 'KeyF', target }, 'single-key', emptyHeld),
      { jumpJustPressed: false, dashJustPressed: false, holdCode: null }
    );
    assert.deepEqual(
      resolveEcsViewportControlKeyDown({ code: 'Space', target }, 'single-key', emptyHeld),
      { jumpJustPressed: false, dashJustPressed: false, holdCode: null }
    );
    assert.deepEqual(
      resolveEcsViewportControlKeyDown({ code: 'KeyW' }, 'single-key', emptyHeld, target),
      { jumpJustPressed: false, dashJustPressed: false, holdCode: null }
    );
  }

  // Source verification for shared helper wiring and held-key cleanup on shortcutMode change
  const ecsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/EcsGraphViewport.tsx'),
    'utf8'
  );
  assert.match(ecsSrc, /isCharacterShortcutAllowed/);
  assert.match(ecsSrc, /resolveEcsViewportControlKeyDown/);
  assert.match(
    ecsSrc,
    /useEffect\(\(\)\s*=>\s*\{\s*keysHeldRef\.current\.clear\(\);\s*\},\s*\[shortcutMode\]\)/
  );
});

test('WCAG 1.3.1: ViewportOverlayFrame landmark naming, modal/drawer landmarks, and UnifiedHubLanding filter groups', () => {
  // Compile-time ViewportOverlayFrame landmark naming contract check (never executed)
  const _assertViewportOverlayFrameContract = () => {
    // @ts-expect-error Default as="aside" requires aria-label or aria-labelledby
    const missingDefaultAsideName: ViewportOverlayFrameProps = {
      children: null,
    };
    // @ts-expect-error Explicit as="aside" requires aria-label or aria-labelledby
    const missingExplicitAsideName: ViewportOverlayFrameProps = {
      as: 'aside',
      children: null,
    };
    // @ts-expect-error as="aside" forbids passing both aria-label and aria-labelledby
    const bothAsideNames: ViewportOverlayFrameProps = {
      as: 'aside',
      'aria-label': 'Inspector',
      'aria-labelledby': 'inspector-title',
      children: null,
    };
    const validDivWithoutLabel: ViewportOverlayFrameProps = {
      as: 'div',
      children: null,
    };
    const validAsideWithLabel: ViewportOverlayFrameProps = {
      as: 'aside',
      'aria-label': 'Inspector',
      children: null,
    };
    const validAsideWithLabelledBy: ViewportOverlayFrameProps = {
      'aria-labelledby': 'inspector-title',
      children: null,
    };
    return [
      missingDefaultAsideName,
      missingExplicitAsideName,
      bothAsideNames,
      validDivWithoutLabel,
      validAsideWithLabel,
      validAsideWithLabelledBy,
    ];
  };
  assert.equal(typeof _assertViewportOverlayFrameContract, 'function');

  const noop = () => {};
  const asyncNoop = async () => {};
  const initialState = createInitialNorthBarnMultiStudioState();

  // 1. ContinuityVaultInspectorModal: no <header> inside dialog and labeled <aside> metadata landmark
  const sampleEntity = initialState.studios.film.vaultEntities[0];
  assert.ok(sampleEntity, 'Sample film vault entity must exist');
  const inspectorModalHtml = renderToStaticMarkup(
    React.createElement(ContinuityVaultInspectorModal, {
      entity: sampleEntity,
      onClose: noop,
      onTogglePin: noop,
      onOpenInStudio: noop,
    })
  );
  assert.doesNotMatch(
    inspectorModalHtml,
    /<header\b/i,
    'ContinuityVaultInspectorModal must not create a duplicate banner landmark via <header>'
  );
  assert.match(
    inspectorModalHtml,
    /<aside\b[^>]*aria-labelledby="continuity-vault-metadata-heading"/,
    'ContinuityVaultInspectorModal metadata <aside> must be labeled by continuity-vault-metadata-heading'
  );
  assert.match(
    inspectorModalHtml,
    /<h3\b[^>]*id="continuity-vault-metadata-heading"[^>]*>Continuity Vault Metadata<\/h3>/,
    'ContinuityVaultInspectorModal metadata heading must expose id="continuity-vault-metadata-heading"'
  );

  // 2. SqliteSyncInspectorDrawer: modal mode uses <div> + inner dialog; docked mode uses labeled <aside>
  const commonDrawerProps = {
    open: true,
    onClose: noop,
    sqliteStatus: null,
    sqliteSaveError: null,
    unsavedRoomStudios: [],
    readOnlyMode: false,
    onToggleReadOnlyMode: noop,
    onRefreshStatus: asyncNoop,
    onDismissSaveError: noop,
    onExportSnapshot: noop,
    walLog: [],
    verifiedProofCount: 0,
  };
  const modalDrawerHtml = renderToStaticMarkup(
    React.createElement(SqliteSyncInspectorDrawer, {
      ...commonDrawerProps,
      docked: false,
    })
  );
  assert.doesNotMatch(
    modalDrawerHtml,
    /<aside\b/i,
    'SqliteSyncInspectorDrawer modal mode must render ViewportOverlayFrame as <div>, not <aside>'
  );
  assert.match(
    modalDrawerHtml,
    /<div\b[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="sqlite-inspector-title"/,
    'SqliteSyncInspectorDrawer modal mode must keep role="dialog", aria-modal="true", and aria-labelledby on inner container'
  );

  const dockedDrawerHtml = renderToStaticMarkup(
    React.createElement(SqliteSyncInspectorDrawer, {
      ...commonDrawerProps,
      docked: true,
    })
  );
  assert.match(
    dockedDrawerHtml,
    /<aside\b[^>]*aria-labelledby="sqlite-inspector-title"/,
    'SqliteSyncInspectorDrawer docked mode must render outer <aside aria-labelledby="sqlite-inspector-title">'
  );
  assert.doesNotMatch(
    dockedDrawerHtml,
    /role="dialog"/,
    'SqliteSyncInspectorDrawer docked mode must omit role="dialog"'
  );
  assert.doesNotMatch(
    dockedDrawerHtml,
    /aria-modal="true"/,
    'SqliteSyncInspectorDrawer docked mode must omit aria-modal'
  );

  // 3. UnifiedHubLanding: both studio filter bars wrapped in distinct labeled role="group" containers
  const hubHtml = renderToStaticMarkup(
    React.createElement(UnifiedHubLanding, {
      state: initialState,
      driveConnected: false,
      driveUserEmail: null,
      driveAuthBusy: false,
      driveScanBusy: false,
      driveError: null,
      driveScan: null,
      driveSearchResults: null,
      sqliteSyncedCount: 0,
      hubJarvisBusy: false,
      onOpenStudio: noop,
      onOpen3DCinemaStage: noop,
      onOpen3DSculptor: noop,
      onOpen3DGameEngine: noop,
      onGoogleSignIn: noop,
      onGoogleSignOut: noop,
      onScanDrive: noop,
      onSearchDrive: noop,
      onImportDriveToStudio: noop,
      onAddPermanentNote: noop,
      onDeletePermanentNote: noop,
      onCreateOrAutoProduceProject: noop,
      onToggleStageMagicArm: () => null,
      onChangeGameRuleFence: noop,
      onMarkOsProofDone: noop,
      onBounceOsProof: noop,
      onTestTaskGuardSpoofBlock: noop,
      onToggleHubJarvis: noop,
      onSendHubJarvisMessage: noop,
      onStopHubJarvis: noop,
    })
  );
  const continuityFilterGroup = hubHtml.match(
    /<div\b[^>]*role="group"[^>]*aria-label="Filter continuity sheets by studio"[^>]*>([\s\S]*?)<\/div>/
  );
  assert.ok(
    continuityFilterGroup,
    'UnifiedHubLanding Continuity Vault studio filters must be grouped with role="group" and aria-label'
  );
  assert.equal(
    (continuityFilterGroup[1].match(/<button\b[^>]*aria-pressed=/g) ?? []).length,
    4,
    'Continuity Vault studio filter group must contain all 4 studio toggle buttons'
  );

  const magicFilterGroup = hubHtml.match(
    /<div\b[^>]*role="group"[^>]*aria-label="Filter stage magic tricks by studio"[^>]*>([\s\S]*?)<\/div>/
  );
  assert.ok(
    magicFilterGroup,
    'UnifiedHubLanding Stage Magic studio filters must be grouped with role="group" and aria-label'
  );
  assert.equal(
    (magicFilterGroup[1].match(/<button\b[^>]*aria-pressed=/g) ?? []).length,
    4,
    'Stage Magic studio filter group must contain all 4 studio toggle buttons'
  );
});

test('ToggleButton supports srContext in both pressed and current modes, trims whitespace, and omits span when empty (WCAG 2.2 SC 2.5.3 / SC 2.4.6)', () => {
  const pressedWithContext = renderToStaticMarkup(
    React.createElement(
      ToggleButton,
      { pressed: false, srContext: '  for Hit Stop Freeze  ' },
      'Arm'
    )
  );
  assert.match(pressedWithContext, /<button\b[^>]*type="button"/);
  assert.match(pressedWithContext, /aria-pressed="false"/);
  assert.doesNotMatch(pressedWithContext, /\bsrcontext=/i);
  assert.doesNotMatch(pressedWithContext, /\baria-label=/);
  assert.match(
    pressedWithContext,
    />Arm<span class="sr-only"> for Hit Stop Freeze<\/span><\/button>/,
    'ToggleButton (pressed) must append trimmed srContext in an sr-only span with leading whitespace after children'
  );

  const pressedEmptyContext = renderToStaticMarkup(
    React.createElement(
      ToggleButton,
      { pressed: true, srContext: '   ' },
      'Armed'
    )
  );
  assert.doesNotMatch(
    pressedEmptyContext,
    /\bsr-only\b/,
    'ToggleButton (pressed) must omit sr-only span when srContext is empty or whitespace-only'
  );

  const currentWithContext = renderToStaticMarkup(
    React.createElement(
      ToggleButton,
      { current: 'step', srContext: '  in Film Studio pipeline  ' },
      'Stage 1'
    )
  );
  assert.match(currentWithContext, /aria-current="step"/);
  assert.doesNotMatch(currentWithContext, /\bsrcontext=/i);
  assert.match(
    currentWithContext,
    />Stage 1<span class="sr-only"> in Film Studio pipeline<\/span><\/button>/,
    'ToggleButton (current) must append trimmed srContext in an sr-only span with leading whitespace after children'
  );

  const currentEmptyContext = renderToStaticMarkup(
    React.createElement(
      ToggleButton,
      { current: false, srContext: '' },
      'Stage 2'
    )
  );
  assert.doesNotMatch(
    currentEmptyContext,
    /\bsr-only\b/,
    'ToggleButton (current) must omit sr-only span when srContext is empty'
  );
});

test('WCAG 2.2 SC 2.5.3 Label in Name & SC 2.4.6 Headings and Labels: workbench controls and repeated Studio actions preserve visible labels with srContext', () => {
  // 1. CharacterForgeModal: native <label> association without mismatched aria-label overrides
  const forgeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CharacterForgeModal.tsx'),
    'utf8'
  );
  for (const forbidden of [
    'aria-label="Gown trim color"',
    'aria-label="Hair and braid color"',
    'aria-label="Target WorldViewport character slot"',
    'aria-label="Animation clip to play on mount"',
  ]) {
    assert.ok(
      !forgeSrc.includes(forbidden),
      `CharacterForgeModal.tsx must not contain mismatched override ${forbidden}`
    );
  }
  assert.match(
    forgeSrc,
    /Gold Trim<span className="sr-only"> color<\/span>/,
    'CharacterForgeModal Gold Trim label must append sr-only color context'
  );
  assert.match(
    forgeSrc,
    /Hair \/ Braids<span className="sr-only"> color<\/span>/,
    'CharacterForgeModal Hair / Braids label must append sr-only color context'
  );

  // 2. EngineDock (-1f / +1f) and FilmDirectorPanel (Play Film / Pause)
  const engineDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/EngineDock.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    engineDockSrc,
    /aria-label="Step backward one frame"/,
    'EngineDock.tsx must not override -1f with mismatched aria-label'
  );
  assert.doesNotMatch(
    engineDockSrc,
    /aria-label="Step forward one frame"/,
    'EngineDock.tsx must not override +1f with mismatched aria-label'
  );
  assert.match(
    engineDockSrc,
    /<CompactPillButton\b(?:(?!<\/CompactPillButton>)[\s\S])*?srContext="step backward one frame"[\s\S]*?-1f\s*<\/CompactPillButton>/
  );
  assert.match(
    engineDockSrc,
    /<CompactPillButton\b(?:(?!<\/CompactPillButton>)[\s\S])*?srContext="step forward one frame"[\s\S]*?\+1f\s*<\/CompactPillButton>/
  );

  const filmDirectorSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/FilmDirectorPanel.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    filmDirectorSrc,
    /aria-label=\{playing \? 'Pause directed film' : 'Play directed film'\}/,
    'FilmDirectorPanel.tsx must not override Play Film / Pause with mismatched aria-label'
  );
  assert.match(
    filmDirectorSrc,
    /<CompactPillButton\b(?:(?!<\/CompactPillButton>)[\s\S])*?onClick=\{onTogglePlay\}[\s\S]*?srContext="directed film"[\s\S]*?\{playing \? 'Pause' : 'Play Film'\}[\s\S]*?<\/CompactPillButton>/
  );

  // 3. StudioDock & WorldDock collapsed Show Controls buttons
  const studioDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StudioDock.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    studioDockSrc,
    /aria-label="Show studio controls"/,
    'StudioDock.tsx collapsed toggle must not use mismatched aria-label'
  );
  assert.match(
    studioDockSrc,
    /<span className="md:sr-only">Show Controls<\/span>\s*<span className="sr-only"> for studio<\/span>/,
    'StudioDock.tsx collapsed toggle must expose Show Controls with sr-only studio context'
  );

  const worldDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WorldDock.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    worldDockSrc,
    /aria-label="Show world controls"/,
    'WorldDock.tsx collapsed toggle must not use mismatched aria-label'
  );
  assert.match(
    worldDockSrc,
    /<span className="md:sr-only">Show Controls<\/span>\s*<span className="sr-only"> for world<\/span>/,
    'WorldDock.tsx collapsed toggle must expose Show Controls with sr-only world context'
  );

  // 4. PhysicsEngineViewport Time-Travel button
  const physicsViewportSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PhysicsEngineViewport.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    physicsViewportSrc,
    /aria-label="Freeze and open Time-Travel"/,
    'PhysicsEngineViewport.tsx must not override Time-Travel with mismatched aria-label'
  );
  assert.match(
    physicsViewportSrc,
    /Time-Travel[\s\S]*?<span className="sr-only"> freeze and scrub simulation<\/span>/,
    'PhysicsEngineViewport.tsx Time-Travel button must append sr-only context after visible label'
  );

  // 5. GameStudioWorkspace Stage 5 repeated Arm/Armed ToggleButtons
  const gameWorkspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/GameStudioWorkspace.tsx'),
    'utf8'
  );
  assert.match(
    gameWorkspaceSrc,
    /<ToggleButton\b(?:(?!<\/ToggleButton>)[\s\S])*?pressed=\{armed\}[\s\S]*?srContext=\{`for \$\{trick\.title\}`\}[\s\S]*?Armed <span aria-hidden="true">✓<\/span>[\s\S]*?'Arm'[\s\S]*?<\/ToggleButton>/,
    'GameStudioWorkspace Stage 5 Arm/Armed ToggleButton must pass item-scoped srContext and mark decorative checkmark aria-hidden="true"'
  );

  // 6. FilmStudioWorkspace repeated Apply and Remove CompactPillButtons
  const filmWorkspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );
  assert.match(
    filmWorkspaceSrc,
    /<CompactPillButton\b(?:(?!<\/CompactPillButton>)[\s\S])*?onClick=\{\(\) => handleApplyVisualIdea\(idea\)\}[\s\S]*?srContext=\{`for \$\{idea\.title\}`\}[\s\S]*?Apply\s*<\/CompactPillButton>/,
    'FilmStudioWorkspace repeated Apply buttons must pass item-scoped srContext'
  );
  assert.match(
    filmWorkspaceSrc,
    /<CompactPillButton\b(?:(?!<\/CompactPillButton>)[\s\S])*?srContext=\{`for \$\{lk\.triggerLabel\} beat lock`\}[\s\S]*?Remove\s*<\/CompactPillButton>/,
    'FilmStudioWorkspace repeated Remove beat lock buttons must pass item-scoped srContext'
  );
});

test('StatusAlertPair, FilterResultStatus, and StatusRegion variant-mutation guard enforce WCAG 2.2 SC 4.1.3', () => {
  // 1. Variant mutation guard predicate
  assert.equal(shouldWarnStatusRegionVariantMutation('status', 'status'), false);
  assert.equal(shouldWarnStatusRegionVariantMutation('alert', 'alert'), false);
  assert.equal(shouldWarnStatusRegionVariantMutation('status', 'alert'), true);
  assert.equal(shouldWarnStatusRegionVariantMutation('alert', 'status'), true);

  // 2. StatusAlertPair pre-mounts both polite status and assertive alert regions with !m-0 when empty
  const emptyPairHtml = renderToStaticMarkup(React.createElement(StatusAlertPair, {}));
  assert.match(emptyPairHtml, /role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
  assert.match(emptyPairHtml, /role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"/);
  assert.equal((emptyPairHtml.match(/!m-0/g) ?? []).length, 2);
  assert.doesNotMatch(emptyPairHtml, /display\s*:\s*none/i);
  assert.doesNotMatch(emptyPairHtml, /\bhidden\b/i);

  // Status populated while alert stays collapsed & mounted
  const statusPairHtml = renderToStaticMarkup(
    React.createElement(StatusAlertPair, {
      status: React.createElement('p', null, 'Pod healthy (48 GB)'),
      alert: null,
    })
  );
  assert.ok(statusPairHtml.includes('Pod healthy (48 GB)'));
  assert.equal((statusPairHtml.match(/!m-0/g) ?? []).length, 1);

  // Alert populated while status stays collapsed & mounted
  const alertPairHtml = renderToStaticMarkup(
    React.createElement(StatusAlertPair, {
      status: null,
      alert: React.createElement('p', null, 'Export failed'),
    })
  );
  assert.ok(alertPairHtml.includes('Export failed'));
  assert.equal((alertPairHtml.match(/!m-0/g) ?? []).length, 1);

  // 3. FilterResultStatus formats singular/plural and renders empty, sr-only count, or visible empty state
  assert.equal(
    formatFilterResultAnnouncement(1, 'permanent rule'),
    'Showing 1 matching permanent rule.'
  );
  assert.equal(
    formatFilterResultAnnouncement(4, 'permanent rule'),
    'Showing 4 matching permanent rules.'
  );
  assert.equal(
    formatFilterResultAnnouncement(2, 'entry', 'entries'),
    'Showing 2 matching entries.'
  );

  const unfilteredHtml = renderToStaticMarkup(
    React.createElement(FilterResultStatus, {
      count: 6,
      isFiltered: false,
      itemLabel: 'continuity sheet',
    })
  );
  assert.match(unfilteredHtml, /role="status"[^>]*aria-live="polite"/);
  assert.match(unfilteredHtml, /!m-0/);
  assert.doesNotMatch(unfilteredHtml, /Showing 6 matching/);

  const filteredHtml = renderToStaticMarkup(
    React.createElement(FilterResultStatus, {
      count: 1,
      isFiltered: true,
      itemLabel: 'stage magic trick',
    })
  );
  assert.match(filteredHtml, /role="status"[^>]*aria-live="polite"/);
  assert.match(filteredHtml, /class="sr-only"/);
  assert.ok(filteredHtml.includes('Showing 1 matching stage magic trick.'));

  const zeroResultsHtml = renderToStaticMarkup(
    React.createElement(FilterResultStatus, {
      count: 0,
      isFiltered: true,
      itemLabel: 'permanent rule',
      emptyMessage: 'No permanent rules matched "zzz".',
      onReset: () => {},
    })
  );
  assert.match(zeroResultsHtml, /role="status"[^>]*aria-live="polite"/);
  assert.ok(zeroResultsHtml.includes('No permanent rules matched &quot;zzz&quot;.'));
  assert.ok(zeroResultsHtml.includes('Reset Filters'));
  assert.match(zeroResultsHtml, /min-h-\[44px\]/);
});

test('All 11 SC 4.1.3 migrated components forbid raw live roles, conditional mounting, and dynamic StatusRegion variant mutation', () => {
  const elevenLiveRegionComponents = [
    'src/components/northbarn/FilmStudioWorkspace.tsx',
    'src/components/northbarn/AppWebStudioWorkspace.tsx',
    'src/components/northbarn/UnifiedHubLanding.tsx',
    'src/components/StudioViewport.tsx',
    'src/components/WorldViewport.tsx',
    'src/components/PhysicsEngineViewport.tsx',
    'src/components/StudioDock.tsx',
    'src/components/WorldDock.tsx',
    'src/components/EngineDock.tsx',
    'src/components/CloudGpuDrawer.tsx',
    'src/components/ExportModal.tsx',
  ];

  for (const rel of elevenLiveRegionComponents) {
    const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.doesNotMatch(
      src,
      /role="(?:alert|status)"/,
      `${rel} must use StatusRegion / StatusAlertPair / FilterResultStatus / FormField instead of raw role="alert" or role="status"`
    );
    assert.doesNotMatch(
      src,
      /(?:&&|[?:])\s*\(?\s*<(?:StatusRegion|StatusAlertPair|FilterResultStatus)\b/,
      `${rel} must not conditionally mount live region primitives; keep them always mounted with collapseWhenEmpty`
    );
    assert.doesNotMatch(
      src,
      /<StatusRegion\b[^>]*\bvariant=\{/,
      `${rel} must not pass a dynamic variant={...} expression to StatusRegion; use StatusAlertPair instead`
    );
  }

  // Targeted structural checks for each migrated component
  const filmSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );
  assert.ok(
    (filmSrc.match(/<StatusAlertPair\b/g) ?? []).length >= 2,
    'FilmStudioWorkspace must use StatusAlertPair for Stage 5 pod probe and dispatch notices'
  );

  const appWebSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/AppWebStudioWorkspace.tsx'),
    'utf8'
  );
  assert.match(
    appWebSrc,
    /<StatusAlertPair[\s\S]*?uiStateMode === 'loading'[\s\S]*?uiStateMode === 'error'/,
    'AppWebStudioWorkspace Stage 4 must wrap loading and SQLite error states in StatusAlertPair'
  );

  const hubSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/UnifiedHubLanding.tsx'),
    'utf8'
  );
  assert.equal(
    (hubSrc.match(/<FilterResultStatus\b/g) ?? []).length,
    3,
    'UnifiedHubLanding must render FilterResultStatus for all 3 live filter lists (notes, continuity assets, stage magic)'
  );

  for (const vp of ['src/components/StudioViewport.tsx', 'src/components/WorldViewport.tsx']) {
    const src = fs.readFileSync(path.resolve(process.cwd(), vp), 'utf8');
    assert.match(
      src,
      /<StatusRegion variant="alert" collapseWhenEmpty>\s*\{contextLost &&/,
      `${vp} must pre-mount an alert StatusRegion for WebGL context-loss recovery`
    );
  }

  const physicsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PhysicsEngineViewport.tsx'),
    'utf8'
  );
  assert.match(
    physicsSrc,
    /<StatusRegion variant="status" collapseWhenEmpty>\s*\{coachTip &&/,
    'PhysicsEngineViewport must pre-mount a status StatusRegion for coachTip'
  );
  assert.match(
    physicsSrc,
    /<StatusRegion variant="status" collapseWhenEmpty>\s*\{bannerText &&/,
    'PhysicsEngineViewport must pre-mount a status StatusRegion for bannerText'
  );
  assert.match(
    physicsSrc,
    /COACH_TIP_ANNOUNCE_MIN_INTERVAL_MS/,
    'PhysicsEngineViewport must throttle rapid coachTip updates from 60fps simulation ticks'
  );

  const studioDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StudioDock.tsx'),
    'utf8'
  );
  assert.match(
    studioDockSrc,
    /<StatusRegion variant="status" as="span" collapseWhenEmpty>\s*\{lastCoEvolve &&/,
    'StudioDock must pre-mount a status StatusRegion for lastCoEvolve'
  );
  assert.match(
    studioDockSrc,
    /<StatusRegion variant="status" as="span" collapseWhenEmpty>\s*\{relaxNote &&/,
    'StudioDock must pre-mount a status StatusRegion for relaxNote'
  );

  const worldDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WorldDock.tsx'),
    'utf8'
  );
  assert.match(
    worldDockSrc,
    /<StatusRegion variant="status" collapseWhenEmpty>\s*\{lastGeologyResult &&/,
    'WorldDock must pre-mount a status StatusRegion for lastGeologyResult'
  );

  const engineDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/EngineDock.tsx'),
    'utf8'
  );
  assert.match(
    engineDockSrc,
    /<StatusRegion variant="status" collapseWhenEmpty>\s*\{lastTrainResult &&/,
    'EngineDock must pre-mount a status StatusRegion for lastTrainResult'
  );

  const cloudSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CloudGpuDrawer.tsx'),
    'utf8'
  );
  assert.match(
    cloudSrc,
    /<StatusAlertPair[\s\S]*?vram-tier-summary[\s\S]*?under_48gb_warning/,
    'CloudGpuDrawer must wrap pod probe telemetry verdicts with StatusAlertPair'
  );

  const exportSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ExportModal.tsx'),
    'utf8'
  );
  assert.match(
    exportSrc,
    /<StatusAlertPair[\s\S]*?statusMessage[\s\S]*?errorMessage/,
    'ExportModal must use StatusAlertPair for split statusMessage and errorMessage'
  );
});

test('ToggleButton standardization and explicit container roles enforce WCAG 4.1.2, 4.1.3, and 1.1.1 across all 7 affected components', () => {
  const noop = () => {};
  const asyncNoop = async () => {};

  // 1. ControlVideoPreview: state-invariant label + aria-label + aria-hidden icon
  const previewPlayingHtml = renderToStaticMarkup(
    React.createElement(ControlVideoPreview, {
      src: 'blob:preview',
      label: 'Shot 1 preview',
      reducedMotionOverride: false,
    })
  );
  const previewPausedHtml = renderToStaticMarkup(
    React.createElement(ControlVideoPreview, {
      src: 'blob:preview',
      label: 'Shot 1 preview',
      reducedMotionOverride: true,
    })
  );
  assert.match(
    previewPlayingHtml,
    /<button[^>]*aria-pressed="false"[^>]*aria-label="Pause Shot 1 preview"[^>]*><span aria-hidden="true">⏸ <\/span>Pause preview<\/button>/
  );
  assert.match(
    previewPausedHtml,
    /<button[^>]*aria-pressed="true"[^>]*aria-label="Pause Shot 1 preview"[^>]*><span aria-hidden="true">▶ <\/span>Pause preview<\/button>/
  );

  // 2. UnifiedHubLanding: state-invariant Pause animation & Clear-Cup Reveal via ToggleButton
  const hubSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/UnifiedHubLanding.tsx'),
    'utf8'
  );
  assert.match(
    hubSrc,
    /<ToggleButton[\s\S]*?pressed=\{sandboxPaused\}[\s\S]*?Pause animation[\s\S]*?<\/ToggleButton>/
  );
  assert.match(
    hubSrc,
    /<ToggleButton[\s\S]*?pressed=\{clearCupReveal\}[\s\S]*?Clear-Cup Reveal[\s\S]*?<\/ToggleButton>/
  );
  assert.doesNotMatch(hubSrc, /Play animation/);
  assert.doesNotMatch(hubSrc, /Magician Mode \(Illusion ON\)/);
  assert.doesNotMatch(hubSrc, /Clear-Cup Reveal \(Mechanism Exposed\)/);

  // 3. JarvisSideSnapDock: SSR check for state-invariant Float Panel ToggleButton
  const initialState = createInitialNorthBarnMultiStudioState();
  const baseJarvisProps = {
    open: true,
    activeTab: 'jarvis' as const,
    widthPx: 380,
    room: initialState.studios.film,
    permanentNotes: [],
    driveFiles: [],
    driveConnected: false,
    jarvisBusy: false,
    jarvisError: null,
    onSelectTab: noop,
    onChangeWidthPx: noop,
    onToggleFloating: noop,
    onClose: noop,
    onSendMessage: noop,
    onStopJarvis: noop,
    onAddPermanentMemory: noop,
    onAutoFinishAllStages: noop,
    onImportDriveFileToVault: noop,
    onTogglePinVaultEntity: noop,
    onUpdateTeaMix: noop,
    onOpen3DSculptorWithAngle: noop,
    onGoogleSignIn: noop,
  };
  const dockedJarvisHtml = renderToStaticMarkup(
    React.createElement(JarvisSideSnapDock, { ...baseJarvisProps, floating: false })
  );
  const floatingJarvisHtml = renderToStaticMarkup(
    React.createElement(JarvisSideSnapDock, { ...baseJarvisProps, floating: true })
  );
  assert.match(
    dockedJarvisHtml,
    /<button[^>]*aria-pressed="false"[^>]*>Float Panel<\/button>/
  );
  assert.match(
    floatingJarvisHtml,
    /<button[^>]*aria-pressed="true"[^>]*><span aria-hidden="true">✓ <\/span>Float Panel<\/button>/
  );
  assert.doesNotMatch(dockedJarvisHtml, />Move</);
  assert.doesNotMatch(floatingJarvisHtml, />Snap Right</);
  const jarvisSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/JarvisSideSnapDock.tsx'),
    'utf8'
  );
  assert.match(jarvisSrc, /import\s+\{[^}]*\bToggleButton\b[^}]*\}\s+from\s+'\.\.\/ui\/ToggleButton'/);
  assert.match(jarvisSrc, /<ToggleButton[\s\S]*?pressed=\{floating\}[\s\S]*?Float Panel/);

  // 4. StudioDock: TSL Flow uses ToggleButton pressed={Boolean(gpuFlowField)} + aria-hidden checkmark
  const studioDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StudioDock.tsx'),
    'utf8'
  );
  assert.match(
    studioDockSrc,
    /<ToggleButton[\s\S]*?pressed=\{Boolean\(gpuFlowField\)\}[\s\S]*?<span aria-hidden="true">✓ <\/span>[\s\S]*?TSL Flow[\s\S]*?<\/ToggleButton>/
  );

  // 5. WorldDock: SSR + static checks for all 4 toggles (On Stage, Outdoor Fauna, NavMesh Overlay, NavMesh)
  const sampleWorld = WORLD_ARCHETYPES[0]!;
  const compiledWorld = compileWorldScene(sampleWorld);
  const baseWorldDockProps = {
    onSelectTab: noop,
    collapsed: false,
    onToggleCollapsed: noop,
    world: sampleWorld,
    compiled: compiledWorld,
    isDarkSky: true,
    stageConfig: { ...DEFAULT_CINEMA_STAGE_CONFIG, mode: 'outdoor_world' as const },
    onChangeStageConfig: noop,
    sculptActorLabel: 'Hero Sculpt',
    latestShotPack: null,
    onCaptureShotPack: noop,
    onSendShotPackToCloudGpu: noop,
    onReplaceWorld: noop,
    onSampleLatent: noop,
    latentBlendSummary: 'Default',
    onSynthesizeWorld: asyncNoop,
    synthesizing: false,
    synthError: null,
    lastSynthMeta: null,
    onToggleDiagnostics: noop,
    onCoEvolveGeology: noop,
    lastGeologyResult: null,
    cinema: DEFAULT_CINEMA_STATE,
    onChangeCinema: noop,
    onToggleCinemaPlay: noop,
    onToggleLiveActors: noop,
    onResetOverview: noop,
    onFocusLandmark: noop,
    onExitPlaytest: noop,
    onSendWorldToGameEngine: noop,
    filmProject: createDefaultMusicVideoFilmProject(),
    onChangeFilmProject: noop,
    filmPlaying: false,
    onToggleFilmPlay: noop,
    onSeekFilmPlayhead: noop,
    onBakeSceneToRealismOverlay: asyncNoop,
    onExportDirectedMovie: asyncNoop,
  };
  const worldStageHtml = renderToStaticMarkup(
    React.createElement(WorldDock, {
      ...baseWorldDockProps,
      activeTab: 'stage',
      showDiagnostics: false,
      liveActors: false,
    })
  );
  assert.match(
    worldStageHtml,
    /<button[^>]*aria-pressed="true"[^>]*><span aria-hidden="true">✓ <\/span>On Stage<\/button>/
  );
  assert.doesNotMatch(worldStageHtml, />Muted</);

  const worldLatentHtml = renderToStaticMarkup(
    React.createElement(WorldDock, {
      ...baseWorldDockProps,
      activeTab: 'latent',
      showDiagnostics: false,
      liveActors: true,
    })
  );
  assert.match(
    worldLatentHtml,
    /<button[^>]*aria-pressed="true"[^>]*><span aria-hidden="true">✓ <\/span>Outdoor Fauna<\/button>/
  );

  const worldGeologyHtml = renderToStaticMarkup(
    React.createElement(WorldDock, {
      ...baseWorldDockProps,
      activeTab: 'geology',
      showDiagnostics: true,
      liveActors: false,
    })
  );
  assert.match(
    worldGeologyHtml,
    /<button[^>]*aria-pressed="true"[^>]*><span aria-hidden="true">✓ <\/span>NavMesh Overlay<\/button>/
  );

  const worldPlaytestHtml = renderToStaticMarkup(
    React.createElement(WorldDock, {
      ...baseWorldDockProps,
      activeTab: 'playtest',
      showDiagnostics: true,
      liveActors: false,
    })
  );
  assert.match(
    worldPlaytestHtml,
    /<button[^>]*aria-pressed="true"[^>]*><span aria-hidden="true">✓ <\/span>NavMesh<\/button>/
  );

  const worldDockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WorldDock.tsx'),
    'utf8'
  );
  assert.doesNotMatch(worldDockSrc, /Outdoor Fauna: On|Outdoor Fauna: Off/);
  assert.doesNotMatch(worldDockSrc, /NavMesh Overlay: On|NavMesh Overlay: Off/);
  assert.doesNotMatch(worldDockSrc, /NavMesh: On|NavMesh: Off/);
  assert.doesNotMatch(worldDockSrc, /\? 'On Stage' : 'Muted'/);

  // 6. AppWebStudioWorkspace: loading preview uses StatusRegion variant="status" with aria-busy="true"
  const appWorkspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/AppWebStudioWorkspace.tsx'),
    'utf8'
  );
  assert.match(
    appWorkspaceSrc,
    /<StatusRegion[\s\S]*?variant="status"[\s\S]*?aria-busy=\{uiStateMode === 'loading' \? 'true' : undefined\}[\s\S]*?aria-label="Loading prototype records preview"/
  );
  assert.doesNotMatch(
    appWorkspaceSrc,
    /<div[\s\S]{0,120}aria-label="Loading prototype records preview"/
  );

  // 7. FilmStudioWorkspace: pending project thumbnail placeholder exposes role="img"
  const filmWorkspaceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );
  assert.match(
    filmWorkspaceSrc,
    /<div[\s\S]{0,160}role="img"[\s\S]{0,160}data-testid="stage1-project-thumbnail-placeholder"[\s\S]{0,160}aria-label="Pending project thumbnail"/
  );
});
