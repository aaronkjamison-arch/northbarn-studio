import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNorthBarnDriveJobPayload,
  classifyStudioDriveFile,
  createDefaultSisterVideoPlan,
  detectDuplicateDriveFolders,
  runContinuityCriticAudit,
  sanitizeBeatCards,
  toggleBeatToolMix,
} from './studioHubPlanner';

test('createDefaultSisterVideoPlan passes Continuity Locks 1-4 out of the box', () => {
  const plan = createDefaultSisterVideoPlan();
  assert.equal(plan.continuityAudit.passed, true);
  assert.equal(plan.continuityAudit.firstTropeDiscarded, true);
  assert.equal(plan.beats.length, 4);
  for (const beat of plan.beats) {
    assert.ok(beat.vaceStrength >= 0.55 && beat.vaceStrength <= 0.85);
    assert.ok(beat.fxIntensity <= 0.84);
  }
});

test('sanitizeBeatCards clamps out-of-bounds VACE 0.96 and Ruskin 0.99 into safe bounds', () => {
  const plan = createDefaultSisterVideoPlan();
  const dirty = [
    {
      ...plan.beats[0],
      vaceStrength: 0.96,
      fxIntensity: 0.99,
      bpm: 260,
      continuityLockNote: '',
    },
  ];
  const cleaned = sanitizeBeatCards(dirty);
  assert.equal(cleaned[0].vaceStrength, 0.85);
  assert.equal(cleaned[0].fxIntensity, 0.84);
  assert.equal(cleaned[0].bpm, 180);
  assert.ok(cleaned[0].continuityLockNote.length >= 8);
});

test('runContinuityCriticAudit fails closed if First-Trope Throwaway is kept instead of cut', () => {
  const plan = createDefaultSisterVideoPlan();
  const badThoughts = plan.thoughts.map((t) =>
    t.kind === 'first_trope_throwaway' ? { ...t, decision: 'keep' as const } : t
  );
  const audit = runContinuityCriticAudit(badThoughts, plan.beats);
  assert.equal(audit.passed, false);
  assert.equal(audit.firstTropeDiscarded, false);
});

test('toggleBeatToolMix toggles pill and marks pinnedByDirector = true', () => {
  const plan = createDefaultSisterVideoPlan();
  const beat0 = plan.beats[0];
  assert.equal(beat0.pinnedByDirector, false);
  const updated = toggleBeatToolMix(beat0, 'master_4k_finish');
  assert.equal(updated.pinnedByDirector, true);
  assert.ok(updated.toolMix.includes('master_4k_finish'));
});

test('detectDuplicateDriveFolders catches NorthBarn-Cloud-GPU (1) collision folders', () => {
  const clean = detectDuplicateDriveFolders([
    { id: 'f1', name: 'NorthBarn-Cloud-GPU' },
    { id: 'f2', name: 'Sister-Music-Video' },
  ]);
  assert.equal(clean, null);

  const dup = detectDuplicateDriveFolders([
    { id: 'f1', name: 'NorthBarn-Cloud-GPU' },
    { id: 'f2', name: 'NorthBarn-Cloud-GPU (1)' },
  ]);
  assert.ok(dup);
  assert.equal(dup.duplicatesFound.length, 2);
});

test('classifyStudioDriveFile categorizes stems, GLBs, reference sheets, takes, and heartbeats', () => {
  assert.equal(classifyStudioDriveFile('worker_heartbeat.json', 'application/json'), 'cloud_heartbeat');
  assert.equal(classifyStudioDriveFile('sister_lead_rigged.glb', 'model/gltf-binary'), 'model_3d');
  assert.equal(classifyStudioDriveFile('vocals_lead.flac', 'audio/flac'), 'audio_stem');
  assert.equal(classifyStudioDriveFile('stage2_turnaround_sheet.png', 'image/png'), 'reference_image');
  assert.equal(classifyStudioDriveFile('shot03_take2_4k.mp4', 'video/mp4'), 'video_take');
});

test('buildNorthBarnDriveJobPayload emits nbs.runpod-cloud48.v2 schema with temporalAovFused', () => {
  const plan = createDefaultSisterVideoPlan();
  const job = buildNorthBarnDriveJobPayload({
    projectId: plan.projectId,
    projectTitle: plan.title,
    beat: plan.beats[1],
  });
  assert.ok(job.filename.endsWith('.json'));
  assert.equal(job.payload.schema, 'nbs.runpod-cloud48.v2');
  assert.equal(job.payload.kind, 'film_ultra96_v2v_s2v');
  assert.equal(job.payload.temporalAovFused, true);
});
