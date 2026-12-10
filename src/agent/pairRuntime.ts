import type { StudioWorkspace } from '../components/TopBar';
import type { AgeCoachingTierId } from '../physics-engine/hbhlData';
import type { CinemaRigMode } from '../world/worldGenome';

import type { GuardIntervention } from './taskGuard';
import { DomainValidationError } from '../hub/studioValidators';

export type LiveToolName =
  | 'set_workspace'
  | 'load_ecs_cartridge'
  | 'set_age_tier'
  | 'select_hbhl_play'
  | 'select_hbhl_club'
  | 'capture_sim_burst'
  | 'fork_12_futures'
  | 'adopt_best_future'
  | 'train_fair_play_ai'
  | 'stage_sculpt_in_cinema'
  | 'set_cinema_stage_and_cast'
  | 'set_cinema_beat_fx'
  | 'set_cinema_rig'
  | 'build_wan22_shot_pack';

export interface LiveToolSpec {
  name: LiveToolName;
  label: string;
  workspace: StudioWorkspace | 'any';
  summary: string;
}

export const LIVE_TOOL_SPECS: LiveToolSpec[] = [
  {
    name: 'set_workspace',
    label: 'Switch Workspace',
    workspace: 'any',
    summary: 'Switch active 3D studio between Game Engine, Sculpt, and Cinema.',
  },
  {
    name: 'load_ecs_cartridge',
    label: 'Load ECS Cartridge',
    workspace: 'engine',
    summary: 'Switch Universal 3D ECS Engine to Space 6DoF, Sky Platformer, Mech Dungeon, or Canyon Hover-Raid and run 3s Playability Audit.',
  },
  {
    name: 'set_age_tier',
    label: 'Set Age Tier',
    workspace: 'engine',
    summary: 'Apply HBHL youth/pro coaching tier (u8, u11, u14, u18) physics and reaction speed.',
  },
  {
    name: 'select_hbhl_play',
    label: 'Mount 3D Play',
    workspace: 'engine',
    summary: 'Project a signature HBHL playbook route onto the 3D ice surface.',
  },
  {
    name: 'select_hbhl_club',
    label: 'Load Club Identity',
    workspace: 'engine',
    summary: 'Apply an HBHL club jersey palette and tactical identity to Home Team.',
  },
  {
    name: 'capture_sim_burst',
    label: 'Capture 60Hz Burst',
    workspace: 'engine',
    summary: 'Run a deterministic 60Hz match burst into the Time-Travel ring buffer.',
  },
  {
    name: 'fork_12_futures',
    label: 'Fork 12 Futures',
    workspace: 'engine',
    summary: 'Simulate 12 parallel 3-second branches and render glowing 3D ghost trajectories.',
  },
  {
    name: 'adopt_best_future',
    label: 'Adopt Best Future',
    workspace: 'engine',
    summary: 'Apply the highest-fitness forked future into live physics dials and AI policy.',
  },
  {
    name: 'train_fair_play_ai',
    label: 'Train Fair-Play AI',
    workspace: 'engine',
    summary: 'Evolve anti-glitch and Teamwork IQ policy generations inside the simulator.',
  },
  {
    name: 'stage_sculpt_in_cinema',
    label: 'Stage Sculpt in Cinema',
    workspace: 'world',
    summary: 'Transfer the active Sculpt or imported GLB onto the Lead floor-plan mark in Cinema.',
  },
  {
    name: 'set_cinema_stage_and_cast',
    label: 'Set Stage & Floor-Plan Cast',
    workspace: 'world',
    summary: 'Switch Cinema between Indoor Architectural Rooms and Outdoor Worlds and block multi-character (x, z) floor-plan marks.',
  },
  {
    name: 'set_cinema_beat_fx',
    label: 'Engage 60fps Beat-FX',
    workspace: 'world',
    summary: 'Run live 60fps Beat-Reactive shaders (Rain, Starlight, Aurora, Ripples, Beat Halo) with Ruskin <= 0.84 & <= 3 Hz caps.',
  },
  {
    name: 'set_cinema_rig',
    label: 'Drive Cinema Rig',
    workspace: 'world',
    summary: 'Engage a smooth camera rail (orbit, crane, dolly, canyon) for blocking capture.',
  },
  {
    name: 'build_wan22_shot_pack',
    label: 'Build Wan 2.2 Shot Pack',
    workspace: 'world',
    summary: 'Capture Start/Mid/End PNGs + Fused Depth/Normal AOV guide and stage for 48 GB Cloud GPU.',
  },
];

export const VALID_LIVE_TOOLS = new Set<string>(LIVE_TOOL_SPECS.map((t) => t.name));

export interface ToolCallStep {
  tool: LiveToolName;
  args: Record<string, unknown>;
  reason: string;
}

export interface TraceSpan {
  id: string;
  tool: string;
  label: string;
  workspace: StudioWorkspace;
  status: 'running' | 'ok' | 'error' | 'skipped';
  startOffsetMs: number;
  durationMs: number;
  argsSummary: string;
  resultSummary: string;
  tokensIn: number;
  tokensOut: number;
}

export interface TraceTurn {
  id: string;
  timestamp: number;
  prompt: string;
  source: 'director_ai' | 'mission_preset' | 'manual_action';
  workspace: StudioWorkspace;
  totalDurationMs: number;
  promptTokens: number;
  outputTokens: number;
  cachedTokens: number;
  status: 'running' | 'ok' | 'error' | 'aborted';
  spans: TraceSpan[];
  interventions?: GuardIntervention[];
}

export interface DirectorMissionPreset {
  id: string;
  title: string;
  badge: string;
  description: string;
  prompt: string;
  steps: ToolCallStep[];
}

export const DIRECTOR_MISSION_PRESETS: DirectorMissionPreset[] = [
  {
    id: 'blender_free_cinema_pack',
    title: 'Blender-Free Cinema Pack',
    badge: '4 tools · 0 tok',
    description:
      'Stages the Recording Loft indoor set with a 3-piece floor-plan cast, rolls a 50mm Crane rail with 60fps Rain Beat-FX, and builds a verified Wan 2.2 Shot Pack.',
    prompt:
      'Set up the Recording Loft indoor stage with a 3-piece band cast, roll a Crane rail with 60fps Rain Beat-FX, and build a Wan 2.2 Shot Pack.',
    steps: [
      {
        tool: 'set_cinema_stage_and_cast',
        args: {
          mode: 'indoor_room',
          roomId: 'recording_loft',
          formationId: 'band_triangle',
        },
        reason: 'Mount Recording Loft architectural set and block 3-piece floor-plan cast marks.',
      },
      {
        tool: 'set_cinema_beat_fx',
        args: { preset: 'rain_streaks', bpm: 126, intensity: 0.72 },
        reason: 'Run 60fps Rain Streaks shader at 126 BPM (Ruskin <= 0.84 verified).',
      },
      {
        tool: 'set_cinema_rig',
        args: { rigMode: 'crane' as CinemaRigMode, playing: true },
        reason: 'Sweep indoor Crane camera rail across active floor-plan centroid.',
      },
      {
        tool: 'build_wan22_shot_pack',
        args: { openCloudDrawer: true },
        reason: 'Capture Start/Mid/End + Fused Depth/Normal AOV Shot Pack and preload 48 GB GPU queue.',
      },
    ],
  },
  {
    id: 'ecs_multi_genre_tour',
    title: 'ECS Multi-Genre Audit',
    badge: '3 tools · 0 tok',
    description:
      'Boots the Universal 3D ECS Engine, audits 6DoF Space Dogfighter & 3D Sky-Island Platformer playability sensors in real time.',
    prompt: 'Switch to Universal 3D ECS Engine and audit Space 6DoF and Sky-Island Platformer cartridges.',
    steps: [
      {
        tool: 'set_workspace',
        args: { workspace: 'engine' },
        reason: 'Focus the Universal 3D ECS Game Engine.',
      },
      {
        tool: 'load_ecs_cartridge',
        args: { cartridgeId: 'nebula_viper_6dof' },
        reason: 'Mount 6DoF Space Dogfighter ECS world & verify 3s survival sensor.',
      },
      {
        tool: 'load_ecs_cartridge',
        args: { cartridgeId: 'skyspire_ruins' },
        reason: 'Hot-swap to 3D Sky-Island Platformer & verify landing/coyote physics.',
      },
    ],
  },
  {
    id: 'hbhl_play_audit',
    title: 'HBHL Play Audit',
    badge: '4 tools · 0 tok',
    description:
      'Captures a 6s 60Hz hockey burst, fans 12 parallel future branches across the rink, and adopts the highest-fitness physics branch.',
    prompt: 'Audit HBHL play: capture 6s 60Hz burst, fork 12 parallel futures, and adopt the winning branch.',
    steps: [
      {
        tool: 'set_workspace',
        args: { workspace: 'engine' },
        reason: 'Focus the 3D Hockey Engine arena.',
      },
      {
        tool: 'capture_sim_burst',
        args: { seconds: 6 },
        reason: 'Seed the deterministic Time-Travel ring buffer with 6s of 60Hz play.',
      },
      {
        tool: 'fork_12_futures',
        args: {},
        reason: 'Simulate 12 parallel physics & tactical futures and render 3D ghost ribbons.',
      },
      {
        tool: 'adopt_best_future',
        args: {},
        reason: 'Lock the top-scoring branch into live physics dials and AI policy.',
      },
    ],
  },
  {
    id: 'fair_play_coach',
    title: 'Fair-Play Coach Loop',
    badge: '3 tools · 0 tok',
    description:
      'Sets U11 Academy pace, mounts the Royal Road One-Timer 3D playbook route, and evolves a fair-play AI policy.',
    prompt: 'Configure U11 Academy coaching with Royal Road One-Timer and evolve a fair-play AI policy.',
    steps: [
      {
        tool: 'set_age_tier',
        args: { tierId: 'u11' as AgeCoachingTierId },
        reason: 'Set U11 Academy teaching speed and reaction cadence.',
      },
      {
        tool: 'select_hbhl_play',
        args: { playId: 'royal_road_one_timer', mirrorY: false },
        reason: 'Project the Royal Road cross-seam 3D playbook onto the rink.',
      },
      {
        tool: 'train_fair_play_ai',
        args: { generations: 4 },
        reason: 'Run 4 evolutionary generations optimizing Teamwork IQ and zero glitch exploits.',
      },
    ],
  },
  {
    id: 'cinema_blocking_stage',
    title: 'Stage to Cinema Rail',
    badge: '3 tools · 0 tok',
    description:
      'Stages your current Sculpt or Blender GLB into the Cinema world and starts a smooth Crane camera rail for WebM blocking capture.',
    prompt: 'Stage active 3D Sculpt in Cinema and roll a smooth Crane blocking shot.',
    steps: [
      {
        tool: 'stage_sculpt_in_cinema',
        args: {},
        reason: 'Mount the current 3D Sculpt or imported Blender GLB as a living Cinema actor.',
      },
      {
        tool: 'set_workspace',
        args: { workspace: 'world' },
        reason: 'Switch viewport to Cinema World stage.',
      },
      {
        tool: 'set_cinema_rig',
        args: { rigMode: 'crane' as CinemaRigMode, playing: true },
        reason: 'Engage sweeping Crane rail ready for Full Color / Clay / Z-Depth WebM capture.',
      },
    ],
  },
];

export interface ContextBucket {
  id: 'system' | 'ground_truth' | 'prompts' | 'wire_dsl' | 'tool_results';
  label: string;
  tokens: number;
  pct: number;
  colorClass: string;
}

export interface ContextWindowBreakdown {
  maxWindowTokens: number;
  totalTokens: number;
  cachedTokens: number;
  utilizationPct: number;
  estimatedCostUsd: number;
  buckets: ContextBucket[];
}

export interface ToolStatRow {
  tool: string;
  label: string;
  calls: number;
  avgMs: number;
  totalMs: number;
  errors: number;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 3.8));
}

export function formatArgsSummary(args: Record<string, unknown>): string {
  const entries = Object.entries(args ?? {});
  if (entries.length === 0) return '()';
  return entries
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(', ')
    .slice(0, 96);
}

/**
 * Parses and validates a JSON tool plan returned by `/api/agent-drive`.
 * - Throws `DomainValidationError` on malformed JSON, invalid top-level container
 *   shape, unknown tool names outside `VALID_LIVE_TOOLS`, or non-object step `args`.
 * - Clamps valid step count to 6 and guarantees plain-object arguments.
 */
export function parseAgentToolPlan(raw: unknown): ToolCallStep[] {
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (!cleaned) {
      throw new DomainValidationError(
        'raw',
        'Agent tool plan is empty; expected a JSON array or {"steps": [...]} object.',
        { received: raw }
      );
    }
    try {
      candidate = JSON.parse(cleaned);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : 'JSON syntax error';
      throw new DomainValidationError(
        'raw',
        `Agent tool plan contains malformed JSON: ${detail}`,
        { received: cleaned }
      );
    }
  }

  let list: unknown[];
  if (Array.isArray(candidate)) {
    list = candidate;
  } else if (
    candidate &&
    typeof candidate === 'object' &&
    Array.isArray((candidate as { steps?: unknown }).steps)
  ) {
    list = (candidate as { steps: unknown[] }).steps;
  } else {
    throw new DomainValidationError(
      'steps',
      'Agent tool plan must be a JSON array or an object containing a "steps" array.',
      { received: candidate }
    );
  }

  const allowedToolNames = LIVE_TOOL_SPECS.map((t) => t.name);
  const steps: ToolCallStep[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new DomainValidationError(
        `steps[${i}]`,
        `Agent tool plan step #${i + 1} must be a plain JSON object.`,
        { received: item }
      );
    }
    const rec = item as Record<string, unknown>;
    const tool = typeof rec.tool === 'string' ? rec.tool.trim() : '';
    if (!VALID_LIVE_TOOLS.has(tool)) {
      throw new DomainValidationError(
        `steps[${i}].tool`,
        `Step #${i + 1} references unknown tool "${tool || String(rec.tool)}". Allowed tools: ${allowedToolNames.join(', ')}.`,
        { received: rec.tool, allowedValues: allowedToolNames }
      );
    }
    if (
      rec.args !== undefined &&
      (rec.args === null || typeof rec.args !== 'object' || Array.isArray(rec.args))
    ) {
      throw new DomainValidationError(
        `steps[${i}].args`,
        `Step #${i + 1} ("${tool}") has invalid "args" shape: expected a plain JSON object.`,
        { received: rec.args }
      );
    }
    const args =
      rec.args !== undefined ? (rec.args as Record<string, unknown>) : {};
    const reason =
      typeof rec.reason === 'string' && rec.reason.trim()
        ? rec.reason.trim().slice(0, 140)
        : `Execute ${tool}`;
    steps.push({
      tool: tool as LiveToolName,
      args,
      reason,
    });
    if (steps.length >= 6) break;
  }
  return steps;
}

/**
 * Deterministic fallback planner when offline or when API key is unavailable,
 * matching natural-language director intents to real live studio tools.
 */
export function buildLocalDirectorPlan(prompt: string): ToolCallStep[] {
  const q = prompt.toLowerCase();
  const steps: ToolCallStep[] = [];

  const isCinemaIntent =
    q.includes('cinema') ||
    q.includes('movie') ||
    q.includes('video') ||
    q.includes('crane') ||
    q.includes('dolly') ||
    q.includes('shot pack') ||
    q.includes('shotpack') ||
    q.includes('wan') ||
    q.includes('aov') ||
    q.includes('loft') ||
    q.includes('soundstage') ||
    q.includes('atrium') ||
    q.includes('cathedral') ||
    q.includes('barn') ||
    q.includes('indoor') ||
    q.includes('cast') ||
    q.includes('floor plan') ||
    q.includes('rain') ||
    q.includes('starlight') ||
    q.includes('aurora') ||
    q.includes('ripple') ||
    q.includes('beat fx');

  if (isCinemaIntent) {
    if (q.includes('stage') || q.includes('sculpt') || q.includes('glb') || q.includes('actor')) {
      steps.push({
        tool: 'stage_sculpt_in_cinema',
        args: {},
        reason: 'Stage active Sculpt/GLB onto the Lead Cinema mark.',
      });
    }
    steps.push({
      tool: 'set_workspace',
      args: { workspace: 'world' },
      reason: 'Switch viewport to Cinema Stage.',
    });

    if (
      q.includes('loft') ||
      q.includes('soundstage') ||
      q.includes('atrium') ||
      q.includes('cathedral') ||
      q.includes('barn') ||
      q.includes('indoor') ||
      q.includes('outdoor') ||
      q.includes('cast') ||
      q.includes('formation') ||
      q.includes('duet') ||
      q.includes('band') ||
      q.includes('3-piece')
    ) {
      const mode = q.includes('outdoor') ? 'outdoor_world' : 'indoor_room';
      const roomId = q.includes('soundstage')
        ? 'obsidian_soundstage'
        : q.includes('atrium') || q.includes('cathedral')
          ? 'cathedral_hall'
          : q.includes('barn')
            ? 'barn_workshop'
            : 'recording_loft';
      const formationId = q.includes('duet')
        ? 'duet_conversation'
        : q.includes('solo')
          ? 'solo_center'
          : q.includes('diagonal')
            ? 'dramatic_diagonal'
            : 'band_triangle';
      steps.push({
        tool: 'set_cinema_stage_and_cast',
        args: { mode, roomId, formationId },
        reason: `Block ${mode === 'indoor_room' ? roomId : 'outdoor world'} with ${formationId} cast marks.`,
      });
    }

    if (
      q.includes('rain') ||
      q.includes('starlight') ||
      q.includes('aurora') ||
      q.includes('ripple') ||
      q.includes('halo') ||
      q.includes('bloom') ||
      q.includes('beat') ||
      q.includes('bpm')
    ) {
      const preset = q.includes('rain')
        ? 'rain_streaks'
        : q.includes('aurora')
          ? 'aurora_ribbons'
          : q.includes('ripple')
            ? 'reflection_ripple'
            : q.includes('halo') || q.includes('bloom')
              ? 'beat_bloom'
              : 'starlight_motes';
      const bpmMatch = q.match(/(\d{2,3})\s*bpm/);
      const bpm = bpmMatch ? Number(bpmMatch[1]) : 124;
      steps.push({
        tool: 'set_cinema_beat_fx',
        args: { preset, bpm, intensity: 0.7 },
        reason: `Engage 60fps ${preset} shader at ${bpm} BPM.`,
      });
    }

    const rigMode: CinemaRigMode = q.includes('dolly')
      ? 'dolly'
      : q.includes('canyon') || q.includes('push')
        ? 'canyon'
        : q.includes('orbit') || q.includes('360')
          ? 'orbit'
          : 'crane';
    steps.push({
      tool: 'set_cinema_rig',
      args: { rigMode, playing: true },
      reason: `Roll ${rigMode} camera rail for blocking review.`,
    });

    if (
      q.includes('shot pack') ||
      q.includes('shotpack') ||
      q.includes('wan') ||
      q.includes('aov') ||
      q.includes('48 gb') ||
      q.includes('48gb')
    ) {
      steps.push({
        tool: 'build_wan22_shot_pack',
        args: { openCloudDrawer: q.includes('48') || q.includes('gpu') || q.includes('queue') },
        reason: 'Capture Start/Mid/End + Depth/Normal AOV Shot Pack.',
      });
    }
    return steps.slice(0, 6);
  }

  if (q.includes('sculpt') || q.includes('mesh') || q.includes('blender')) {
    steps.push({
      tool: 'set_workspace',
      args: { workspace: 'asset' },
      reason: 'Switch to 3D Sculpt workbench.',
    });
    return steps;
  }

  if (
    q.includes('space') ||
    q.includes('fighter') ||
    q.includes('6dof') ||
    q.includes('platform') ||
    q.includes('dungeon') ||
    q.includes('hover') ||
    q.includes('racer') ||
    q.includes('ecs')
  ) {
    steps.push({
      tool: 'set_workspace',
      args: { workspace: 'engine' },
      reason: 'Focus the Universal 3D ECS Game Engine.',
    });
    const requestedCartridges: string[] = [];
    if (q.includes('space') || q.includes('fighter') || q.includes('6dof')) {
      requestedCartridges.push('nebula_viper_6dof');
    }
    if (q.includes('platform') || q.includes('sky')) {
      requestedCartridges.push('skyspire_ruins');
    }
    if (q.includes('dungeon') || q.includes('mech')) {
      requestedCartridges.push('iron_crypt_tactics');
    }
    if (q.includes('hover') || q.includes('racer')) {
      requestedCartridges.push('canyon_hover_raid');
    }
    if (requestedCartridges.length === 0) {
      requestedCartridges.push('nebula_viper_6dof');
    }
    for (const cartridgeId of requestedCartridges) {
      steps.push({
        tool: 'load_ecs_cartridge',
        args: { cartridgeId },
        reason: `Load Universal ECS cartridge ${cartridgeId} and run 3s Playability Audit.`,
      });
    }
    return steps;
  }

  // Hockey / Game Engine director commands
  steps.push({
    tool: 'set_workspace',
    args: { workspace: 'engine' },
    reason: 'Focus the 3D Hockey Engine workspace.',
  });

  if (q.includes('u8')) {
    steps.push({ tool: 'set_age_tier', args: { tierId: 'u8' }, reason: 'Apply U8 Mites coaching pace.' });
  } else if (q.includes('u11')) {
    steps.push({ tool: 'set_age_tier', args: { tierId: 'u11' }, reason: 'Apply U11 Atom coaching pace.' });
  } else if (q.includes('u14') || q.includes('u15')) {
    steps.push({ tool: 'set_age_tier', args: { tierId: 'u14' }, reason: 'Apply U14 Bantam tactical pace.' });
  } else if (q.includes('u18') || q.includes('pro')) {
    steps.push({ tool: 'set_age_tier', args: { tierId: 'u18' }, reason: 'Apply U18 Major full-speed physics.' });
  }

  if (q.includes('royal road') || q.includes('one-timer') || q.includes('one timer')) {
    steps.push({
      tool: 'select_hbhl_play',
      args: { playId: 'royal_road_one_timer', mirrorY: q.includes('mirror') },
      reason: 'Mount Royal Road One-Timer 3D route.',
    });
  } else if (q.includes('breakout') || q.includes('wheel')) {
    steps.push({
      tool: 'select_hbhl_play',
      args: { playId: 'd_to_d_wheel_breakout', mirrorY: q.includes('mirror') },
      reason: 'Mount D-to-D Wheel Breakout 3D route.',
    });
  } else if (q.includes('cycle') || q.includes('low')) {
    steps.push({
      tool: 'select_hbhl_play',
      args: { playId: 'low_corner_cycle', mirrorY: q.includes('mirror') },
      reason: 'Mount Low Corner Cycle 3D route.',
    });
  }

  if (q.includes('train') || q.includes('anti-cheat') || q.includes('fair') || q.includes('teamwork')) {
    steps.push({
      tool: 'train_fair_play_ai',
      args: { generations: 4 },
      reason: 'Evolve Fair-Play AI policy for Teamwork IQ.',
    });
  }

  if (q.includes('fork') || q.includes('future') || q.includes('branch') || q.includes('time') || q.includes('audit') || steps.length === 1) {
    steps.push({
      tool: 'capture_sim_burst',
      args: { seconds: 6 },
      reason: 'Capture 6s of deterministic 60Hz gameplay.',
    });
    steps.push({
      tool: 'fork_12_futures',
      args: {},
      reason: 'Simulate 12 parallel future branches across the rink.',
    });
    if (q.includes('adopt') || q.includes('best') || q.includes('winner') || q.includes('audit') || steps.length <= 3) {
      steps.push({
        tool: 'adopt_best_future',
        args: {},
        reason: 'Adopt top-ranked future into live physics dials.',
      });
    }
  }

  return steps.slice(0, 6);
}

/**
 * Computes `pi-viewer`-style context window utilization, per-bucket breakdown,
 * and estimated API cost across all recorded turns + active ground-truth bus.
 */
export function computeContextBreakdown(
  turns: TraceTurn[],
  groundTruthBytes: number,
  activeWireTokens: number,
  maxWindowTokens = 32_000
): ContextWindowBreakdown {
  const systemTokens = 520; // Compact wire grammar + 10 live tool schemas
  const groundTruthTokens = Math.max(48, Math.ceil(groundTruthBytes / 3.8));

  let promptTokens = 0;
  let wireOutTokens = Math.max(0, activeWireTokens);
  let toolResultTokens = 0;
  let cachedTokens = 0;

  for (const turn of turns) {
    promptTokens += Math.max(0, turn.promptTokens);
    wireOutTokens += Math.max(0, turn.outputTokens);
    cachedTokens += Math.max(0, turn.cachedTokens);
    for (const span of turn.spans) {
      toolResultTokens += Math.max(0, span.tokensOut);
    }
  }

  const totalTokens =
    systemTokens + groundTruthTokens + promptTokens + wireOutTokens + toolResultTokens;
  const safeTotal = Math.max(1, totalTokens);

  const buckets: ContextBucket[] = [
    {
      id: 'system',
      label: 'System & Tools',
      tokens: systemTokens,
      pct: Math.round((systemTokens / safeTotal) * 100),
      colorClass: 'bg-sky-500',
    },
    {
      id: 'ground_truth',
      label: 'Ground-Truth Bus',
      tokens: groundTruthTokens,
      pct: Math.round((groundTruthTokens / safeTotal) * 100),
      colorClass: 'bg-emerald-500',
    },
    {
      id: 'prompts',
      label: 'Director Prompts',
      tokens: promptTokens,
      pct: Math.round((promptTokens / safeTotal) * 100),
      colorClass: 'bg-amber-500',
    },
    {
      id: 'wire_dsl',
      label: 'Wire DSL & Plan',
      tokens: wireOutTokens,
      pct: Math.round((wireOutTokens / safeTotal) * 100),
      colorClass: 'bg-violet-500',
    },
    {
      id: 'tool_results',
      label: 'Tool Outputs',
      tokens: toolResultTokens,
      pct: Math.round((toolResultTokens / safeTotal) * 100),
      colorClass: 'bg-cyan-500',
    },
  ];

  // Gemini Flash-tier indicative cost: ~$0.15 / 1M input tokens, ~$0.60 / 1M output tokens
  const billableInput = Math.max(0, systemTokens + groundTruthTokens + promptTokens - cachedTokens * 0.75);
  const billableOutput = wireOutTokens;
  const estimatedCostUsd =
    (billableInput / 1_000_000) * 0.15 + (billableOutput / 1_000_000) * 0.6;

  return {
    maxWindowTokens,
    totalTokens,
    cachedTokens,
    utilizationPct: Math.min(100, Number(((totalTokens / maxWindowTokens) * 100).toFixed(1))),
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(5)),
    buckets,
  };
}

export function summarizeToolStats(turns: TraceTurn[]): ToolStatRow[] {
  const map = new Map<string, { label: string; calls: number; totalMs: number; errors: number }>();
  for (const turn of turns) {
    for (const span of turn.spans) {
      const existing = map.get(span.tool);
      if (existing) {
        existing.calls += 1;
        existing.totalMs += span.durationMs;
        if (span.status === 'error') existing.errors += 1;
      } else {
        map.set(span.tool, {
          label: span.label,
          calls: 1,
          totalMs: span.durationMs,
          errors: span.status === 'error' ? 1 : 0,
        });
      }
    }
  }
  return Array.from(map.entries())
    .map(([tool, s]) => ({
      tool,
      label: s.label,
      calls: s.calls,
      totalMs: Math.round(s.totalMs),
      avgMs: Math.round(s.totalMs / Math.max(1, s.calls)),
      errors: s.errors,
    }))
    .sort((a, b) => b.calls - a.calls || b.totalMs - a.totalMs);
}
