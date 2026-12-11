import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_FILM_COLOR_LOOK,
  MAX_STITCH_CLIP_DURATION_SEC,
  MAX_STITCH_TOTAL_DURATION_SEC,
  MIN_CLIP_DURATION_SEC,
  VALID_FILM_COLOR_LOOKS,
  applyAiTimelineEditOps,
  buildAiTimelineEditProposal,
  compileDirectionToAiEditOps,
  createAiTimelineUndoSnapshot,
  getBeatDurationSec,
  normalizeColorLook,
  normalizeContiguousBeatTimeline,
  parseAiTimelineEditOps,
  parseFilmColorLook,
  parseTimelineScenesInput,
  resolveDirectionColorLook,
  restoreAiTimelineUndoSnapshot,
  type StemEnvelopeMap,
} from './aiTimelineEditor';
import { DomainValidationError } from './studioValidators';
import {
  createDefaultWhereStarlightFallsScenes,
  type FilmSceneBlockCard,
} from './northBarnStudioStore';

function assertContiguousInvariant(
  scenes: FilmSceneBlockCard[],
  expectedDurationSec: number
): void {
  assert.ok(scenes.length > 0, 'Timeline must have at least 1 clip');
  assert.equal(scenes[0]!.startSec, 0, 'First clip must start at 0s');
  const expectedEnd = Math.round(expectedDurationSec * 100) / 100;
  assert.equal(
    scenes[scenes.length - 1]!.endSec,
    expectedEnd,
    `Last clip must end at ${expectedEnd}s`
  );

  for (let i = 0; i < scenes.length; i += 1) {
    const sc = scenes[i]!;
    assert.equal(sc.beatNumber, i + 1, 'beatNumber must be sequential 1..N');
    const span = Math.round((sc.endSec - sc.startSec) * 100) / 100;
    assert.ok(
      span >= MIN_CLIP_DURATION_SEC - 0.001,
      `Beat ${sc.beatNumber} duration ${span}s must be >= ${MIN_CLIP_DURATION_SEC}s`
    );
    if (i > 0) {
      assert.equal(
        sc.startSec,
        scenes[i - 1]!.endSec,
        `Zero gaps/overlaps between Beat ${i} and Beat ${i + 1}`
      );
    }
  }
}

test('normalizeContiguousBeatTimeline enforces 0..durationSec contiguity across arbitrary song lengths and >12 clips', () => {
  const base12 = createDefaultWhereStarlightFallsScenes();
  const base16: FilmSceneBlockCard[] = [
    ...base12,
    ...base12.slice(0, 4).map((sc, idx) => ({
      ...sc,
      id: `${sc.id}-extra-${idx + 1}`,
      beatNumber: 13 + idx,
      title: `${sc.title} (Extra ${idx + 1})`,
    })),
  ];

  for (const durationSec of [45, 93.4, 180, 265.5]) {
    const normalized = normalizeContiguousBeatTimeline(base16, durationSec, 120, {
      snapInteriorCuts: true,
    });
    assert.equal(normalized.length, 16);
    assertContiguousInvariant(normalized, durationSec);

    // At 120 BPM, beatSec = 0.5s — verify interior cuts snap to 0.5s beat boundaries
    const beatSec = getBeatDurationSec(120);
    for (let i = 0; i < normalized.length - 1; i += 1) {
      const cut = normalized[i]!.endSec;
      const distToBeat = Math.abs(cut / beatSec - Math.round(cut / beatSec));
      assert.ok(
        distToBeat < 0.02,
        `Cut ${cut}s should align with 120 BPM beat grid (0.5s)`
      );
    }
  }
});

test('pace_to_song_energy holds longer on low-energy intro and cuts faster on high-energy drum drop', () => {
  const base = createDefaultWhereStarlightFallsScenes();
  // Low energy first third, high drum energy middle third, gentle outro
  const drums = Array.from({ length: 44 }, (_, i) =>
    i < 14 ? 0.08 : i < 30 ? 0.96 : 0.2
  );
  const bass = Array.from({ length: 44 }, (_, i) =>
    i < 14 ? 0.1 : i < 30 ? 0.9 : 0.25
  );
  const melodics = Array.from({ length: 44 }, () => 0.35);
  const vocals = Array.from({ length: 44 }, () => 0.25);
  const stemEnvelopes: StemEnvelopeMap = { drums, bass, melodics, vocals };

  const res = applyAiTimelineEditOps({
    scenes: base,
    durationSec: 180,
    bpm: 120,
    stemEnvelopes,
    ops: [{ op: 'pace_to_song_energy', intensity: 'punchy' }],
  });

  assertContiguousInvariant(res.scenes, 180);
  assert.equal(res.appliedOps.length, 1);

  const introSpan = res.scenes[0]!.endSec - res.scenes[0]!.startSec;
  const dropSpan = res.scenes[5]!.endSec - res.scenes[5]!.startSec;
  assert.ok(
    introSpan > dropSpan * 1.4,
    `Expected low-energy intro (${introSpan.toFixed(2)}s) to hold significantly longer than drum drop (${dropSpan.toFixed(2)}s)`
  );
});

test('split_clip_at_beat, merge_adjacent_clips, nudge_cut_beats, select_clip_take, reorder_clips, and set_color_look maintain invariants', () => {
  const base = createDefaultWhereStarlightFallsScenes();

  // 1. Split twice to push >12 clips (12 -> 14 clips)
  const splitRes = applyAiTimelineEditOps({
    scenes: base,
    durationSec: 180,
    bpm: 120,
    ops: [
      { op: 'split_clip_at_beat', beatNumber: 1 },
      { op: 'split_clip_at_beat', beatNumber: 5 },
    ],
  });
  assert.equal(splitRes.scenes.length, 14);
  assertContiguousInvariant(splitRes.scenes, 180);

  // 2. Merge adjacent clips (14 -> 13 clips)
  const mergeRes = applyAiTimelineEditOps({
    scenes: splitRes.scenes,
    durationSec: 180,
    bpm: 120,
    ops: [{ op: 'merge_adjacent_clips', beatNumber: 1 }],
  });
  assert.equal(mergeRes.scenes.length, 13);
  assertContiguousInvariant(mergeRes.scenes, 180);

  // 3. Nudge cut by +2 beats at 120 BPM (+1.0s)
  const beforeCut = mergeRes.scenes[0]!.endSec;
  const nudgeRes = applyAiTimelineEditOps({
    scenes: mergeRes.scenes,
    durationSec: 180,
    bpm: 120,
    ops: [{ op: 'nudge_cut_beats', beatNumber: 1, deltaBeats: 2 }],
  });
  assertContiguousInvariant(nudgeRes.scenes, 180);
  assert.equal(nudgeRes.scenes[0]!.endSec, beforeCut + 1);

  // 4. Select take 2 on clip 5 + reorder clip 3 to 1 + set color look
  const movedTitle = nudgeRes.scenes[2]!.title;
  const comboRes = applyAiTimelineEditOps({
    scenes: nudgeRes.scenes,
    durationSec: 180,
    bpm: 120,
    ops: [
      { op: 'select_clip_take', beatNumber: 5, takeIndex: 2 },
      { op: 'reorder_clips', fromBeatNumber: 3, toBeatNumber: 1 },
      { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[1] },
    ],
  });
  assertContiguousInvariant(comboRes.scenes, 180);
  assert.equal(comboRes.scenes[0]!.title, movedTitle);
  assert.equal(comboRes.colorLook, VALID_FILM_COLOR_LOOKS[1]);
  const takeClip = comboRes.scenes.find((s) => s.activeTakeId === 'take-2');
  assert.ok(takeClip, 'Selected take-2 must persist on clip');
});

test('plain-English direction compiler, Propose-then-Apply immutability, and 1-click Undo', () => {
  const original = createDefaultWhereStarlightFallsScenes();
  const originalSnapshotJson = JSON.stringify(original);

  const opsDrum = compileDirectionToAiEditOps(
    'Cut faster when the drums hit',
    original
  );
  assert.equal(opsDrum[0]?.op, 'pace_to_song_energy');

  const opsHold = compileDirectionToAiEditOps(
    'Hold longer on the opening scene',
    original
  );
  assert.equal(opsHold[0]?.op, 'nudge_cut_beats');
  if (opsHold[0]?.op === 'nudge_cut_beats') {
    assert.equal(opsHold[0].beatNumber, 1);
    assert.ok(opsHold[0].deltaBeats > 0);
  }

  const opsTake = compileDirectionToAiEditOps(
    'Use Take 2 on clip 5',
    original
  );
  assert.deepEqual(opsTake[0], {
    op: 'select_clip_take',
    beatNumber: 5,
    takeIndex: 2,
  });

  // Propose-then-Apply never mutates original input array
  const proposal = buildAiTimelineEditProposal({
    direction: 'Use Take 2 on clip 5 and hold longer on the opening scene',
    scenes: original,
    durationSec: 180,
    bpm: 96,
    currentColorLook: DEFAULT_FILM_COLOR_LOOK,
  });
  assert.equal(JSON.stringify(original), originalSnapshotJson);
  assert.ok(proposal.cutsAdjustedCount >= 2);
  assert.match(proposal.headline, /Pending AI Edit — \d+ cuts? adjusted/);
  assertContiguousInvariant(proposal.afterScenes, 180);

  // Undo restores exact pre-edit state
  const undoSnap = createAiTimelineUndoSnapshot(
    original,
    DEFAULT_FILM_COLOR_LOOK,
    proposal.direction
  );
  const restored = restoreAiTimelineUndoSnapshot(undoSnap);
  assert.deepEqual(restored.scenes, original);
  assert.equal(restored.colorLook, DEFAULT_FILM_COLOR_LOOK);

  // Natural phrasings ("Hold clip 5 longer", "Make clip 3 shorter", "Hold the ending longer", "Swap beat 3 and 5")
  const opsHoldMid = compileDirectionToAiEditOps('Hold clip 5 longer', original);
  assert.deepEqual(opsHoldMid[0], {
    op: 'nudge_cut_beats',
    beatNumber: 5,
    deltaBeats: 2,
    edge: 'end',
  });

  const opsShortenMid = compileDirectionToAiEditOps(
    'Make clip 3 shorter',
    original
  );
  assert.deepEqual(opsShortenMid[0], {
    op: 'nudge_cut_beats',
    beatNumber: 3,
    deltaBeats: -2,
    edge: 'end',
  });

  const opsHoldEnd = compileDirectionToAiEditOps(
    'Hold longer on the ending',
    original
  );
  assert.deepEqual(opsHoldEnd[0], {
    op: 'nudge_cut_beats',
    beatNumber: 12,
    deltaBeats: -4,
    edge: 'start',
  });

  const opsSwap = compileDirectionToAiEditOps('Swap beat 3 and 5', original);
  assert.deepEqual(opsSwap[0], {
    op: 'reorder_clips',
    fromBeatNumber: 3,
    toBeatNumber: 5,
    swap: true,
  });
  const swapRes = applyAiTimelineEditOps({
    scenes: original,
    durationSec: 180,
    bpm: 120,
    ops: opsSwap,
  });
  assert.equal(swapRes.scenes[2]!.title, original[4]!.title);
  assert.equal(swapRes.scenes[4]!.title, original[2]!.title);
  assert.equal(swapRes.scenes[3]!.title, original[3]!.title);

  // Fail-closed validators reject malformed scenes and unknown ops with DomainValidationError(400)
  assert.throws(() => parseTimelineScenesInput([]), DomainValidationError);
  assert.throws(
    () => parseTimelineScenesInput([{ id: 'x', beatNumber: 1 }]),
    DomainValidationError
  );
  assert.throws(
    () => parseAiTimelineEditOps([{ op: 'invented_op' }]),
    DomainValidationError
  );
});

test('buildAiTimelineEditProposal and split_clip_at_beat never clone inline base64 strings while preserving disk-backed URLs', () => {
  const inlineImage = `data:image/png;base64,${'A'.repeat(2048)}`;
  const inlineWebm = `data:video/webm;base64,${'B'.repeat(4096)}`;
  const vaultUrl = '/api/vault/images/film/vimg_0123456789abcdef01234567.png';
  const controlUrl =
    '/api/media/prj_starlight/control-videos/cvid_0123456789abcdef01234567.webm';

  const baseScenes = createDefaultWhereStarlightFallsScenes().map((sc, idx) =>
    idx === 0
      ? {
          ...sc,
          start3DSnapUrl: inlineImage,
          end3DSnapUrl: vaultUrl,
          aov3DSnapUrl: inlineImage,
          controlVideoDataUrl: inlineWebm,
          start3DSnapUrl9x16: inlineImage,
          end3DSnapUrl9x16: vaultUrl,
          aov3DSnapUrl9x16: inlineImage,
          controlVideoDataUrl9x16: controlUrl,
        }
      : {
          ...sc,
          start3DSnapUrl: vaultUrl,
          controlVideoDataUrl: controlUrl,
        }
  );

  // 1. Direct split_clip_at_beat via applyAiTimelineEditOps strips inline base64 and preserves disk URLs
  const splitDirect = applyAiTimelineEditOps({
    scenes: baseScenes,
    durationSec: 180,
    bpm: 120,
    ops: [{ op: 'split_clip_at_beat', beatNumber: 1 }],
  });
  assert.equal(splitDirect.scenes.length, 13);
  const serializedDirect = JSON.stringify(splitDirect.scenes);
  assert.equal(
    serializedDirect.includes('data:image/'),
    false,
    'split_clip_at_beat must not clone inline image data URLs'
  );
  assert.equal(
    serializedDirect.includes('data:video/'),
    false,
    'split_clip_at_beat must not clone inline video data URLs'
  );
  assert.equal(splitDirect.scenes[0]!.end3DSnapUrl, vaultUrl);
  assert.equal(splitDirect.scenes[1]!.end3DSnapUrl, vaultUrl);
  assert.equal(splitDirect.scenes[0]!.controlVideoDataUrl9x16, controlUrl);
  assert.equal(splitDirect.scenes[1]!.controlVideoDataUrl9x16, controlUrl);

  // 2. buildAiTimelineEditProposal never includes inline base64 in beforeScenes or afterScenes
  const proposal = buildAiTimelineEditProposal({
    direction: 'split beat 1',
    scenes: baseScenes,
    durationSec: 180,
    bpm: 120,
    ops: [{ op: 'split_clip_at_beat', beatNumber: 1 }],
  });
  const serializedProposal = JSON.stringify(proposal);
  assert.equal(serializedProposal.includes('data:image/'), false);
  assert.equal(serializedProposal.includes('data:video/'), false);
  assert.equal(proposal.afterScenes[0]!.end3DSnapUrl, vaultUrl);
  assert.equal(proposal.afterScenes[1]!.end3DSnapUrl, vaultUrl);
});

test('96-clip Stage 6 request payload and proposal afterScenes stay under 64 KiB with zero inline base64', () => {
  const template = createDefaultWhereStarlightFallsScenes()[0]!;
  const clips95 = Array.from({ length: 95 }, (_, idx) => ({
    ...template,
    id: `scene_clip_${idx + 1}`,
    beatNumber: idx + 1,
    title: `Clip ${idx + 1}`,
    startSec: idx * 2,
    endSec: (idx + 1) * 2,
    directorPrompt: 'Brief camera move',
    continuityLock: 'Lock',
    criticNote: 'OK',
  }));

  const requestBytes = Buffer.byteLength(
    JSON.stringify({
      direction: 'split beat 1',
      scenes: clips95,
      durationSec: 190,
      bpm: 120,
      ops: [{ op: 'split_clip_at_beat', beatNumber: 1 }],
    }),
    'utf8'
  );
  assert.ok(
    requestBytes < 65_536,
    `Expected 96-clip Stage 6 request JSON < 64 KiB, got ${requestBytes} bytes`
  );

  const proposal = buildAiTimelineEditProposal({
    direction: 'split beat 1',
    scenes: clips95,
    durationSec: 190,
    bpm: 120,
    ops: [{ op: 'split_clip_at_beat', beatNumber: 1 }],
  });
  assert.equal(proposal.afterScenes.length, 96);
  const afterScenesBytes = Buffer.byteLength(
    JSON.stringify(proposal.afterScenes),
    'utf8'
  );
  assert.ok(
    afterScenesBytes < 65_536,
    `Expected 96-clip afterScenes JSON < 64 KiB, got ${afterScenesBytes} bytes`
  );
  assert.equal(JSON.stringify(proposal).includes('data:'), false);
});

test('parseTimelineScenesInput enforces per-clip and total duration caps and rejects negative startSec', () => {
  assert.equal(MAX_STITCH_CLIP_DURATION_SEC, 60);
  assert.equal(MAX_STITCH_TOTAL_DURATION_SEC, 900);

  const template = createDefaultWhereStarlightFallsScenes()[0]!;
  const makeScene = (
    beatNumber: number,
    startSec: number,
    endSec: number
  ): FilmSceneBlockCard => ({
    ...template,
    id: `clip-${beatNumber}`,
    title: `Clip ${beatNumber}`,
    beatNumber,
    startSec,
    endSec,
  });

  // Oversized single clip (86400s and just above 60s)
  assert.throws(
    () => parseTimelineScenesInput([makeScene(1, 0, 86400)]),
    (err: unknown) =>
      err instanceof DomainValidationError && err.statusCode === 400
  );
  assert.throws(
    () =>
      parseTimelineScenesInput([
        makeScene(1, 0, MAX_STITCH_CLIP_DURATION_SEC + 0.01),
      ]),
    (err: unknown) =>
      err instanceof DomainValidationError && err.statusCode === 400
  );

  // Negative startSec
  assert.throws(
    () => parseTimelineScenesInput([makeScene(1, -5, 5)]),
    (err: unknown) =>
      err instanceof DomainValidationError && err.statusCode === 400
  );

  // Total duration > 900s (16 clips x 60s = 960s)
  const overTotalScenes = Array.from({ length: 16 }, (_, idx) =>
    makeScene(idx + 1, idx * 60, (idx + 1) * 60)
  );
  assert.throws(
    () => parseTimelineScenesInput(overTotalScenes),
    (err: unknown) =>
      err instanceof DomainValidationError && err.statusCode === 400
  );

  // Floor edge case: 15 clips x 59.5s (892.5s) + 10 short clips x 0.5s (raw 897.5s, floored 902.5s > 900s)
  const floorInflatedScenes: FilmSceneBlockCard[] = [];
  let cursor = 0;
  for (let i = 0; i < 15; i += 1) {
    floorInflatedScenes.push(makeScene(i + 1, cursor, cursor + 59.5));
    cursor += 59.5;
  }
  for (let i = 0; i < 10; i += 1) {
    floorInflatedScenes.push(makeScene(16 + i, cursor, cursor + 0.5));
    cursor += 0.5;
  }
  assert.throws(
    () => parseTimelineScenesInput(floorInflatedScenes),
    (err: unknown) =>
      err instanceof DomainValidationError && err.statusCode === 400
  );

  // Valid boundary timelines: single 60s clip and 15 x 60s = 900s total
  const singleMax = parseTimelineScenesInput([
    makeScene(1, 0, MAX_STITCH_CLIP_DURATION_SEC),
  ]);
  assert.equal(singleMax.length, 1);

  const exactMaxTotal = parseTimelineScenesInput(
    Array.from({ length: 15 }, (_, idx) =>
      makeScene(idx + 1, idx * 60, (idx + 1) * 60)
    )
  );
  assert.equal(exactMaxTotal.length, 15);
});

test('parseFilmColorLook, parseAiTimelineEditOps, and applyAiTimelineEditOps fail closed on unknown colorLook and unknown takeId', () => {
  // 1. parseFilmColorLook accepts canonical looks and rejects unknown/empty/non-string values
  for (const look of VALID_FILM_COLOR_LOOKS) {
    assert.equal(parseFilmColorLook(look), look);
    assert.equal(parseFilmColorLook(`  ${look}  `), look);
  }
  for (const bad of ['', '   ', 'Unknown Neon Look', 42, null, undefined]) {
    assert.throws(
      () => parseFilmColorLook(bad, 'colorLook'),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.statusCode === 400 &&
        err.field === 'colorLook'
    );
  }

  // 2. parseAiTimelineEditOps rejects unknown set_color_look values
  assert.throws(
    () =>
      parseAiTimelineEditOps([
        { op: 'set_color_look', colorLook: 'Invented Grade' },
      ]),
    (err: unknown) =>
      err instanceof DomainValidationError &&
      err.statusCode === 400 &&
      err.field === 'ops[0].colorLook'
  );
  const parsedValid = parseAiTimelineEditOps([
    { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[2] },
  ]);
  assert.deepEqual(parsedValid, [
    { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[2] },
  ]);

  // 3. applyAiTimelineEditOps skips invalid set_color_look without mutating colorLook
  const base = createDefaultWhereStarlightFallsScenes();
  const initialLook = VALID_FILM_COLOR_LOOKS[1];
  const badLookRes = applyAiTimelineEditOps({
    scenes: base,
    durationSec: 180,
    bpm: 120,
    currentColorLook: initialLook,
    ops: [{ op: 'set_color_look', colorLook: 'Bogus Grade' }],
  });
  assert.equal(badLookRes.colorLook, initialLook);
  assert.equal(badLookRes.appliedOps.length, 0);
  assert.equal(badLookRes.cutsAdjustedCount, 0);
  assert.ok(
    badLookRes.skippedNotes.some((n) => n.includes('Skipped set_color_look')),
    `Expected skipped note for invalid set_color_look, got ${JSON.stringify(badLookRes.skippedNotes)}`
  );

  // 4. applyAiTimelineEditOps skips select_clip_take when takeId does not match any take (never falls back to takes[0])
  const scenesWithTake2 = base.map((sc, idx) =>
    idx === 0
      ? {
          ...sc,
          activeTakeId: 'take-2',
          takes: [
            { id: 'take-1', label: 'Take 1' },
            { id: 'take-2', label: 'Take 2' },
          ],
        }
      : sc
  );
  const badTakeRes = applyAiTimelineEditOps({
    scenes: scenesWithTake2,
    durationSec: 180,
    bpm: 120,
    ops: [{ op: 'select_clip_take', beatNumber: 1, takeId: 'take-999' }],
  });
  assert.equal(badTakeRes.scenes[0]?.activeTakeId, 'take-2');
  assert.equal(badTakeRes.appliedOps.length, 0);
  assert.equal(badTakeRes.cutsAdjustedCount, 0);
  assert.ok(
    badTakeRes.skippedNotes.some((n) => n.includes('take-999')),
    `Expected skipped note for unknown takeId, got ${JSON.stringify(badTakeRes.skippedNotes)}`
  );

  // 5. normalizeColorLook remains available for UI hydration
  assert.equal(normalizeColorLook('indigo birch split'), VALID_FILM_COLOR_LOOKS[1]);
  assert.equal(normalizeColorLook(undefined), DEFAULT_FILM_COLOR_LOOK);
  const nlColorOps = compileDirectionToAiEditOps(
    'Switch color look to Silver Moonlight',
    base
  );
  assert.deepEqual(nlColorOps, [
    { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[2] },
  ]);
});

test('resolveDirectionColorLook and compileDirectionToAiEditOps fail closed on unrecognized directions and color grades', () => {
  const base = createDefaultWhereStarlightFallsScenes();

  // 1. Canonical color look names and explicit keywords resolve strictly
  for (const look of VALID_FILM_COLOR_LOOKS) {
    assert.equal(resolveDirectionColorLook(look), look);
    assert.equal(resolveDirectionColorLook(`Set color look to ${look}`), look);
  }
  assert.equal(resolveDirectionColorLook('Use Kodak 2383'), VALID_FILM_COLOR_LOOKS[0]);
  assert.equal(resolveDirectionColorLook('Switch to Mythic Oil'), VALID_FILM_COLOR_LOOKS[0]);
  assert.equal(resolveDirectionColorLook('Try Indigo'), VALID_FILM_COLOR_LOOKS[1]);
  assert.equal(resolveDirectionColorLook('Warm Birch grade'), VALID_FILM_COLOR_LOOKS[1]);
  assert.equal(resolveDirectionColorLook('Silver Moonlight'), VALID_FILM_COLOR_LOOKS[2]);
  assert.equal(resolveDirectionColorLook('Set color grade to Warm Sepia'), null);
  assert.equal(resolveDirectionColorLook('   '), null);

  // 2. Explicit canonical color prompts compile to set_color_look
  assert.deepEqual(compileDirectionToAiEditOps('Use Kodak look', base), [
    { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[0] },
  ]);
  assert.deepEqual(compileDirectionToAiEditOps('Switch to Mythic Oil', base), [
    { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[0] },
  ]);
  assert.deepEqual(compileDirectionToAiEditOps('Set color look to Indigo', base), [
    { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[1] },
  ]);
  assert.deepEqual(compileDirectionToAiEditOps('Set color grade to Warm Birch', base), [
    { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[1] },
  ]);
  assert.deepEqual(compileDirectionToAiEditOps('Use Silver Moonlight', base), [
    { op: 'set_color_look', colorLook: VALID_FILM_COLOR_LOOKS[2] },
  ]);

  // 3. Unrecognized color look / color grade throws DomainValidationError(400, field="direction", allowedValues)
  for (const badColorPrompt of [
    'Set color grade to Warm Sepia',
    'Switch color look to Neon Cyber',
    'Change the color look',
  ]) {
    assert.throws(
      () => compileDirectionToAiEditOps(badColorPrompt, base),
      (err: unknown) => {
        if (!(err instanceof DomainValidationError)) return false;
        assert.equal(err.statusCode, 400);
        assert.equal(err.field, 'direction');
        assert.deepEqual(err.allowedValues, VALID_FILM_COLOR_LOOKS);
        for (const look of VALID_FILM_COLOR_LOOKS) {
          assert.ok(err.message.includes(look));
        }
        return true;
      }
    );
  }

  // 4. Unrecognized plain-English directions throw DomainValidationError(400, field="direction") instead of falling back to pace_to_song_energy
  for (const unsupportedPrompt of [
    'Add a crossfade between clip 2 and 3',
    'Add a crossfade between clip 2 and clip 3',
    'Apply slow zoom on the chorus',
    '   ',
  ]) {
    assert.throws(
      () => compileDirectionToAiEditOps(unsupportedPrompt, base),
      (err: unknown) => {
        if (!(err instanceof DomainValidationError)) return false;
        assert.equal(err.statusCode, 400);
        assert.equal(err.field, 'direction');
        assert.match(err.message, /Cut faster when the drums hit/i);
        return true;
      }
    );
  }

  // 5. Explicit pacing prompts still compile to pace_to_song_energy, and explicit ops remain unchanged
  assert.deepEqual(
    compileDirectionToAiEditOps('Cut faster when the drums hit', base),
    [{ op: 'pace_to_song_energy', intensity: 'punchy' }]
  );
  assert.deepEqual(
    compileDirectionToAiEditOps('Auto-edit to song energy', base),
    [{ op: 'pace_to_song_energy', intensity: 'balanced' }]
  );
  const explicitAutoEditProposal = buildAiTimelineEditProposal({
    direction: '',
    scenes: base,
    durationSec: 180,
    bpm: 120,
    ops: [{ op: 'pace_to_song_energy', intensity: 'balanced' }],
  });
  assert.equal(explicitAutoEditProposal.ops[0]?.op, 'pace_to_song_energy');
});
