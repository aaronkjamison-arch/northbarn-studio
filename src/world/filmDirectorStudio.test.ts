import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDefaultMusicVideoFilmProject,
  createDialogueSceneFilmProject,
  duplicateFilmScene,
  evaluateFilmProjectAtTime,
  evaluateScriptVisemeAtProgress,
  getTotalFilmDurationSec,
} from './filmDirectorStudio';

test('multi-scene music video timeline resolves scene cuts and total duration accurately', () => {
  const project = createDefaultMusicVideoFilmProject();
  const total = getTotalFilmDurationSec(project);
  assert.equal(total, 17.5);

  const frame0 = evaluateFilmProjectAtTime(project, 0.5);
  assert.equal(frame0.sceneIndex, 0);
  assert.equal(frame0.scene.id, 'scene_mv_1');
  assert.equal(frame0.focalLengthMm, 85);
  assert.equal(frame0.recommendedVaceStrength, 0.62);

  const frameScene2 = evaluateFilmProjectAtTime(project, 5.2);
  assert.equal(frameScene2.sceneIndex, 1);
  assert.equal(frameScene2.scene.id, 'scene_mv_2');
  assert.equal(frameScene2.focalLengthMm, 50);

  const frameScene3 = evaluateFilmProjectAtTime(project, 10.5);
  assert.equal(frameScene3.sceneIndex, 2);
  assert.equal(frameScene3.scene.roomId, 'obsidian_soundstage');
  assert.ok(frameScene3.focalLengthMm >= 24 && frameScene3.focalLengthMm <= 35);
});

test('actor blocking interpolates start-to-end waypoints and activates locomotion speed', () => {
  const project = createDefaultMusicVideoFilmProject();
  // Scene 2 starts at 4.0s and spans 4.5s (4.0s .. 8.5s); Lead walks from z=-0.6 to z=1.75
  const startCut = evaluateFilmProjectAtTime(project, 4.05);
  const midWalk = evaluateFilmProjectAtTime(project, 6.25);
  const endCut = evaluateFilmProjectAtTime(project, 8.45);

  const leadStart = startCut.actors['mark_lead']!;
  const leadMid = midWalk.actors['mark_lead']!;
  const leadEnd = endCut.actors['mark_lead']!;

  assert.ok(leadMid.z > leadStart.z && leadEnd.z > leadMid.z);
  assert.equal(leadMid.isLocomoting, true);
  assert.ok(leadMid.travelSpeedMps > 0.2);
  // Gaze target 'partner' turns head toward Co-Star on +X
  assert.notEqual(leadMid.headLookYawRad, 0);
});

test('phoneme-to-viseme solver differentiates bilabial closures from open sung vowels', () => {
  const silent = evaluateScriptVisemeAtProgress({
    vocalMode: 'silent',
    scriptLine: 'Mama boom',
    melodyContour: 'pop_hook',
    basePitchHz: 240,
    progress01: 0.4,
    sceneLocalSec: 1.5,
    bpm: 124,
  });
  assert.equal(silent.isVoicing, false);
  assert.equal(silent.jawOpen01, 0);

  const openSing = evaluateScriptVisemeAtProgress({
    vocalMode: 'singing',
    scriptLine: 'Starlight ah',
    melodyContour: 'pop_hook',
    basePitchHz: 240,
    progress01: 0.72, // lands on 'ah'
    sceneLocalSec: 2.1,
    bpm: 124,
  });
  assert.equal(openSing.isVoicing, true);
  assert.ok(openSing.jawOpen01 > 0.45);
  assert.ok(openSing.currentPitchHz > 200);

  const closedLabial = evaluateScriptVisemeAtProgress({
    vocalMode: 'talking',
    scriptLine: 'mmm',
    melodyContour: 'natural_speech',
    basePitchHz: 180,
    progress01: 0.5,
    sceneLocalSec: 1.2,
    bpm: 100,
  });
  assert.equal(closedLabial.isVoicing, true);
  assert.ok(closedLabial.jawOpen01 <= 0.05);
});

test('dialogue template and scene duplication preserve valid indoor camera bounds', () => {
  const dlg = createDialogueSceneFilmProject();
  const extended = duplicateFilmScene(dlg, 'scene_dlg_2');
  assert.equal(extended.scenes.length, 4);

  const frame = evaluateFilmProjectAtTime(extended, 6.0);
  // Barn workshop is 18m x 15m x 6.8m; camera must stay inside walls
  assert.ok(Math.abs(frame.cameraPosition[0]) <= 9.0);
  assert.ok(frame.cameraPosition[1] >= 0.85 && frame.cameraPosition[1] <= 6.2);
  assert.ok(frame.activeSubtitle !== null);
});
