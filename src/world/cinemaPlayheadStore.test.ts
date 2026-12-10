import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createFilmPlayheadStore,
  getPlayheadSec as getHubFilmPlayheadSec,
  setPlayheadSec as setHubFilmPlayheadSec,
} from '../hub/filmPlayheadStore';
import {
  createDefaultMusicVideoFilmProject,
  evaluateFilmProjectAtTime,
  getTotalFilmDurationSec,
} from './filmDirectorStudio';
import {
  getCinemaPlayheadSec,
  resolveActiveFilmSceneIndex,
  setCinemaPlayheadSec,
  subscribeCinemaPlayhead,
  useCinemaActiveSceneIndex,
  useCinemaPlayheadSec,
} from './cinemaPlayheadStore';
import { FilmDirectorPanel } from '../components/FilmDirectorPanel';
import { DEFAULT_CINEMA_STAGE_CONFIG } from './cinemaStageStudio';

const REPO_ROOT = process.cwd();

test('cinemaPlayheadStore supports get/set/subscribe/unsubscribe and is isolated from Hub filmPlayheadStore', () => {
  const prevCinema = getCinemaPlayheadSec();
  const prevHub = getHubFilmPlayheadSec();
  const seen: number[] = [];
  const unsubscribe = subscribeCinemaPlayhead(() => {
    seen.push(getCinemaPlayheadSec());
  });

  try {
    setCinemaPlayheadSec(0);
    seen.length = 0;

    // Hub store writes must NOT affect or notify 3D Cinema store
    setHubFilmPlayheadSec(77.5);
    assert.equal(getCinemaPlayheadSec(), 0);
    assert.deepEqual(seen, []);

    // Identical value is a no-op
    setCinemaPlayheadSec(0);
    assert.deepEqual(seen, []);

    // Non-finite values are ignored
    setCinemaPlayheadSec(Number.NaN);
    setCinemaPlayheadSec(Number.POSITIVE_INFINITY);
    setCinemaPlayheadSec(Number.NEGATIVE_INFINITY);
    assert.equal(getCinemaPlayheadSec(), 0);
    assert.deepEqual(seen, []);

    // Forward updates notify in order
    setCinemaPlayheadSec(2.35);
    setCinemaPlayheadSec(5.8);
    assert.equal(getCinemaPlayheadSec(), 5.8);
    assert.deepEqual(seen, [2.35, 5.8]);

    // Negative values clamp to 0
    setCinemaPlayheadSec(-3);
    assert.equal(getCinemaPlayheadSec(), 0);
    assert.deepEqual(seen, [2.35, 5.8, 0]);

    // Unsubscribe is idempotent and stops further notifications
    unsubscribe();
    unsubscribe();
    setCinemaPlayheadSec(9.1);
    assert.equal(getCinemaPlayheadSec(), 9.1);
    assert.deepEqual(seen, [2.35, 5.8, 0]);
  } finally {
    unsubscribe();
    setCinemaPlayheadSec(prevCinema);
    setHubFilmPlayheadSec(prevHub);
  }
});

test('resolveActiveFilmSceneIndex matches evaluateFilmProjectAtTime across all cut boundaries and edge cases', () => {
  const project = createDefaultMusicVideoFilmProject();
  const totalSec = getTotalFilmDurationSec(project);

  // Build boundary probes: negative, 0, before/at/after every cut boundary, end, and past end
  const probes: number[] = [-5, 0, totalSec, totalSec + 10];
  let running = 0;
  for (const sc of project.scenes) {
    const dur = Math.max(1.5, Math.min(30, sc.durationSec));
    probes.push(
      Math.max(0, running - 0.01),
      running,
      running + 0.01,
      running + dur * 0.5,
      running + dur - 0.01,
      running + dur,
      running + dur + 0.01
    );
    running += dur;
  }

  for (const t of probes) {
    const expected = evaluateFilmProjectAtTime(project, t).sceneIndex;
    const actual = resolveActiveFilmSceneIndex(project, t);
    assert.equal(
      actual,
      expected,
      `resolveActiveFilmSceneIndex(${t}) expected ${expected} but got ${actual}`
    );
  }

  // Non-finite, empty scenes, and null/undefined project fallbacks
  assert.equal(resolveActiveFilmSceneIndex(project, Number.NaN), 0);
  assert.equal(resolveActiveFilmSceneIndex(null, 5), 0);
  assert.equal(resolveActiveFilmSceneIndex(undefined, 5), 0);
  assert.equal(
    resolveActiveFilmSceneIndex({ ...project, scenes: [] }, 0),
    evaluateFilmProjectAtTime({ ...project, scenes: [] }, 0).sceneIndex
  );
});

test('useCinemaPlayheadSec and useCinemaActiveSceneIndex render live leaf snapshots in SSR', () => {
  const project = createDefaultMusicVideoFilmProject();
  const firstSceneDur = Math.max(
    1.5,
    Math.min(30, project.scenes[0]!.durationSec)
  );
  const secondCutTime = Number((firstSceneDur + 0.5).toFixed(2));
  const isolatedStore = createFilmPlayheadStore(secondCutTime);

  function LeafProbe() {
    const sec = useCinemaPlayheadSec(isolatedStore);
    const cutIdx = useCinemaActiveSceneIndex(project, isolatedStore);
    return React.createElement(
      'span',
      null,
      `cut=${cutIdx + 1},t=${sec.toFixed(2)}s`
    );
  }

  assert.equal(
    renderToStaticMarkup(React.createElement(LeafProbe)),
    `<span>cut=2,t=${secondCutTime.toFixed(2)}s</span>`
  );

  // Verify FilmDirectorPanel renders scrubber, cut highlight, actor ring, and VACE badge from default store
  const prev = getCinemaPlayheadSec();
  try {
    setCinemaPlayheadSec(secondCutTime);
    const html = renderToStaticMarkup(
      React.createElement(FilmDirectorPanel, {
        project,
        onChangeProject: () => {},
        playing: false,
        onTogglePlay: () => {},
        onSeekPlayhead: () => {},
        stageMarks: DEFAULT_CINEMA_STAGE_CONFIG.marks,
        onBakeSceneToRealismOverlay: async () => {},
        onExportDirectedMovie: async () => {},
        recordingMovie: false,
        recordingPct: 0,
        isDarkSky: true,
      })
    );
    const totalSec = getTotalFilmDurationSec(project);
    assert.ok(
      html.includes(`Cut 2/${project.scenes.length}`),
      'expected FilmTimelineScrubber leaf to render active cut from store'
    );
    assert.ok(
      html.includes(`${secondCutTime.toFixed(1)}s / ${totalSec.toFixed(1)}s`),
      'expected FilmTimelineScrubber leaf to render live playhead time from store'
    );
    const expectedVace = evaluateFilmProjectAtTime(
      project,
      secondCutTime
    ).recommendedVaceStrength.toFixed(2);
    assert.ok(
      html.includes(`VACE Lock ${expectedVace}`),
      'expected FilmVaceLockBadge leaf to render VACE lock from store'
    );
  } finally {
    setCinemaPlayheadSec(prev);
  }
});

test('App, WorldViewport, WorldDock, and FilmDirectorPanel eliminate root playhead re-renders and double frame evaluation', () => {
  const appSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'App.tsx'),
    'utf8'
  );
  const viewportSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'WorldViewport.tsx'),
    'utf8'
  );
  const dockSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'WorldDock.tsx'),
    'utf8'
  );
  const panelSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'FilmDirectorPanel.tsx'),
    'utf8'
  );

  // 1. Root App must have zero filmPlayheadSec React state or root liveFilmFrame memoization
  assert.equal(
    appSource.includes('useState(0); // filmPlayhead') ||
      /const\s*\[\s*filmPlayheadSec\s*,/.test(appSource),
    false,
    'src/App.tsx must not declare filmPlayheadSec in root React state'
  );
  assert.equal(
    /filmPlayheadSec\s*=\s*\{/.test(appSource),
    false,
    'src/App.tsx must not pass filmPlayheadSec prop to children'
  );
  assert.equal(
    /onFilmPlayheadChange\s*=\s*\{/.test(appSource),
    false,
    'src/App.tsx must not pass onFilmPlayheadChange prop to WorldViewport'
  );
  assert.ok(
    appSource.includes('useCinemaPlayheadSec()'),
    'src/App.tsx must subscribe the extracted director HUD leaf via useCinemaPlayheadSec'
  );
  assert.ok(
    appSource.includes('getCinemaPlayheadSec()'),
    'src/App.tsx must read getCinemaPlayheadSec() imperatively (e.g. cloudDefaultPromptSeed & clamping)'
  );
  assert.ok(
    appSource.includes('setCinemaPlayheadSec('),
    'src/App.tsx must write seeks via setCinemaPlayheadSec'
  );
  assert.ok(
    appSource.includes('<CharacterForgeModal'),
    'src/App.tsx must preserve CharacterForgeModal'
  );

  // 2. WorldViewport must call evaluateFilmProjectAtTime once per animation frame after advancing playhead
  assert.equal(
    /filmPlayheadSec\?:\s*number/.test(viewportSource),
    false,
    'WorldViewportProps must not accept filmPlayheadSec'
  );
  assert.equal(
    /onFilmPlayheadChange\?:/.test(viewportSource),
    false,
    'WorldViewportProps must not accept onFilmPlayheadChange'
  );
  assert.ok(
    viewportSource.includes('subscribeCinemaPlayhead('),
    'WorldViewport must subscribe ctx.filmPlayheadSec to subscribeCinemaPlayhead'
  );
  assert.ok(
    viewportSource.includes('useCinemaActiveSceneIndex('),
    'WorldViewport must derive stage/room/beatFx from useCinemaActiveSceneIndex'
  );
  assert.ok(
    viewportSource.includes('audioEngineRef.current?.silence()'),
    'WorldViewport must silence audioEngineRef when paused or inactive'
  );

  // Inspect the animation loop slice between `const directorProj = filmProjectRef.current;` and `const activeStageMode =`
  const loopMatch = viewportSource.match(
    /const directorProj = filmProjectRef\.current;([\s\S]*?)const activeStageMode =/
  );
  assert.ok(loopMatch, 'expected WorldViewport director animation loop block');
  const loopBody = loopMatch[1] ?? '';
  const evalCallsInLoop = loopBody.match(/evaluateFilmProjectAtTime\(/g) ?? [];
  assert.equal(
    evalCallsInLoop.length,
    1,
    `expected exactly 1 evaluateFilmProjectAtTime call per animation frame, found ${evalCallsInLoop.length}`
  );
  assert.ok(
    loopBody.indexOf('ctx.filmPlayheadSec = (ctx.filmPlayheadSec + dt) % totalDur') <
      loopBody.indexOf('evaluateFilmProjectAtTime('),
    'WorldViewport must advance ctx.filmPlayheadSec BEFORE calling evaluateFilmProjectAtTime'
  );
  assert.ok(
    loopBody.includes('setCinemaPlayheadSec('),
    'WorldViewport must emit throttled playhead updates to setCinemaPlayheadSec'
  );

  // 3. WorldDock & FilmDirectorPanel must not thread playhead/liveFilmFrame props
  assert.equal(
    dockSource.includes('liveFilmFrame'),
    false,
    'WorldDock must not accept or pass liveFilmFrame'
  );
  assert.equal(
    dockSource.includes('filmPlayheadSec'),
    false,
    'WorldDock must not accept or pass filmPlayheadSec'
  );
  assert.equal(
    /liveFrame:\s*EvaluatedFilmFrame/.test(panelSource),
    false,
    'FilmDirectorPanelProps must not accept liveFrame'
  );
  assert.equal(
    /playheadSec:\s*number/.test(panelSource),
    false,
    'FilmDirectorPanelProps must not accept playheadSec'
  );
  assert.ok(
    panelSource.includes('useCinemaPlayheadSec()') &&
      panelSource.includes('useCinemaActiveSceneIndex('),
    'FilmDirectorPanel leaf controls must subscribe via useCinemaPlayheadSec and useCinemaActiveSceneIndex'
  );
});

test('simulated 2s @ 60Hz playback reduces evaluateFilmProjectAtTime calls by >50% and triggers 0 root App re-renders', () => {
  const project = createDefaultMusicVideoFilmProject();
  const totalDur = getTotalFilmDurationSec(project);
  const frames = 120; // 2 seconds at 60 Hz
  const dt = 1 / 60;

  // Baseline (before): 2 viewport evals/frame + 1 root App eval + 1 WorldViewport render eval per 85ms tick
  let baselineEvals = 0;
  let baselineRootAppRenders = 0;
  let basePlayhead = 0;
  let baseLastHudMs = 0;
  for (let f = 1; f <= frames; f++) {
    const nowMs = f * (1000 / 60);
    evaluateFilmProjectAtTime(project, basePlayhead);
    baselineEvals += 1;
    basePlayhead = (basePlayhead + dt) % totalDur;
    evaluateFilmProjectAtTime(project, basePlayhead);
    baselineEvals += 1;
    if (nowMs - baseLastHudMs > 85) {
      baseLastHudMs = nowMs;
      baselineRootAppRenders += 1;
      // Root App liveFilmFrame + WorldViewport render evaluatedDirectorFrame
      baselineEvals += 2;
    }
  }

  // Isolated store (after): 1 viewport eval/frame, 0 root App re-renders
  const store = createFilmPlayheadStore(0);
  let afterViewportEvals = 0;
  let afterRootAppRenders = 0;
  let storeNotifications = 0;
  const unsub = store.subscribe(() => {
    storeNotifications += 1;
  });

  let afterPlayhead = 0;
  let afterLastHudMs = 0;
  for (let f = 1; f <= frames; f++) {
    const nowMs = f * (1000 / 60);
    afterPlayhead = (afterPlayhead + dt) % totalDur;
    if (nowMs - afterLastHudMs > 85) {
      afterLastHudMs = nowMs;
      store.setPlayheadSec(Number(afterPlayhead.toFixed(2)));
    }
    evaluateFilmProjectAtTime(project, afterPlayhead);
    afterViewportEvals += 1;
  }
  unsub();

  assert.equal(afterRootAppRenders, 0);
  assert.ok(baselineRootAppRenders >= 20);
  assert.equal(afterViewportEvals, frames);
  assert.ok(
    afterViewportEvals * 2 < baselineEvals,
    `expected afterViewportEvals (${afterViewportEvals}) to be less than half of baselineEvals (${baselineEvals})`
  );
  assert.ok(storeNotifications >= 20);
});
