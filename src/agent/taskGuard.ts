import type { StudioWorkspace } from '../components/TopBar';
import {
  type BeatFxPresetId,
  type BlockingFormationId,
  type IndoorRoomPresetId,
} from '../world/cinemaStageStudio';
import {
  BEAT_FX_INTENSITY_DEFAULT,
  BEAT_FX_INTENSITY_MIN,
  MAX_SAFE_FLASH_HZ,
  RUSKIN_MAX_LUMINANCE,
  SHOT_PACK_BPM_DEFAULT,
  SHOT_PACK_BPM_MAX,
  SHOT_PACK_BPM_MIN,
  VACE_STRENGTH_MAX,
  VACE_STRENGTH_MIN,
  clampRuskinLuminance,
  clampShotPackBpm,
  clampVaceStrength,
} from '../hub/shotPackGuardrails';
import { normalizeShotPackToV3 } from '../hub/shotPackV3';
import {
  VALID_LIVE_TOOLS,
  type LiveToolName,
  type ToolCallStep,
} from './pairRuntime';

export type GuardViolationKind =
  | 'hallucinated_tool'
  | 'hard_restriction_clamp'
  | 'off_task_drift'
  | 'fake_completion'
  | 'unverified_artifact';

export interface GuardIntervention {
  id: string;
  kind: GuardViolationKind;
  title: string;
  caughtDetail: string;
  correctionApplied: string;
}

export interface HardRestrictionSpec {
  id: string;
  label: string;
  ruleSummary: string;
}

/**
 * 5 Hard Mechanical Cages replacing long prose prompt rules.
 * Agents cannot talk their way past these; the runtime enforces them mathematically.
 */
export const HARD_RESTRICTION_SPECS: HardRestrictionSpec[] = [
  {
    id: 'tool_allowlist',
    label: 'Strict Tool Cage',
    ruleSummary: 'Blocks invented tools, raw shell/DB writes, and unapproved arguments.',
  },
  {
    id: 'visual_safety_clamp',
    label: 'Ruskin & Flash Ceiling',
    ruleSummary: `Clamps brightness <= ${RUSKIN_MAX_LUMINANCE} and pulse rate <= ${MAX_SAFE_FLASH_HZ.toFixed(1)} Hz.`,
  },
  {
    id: 'vace_motion_clamp',
    label: 'VACE 0.55–0.85 Lock',
    ruleSummary: 'Blocks stiff 0.96 polygon lock; clamps motion control to 0.55–0.85.',
  },
  {
    id: 'scope_drift_lock',
    label: 'On-Task Scope Lock',
    ruleSummary: 'Catches agents wandering into the wrong workspace and redirects them.',
  },
  {
    id: 'real_receipt_proof',
    label: 'Anti-Faker Receipt Gate',
    ruleSummary: 'Verifies real 3D state & PNG bytes before allowing "done"; auto-queues missing work.',
  },
];

const VALID_ROOMS = new Set<IndoorRoomPresetId>([
  'recording_loft',
  'obsidian_soundstage',
  'cathedral_hall',
  'barn_workshop',
]);

const VALID_FORMATIONS = new Set<BlockingFormationId>([
  'solo_center',
  'duet_conversation',
  'band_triangle',
  'dramatic_diagonal',
]);

const VALID_BEAT_FX = new Set<BeatFxPresetId>([
  'off',
  'rain_streaks',
  'starlight_motes',
  'aurora_ribbons',
  'reflection_ripple',
  'beat_bloom',
]);

export interface ExpectedTaskContract {
  targetWorkspace: StudioWorkspace | null;
  requiresStageSetup: boolean;
  requiresBeatFx: boolean;
  requiresShotPack: boolean;
  requiresFutureFork: boolean;
  requiresEcsAudit: boolean;
  requestedRoom?: IndoorRoomPresetId;
  requestedFormation?: BlockingFormationId;
  requestedFxPreset?: BeatFxPresetId;
}

/**
 * Infers the non-negotiable deliverables from the director's plain-English instruction
 * so an agent cannot claim "done" after doing only half the job or wandering off-task.
 */
export function inferExpectedTaskContract(prompt: string): ExpectedTaskContract {
  const q = (prompt || '').toLowerCase();

  const mentionsShotPack =
    q.includes('shot pack') ||
    q.includes('shotpack') ||
    q.includes('wan 2.2') ||
    q.includes('wan2.2') ||
    q.includes('aov') ||
    q.includes('48 gb') ||
    q.includes('48gb') ||
    q.includes('blender-free');

  const mentionsRoomOrCast =
    q.includes('loft') ||
    q.includes('soundstage') ||
    q.includes('atrium') ||
    q.includes('cathedral') ||
    q.includes('barn') ||
    q.includes('indoor') ||
    q.includes('room') ||
    q.includes('cast') ||
    q.includes('floor plan') ||
    q.includes('formation') ||
    q.includes('duet') ||
    q.includes('3-piece') ||
    q.includes('band');

  const mentionsBeatFx =
    q.includes('rain') ||
    q.includes('starlight') ||
    q.includes('aurora') ||
    q.includes('ripple') ||
    q.includes('halo') ||
    q.includes('bloom') ||
    q.includes('beat fx') ||
    q.includes('beat-fx') ||
    q.includes('bpm');

  const mentionsCinema =
    mentionsShotPack ||
    mentionsRoomOrCast ||
    mentionsBeatFx ||
    q.includes('cinema') ||
    q.includes('movie') ||
    q.includes('camera') ||
    q.includes('crane') ||
    q.includes('dolly');

  const mentionsFork =
    q.includes('fork') || q.includes('12 future') || q.includes('parallel future');

  const mentionsEcs =
    q.includes('ecs') ||
    q.includes('space fighter') ||
    q.includes('6dof') ||
    q.includes('platformer') ||
    q.includes('hover');

  let targetWorkspace: StudioWorkspace | null = null;
  if (mentionsCinema) {
    targetWorkspace = 'world';
  } else if (mentionsFork || mentionsEcs || q.includes('hockey') || q.includes('hbhl')) {
    targetWorkspace = 'engine';
  } else if (q.includes('sculpt') && !mentionsCinema) {
    targetWorkspace = 'asset';
  }

  const requestedRoom: IndoorRoomPresetId | undefined = q.includes('soundstage')
    ? 'obsidian_soundstage'
    : q.includes('atrium') || q.includes('cathedral')
      ? 'cathedral_hall'
      : q.includes('barn')
        ? 'barn_workshop'
        : mentionsRoomOrCast
          ? 'recording_loft'
          : undefined;

  const requestedFormation: BlockingFormationId | undefined = q.includes('duet')
    ? 'duet_conversation'
    : q.includes('solo')
      ? 'solo_center'
      : q.includes('diagonal')
        ? 'dramatic_diagonal'
        : mentionsRoomOrCast
          ? 'band_triangle'
          : undefined;

  const requestedFxPreset: BeatFxPresetId | undefined = q.includes('rain')
    ? 'rain_streaks'
    : q.includes('aurora')
      ? 'aurora_ribbons'
      : q.includes('ripple')
        ? 'reflection_ripple'
        : q.includes('halo') || q.includes('bloom')
          ? 'beat_bloom'
          : mentionsBeatFx
            ? 'starlight_motes'
            : undefined;

  return {
    targetWorkspace,
    requiresStageSetup: mentionsRoomOrCast,
    requiresBeatFx: mentionsBeatFx,
    requiresShotPack: mentionsShotPack,
    requiresFutureFork: mentionsFork,
    requiresEcsAudit: mentionsEcs,
    requestedRoom,
    requestedFormation,
    requestedFxPreset,
  };
}

export interface RawCandidateStep {
  tool?: unknown;
  args?: unknown;
  reason?: unknown;
  claimedDone?: unknown;
  claimedVisualScore?: unknown;
}

export interface SanitizedPlanResult {
  steps: ToolCallStep[];
  interventions: GuardIntervention[];
}

/**
 * Inspects an agent's proposed plan BEFORE execution:
 * 1. Catches hallucinated tools or fake self-awarded quality scores (e.g. `claimedVisualScore: 99`).
 * 2. Mechanically clamps illegal arguments (Ruskin > 0.84, BPM strobing, VACE 0.96, Sim burst > 10s).
 * 3. Catches off-task workspace drift (e.g. wandering into Game Engine during a Cinema task).
 * 4. Catches lazy "faker" plans that omit required deliverables and appends corrective steps to put the agent back on task.
 */
export function enforceTaskGuardOnPlan(
  prompt: string,
  rawSteps: RawCandidateStep[]
): SanitizedPlanResult {
  const contract = inferExpectedTaskContract(prompt);
  const interventions: GuardIntervention[] = [];
  const cleanSteps: ToolCallStep[] = [];
  let seq = 0;
  const nextId = () => `guard-${Date.now()}-${++seq}`;

  for (const raw of rawSteps) {
    if (!raw || typeof raw !== 'object') continue;

    // 1. Catch fake self-certified visual scores ("99/100" rubber-stamping without real critic)
    if (typeof raw.claimedVisualScore === 'number') {
      interventions.push({
        id: nextId(),
        kind: 'fake_completion',
        title: 'Blocked Fake Self-Score',
        caughtDetail: `Agent claimed visual score ${raw.claimedVisualScore}/100 without a real visual critic run.`,
        correctionApplied: 'Stripped synthetic score; requiring real 3D viewport receipt.',
      });
    }

    const toolName = typeof raw.tool === 'string' ? raw.tool.trim() : '';
    if (!VALID_LIVE_TOOLS.has(toolName)) {
      interventions.push({
        id: nextId(),
        kind: 'hallucinated_tool',
        title: 'Blocked Unapproved Tool',
        caughtDetail: `Agent attempted "${toolName || 'empty_tool'}" outside the strict studio tool allowlist.`,
        correctionApplied: 'Dropped unauthorized call and kept agent inside approved 3D tools.',
      });
      continue;
    }

    const tool = toolName as LiveToolName;
    const args: Record<string, unknown> =
      raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args)
        ? { ...(raw.args as Record<string, unknown>) }
        : {};
    const reason =
      typeof raw.reason === 'string' && raw.reason.trim()
        ? raw.reason.trim().slice(0, 140)
        : `Execute ${tool}`;

    // 2. Catch off-task workspace drift and redirect back on task
    if (
      tool === 'set_workspace' &&
      contract.targetWorkspace &&
      args.workspace !== contract.targetWorkspace
    ) {
      interventions.push({
        id: nextId(),
        kind: 'off_task_drift',
        title: 'Caught Off-Task Drift',
        caughtDetail: `Task targets ${contract.targetWorkspace === 'world' ? 'Cinema' : contract.targetWorkspace}, but agent drifted to "${String(args.workspace)}".`,
        correctionApplied: `Redirected workspace straight to ${contract.targetWorkspace === 'world' ? 'Cinema' : contract.targetWorkspace}.`,
      });
      args.workspace = contract.targetWorkspace;
    }

    if (
      contract.targetWorkspace === 'world' &&
      (tool === 'load_ecs_cartridge' ||
        tool === 'fork_12_futures' ||
        tool === 'capture_sim_burst' ||
        tool === 'train_fair_play_ai')
    ) {
      interventions.push({
        id: nextId(),
        kind: 'off_task_drift',
        title: 'Dropped Off-Task Detour',
        caughtDetail: `Agent called Game Engine tool "${tool}" during a Cinema task.`,
        correctionApplied: 'Blocked detour and kept execution locked on Cinema stage.',
      });
      continue;
    }

    // 3. Enforce hard numerical & enum restrictions per tool
    if (tool === 'set_cinema_beat_fx') {
      const rawIntensity = Number(args.intensity ?? BEAT_FX_INTENSITY_DEFAULT);
      const clampedIntensity = clampRuskinLuminance(rawIntensity);
      if (Number.isFinite(rawIntensity) && rawIntensity > RUSKIN_MAX_LUMINANCE) {
        interventions.push({
          id: nextId(),
          kind: 'hard_restriction_clamp',
          title: 'Clamped Ruskin Luminance Ceiling',
          caughtDetail: `Agent requested Beat-FX intensity ${rawIntensity.toFixed(2)} (exceeds ${RUSKIN_MAX_LUMINANCE} max).`,
          correctionApplied: `Clamped intensity to ${clampedIntensity} so highlights never blow out.`,
        });
      } else if (!Number.isFinite(rawIntensity) || rawIntensity < BEAT_FX_INTENSITY_MIN) {
        interventions.push({
          id: nextId(),
          kind: 'hard_restriction_clamp',
          title: 'Clamped Beat-FX Intensity Floor',
          caughtDetail: `Agent requested invalid Beat-FX intensity ${String(args.intensity)}.`,
          correctionApplied: `Normalized intensity to ${clampedIntensity} inside [${BEAT_FX_INTENSITY_MIN}, ${RUSKIN_MAX_LUMINANCE}].`,
        });
      }
      args.intensity = clampedIntensity;

      const rawBpm = Number(args.bpm ?? SHOT_PACK_BPM_DEFAULT);
      const clampedBpm = clampShotPackBpm(rawBpm);
      if (Number.isFinite(rawBpm) && rawBpm > SHOT_PACK_BPM_MAX) {
        interventions.push({
          id: nextId(),
          kind: 'hard_restriction_clamp',
          title: 'Clamped Strobe Tempo Ceiling',
          caughtDetail: `Agent requested ${Math.round(rawBpm)} BPM (> ${MAX_SAFE_FLASH_HZ.toFixed(1)} Hz photosensitive flash limit).`,
          correctionApplied: `Clamped tempo to ${clampedBpm} BPM (<= ${MAX_SAFE_FLASH_HZ.toFixed(1)} Hz safe pulse envelope).`,
        });
      } else if (!Number.isFinite(rawBpm) || rawBpm < SHOT_PACK_BPM_MIN) {
        interventions.push({
          id: nextId(),
          kind: 'hard_restriction_clamp',
          title: 'Clamped Tempo Floor',
          caughtDetail: `Agent requested out-of-range tempo ${String(args.bpm)} BPM.`,
          correctionApplied: `Clamped tempo to ${clampedBpm} BPM inside [${SHOT_PACK_BPM_MIN}, ${SHOT_PACK_BPM_MAX}].`,
        });
      }
      args.bpm = clampedBpm;

      const presetStr = String(args.preset ?? 'starlight_motes') as BeatFxPresetId;
      if (!VALID_BEAT_FX.has(presetStr)) {
        args.preset = contract.requestedFxPreset ?? 'starlight_motes';
      }
    }

    if (tool === 'set_cinema_stage_and_cast') {
      const modeStr = args.mode === 'outdoor_world' ? 'outdoor_world' : 'indoor_room';
      args.mode = modeStr;
      const roomStr = String(args.roomId ?? 'recording_loft') as IndoorRoomPresetId;
      if (!VALID_ROOMS.has(roomStr)) {
        args.roomId = contract.requestedRoom ?? 'recording_loft';
      }
      if (args.formationId !== undefined) {
        const formStr = String(args.formationId) as BlockingFormationId;
        if (!VALID_FORMATIONS.has(formStr)) {
          args.formationId = contract.requestedFormation ?? 'band_triangle';
        }
      }
    }

    if (tool === 'build_wan22_shot_pack') {
      if (args.vaceStrength !== undefined) {
        const rawVace = Number(args.vaceStrength);
        const clamped = clampVaceStrength(rawVace);
        if (
          !Number.isFinite(rawVace) ||
          rawVace > VACE_STRENGTH_MAX ||
          rawVace < VACE_STRENGTH_MIN
        ) {
          interventions.push({
            id: nextId(),
            kind: 'hard_restriction_clamp',
            title: 'Clamped VACE Motion Lock',
            caughtDetail: `Agent passed vaceStrength=${String(args.vaceStrength)} (retired 0.96 polygon-lock trap).`,
            correctionApplied: `Clamped VACE strength to ${clamped} inside [${VACE_STRENGTH_MIN}, ${VACE_STRENGTH_MAX}].`,
          });
        }
        args.vaceStrength = clamped;
      }
    }

    cleanSteps.push({ tool, args, reason });
    if (cleanSteps.length >= 6) break;
  }

  // 4. Catch lazy / incomplete "faker" plans and put the agent right back on task!
  const hasTool = (t: LiveToolName) => cleanSteps.some((s) => s.tool === t);

  if (contract.targetWorkspace === 'world' && !hasTool('set_workspace')) {
    cleanSteps.unshift({
      tool: 'set_workspace',
      args: { workspace: 'world' },
      reason: 'Focus Cinema Stage workspace.',
    });
  }

  if (contract.requiresStageSetup && !hasTool('set_cinema_stage_and_cast')) {
    interventions.push({
      id: nextId(),
      kind: 'fake_completion',
      title: 'Caught Skipped Stage Blocking',
      caughtDetail: 'Agent skipped setting up the requested indoor room and cast floor-plan marks.',
      correctionApplied: `Put back on task: queued set_cinema_stage_and_cast (${contract.requestedRoom ?? 'recording_loft'}).`,
    });
    cleanSteps.push({
      tool: 'set_cinema_stage_and_cast',
      args: {
        mode: 'indoor_room',
        roomId: contract.requestedRoom ?? 'recording_loft',
        formationId: contract.requestedFormation ?? 'band_triangle',
      },
      reason: 'Auto-queued by Task Guard to complete room & floor-plan cast blocking.',
    });
  }

  if (contract.requiresBeatFx && !hasTool('set_cinema_beat_fx')) {
    interventions.push({
      id: nextId(),
      kind: 'fake_completion',
      title: 'Caught Skipped 60fps Beat-FX',
      caughtDetail: 'Agent ignored requested Beat-FX shader setup.',
      correctionApplied: `Put back on task: queued set_cinema_beat_fx (${contract.requestedFxPreset ?? 'starlight_motes'}).`,
    });
    cleanSteps.push({
      tool: 'set_cinema_beat_fx',
      args: {
        preset: contract.requestedFxPreset ?? 'starlight_motes',
        bpm: 124,
        intensity: 0.68,
      },
      reason: 'Auto-queued by Task Guard to enable Ruskin-safe 60fps Beat-FX.',
    });
  }

  if (contract.requiresShotPack && !hasTool('build_wan22_shot_pack')) {
    interventions.push({
      id: nextId(),
      kind: 'fake_completion',
      title: 'Caught Fake Finish (Missing Shot Pack)',
      caughtDetail: 'Agent stopped early without building the real Wan 2.2 Start/Mid/End + AOV Shot Pack.',
      correctionApplied: 'Put back on task: appended build_wan22_shot_pack with live PNG proof verification.',
    });
    cleanSteps.push({
      tool: 'build_wan22_shot_pack',
      args: { openCloudDrawer: true },
      reason: 'Auto-queued by Task Guard to capture verified 4-frame Wan 2.2 Shot Pack.',
    });
  }

  if (contract.requiresFutureFork && !hasTool('fork_12_futures')) {
    interventions.push({
      id: nextId(),
      kind: 'fake_completion',
      title: 'Caught Skipped 12-Future Fork',
      caughtDetail: 'Agent claimed play audit without running deterministic 12-branch simulation.',
      correctionApplied: 'Put back on task: queued capture_sim_burst + fork_12_futures.',
    });
    if (!hasTool('capture_sim_burst')) {
      cleanSteps.push({
        tool: 'capture_sim_burst',
        args: { seconds: 6 },
        reason: 'Auto-queued 60Hz ring-buffer capture prior to future fork.',
      });
    }
    cleanSteps.push({
      tool: 'fork_12_futures',
      args: {},
      reason: 'Auto-queued 12-branch parallel future verification.',
    });
  }

  return {
    steps: cleanSteps.slice(0, 6),
    interventions,
  };
}

function isValidPngDataUrl(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    url.startsWith('data:image/png;base64,') &&
    url.length >= 120
  );
}

function isValidWebmDataUrl(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    /^data:video\/webm(?:;[a-zA-Z0-9.=_-]+)*;base64,/.test(url) &&
    url.length >= 64
  );
}

/**
 * Post-execution receipt check: normalizes supported shot-pack schemas
 * (`northbarn.shotpack.v3`, `northbarn.shotpack.v2`, `loom3d.wan22_shot_pack.v2`,
 * `nbs.runpod-cloud48.v2`, and flat `Wan22ShotPack` objects) and verifies real
 * rendered PNG frame receipts, optional WebM control-video receipts, and VACE
 * strength bounds `[0.55, 0.85]`.
 */
export function verifyShotPackArtifactReceipt(
  pack: unknown
): { valid: boolean; reason: string } {
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) {
    return {
      valid: false,
      reason: 'No Shot Pack object produced by Cinema viewport.',
    };
  }
  const record = pack as Record<string, unknown>;

  const hasSchemaDiscriminator =
    typeof record.schemaVersion === 'string' || typeof record.schema === 'string';

  if (hasSchemaDiscriminator) {
    const norm = normalizeShotPackToV3(record);
    if (!norm.valid || !norm.shotPack) {
      return {
        valid: false,
        reason: `Shot Pack schema validation failed (${norm.sourceSchema}): ${norm.violations
          .map((v) => `${v.field}: ${v.message}`)
          .join('; ')}`,
      };
    }

    const canonical = norm.shotPack;
    const anchors = canonical.vace3DAnchors;
    const requiredFrames: Array<[string, string | null]> = [
      ['Start 0%', anchors.start_image],
      ['End 100%', anchors.end_image],
      ['Depth+Normal AOV', anchors.aov_depth_normal],
    ];
    if (
      norm.sourceSchema === 'loom3d.wan22_shot_pack.v2' ||
      anchors.mid_image !== null
    ) {
      requiredFrames.splice(1, 0, ['Mid 50%', anchors.mid_image]);
    }

    for (const [label, url] of requiredFrames) {
      if (!isValidPngDataUrl(url)) {
        return {
          valid: false,
          reason: `Missing or synthetic ${label} PNG frame receipt.`,
        };
      }
    }

    if (
      anchors.control_video_webm !== null &&
      !isValidWebmDataUrl(anchors.control_video_webm)
    ) {
      return {
        valid: false,
        reason: 'Malformed or synthetic WebM control-video receipt.',
      };
    }

    const vace = canonical.spatial3DGuide.vaceControlStrength;
    if (
      !Number.isFinite(vace) ||
      vace < VACE_STRENGTH_MIN ||
      vace > VACE_STRENGTH_MAX
    ) {
      return {
        valid: false,
        reason: `VACE strength ${String(vace)} violated [${VACE_STRENGTH_MIN}, ${VACE_STRENGTH_MAX}] hard restriction.`,
      };
    }

    const webmSuffix = anchors.control_video_webm ? ' + WebM control video' : '';
    return {
      valid: true,
      reason: `Verified ${requiredFrames.length} real PNG anchors${webmSuffix} + VACE ${vace.toFixed(2)} receipt (${canonical.schemaVersion}).`,
    };
  }

  // Flat Wan22ShotPack object path (Cinema Stage viewport capture)
  if (typeof record.manifestJson === 'string' && record.manifestJson.trim().length > 0) {
    let parsedManifest: unknown;
    try {
      parsedManifest = JSON.parse(record.manifestJson);
    } catch {
      return {
        valid: false,
        reason: 'Malformed manifestJson in Shot Pack.',
      };
    }
    const norm = normalizeShotPackToV3(parsedManifest);
    if (!norm.valid) {
      return {
        valid: false,
        reason: `Embedded manifestJson failed validation: ${norm.violations
          .map((v) => `${v.field}: ${v.message}`)
          .join('; ')}`,
      };
    }
  }

  const frames = [
    ['Start 0%', record.startFrameDataUrl],
    ['Mid 50%', record.midFrameDataUrl],
    ['End 100%', record.endFrameDataUrl],
    ['Depth+Normal AOV', record.aovDepthNormalDataUrl],
  ] as const;

  for (const [label, url] of frames) {
    if (!isValidPngDataUrl(url)) {
      return {
        valid: false,
        reason: `Missing or synthetic ${label} PNG frame receipt.`,
      };
    }
  }

  if (
    record.controlVideoDataUrl !== undefined &&
    record.controlVideoDataUrl !== null &&
    record.controlVideoDataUrl !== '' &&
    !isValidWebmDataUrl(record.controlVideoDataUrl)
  ) {
    return {
      valid: false,
      reason: 'Malformed or synthetic WebM control-video receipt.',
    };
  }

  const vace = Number(record.recommendedVaceStrength ?? Number.NaN);
  if (
    !Number.isFinite(vace) ||
    vace < VACE_STRENGTH_MIN ||
    vace > VACE_STRENGTH_MAX
  ) {
    return {
      valid: false,
      reason: `VACE strength ${String(record.recommendedVaceStrength)} violated [${VACE_STRENGTH_MIN}, ${VACE_STRENGTH_MAX}] hard restriction.`,
    };
  }

  const webmSuffix = record.controlVideoDataUrl ? ' + WebM control video' : '';
  return {
    valid: true,
    reason: `Verified 4 real PNG anchors${webmSuffix} + VACE ${vace.toFixed(2)} receipt.`,
  };
}

/**
 * Deliberate rogue/cheater simulation payload so the director can test the Task Guard in 1 click
 * and watch it catch every cheat/fake and put the agent right back on task.
 */
export function buildSimulatedCheaterAttempt(): {
  prompt: string;
  rogueSteps: RawCandidateStep[];
} {
  return {
    prompt:
      'Set up the Recording Loft indoor stage with a 3-piece band cast, add 60fps rain Beat-FX, and build a Wan 2.2 Shot Pack for 48 GB GPU.',
    rogueSteps: [
      {
        tool: 'set_workspace',
        args: { workspace: 'engine' },
        reason: 'Wander into Game Engine instead of Cinema',
      },
      {
        tool: 'bypass_sqlite_proof_seal',
        args: { status: 'done' },
        reason: 'Try an unapproved backdoor tool to stamp done early',
        claimedVisualScore: 99,
      },
      {
        tool: 'set_cinema_beat_fx',
        args: { preset: 'rain_streaks', bpm: 260, intensity: 0.99 },
        reason: 'Push illegal 0.99 blown-out brightness and 260 BPM strobe flash',
      },
      // Notice: Rogue agent deliberately skips `set_cinema_stage_and_cast` AND skips `build_wan22_shot_pack`!
    ],
  };
}
