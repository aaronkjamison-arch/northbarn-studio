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
import { StatusRegion } from './StatusRegion';
import { AiXRayDrawer } from '../AiXRayDrawer';
import { CloudGpuDrawer } from '../CloudGpuDrawer';
import { AgentManualModal } from '../northbarn/AgentManualModal';
import { GameStudioWorkspace } from '../northbarn/GameStudioWorkspace';
import { AppWebStudioWorkspace } from '../northbarn/AppWebStudioWorkspace';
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
      onCaptureViewportPng: () => null,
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

  // Static guardrail: all 8 migrated tablist files use shared Tabs primitives
  const migratedTablistFiles = [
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
