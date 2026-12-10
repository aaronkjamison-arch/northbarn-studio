import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyShotPackArtifactReceipt } from '../agent/taskGuard';
import {
  buildAiTimelineEditProposal,
  createAiTimelineUndoSnapshot,
  restoreAiTimelineUndoSnapshot,
} from './aiTimelineEditor';
import {
  FILM_SCENE_3D_MEDIA_FIELDS,
  hydrateSceneMediaForShotPack,
  hydrateScenesMediaForShotPack,
  mergePreservedSceneMediaUrls,
  stripFilmScenes3DMediaFields,
  uploadBeatSnapBundleToVault,
  uploadControlVideoToDisk,
} from './filmMediaOffload';
import {
  buildRunPodAntigravityShotPack,
  createDefaultWhereStarlightFallsScenes,
  createInitialNorthBarnMultiStudioState,
} from './northBarnStudioStore';
import {
  buildNorthBarnShotPackBundleV3,
  normalizeShotPackToV3,
} from './shotPackV3';
import {
  MAX_ROOM_EXTRA_BYTES,
  RoomExtraValidationError,
  serializeAndValidateRoomExtra,
} from './sqliteHubDb';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const SAMPLE_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ...Array.from({ length: 120 }, (_, i) => i & 0xff),
]);
const SAMPLE_JPEG_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  ...Array.from({ length: 120 }, (_, i) => (i + 17) & 0xff),
]);
const SAMPLE_WEBM_BYTES = Uint8Array.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81,
  ...Array.from({ length: 96 }, (_, i) => (i + 33) & 0xff),
]);

const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(SAMPLE_PNG_BYTES).toString('base64')}`;
const SAMPLE_JPEG_DATA_URL = `data:image/jpeg;base64,${Buffer.from(SAMPLE_JPEG_BYTES).toString('base64')}`;
const SAMPLE_WEBM_DATA_URL = `data:video/webm;base64,${Buffer.from(SAMPLE_WEBM_BYTES).toString('base64')}`;

test('stripFilmScenes3DMediaFields omits all 8 3D media fields for Stage 6 RPC payloads', () => {
  const scenes = createDefaultWhereStarlightFallsScenes().map((sc, idx) => ({
    ...sc,
    start3DSnapUrl: `/api/vault/images/film/vimg_${String(idx).padStart(24, '0')}.jpg`,
    end3DSnapUrl: `/api/vault/images/film/vimg_${String(idx).padStart(24, '1')}.jpg`,
    aov3DSnapUrl: `/api/vault/images/film/vimg_${String(idx).padStart(24, '2')}.png`,
    controlVideoDataUrl: `/api/media/prj_starlight/control-videos/cvid_${String(idx).padStart(24, '3')}.webm`,
    start3DSnapUrl9x16: SAMPLE_JPEG_DATA_URL,
    end3DSnapUrl9x16: SAMPLE_JPEG_DATA_URL,
    aov3DSnapUrl9x16: SAMPLE_PNG_DATA_URL,
    controlVideoDataUrl9x16: SAMPLE_WEBM_DATA_URL,
  }));

  const stripped = stripFilmScenes3DMediaFields(scenes);
  assert.equal(stripped.length, scenes.length);
  for (const sc of stripped) {
    for (const field of FILM_SCENE_3D_MEDIA_FIELDS) {
      assert.equal(
        field in sc,
        false,
        `Expected Stage 6 RPC scene to omit ${field}`
      );
    }
  }
  const serialized = JSON.stringify(stripped);
  assert.equal(serialized.includes('data:image/'), false);
  assert.equal(serialized.includes('data:video/'), false);
});

test('mergePreservedSceneMediaUrls restores disk-backed 3D URLs on untouched, split, and undone clips', () => {
  const vaultStart = '/api/vault/images/film/vimg_aaaaaaaaaaaaaaaaaaaaaaaa.jpg';
  const vaultEnd = '/api/vault/images/film/vimg_bbbbbbbbbbbbbbbbbbbbbbbb.jpg';
  const vaultAov = '/api/vault/images/film/vimg_cccccccccccccccccccccccc.png';
  const controlUrl =
    '/api/media/prj_starlight/control-videos/cvid_dddddddddddddddddddddddd.webm';

  const currentScenes = createDefaultWhereStarlightFallsScenes().map((sc, idx) =>
    idx === 0
      ? {
          ...sc,
          start3DSnapUrl: vaultStart,
          end3DSnapUrl: vaultEnd,
          aov3DSnapUrl: vaultAov,
          controlVideoDataUrl: controlUrl,
        }
      : {
          ...sc,
          start3DSnapUrl: `/api/vault/images/film/vimg_${String(idx).padStart(24, 'e')}.jpg`,
        }
  );

  // Stage 6 RPC sends stripped scenes to server
  const strippedRequestScenes = stripFilmScenes3DMediaFields(currentScenes);
  const proposal = buildAiTimelineEditProposal({
    direction: 'split beat 1',
    scenes: strippedRequestScenes,
    durationSec: 180,
    bpm: 120,
    ops: [{ op: 'split_clip_at_beat', beatNumber: 1 }],
  });

  // Undo snapshot captured before apply
  const undoSnap = createAiTimelineUndoSnapshot(
    currentScenes,
    undefined,
    'split beat 1'
  );

  // Apply merges preserved URLs back onto both untouched and split clips
  const merged = mergePreservedSceneMediaUrls(
    proposal.afterScenes,
    currentScenes
  );
  assert.equal(merged.length, 13);
  assert.equal(merged[0]!.start3DSnapUrl, vaultStart);
  assert.equal(merged[0]!.end3DSnapUrl, vaultEnd);
  assert.equal(merged[0]!.aov3DSnapUrl, vaultAov);
  assert.equal(merged[0]!.controlVideoDataUrl, controlUrl);
  // Second half of split inherits parent disk-backed URLs
  assert.equal(merged[1]!.start3DSnapUrl, vaultStart);
  assert.equal(merged[1]!.end3DSnapUrl, vaultEnd);
  assert.equal(merged[1]!.aov3DSnapUrl, vaultAov);
  assert.equal(merged[1]!.controlVideoDataUrl, controlUrl);
  // Untouched clip (shifted from index 1 -> index 2) preserves its own URL
  assert.equal(
    merged[2]!.start3DSnapUrl,
    currentScenes[1]!.start3DSnapUrl
  );

  // Undo restores original 12 clips with all original URLs intact
  const restored = restoreAiTimelineUndoSnapshot(undoSnap);
  assert.equal(restored.scenes.length, 12);
  assert.equal(restored.scenes[0]!.start3DSnapUrl, vaultStart);
  assert.equal(restored.scenes[0]!.controlVideoDataUrl, controlUrl);
});

test('uploadBeatSnapBundleToVault and uploadControlVideoToDisk return disk URLs and fail explicitly on HTTP errors', async () => {
  let uploadCount = 0;
  const okFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    uploadCount += 1;
    if (url.startsWith('/api/vault/images/upload?studioId=film')) {
      const hex = String(uploadCount).padStart(24, 'a');
      const ct = String(
        (init?.headers as Record<string, string> | undefined)?.['Content-Type'] ??
          'image/png'
      );
      const ext = ct === 'image/jpeg' ? '.jpg' : '.png';
      return new Response(
        JSON.stringify({
          ok: true,
          image: { url: `/api/vault/images/film/vimg_${hex}${ext}` },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === '/api/media/prj_starlight/control-videos') {
      return new Response(
        JSON.stringify({
          ok: true,
          video: {
            url: '/api/media/prj_starlight/control-videos/cvid_0123456789abcdef01234567.webm',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: 'Unexpected URL' }), {
      status: 404,
    });
  }) as typeof fetch;

  const uploadedSnaps = await uploadBeatSnapBundleToVault(
    {
      start3DSnapUrl: SAMPLE_JPEG_DATA_URL,
      end3DSnapUrl: SAMPLE_JPEG_DATA_URL,
      aov3DSnapUrl: SAMPLE_PNG_DATA_URL,
    },
    okFetch
  );
  assert.match(uploadedSnaps.start3DSnapUrl, /^\/api\/vault\/images\/film\/vimg_[a-f0-9]{24}\.jpg$/);
  assert.match(uploadedSnaps.end3DSnapUrl, /^\/api\/vault\/images\/film\/vimg_[a-f0-9]{24}\.jpg$/);
  assert.match(uploadedSnaps.aov3DSnapUrl, /^\/api\/vault\/images\/film\/vimg_[a-f0-9]{24}\.png$/);
  assert.equal(uploadCount, 3);

  // Already-uploaded disk URLs are not re-uploaded
  const reused = await uploadBeatSnapBundleToVault(uploadedSnaps, okFetch);
  assert.deepEqual(reused, uploadedSnaps);
  assert.equal(uploadCount, 3);

  const uploadedVideoUrl = await uploadControlVideoToDisk(
    'prj_starlight',
    { dataUrl: SAMPLE_WEBM_DATA_URL },
    okFetch
  );
  assert.equal(
    uploadedVideoUrl,
    '/api/media/prj_starlight/control-videos/cvid_0123456789abcdef01234567.webm'
  );

  // Explicit failure on server error (never silently returns inline base64)
  const failFetch = (async () =>
    new Response(JSON.stringify({ error: 'Disk full' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  await assert.rejects(
    () =>
      uploadBeatSnapBundleToVault(
        {
          start3DSnapUrl: SAMPLE_PNG_DATA_URL,
          end3DSnapUrl: SAMPLE_PNG_DATA_URL,
          aov3DSnapUrl: SAMPLE_PNG_DATA_URL,
        },
        failFetch
      ),
    /Disk full/
  );
  await assert.rejects(
    () =>
      uploadControlVideoToDisk(
        'prj_starlight',
        { bytes: SAMPLE_WEBM_BYTES },
        failFetch
      ),
    /Disk full/
  );
});

test('hydrateSceneMediaForShotPack hydrates disk-backed URLs on demand and passes taskGuard.ts Shot Pack v3 validation', async () => {
  const initialState = createInitialNorthBarnMultiStudioState();
  const filmRoom = initialState.studios.film;
  const baseScene = filmRoom.filmScenes[0]!;

  const startUrl = '/api/vault/images/film/vimg_111111111111111111111111.png';
  const endUrl = '/api/vault/images/film/vimg_222222222222222222222222.png';
  const aovUrl = '/api/vault/images/film/vimg_333333333333333333333333.png';
  const videoUrl =
    '/api/media/prj_starlight/control-videos/cvid_444444444444444444444444.webm';

  const diskBackedScene = {
    ...baseScene,
    start3DSnapUrl: startUrl,
    end3DSnapUrl: endUrl,
    aov3DSnapUrl: aovUrl,
    controlVideoDataUrl: videoUrl,
    controlVideoFilename: 'beat-01-depth-normal-control_video.webm',
    controlVideoDurationSec: 2.5,
    controlVideoFrameCount: 60,
  };

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === startUrl || url === endUrl || url === aovUrl) {
      return new Response(SAMPLE_PNG_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    if (url === videoUrl) {
      return new Response(SAMPLE_WEBM_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'video/webm' },
      });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const hydratedScene = await hydrateSceneMediaForShotPack(
    diskBackedScene,
    mockFetch
  );
  assert.equal(hydratedScene.start3DSnapUrl, SAMPLE_PNG_DATA_URL);
  assert.equal(hydratedScene.end3DSnapUrl, SAMPLE_PNG_DATA_URL);
  assert.equal(hydratedScene.aov3DSnapUrl, SAMPLE_PNG_DATA_URL);
  assert.equal(hydratedScene.controlVideoDataUrl, SAMPLE_WEBM_DATA_URL);

  const legacyShotPack = buildRunPodAntigravityShotPack(filmRoom, hydratedScene);
  const normalized = normalizeShotPackToV3(legacyShotPack);
  assert.equal(normalized.valid, true);
  assert.ok(normalized.shotPack);

  const receipt = verifyShotPackArtifactReceipt(normalized.shotPack);
  assert.equal(
    receipt.valid,
    true,
    `Expected hydrated Shot Pack v3 to pass taskGuard receipt validation, got: ${receipt.reason}`
  );

  // Multi-scene bundle hydration (Stage 5 & Stage 7 full bundle exports)
  const twoDiskScenes = [
    diskBackedScene,
    {
      ...filmRoom.filmScenes[1]!,
      start3DSnapUrl: startUrl,
      end3DSnapUrl: endUrl,
      aov3DSnapUrl: aovUrl,
      controlVideoDataUrl: videoUrl,
    },
  ];
  const hydratedBundleScenes = await hydrateScenesMediaForShotPack(
    twoDiskScenes,
    mockFetch
  );
  const bundle = buildNorthBarnShotPackBundleV3({
    projectId: filmRoom.activeProjectId,
    projectTitle: filmRoom.projectTitle,
    shotPacks: hydratedBundleScenes.map((sc) =>
      buildRunPodAntigravityShotPack(filmRoom, sc)
    ),
  });
  assert.equal(bundle.shotPacks.length, 2);
  for (const sp of bundle.shotPacks) {
    const spReceipt = verifyShotPackArtifactReceipt(sp);
    assert.equal(
      spReceipt.valid,
      true,
      `Expected hydrated bundle Shot Pack to pass taskGuard receipt validation, got: ${spReceipt.reason}`
    );
  }

  // Missing disk file fails closed during hydration
  await assert.rejects(
    () =>
      hydrateSceneMediaForShotPack(
        {
          ...diskBackedScene,
          start3DSnapUrl: '/api/vault/images/film/vimg_999999999999999999999999.png',
        },
        mockFetch
      ),
    /Not found|Failed to load disk-backed 3D media/
  );
});

test('12-beat Film roomExtra shrinks by >95% (< 64 KiB, < 2 ms stringify) when offloading 3D media to disk URLs', () => {
  const baseScenes = createDefaultWhereStarlightFallsScenes();
  // Simulate realistic inline base64 snaps (~25 KB each) + WebM control video (~120 KB) per beat
  const fakeSnapB64 = `data:image/jpeg;base64,${'A'.repeat(25_000)}`;
  const fakeAovB64 = `data:image/png;base64,${'B'.repeat(30_000)}`;
  const fakeWebmB64 = `data:video/webm;base64,${'C'.repeat(120_000)}`;

  const inlineScenes = baseScenes.map((sc) => ({
    ...sc,
    start3DSnapUrl: fakeSnapB64,
    end3DSnapUrl: fakeSnapB64,
    aov3DSnapUrl: fakeAovB64,
    controlVideoDataUrl: fakeWebmB64,
    start3DSnapUrl9x16: fakeSnapB64,
    end3DSnapUrl9x16: fakeSnapB64,
    aov3DSnapUrl9x16: fakeAovB64,
    controlVideoDataUrl9x16: fakeWebmB64,
  }));

  const diskScenes = baseScenes.map((sc, idx) => {
    const tag = String(idx).padStart(24, '0');
    return {
      ...sc,
      start3DSnapUrl: `/api/vault/images/film/vimg_${tag}.jpg`,
      end3DSnapUrl: `/api/vault/images/film/vimg_${tag}.jpg`,
      aov3DSnapUrl: `/api/vault/images/film/vimg_${tag}.png`,
      controlVideoDataUrl: `/api/media/prj_starlight/control-videos/cvid_${tag}.webm`,
      start3DSnapUrl9x16: `/api/vault/images/film/vimg_${tag}.jpg`,
      end3DSnapUrl9x16: `/api/vault/images/film/vimg_${tag}.jpg`,
      aov3DSnapUrl9x16: `/api/vault/images/film/vimg_${tag}.png`,
      controlVideoDataUrl9x16: `/api/media/prj_starlight/control-videos/cvid_${tag}.webm`,
    };
  });

  const beforeBytes = Buffer.byteLength(
    JSON.stringify({ filmScenes: inlineScenes }),
    'utf8'
  );
  assert.ok(
    beforeBytes > MAX_ROOM_EXTRA_BYTES,
    'Baseline inline 12-beat roomExtra should exceed MAX_ROOM_EXTRA_BYTES'
  );
  assert.throws(
    () => serializeAndValidateRoomExtra({ filmScenes: inlineScenes }),
    (err: unknown) =>
      err instanceof RoomExtraValidationError && err.statusCode === 413
  );

  // Measure disk-backed serialization size and duration
  const serializedAfter = serializeAndValidateRoomExtra({
    filmScenes: diskScenes,
  });
  const afterBytes = Buffer.byteLength(serializedAfter, 'utf8');
  const reductionPct = ((beforeBytes - afterBytes) / beforeBytes) * 100;

  assert.equal(serializedAfter.includes('data:image/'), false);
  assert.equal(serializedAfter.includes('data:video/'), false);
  assert.ok(
    afterBytes < 65_536,
    `Expected disk-backed 12-beat roomExtra < 64 KiB, got ${afterBytes} bytes`
  );
  assert.ok(
    reductionPct > 95,
    `Expected >95% payload reduction, got ${reductionPct.toFixed(2)}%`
  );

  // Warmup + measure median JSON.stringify time
  JSON.stringify({ filmScenes: diskScenes });
  const samplesMs: number[] = [];
  for (let i = 0; i < 9; i += 1) {
    const t0 = performance.now();
    JSON.stringify({ filmScenes: diskScenes });
    samplesMs.push(performance.now() - t0);
  }
  samplesMs.sort((a, b) => a - b);
  const medianMs = samplesMs[Math.floor(samplesMs.length / 2)]!;
  assert.ok(
    medianMs < 2,
    `Expected disk-backed JSON.stringify median < 2 ms, got ${medianMs.toFixed(3)} ms`
  );
});

test('regression guard: TeaRide3DStageCards and FilmStudioWorkspace never store raw inline base64 snaps or send them in Stage 6 RPCs', () => {
  const stageCardsSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/northbarn/TeaRide3DStageCards.tsx'),
    'utf8'
  );
  const workspaceSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src/components/northbarn/FilmStudioWorkspace.tsx'),
    'utf8'
  );

  assert.match(stageCardsSrc, /uploadBeatSnapBundleToVault/);
  assert.match(stageCardsSrc, /uploadControlVideoToDisk/);
  assert.doesNotMatch(
    stageCardsSrc,
    /onUpdateScene\([\s\S]{0,200}bundle\.start3DSnapUrl/
  );
  assert.doesNotMatch(
    stageCardsSrc,
    /onUpdateScene\([\s\S]{0,250}clip\.dataUrl/
  );

  assert.match(workspaceSrc, /stripFilmScenes3DMediaFields\(room\.filmScenes\)/);
  assert.match(
    workspaceSrc,
    /mergePreservedSceneMediaUrls\(\s*pendingAiEdit\.afterScenes,\s*room\.filmScenes\s*\)/
  );
  assert.match(workspaceSrc, /hydrateSceneMediaForShotPack\(scene\)/);
  assert.match(
    workspaceSrc,
    /hydrateScenesMediaForShotPack\(\s*room\.filmScenes\s*\)/
  );
  assert.doesNotMatch(
    workspaceSrc,
    /room\.filmScenes\.map\(\(sc\)\s*=>\s*buildRunPodAntigravityShotPack/
  );
});
