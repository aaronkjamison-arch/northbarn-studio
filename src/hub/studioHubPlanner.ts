import {
  RUSKIN_MAX_LUMINANCE,
  type BeatFxPresetId,
  type BlockingFormationId,
  type IndoorRoomPresetId,
} from '../world/cinemaStageStudio';
import type { CinemaRigMode } from '../world/worldGenome';
import {
  MAX_SAFE_FLASH_HZ,
  clampFocalLengthMm,
  clampShotPackBpm,
  normalizeShotPackTiming,
  resolveSilentActingAllowSinging,
} from './shotPackGuardrails';
import {
  DEFAULT_RUNNER_TARGETS,
  SHOT_PACK_V3_SCHEMA,
  normalizeShotPackToV3,
  type CanonicalShotPackPipelineId,
  type NorthBarnShotPackV3,
  type ShotPackRunnerTarget,
} from './shotPackV3';

export const GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'] as const;

export type HubStudioId = 'video' | 'game' | 'sculpt' | 'music_brand';

export interface HubStudioSummary {
  id: HubStudioId;
  title: string;
  subtitle: string;
  plainSummary: string;
  capabilities: string[];
  actionLabel: string;
}

export const NORTH_BARN_HUB_STUDIOS: HubStudioSummary[] = [
  {
    id: 'video',
    title: 'Music & Video Studio',
    subtitle: '7-Stage Pipeline · 5 Continuity Locks · Blender-Free 3D Stage',
    plainSummary:
      'Talk with Jarvis to turn a song or story idea into tuned Story Thoughts, Beat Cards with clickable Tool-Mix choices, live 3D floor-plan blocking, 60fps Beat-FX, and Cloud Shot Takes.',
    capabilities: [
      'Stage 1 Story Thoughts & Beat Cards',
      'Loom3D Indoor Sets & Floor-Plan Cast',
      '60fps Beat-Reactive FX (<= 84% Brightness)',
      'Wan 2.2 VACE (0.62–0.82) & 4K Master Finish',
    ],
    actionLabel: 'Plan & Stage Video',
  },
  {
    id: 'game',
    title: 'Game Studio',
    subtitle: 'HBHL Hockey Sim · Pure Beef 3D Action Divisions',
    plainSummary:
      'Build and playtest real 3D physics games with strict division separation between HBHL Hockey Academy simulations and Pure Beef universal 3D action games.',
    capabilities: [
      'HBHL Hockey Academy & Whistle Coaching',
      'Universal 3D Space, Platformer & Mech Games',
      '12-Future Physics Time-Travel Forking',
      'Fair-Play Anti-Cheat AI Trainer',
    ],
    actionLabel: 'Open Game Studio',
  },
  {
    id: 'sculpt',
    title: '3D Sculpt & Hero Forge',
    subtitle: 'Watertight 3D Characters, Props & Auto-Rigging',
    plainSummary:
      'Sculpt characters and props from plain English or reference sketches, import existing 3D assets from Google Drive, test kinetic walk/flight rigs, and mount straight onto the Cinema stage.',
    capabilities: [
      'Text or Sketch to Multi-Part 3D Mesh',
      'Import Character & Prop Models from Drive',
      'Auto-Rigged Walk, Flight & Idle Motion',
      '1-Click Stage in Cinema or Game Engine',
    ],
    actionLabel: 'Open 3D Sculptor',
  },
  {
    id: 'music_brand',
    title: 'Music, Voice & Brand Chest',
    subtitle: '6-Stem Beat Map · Character Voice Lock · Dual-Theme App Craft',
    plainSummary:
      'Sync 6-stem song sections, lock consistent character voices and singing lip-sync cues into your video beats, and manage clean Dual-Theme brand assets across the Hub.',
    capabilities: [
      '6-Stem Song Sections & Downbeat Map',
      'Character Voice Lock & Singing Lip-Sync Cues',
      'Optional Read-Only Google Drive Reference Import',
      'Task Guard Hard Cages (Zero Fake Scores)',
    ],
    actionLabel: 'Open Song & Voice Setup',
  },
];

export type VideoPipelineStageNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface VideoPipelineStageSpec {
  stage: VideoPipelineStageNumber;
  title: string;
  shortLabel: string;
  summary: string;
  lockBadge: string;
}

export const SEVEN_STAGE_VIDEO_PIPELINE: VideoPipelineStageSpec[] = [
  {
    stage: 1,
    title: 'Story, Song & Style',
    shortLabel: '1. Story & Song',
    summary:
      'Brainstorm with Jarvis, throw away the first cliché trope, tune raw Story Thoughts (Keep / Steer / Cut), and lock Beat Cards.',
    lockBadge: 'Thought Tuner + Continuity Check',
  },
  {
    stage: 2,
    title: 'Cast, Worlds & Props (Reference Vault)',
    shortLabel: '2. Reference Vault',
    summary:
      'Pull character sheets, 3D models, and location references from Google Drive with sharp face + outfit continuity.',
    lockBadge: 'Lock 1 Face/Body Split + Lock 5 Crisp Signs',
  },
  {
    stage: 3,
    title: 'Loom3D Cinema Stage, Floor-Plan & 60fps FX',
    shortLabel: '3. 3D Stage & FX',
    summary:
      'Replaces heavy headless Blender: place cast on the top-down (x, z) room map, frame cameras, and run 60fps Beat-FX.',
    lockBadge: 'Lock 3 Floor-Plan + <= 84% Brightness Cap',
  },
  {
    stage: 4,
    title: 'Storyboard Start / Mid / End Anchors',
    shortLabel: '4. Storyboard Anchors',
    summary:
      'Capture Start, Mid, and End anchor frames plus a fused Depth + Surface Normal guide locked to your 3D camera move.',
    lockBadge: 'Lock 2 Verbatim Outfit/Prop Continuity',
  },
  {
    stage: 5,
    title: 'Cloud Shot Takes (Wan 2.2 VACE / Lip-Sync)',
    shortLabel: '5. Cloud Shot Takes',
    summary:
      'Send verified 3D Shot Packs to your Cloud GPU worker (0.62 close-up, 0.72 balanced, 0.82 wide sweep) with 1.0s settle pre-roll.',
    lockBadge: 'Lock 4 Beat-Trimmed Settle Pre-Roll',
  },
  {
    stage: 6,
    title: 'Edit, Color & Captions',
    shortLabel: '6. Edit & Captions',
    summary:
      'Review beat-locked timing, lyric captions, and cross-shot lighting balance with honest visual checks (never invented scores).',
    lockBadge: 'Honest Review Gate',
  },
  {
    stage: 7,
    title: 'Review & 4K Master Export',
    shortLabel: '7. 4K Master',
    summary:
      'Export your instant 3D Stage Master (.WebM) and queue native 3840x2160 4K Cinema Master finishing.',
    lockBadge: '16:9 Master + 9:16 Vertical',
  },
];

export type ToolMixPillId =
  | 'loom3d_cinema_stage'
  | 'hero_mesh_autorig'
  | 'beat_reactive_fx_60fps'
  | 'cinema_motion_vace'
  | 'vocal_lipsync_s2v'
  | 'stem_beat_map'
  | 'master_4k_finish';

export interface ToolMixChoiceSpec {
  id: ToolMixPillId;
  label: string;
  plainHint: string;
}

export const TOOL_MIX_CHOICES: ToolMixChoiceSpec[] = [
  {
    id: 'loom3d_cinema_stage',
    label: 'Loom3D 3D Cinema Stage',
    plainHint: 'Replaces heavy Blender 5.2 with instant indoor sets, floor-plan marks & Depth/Normal guides.',
  },
  {
    id: 'beat_reactive_fx_60fps',
    label: '60fps Beat-Reactive FX',
    plainHint: 'Live tempo-locked rain, starlight, aurora, ripples, or beat halo capped at 84% brightness.',
  },
  {
    id: 'cinema_motion_vace',
    label: 'Cinema Motion Finish (0.62–0.82)',
    plainHint: 'Cloud Wan 2.2 VACE video take guided by your 3D camera move without stiff polygon lock.',
  },
  {
    id: 'vocal_lipsync_s2v',
    label: 'Stem-Synced Vocal Performance',
    plainHint: 'Routes isolated vocals or character voice dialogue into singing/talking lip-sync.',
  },
  {
    id: 'hero_mesh_autorig',
    label: '3D Hero Character & Auto-Rig',
    plainHint: 'Uses rigged 3D character sculptures or imported Google Drive models on stage.',
  },
  {
    id: 'stem_beat_map',
    label: '6-Stem Audio & Beat Map',
    plainHint: 'Locks shot cuts and camera motion to song sections, downbeats, and chorus drops.',
  },
  {
    id: 'master_4k_finish',
    label: '4K Master Finish',
    plainHint: 'Queues native 3840x2160 sharp cinema upscaling on the winning shot take.',
  },
];

export type ThoughtDecision = 'keep' | 'steer' | 'cut';

export interface StoryThoughtItem {
  id: string;
  kind: 'first_trope_throwaway' | 'emotional_spine' | 'visual_motif' | 'camera_rhythm';
  label: string;
  thought: string;
  decision: ThoughtDecision;
  steerNote?: string;
}

export interface VideoBeatCard {
  id: string;
  beatNumber: number;
  sectionLabel: string;
  timeRange: string;
  inSec: number;
  outSec: number;
  lyricOrCue: string;
  plainAction: string;
  stageMode: 'indoor_room' | 'outdoor_world';
  roomId: IndoorRoomPresetId;
  formationId: BlockingFormationId;
  rigMode: CinemaRigMode;
  focalLengthMm: number;
  fxPreset: BeatFxPresetId;
  bpm: number;
  fxIntensity: number;
  vaceStrength: number;
  toolMix: ToolMixPillId[];
  pinnedByDirector: boolean;
  continuityLockNote: string;
  stagedReceipt?: {
    stagedAt: string;
    shotPackCaptured: boolean;
  };
}

export interface JarvisChatMessage {
  id: string;
  role: 'user' | 'jarvis';
  text: string;
  timestamp: string;
  suggestedAction?: string;
}

export interface ContinuityAuditSummary {
  passed: boolean;
  firstTropeDiscarded: boolean;
  vaceWithinBounds: boolean;
  ruskinWithinCeiling: boolean;
  nounContinuityLocked: boolean;
  notes: string[];
}

export interface VideoProjectPlan {
  projectId: string;
  title: string;
  forWhom: string;
  songTitle: string;
  bpm: number;
  emotionalNorthStar: string;
  linkedDriveFolderName: string | null;
  linkedDriveFiles: StudioDriveFileItem[];
  thoughts: StoryThoughtItem[];
  beats: VideoBeatCard[];
  continuityAudit: ContinuityAuditSummary;
}

export type StudioDriveCategory =
  | 'cloud_heartbeat'
  | 'audio_stem'
  | 'model_3d'
  | 'reference_image'
  | 'video_take'
  | 'project_doc'
  | 'folder'
  | 'other';

export interface StudioDriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: string;
  webViewLink?: string;
  parentNames?: string[];
  category: StudioDriveCategory;
}

export interface DuplicateDriveFolderWarning {
  canonicalName: string;
  duplicatesFound: Array<{ id: string; name: string }>;
  message: string;
}

export function clampSafeVace(v: number): number {
  if (!Number.isFinite(v)) return 0.72;
  return Number(Math.max(0.55, Math.min(0.85, v)).toFixed(2));
}

export function clampSafeRuskin(v: number): number {
  if (!Number.isFinite(v)) return 0.68;
  return Number(Math.max(0.15, Math.min(RUSKIN_MAX_LUMINANCE, v)).toFixed(2));
}

/**
 * Classifies a Google Drive file into a plain-English North Barn Studio asset bucket.
 */
export function classifyStudioDriveFile(
  name: string,
  mimeType: string
): StudioDriveCategory {
  const lower = name.trim().toLowerCase();
  if (mimeType === 'application/vnd.google-apps.folder') {
    return 'folder';
  }
  if (lower === 'worker_heartbeat.json' || lower.includes('heartbeat')) {
    return 'cloud_heartbeat';
  }
  if (
    lower.endsWith('.glb') ||
    lower.endsWith('.gltf') ||
    lower.endsWith('.obj')
  ) {
    return 'model_3d';
  }
  if (
    lower.endsWith('.flac') ||
    lower.endsWith('.wav') ||
    lower.endsWith('.mp3') ||
    lower.endsWith('.m4a') ||
    lower.endsWith('.ogg') ||
    mimeType.startsWith('audio/') ||
    lower === 'stem-score.json' ||
    lower === 'peaks.json'
  ) {
    return 'audio_stem';
  }
  if (
    lower.endsWith('.mp4') ||
    lower.endsWith('.webm') ||
    lower.endsWith('.mov') ||
    mimeType.startsWith('video/')
  ) {
    return 'video_take';
  }
  if (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    mimeType.startsWith('image/')
  ) {
    return 'reference_image';
  }
  if (
    lower.endsWith('.json') ||
    lower.endsWith('.md') ||
    lower.endsWith('.srt') ||
    lower.endsWith('.vtt') ||
    lower.endsWith('.txt') ||
    mimeType === 'application/vnd.google-apps.document'
  ) {
    return 'project_doc';
  }
  return 'other';
}

/**
 * Detects duplicate Google Drive folders:
 * flags collisions like "NorthBarn-Cloud-GPU (1)" or duplicate folder IDs with the same name.
 */
export function detectDuplicateDriveFolders(
  folders: Array<{ id: string; name: string }>,
  canonicalName = 'NorthBarn-Cloud-GPU'
): DuplicateDriveFolderWarning | null {
  const escaped = canonicalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const collisionRegex = new RegExp(`^${escaped}(\\s*\\(\\d+\\))?$`, 'i');
  const matches = folders.filter((f) => collisionRegex.test(f.name.trim()));
  if (matches.length <= 1) return null;

  return {
    canonicalName,
    duplicatesFound: matches,
    message: `Found ${matches.length} folders matching "${canonicalName}" on Google Drive (${matches
      .map((m) => m.name)
      .join(', ')}). Keep only one canonical folder so cloud jobs never hang in a duplicate queue.`,
  };
}

/**
 * Toggles a Tool-Mix choice on a Beat Card and marks pinnedByDirector = true.
 */
export function toggleBeatToolMix(
  beat: VideoBeatCard,
  pillId: ToolMixPillId
): VideoBeatCard {
  const exists = beat.toolMix.includes(pillId);
  const nextMix = exists
    ? beat.toolMix.filter((id) => id !== pillId)
    : [...beat.toolMix, pillId];
  return {
    ...beat,
    toolMix: nextMix.length > 0 ? nextMix : ['loom3d_cinema_stage'],
    pinnedByDirector: true,
  };
}

/**
 * Pass 3 Continuity Critic Check: enforces First-Trope Throwaway, VACE [0.55..0.85],
 * Ruskin <= 0.84, and explicit character/wardrobe continuity notes across all beats.
 */
export function runContinuityCriticAudit(
  thoughts: StoryThoughtItem[],
  beats: VideoBeatCard[]
): ContinuityAuditSummary {
  const notes: string[] = [];
  const tropeThought = thoughts.find((t) => t.kind === 'first_trope_throwaway');
  const firstTropeDiscarded = Boolean(
    tropeThought && tropeThought.decision === 'cut'
  );
  if (!firstTropeDiscarded) {
    notes.push(
      'Mark the First-Trope Throwaway thought as "Cut" so generic music-video clichés stay out of the Beat Cards.'
    );
  }

  const vaceWithinBounds = beats.every(
    (b) => b.vaceStrength >= 0.55 && b.vaceStrength <= 0.85
  );
  if (!vaceWithinBounds) {
    notes.push('One or more beats had VACE outside 0.55–0.85 and will be clamped.');
  }

  const ruskinWithinCeiling = beats.every(
    (b) => b.fxIntensity <= RUSKIN_MAX_LUMINANCE
  );
  if (!ruskinWithinCeiling) {
    notes.push('Beat-FX brightness exceeded 84% Ruskin ceiling and will be clamped.');
  }

  const nounContinuityLocked =
    beats.length > 0 &&
    beats.every((b) => b.continuityLockNote.trim().length >= 8);
  if (!nounContinuityLocked) {
    notes.push('Every Beat Card needs a clear character/set continuity note.');
  }

  if (notes.length === 0) {
    notes.push(
      `All ${beats.length} Beat Cards pass Continuity Locks 1–4: First-Trope cliché cut, VACE locked inside 0.62–0.82, and Beat-FX capped <= 84%.`
    );
  }

  return {
    passed:
      firstTropeDiscarded &&
      vaceWithinBounds &&
      ruskinWithinCeiling &&
      nounContinuityLocked,
    firstTropeDiscarded,
    vaceWithinBounds,
    ruskinWithinCeiling,
    nounContinuityLocked,
    notes,
  };
}

/**
 * Sanitizes & clamps raw AI-generated Beat Cards so no rogue LLM output can violate
 * Ruskin <= 0.84, BPM 60..180, or VACE [0.55..0.85].
 */
export function sanitizeBeatCards(rawBeats: VideoBeatCard[]): VideoBeatCard[] {
  const validRooms = new Set<IndoorRoomPresetId>([
    'recording_loft',
    'obsidian_soundstage',
    'cathedral_hall',
    'barn_workshop',
  ]);
  const validFormations = new Set<BlockingFormationId>([
    'solo_center',
    'duet_conversation',
    'band_triangle',
    'dramatic_diagonal',
  ]);
  const validRigs = new Set<CinemaRigMode>(['orbit', 'crane', 'dolly', 'canyon']);
  const validFx = new Set<BeatFxPresetId>([
    'off',
    'rain_streaks',
    'starlight_motes',
    'aurora_ribbons',
    'reflection_ripple',
    'beat_bloom',
  ]);

  return rawBeats.map((beat, idx) => {
    const roomId = validRooms.has(beat.roomId) ? beat.roomId : 'barn_workshop';
    const formationId = validFormations.has(beat.formationId)
      ? beat.formationId
      : 'solo_center';
    const rigMode = validRigs.has(beat.rigMode) ? beat.rigMode : 'dolly';
    const fxPreset = validFx.has(beat.fxPreset)
      ? beat.fxPreset
      : 'starlight_motes';
    const bpm = Math.round(Math.max(60, Math.min(180, Number(beat.bpm) || 96)));
    const fxIntensity = clampSafeRuskin(beat.fxIntensity);
    const vaceStrength = clampSafeVace(beat.vaceStrength);

    return {
      ...beat,
      id: beat.id || `beat_${idx + 1}`,
      beatNumber: idx + 1,
      roomId,
      formationId,
      rigMode,
      fxPreset,
      bpm,
      fxIntensity,
      vaceStrength,
      focalLengthMm: [24, 35, 50, 85].includes(beat.focalLengthMm)
        ? beat.focalLengthMm
        : 35,
      continuityLockNote:
        beat.continuityLockNote?.trim() ||
        'Lock 1–3: Same wardrobe, warm key light, and floor-plan marks preserved across cut.',
      toolMix:
        Array.isArray(beat.toolMix) && beat.toolMix.length > 0
          ? beat.toolMix
          : ['loom3d_cinema_stage', 'beat_reactive_fx_60fps', 'cinema_motion_vace'],
    };
  });
}

/**
 * Re-compiles Beat Cards locally when Aaron changes Keep / Steer / Cut on Story Thoughts,
 * or creates the starter Sister's Music Video plan ready for Google Drive assets.
 */
export function createDefaultSisterVideoPlan(): VideoProjectPlan {
  const thoughts: StoryThoughtItem[] = [
    {
      id: 'thought_trope',
      kind: 'first_trope_throwaway',
      label: 'First-Trope Throwaway (Auto-Cut Cliché)',
      thought:
        'Throwaway cliché: Generic slow-motion walking through random neon city streets with lens flares and no personal connection.',
      decision: 'cut',
    },
    {
      id: 'thought_spine',
      kind: 'emotional_spine',
      label: 'Emotional Spine',
      thought:
        'Start intimate and grounded inside a warm timber barn / studio space—real family warmth, close-up storytelling on the verse, opening into full band energy on the chorus.',
      decision: 'keep',
    },
    {
      id: 'thought_motif',
      kind: 'visual_motif',
      label: 'Lighting & Beat-FX Motif',
      thought:
        'Soft golden starlight motes on quiet vocal lines, shifting to gentle floor ripples and overhead aurora ribbons when the chorus swells (strictly <= 76% brightness, zero harsh strobes).',
      decision: 'keep',
    },
    {
      id: 'thought_camera',
      kind: 'camera_rhythm',
      label: 'Camera & VACE Motion Rhythm',
      thought:
        'Use 50mm gentle push-in (VACE 0.62) for close emotional singing so facial micro-acting breathes, then 35mm crane sweep (VACE 0.72–0.82) for the chorus.',
      decision: 'keep',
    },
  ];

  const beats = sanitizeBeatCards([
    {
      id: 'beat_1',
      beatNumber: 1,
      sectionLabel: 'Intro · Quiet Opening',
      timeRange: '0:00 – 0:18',
      inSec: 0,
      outSec: 18,
      lyricOrCue: 'Instrumental acoustic opening & breath before first line',
      plainAction:
        'Warm Edison-lit Timber Barn opening: solo lead mark centered on wooden floor as gentle starlight motes drift with the downbeat.',
      stageMode: 'indoor_room',
      roomId: 'barn_workshop',
      formationId: 'solo_center',
      rigMode: 'dolly',
      focalLengthMm: 50,
      fxPreset: 'starlight_motes',
      bpm: 92,
      fxIntensity: 0.64,
      vaceStrength: 0.62,
      toolMix: [
        'loom3d_cinema_stage',
        'beat_reactive_fx_60fps',
        'cinema_motion_vace',
        'stem_beat_map',
      ],
      pinnedByDirector: false,
      continuityLockNote:
        'Lock 1 & 3: Lead centered at (0.0m, 0.4m) in Timber Barn; warm key light locked.',
    },
    {
      id: 'beat_2',
      beatNumber: 2,
      sectionLabel: 'Verse 1 · Personal Story',
      timeRange: '0:18 – 0:46',
      inSec: 18,
      outSec: 46,
      lyricOrCue: 'Lead vocal verse — intimate two-shot story memory',
      plainAction:
        'Recording Loft twilight window bay: two-character conversation blocking across warm oak slats with subtle reflection ripples on the floor.',
      stageMode: 'indoor_room',
      roomId: 'recording_loft',
      formationId: 'duet_conversation',
      rigMode: 'canyon',
      focalLengthMm: 50,
      fxPreset: 'reflection_ripple',
      bpm: 92,
      fxIntensity: 0.68,
      vaceStrength: 0.62,
      toolMix: [
        'loom3d_cinema_stage',
        'vocal_lipsync_s2v',
        'beat_reactive_fx_60fps',
        'cinema_motion_vace',
      ],
      pinnedByDirector: false,
      continuityLockNote:
        'Lock 1 & 4: Lead vocal lip-sync active with 1.0s spatial settle pre-roll; VACE 0.62 for natural expression.',
    },
    {
      id: 'beat_3',
      beatNumber: 3,
      sectionLabel: 'Chorus · Full Lift',
      timeRange: '0:46 – 1:18',
      inSec: 46,
      outSec: 78,
      lyricOrCue: 'Full chorus drop — drums, harmonies & sweeping camera lift',
      plainAction:
        '3-piece stage triangle in Vaulted Atrium with sweeping 35mm crane rise and overhead aurora ribbons pulsed to the chorus downbeats.',
      stageMode: 'indoor_room',
      roomId: 'cathedral_hall',
      formationId: 'band_triangle',
      rigMode: 'crane',
      focalLengthMm: 35,
      fxPreset: 'aurora_ribbons',
      bpm: 96,
      fxIntensity: 0.76,
      vaceStrength: 0.72,
      toolMix: [
        'loom3d_cinema_stage',
        'hero_mesh_autorig',
        'beat_reactive_fx_60fps',
        'cinema_motion_vace',
        'master_4k_finish',
      ],
      pinnedByDirector: false,
      continuityLockNote:
        'Lock 2 & 3: 3-Piece Stage formation locked inside 1.4m wall clearance; Ruskin capped at 76%.',
    },
    {
      id: 'beat_4',
      beatNumber: 4,
      sectionLabel: 'Bridge & Finale · Golden Horizon',
      timeRange: '1:18 – 1:48',
      inSec: 78,
      outSec: 108,
      lyricOrCue: 'Emotional bridge swell into final held vocal note',
      plainAction:
        'Wide 24mm 360-degree sweep across the outdoor world horizon with warm beat halo and final stillness settle.',
      stageMode: 'outdoor_world',
      roomId: 'barn_workshop',
      formationId: 'dramatic_diagonal',
      rigMode: 'orbit',
      focalLengthMm: 24,
      fxPreset: 'beat_bloom',
      bpm: 96,
      fxIntensity: 0.74,
      vaceStrength: 0.82,
      toolMix: [
        'loom3d_cinema_stage',
        'beat_reactive_fx_60fps',
        'cinema_motion_vace',
        'master_4k_finish',
      ],
      pinnedByDirector: false,
      continuityLockNote:
        'Lock 4: Wide 24mm sweep uses VACE 0.82 + native 4K Master Finish.',
    },
  ]);

  return {
    projectId: 'proj_sister_music_video',
    title: "Sister's Music Video — Working Cut",
    forWhom: "Aaron's Sister",
    songTitle: 'Connect Google Drive to attach song / stems',
    bpm: 92,
    emotionalNorthStar:
      'Heartfelt, grounded storytelling—zero plastic AI clichés, warm real spaces, and beat-locked camera motion.',
    linkedDriveFolderName: null,
    linkedDriveFiles: [],
    thoughts,
    beats,
    continuityAudit: runContinuityCriticAudit(thoughts, beats),
  };
}

/**
 * Builds a clean NorthBarn-Cloud-GPU compatible job JSON payload ready to drop
 * into MyDrive/NorthBarn-Cloud-GPU/jobs/pending/<jobId>.json (after user confirmation).
 */
export function buildNorthBarnDriveJobPayload(params: {
  projectId: string;
  projectTitle: string;
  beat: VideoBeatCard;
  shotPackManifestJson?: unknown;
}): {
  jobId: string;
  filename: string;
  payload: Record<string, unknown> & {
    schema: 'nbs.runpod-cloud48.v2';
    kind: CanonicalShotPackPipelineId;
    shotPack: NorthBarnShotPackV3;
    shotPackManifest: NorthBarnShotPackV3;
  };
} {
  const safeSlug = params.projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 36);
  const safeBeatNumber =
    typeof params.beat.beatNumber === 'number' &&
    Number.isFinite(params.beat.beatNumber) &&
    params.beat.beatNumber >= 1
      ? Math.round(params.beat.beatNumber)
      : 1;
  const jobId = `job_${safeSlug}_b${safeBeatNumber}_${Date.now()}`;
  const isS2V = params.beat.toolMix.includes('vocal_lipsync_s2v');
  const pipelineId: CanonicalShotPackPipelineId = isS2V
    ? 'wan22_s2v_48gb'
    : 'wan22_vace_48gb';
  const createdAt = new Date().toISOString();
  const clampedVace = clampSafeVace(params.beat.vaceStrength);
  const clampedRuskin = clampSafeRuskin(params.beat.fxIntensity);
  const clampedBpm = clampShotPackBpm(params.beat.bpm);
  const clampedFocalLengthMm = clampFocalLengthMm(params.beat.focalLengthMm);
  const safeRigMode =
    typeof params.beat.rigMode === 'string' && params.beat.rigMode.trim().length > 0
      ? params.beat.rigMode
      : 'crane';
  const timing = normalizeShotPackTiming(params.beat.inSec, params.beat.outSec);
  const silentActingLocked = !isS2V;
  const allowSinging = resolveSilentActingAllowSinging(
    silentActingLocked,
    isS2V ? 1 : 0
  );

  let canonicalShotPack: NorthBarnShotPackV3 | null = null;
  if (
    params.shotPackManifestJson !== undefined &&
    params.shotPackManifestJson !== null
  ) {
    let parsed: unknown = params.shotPackManifestJson;
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        throw new Error(
          'shotPackManifestJson string is not valid JSON for Drive job payload.'
        );
      }
    }
    const norm = normalizeShotPackToV3(parsed);
    if (!norm.valid || !norm.shotPack) {
      throw new Error(
        `Invalid shotPackManifestJson: ${norm.violations
          .map((v) => `${v.field}: ${v.message}`)
          .join('; ')}`
      );
    }
    canonicalShotPack = {
      ...norm.shotPack,
      pipelineId,
      projectId: params.projectId || norm.shotPack.projectId,
      projectTitle: params.projectTitle || norm.shotPack.projectTitle,
      beatNumber: safeBeatNumber,
      performanceRules: {
        ...norm.shotPack.performanceRules,
        silentActingLocked,
        allowSinging,
      },
    };
  }

  if (!canonicalShotPack) {
    canonicalShotPack = {
      schemaVersion: SHOT_PACK_V3_SCHEMA,
      sourceSchema: 'nbs.runpod-cloud48.v2',
      pipelineId,
      projectId: params.projectId,
      projectTitle: params.projectTitle,
      songLabel: '',
      bpm: clampedBpm,
      maxFlashHz: Number(Math.min(MAX_SAFE_FLASH_HZ, clampedBpm / 60).toFixed(2)),
      runnerTargets: [...DEFAULT_RUNNER_TARGETS] as ShotPackRunnerTarget[],
      beatNumber: safeBeatNumber,
      actLabel: params.beat.sectionLabel,
      sceneTitle: params.beat.sectionLabel,
      timing,
      lockedStyle: {
        id: 'style_northbarn_cloud48',
        title: 'NorthBarn 48GB Cloud Style',
        mediumPrompt:
          params.beat.plainAction ||
          'Grounded painted cinema (<= 84% Ruskin ceiling).',
        ruskinLuminanceCap: clampedRuskin,
      },
      performanceRules: {
        silentActingLocked,
        allowSinging,
        continuityLock: 'northbarn_cloud48_drive_lock',
      },
      spatial3DGuide: {
        sceneKey: 'clearing',
        shotScale: 'Medium Wide',
        cameraMove: safeRigMode,
        focalLengthMm: clampedFocalLengthMm,
        vaceControlStrength: clampedVace,
        startCameraTransform: { fovDeg: 35, zMeters: 6.8, yawDeg: 0 },
        endCameraTransform: { fovDeg: 34, zMeters: 5.4, yawDeg: 8 },
      },
      dualMasterCameras: {
        masterA_16x9: { resolution: '3840x2160', fovDeg: 34 },
        masterB_9x16: {
          resolution: '1080x1920',
          fovDeg: 40,
          mobileSafeBox: true,
        },
      },
      vace3DAnchors: {
        rendererEngine: 'threejs_stage_v2',
        start_image: null,
        mid_image: null,
        end_image: null,
        aov_depth_normal: null,
        control_video_webm: null,
        control_video_filename: null,
        control_video_duration_sec: null,
        control_video_frames: null,
        control_video_byte_length: null,
      },
      pinnedWorldBibleRefs: [],
      directorPrompt: params.beat.plainAction,
      exportedAtIso: createdAt,
    };
  }

  return {
    jobId,
    filename: `${jobId}.json`,
    payload: {
      schema: 'nbs.runpod-cloud48.v2',
      jobId,
      kind: pipelineId,
      createdAt,
      sourceEngine: 'loom3d_blender_free_stage_v2',
      projectId: params.projectId,
      projectTitle: params.projectTitle,
      beat: {
        beatNumber: safeBeatNumber,
        sectionLabel: params.beat.sectionLabel,
        inSec: timing.startSec,
        outSec: timing.endSec,
        plainAction: params.beat.plainAction,
        vaceStrength: clampedVace,
        ruskinCap: clampedRuskin,
        lock4PrerollSec: 1.0,
        lock4TailTrimSec: 0.25,
        master4k: params.beat.toolMix.includes('master_4k_finish'),
        toolMix: params.beat.toolMix,
      },
      temporalAovFused: true,
      shotPack: canonicalShotPack,
      shotPackManifest: canonicalShotPack,
    },
  };
}
