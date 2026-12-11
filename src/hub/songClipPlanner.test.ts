import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildSongLengthFilmScenes,
  clampBpm,
  SONG_CLIP_MAX_DURATION_SEC,
  SONG_CLIP_MIN_DURATION_SEC,
} from './songClipPlanner';
import {
  createDefaultWhereStarlightFallsScenes,
  evaluateFilmSceneContinuity,
  createInitialNorthBarnMultiStudioState,
  selectStudioProjectPreset,
  updateFilmSceneBlock,
  type FilmSceneBlockCard,
} from './northBarnStudioStore';
import { MAX_BEAT_NUMBER } from './studioValidators';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

function assertContiguousBeatLockedTimeline(
  scenes: FilmSceneBlockCard[],
  expectedDurationSec: number,
  bpm: number
): void {
  const beatSec = 60 / clampBpm(bpm);
  assert.ok(scenes.length >= 1, 'Expected at least 1 scene');
  assert.ok(
    scenes.length <= MAX_BEAT_NUMBER,
    `Expected <= ${MAX_BEAT_NUMBER} scenes, got ${scenes.length}`
  );
  assert.equal(scenes[0].startSec, 0, 'First scene must start at 0s');
  assert.equal(
    scenes[scenes.length - 1].endSec,
    Number(expectedDurationSec.toFixed(3)),
    'Last scene must end at exact song duration'
  );

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    assert.equal(sc.beatNumber, i + 1, 'beatNumber must be 1-based contiguous');
    const dur = Number((sc.endSec - sc.startSec).toFixed(3));
    if (scenes.length > 1) {
      assert.ok(
        dur >= SONG_CLIP_MIN_DURATION_SEC - 1e-3,
        `Clip #${sc.beatNumber} duration ${dur}s must be >= ${SONG_CLIP_MIN_DURATION_SEC}s`
      );
      assert.ok(
        dur <= SONG_CLIP_MAX_DURATION_SEC + 1e-3,
        `Clip #${sc.beatNumber} duration ${dur}s must be <= ${SONG_CLIP_MAX_DURATION_SEC}s`
      );
    }
    assert.ok(
      sc.vaceStrength >= 0.55 && sc.vaceStrength <= 0.85,
      `Clip #${sc.beatNumber} vaceStrength ${sc.vaceStrength} must be in [0.55, 0.85]`
    );

    if (i < scenes.length - 1) {
      assert.equal(
        sc.endSec,
        scenes[i + 1].startSec,
        `Clip #${sc.beatNumber} endSec must equal clip #${sc.beatNumber + 1} startSec`
      );
      // Verify internal cut aligns to the musical beat grid (60 / bpm)
      const nearestBeatSec = Number(
        (Math.round(sc.endSec / beatSec) * beatSec).toFixed(3)
      );
      assert.ok(
        Math.abs(sc.endSec - nearestBeatSec) <= 0.002,
        `Cut boundary ${sc.endSec}s should align to beat grid (${beatSec}s, nearest ${nearestBeatSec}s)`
      );
    }
  }
}

test('buildSongLengthFilmScenes covers short (32s), standard (180s), long (315s), and epic (540s) songs contiguously and beat-aligned', () => {
  const cases = [
    { label: 'short 32s', durationSec: 32, bpm: 120 },
    { label: 'standard 180s', durationSec: 180, bpm: 124 },
    { label: 'long 5:15 (315s)', durationSec: 315, bpm: 128 },
    { label: 'epic 9:00 (540s)', durationSec: 540, bpm: 140 },
  ];

  for (const tc of cases) {
    const scenes = buildSongLengthFilmScenes({
      durationSec: tc.durationSec,
      bpm: tc.bpm,
      pacingMode: 'auto_energy',
      projectTitle: `Test Song ${tc.label}`,
      storyOrConceptText:
        'A lone traveler walks through moonlit pines toward a glowing horizon.',
      silentActingLocked: true,
    });
    assertContiguousBeatLockedTimeline(scenes, tc.durationSec, tc.bpm);

    // Every generated scene passes custom-length continuity check
    for (const sc of scenes) {
      const audit = evaluateFilmSceneContinuity(sc, true, {
        totalScenes: scenes.length,
      });
      assert.equal(
        audit.passed,
        true,
        `Scene #${sc.beatNumber} failed continuity audit: ${audit.issues.join('; ')}`
      );
    }
  }

  // Very short song (< 4.5s) returns a single clip covering full duration
  const tiny = buildSongLengthFilmScenes({
    durationSec: 4.2,
    bpm: 120,
    projectTitle: 'Stinger',
  });
  assert.equal(tiny.length, 1);
  assert.equal(tiny[0].startSec, 0);
  assert.equal(tiny[0].endSec, 4.2);
});

test('buildSongLengthFilmScenes respects pacingMode and stemEnvelopes44 energy differences', () => {
  const breathing = buildSongLengthFilmScenes({
    durationSec: 180,
    bpm: 120,
    pacingMode: 'cinematic_breathing',
  });
  const balanced = buildSongLengthFilmScenes({
    durationSec: 180,
    bpm: 120,
    pacingMode: 'balanced_musical',
  });
  const highEnergy = buildSongLengthFilmScenes({
    durationSec: 180,
    bpm: 120,
    pacingMode: 'high_energy_cuts',
  });

  assertContiguousBeatLockedTimeline(breathing, 180, 120);
  assertContiguousBeatLockedTimeline(balanced, 180, 120);
  assertContiguousBeatLockedTimeline(highEnergy, 180, 120);

  assert.ok(
    breathing.length < balanced.length && balanced.length < highEnergy.length,
    `Expected clip count ordering breathing (${breathing.length}) < balanced (${balanced.length}) < high_energy (${highEnergy.length})`
  );

  // Stem envelopes: quiet first half (0.1), intense chorus second half (0.95)
  const quietDrums = Array.from({ length: 22 }, () => 0.1);
  const loudDrums = Array.from({ length: 22 }, () => 0.95);
  const stems = {
    drums: [...quietDrums, ...loudDrums],
    bass: [...quietDrums, ...loudDrums],
    melodics: [...quietDrums, ...loudDrums],
    vocals: [...quietDrums, ...loudDrums],
  };

  const energyScenes = buildSongLengthFilmScenes({
    durationSec: 120,
    bpm: 120,
    pacingMode: 'auto_energy',
    stemEnvelopes44: stems,
  });
  assertContiguousBeatLockedTimeline(energyScenes, 120, 120);

  const firstHalf = energyScenes.filter((s) => s.endSec <= 60);
  const secondHalf = energyScenes.filter((s) => s.startSec >= 60);
  const avgFirst =
    firstHalf.reduce((sum, s) => sum + (s.endSec - s.startSec), 0) /
    Math.max(1, firstHalf.length);
  const avgSecond =
    secondHalf.reduce((sum, s) => sum + (s.endSec - s.startSec), 0) /
    Math.max(1, secondHalf.length);

  assert.ok(
    avgFirst > avgSecond,
    `Expected quiet intro clips (${avgFirst.toFixed(2)}s avg) to breathe longer than high-energy chorus clips (${avgSecond.toFixed(2)}s avg)`
  );
});

test('buildSongLengthFilmScenes enforces Silent Acting Lock and preserves existing custom 3D snaps', () => {
  const existing: FilmSceneBlockCard[] = [
    {
      ...createDefaultWhereStarlightFallsScenes()[0],
      directorPrompt:
        'Lead actor singing lyrics and lip-syncing under warm amber lantern light.',
      start3DSnapUrl: 'data:image/png;base64,iVBORw0KGgo=',
      controlVideoDataUrl: 'data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/',
    },
  ];

  const scenes = buildSongLengthFilmScenes({
    durationSec: 60,
    bpm: 120,
    silentActingLocked: true,
    storyOrConceptText: 'Hero belting vocals and singing lyrics on a rooftop.',
    existingScenes: existing,
  });

  assert.equal(scenes[0].start3DSnapUrl, existing[0].start3DSnapUrl);
  assert.equal(scenes[0].controlVideoDataUrl, existing[0].controlVideoDataUrl);

  for (const sc of scenes) {
    assert.ok(
      !/\b(singing lyrics|lip[- ]?sync(?:ing)?|mouthing words|belting vocals|open[- ]mouth singing)\b/i.test(
        sc.directorPrompt
      ),
      `Scene #${sc.beatNumber} violated Silent Acting Lock: ${sc.directorPrompt}`
    );
  }

  // Rebuilding with preserveExistingPrompts: false generates fresh story-driven titles & prompts while retaining 3D snaps
  const rebuiltFreshPrompts = buildSongLengthFilmScenes({
    durationSec: 60,
    bpm: 120,
    silentActingLocked: true,
    storyOrConceptText:
      'A neon tram glides across rain-slicked cobbles at midnight.',
    projectTitle: 'Midnight Tram',
    existingScenes: existing,
    preserveExistingPrompts: false,
  });
  assert.equal(rebuiltFreshPrompts[0].start3DSnapUrl, existing[0].start3DSnapUrl);
  assert.equal(
    rebuiltFreshPrompts[0].controlVideoDataUrl,
    existing[0].controlVideoDataUrl
  );
  assert.ok(
    rebuiltFreshPrompts[0].directorPrompt.includes('neon tram'),
    `Expected regenerated directorPrompt to use new storyOrConceptText, got: ${rebuiltFreshPrompts[0].directorPrompt}`
  );
  assert.notEqual(
    rebuiltFreshPrompts[0].title,
    'Mirror-Pond Crystal Tear',
    'Expected fresh section title when preserveExistingPrompts is false'
  );
});

test('evaluateFilmSceneContinuity stays backward-compatible for 12-beat canon and skips Starlight rules on custom-length timelines', () => {
  const beat12WithTorches = {
    beatNumber: 12,
    title: 'Mid-Song Bridge',
    startSec: 50,
    endSec: 55,
    directorPrompt:
      'Wide tracking shot across a village square lit by warm flaming torches at dusk.',
  };

  // Default (2-arg) and explicit 12-scene call enforce canonical Mirror Pond rules
  const canonDefault = evaluateFilmSceneContinuity(beat12WithTorches, true);
  assert.equal(canonDefault.passed, false);
  const canon12 = evaluateFilmSceneContinuity(beat12WithTorches, true, {
    totalScenes: 12,
  });
  assert.equal(canon12.passed, false);

  // Custom-length 36-clip song should NOT falsely trigger Mirror Pond rule on Beat 12
  const custom36 = evaluateFilmSceneContinuity(beat12WithTorches, true, {
    totalScenes: 36,
  });
  assert.equal(custom36.passed, true);

  // Universal Silent Acting Lock still triggers on custom-length songs
  const customLipSync = evaluateFilmSceneContinuity(
    {
      ...beat12WithTorches,
      directorPrompt: 'Close-up of hero singing lyrics and lip-syncing to the chorus.',
    },
    true,
    { totalScenes: 36 }
  );
  assert.equal(customLipSync.passed, false);

  // Non-Starlight project with 12 clips must NOT falsely enforce Mirror Pond torch ban on updateFilmSceneBlock
  const baseState = createInitialNorthBarnMultiStudioState();
  const harmonicState = selectStudioProjectPreset(
    baseState,
    'film',
    'prj_harmonic_frequencies_track2'
  );
  const updatedHarmonic = updateFilmSceneBlock(harmonicState, 12, {
    directorPrompt:
      'Wide tracking shot across a stone courtyard lit by warm flaming torches.',
  });
  const harmonicBeat12 = updatedHarmonic.studios.film.filmScenes.find(
    (s) => s.beatNumber === 12
  );
  assert.notEqual(harmonicBeat12?.criticStatus, 'needs_fix');
});

test('App.tsx mounts <CharacterForgeModal in BOTH Hub (workspace === "hub") and legacy workbench branches', () => {
  const appSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'App.tsx'),
    'utf8'
  );
  const hubMarker = "if (workspace === 'hub')";
  const hubIdx = appSource.indexOf(hubMarker);
  assert.ok(hubIdx >= 0, 'Expected workspace === "hub" branch in src/App.tsx');

  const matches = [...appSource.matchAll(/<CharacterForgeModal\b/g)];
  assert.ok(
    matches.length >= 2,
    `Expected <CharacterForgeModal mounted in both Hub and legacy branches, found ${matches.length}`
  );
  assert.ok(
    matches[0].index !== undefined && matches[0].index > hubIdx,
    'First <CharacterForgeModal should appear inside the hub branch'
  );
  // The Hub branch ends at its closing </ResponsiveAppShell>, followed by the legacy workbench branch
  const hubCloseIdx = appSource.indexOf('</ResponsiveAppShell>', hubIdx);
  assert.ok(
    hubCloseIdx > hubIdx,
    'Expected closing </ResponsiveAppShell> for the hub branch'
  );
  assert.ok(
    matches.some(
      (m) =>
        m.index !== undefined && m.index > hubIdx && m.index < hubCloseIdx
    ),
    'Expected <CharacterForgeModal inside the workspace === "hub" branch'
  );
  assert.ok(
    matches.some((m) => m.index !== undefined && m.index > hubCloseIdx),
    'Expected <CharacterForgeModal inside the legacy workbench branch'
  );
  assert.ok(
    appSource.includes('data.scenePatch.beatNumber <= MAX_BEAT_NUMBER'),
    'Expected App.tsx Jarvis scenePatch guard to allow up to MAX_BEAT_NUMBER (96) clips'
  );
});

test('cloudGpuBridge.ts and start-pod.sh contain zero occurrences of personal HF_USER fallback AJ83', () => {
  const bridgeSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'cloud-gpu', 'cloudGpuBridge.ts'),
    'utf8'
  );
  assert.equal(
    bridgeSource.includes('AJ83'),
    false,
    'cloudGpuBridge.ts must not contain hardcoded personal username AJ83'
  );
  assert.ok(
    bridgeSource.includes('export HF_USER="\\${HF_USER:-}"'),
    'Expected empty HF_USER fallback in generated pod bootstrap script'
  );

  const startPodSource = fs.readFileSync(
    path.join(REPO_ROOT, 'start-pod.sh'),
    'utf8'
  );
  assert.equal(
    startPodSource.includes('AJ83'),
    false,
    'start-pod.sh must not contain hardcoded personal username AJ83'
  );
  assert.ok(
    startPodSource.includes('export HF_USER="${HF_USER:-}"'),
    'Expected empty HF_USER fallback in start-pod.sh'
  );
});

test('FilmStudioWorkspace.tsx wires /api/cloud-gpu/submit and has zero min-h-[30px..42px] interactive classes remaining', () => {
  const workspaceSource = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'northbarn', 'FilmStudioWorkspace.tsx'),
    'utf8'
  );
  assert.ok(
    workspaceSource.includes("'/api/cloud-gpu/submit'"),
    'FilmStudioWorkspace.tsx must wire POST /api/cloud-gpu/submit for direct 48 GB Pod rendering'
  );
  assert.ok(
    workspaceSource.includes('data-testid="build-song-length-clips-btn"'),
    'FilmStudioWorkspace.tsx must expose build-song-length-clips-btn'
  );
  assert.ok(
    workspaceSource.includes('stage5-pod-submit-'),
    'FilmStudioWorkspace.tsx must expose stage5-pod-submit-${beatNumber} buttons'
  );

  const undersizedMatches = workspaceSource.match(
    /min-h-\[(?:3[0-9]|4[012])px\]/g
  );
  assert.equal(
    undersizedMatches,
    null,
    `Found remaining < 44px min-h classes in FilmStudioWorkspace.tsx: ${undersizedMatches?.join(', ')}`
  );
  assert.ok(
    workspaceSource.includes("'prj_90f9526b6de8'"),
    'FilmStudioWorkspace.tsx must recognize canonical Where Starlight Falls project ID prj_90f9526b6de8 for Restore 12-Beat Preset'
  );
  assert.equal(
    /<button\b[\s\S]{0,280}?className="[^"]*\bh-(?:8|9|10)\b/.test(workspaceSource),
    false,
    'FilmStudioWorkspace.tsx must not use h-8/h-9/h-10 (< 44px) on <button> elements'
  );
});

test('buildSongLengthFilmScenes leaves paintedPreviewUrl empty by default and only uses Starlight presets on explicit opt-in', () => {
  const customProjectScenes = buildSongLengthFilmScenes({
    durationSec: 48,
    bpm: 120,
    projectTitle: 'Midnight Tram',
    storyOrConceptText: 'A tram glides through rain-slicked cobbles.',
  });
  assert.ok(customProjectScenes.length > 0);
  for (const sc of customProjectScenes) {
    assert.equal(
      sc.paintedPreviewUrl,
      '',
      `Expected empty paintedPreviewUrl for non-Starlight beat #${sc.beatNumber}`
    );
  }

  // Explicit opt-in preserves Where Starlight Falls preset artwork
  const starlightScenes = buildSongLengthFilmScenes({
    durationSec: 48,
    bpm: 120,
    projectTitle: 'Where Starlight Falls',
    useStarlightPresetPreviews: true,
  });
  assert.ok(starlightScenes.length > 0);
  for (const sc of starlightScenes) {
    assert.ok(
      sc.paintedPreviewUrl.trim().length > 0,
      `Expected Starlight preset paintedPreviewUrl for beat #${sc.beatNumber} when opted in`
    );
  }

  // Existing non-empty preview URLs are preserved even when opt-in is false
  const existingWithPreview: FilmSceneBlockCard[] = [
    {
      ...customProjectScenes[0]!,
      paintedPreviewUrl: '/api/vault/images/custom_beat_01.png',
    },
  ];
  const preserved = buildSongLengthFilmScenes({
    durationSec: 48,
    bpm: 120,
    projectTitle: 'Midnight Tram',
    existingScenes: existingWithPreview,
  });
  assert.equal(
    preserved[0]!.paintedPreviewUrl,
    '/api/vault/images/custom_beat_01.png'
  );
  if (preserved.length > 1) {
    assert.equal(preserved[1]!.paintedPreviewUrl, '');
  }
});

