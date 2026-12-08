import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertSafeAudioFileName,
  assertSafeProjectId,
  inspectProjectAudioManifest,
  MediaValidationError,
  resolveProjectAudioFilePath,
  saveUploadedProjectAudio,
} from './projectMediaStore';

function withTempMediaRoot(fn: (rootDir: string) => void): void {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-media-test-'));
  try {
    fn(rootDir);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
}

test('empty or missing project directory returns hasPlayableAudio=false and hasAllFourStems=false', () => {
  withTempMediaRoot((rootDir) => {
    const manifest = inspectProjectAudioManifest('prj_missing', rootDir);
    assert.equal(manifest.projectId, 'prj_missing');
    assert.equal(manifest.hasPlayableAudio, false);
    assert.equal(manifest.hasAllFourStems, false);
    assert.equal(manifest.masterTrack, null);
    assert.equal(manifest.stems.drums, null);
    assert.equal(manifest.stems.bass, null);
    assert.equal(manifest.stems.melodics, null);
    assert.equal(manifest.stems.vocals, null);
    assert.equal(manifest.stemScore, null);
  });
});

test('0-byte audio files on disk are ignored and do not report playable audio', () => {
  withTempMediaRoot((rootDir) => {
    const projDir = path.join(rootDir, 'prj_zero');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'song.mp3'), Buffer.alloc(0));
    fs.writeFileSync(path.join(projDir, 'vocals.flac'), Buffer.alloc(0));

    const manifest = inspectProjectAudioManifest('prj_zero', rootDir);
    assert.equal(manifest.hasPlayableAudio, false);
    assert.equal(manifest.masterTrack, null);
    assert.equal(manifest.stems.vocals, null);
    assert.equal(
      resolveProjectAudioFilePath('prj_zero', 'song.mp3', rootDir),
      null
    );
  });
});

test('4 FLAC stems + master MP3 + stem-score.json resolve with exact byte sizes and parsed envelopes', () => {
  withTempMediaRoot((rootDir) => {
    const projDir = path.join(rootDir, 'prj_90f9526b6de8');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(
      path.join(projDir, 'where-starlight-falls.mp3'),
      Buffer.from('ID3-FAKE-MP3-BYTES')
    );
    fs.writeFileSync(path.join(projDir, 'drums.flac'), Buffer.from('fLaC-drums'));
    fs.writeFileSync(path.join(projDir, 'bass.flac'), Buffer.from('fLaC-bass-1'));
    fs.writeFileSync(
      path.join(projDir, 'melodics.flac'),
      Buffer.from('fLaC-melodics')
    );
    fs.writeFileSync(path.join(projDir, 'vocals.flac'), Buffer.from('fLaC-vocals!'));
    fs.writeFileSync(
      path.join(projDir, 'stem-score.json'),
      JSON.stringify({
        title: 'Where Starlight Falls — Aiyla Xira',
        durationSec: 180.0359,
        bpm: 157.89,
        lookAheadMs: 400,
        envelopes: {
          drums: [0.1, 0.9, 0.4],
          bass: [0.2, 0.8, 0.5],
          melodics: [0.3, 0.7, 0.6],
          vocals: [0.4, 0.85, 0.2],
        },
      })
    );

    const manifest = inspectProjectAudioManifest('prj_90f9526b6de8', rootDir);
    assert.equal(manifest.hasPlayableAudio, true);
    assert.equal(manifest.hasAllFourStems, true);
    assert.equal(manifest.masterTrack?.fileName, 'where-starlight-falls.mp3');
    assert.equal(manifest.masterTrack?.sizeBytes, 18);
    assert.equal(manifest.masterTrack?.mimeType, 'audio/mpeg');
    assert.equal(
      manifest.stems.vocals?.url,
      '/api/media/prj_90f9526b6de8/file/vocals.flac'
    );
    assert.equal(manifest.stems.vocals?.mimeType, 'audio/flac');
    assert.equal(manifest.stems.vocals?.sizeBytes, 12);
    assert.equal(manifest.stemScore?.bpm, 157.89);
    assert.deepEqual(manifest.stemScore?.envelopes.vocals, [0.4, 0.85, 0.2]);
  });
});

test('path traversal, unsupported extensions, bad projectIds, and 0-byte uploads throw MediaValidationError', () => {
  assert.throws(() => assertSafeProjectId('../bad'), MediaValidationError);
  assert.throws(() => assertSafeProjectId('a'), MediaValidationError);
  assert.throws(
    () => assertSafeAudioFileName('../secret.mp3'),
    MediaValidationError
  );
  assert.throws(
    () => assertSafeAudioFileName('sub/track.mp3'),
    MediaValidationError
  );
  assert.throws(
    () => assertSafeAudioFileName('payload.exe'),
    MediaValidationError
  );

  withTempMediaRoot((rootDir) => {
    assert.throws(
      () =>
        saveUploadedProjectAudio({
          projectId: 'prj_test',
          rawFileName: 'empty.mp3',
          bytes: Buffer.alloc(0),
          mediaRootDir: rootDir,
        }),
      MediaValidationError
    );
    assert.throws(
      () =>
        saveUploadedProjectAudio({
          projectId: 'prj_test',
          rawFileName: 'bad.sh',
          bytes: Buffer.from('echo hi'),
          mediaRootDir: rootDir,
        }),
      MediaValidationError
    );
  });
});

test('uploading a single master wav/mp3 sets hasPlayableAudio=true and hasAllFourStems=false', () => {
  withTempMediaRoot((rootDir) => {
    const manifest = saveUploadedProjectAudio({
      projectId: 'prj_harmonic_frequencies_track2',
      rawFileName: 'Harmonic Frequencies Mix (v1).wav',
      slot: 'master',
      bytes: Buffer.from('RIFF0000WAVEfmt '),
      mediaRootDir: rootDir,
    });

    assert.equal(manifest.hasPlayableAudio, true);
    assert.equal(manifest.hasAllFourStems, false);
    assert.equal(
      manifest.masterTrack?.fileName,
      'Harmonic_Frequencies_Mix__v1_.wav'
    );
    assert.equal(manifest.masterTrack?.mimeType, 'audio/wav');
    assert.equal(manifest.stems.drums, null);
  });
});
