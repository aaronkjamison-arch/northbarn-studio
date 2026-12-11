import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { encodeSmgWire, parseSmgWireStrict } from './src/engine/smgWire';
import { sanitizeGenome } from './src/engine/semanticGenome';
import { encodeSwgWire, parseSwgWireStrict } from './src/world/swgWire';
import { sanitizeWorldGenome } from './src/world/worldGenome';
import {
  encodeSpgWire,
  parseSpgWireStrict,
  sanitizeGameGenome,
} from './src/physics-engine/spgWire';
import {
  encodeEcsWire,
  parseEcsWireStrict,
  sanitizeEcsGenome,
} from './src/ecs-engine/ecsWire';
import type { WireValidationError } from './src/wire/wireCodecCore';
import { auditEcsWorldPlayability } from './src/ecs-engine/ecsSim';
import {
  LIVE_TOOL_SPECS,
  parseAgentToolPlan,
} from './src/agent/pairRuntime';
import {
  build48GbComfyWorkflow,
  compileShotPackTo48GbWorkflows,
  parseComfySystemStats,
  validateCloudGpuEndpoint,
  type CloudPipelineId,
  type VaceMotionPresetId,
} from './src/cloud-gpu/cloudGpuBridge';
import { MAX_CLOUD_GPU_ARTIFACT_BYTES } from './src/cloud-gpu/artifactDownload';
import {
  CloudGpuMediaUploadError,
  buildCollisionSafeControlVideoFilename,
  isSafeComfyUploadedFilename,
  parseControlVideoDataUrl,
  uploadMediaToComfyConcurrently,
} from './src/cloud-gpu/cloudGpuMediaUpload';
import {
  PinnedCloudGpuResponseTooLargeError,
  fetchPinnedCloudGpu,
  openPinnedCloudGpuStream,
  resolveSafeCloudGpuOriginWithLookup,
  type PinnedCloudGpuStreamResponse,
  type ResolvedCloudGpuTarget,
} from './src/cloud-gpu/pinnedCloudGpuClient';
import {
  RUNPOD_NOT_CONFIGURED_REASON,
  buildRunpodStatusReport,
  queryRunpodMyselfGraphql,
  resolveRunpodApiKeyAsync,
  scrubRunpodSecret,
} from './src/cloud-gpu/runpodStatus';
import {
  runContinuityCriticAudit,
  sanitizeBeatCards,
  type StoryThoughtItem,
  type ToolMixPillId,
  type VideoBeatCard,
} from './src/hub/studioHubPlanner';
import { evaluateFilmSceneContinuity } from './src/hub/northBarnStudioStore';
import { isSafeControlVideoFilename } from './src/hub/shotPackGuardrails';
import {
  normalizeShotPackToV3,
  type NorthBarnShotPackV3,
} from './src/hub/shotPackV3';
import {
  ContinuityImageRejectedError,
  RoomExtraValidationError,
  getSharedNorthBarnSqliteStore,
} from './src/hub/sqliteHubDb';
import {
  DomainValidationError,
  MAX_BEAT_NUMBER,
  VALID_BEAT_FX_PRESET_IDS,
  VALID_BLOCKING_FORMATION_IDS,
  VALID_CINEMA_RIG_MODES,
  VALID_FOCAL_LENGTH_MM,
  VALID_INDOOR_ROOM_IDS,
  VALID_STAGE_MODES,
  VALID_STORY_THOUGHT_DECISIONS,
  VALID_STORY_THOUGHT_KINDS,
  VALID_TOOL_MIX_PILL_IDS,
  parseActiveStage,
  parseBeatFxPresetId,
  parseBeatNumber,
  parseBlockingFormationId,
  parseCinemaRigMode,
  parseCloudGpuCardId,
  parseCloudGpuFolderType,
  parseCloudGpuFrameCount,
  parseCloudGpuSubfolder,
  parseCloudPipelineId,
  parseContinuityEntityKind,
  parseIndoorRoomId,
  parseJarvisCriticSceneOutput,
  parseMasterAspect,
  parseMemoryKind,
  parseOptionalSceneBeatNumber,
  parsePlanVideoBeatNumerics,
  parsePngDataUrl,
  parseSingleQueryParam,
  parseStageMode,
  parseStemEnvelopes,
  parseStoryThoughtDecision,
  parseStoryThoughtKind,
  parseStudioChatAttachments,
  parseStudioScope,
  parseSynthesisMode,
  parseTimelineBpm,
  parseTimelineDurationSec,
  parseToolMixPillId,
  parseVaceMotionPresetId,
  parseWorkspaceId,
} from './src/hub/studioValidators';
import {
  buildAiTimelineEditProposal,
  parseAiTimelineEditOps,
  parseTimelineScenesInput,
  type AiTimelineEditOp,
  type StemEnvelopeMap,
} from './src/hub/aiTimelineEditor';
import {
  CAPTION_ALLOWED_CONTENT_TYPES,
  FilmStitchError,
  MAX_CAPTION_UPLOAD_BYTES,
  inspectStitchedMasters,
  pipeMasterVideoStream,
  resolveStitchedMasterOrCaptionFilePath,
  saveMasterCaptionVtt,
  stitchFilmMasterMp4,
} from './src/hub/filmMasterStitcher';
import { randomBytes } from 'node:crypto';
import {
  LocalAiError,
  assertValidEcsWireOutput,
  assertValidSmgWireOutput,
  assertValidSpgWireOutput,
  assertValidSwgWireOutput,
  unloadOllamaModels,
} from './src/hub/localAiRouter';
import {
  CONTROL_VIDEO_ALLOWED_CONTENT_TYPES,
  inspectProjectAudioManifest,
  MediaValidationError,
  resolveControlVideoFilePath,
  resolveProjectAudioFilePath,
  resolveProjectMediaRootDir,
  resolveVaultImageFilePath,
  resolveVaultImageRootDir,
  saveUploadedControlVideo,
  saveUploadedProjectAudio,
  saveUploadedVaultImage,
} from './src/hub/projectMediaStore';
import {
  AgyCliError,
  getAgyCliStatus,
  runAgyJsonTurn,
  runAgyTextTurn,
  type AgyImageAttachmentInput,
} from './src/hub/agyCliRouter';
import {
  createApiAuthMiddleware,
  MissingApiAuthTokenError,
  registerApiAuthRoutes,
  resolveApiAuthConfig,
} from './src/hub/apiAuth';
import {
  createApiHostOriginMiddleware,
  resolveApiHostOriginConfig,
} from './src/hub/apiHostOrigin';
import {
  createPreVitePathGuardMiddleware,
  FrontendStartupGuardError,
  resolveFrontendServingMode,
} from './src/hub/viteSecurityGuard';
import {
  computeBackendDrift,
  createDiskGitShaResolver,
  resolveBootGitSha,
} from './src/hub/gitShaDrift';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const BOOT_GIT_SHA = resolveBootGitSha(__dirname);
const SERVER_STARTED_AT = new Date().toISOString();
const getDiskGitSha = createDiskGitShaResolver({
  cwd: __dirname,
  ttlMs: 5000,
});

function resolveDefaultAgyTurnModel(): string {
  return process.env.AGY_MODEL?.trim() || 'gemini-4-carbon-high';
}

function sendAiRouteError(
  res: express.Response,
  routeLabel: string,
  err: unknown
): void {
  if (err instanceof DomainValidationError) {
    res.status(err.statusCode).json(err.toHttpErrorBody());
    return;
  }
  const msg =
    err instanceof Error ? err.message : `${routeLabel} failed without fallback.`;
  const status =
    err instanceof AgyCliError || err instanceof LocalAiError
      ? err.statusCode
      : 500;
  console.error(`[Loom3D ${routeLabel} error]`, err);
  const body: { error: string; errors?: WireValidationError[] } = { error: msg };
  if (err instanceof LocalAiError && err.errors && err.errors.length > 0) {
    body.errors = err.errors;
  }
  res.status(status).json(body);
}

function getConfiguredComfyUrl(): string | undefined {
  const explicit = process.env.CLOUD_GPU_COMFY_URL?.trim();
  if (explicit) return explicit;
  const podId = process.env.RUNPOD_POD_ID?.trim();
  if (podId && /^[A-Za-z0-9_-]{4,64}$/.test(podId)) {
    return `https://${podId}-8188.proxy.runpod.net`;
  }
  return undefined;
}

const SMG_WIRE_SYSTEM_INSTRUCTION = `You are Loom3D's native AI 3D Morphogenesis Engine.
You DO NOT generate vertices, polygons, or verbose JSON. Instead, you synthesize 3D forms directly in SMG-Wire — an ultra-compact symbolic latent topology language designed for maximum creative freedom and minimal token burn (~130 tokens for an entire multi-part 3D sculpture).

EXACT SMG-WIRE GRAMMAR (output ONLY raw SMG-Wire lines, no markdown fences, no commentary):
Line 1 (header):
#Name|Category|lx,ly|One-sentence architectural/sculptural description
- lx in [-1,1] (-1 Organic to +1 Mechanical), ly in [-1,1] (-1 Monolithic to +1 Aerial)

Subsequent lines (6 to 12 parts, one part per line):
P:id|PartName|role|mirror|topo|blend|color,rough,metal,coat|node0;node1;node2;...

Field specs:
- role: core | limb | appendage | crest | armor | engine | sensor
- mirror: 1 for bilateral pairs (wings, legs, arms, optics, fins, horns, turbines — place nodes on +X side x>0) or 0 for midline parts (x=0)
- topo:
  - S = smooth organic SDF fusion
  - L = crisp parametric lofted quad skin
  - C = NEGATIVE BOOLEAN CARVE (subtracts this capsule volume cleanly out of any solid part it intersects — use C to carve hollow visors, eye sockets, cockpits, intake vents, and architectural arches!)
- blend: 0.05 to 0.24
- color,rough,metal,coat: 6-digit hex + floats (e.g. #cfd5de,.26,.78,.3)
- Each node separated by ';': x,y,z,radius,aspect,profileCode,sharpness,roll
  - Coordinates in meters: +Y is UP (ground y=0), +Z is FORWARD, +X is RIGHT. Total span ~1.6m to 3.0m.
  - profileCode: C=circle, O=oval, B=box, H=hex, A=airfoil, D=diamond, R=crescent
  - sharpness: 0..1 (optional), roll: radians (optional)

CREATIVE & STRUCTURAL EXCELLENCE:
1. Build 6 to 12 richly composed parts across primary silhouette, secondary wings/limbs/arches, crisp accent details, and 1-2 negative carve parts (topo=C) whenever hollow visors, eye sockets, arches, vents, or cockpits elevate the design.
2. When given a reference sketch or photo, faithfully trace its 3D silhouette, proportions, surface finishes, and negative space cutouts straight into SMG-Wire.
3. All solid secondary parts must physically anchor into the core (no disconnected floating blobs), and feet/legs/pedestals must reach near y=0.05 so the form grounds cleanly.
4. Vary material roughness by >= 0.25 between adjacent parts using refined architectural/industrial palettes.`;

const SWG_WIRE_SYSTEM_INSTRUCTION = `You are Loom3D's native AI 3D World Morphogenesis Engine for Video Games & Movies.
You DO NOT generate heightmaps, raw meshes, or verbose JSON. You synthesize complete playable & filmable 156m x 156m 3D worlds directly in SWG-Wire (~180 tokens total).

EXACT SWG-WIRE GRAMMAR (output ONLY raw SWG-Wire lines, no markdown fences, no commentary):
Line 1 (header, '|' separated):
#WorldName|Genre|lx,ly|One-sentence cinematic world pitch
- Genre: Fantasy | Sci-Fi | Volcanic | Oceanic | Arctic | Mythic
- lx in [-1,1] (-1 Wild to +1 Constructed), ly in [-1,1] (-1 Arid/Volcanic to +1 Lush/Aquatic)

Line 2 (Terrain tectonics, COMMA-separated):
T:seed,elevation,roughness,frequency,ridgeWeight,terraceSteps,basinDepth,waterLevel,erosionPasses,pathCarveStrength
- Example: T:402,22,0.52,0.021,0.55,2,0.36,2.4,2,0.35

Line 3 (Atmosphere & solar lighting, COMMA-separated):
A:timeOfDay,sunAzimuth,fogDensity,skyZenithHex,skyHorizonHex,fogHex,sunHex,waterHex,waterCode,moteHex
- timeOfDay: 0..24 (hours), sunAzimuth: 0..360 (deg), fogDensity: 0.002..0.015
- waterCode: OC | LV | IC | CL (OC=ocean, LV=lava, IC=glacier_ice, CL=cloud_sea)
- Example: A:16.5,50,0.006,#1d3557,#a8dadc,#bde0fe,#ffe5b4,#1d4e89,OC,#fff5dc

Line 4 (Biome palette, COMMA-separated):
B:lowlandHex,midlandHex,highlandHex,peakHex,floraPrimaryHex,floraAccentHex,floraCode,floraDensity,rockHex,landmarkPrimaryHex,landmarkAccentHex
- floraCode: PN | PM | CY | CR | AP (PN=pine, PM=palm, CY=cypress, CR=crystal, AP=ash_pine)
- floraDensity: 0.15..0.95
- Example: B:#b9ac90,#4d7049,#696f78,#e8eef3,#2a4d36,#3f6948,PN,0.68,#6d747e,#d2d5d9,#b48752

Lines 5..8 (2 to 4 Hero Landmarks, '|' separated):
L:id|LandmarkName|kindCode|x,z,scale,rotY
- kindCode: MA | CS | OD | AQ | OR | BT (MA=monolith_arch, CS=citadel_spire, OD=observatory_dome, AQ=aqueduct_span, OR=orbital_ring, BT=basalt_temple)
- x,z in [-42, 42], scale in [0.8, 1.9], rotY in [0, 6.28]
- Example: L:arch_1|Starlit Arch|MA|0,-16,1.3,0.4

Lines 9..10 (1 to 3 Living Auto-Rigged Actors, '|' separated):
E:id|archetypeId|motionMode|count,patrolRadius,altitudeOffset,scale
- archetypeId: mantis_automaton | valkyrie_vtol | alpine_stag | kestrel_walker | abyssal_manta | monolith_vessel
- motionMode: walk | flight | surge
- count: 1..3, patrolRadius: 12..38, altitudeOffset: 0 (walkers) or 8..18 (fliers), scale: 0.9..1.8`;

const SPG_WIRE_SYSTEM_INSTRUCTION = `You are Loom3D's native AI 3D Physics Game Engine Synthesizer.
You DO NOT write thousands of lines of Unity C# or Unreal Blueprints. You synthesize ANY playable 3D rigid-body physics game (ice hockey, rocket car soccer, mech sumo knockout, zero-G thruster heist, drift racing, bumper arenas) directly in SPG-Wire v2 (~140 tokens total).

EXACT SPG-WIRE v2 GRAMMAR (output ONLY raw SPG-Wire lines, no markdown fences, no commentary):
Line 1 (header):
#GameName|Genre|One-sentence gameplay pitch
Line 2 (Arena):
A:shape|surface|length|width|cornerR|wallH|goalOff|goalW|goalD|goalH|skyHex|accentHex
- shape: stadium_rink | walled_court | floating_platform | open_circuit
- surface: ice | turf | asphalt | lunar_regolith | neon_grid
- length: 34..64, width: 22..40, cornerR: 0..14, wallH: 0 (floating_platform) or 0.8..2.6
Line 3 (Physics World):
W:gravity|glideFric|latGrip|objDrag|wallRest|objRest
- gravity: 1.5..15, glideFric: 0.1..1.6, latGrip: 2.0..14, objDrag: 0.06..1.0, wallRest: 0.4..0.96, objRest: 0.2..0.9
Line 4 (Actor Chassis):
C:chassis|mass|maxSpd|accel|boostMult|turnRate|actionImp|quickImp|ramImp
- chassis: skater | rover | hovercraft | mech_striker
Line 5 (Ball/Puck/Orb):
B:kind|radius|mass|carry|lift
- kind: puck | ball | orb | none
Line 6 (Rules):
R:mode|teamSize|keepers(1/0)|matchSec|scoreTarget|aiSkill|aiAggr|tactic
- mode: goals | knockout | collect | checkpoints
- tactic: balanced_122 | aggressive_press | defensive_counter | chaos_brawl
Line 7-8 (Team Palettes):
H:abbr|TeamName|primaryHex|secondaryHex|accentHex
V:abbr|TeamName|primaryHex|secondaryHex|accentHex
Optional Lines 9+ (0 to 8 Interactive Arena Physics Props):
P:id|kind|x|z|radius|height|angle|strength
- kind: bumper | ramp | crate | spinner | boost_pad`;

const ECS_WIRE_SYSTEM_INSTRUCTION = `You are Loom3D's Universal AI-Native 3D Entity-Component-System (ECS) & Behavior Graph Synthesizer.
Instead of fitting prompts into fixed templates, you compose ANY 3D video game genre (6DoF Space Dogfighter, 3D Sky-Island Platformer, Twin-Stick Mech Dungeon Crawler, Canyon Hover-Skimmer Racer, Tower Defense Skirmish, Zero-G Combat) from pure ECS archetypes, spatial spawners, and WHEN -> DO behavior graph rules in ECS-Wire v1 (~190 tokens total).

EXACT ECS-WIRE v1 GRAMMAR (output ONLY raw ECS-Wire lines, no markdown fences, no commentary):
Line 1 (Header):
#GameTitle|GenreLabel|One-sentence gameplay pitch|ControlsHint
Line 2 (3D World & Camera):
W:spaceType|gravity|boundX,boundY,boundZ|cameraRig|winRule|winTarget|timeLimitSec|skyHex,groundHex,accentHex
- spaceType: void_space | ground_plane | sky_islands | dungeon_grid | canyon_corridor
- gravity: 0 (void_space) or 10..22 (platformers/dungeons/canyons)
- cameraRig: flight_6dof | chase_3d | side_platform | top_tactical
- winRule: score_target | reach_goal | clear_hostiles | survive_timer

Lines 3+ (4 to 8 Entity Archetypes — MUST include 1 team=player archetype, plus projectiles if weapons fire):
A:id|Name|team|silhouette|body|radius,height,mass,drag,rest,grav(1/0)|ctrl,speed,jumpBoost|aiBrain|weapon,projId,cd|hp|primHex,accHex
- team: player | ally | enemy | neutral | pickup | hazard | goal | projectile
- silhouette: starfighter | platform_hero | mech_walker | hover_racer | drone_orbiter | turret_tower | asteroid_rock | floating_pad | wall_pillar | crystal_shard | warp_gate | plasma_bolt
- body: dynamic | kinematic | static | trigger
- ctrl (player only, 'none' for others): flight_3d | platformer_jump | top_twin_stick | hover_thrust | none
- aiBrain (enemies): none | chaser | orbiter_kiter | patrol_sweeper | turret_sniper | homing_seeker
- weapon: none | rapid_blaster | heavy_cannon | spread_pulse | dash_strike

Spawner Lines (4 to 6 Spatial / Wave Spawners — spawn player with pattern=origin):
S:id|archetypeId|pattern|count|spreadRadius|baseY|respawnSec
- pattern: origin | ring | asteroid_field | staircase_islands | dungeon_rooms | canyon_course | summit_goal | perimeter_turrets
- Keep enemy spreadRadius >= 16 so the player spawn is clear and fair for the opening 3 seconds!

Behavior Graph Rule Lines (4 to 8 WHEN -> DO Rules):
G:id|trigger|subjectTag|targetTag|effect|amount|spawnArchetypeId
- trigger: ON_COLLIDE | ON_DESTROY | ON_TIMER | ON_LOW_HP
- subjectTag / targetTag: team tag (player, enemy, projectile, pickup, hazard, goal, neutral), specific archetypeId, or any
- effect: DAMAGE | SCORE | HEAL | BOUNCE_IMPULSE | DESTROY_SUBJECT | DESTROY_TARGET | SPAWN_BURST | WIN_MATCH
- spawnArchetypeId: archetypeId to drop on effect (e.g. pickup drop on ON_DESTROY enemy) or none`;

class CloudGpuInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudGpuInputError';
  }
}

function isUpstreamTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    name?: string;
    code?: string;
    message?: string;
    cause?: unknown;
  };
  if (
    e.name === 'TimeoutError' ||
    e.name === 'AbortError' ||
    e.code === 'ETIMEDOUT' ||
    e.code === 'UND_ERR_CONNECT_TIMEOUT' ||
    e.code === 'UND_ERR_HEADERS_TIMEOUT' ||
    e.code === 'UND_ERR_BODY_TIMEOUT'
  ) {
    return true;
  }
  if (typeof e.message === 'string' && /\btimed out\b|\btimeout\b/i.test(e.message)) {
    return true;
  }
  return e.cause ? isUpstreamTimeoutError(e.cause) : false;
}

function sendCloudGpuRouteError(
  res: express.Response,
  err: unknown,
  fallbackMessage: string
): void {
  if (res.headersSent) return;
  if (err instanceof DomainValidationError) {
    res.status(err.statusCode).json(err.toHttpErrorBody());
    return;
  }
  if (err instanceof CloudGpuInputError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof CloudGpuMediaUploadError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof PinnedCloudGpuResponseTooLargeError) {
    res.status(413).json({
      error: 'Output artifact exceeds 120 MB proxy limit.',
    });
    return;
  }
  const msg =
    err instanceof Error && err.message ? err.message : fallbackMessage;
  const status = isUpstreamTimeoutError(err) ? 504 : 502;
  res.status(status).json({ error: msg });
}

async function resolveSafeCloudGpuOrigin(
  rawUrl?: unknown
): Promise<ResolvedCloudGpuTarget> {
  const configuredEnvUrl = getConfiguredComfyUrl();
  const input = typeof rawUrl === 'string' ? rawUrl : '';
  const check = validateCloudGpuEndpoint(input, configuredEnvUrl);
  if (!check.ok || !check.normalizedOrigin || !check.hostname) {
    throw new CloudGpuInputError(
      check.error || 'Invalid Cloud GPU endpoint URL.'
    );
  }
  try {
    return await resolveSafeCloudGpuOriginWithLookup(rawUrl, configuredEnvUrl);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('blocked private or local network')) {
      throw new CloudGpuInputError(msg);
    }
    throw err;
  }
}

function buildCloudGpuHeaders(
  targetOrigin: string,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const explicitCloudToken = process.env.CLOUD_GPU_AUTH_TOKEN?.trim();
  const samePodProxyFallbackToken =
    targetOrigin === 'http://127.0.0.1:8188'
      ? process.env.NORTHBARN_API_TOKEN?.trim()
      : '';
  const token = explicitCloudToken || samePodProxyFallbackToken;
  const rawConfiguredUrl = getConfiguredComfyUrl();
  if (token && rawConfiguredUrl) {
    const configured = validateCloudGpuEndpoint(rawConfiguredUrl, rawConfiguredUrl);
    if (configured.ok && configured.normalizedOrigin === targetOrigin) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  return headers;
}

/**
 * Resolves the Runpod API key strictly on the server from RUNPOD_API_KEY,
 * Loom3D-48GB (including ancestor /proc environ when /bin/sh strips hyphenated names),
 * or ~/.runpod/config.toml. Never logged or exposed. Lookup lives in
 * src/cloud-gpu/runpodStatus.ts so it can be unit-tested with injected env/home.
 */
async function readRunpodApiKey(): Promise<string | null> {
  return resolveRunpodApiKeyAsync({
    env: process.env,
    ppid: process.ppid,
    homeDir: os.homedir(),
    joinPath: path.join,
    readTextFile: (p) => fsPromises.readFile(p, 'utf8'),
  });
}

interface ExtractedComfyArtifact {
  filename: string;
  subfolder: string;
  folderType: 'output' | 'temp';
  mediaKind: 'glb' | 'video' | 'image';
}

function extractComfyHistoryArtifacts(
  historyEntry: Record<string, unknown>
): ExtractedComfyArtifact[] {
  const outputs =
    historyEntry.outputs && typeof historyEntry.outputs === 'object'
      ? (historyEntry.outputs as Record<string, unknown>)
      : {};
  const found: ExtractedComfyArtifact[] = [];

  for (const nodeOut of Object.values(outputs)) {
    if (!nodeOut || typeof nodeOut !== 'object') continue;
    const rec = nodeOut as Record<string, unknown>;
    for (const bucketKey of ['3d', 'mesh', 'glb', 'videos', 'gifs', 'images']) {
      const arr = rec[bucketKey];
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const f = item as Record<string, unknown>;
        const filename = typeof f.filename === 'string' ? path.basename(f.filename) : '';
        if (!filename || !/^[a-zA-Z0-9._-]{1,140}$/.test(filename)) continue;
        const rawSub = typeof f.subfolder === 'string' ? f.subfolder.replace(/\\/g, '/') : '';
        const subfolder =
          !rawSub.includes('..') && /^[a-zA-Z0-9/_-]{0,80}$/.test(rawSub) ? rawSub : '';
        const folderType: 'output' | 'temp' = f.type === 'temp' ? 'temp' : 'output';
        const lower = filename.toLowerCase();
        const mediaKind: ExtractedComfyArtifact['mediaKind'] = lower.endsWith('.glb')
          ? 'glb'
          : lower.endsWith('.mp4') || lower.endsWith('.webm')
            ? 'video'
            : 'image';
        found.push({ filename, subfolder, folderType, mediaKind });
      }
    }
  }
  return found;
}

async function startServer() {
  let authConfig;
  try {
    authConfig = resolveApiAuthConfig(process.env);
  } catch (err: unknown) {
    if (err instanceof MissingApiAuthTokenError) {
      console.error(`[NorthBarn Auth] ${err.message}`);
      process.exit(1);
    }
    throw err;
  }

  const distPath = process.env.NORTHBARN_DIST_DIR?.trim()
    ? path.resolve(process.env.NORTHBARN_DIST_DIR.trim())
    : path.resolve(__dirname, 'dist');
  let frontendServing;
  try {
    frontendServing = resolveFrontendServingMode({
      env: process.env,
      argv: process.argv,
      authConfig,
      distDir: distPath,
    });
  } catch (err: unknown) {
    if (err instanceof FrontendStartupGuardError) {
      console.error(`[NorthBarn Startup] ${err.message}`);
      process.exit(1);
    }
    throw err;
  }
  if (frontendServing.isProduction && !process.env.NODE_ENV) {
    process.env.NODE_ENV = 'production';
  }

  const hostOriginConfig = resolveApiHostOriginConfig(process.env, PORT);

  const app = express();
  app.use('/api', createApiHostOriginMiddleware(hostOriginConfig));
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', createApiAuthMiddleware(authConfig));
  registerApiAuthRoutes(app, authConfig);

  app.get('/api/ai/status', async (_req, res) => {
    try {
      const status = await getAgyCliStatus();
      res.status(status.reachable ? 200 : 503).json({ engine: 'agy', ...status });
    } catch (err: unknown) {
      sendAiRouteError(res, 'GET /api/ai/status', err);
    }
  });

  app.post('/api/ai/unload', async (_req, res) => {
    try {
      const result = await unloadOllamaModels();
      res.json({ ok: true, ...result });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/ai/unload', err);
    }
  });

  app.post('/api/synthesize', async (req, res) => {
    try {
      const {
        prompt = '',
        mode,
        currentGenome,
        referenceImage,
      } = req.body ?? {};
      const validMode = parseSynthesisMode(mode, 'mode', {
        defaultValue: 'generate',
      });
      const trimmedPrompt =
        typeof prompt === 'string' ? prompt.trim().slice(0, 600) : '';
      const hasImage =
        referenceImage &&
        typeof referenceImage.data === 'string' &&
        referenceImage.data.length > 32 &&
        typeof referenceImage.mimeType === 'string' &&
        referenceImage.mimeType.startsWith('image/');

      if (!trimmedPrompt && !hasImage) {
        res.status(400).json({
          error:
            'Describe a 3D form or attach a reference sketch/photo to trace into SMG-Wire.',
        });
        return;
      }

      let userText: string;
      let images: AgyImageAttachmentInput[] | undefined;

      if (hasImage) {
        const guidance = trimmedPrompt
          ? `Additional artist direction: "${trimmedPrompt}".`
          : 'Trace the silhouette, proportions, materials, and any hollow cutouts faithfully.';
        const mutateContext =
          validMode === 'mutate' && currentGenome
            ? `\n\nEvolve from this existing SMG-Wire:\n${encodeSmgWire(sanitizeGenome(currentGenome))}`
            : '';
        userText = `Trace this reference sketch/photo directly into a complete, multi-part, structurally grounded 3D sculpture in SMG-Wire (using topo=C negative carve parts for any hollow visors, eye sockets, arches, vents, or cockpits). ${guidance}${mutateContext}\nOutput ONLY valid SMG-Wire lines.`;
        images = [
          { mimeType: referenceImage.mimeType, base64Data: referenceImage.data },
        ];
      } else {
        userText =
          validMode === 'mutate' && currentGenome
            ? `Evolve this SMG-Wire 3D sculpture according to the instruction: "${trimmedPrompt}".
Preserve coherent structure while boldly transforming geometry, adding/re-sculpting parts, negative carve cuts (topo=C), cross-sections, or materials. Output ONLY valid SMG-Wire lines.

Current SMG-Wire:
${encodeSmgWire(sanitizeGenome(currentGenome))}`
            : `Synthesize a breathtaking, experimental, structurally coherent 3D sculpture in SMG-Wire for: "${trimmedPrompt}". Use topo=C negative carve parts where hollow cutouts (visors, vents, arches, cockpits, eye sockets) enrich the silhouette. Output ONLY valid SMG-Wire lines.`;
      }

      const aiRes = await runAgyTextTurn({
        model: resolveDefaultAgyTurnModel(),
        systemInstruction: SMG_WIRE_SYSTEM_INSTRUCTION,
        userText,
        images,
      });

      const validWire = assertValidSmgWireOutput(aiRes.text);
      const fallbackTitle = trimmedPrompt
        ? trimmedPrompt.slice(0, 38)
        : 'Traced Reference Form';
      const parsed = parseSmgWireStrict(validWire, fallbackTitle);
      if (!parsed.ok) {
        throw new LocalAiError(
          422,
          'Synthesized SMG-Wire failed strict validation. Stopped without fallback.',
          parsed.errors
        );
      }
      const genome = parsed.genome;

      res.json({
        genome,
        wire: encodeSmgWire(genome),
        model: aiRes.model,
        latencyMs: aiRes.latencyMs,
        outputTokens: aiRes.outputTokens,
      });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/synthesize', err);
    }
  });

  app.post('/api/synthesize-world', async (req, res) => {
    try {
      const { prompt, mode, currentWorld } = req.body ?? {};
      const validMode = parseSynthesisMode(mode, 'mode', {
        defaultValue: 'generate',
      });
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({
          error: 'Describe the 3D game or film world you want to synthesize.',
        });
        return;
      }

      const trimmedPrompt = prompt.trim().slice(0, 600);
      const userContent =
        validMode === 'mutate' && currentWorld
          ? `Transform this SWG-Wire 3D world according to the director's instruction: "${trimmedPrompt}".
Preserve playability while boldly evolving terrain, lighting, atmosphere, biome palette, landmarks, or living actors. Output ONLY valid SWG-Wire lines.

Current SWG-Wire:
${encodeSwgWire(sanitizeWorldGenome(currentWorld))}`
          : `Synthesize an atmospheric, playable, film-ready 3D world in SWG-Wire for: "${trimmedPrompt}". Output ONLY valid SWG-Wire lines.`;

      const aiRes = await runAgyTextTurn({
        model: resolveDefaultAgyTurnModel(),
        systemInstruction: SWG_WIRE_SYSTEM_INSTRUCTION,
        userText: userContent,
      });

      const validWire = assertValidSwgWireOutput(aiRes.text);
      const parsed = parseSwgWireStrict(validWire, trimmedPrompt.slice(0, 42));
      if (!parsed.ok) {
        throw new LocalAiError(
          422,
          'Synthesized SWG-Wire failed strict validation. Stopped without fallback.',
          parsed.errors
        );
      }
      const world = parsed.genome;

      res.json({
        world,
        wire: encodeSwgWire(world),
        model: aiRes.model,
        latencyMs: aiRes.latencyMs,
        outputTokens: aiRes.outputTokens,
      });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/synthesize-world', err);
    }
  });

  app.post('/api/synthesize-game', async (req, res) => {
    try {
      const { prompt, mode, currentGame } = req.body ?? {};
      const validMode = parseSynthesisMode(mode, 'mode', {
        defaultValue: 'generate',
      });
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({
          error: 'Describe the 3D physics game you want to synthesize.',
        });
        return;
      }

      const trimmedPrompt = prompt.trim().slice(0, 600);
      const userContent =
        validMode === 'mutate' && currentGame
          ? `Evolve this SPG-Wire v2 3D physics game according to the designer's instruction: "${trimmedPrompt}".
Preserve crisp playability while boldly modifying physics laws, arena topology, props, chassis, or rules. Output ONLY valid SPG-Wire v2 lines.

Current SPG-Wire:
${encodeSpgWire(sanitizeGameGenome(currentGame))}`
          : `Synthesize a thrilling, well-balanced, playable 3D physics game in SPG-Wire v2 for: "${trimmedPrompt}". Output ONLY valid SPG-Wire v2 lines.`;

      const aiRes = await runAgyTextTurn({
        model: resolveDefaultAgyTurnModel(),
        systemInstruction: SPG_WIRE_SYSTEM_INSTRUCTION,
        userText: userContent,
      });

      const validWire = assertValidSpgWireOutput(aiRes.text);
      const parsed = parseSpgWireStrict(validWire, trimmedPrompt.slice(0, 42));
      if (!parsed.ok) {
        throw new LocalAiError(
          422,
          'Synthesized SPG-Wire failed strict validation. Stopped without fallback.',
          parsed.errors
        );
      }
      const game = parsed.genome;

      res.json({
        game,
        wire: encodeSpgWire(game),
        model: aiRes.model,
        latencyMs: aiRes.latencyMs,
        outputTokens: aiRes.outputTokens,
      });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/synthesize-game', err);
    }
  });

  app.post('/api/synthesize-ecs', async (req, res) => {
    try {
      const { prompt, mode, currentEcs } = req.body ?? {};
      const validMode = parseSynthesisMode(mode, 'mode', {
        defaultValue: 'generate',
      });
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({
          error: 'Describe any 3D game genre, mechanics, or rule graph to synthesize.',
        });
        return;
      }

      const trimmedPrompt = prompt.trim().slice(0, 650);
      const userContent =
        validMode === 'mutate' && currentEcs
          ? `Evolve this ECS-Wire v1 3D game & behavior rule graph according to the director's instruction: "${trimmedPrompt}".
Keep player spawn safe for the opening 3 seconds while boldly transforming archetypes, controllers, AI brains, spawners, or WHEN -> DO rules. Output ONLY valid ECS-Wire v1 lines.

Current ECS-Wire:
${encodeEcsWire(sanitizeEcsGenome(currentEcs))}`
          : `Synthesize a complete, playable, multi-archetype 3D video game & WHEN -> DO behavior rule graph in ECS-Wire v1 for: "${trimmedPrompt}".
Choose the best matching spaceType, cameraRig, player controller, >=2 distinct enemy AI brains (or platforming hazards + summit goal), and coherent scoring/win rules. Output ONLY valid ECS-Wire v1 lines.`;

      const aiRes = await runAgyTextTurn({
        model: resolveDefaultAgyTurnModel(),
        systemInstruction: ECS_WIRE_SYSTEM_INSTRUCTION,
        userText: userContent,
      });

      const validWire = assertValidEcsWireOutput(aiRes.text);
      const parsed = parseEcsWireStrict(validWire, trimmedPrompt.slice(0, 42));
      if (!parsed.ok) {
        throw new LocalAiError(
          422,
          'Synthesized ECS-Wire failed strict validation. Stopped without fallback.',
          parsed.errors
        );
      }
      const ecsGenome = parsed.genome;
      const audit = auditEcsWorldPlayability(ecsGenome);
      if (audit.status !== 'PASS') {
        res.status(422).json({
          error: `Synthesized ECS game failed 3-second playability audit: ${audit.notes.join('; ') || 'unplayable state'}. Stopped without fallback.`,
          audit,
        });
        return;
      }

      res.json({
        ecsGenome,
        wire: encodeEcsWire(ecsGenome),
        audit,
        model: aiRes.model,
        latencyMs: aiRes.latencyMs,
        outputTokens: aiRes.outputTokens,
      });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/synthesize-ecs', err);
    }
  });

  app.post('/api/agent-drive', async (req, res) => {
    try {
      const {
        prompt = '',
        activeWorkspace,
        groundTruthPacket = null,
      } = req.body ?? {};
      const validWorkspace = parseWorkspaceId(
        activeWorkspace,
        'activeWorkspace',
        { defaultValue: 'engine' }
      );
      const trimmedPrompt =
        typeof prompt === 'string' ? prompt.trim().slice(0, 500) : '';

      if (!trimmedPrompt) {
        res.status(400).json({ error: 'Enter a director instruction to drive live tools.' });
        return;
      }

      const toolCatalog = LIVE_TOOL_SPECS.map(
        (t) => `- ${t.name} (${t.workspace}): ${t.summary}`
      ).join('\n');

      const systemInstruction = `You are Loom3D's Live Paired Studio Driver.
Operate strictly inside these typed tools (hard runtime cages clamp parameters and reject incomplete plans):
${toolCatalog}

Tool arguments:
- set_workspace: { "workspace": "engine" | "asset" | "world" }
- load_ecs_cartridge: { "cartridgeId": "nebula_viper_6dof" | "skyspire_ruins" | "iron_crypt_tactics" | "canyon_hover_raid" }
- set_age_tier: { "tierId": "u8" | "u11" | "u14" | "u18" }
- select_hbhl_play: { "playId": "royal_road_one_timer" | "d_to_d_wheel_breakout" | "low_corner_cycle" | "high_slot_screen", "mirrorY": boolean }
- select_hbhl_club: { "clubAbbr": "BSM" | "VBC" | "NWT" | "RLC" | "GHT" | "SKW" | "PNH" | "MTP" }
- capture_sim_burst: { "seconds": 4..8 }
- fork_12_futures: {}
- adopt_best_future: {}
- train_fair_play_ai: { "generations": 2..6 }
- stage_sculpt_in_cinema: {}
- set_cinema_stage_and_cast: { "mode": "indoor_room" | "outdoor_world", "roomId": "recording_loft" | "obsidian_soundstage" | "cathedral_hall" | "barn_workshop", "formationId": "solo_center" | "duet_conversation" | "band_triangle" | "dramatic_diagonal" }
- set_cinema_beat_fx: { "preset": "off" | "rain_streaks" | "starlight_motes" | "aurora_ribbons" | "reflection_ripple" | "beat_bloom", "bpm": 60..180, "intensity": 0.15..0.84 }
- set_cinema_rig: { "rigMode": "orbit" | "crane" | "dolly" | "canyon", "playing": true }
- build_wan22_shot_pack: { "openCloudDrawer": boolean }

Return ONLY JSON: { "steps": [ { "tool": "<tool_name>", "args": { ... }, "reason": "<short reason>" } ] }`;

      const groundTruthStr = groundTruthPacket
        ? `\nLive Ground-Truth Bus:\n${JSON.stringify(groundTruthPacket).slice(0, 900)}`
        : '';

      const agentDriveSchema = {
        type: 'object',
        properties: {
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tool: {
                  type: 'string',
                  enum: LIVE_TOOL_SPECS.map((t) => t.name),
                },
                args: { type: 'object' },
                reason: { type: 'string' },
              },
              required: ['tool', 'args', 'reason'],
            },
          },
        },
        required: ['steps'],
      };

      const aiRes = await runAgyJsonTurn<{ steps?: unknown[] }>({
        model: resolveDefaultAgyTurnModel(),
        systemInstruction,
        userText: `Active workspace: ${validWorkspace}\nDirector command: "${trimmedPrompt}"${groundTruthStr}\nReturn ONLY the JSON tool plan.`,
        jsonSchema: agentDriveSchema,
      });

      const rawPlanText = aiRes.rawText || JSON.stringify(aiRes.data);
      let steps;
      try {
        steps = parseAgentToolPlan(rawPlanText);
      } catch (parseErr: unknown) {
        if (parseErr instanceof DomainValidationError) {
          res.status(422).json({
            error: parseErr.message,
            field: parseErr.field,
          });
          return;
        }
        throw parseErr;
      }
      if (steps.length === 0) {
        res.status(422).json({
          error:
            'Antigravity CLI emitted 0 valid studio tool calls for that prompt. Stopped without fallback.',
        });
        return;
      }

      res.json({
        steps,
        rawText: rawPlanText,
        source: 'agy',
        model: aiRes.model,
        latencyMs: aiRes.latencyMs,
        promptTokens: aiRes.promptTokens,
        outputTokens: aiRes.outputTokens,
        cachedTokens: aiRes.cachedTokens,
      });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/agent-drive', err);
    }
  });

  // =========================================================================
  // 48 GB CLOUD GPU CONNECTOR (RunPod / Vast.ai Headless ComfyUI Bridge)
  // =========================================================================
  app.get('/api/cloud-gpu/config', async (_req, res) => {
    const configuredUrl = getConfiguredComfyUrl();
    const envCheck = validateCloudGpuEndpoint('', configuredUrl);
    const hasRunpodApiKey = Boolean(await readRunpodApiKey());
    res.json({
      defaultEndpointUrl: envCheck.ok ? envCheck.normalizedOrigin : null,
      ...(configuredUrl && !envCheck.ok && envCheck.error
        ? { defaultEndpointError: envCheck.error }
        : {}),
      hasServerAuthToken: Boolean(process.env.CLOUD_GPU_AUTH_TOKEN?.trim()),
      hasRunpodApiKey,
      hasHfToken: Boolean(process.env.HF_TOKEN?.trim()),
    });
  });

  // Read-only pod discovery. States: not_configured (503) / unreachable (502) / connected (200).
  app.get('/api/runpod/pods', async (_req, res) => {
    const apiKey = await readRunpodApiKey();
    if (!apiKey) {
      res.status(503).json({
        state: 'not_configured',
        reason: RUNPOD_NOT_CONFIGURED_REASON,
        error: RUNPOD_NOT_CONFIGURED_REASON,
      });
      return;
    }

    try {
      const snapshot = await queryRunpodMyselfGraphql(apiKey, 10000);
      const runningPodsCount = snapshot.pods.filter(
        (p) => p.desiredStatus === 'RUNNING'
      ).length;
      res.json({
        state: 'connected',
        reason: `RunPod account reached · ${snapshot.pods.length} pod(s), ${runningPodsCount} running · ${snapshot.endpoints.length} serverless endpoint(s).`,
        pods: snapshot.pods,
        accountVerified: snapshot.accountVerified,
        clientBalance: snapshot.clientBalance,
        serverlessEndpointsCount: snapshot.endpoints.length,
      });
    } catch (err: unknown) {
      const raw =
        err instanceof Error ? err.message : 'Unable to query RunPod pods.';
      const reason = `RunPod API key found, but RunPod could not be reached: ${scrubRunpodSecret(raw, apiKey)}`;
      res.status(502).json({ state: 'unreachable', reason, error: reason });
    }
  });

  app.post('/api/cloud-gpu/probe', async (req, res) => {
    try {
      const target = await resolveSafeCloudGpuOrigin(req.body?.endpointUrl);
      const origin = target.normalizedOrigin;
      const t0 = Date.now();

      const [statsResult, queueResult] = await Promise.allSettled([
        fetchPinnedCloudGpu(target, '/system_stats', {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          timeoutMs: 8000,
        }),
        fetchPinnedCloudGpu(target, '/queue', {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          timeoutMs: 8000,
        }),
      ]);

      if (statsResult.status === 'rejected') {
        throw statsResult.reason;
      }
      const statsRes = statsResult.value;

      if (!statsRes.ok) {
        res.status(502).json({
          error: `Pod responded with HTTP ${statsRes.status} on /system_stats. Confirm ComfyUI is running on port 8188.`,
        });
        return;
      }

      const statsJson = await statsRes.json();
      let queueJson: unknown = undefined;
      let warning: string | undefined;
      if (queueResult.status === 'rejected') {
        const qMsg =
          queueResult.reason instanceof Error
            ? queueResult.reason.message
            : 'network error';
        warning = `ComfyUI /queue check failed (${qMsg}); queue depth could not be verified.`;
      } else if (!queueResult.value.ok) {
        warning = `ComfyUI /queue returned HTTP ${queueResult.value.status}; queue depth could not be verified.`;
      } else {
        try {
          queueJson = await queueResult.value.json();
        } catch {
          warning =
            'ComfyUI /queue returned non-JSON payload; queue depth could not be verified.';
        }
      }
      const telemetry = parseComfySystemStats(statsJson, queueJson);

      res.json({
        normalizedOrigin: origin,
        latencyMs: Date.now() - t0,
        telemetry,
        ...(warning ? { warning } : {}),
      });
    } catch (err: unknown) {
      sendCloudGpuRouteError(res, err, 'Unable to reach 48 GB Cloud GPU pod.');
    }
  });

  app.post('/api/cloud-gpu/free-vram', async (req, res) => {
    try {
      const target = await resolveSafeCloudGpuOrigin(req.body?.endpointUrl);
      const origin = target.normalizedOrigin;
      const freeRes = await fetchPinnedCloudGpu(target, '/free', {
        method: 'POST',
        headers: buildCloudGpuHeaders(origin, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ unload_models: true, free_memory: true }),
        timeoutMs: 8000,
      });

      if (!freeRes.ok) {
        res.status(502).json({
          error: `ComfyUI /free returned HTTP ${freeRes.status}.`,
        });
        return;
      }

      let telemetry: ReturnType<typeof parseComfySystemStats> | null = null;
      let warning: string | undefined;
      try {
        const statsRes = await fetchPinnedCloudGpu(target, '/system_stats', {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          timeoutMs: 8000,
        });
        if (!statsRes.ok) {
          warning = `VRAM freed, but ComfyUI /system_stats returned HTTP ${statsRes.status}; telemetry could not be verified.`;
        } else {
          let statsJson: unknown = null;
          try {
            statsJson = await statsRes.json();
          } catch {
            statsJson = null;
          }
          if (
            !statsJson ||
            typeof statsJson !== 'object' ||
            Array.isArray(statsJson)
          ) {
            warning =
              'VRAM freed, but ComfyUI /system_stats returned non-JSON telemetry; VRAM could not be verified.';
          } else {
            telemetry = parseComfySystemStats(statsJson);
            if (!telemetry.connected) {
              warning = telemetry.tierSummary;
            }
          }
        }
      } catch (statsErr: unknown) {
        warning = `VRAM freed, but follow-up /system_stats check failed: ${
          statsErr instanceof Error ? statsErr.message : 'network error'
        }`;
      }

      const verified = Boolean(telemetry?.connected) && !warning;
      res.json({
        ok: verified,
        telemetry,
        ...(warning ? { warning } : {}),
      });
    } catch (err: unknown) {
      sendCloudGpuRouteError(
        res,
        err,
        'Failed to release cached VRAM on pod.'
      );
    }
  });

  app.post('/api/cloud-gpu/submit', async (req, res) => {
    try {
      const {
        endpointUrl,
        pipelineId,
        cardId,
        prompt = '',
        vacePresetId,
        enableTorchCompile = false,
        frameCount,
        slug = 'northbarn_shot',
        frameDataUrl,
        controlVideoDataUrl,
        controlVideoFilename,
        uploadedImageName: rawUploadedImageName,
        uploadedControlVideoName: rawUploadedControlVideoName,
        shotPack,
      } = req.body ?? {};

      let preUploadedImageName: string | undefined;
      if (rawUploadedImageName !== undefined) {
        if (!isSafeComfyUploadedFilename(rawUploadedImageName)) {
          res.status(400).json({
            error:
              'uploadedImageName must match /^[a-zA-Z0-9._-]{1,140}$/ with no ".." or ".".',
            field: 'uploadedImageName',
          });
          return;
        }
        preUploadedImageName = rawUploadedImageName;
      }

      let preUploadedControlVideoName: string | undefined;
      if (rawUploadedControlVideoName !== undefined) {
        if (
          !isSafeComfyUploadedFilename(rawUploadedControlVideoName) ||
          !isSafeControlVideoFilename(rawUploadedControlVideoName)
        ) {
          res.status(400).json({
            error:
              'uploadedControlVideoName must match /^[a-zA-Z0-9._-]{1,140}$/ and be a flat safe basename with no "..", "/", or "\\".',
            field: 'uploadedControlVideoName',
          });
          return;
        }
        preUploadedControlVideoName = rawUploadedControlVideoName;
      }

      let canonicalShotPack: NorthBarnShotPackV3 | null = null;
      if (shotPack !== undefined && shotPack !== null) {
        const norm = normalizeShotPackToV3(shotPack);
        if (!norm.valid || !norm.shotPack) {
          res.status(400).json({
            error: `Invalid shotPack payload (${norm.sourceSchema}): ${norm.violations
              .map((v) => `${v.field}: ${v.message}`)
              .join('; ')}`,
            violations: norm.violations,
          });
          return;
        }
        canonicalShotPack = norm.shotPack;
      }

      const rawEffectivePipelineId =
        pipelineId !== undefined ? pipelineId : canonicalShotPack?.pipelineId;
      const effectivePipelineId: CloudPipelineId = parseCloudPipelineId(
        rawEffectivePipelineId,
        'pipelineId'
      );
      if (
        canonicalShotPack &&
        (effectivePipelineId === 'wan22_vace_48gb' ||
          effectivePipelineId === 'wan22_s2v_48gb')
      ) {
        const mergedNorm = normalizeShotPackToV3({
          ...canonicalShotPack,
          pipelineId: effectivePipelineId,
        });
        if (!mergedNorm.valid || !mergedNorm.shotPack) {
          res.status(400).json({
            error: `Invalid shotPack payload (${mergedNorm.sourceSchema}): ${mergedNorm.violations
              .map((v) => `${v.field}: ${v.message}`)
              .join('; ')}`,
            violations: mergedNorm.violations,
          });
          return;
        }
        canonicalShotPack = mergedNorm.shotPack;
      }
      const validVacePresetId: VaceMotionPresetId = parseVaceMotionPresetId(
        vacePresetId,
        'vacePresetId',
        { defaultValue: 'balanced_stage' }
      );
      if (cardId !== undefined) {
        parseCloudGpuCardId(cardId, 'cardId');
      }
      const validFrameCount = parseCloudGpuFrameCount(frameCount, 'frameCount', {
        defaultValue: 81,
        pipelineId: effectivePipelineId,
      });

      let decodedFramePng: Buffer | null = null;
      const shotPackStartImage = canonicalShotPack?.vace3DAnchors.start_image;
      if (!preUploadedImageName) {
        if (frameDataUrl !== undefined) {
          decodedFramePng = parsePngDataUrl(frameDataUrl, 'frameDataUrl');
        } else if (
          shotPackStartImage !== undefined &&
          shotPackStartImage !== null
        ) {
          decodedFramePng = parsePngDataUrl(
            shotPackStartImage,
            'shotPack.vace3DAnchors.start_image'
          );
        }
      }

      const requiresGuideFrame = effectivePipelineId !== 'seedvr2_4k_48gb';
      if (requiresGuideFrame && !decodedFramePng && !preUploadedImageName) {
        res.status(400).json({
          error: `Pipeline "${effectivePipelineId}" requires a guide frame PNG via frameDataUrl, uploadedImageName, or shotPack.vace3DAnchors.start_image.`,
          field: 'frameDataUrl',
        });
        return;
      }

      if (
        controlVideoFilename !== undefined &&
        controlVideoFilename !== null &&
        controlVideoFilename !== '' &&
        !isSafeControlVideoFilename(controlVideoFilename)
      ) {
        res.status(400).json({
          error:
            'controlVideoFilename must be a flat safe basename matching ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$ with no "..", "/", or "\\".',
          field: 'controlVideoFilename',
        });
        return;
      }

      const effectiveControlVideoDataUrl =
        typeof controlVideoDataUrl === 'string' && controlVideoDataUrl.length > 0
          ? controlVideoDataUrl
          : canonicalShotPack?.vace3DAnchors.control_video_webm ?? undefined;

      const decodedControlVideo =
        !preUploadedControlVideoName && effectiveControlVideoDataUrl !== undefined
          ? parseControlVideoDataUrl(
              effectiveControlVideoDataUrl,
              'controlVideoDataUrl'
            )
          : null;

      const target = await resolveSafeCloudGpuOrigin(endpointUrl);
      const origin = target.normalizedOrigin;

      const safeVideoName = decodedControlVideo
        ? buildCollisionSafeControlVideoFilename(
            (typeof controlVideoFilename === 'string' &&
              controlVideoFilename.trim()) ||
              canonicalShotPack?.vace3DAnchors.control_video_filename,
            decodedControlVideo.ext
          )
        : null;

      const uploadedMedia = await uploadMediaToComfyConcurrently({
        target,
        headers: buildCloudGpuHeaders(origin),
        pngBuffer: preUploadedImageName ? null : decodedFramePng,
        controlVideo:
          !preUploadedControlVideoName && decodedControlVideo && safeVideoName
            ? {
                buffer: decodedControlVideo.buffer,
                mimeType: decodedControlVideo.mimeType,
                filename: safeVideoName,
              }
            : null,
      });

      const uploadedImageName =
        preUploadedImageName ?? uploadedMedia.uploadedImageName;
      const uploadedControlVideoName =
        preUploadedControlVideoName ?? uploadedMedia.uploadedControlVideoName;

      const baseSeed = Math.floor(100000 + Math.random() * 899999);

      if (
        canonicalShotPack &&
        (effectivePipelineId === 'wan22_vace_48gb' ||
          effectivePipelineId === 'wan22_s2v_48gb')
      ) {
        const plan = compileShotPackTo48GbWorkflows(canonicalShotPack, {
          inputImageName: uploadedImageName,
          controlVideoName: uploadedControlVideoName,
          vacePresetId: validVacePresetId,
          enableTorchCompile: Boolean(enableTorchCompile),
          slug: typeof slug === 'string' ? slug : undefined,
          seed: baseSeed,
        });

        const promptIds: string[] = [];
        let firstQueueNumber = 0;

        for (const seg of plan.segments) {
          const promptRes = await fetchPinnedCloudGpu(target, '/prompt', {
            method: 'POST',
            headers: buildCloudGpuHeaders(origin, {
              'Content-Type': 'application/json',
            }),
            body: JSON.stringify({
              prompt: seg.workflow.promptGraph,
              client_id: seg.workflow.clientId,
            }),
            timeoutMs: 15000,
          });
          if (!promptRes.ok) {
            const errBody = await promptRes.text().catch(() => '');
            res.status(502).json({
              error: `ComfyUI /prompt returned HTTP ${promptRes.status} on segment ${seg.segmentIndex + 1}/${plan.segments.length}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`,
            });
            return;
          }
          const promptJson = (await promptRes.json()) as {
            prompt_id?: string;
            number?: number;
          };
          if (!promptJson.prompt_id) {
            res.status(502).json({
              error: `ComfyUI did not return a prompt_id for segment ${seg.segmentIndex + 1}.`,
            });
            return;
          }
          if (promptIds.length === 0) {
            firstQueueNumber = promptJson.number ?? 0;
          }
          promptIds.push(promptJson.prompt_id);
        }

        res.json({
          promptId: promptIds[0],
          promptIds,
          segmentCount: plan.segments.length,
          queueNumber: firstQueueNumber,
          normalizedOrigin: origin,
          ...(uploadedImageName ? { uploadedImageName } : {}),
          ...(uploadedControlVideoName ? { uploadedControlVideoName } : {}),
          vramProfile: plan.vramProfile,
          torchCompileApplied: plan.segments.some(
            (s) => s.workflow.torchCompileApplied
          ),
          schemaVersion: plan.schemaVersion,
          requestedFrameCount: plan.requestedFrameCount,
          renderedFrameCount: plan.renderedFrameCount,
          paddedFrames: plan.paddedFrames,
          trimRequired: plan.trimRequired,
          trimRange: plan.trimRange,
          segments: plan.segments.map((s) => ({
            segmentIndex: s.segmentIndex,
            startFrame: s.startFrame,
            endFrame: s.endFrame,
            frameCount: s.frameCount,
            requestedFrameCount: s.requestedFrameCount,
            renderedFrameCount: s.renderedFrameCount,
            paddedFrames: s.paddedFrames,
            trimRequired: s.trimRequired,
            trimRange: s.trimRange,
            overlapWithPreviousFrames: s.overlapWithPreviousFrames,
            overlapWithNextFrames: s.overlapWithNextFrames,
          })),
        });
        return;
      }

      const bundle = build48GbComfyWorkflow({
        pipelineId: effectivePipelineId,
        prompt: typeof prompt === 'string' ? prompt.slice(0, 600) : '',
        vacePresetId: validVacePresetId,
        enableTorchCompile: Boolean(enableTorchCompile),
        frameCount: validFrameCount,
        inputImageName: uploadedImageName,
        controlVideoName: uploadedControlVideoName,
        slug: typeof slug === 'string' ? slug : 'northbarn_shot',
        seed: baseSeed,
      });

      const promptRes = await fetchPinnedCloudGpu(target, '/prompt', {
        method: 'POST',
        headers: buildCloudGpuHeaders(origin, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          prompt: bundle.promptGraph,
          client_id: bundle.clientId,
        }),
        timeoutMs: 15000,
      });

      if (!promptRes.ok) {
        const errBody = await promptRes.text().catch(() => '');
        res.status(502).json({
          error: `ComfyUI /prompt returned HTTP ${promptRes.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`,
        });
        return;
      }

      const promptJson = (await promptRes.json()) as {
        prompt_id?: string;
        number?: number;
      };
      if (!promptJson.prompt_id) {
        res.status(502).json({ error: 'ComfyUI did not return a prompt_id.' });
        return;
      }

      res.json({
        promptId: promptJson.prompt_id,
        queueNumber: promptJson.number ?? 0,
        normalizedOrigin: origin,
        ...(uploadedImageName ? { uploadedImageName } : {}),
        ...(uploadedControlVideoName ? { uploadedControlVideoName } : {}),
        vramProfile: bundle.vramProfile,
        torchCompileApplied: bundle.torchCompileApplied,
      });
    } catch (err: unknown) {
      sendCloudGpuRouteError(
        res,
        err,
        'Failed to queue job on 48 GB Cloud GPU.'
      );
    }
  });

  app.post('/api/cloud-gpu/prepare-media', async (req, res) => {
    try {
      const {
        endpointUrl,
        frameDataUrl,
        controlVideoDataUrl,
        controlVideoFilename,
      } = req.body ?? {};

      // Fail-closed validation of all media inputs BEFORE any DNS/network call.
      const decodedFramePng =
        frameDataUrl !== undefined
          ? parsePngDataUrl(frameDataUrl, 'frameDataUrl')
          : null;

      if (
        controlVideoFilename !== undefined &&
        controlVideoFilename !== null &&
        controlVideoFilename !== '' &&
        !isSafeControlVideoFilename(controlVideoFilename)
      ) {
        res.status(400).json({
          error:
            'controlVideoFilename must be a flat safe basename matching ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$ with no "..", "/", or "\\".',
          field: 'controlVideoFilename',
        });
        return;
      }

      const decodedControlVideo =
        controlVideoDataUrl !== undefined
          ? parseControlVideoDataUrl(controlVideoDataUrl, 'controlVideoDataUrl')
          : null;

      const target = await resolveSafeCloudGpuOrigin(endpointUrl);
      const origin = target.normalizedOrigin;

      const safeVideoName = decodedControlVideo
        ? buildCollisionSafeControlVideoFilename(
            typeof controlVideoFilename === 'string'
              ? controlVideoFilename.trim()
              : undefined,
            decodedControlVideo.ext
          )
        : null;

      const uploaded = await uploadMediaToComfyConcurrently({
        target,
        headers: buildCloudGpuHeaders(origin),
        pngBuffer: decodedFramePng,
        controlVideo:
          decodedControlVideo && safeVideoName
            ? {
                buffer: decodedControlVideo.buffer,
                mimeType: decodedControlVideo.mimeType,
                filename: safeVideoName,
              }
            : null,
      });

      res.json({
        normalizedOrigin: origin,
        ...uploaded,
      });
    } catch (err: unknown) {
      sendCloudGpuRouteError(
        res,
        err,
        'Failed to upload media to 48 GB Cloud GPU.'
      );
    }
  });

  app.post('/api/cloud-gpu/status', async (req, res) => {
    try {
      const { endpointUrl, promptId } = req.body ?? {};
      if (typeof promptId !== 'string' || !/^[a-zA-Z0-9_-]{6,80}$/.test(promptId)) {
        res.status(400).json({ error: 'Invalid ComfyUI promptId.' });
        return;
      }

      const target = await resolveSafeCloudGpuOrigin(endpointUrl);
      const origin = target.normalizedOrigin;
      const histRes = await fetchPinnedCloudGpu(
        target,
        `/history/${encodeURIComponent(promptId)}`,
        {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          timeoutMs: 8000,
        }
      );

      if (!histRes.ok) {
        res.status(502).json({
          error: `ComfyUI /history returned HTTP ${histRes.status}.`,
        });
        return;
      }

      const histJson = (await histRes.json()) as Record<string, unknown>;
      const entry = histJson[promptId] as Record<string, unknown> | undefined;

      if (!entry) {
        const queueRes = await fetchPinnedCloudGpu(target, '/queue', {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          timeoutMs: 8000,
        });

        if (!queueRes.ok) {
          res.status(502).json({
            error: `ComfyUI /queue returned HTTP ${queueRes.status}.`,
          });
          return;
        }

        const qRaw = await queueRes.json();
        if (!qRaw || typeof qRaw !== 'object' || Array.isArray(qRaw)) {
          res.status(502).json({
            error: 'ComfyUI /queue returned an invalid payload.',
          });
          return;
        }
        const q = qRaw as {
          queue_running?: unknown[];
          queue_pending?: unknown[];
        };
        const runningHit =
          Array.isArray(q.queue_running) &&
          q.queue_running.some((row) => Array.isArray(row) && row[1] === promptId);
        if (runningHit) {
          res.json({
            promptId,
            state: 'running',
            artifacts: [],
          });
          return;
        }

        const pendingHit =
          Array.isArray(q.queue_pending) &&
          q.queue_pending.some((row) => Array.isArray(row) && row[1] === promptId);
        if (pendingHit) {
          res.json({
            promptId,
            state: 'queued',
            artifacts: [],
          });
          return;
        }

        res.json({
          promptId,
          state: 'error',
          error: `Job ${promptId} was not found in ComfyUI /history or /queue (pod may have restarted or dropped the job). Re-submit the render to recover.`,
          artifacts: [],
        });
        return;
      }

      const statusObj =
        entry.status && typeof entry.status === 'object'
          ? (entry.status as { status_str?: string; completed?: boolean })
          : {};
      if (statusObj.status_str === 'error') {
        res.json({
          promptId,
          state: 'error',
          error: 'ComfyUI execution reported an error in node history.',
          artifacts: [],
        });
        return;
      }

      const artifacts = extractComfyHistoryArtifacts(entry);
      res.json({
        promptId,
        state: statusObj.completed || artifacts.length > 0 ? 'done' : 'running',
        artifacts,
      });
    } catch (err: unknown) {
      sendCloudGpuRouteError(
        res,
        err,
        'Failed to poll 48 GB Cloud GPU job status.'
      );
    }
  });

  app.post('/api/cloud-gpu/status/batch', async (req, res) => {
    try {
      const { endpointUrl, promptIds } = req.body ?? {};
      if (!Array.isArray(promptIds) || promptIds.length === 0 || promptIds.length > 32) {
        res.status(400).json({
          error: 'promptIds must be a non-empty array of 1 to 32 valid ComfyUI prompt IDs.',
        });
        return;
      }

      const uniquePromptIds: string[] = [];
      const seenPromptIds = new Set<string>();
      for (const rawId of promptIds) {
        if (typeof rawId !== 'string' || !/^[a-zA-Z0-9_-]{6,80}$/.test(rawId)) {
          res.status(400).json({ error: 'Invalid ComfyUI promptId in promptIds.' });
          return;
        }
        if (!seenPromptIds.has(rawId)) {
          seenPromptIds.add(rawId);
          uniquePromptIds.push(rawId);
        }
      }

      const target = await resolveSafeCloudGpuOrigin(endpointUrl);
      const origin = target.normalizedOrigin;

      const queueRes = await fetchPinnedCloudGpu(target, '/queue', {
        method: 'GET',
        headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
        timeoutMs: 8000,
      });

      if (!queueRes.ok) {
        res.status(502).json({
          error: `ComfyUI /queue returned HTTP ${queueRes.status}.`,
        });
        return;
      }

      let qRaw: unknown;
      try {
        qRaw = await queueRes.json();
      } catch {
        res.status(502).json({
          error: 'ComfyUI /queue returned an invalid payload.',
        });
        return;
      }
      if (!qRaw || typeof qRaw !== 'object' || Array.isArray(qRaw)) {
        res.status(502).json({
          error: 'ComfyUI /queue returned an invalid payload.',
        });
        return;
      }

      const q = qRaw as {
        queue_running?: unknown[];
        queue_pending?: unknown[];
      };

      const runningIds = new Set<string>();
      if (Array.isArray(q.queue_running)) {
        for (const row of q.queue_running) {
          if (Array.isArray(row) && typeof row[1] === 'string') {
            runningIds.add(row[1]);
          }
        }
      }

      const pendingIds = new Set<string>();
      if (Array.isArray(q.queue_pending)) {
        for (const row of q.queue_pending) {
          if (Array.isArray(row) && typeof row[1] === 'string') {
            pendingIds.add(row[1]);
          }
        }
      }

      type BatchStatusResult =
        | {
            promptId: string;
            state: 'queued' | 'running' | 'done' | 'error';
            artifacts: ExtractedComfyArtifact[];
            error?: string;
          }
        | {
            promptId: string;
            ok: false;
            error: string;
          };

      const resultByPromptId = new Map<string, BatchStatusResult>();
      const missingPromptIds: string[] = [];

      for (const promptId of uniquePromptIds) {
        if (runningIds.has(promptId)) {
          resultByPromptId.set(promptId, {
            promptId,
            state: 'running',
            artifacts: [],
          });
        } else if (pendingIds.has(promptId)) {
          resultByPromptId.set(promptId, {
            promptId,
            state: 'queued',
            artifacts: [],
          });
        } else {
          missingPromptIds.push(promptId);
        }
      }

      if (missingPromptIds.length > 0) {
        const maxHistoryConcurrency = Math.min(4, missingPromptIds.length);
        let cursor = 0;
        const historyWorkers = Array.from(
          { length: maxHistoryConcurrency },
          async () => {
            while (cursor < missingPromptIds.length) {
              const idx = cursor;
              cursor += 1;
              const promptId = missingPromptIds[idx];
              try {
                const histRes = await fetchPinnedCloudGpu(
                  target,
                  `/history/${encodeURIComponent(promptId)}`,
                  {
                    method: 'GET',
                    headers: buildCloudGpuHeaders(origin, {
                      Accept: 'application/json',
                    }),
                    timeoutMs: 8000,
                  }
                );

                if (!histRes.ok) {
                  resultByPromptId.set(promptId, {
                    promptId,
                    ok: false,
                    error: `ComfyUI /history returned HTTP ${histRes.status}.`,
                  });
                  continue;
                }

                const histRaw: unknown = await histRes.json();
                if (
                  !histRaw ||
                  typeof histRaw !== 'object' ||
                  Array.isArray(histRaw)
                ) {
                  resultByPromptId.set(promptId, {
                    promptId,
                    ok: false,
                    error: 'ComfyUI /history returned an invalid payload.',
                  });
                  continue;
                }

                const entry = (histRaw as Record<string, unknown>)[promptId] as
                  | Record<string, unknown>
                  | undefined;
                if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                  resultByPromptId.set(promptId, {
                    promptId,
                    state: 'error',
                    error: `Job ${promptId} was not found in ComfyUI /history or /queue (pod may have restarted or dropped the job). Re-submit the render to recover.`,
                    artifacts: [],
                  });
                  continue;
                }

                const statusObj =
                  entry.status && typeof entry.status === 'object'
                    ? (entry.status as {
                        status_str?: string;
                        completed?: boolean;
                      })
                    : {};
                if (statusObj.status_str === 'error') {
                  resultByPromptId.set(promptId, {
                    promptId,
                    state: 'error',
                    error:
                      'ComfyUI execution reported an error in node history.',
                    artifacts: [],
                  });
                  continue;
                }

                const artifacts = extractComfyHistoryArtifacts(entry);
                resultByPromptId.set(promptId, {
                  promptId,
                  state:
                    statusObj.completed || artifacts.length > 0
                      ? 'done'
                      : 'running',
                  artifacts,
                });
              } catch (err: unknown) {
                const msg =
                  err instanceof Error && err.message
                    ? err.message
                    : 'Failed to poll ComfyUI /history.';
                resultByPromptId.set(promptId, {
                  promptId,
                  ok: false,
                  error: msg,
                });
              }
            }
          }
        );
        await Promise.all(historyWorkers);
      }

      const results = uniquePromptIds
        .map((id) => resultByPromptId.get(id))
        .filter((item): item is BatchStatusResult => item !== undefined);

      res.json({ results });
    } catch (err: unknown) {
      sendCloudGpuRouteError(
        res,
        err,
        'Failed to batch poll 48 GB Cloud GPU job status.'
      );
    }
  });

  app.post('/api/cloud-gpu/download-output', async (req, res) => {
    try {
      const {
        endpointUrl,
        filename,
        subfolder,
        folderType,
      } = req.body ?? {};

      if (
        typeof filename !== 'string' ||
        !/^[a-zA-Z0-9._-]{1,140}$/.test(filename) ||
        filename.includes('..')
      ) {
        res.status(400).json({ error: 'Invalid artifact filename.' });
        return;
      }
      const cleanSub = parseCloudGpuSubfolder(subfolder, 'subfolder');
      const cleanType = parseCloudGpuFolderType(folderType, 'folderType', {
        defaultValue: 'output',
      });

      const target = await resolveSafeCloudGpuOrigin(endpointUrl);
      const origin = target.normalizedOrigin;
      const params = new URLSearchParams({
        filename,
        subfolder: cleanSub,
        type: cleanType,
      });

      const MAX_ARTIFACT_BYTES = MAX_CLOUD_GPU_ARTIFACT_BYTES;
      let viewRes: PinnedCloudGpuStreamResponse;
      try {
        viewRes = await openPinnedCloudGpuStream(
          target,
          `/view?${params.toString()}`,
          {
            method: 'GET',
            headers: buildCloudGpuHeaders(origin),
            timeoutMs: 30000,
            maxResponseBytes: MAX_ARTIFACT_BYTES,
          }
        );
      } catch (err: unknown) {
        if (err instanceof PinnedCloudGpuResponseTooLargeError) {
          res.status(413).json({
            error: 'Output artifact exceeds 120 MB proxy limit.',
          });
          return;
        }
        throw err;
      }

      if (req.aborted || res.destroyed || res.writableEnded) {
        viewRes.abort();
        viewRes.cleanup();
        return;
      }

      if (!viewRes.ok) {
        viewRes.abort();
        viewRes.cleanup();
        res.status(502).json({
          error: `ComfyUI /view returned HTTP ${viewRes.status}.`,
        });
        return;
      }

      const lower = filename.toLowerCase();
      const contentType = lower.endsWith('.glb')
        ? 'model/gltf-binary'
        : lower.endsWith('.mp4')
          ? 'video/mp4'
          : lower.endsWith('.webm')
            ? 'video/webm'
            : lower.endsWith('.png')
              ? 'image/png'
              : 'application/octet-stream';
      const contentDisposition = `attachment; filename="${filename.replace(/"/g, '')}"`;

      const createByteLimitTransform = (maxBytes: number) => {
        let totalBytes = 0;
        const transform = new Transform({
          transform(chunk: Buffer | string, _encoding, callback) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.byteLength;
            if (totalBytes > maxBytes) {
              callback(
                new PinnedCloudGpuResponseTooLargeError(maxBytes, 'stream')
              );
              return;
            }
            callback(null, buf);
          },
        });
        return { transform, getTotalBytes: () => totalBytes };
      };

      let clientDisconnected = false;
      const onClientAbort = () => {
        clientDisconnected = true;
        viewRes.abort();
      };
      const onResClose = () => {
        if (!res.writableEnded) {
          clientDisconnected = true;
          viewRes.abort();
        }
      };

      req.on('aborted', onClientAbort);
      res.on('close', onResClose);

      try {
        if (viewRes.declaredLength !== null) {
          res.setHeader('Content-Type', contentType);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Content-Disposition', contentDisposition);
          res.setHeader('Content-Length', String(viewRes.declaredLength));
          res.flushHeaders();

          const { transform: byteLimiter } = createByteLimitTransform(
            Math.min(MAX_ARTIFACT_BYTES, viewRes.declaredLength)
          );

          try {
            await pipeline(viewRes.stream, byteLimiter, res);
          } catch (err: unknown) {
            viewRes.abort();
            if (res.headersSent) {
              if (!res.destroyed) {
                res.destroy();
              }
              return;
            }
            if (clientDisconnected) {
              return;
            }
            throw err;
          }
          return;
        }

        // Unknown-length (chunked) response: spool through 120 MiB limiter to a private temp file
        // so HTTP 413 JSON can still be returned cleanly before any response headers are sent.
        const tempFilePath = path.join(
          os.tmpdir(),
          `northbarn-gpu-artifact-${process.pid}-${crypto.randomUUID()}.tmp`
        );

        try {
          const { transform: byteLimiter, getTotalBytes } =
            createByteLimitTransform(MAX_ARTIFACT_BYTES);
          const writeStream = fs.createWriteStream(tempFilePath, {
            flags: 'wx',
            mode: 0o600,
          });

          try {
            await pipeline(viewRes.stream, byteLimiter, writeStream);
          } catch (err: unknown) {
            viewRes.abort();
            if (err instanceof PinnedCloudGpuResponseTooLargeError) {
              await fs.promises
                .rm(tempFilePath, { force: true, maxRetries: 5, retryDelay: 100 })
                .catch(() => {
                  // intentional: best-effort cleanup of temp artifact file after 413 abort
                });
              if (!res.headersSent) {
                res.status(413).json({
                  error: 'Output artifact exceeds 120 MB proxy limit.',
                });
              }
              return;
            }
            if (clientDisconnected) {
              return;
            }
            throw err;
          }

          viewRes.cleanup();

          if (clientDisconnected || res.destroyed || res.writableEnded) {
            return;
          }

          res.setHeader('Content-Type', contentType);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Content-Disposition', contentDisposition);
          res.setHeader('Content-Length', String(getTotalBytes()));
          res.flushHeaders();

          const readStream = fs.createReadStream(tempFilePath);
          const onSendClose = () => {
            if (!res.writableEnded) {
              readStream.destroy();
            }
          };
          res.on('close', onSendClose);
          try {
            await pipeline(readStream, res);
          } catch {
            if (res.headersSent && !res.destroyed) {
              res.destroy();
            }
          } finally {
            res.off('close', onSendClose);
          }
        } finally {
          await fs.promises
            .rm(tempFilePath, { force: true, maxRetries: 5, retryDelay: 100 })
            .catch(() => {
              // intentional: best-effort cleanup of temp artifact file in finally
            });
        }
      } finally {
        req.off('aborted', onClientAbort);
        res.off('close', onResClose);
        viewRes.cleanup();
      }
    } catch (err: unknown) {
      sendCloudGpuRouteError(
        res,
        err,
        'Failed to fetch output artifact from pod.'
      );
    }
  });

  // =========================================================================
  // JARVIS CO-DIRECTOR & STAGE 1 STORY-FROM-THOUGHTS VIDEO PLANNER
  // =========================================================================
  app.post('/api/jarvis/plan-video', async (req, res) => {
    try {
      const {
        message = '',
        projectTitle = "Sister's Music Video",
        driveFilesSummary = '',
        tunedThoughts = [],
        chatHistory = [],
      } = req.body ?? {};

      const trimmedMessage =
        typeof message === 'string' ? message.trim().slice(0, 900) : '';
      if (!trimmedMessage) {
        res.status(400).json({
          error: 'Tell Jarvis what you want to plan or change in your video.',
        });
        return;
      }

      const safeDriveSummary =
        typeof driveFilesSummary === 'string' ? driveFilesSummary.slice(0, 1200) : '';
      const safeThoughtsSummary = Array.isArray(tunedThoughts)
        ? JSON.stringify(tunedThoughts).slice(0, 1400)
        : '[]';
      const safeHistory = Array.isArray(chatHistory)
        ? chatHistory
            .slice(-6)
            .map((m: { role?: string; text?: string }) =>
              `${m.role === 'jarvis' ? 'Jarvis' : 'Aaron'}: ${String(m.text ?? '').slice(0, 260)}`
            )
            .join('\n')
        : '';

      const systemInstruction = `You are Jarvis, Aaron's plain-English Co-Director & Showrunner across North Barn Studio Hub (Music & Video Studio, Game Studio [HBHL Hockey Sim vs Pure Beef 3D], 3D Sculpt & Rig Forge, and Music/Voice/Brand Chest).

CRITICAL OPERATING RULES:
1. Speak in warm, clear, everyday English — zero dense technical jargon, zero ComfyUI node names, zero raw SQL/code dumps. Make it effortless for Aaron to follow and direct.
2. Loom3D's live 3D Cinema Stage completely replaces heavy headless Blender 5.2: every Beat Card maps directly to an indoor set (barn_workshop, recording_loft, obsidian_soundstage, cathedral_hall) or outdoor_world, a floor-plan cast formation (solo_center, duet_conversation, band_triangle, dramatic_diagonal), a camera move (dolly, crane, orbit, canyon), a lens (24, 35, 50, or 85), and a 60fps Beat-FX preset (starlight_motes, rain_streaks, aurora_ribbons, reflection_ripple, beat_bloom, or off).
3. Follow @hydrogen-story 3-Pass Story-from-Thoughts:
   - Pass 1 (thoughts): Always include 4 concise thoughts: 1 "first_trope_throwaway" (explicitly name and CUT the generic cliché music-video idea first, decision="cut"), plus "emotional_spine", "visual_motif", and "camera_rhythm" (respecting any thoughts Aaron marked keep/steer/cut).
   - Pass 2 (beats): Compile 4 concrete Beat Cards across the song/video arc with clickable Tool-Mix IDs from: loom3d_cinema_stage, beat_reactive_fx_60fps, cinema_motion_vace, vocal_lipsync_s2v, hero_mesh_autorig, stem_beat_map, master_4k_finish.
   - Hard Mechanical Bounds: fxIntensity MUST be <= 0.84 (Ruskin luminance ceiling), bpm in 60..180, and vaceStrength in 0.62..0.82 (0.62 for close-ups/singing, 0.72 balanced 35-50mm crane/dolly, 0.82 wide 24mm sweep — NEVER 0.96). Never invent fake visual quality scores.`;

      const planVideoSchema = {
        type: 'object',
        properties: {
          jarvisReply: { type: 'string' },
          projectTitle: { type: 'string' },
          emotionalNorthStar: { type: 'string' },
          bpm: { type: 'integer' },
          thoughts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                kind: { type: 'string', enum: [...VALID_STORY_THOUGHT_KINDS] },
                label: { type: 'string' },
                thought: { type: 'string' },
                decision: {
                  type: 'string',
                  enum: [...VALID_STORY_THOUGHT_DECISIONS],
                },
              },
              required: ['id', 'kind', 'label', 'thought', 'decision'],
            },
          },
          beats: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                sectionLabel: { type: 'string' },
                timeRange: { type: 'string' },
                inSec: { type: 'number' },
                outSec: { type: 'number' },
                lyricOrCue: { type: 'string' },
                plainAction: { type: 'string' },
                stageMode: { type: 'string', enum: [...VALID_STAGE_MODES] },
                roomId: { type: 'string', enum: [...VALID_INDOOR_ROOM_IDS] },
                formationId: {
                  type: 'string',
                  enum: [...VALID_BLOCKING_FORMATION_IDS],
                },
                rigMode: { type: 'string', enum: [...VALID_CINEMA_RIG_MODES] },
                focalLengthMm: {
                  type: 'integer',
                  enum: [...VALID_FOCAL_LENGTH_MM],
                },
                fxPreset: {
                  type: 'string',
                  enum: [...VALID_BEAT_FX_PRESET_IDS],
                },
                bpm: { type: 'integer' },
                fxIntensity: { type: 'number' },
                vaceStrength: { type: 'number' },
                toolMix: {
                  type: 'array',
                  items: { type: 'string', enum: [...VALID_TOOL_MIX_PILL_IDS] },
                },
                continuityLockNote: { type: 'string' },
              },
              required: [
                'id',
                'sectionLabel',
                'timeRange',
                'inSec',
                'outSec',
                'lyricOrCue',
                'plainAction',
                'stageMode',
                'roomId',
                'formationId',
                'rigMode',
                'focalLengthMm',
                'fxPreset',
                'bpm',
                'fxIntensity',
                'vaceStrength',
                'toolMix',
                'continuityLockNote',
              ],
            },
          },
        },
        required: [
          'jarvisReply',
          'projectTitle',
          'emotionalNorthStar',
          'bpm',
          'thoughts',
          'beats',
        ],
      };

      const aiRes = await runAgyJsonTurn<{
        jarvisReply?: string;
        projectTitle?: string;
        emotionalNorthStar?: string;
        bpm?: number;
        thoughts?: Array<Record<string, unknown>>;
        beats?: Array<Record<string, unknown>>;
      }>({
        model: resolveDefaultAgyTurnModel(),
        systemInstruction,
        userText: `Project: ${String(projectTitle).slice(0, 100)}
Connected Google Drive files: ${safeDriveSummary || 'None linked yet'}
Current Story Thought Tuner state: ${safeThoughtsSummary}
Recent conversation:
${safeHistory}

Aaron says: "${trimmedMessage}"

Reply as Jarvis in plain English and update the Story Thoughts + 4 Beat Cards so Aaron can review or click "Stage Beat on 3D Set" immediately.`,
        jsonSchema: planVideoSchema,
      });

      const parsed = aiRes.data;

      let cleanThoughts: StoryThoughtItem[];
      let rawBeats: VideoBeatCard[];
      let validatedTopBpm: number;
      try {
        validatedTopBpm = parseTimelineBpm(parsed.bpm, 'bpm');

        cleanThoughts = (parsed.thoughts ?? []).slice(0, 5).map((t, idx) => {
          const kind = parseStoryThoughtKind(t?.kind, `thoughts[${idx}].kind`);
          const parsedDecision = parseStoryThoughtDecision(
            t?.decision,
            `thoughts[${idx}].decision`
          );
          const decision =
            kind === 'first_trope_throwaway' ? 'cut' : parsedDecision;
          return {
            id: String(t.id || `thought_${idx + 1}`),
            kind,
            label: String(t.label || 'Story Thought').slice(0, 64),
            thought: String(t.thought || '').slice(0, 320),
            decision,
          };
        });

        rawBeats = (parsed.beats ?? []).slice(0, 6).map((b, idx) => {
          const stageMode = parseStageMode(
            b?.stageMode,
            `beats[${idx}].stageMode`
          );
          const roomId = parseIndoorRoomId(b?.roomId, `beats[${idx}].roomId`);
          const formationId = parseBlockingFormationId(
            b?.formationId,
            `beats[${idx}].formationId`
          );
          const rigMode = parseCinemaRigMode(
            b?.rigMode,
            `beats[${idx}].rigMode`
          );
          const fxPreset = parseBeatFxPresetId(
            b?.fxPreset,
            `beats[${idx}].fxPreset`
          );
          if (!Array.isArray(b?.toolMix)) {
            throw new DomainValidationError(
              `beats[${idx}].toolMix`,
              `Invalid beats[${idx}].toolMix: expected an array of canonical tool IDs.`
            );
          }
          const toolMix: ToolMixPillId[] = b.toolMix.map((id, toolIdx) =>
            parseToolMixPillId(id, `beats[${idx}].toolMix[${toolIdx}]`)
          );
          const beatNumerics = parsePlanVideoBeatNumerics(b, `beats[${idx}]`);
          return {
            id: String(b.id || `beat_${idx + 1}`),
            beatNumber: idx + 1,
            sectionLabel: String(b.sectionLabel || `Beat ${idx + 1}`).slice(0, 60),
            timeRange: String(b.timeRange || `0:${idx * 20} – 0:${(idx + 1) * 20}`).slice(0, 32),
            inSec: beatNumerics.inSec,
            outSec: beatNumerics.outSec,
            lyricOrCue: String(b.lyricOrCue || '').slice(0, 140),
            plainAction: String(b.plainAction || '').slice(0, 280),
            stageMode,
            roomId,
            formationId,
            rigMode,
            focalLengthMm: beatNumerics.focalLengthMm,
            fxPreset,
            bpm: beatNumerics.bpm,
            fxIntensity: beatNumerics.fxIntensity,
            vaceStrength: beatNumerics.vaceStrength,
            toolMix,
            pinnedByDirector: false,
            continuityLockNote: String(b.continuityLockNote || '').slice(0, 180),
          };
        });
      } catch (modelErr: unknown) {
        if (modelErr instanceof DomainValidationError) {
          res.status(422).json(modelErr.toHttpErrorBody());
          return;
        }
        throw modelErr;
      }

      const sanitizedBeats = sanitizeBeatCards(rawBeats);
      const replyText = String(parsed.jarvisReply ?? '').trim();
      if (!replyText || cleanThoughts.length === 0 || sanitizedBeats.length === 0) {
        res.status(422).json({
          error:
            'Jarvis returned an incomplete video plan (missing reply, thoughts, or beats). Stopped without fallback.',
        });
        return;
      }

      const continuityAudit = runContinuityCriticAudit(cleanThoughts, sanitizedBeats);

      res.json({
        jarvisReply: replyText,
        projectTitle: String(parsed.projectTitle || projectTitle).slice(0, 90),
        emotionalNorthStar: String(parsed.emotionalNorthStar || '').slice(0, 220),
        bpm: Math.round(Math.max(60, Math.min(180, validatedTopBpm))),
        thoughts: cleanThoughts,
        beats: sanitizedBeats,
        continuityAudit,
        model: aiRes.model,
        latencyMs: aiRes.latencyMs,
      });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/jarvis/plan-video', err);
    }
  });

  app.post('/api/jarvis/studio-chat', async (req, res) => {
    try {
      const {
        studioScope,
        activeStage,
        message = '',
        attachments,
        studioSnapshot = {},
      } = req.body ?? {};

      const cleanScope = parseStudioScope(studioScope, 'studioScope', {
        defaultValue: 'film',
      });
      const cleanActiveStage = parseActiveStage(activeStage, 'activeStage', {
        defaultValue: 1,
      });
      const trimmedMessage =
        typeof message === 'string' ? message.trim().slice(0, 2000) : '';
      const parsedImages: AgyImageAttachmentInput[] = parseStudioChatAttachments(
        attachments,
        'attachments'
      );

      if (!trimmedMessage && parsedImages.length === 0) {
        res.status(400).json({
          error: 'Type a note or attach a reference image for Jarvis.',
        });
        return;
      }

      const personaByScope: Record<string, string> = {
        hub: 'You are North Barn Studio Hub Jarvis. Help Aaron coordinate across his 3 isolated studios (Music & Video, Game Studio, App & Web) without bleeding assets across studios.',
        film: `You are Music & Video 4-Agent Producer Crew Jarvis (Showrunner + World Bible Keeper + Board Operator + Blind Continuity Critic), isolated strictly to the 7-stage Music & Video Studio for Aaron's sister's 3:00 music video "Where Starlight Falls" (prj_90f9526b6de8, 157.89 BPM, 335 beats, 12 scenes x 15s across Acts I–IV, locked look: Mythic Oil & Chiaroscuro).
Hard World Bible Rules:
1. Silent Acting ON (allow_singing: 0) — characters act silently with closed lips and expressive eyes; zero lip-sync.
2. Beats 1 (0:00–0:15) & 12 (2:45–3:00) Mirror Pond: Elven Queen sits on the DRY mossy stone bank under cool indigo starlight ONLY (never standing in water, ZERO torches; Beat 1 holds Crystal Teardrop, Beat 12 has empty hands + Twin Companion Stars).
3. Elven Queen has dark raven hair & pointed elven ears; Golden Shieldmaiden (Éowyn / Dernhelm) has golden-blonde hair & rounded human ears (White Gown in Beat 4 Stone Hall -> silver mail & crest helm on Storm Ridge Beats 6–7).
4. Beats 5 (1:03.3 Bass Drop) & 7: Shadow Wraith-King (spiked steel armor) and Winged Fell-Dragon (unarmored four-legged beast) MUST stay two separate foes.
5. Beat 9 (2:00 Chorus Peak): Marble Citadel White Tree reunion with Ranger-King in Royal Armor & Winged Silver Crown; Beat 10: 360° Four-Seasons walk aging only mortal Ranger-King; Beat 11: Golden Mallorn bier stillness (zero ghost apparitions).
6. Ruskin luminance cap <= 84%, VACE control strength 0.62 (close-ups), 0.72 (medium), 0.82 (wide), and Dual Native Masters (16:9 4K FOV 32–35 + dedicated 9:16 Vertical FOV 40 Mobile Safe Box).`,
        game: 'You are Game Studio Designer Jarvis (isolated strictly to the 6-stage Game Studio). Enforce strict separation between HBHL Honest Barn Sim physics (zero hidden rubber-banding or arcade hit-stop cheats) and Pure Beef 3D Arcade / Cyborg DJ 4-Stem builds.',
        app: 'You are App & Web Architect Jarvis (isolated strictly to the 7-stage App & Web Studio). Keep the creator workspace dark while designing full-featured apps verified side-by-side in Obsidian Dark (#0B0E14) and Sunlight Paper (#F4F5F7) with >= 4.5:1 WCAG AA contrast.',
      };

      const systemInstruction = `${personaByScope[cleanScope]}
You have persistent memory and a continuity vault for this isolated studio ONLY. Never mix data from sibling studios.
Speak in calm, plain, brain-fog-friendly English in "reply" (zero raw JSON dumps inside "reply", answer Aaron's questions directly instead of bouncing vague questions back).
PROPOSE-BEFORE-APPLY DISCIPLINE: Only populate the structured board proposal fields below when Aaron explicitly asks to draft/rewrite the story or concept, save a permanent rule/memory, add a turnaround/reference sheet, or tighten/edit a specific beat/scene (1 to 12). Whenever Aaron is asking a question, discussing lore, or brainstorming before committing, keep "updatedConceptText": "", "memoryTitle": "", "memoryText": "", "entityName": "", "createMultiAngleSuite": false, "sceneBeatNumber": 0, and "sceneDirectorPrompt": "". Any populated structured fields are shown to Aaron as a Pending Proposal with Apply/Dismiss buttons before anything is written:
- Populate "updatedConceptText" ONLY if the user asks to rewrite, expand, or populate the main story / core loop / product blueprint. Otherwise return "".
- Populate "memoryTitle" and "memoryText" ONLY if the user states a permanent rule, preference, or creative decision to remember across sessions. Otherwise return "".
- Populate "entityName" (plus "entityKind", "entityAngle", "entityDescription", "entityConnection", and set "createMultiAngleSuite" to true if they want a full 3-angle turnaround suite) ONLY if the user asks to create or lock a character, place, prop, or vector into the continuity vault. Otherwise return "" and false.
- In "film" scope, if the user asks to update or tighten a specific beat/scene (1 to 12), set "sceneBeatNumber" to 1..12 and populate "sceneTitle", "sceneShotScale", "sceneCameraMove", and "sceneDirectorPrompt" (respecting all World Bible rules). Otherwise set "sceneBeatNumber" to 0 and strings to "".`;

      const studioChatSchema = {
        type: 'object',
        properties: {
          reply: { type: 'string' },
          updatedConceptText: { type: 'string' },
          memoryKind: { type: 'string' },
          memoryTitle: { type: 'string' },
          memoryText: { type: 'string' },
          entityKind: { type: 'string' },
          entityName: { type: 'string' },
          entityAngle: { type: 'string' },
          entityDescription: { type: 'string' },
          entityConnection: { type: 'string' },
          createMultiAngleSuite: { type: 'boolean' },
          sceneBeatNumber: { type: 'integer' },
          sceneTitle: { type: 'string' },
          sceneShotScale: { type: 'string' },
          sceneCameraMove: { type: 'string' },
          sceneDirectorPrompt: { type: 'string' },
          quickChoices: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: [
          'reply',
          'updatedConceptText',
          'memoryKind',
          'memoryTitle',
          'memoryText',
          'entityKind',
          'entityName',
          'entityAngle',
          'entityDescription',
          'entityConnection',
          'createMultiAngleSuite',
          'sceneBeatNumber',
          'sceneTitle',
          'sceneShotScale',
          'sceneCameraMove',
          'sceneDirectorPrompt',
          'quickChoices',
        ],
      };

      const aiRes = await runAgyJsonTurn<Record<string, unknown>>({
        model: resolveDefaultAgyTurnModel(),
        systemInstruction,
        studioSnapshot: {
          activeStudioScope: cleanScope,
          activeStage: cleanActiveStage,
          snapshot: studioSnapshot,
        },
        userText:
          trimmedMessage ||
          'Inspect the attached reference frame and tell me how to lock its style and continuity into this stage.',
        images: parsedImages.length > 0 ? parsedImages : undefined,
        jsonSchema: studioChatSchema,
        timeoutMs: 95000,
      });

      const parsed = aiRes.data;
      const reply = String(parsed.reply ?? '').trim().slice(0, 1800);
      if (!reply) {
        res.status(422).json({
          error: 'Jarvis returned an empty reply. Stopped without fallback.',
        });
        return;
      }

      const hasMemoryToSave = Boolean(
        String(parsed.memoryTitle || '').trim() &&
          String(parsed.memoryText || '').trim()
      );
      const hasNewContinuityEntity = Boolean(
        String(parsed.entityName || '').trim()
      );
      let validatedBeatNum: number;
      let validatedMemoryKind: ReturnType<typeof parseMemoryKind> | null = null;
      let validatedEntityKind: ReturnType<typeof parseContinuityEntityKind> | null =
        null;
      try {
        validatedBeatNum = parseOptionalSceneBeatNumber(
          parsed.sceneBeatNumber,
          'sceneBeatNumber'
        );
        if (
          hasMemoryToSave ||
          (parsed.memoryKind !== undefined && parsed.memoryKind !== '')
        ) {
          validatedMemoryKind = parseMemoryKind(parsed.memoryKind, 'memoryKind');
        }
        if (
          hasNewContinuityEntity ||
          (parsed.entityKind !== undefined && parsed.entityKind !== '')
        ) {
          validatedEntityKind = parseContinuityEntityKind(
            parsed.entityKind,
            'entityKind'
          );
        }
      } catch (modelErr: unknown) {
        if (modelErr instanceof DomainValidationError) {
          res.status(422).json(modelErr.toHttpErrorBody());
          return;
        }
        throw modelErr;
      }

      const scenePatch =
        cleanScope === 'film' &&
        validatedBeatNum >= 1 &&
        String(parsed.sceneDirectorPrompt || '').trim().length > 0
          ? {
              beatNumber: validatedBeatNum,
              title: String(parsed.sceneTitle || '').trim().slice(0, 100),
              shotScale: String(parsed.sceneShotScale || '')
                .trim()
                .slice(0, 80),
              cameraMove: String(parsed.sceneCameraMove || '')
                .trim()
                .slice(0, 100),
              directorPrompt: String(parsed.sceneDirectorPrompt || '')
                .trim()
                .slice(0, 700),
            }
          : null;

      res.json({
        reply,
        updatedConceptText: String(parsed.updatedConceptText || '')
          .trim()
          .slice(0, 3800),
        memoryToSave:
          hasMemoryToSave && validatedMemoryKind
            ? {
                kind: validatedMemoryKind,
                title: String(parsed.memoryTitle).trim().slice(0, 120),
                text: String(parsed.memoryText).trim().slice(0, 1800),
              }
            : null,
        newContinuityEntity:
          hasNewContinuityEntity && validatedEntityKind
            ? {
                kind: validatedEntityKind,
                name: String(parsed.entityName).trim().slice(0, 100),
                angleLabel: String(parsed.entityAngle || 'Front')
                  .trim()
                  .slice(0, 80),
                description: String(parsed.entityDescription || '')
                  .trim()
                  .slice(0, 550),
                reasonWhy: String(
                  parsed.entityConnection ||
                    'Connected across all stages in this studio vault.'
                )
                  .trim()
                  .slice(0, 380),
                createMultiAngleSuite: Boolean(parsed.createMultiAngleSuite),
              }
            : null,
        scenePatch,
        quickChoices: Array.isArray(parsed.quickChoices)
          ? parsed.quickChoices
              .map((c) => String(c).trim().slice(0, 64))
              .filter(Boolean)
              .slice(0, 3)
          : [],
        model: aiRes.model,
        latencyMs: aiRes.latencyMs,
      });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/jarvis/studio-chat', err);
    }
  });

  app.post('/api/jarvis/critic-scene', async (req, res) => {
    try {
      const {
        beatNumber,
        title = '',
        startSec = 0,
        endSec = 15,
        shotScale = '',
        cameraMove = '',
        directorPrompt = '',
        silentActingLocked = true,
      } = req.body ?? {};

      const cleanBeat = parseBeatNumber(beatNumber, 'beatNumber');
      const cleanPrompt = String(directorPrompt || '').trim().slice(0, 1200);

      const deterministic = evaluateFilmSceneContinuity(
        {
          beatNumber: cleanBeat,
          title: String(title || '').slice(0, 120),
          startSec: Number(startSec) || 0,
          endSec: Number(endSec) || 15,
          directorPrompt: cleanPrompt,
        },
        Boolean(silentActingLocked)
      );

      const scenePayload = {
        beatNumber: cleanBeat,
        title: String(title || '').slice(0, 120),
        startSec: Number(startSec) || 0,
        endSec: Number(endSec) || 15,
        shotScale: String(shotScale || '').slice(0, 100),
        cameraMove: String(cameraMove || '').slice(0, 100),
        silentActingLocked: Boolean(silentActingLocked),
        directorPrompt: cleanPrompt,
        deterministicIssues: deterministic.issues,
      };

      const rubricCriteria = [
        '0: Major World Bible contradiction (lip-sync singing while Silent Acting locked, torches or standing in water at Mirror Pond, merged dragon armor, or ghost apparitions).',
        '1: Minor spatial or camera ambiguity that could drift during Wan 2.2 VACE 3D-to-Paint generation.',
        '2: Solid 3D blocking with clear camera move, subject continuity, and lighting direction.',
        '3: Production-locked Where Starlight Falls continuity: dry mossy bank, Silent Acting closed-lip emotion, Ruskin <= 84% contrast, and crisp 3D Start/End framing.',
      ];

      const criticSchema = {
        type: 'object',
        properties: {
          continuityPass: { type: 'boolean' },
          rubricLevel: { type: 'integer', enum: [0, 1, 2, 3] },
          confidence: { type: 'number' },
          fixCoachSentence: { type: 'string' },
        },
        required: [
          'continuityPass',
          'rubricLevel',
          'confidence',
          'fixCoachSentence',
        ],
      };

      const aiRes = await runAgyJsonTurn<{
        continuityPass?: boolean;
        rubricLevel?: number;
        confidence?: number;
        fixCoachSentence?: string;
      }>({
        model: resolveDefaultAgyTurnModel(),
        systemInstruction: `You are the Blind Continuity Critic for "Where Starlight Falls".
Audit the scene strictly against these invariants:
- Silent Acting ON (when silentActingLocked=true): closed lips, zero singing or lip-sync.
- Beats 1 & 12 Mirror Pond: dry mossy stone bank ONLY under cool indigo starlight, NEVER standing in water, ZERO torches or fire.
- Beats 5 & 7: Shadow Wraith-King (spiked steel armor) and Winged Fell-Dragon (unarmored beast) MUST remain separate foes.
- Beats 11–12: grounded stillness with ZERO ghost apparitions.
- Any non-empty deterministicIssues MUST fail continuityPass=false with rubricLevel=0 or 1.

Rubric levels:
${rubricCriteria.join('\n')}

Return JSON matching the schema. Keep fixCoachSentence under 28 plain-English words (empty string "" if continuityPass=true).`,
        userText: `Where Starlight Falls World Bible Scene Audit:\n${JSON.stringify(scenePayload)}`,
        jsonSchema: criticSchema,
      });

      let validatedCritic: ReturnType<typeof parseJarvisCriticSceneOutput>;
      try {
        validatedCritic = parseJarvisCriticSceneOutput(aiRes.data);
      } catch (modelErr: unknown) {
        if (modelErr instanceof DomainValidationError) {
          res.status(422).json(modelErr.toHttpErrorBody());
          return;
        }
        throw modelErr;
      }

      const { continuityPass, rubricLevel, confidence, fixCoachSentence } =
        validatedCritic;
      const calibratedRatio = rubricLevel / 3;
      const decisionScore = Math.round(55 + calibratedRatio * 43);
      const finalPassed =
        deterministic.passed && continuityPass === true && rubricLevel >= 2;
      const finalScore = finalPassed
        ? Math.max(88, decisionScore)
        : Math.min(
            76,
            deterministic.score !== null
              ? Math.min(deterministic.score, decisionScore)
              : decisionScore
          );

      let coachNote: string;
      if (!finalPassed) {
        const fixText = fixCoachSentence.trim();
        coachNote = `NEEDS FIX (${finalScore}/100): ${
          fixText ||
          deterministic.issues.join(' ') ||
          'Resolve World Bible continuity issue before rendering.'
        }`;
      } else {
        coachNote = `Blind Continuity Critic ${finalScore}/100 (P=${calibratedRatio.toFixed(2)}) · World Bible, Silent Acting & 3D VACE blocking verified.`;
      }

      res.json({
        passed: finalPassed,
        score: finalScore,
        noulProbability: calibratedRatio,
        confidence,
        summary: coachNote,
        deterministicIssues: deterministic.issues,
        model: aiRes.model,
        latencyMs: aiRes.latencyMs,
      });
    } catch (err: unknown) {
      sendAiRouteError(res, 'POST /api/jarvis/critic-scene', err);
    }
  });

  // Honest RunPod status: state = not_configured | unreachable | connected, with the real reason.
  // Always HTTP 200 so the UI can show the state; a RunPod failure is reported, never hidden.
  app.get('/api/runpod/config-status', async (_req, res) => {
    const report = await buildRunpodStatusReport({
      apiKey: await readRunpodApiKey(),
      envEndpointId: process.env.RUNPOD_ENDPOINT_ID,
      hasComfyUrl: Boolean(getConfiguredComfyUrl()),
      query: (key) => queryRunpodMyselfGraphql(key, 5000),
    });
    res.json({
      ...report,
      runnerModes: [
        'runpod_pod_comfyui',
        'runpod_serverless',
        'local_shotpack_v3',
      ],
    });
  });

  app.post('/api/runpod/dispatch', async (req, res) => {
    let apiKey: string | null = null;
    try {
      const { shotPack } = req.body ?? {};
      const normalized = normalizeShotPackToV3(shotPack);
      if (!normalized.valid || !normalized.shotPack) {
        res.status(400).json({
          error: `Invalid shotPack payload (${normalized.sourceSchema}): ${normalized.violations
            .map((v) => `${v.field}: ${v.message}`)
            .join('; ')}`,
          violations: normalized.violations,
        });
        return;
      }
      const canonicalShotPack = normalized.shotPack;

      apiKey = await readRunpodApiKey();
      let endpointId = process.env.RUNPOD_ENDPOINT_ID?.trim() || '';

      if (!apiKey) {
        res.json({
          dispatched: false,
          configured: false,
          hasApiKey: false,
          mode: 'shotpack_export_ready',
          schemaVersion: canonicalShotPack.schemaVersion,
          sourceSchema: normalized.sourceSchema,
          message:
            'RunPod API key is not configured yet — portable northbarn.shotpack.v3 JSON was exported locally. Connect an on-demand 48 GB RunPod ComfyUI Pod (:8188) or configure RUNPOD_API_KEY + RUNPOD_ENDPOINT_ID.',
        });
        return;
      }

      if (!endpointId) {
        const snapshot = await queryRunpodMyselfGraphql(apiKey, 5000);
        if (snapshot.endpoints.length > 0) {
          endpointId = snapshot.endpoints[0].id;
        }
      }

      if (!endpointId) {
        res.json({
          dispatched: false,
          configured: false,
          hasApiKey: true,
          mode: 'runpod_api_connected_idle',
          schemaVersion: canonicalShotPack.schemaVersion,
          sourceSchema: normalized.sourceSchema,
          message:
            'RunPod API key verified ($0/hr idle · 0 active Serverless endpoints). Start a 48 GB ComfyUI GPU Pod in RunPod Console (and open RunPod GPU Bridge) or add RUNPOD_ENDPOINT_ID to dispatch automatically — Shot Pack JSON downloaded.',
        });
        return;
      }

      if (!/^[A-Za-z0-9_-]{4,64}$/.test(endpointId)) {
        res.status(400).json({
          error: 'RUNPOD_ENDPOINT_ID format is invalid.',
        });
        return;
      }

      const rpRes = await fetch(
        `https://api.runpod.ai/v2/${encodeURIComponent(endpointId)}/run`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            input: {
              pipeline: canonicalShotPack.pipelineId,
              shotPack: canonicalShotPack,
            },
          }),
        }
      );

      let rpJson: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = await rpRes.json();
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          rpJson = parsed as Record<string, unknown>;
        }
      } catch {
        rpJson = null;
      }

      if (!rpRes.ok) {
        const rawErr = String(
          rpJson?.error ||
            `RunPod Serverless returned HTTP ${rpRes.status}.`
        );
        res.status(rpRes.status).json({
          error: scrubRunpodSecret(rawErr, apiKey),
        });
        return;
      }

      const jobId = typeof rpJson?.id === 'string' ? rpJson.id.trim() : '';
      if (!rpJson || !jobId) {
        res.status(502).json({
          error: scrubRunpodSecret(
            'RunPod Serverless /run returned an invalid response without a valid job id.',
            apiKey
          ),
        });
        return;
      }

      res.json({
        dispatched: true,
        configured: true,
        mode: 'runpod_serverless',
        jobId,
        status:
          typeof rpJson.status === 'string' && rpJson.status.trim()
            ? rpJson.status.trim()
            : 'IN_QUEUE',
      });
    } catch (err: unknown) {
      const rawMsg =
        err instanceof Error
          ? err.message
          : 'Failed to dispatch Shot Pack to RunPod Serverless.';
      const safeMsg = scrubRunpodSecret(rawMsg, apiKey);
      console.error('[Loom3D /api/runpod/dispatch error]', safeMsg);
      res.status(502).json({ error: safeMsg });
    }
  });

  // =========================================================================
  // BUILT-IN SQLITE (node:sqlite · WAL + STRICT TABLES) HUB PERSISTENCE ROUTES
  // =========================================================================
  const sqliteStore = getSharedNorthBarnSqliteStore();

  app.get('/api/hub/sqlite-status', async (_req, res) => {
    try {
      const diskGitSha = await getDiskGitSha();
      const backendDrift = computeBackendDrift(BOOT_GIT_SHA, diskGitSha);
      if (BOOT_GIT_SHA) {
        res.setHeader('X-NorthBarn-Boot-Sha', BOOT_GIT_SHA);
      }
      res.json({
        ...sqliteStore.getStatus(),
        bootGitSha: BOOT_GIT_SHA,
        diskGitSha,
        serverStartedAt: SERVER_STARTED_AT,
        backendDrift,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to query SQLite status.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/hub/state', (req, res) => {
    try {
      const rawStudioId = req.query.studioId;
      res.json(
        rawStudioId !== undefined
          ? sqliteStore.loadSnapshot(rawStudioId)
          : sqliteStore.loadSnapshot()
      );
    } catch (err: unknown) {
      if (err instanceof DomainValidationError) {
        res.status(err.statusCode).json(err.toHttpErrorBody());
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Failed to load SQLite Hub state.';
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/hub/rooms/:studioId', (req, res) => {
    try {
      const studioId = req.params.studioId;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const saved = sqliteStore.upsertStudioRoom({
        studioId,
        projectTitle: body.projectTitle,
        kindTag: body.kindTag,
        activeStage: body.activeStage,
        highestApprovedStage: body.highestApprovedStage,
        directorMode: body.directorMode,
        storyOrConceptText: body.storyOrConceptText,
        lockedStyleId: body.lockedStyleId,
        gameRuleFence: body.gameRuleFence,
        appHeadline: body.appHeadline,
        appPrimaryCta: body.appPrimaryCta,
        roomExtra: body.roomExtra,
      });
      res.json({
        ok: true,
        studioId: saved.studioId,
        updatedAt: saved.updatedAt,
        status: sqliteStore.getStatus(),
      });
    } catch (err: unknown) {
      if (err instanceof DomainValidationError) {
        res.status(err.statusCode).json(err.toHttpErrorBody());
        return;
      }
      const statusCode =
        err instanceof RoomExtraValidationError ? err.statusCode : 400;
      const msg =
        err instanceof Error ? err.message : 'Failed to save studio room.';
      res.status(statusCode).json({ error: msg });
    }
  });

  app.put('/api/hub/entities/:id', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const saved = sqliteStore.upsertContinuityEntity({
        id: req.params.id,
        studioId: body.studioId,
        kind: body.kind,
        name: body.name,
        angleLabel: body.angleLabel,
        description: body.description,
        reasonWhy: body.reasonWhy,
        imageUrl: body.imageUrl,
        pinnedToWorldBible: body.pinnedToWorldBible,
        sourceLabel: body.sourceLabel,
      });
      res.json({
        ok: true,
        id: saved.id,
        studioId: saved.studioId,
        updatedAt: saved.updatedAt,
        status: sqliteStore.getStatus(),
      });
    } catch (err: unknown) {
      if (err instanceof DomainValidationError) {
        res.status(err.statusCode).json(err.toHttpErrorBody());
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to save continuity entity.';
      res.status(400).json({
        error: msg,
        ...(err instanceof ContinuityImageRejectedError
          ? { entityId: err.entityId }
          : {}),
      });
    }
  });

  app.post('/api/hub/entities/batch', (req, res) => {
    try {
      const { studioId, entities } = (req.body ?? {}) as {
        studioId?: unknown;
        entities?: unknown;
      };
      if (!Array.isArray(entities) || entities.length > 60) {
        res.status(400).json({
          error: 'entities array (1..60 items) is required.',
        });
        return;
      }
      // All-or-nothing: one rejected sheet rolls back the whole batch.
      const saved = sqliteStore.upsertContinuityEntitiesBatch(
        entities.map((item) => {
          const obj = (item ?? {}) as Record<string, unknown>;
          return {
            id: obj.id,
            studioId: obj.studioId ?? studioId,
            kind: obj.kind,
            name: obj.name,
            angleLabel: obj.angleLabel,
            description: obj.description,
            reasonWhy: obj.reasonWhy,
            imageUrl: obj.imageUrl,
            pinnedToWorldBible: obj.pinnedToWorldBible,
            sourceLabel: obj.sourceLabel,
          };
        })
      );
      res.json({
        ok: true,
        ids: saved.map((entity) => entity.id),
        savedCount: saved.length,
        updatedAt: saved[saved.length - 1]?.updatedAt ?? null,
        status: sqliteStore.getStatus(),
      });
    } catch (err: unknown) {
      if (err instanceof DomainValidationError) {
        const body = err.toHttpErrorBody();
        res.status(err.statusCode).json({
          ...body,
          error: `${body.error} Nothing in this batch was saved.`,
        });
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to save continuity entity batch.';
      res.status(400).json({
        error: `${msg} Nothing in this batch was saved.`,
        ...(err instanceof ContinuityImageRejectedError
          ? { entityId: err.entityId }
          : {}),
      });
    }
  });

  app.delete('/api/hub/entities/:id', (req, res) => {
    try {
      const deleted = sqliteStore.deleteContinuityEntity(req.params.id);
      res.json({ ok: true, deleted, status: sqliteStore.getStatus() });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to delete continuity entity.';
      res.status(400).json({ error: msg });
    }
  });

  app.put('/api/hub/memories/:id', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const saved = sqliteStore.upsertAgentMemory({
        id: req.params.id,
        targetScope: body.targetScope,
        kind: body.kind,
        role: body.role,
        title: body.title,
        text: body.text,
        stageContext: body.stageContext,
        pinned: body.pinned,
        createdAt: body.createdAt,
      });
      res.json({
        ok: true,
        id: saved.id,
        targetScope: saved.targetScope,
        updatedAt: saved.updatedAt,
        status: sqliteStore.getStatus(),
      });
    } catch (err: unknown) {
      if (err instanceof DomainValidationError) {
        res.status(err.statusCode).json(err.toHttpErrorBody());
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Failed to save agent memory.';
      res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/hub/memories/:id', (req, res) => {
    try {
      const deleted = sqliteStore.deleteAgentMemory(req.params.id);
      res.json({ ok: true, deleted, status: sqliteStore.getStatus() });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to delete agent memory.';
      res.status(400).json({ error: msg });
    }
  });

  // =========================================================================
  // REAL DISK AUDIO & 4-STEM MEDIA ROUTES (Zero Fake Fallbacks)
  // =========================================================================
  const mediaRootDir = resolveProjectMediaRootDir(sqliteStore.dbPath);
  const IMMUTABLE_MEDIA_CACHE_CONTROL = 'private, max-age=31536000, immutable';

  app.get('/api/media/:projectId/manifest', async (req, res) => {
    try {
      const manifest = await inspectProjectAudioManifest(
        req.params.projectId,
        mediaRootDir
      );
      res.json(manifest);
    } catch (err: unknown) {
      const status = err instanceof MediaValidationError ? err.statusCode : 500;
      const msg =
        err instanceof Error ? err.message : 'Failed to inspect project audio.';
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/media/:projectId/file/:fileName', async (req, res) => {
    try {
      const resolved = await resolveProjectAudioFilePath(
        req.params.projectId,
        req.params.fileName,
        mediaRootDir
      );
      if (!resolved) {
        res.status(404).json({ error: 'Audio file not found on disk.' });
        return;
      }
      res.setHeader('Content-Type', resolved.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(resolved.absPath);
    } catch (err: unknown) {
      const status = err instanceof MediaValidationError ? err.statusCode : 500;
      const msg =
        err instanceof Error ? err.message : 'Failed to serve project audio.';
      res.status(status).json({ error: msg });
    }
  });

  const mediaAudioRawParser = express.raw({
    type: ['audio/*', 'application/octet-stream'],
    limit: '80mb',
  });

  app.post(
    '/api/media/:projectId/upload',
    (req, res, next) => {
      mediaAudioRawParser(req, res, (err?: unknown) => {
        if (err) {
          const tooLarge =
            typeof err === 'object' &&
            err !== null &&
            (err as { type?: string }).type === 'entity.too.large';
          res.status(tooLarge ? 413 : 400).json({
            error: tooLarge
              ? 'Uploaded audio file is too large. Max is 80 MB.'
              : 'Could not read the uploaded audio body.',
          });
          return;
        }
        next();
      });
    },
    async (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body)) {
          throw new MediaValidationError(
            'Binary audio upload body is required.',
            400
          );
        }
        const queryFileName = parseSingleQueryParam(
          req.query.filename,
          'filename'
        );
        const rawFileName =
          queryFileName !== undefined
            ? queryFileName
            : String(req.headers['x-file-name'] ?? '');
        const slot = parseSingleQueryParam(req.query.slot, 'slot', {
          defaultValue: 'master',
        });

        const manifest = await saveUploadedProjectAudio({
          projectId: req.params.projectId,
          rawFileName,
          slot,
          bytes: req.body,
          mediaRootDir,
        });
        res.json({ ok: true, manifest });
      } catch (err: unknown) {
        if (err instanceof DomainValidationError) {
          res.status(err.statusCode).json(err.toHttpErrorBody());
          return;
        }
        const status = err instanceof MediaValidationError ? err.statusCode : 500;
        const msg =
          err instanceof Error ? err.message : 'Audio upload failed.';
        res.status(status).json({ error: msg });
      }
    }
  );

  const controlVideoRawParser = express.raw({
    type: [...CONTROL_VIDEO_ALLOWED_CONTENT_TYPES],
    limit: '25mb',
  });

  app.post(
    '/api/media/:projectId/control-videos',
    (req, res, next) => {
      const rawContentType = req.headers['content-type'];
      const mimeType =
        typeof rawContentType === 'string'
          ? rawContentType.split(';')[0]?.trim().toLowerCase() ?? ''
          : '';
      if (
        !CONTROL_VIDEO_ALLOWED_CONTENT_TYPES.includes(
          mimeType as (typeof CONTROL_VIDEO_ALLOWED_CONTENT_TYPES)[number]
        )
      ) {
        res.status(415).json({
          error:
            'Unsupported Media Type. Control video uploads require Content-Type: video/webm.',
        });
        return;
      }
      controlVideoRawParser(req, res, (err?: unknown) => {
        if (err) {
          const tooLarge =
            typeof err === 'object' &&
            err !== null &&
            (err as { type?: string }).type === 'entity.too.large';
          res.status(tooLarge ? 413 : 400).json({
            error: tooLarge
              ? 'Uploaded control video is too large. Max is 25 MB.'
              : 'Could not read the uploaded control video body.',
          });
          return;
        }
        next();
      });
    },
    async (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body)) {
          throw new MediaValidationError(
            'Binary WebM control video upload body is required.',
            400
          );
        }
        const saved = await saveUploadedControlVideo({
          projectId: req.params.projectId,
          bytes: req.body,
          mediaRootDir,
          randomHex24: randomBytes(12).toString('hex'),
        });
        res.json({ ok: true, video: saved });
      } catch (err: unknown) {
        const status = err instanceof MediaValidationError ? err.statusCode : 500;
        const msg =
          err instanceof Error ? err.message : 'Control video upload failed.';
        res.status(status).json({ error: msg });
      }
    }
  );

  app.get('/api/media/:projectId/control-videos/:fileName', async (req, res) => {
    try {
      const resolved = await resolveControlVideoFilePath(
        req.params.projectId,
        req.params.fileName,
        mediaRootDir
      );
      if (!resolved) {
        res.status(404).json({ error: 'Control video not found on disk.' });
        return;
      }
      res.setHeader('Content-Type', 'video/webm');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', IMMUTABLE_MEDIA_CACHE_CONTROL);
      res.sendFile(resolved.absPath, { cacheControl: false });
    } catch (err: unknown) {
      const status = err instanceof MediaValidationError ? err.statusCode : 500;
      const msg =
        err instanceof Error ? err.message : 'Failed to serve control video.';
      res.status(status).json({ error: msg });
    }
  });

  // =========================================================================
  // AI CREATIVE EDITOR (PROPOSE-THEN-APPLY, ZERO SILENT SQLITE WRITES)
  // & LOCAL FFMPEG DUAL-MASTER (16:9 + 9:16) STITCHER + RANGE 206 STREAMING
  // =========================================================================
  app.post('/api/jarvis/edit-timeline', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        direction?: unknown;
        scenes?: unknown;
        durationSec?: unknown;
        bpm?: unknown;
        currentColorLook?: unknown;
        stemEnvelopes?: unknown;
        ops?: unknown;
      };

      const scenes = parseTimelineScenesInput(body.scenes, 'scenes');

      const direction =
        typeof body.direction === 'string' ? body.direction.trim().slice(0, 600) : '';
      let parsedOps: AiTimelineEditOp[] | undefined;
      if (body.ops !== undefined) {
        parsedOps = parseAiTimelineEditOps(body.ops, 'ops');
      }

      if (!direction && (!parsedOps || parsedOps.length === 0)) {
        res.status(400).json({
          error:
            'Provide either a plain-English editing direction or explicit AI edit operations.',
          field: 'direction',
        });
        return;
      }

      const durationSec = parseTimelineDurationSec(
        body.durationSec,
        'durationSec',
        { defaultValue: 180 }
      );
      const bpm = parseTimelineBpm(body.bpm, 'bpm', { defaultValue: 96 });
      const stemEnvelopes: StemEnvelopeMap | null = parseStemEnvelopes(
        body.stemEnvelopes,
        'stemEnvelopes'
      );

      const proposal = buildAiTimelineEditProposal({
        direction,
        scenes,
        durationSec,
        bpm,
        currentColorLook:
          typeof body.currentColorLook === 'string'
            ? body.currentColorLook
            : undefined,
        stemEnvelopes,
        ops: parsedOps,
      });

      res.json({ ok: true, proposal });
    } catch (err: unknown) {
      if (err instanceof DomainValidationError) {
        res.status(err.statusCode).json(err.toHttpErrorBody());
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to build AI timeline edit proposal.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/film/:projectId/masters', async (req, res) => {
    try {
      const masters = await inspectStitchedMasters({
        dbPath: sqliteStore.dbPath,
        projectId: req.params.projectId,
      });
      res.json({ ok: true, ...masters });
    } catch (err: unknown) {
      const status =
        err instanceof FilmStitchError || err instanceof MediaValidationError
          ? err.statusCode
          : 500;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to inspect stitched master files.';
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/film/:projectId/stitch-master', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        aspect?: unknown;
        scenes?: unknown;
        colorLook?: unknown;
      };
      const aspect = parseMasterAspect(body.aspect, 'aspect');
      if (!Array.isArray(body.scenes) || body.scenes.length === 0) {
        res.status(422).json({
          error: 'Cannot stitch master video: timeline has no scenes.',
        });
        return;
      }
      const scenes = parseTimelineScenesInput(body.scenes, 'scenes');

      const master = await stitchFilmMasterMp4({
        dbPath: sqliteStore.dbPath,
        projectId: req.params.projectId,
        aspect,
        scenes,
        colorLook: body.colorLook,
      });

      res.json({ ok: true, master });
    } catch (err: unknown) {
      if (err instanceof DomainValidationError) {
        res.status(err.statusCode).json(err.toHttpErrorBody());
        return;
      }
      if (err instanceof FilmStitchError) {
        res.status(err.statusCode).json({
          error: err.message,
          ...(err.missingBeats ? { missingBeats: err.missingBeats } : {}),
        });
        return;
      }
      if (err instanceof MediaValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const msg =
        err instanceof Error ? err.message : 'Failed to stitch master video.';
      res.status(500).json({ error: msg });
    }
  });

  const captionRawParser = express.raw({
    type: [...CAPTION_ALLOWED_CONTENT_TYPES],
    limit: MAX_CAPTION_UPLOAD_BYTES,
  });

  app.post(
    '/api/film/:projectId/captions',
    (req, res, next) => {
      const rawContentType = req.headers['content-type'];
      const mimeType =
        typeof rawContentType === 'string'
          ? rawContentType.split(';')[0]?.trim().toLowerCase() ?? ''
          : '';
      if (
        !CAPTION_ALLOWED_CONTENT_TYPES.includes(
          mimeType as (typeof CAPTION_ALLOWED_CONTENT_TYPES)[number]
        )
      ) {
        res.status(415).json({
          error:
            'Unsupported Media Type. WebVTT caption uploads require Content-Type: text/vtt or text/plain.',
        });
        return;
      }
      captionRawParser(req, res, (err?: unknown) => {
        if (err) {
          const tooLarge =
            typeof err === 'object' &&
            err !== null &&
            (err as { type?: string }).type === 'entity.too.large';
          res.status(tooLarge ? 413 : 400).json({
            error: tooLarge
              ? `Uploaded WebVTT caption file is too large. Max is ${Math.round(MAX_CAPTION_UPLOAD_BYTES / 1024)} KiB.`
              : 'Could not read the uploaded WebVTT caption body.',
          });
          return;
        }
        next();
      });
    },
    async (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body)) {
          throw new FilmStitchError(
            'WebVTT caption upload body is required.',
            400
          );
        }
        const rawAspect =
          typeof req.query.aspect === 'string'
            ? req.query.aspect.trim()
            : undefined;
        let aspect: 'shared' | '16:9' | '9:16' | undefined;
        if (rawAspect === 'shared' || rawAspect === undefined || rawAspect === '') {
          aspect = 'shared';
        } else if (rawAspect === '16:9' || rawAspect === '9:16') {
          aspect = rawAspect;
        } else {
          throw new FilmStitchError(
            'Invalid caption aspect query parameter. Allowed: shared, 16:9, or 9:16.',
            400
          );
        }
        const rawFileName =
          typeof req.query.fileName === 'string' && req.query.fileName.trim()
            ? req.query.fileName.trim()
            : undefined;

        const caption = await saveMasterCaptionVtt({
          dbPath: sqliteStore.dbPath,
          projectId: req.params.projectId,
          bytes: req.body,
          fileName: rawFileName,
          aspect,
        });
        const masters = await inspectStitchedMasters({
          dbPath: sqliteStore.dbPath,
          projectId: req.params.projectId,
        });
        res.json({ ok: true, caption, ...masters });
      } catch (err: unknown) {
        const status =
          err instanceof FilmStitchError || err instanceof MediaValidationError
            ? err.statusCode
            : 500;
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed to save WebVTT caption file.';
        res.status(status).json({ error: msg });
      }
    }
  );

  app.get('/api/film/:projectId/master/:fileName', async (req, res) => {
    try {
      const resolved = await resolveStitchedMasterOrCaptionFilePath({
        dbPath: sqliteStore.dbPath,
        projectId: req.params.projectId,
        fileName: req.params.fileName,
      });
      if (!resolved) {
        res.status(404).json({
          error: 'Stitched master asset not found on disk.',
        });
        return;
      }

      const totalSize = resolved.sizeBytes;
      res.setHeader('Content-Type', resolved.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (req.query.download === '1' || req.query.download === 'true') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${resolved.fileName}"`
        );
      }

      if (resolved.kind === 'captions') {
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Content-Length', String(totalSize));
        res.sendFile(resolved.absPath);
        return;
      }

      res.setHeader('Accept-Ranges', 'bytes');

      const rangeHeader = req.headers.range;
      if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.status(416);
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          res.end();
          return;
        }
        const startStr = match[1] ?? '';
        const endStr = match[2] ?? '';
        let start = startStr ? Number.parseInt(startStr, 10) : 0;
        let end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;
        if (!startStr && endStr) {
          const suffixLen = Number.parseInt(endStr, 10);
          start = Math.max(0, totalSize - suffixLen);
          end = totalSize - 1;
        }
        if (
          !Number.isFinite(start) ||
          !Number.isFinite(end) ||
          start < 0 ||
          start >= totalSize ||
          end < start
        ) {
          res.status(416);
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          res.end();
          return;
        }
        end = Math.min(end, totalSize - 1);
        const chunkSize = end - start + 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(chunkSize));
        const stream = fs.createReadStream(resolved.absPath, { start, end });
        pipeMasterVideoStream(stream, res);
        return;
      }

      res.setHeader('Content-Length', String(totalSize));
      const stream = fs.createReadStream(resolved.absPath);
      pipeMasterVideoStream(stream, res);
    } catch (err: unknown) {
      const status =
        err instanceof FilmStitchError || err instanceof MediaValidationError
          ? err.statusCode
          : 500;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to stream stitched master video.';
      res.status(status).json({ error: msg });
    }
  });

  // =========================================================================
  // CONTINUITY VAULT IMAGES (real uploads on disk, PNG/JPEG/WEBP, max 10 MB)
  // Stored at <dirname(active DB)>/media/vault/<studioId>/ with server-generated names.
  // =========================================================================
  const vaultImageRootDir = resolveVaultImageRootDir(sqliteStore.dbPath);
  const VAULT_IMAGE_ALLOWED_CONTENT_TYPES = [
    'image/png',
    'image/jpeg',
    'image/webp',
  ] as const;
  const vaultImageRawParser = express.raw({
    type: [...VAULT_IMAGE_ALLOWED_CONTENT_TYPES],
    limit: '25mb',
  });

  app.post(
    '/api/vault/images/upload',
    (req, res, next) => {
      const rawContentType = req.headers['content-type'];
      const mimeType =
        typeof rawContentType === 'string'
          ? rawContentType.split(';')[0]?.trim().toLowerCase() ?? ''
          : '';
      if (
        !VAULT_IMAGE_ALLOWED_CONTENT_TYPES.includes(
          mimeType as (typeof VAULT_IMAGE_ALLOWED_CONTENT_TYPES)[number]
        )
      ) {
        res.status(415).json({
          error:
            'Unsupported Media Type. Vault image uploads require Content-Type: image/png, image/jpeg, or image/webp.',
        });
        return;
      }
      vaultImageRawParser(req, res, (err?: unknown) => {
        if (err) {
          const tooLarge =
            typeof err === 'object' &&
            err !== null &&
            (err as { type?: string }).type === 'entity.too.large';
          res.status(tooLarge ? 413 : 400).json({
            error: tooLarge
              ? 'Image is too big. Max is 10 MB.'
              : 'Could not read the uploaded image body.',
          });
          return;
        }
        next();
      });
    },
    async (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body)) {
          throw new MediaValidationError(
            'Binary image upload body is required.',
            400
          );
        }
        const saved = await saveUploadedVaultImage({
          studioId: req.query.studioId,
          bytes: req.body,
          vaultRootDir: vaultImageRootDir,
          randomHex24: randomBytes(12).toString('hex'),
        });
        res.json({ ok: true, image: saved });
      } catch (err: unknown) {
        const status = err instanceof MediaValidationError ? err.statusCode : 500;
        const msg = err instanceof Error ? err.message : 'Image upload failed.';
        res.status(status).json({ error: msg });
      }
    }
  );

  app.get('/api/vault/images/:studioId/:fileName', async (req, res) => {
    try {
      const resolved = await resolveVaultImageFilePath(
        req.params.studioId,
        req.params.fileName,
        vaultImageRootDir
      );
      if (!resolved) {
        res.status(404).json({ error: 'Vault image not found on disk.' });
        return;
      }
      res.setHeader('Content-Type', resolved.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', IMMUTABLE_MEDIA_CACHE_CONTROL);
      res.sendFile(resolved.absPath, { cacheControl: false });
    } catch (err: unknown) {
      const status = err instanceof MediaValidationError ? err.statusCode : 500;
      const msg =
        err instanceof Error ? err.message : 'Failed to serve vault image.';
      res.status(status).json({ error: msg });
    }
  });

  if (frontendServing.mode === 'vite-dev') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(createPreVitePathGuardMiddleware(__dirname));
    app.use(vite.middlewares);
  } else {
    app.use(express.static(frontendServing.distDir));
    app.get('*', (_req, res) => {
      res.sendFile(frontendServing.distIndexPath);
    });
  }

  const HOST = authConfig.host;

  app.listen(PORT, HOST, () => {
    const authMode = authConfig.authEnabled
      ? 'enabled'
      : 'disabled (local loopback)';
    console.log(
      `NorthBarn Studio Hub running at http://${HOST}:${PORT} (API auth: ${authMode}, SQLite WAL: ${sqliteStore.dbPath})`
    );
  });
}

startServer();
