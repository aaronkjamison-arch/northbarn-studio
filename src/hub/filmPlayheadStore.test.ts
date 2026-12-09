import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  areAudioSnapshotMetaFieldsEqual,
  createAudioSnapshotPlayheadHandler,
  createFilmPlayheadStore,
  getPlayheadSec,
  resolveActiveBeatNumberForPlayhead,
  setPlayheadSec,
  subscribe,
  useFilmActiveBeatNumber,
  useFilmPlayheadSec,
} from './filmPlayheadStore';
import {
  buildRunPodAntigravityShotPack,
  createInitialNorthBarnMultiStudioState,
} from './northBarnStudioStore';
import type { StudioAudioPlayerSnapshot } from './studioAudioPlayer';
import {
  resolveLockedStyleTitle,
  TeaRide3DStageCards,
} from '../components/northbarn/TeaRide3DStageCards';

const REPO_ROOT = process.cwd();

function makeAudioSnapshot(
  overrides: Partial<StudioAudioPlayerSnapshot> = {}
): StudioAudioPlayerSnapshot {
  return {
    status: 'ready_stems',
    projectId: 'where_starlight_falls',
    isPlaying: false,
    currentTimeSec: 0,
    durationSec: 180,
    bpm: 88,
    errorMessage: null,
    waveformBars64: [0.2, 0.5, 0.8],
    stemEnvelopes44: null,
    activeGains: { drums: 1, bass: 1, melodics: 1, vocals: 1 },
    activeFileLabel: 'Where Starlight Falls (4 Stems)',
    ...overrides,
  };
}

test('filmPlayheadStore supports get/set/subscribe/unsubscribe and skips no-op notifications', () => {
  const store = createFilmPlayheadStore(12.5);
  assert.equal(store.getPlayheadSec(), 12.5);

  const seen: number[] = [];
  const unsubscribe = store.subscribe(() => {
    seen.push(store.getPlayheadSec());
  });

  // Setting the identical value must be a no-op
  store.setPlayheadSec(12.5);
  assert.deepEqual(seen, []);

  // Non-finite values are ignored without notifying subscribers
  store.setPlayheadSec(Number.NaN);
  store.setPlayheadSec(Number.POSITIVE_INFINITY);
  store.setPlayheadSec(Number.NEGATIVE_INFINITY);
  assert.equal(store.getPlayheadSec(), 12.5);
  assert.deepEqual(seen, []);

  // Negative values clamp to 0 and notify once
  store.setPlayheadSec(-4);
  assert.equal(store.getPlayheadSec(), 0);
  assert.deepEqual(seen, [0]);

  // Repeated negative / zero updates are no-ops
  store.setPlayheadSec(0);
  store.setPlayheadSec(-1);
  assert.deepEqual(seen, [0]);

  // Normal forward updates notify in order
  store.setPlayheadSec(1.25);
  store.setPlayheadSec(1.5);
  assert.deepEqual(seen, [0, 1.25, 1.5]);

  // Unsubscribe is idempotent and stops further notifications
  unsubscribe();
  unsubscribe();
  store.setPlayheadSec(2.0);
  assert.equal(store.getPlayheadSec(), 2.0);
  assert.deepEqual(seen, [0, 1.25, 1.5]);
});

test('default filmPlayheadStore singleton works with useFilmPlayheadSec in SSR render', () => {
  const previous = getPlayheadSec();
  let notifications = 0;
  const unsub = subscribe(() => {
    notifications += 1;
  });

  try {
    setPlayheadSec(0);
    setPlayheadSec(42.5);
    assert.equal(getPlayheadSec(), 42.5);
    assert.ok(notifications >= 1);

    function LeafProbe() {
      const sec = useFilmPlayheadSec();
      return React.createElement('span', null, `t=${sec.toFixed(1)}s`);
    }

    const html = renderToStaticMarkup(React.createElement(LeafProbe));
    assert.equal(html, '<span>t=42.5s</span>');
  } finally {
    unsub();
    setPlayheadSec(previous);
  }
});

test('createAudioSnapshotPlayheadHandler decouples 100ms active ticks and commits playhead on pause and end', () => {
  const store = createFilmPlayheadStore(0);
  const committed: number[] = [];
  const metaSnapshots: StudioAudioPlayerSnapshot[] = [];

  const handleSnap = createAudioSnapshotPlayheadHandler({
    setPlayhead: store.setPlayheadSec,
    onCommitPlayhead: (sec) => committed.push(sec),
    onMetaSnapshot: (snap) => metaSnapshots.push(snap),
  });

  const baseBars = [0.1, 0.4, 0.7];
  const baseGains = { drums: 1, bass: 1, melodics: 1, vocals: 1 };

  // Initial idle/ready snapshot (not playing) -> updates meta once, does NOT commit playhead
  const readySnap = makeAudioSnapshot({
    isPlaying: false,
    currentTimeSec: 0,
    waveformBars64: baseBars,
    activeGains: { ...baseGains },
  });
  handleSnap(readySnap);
  assert.equal(metaSnapshots.length, 1);
  assert.deepEqual(committed, []);

  // Playback starts -> meta updates once for isPlaying=true, store advances, 0 commits
  const startSnap = makeAudioSnapshot({
    isPlaying: true,
    currentTimeSec: 0.1,
    waveformBars64: baseBars,
    activeGains: { ...baseGains },
  });
  handleSnap(startSnap);
  assert.equal(metaSnapshots.length, 2);
  assert.equal(store.getPlayheadSec(), 0.1);
  assert.deepEqual(committed, []);

  // Simulate 100 active 100ms ticks (10 seconds of playback), cloning activeGains
  // on every tick just like StudioAudioPlayer.getSnapshot()
  for (let i = 2; i <= 101; i += 1) {
    const tickSnap = makeAudioSnapshot({
      isPlaying: true,
      currentTimeSec: i * 0.1,
      waveformBars64: baseBars,
      activeGains: { ...baseGains },
    });
    assert.notEqual(tickSnap.activeGains, startSnap.activeGains);
    assert.equal(areAudioSnapshotMetaFieldsEqual(startSnap, tickSnap), true);
    handleSnap(tickSnap);
  }

  // Zero onUpdateRoom commits and zero extra meta state updates during all 100 active ticks
  assert.equal(metaSnapshots.length, 2);
  assert.deepEqual(committed, []);
  assert.equal(store.getPlayheadSec(), 10.1);

  // Changing any individual stem lane gain must trigger a meta snapshot update
  const lanes = ['drums', 'bass', 'melodics', 'vocals'] as const;
  let currentGains = { ...baseGains };
  let prevMetaSnap = startSnap;
  for (let idx = 0; idx < lanes.length; idx += 1) {
    const lane = lanes[idx]!;
    currentGains = { ...currentGains, [lane]: 0.5 };
    const gainSnap = makeAudioSnapshot({
      isPlaying: true,
      currentTimeSec: 10.2 + idx * 0.1,
      waveformBars64: baseBars,
      activeGains: { ...currentGains },
    });
    assert.equal(areAudioSnapshotMetaFieldsEqual(prevMetaSnap, gainSnap), false);
    handleSnap(gainSnap);
    assert.equal(metaSnapshots.length, 3 + idx);
    prevMetaSnap = gainSnap;
  }
  assert.deepEqual(committed, []);

  // Subsequent active tick with the same updated gains (freshly cloned) is a meta no-op
  const postGainTickSnap = makeAudioSnapshot({
    isPlaying: true,
    currentTimeSec: 10.6,
    waveformBars64: baseBars,
    activeGains: { ...currentGains },
  });
  assert.equal(areAudioSnapshotMetaFieldsEqual(prevMetaSnap, postGainTickSnap), true);
  handleSnap(postGainTickSnap);
  assert.equal(metaSnapshots.length, 6);

  // Pause -> updates meta for isPlaying=false AND commits settled playheadSec once
  handleSnap(
    makeAudioSnapshot({
      isPlaying: false,
      currentTimeSec: 10.64,
      waveformBars64: baseBars,
      activeGains: { ...currentGains },
    })
  );
  assert.equal(metaSnapshots.length, 7);
  assert.deepEqual(committed, [10.64]);
  assert.equal(store.getPlayheadSec(), 10.64);

  // Seeking while paused emits isPlaying=false with wasPlaying=false -> no duplicate commit
  handleSnap(
    makeAudioSnapshot({
      isPlaying: false,
      currentTimeSec: 45,
      waveformBars64: baseBars,
      activeGains: { ...currentGains },
    })
  );
  assert.deepEqual(committed, [10.64]);

  // Resume then hit playback end (onended emits isPlaying=false, currentTimeSec=0)
  handleSnap(
    makeAudioSnapshot({
      isPlaying: true,
      currentTimeSec: 179.9,
      waveformBars64: baseBars,
      activeGains: { ...currentGains },
    })
  );
  assert.deepEqual(committed, [10.64]);
  handleSnap(
    makeAudioSnapshot({
      isPlaying: false,
      currentTimeSec: 0,
      waveformBars64: baseBars,
      activeGains: { ...currentGains },
    })
  );
  assert.deepEqual(committed, [10.64, 0]);
  assert.equal(store.getPlayheadSec(), 0);
});

test('resolveLockedStyleTitle matches buildRunPodAntigravityShotPack across all fallback paths', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const filmRoom = initial.studios.film;
  const firstScene = filmRoom.filmScenes[0]!;

  // 1. Default locked style
  assert.equal(
    resolveLockedStyleTitle(filmRoom),
    buildRunPodAntigravityShotPack(filmRoom, firstScene).lockedStyle.title
  );

  // 2. Alternate locked style pack
  const secondPack = filmRoom.stylePacks[1]!;
  const altRoom = { ...filmRoom, lockedStyleId: secondPack.id };
  assert.equal(
    resolveLockedStyleTitle(altRoom),
    buildRunPodAntigravityShotPack(altRoom, firstScene).lockedStyle.title
  );

  // 3. Unknown lockedStyleId falls back to stylePacks[0]
  const unknownRoom = { ...filmRoom, lockedStyleId: 'nonexistent_style_id' };
  assert.equal(
    resolveLockedStyleTitle(unknownRoom),
    buildRunPodAntigravityShotPack(unknownRoom, firstScene).lockedStyle.title
  );

  // 4. Empty stylePacks falls back to default title
  const emptyRoom = { ...filmRoom, stylePacks: [], lockedStyleId: '' };
  assert.equal(
    resolveLockedStyleTitle(emptyRoom),
    buildRunPodAntigravityShotPack(emptyRoom, firstScene).lockedStyle.title
  );
  assert.equal(resolveLockedStyleTitle(emptyRoom), 'Mythic Oil & Chiaroscuro');
});

test('TeaRide3DStageCards renders locked style titles without Shot Pack builds and avoids 125ms interval churn', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const filmRoom = initial.studios.film;
  const expectedTitle = resolveLockedStyleTitle(filmRoom);
  const previous = getPlayheadSec();

  try {
    setPlayheadSec(18.5);
    const html = renderToStaticMarkup(
      React.createElement(TeaRide3DStageCards, {
        room: filmRoom,
        driveConnected: false,
        runpodConfigured: false,
        onUpdateScene: () => {},
        onSeekPlayhead: () => {},
        onOpenLive3DStage: () => {},
        onExportOrQueueShotPack: async () => 'ok',
      })
    );

    assert.ok(
      html.includes('18.5s / 180.0s'),
      'expected leaf playhead readout to render live store time'
    );
    const htmlEscapedTitle = expectedTitle.replace(/&/g, '&amp;');
    const matches = html.match(
      new RegExp(
        `Painted Target · ${htmlEscapedTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
        'g'
      )
    );
    assert.equal(
      matches?.length,
      filmRoom.filmScenes.length,
      'expected every scene card to display the exact locked style title'
    );
  } finally {
    setPlayheadSec(previous);
  }

  const teaRideSource = fs.readFileSync(
    path.join(
      REPO_ROOT,
      'src',
      'components',
      'northbarn',
      'TeaRide3DStageCards.tsx'
    ),
    'utf8'
  );
  assert.equal(
    teaRideSource.includes('buildRunPodAntigravityShotPack'),
    false,
    'TeaRide3DStageCards must not import or call buildRunPodAntigravityShotPack during render'
  );

  const intervalBlockMatch = teaRideSource.match(
    /useEffect\(\(\) => \{\s*if \(!isStageAdvancing\) return;[\s\S]*?\}, \[([^\]]*)\]\);/
  );
  assert.ok(
    intervalBlockMatch,
    'expected 125ms setInterval effect keyed on isStageAdvancing'
  );
  const depArray = intervalBlockMatch[1] ?? '';
  assert.equal(
    depArray.includes('playheadSec'),
    false,
    '125ms interval effect must not depend on playheadSec'
  );
  assert.equal(
    depArray.includes('onSeekPlayhead'),
    false,
    '125ms interval effect must not depend on onSeekPlayhead'
  );
  assert.ok(
    intervalBlockMatch[0].includes('onSeekPlayheadRef.current(getPlayheadSec())'),
    '125ms interval cleanup must commit the final playheadSec on pause/stop'
  );

  const filmWorkspaceSource = fs.readFileSync(
    path.join(
      REPO_ROOT,
      'src',
      'components',
      'northbarn',
      'FilmStudioWorkspace.tsx'
    ),
    'utf8'
  );
  assert.ok(
    filmWorkspaceSource.includes('createAudioSnapshotPlayheadHandler'),
    'FilmStudioWorkspace must route StudioAudioPlayer snapshots through createAudioSnapshotPlayheadHandler'
  );
  assert.ok(
    filmWorkspaceSource.includes('useFilmActiveBeatNumber(room.filmScenes)'),
    'FilmStudioWorkspace must derive currentBeatFromPlayhead via quantized useFilmActiveBeatNumber'
  );
  assert.ok(
    filmWorkspaceSource.includes('buildRunPodAntigravityShotPack(room,'),
    'FilmStudioWorkspace must keep buildRunPodAntigravityShotPack for explicit Shot Pack export/queue actions'
  );
});

test('resolveActiveBeatNumberForPlayhead and useFilmActiveBeatNumber quantize 12-beat transitions and guard stale-project audio commits', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const scenes = initial.studios.film.filmScenes;

  assert.equal(resolveActiveBeatNumberForPlayhead(scenes, -2), 1);
  assert.equal(resolveActiveBeatNumberForPlayhead(scenes, 0), 1);
  assert.equal(resolveActiveBeatNumberForPlayhead(scenes, 14.99), 1);
  assert.equal(resolveActiveBeatNumberForPlayhead(scenes, 15.0), 2);
  assert.equal(resolveActiveBeatNumberForPlayhead(scenes, 120.5), 9);
  assert.equal(resolveActiveBeatNumberForPlayhead(scenes, 179.9), 12);

  const customStore = createFilmPlayheadStore(31.2);
  function BeatProbe() {
    const beatNum = useFilmActiveBeatNumber(scenes, customStore);
    return React.createElement('span', null, `beat=${beatNum}`);
  }
  assert.equal(
    renderToStaticMarkup(React.createElement(BeatProbe)),
    '<span>beat=3</span>'
  );

  // Stale-project audio snapshots after a project switch must never clobber the new project's playhead or commit
  let activeProjectId = 'where_starlight_falls';
  const playheadStore = createFilmPlayheadStore(0);
  const commits: number[] = [];
  const handler = createAudioSnapshotPlayheadHandler({
    setPlayhead: playheadStore.setPlayheadSec,
    getActiveProjectId: () => activeProjectId,
    onCommitPlayhead: (sec) => commits.push(sec),
  });

  handler(
    makeAudioSnapshot({
      projectId: 'where_starlight_falls',
      isPlaying: true,
      currentTimeSec: 48.2,
    })
  );
  assert.equal(playheadStore.getPlayheadSec(), 48.2);

  // Simulate switching projects to Harmonic Frequencies (playhead = 6s) before old player pauses
  activeProjectId = 'harmonic_frequencies';
  playheadStore.setPlayheadSec(6);
  handler(
    makeAudioSnapshot({
      projectId: 'where_starlight_falls',
      isPlaying: false,
      currentTimeSec: 48.2,
    })
  );
  assert.equal(playheadStore.getPlayheadSec(), 6);
  assert.deepEqual(commits, []);
});
