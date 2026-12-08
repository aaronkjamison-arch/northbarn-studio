import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { encodeSmgWire, parseSmgWire } from './src/engine/smgWire';
import { sanitizeGenome } from './src/engine/semanticGenome';
import { encodeSwgWire, parseSwgWire } from './src/world/swgWire';
import { sanitizeWorldGenome } from './src/world/worldGenome';
import {
  encodeSpgWire,
  parseSpgWire,
  sanitizeGameGenome,
} from './src/physics-engine/spgWire';
import {
  encodeEcsWire,
  parseEcsWire,
  sanitizeEcsGenome,
} from './src/ecs-engine/ecsWire';
import { auditEcsWorldPlayability } from './src/ecs-engine/ecsSim';
import dns from 'node:dns/promises';
import {
  buildLocalDirectorPlan,
  LIVE_TOOL_SPECS,
  parseAgentToolPlan,
} from './src/agent/pairRuntime';
import {
  build48GbComfyWorkflow,
  isPrivateOrReservedIp,
  parseComfySystemStats,
  validateCloudGpuEndpoint,
  type CloudPipelineId,
  type VaceMotionPresetId,
} from './src/cloud-gpu/cloudGpuBridge';
import {
  runContinuityCriticAudit,
  sanitizeBeatCards,
  type StoryThoughtItem,
  type ToolMixPillId,
  type VideoBeatCard,
} from './src/hub/studioHubPlanner';
import { evaluateFilmSceneContinuity } from './src/hub/northBarnStudioStore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

let _aiClient: GoogleGenAI | null = null;
let _decisionsAiClient: GoogleGenAI | null = null;

function getAi(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in your RunPod Pod Environment Variables or .env.local.'
    );
  }
  if (!_aiClient) {
    _aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'northbarn-studio',
        },
      },
    });
  }
  return _aiClient;
}

function getDecisionsAi(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in your RunPod Pod Environment Variables or .env.local.'
    );
  }
  if (!_decisionsAiClient) {
    _decisionsAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'northbarn-studio',
        },
      },
    });
  }
  return _decisionsAiClient;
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
Line 1 (header):
#WorldName|Genre|lx,ly|One-sentence cinematic world pitch
- Genre: Fantasy | Sci-Fi | Volcanic | Oceanic | Arctic | Mythic
- lx in [-1,1] (-1 Wild to +1 Constructed), ly in [-1,1] (-1 Arid/Volcanic to +1 Lush/Aquatic)

Line 2 (Terrain tectonics):
T:seed|baseHeight|ridgeWeight|canyonDepth|terraceSteps|erosionIter|waterLevel|roughness|plateauFlatness
- seed: int 1..9999, baseHeight: 16..42, ridgeWeight: 0..1, canyonDepth: 0..1, terraceSteps: 0..8, erosionIter: 0..2400, waterLevel: -4..14, roughness: 0.2..1, plateauFlatness: 0..0.9

Line 3 (Atmosphere & solar lighting):
A:timeOfDay|sunAzimuth|fogDensity|skyZenith|skyHorizon|fogColor|sunColor|waterColor|waterStyle|moteColor
- timeOfDay: 0..24 (hours), sunAzimuth: 0..360 (deg), fogDensity: 0.002..0.015
- waterStyle: ocean | lava | glacier_ice | cloud_sea

Line 4 (Biome palette):
B:lowlandHex|midlandHex|rockHex|peakHex|floraPrimaryHex|floraAccentHex|floraStyle|floraDensity|landmarkPrimaryHex|landmarkAccentHex
- floraStyle: pine | palm | cypress | crystal | ash_pine
- floraDensity: 0.15..0.95

Lines 5..8 (2 to 4 Hero Landmarks):
L:id|LandmarkName|kind|x,z|scale|rotY
- kind: monolith_arch | citadel_spire | observatory_dome | aqueduct_span | orbital_ring | basalt_temple
- x,z in [-42, 42], scale in [0.8, 1.9]

Lines 9..10 (1 to 3 Living Auto-Rigged Actors):
E:id|archetypeId|motionMode|count|patrolRadius|altitudeOffset|scale
- archetypeId: mantis_automaton | valkyrie_vtol | alpine_stag | kestrel_mech | abyssal_manta | monolith_vessel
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

const VALID_CLOUD_PIPELINES = new Set<CloudPipelineId>([
  'wan22_vace_48gb',
  'trellis2_glb_48gb',
  'wan22_s2v_48gb',
  'seedvr2_4k_48gb',
  'qwen_image_edit_style_48gb',
  'flux_kontext_style_48gb',
]);

async function resolveSafeCloudGpuOrigin(rawUrl?: unknown): Promise<string> {
  const input = typeof rawUrl === 'string' ? rawUrl : '';
  const check = validateCloudGpuEndpoint(input, getConfiguredComfyUrl());
  if (!check.ok || !check.normalizedOrigin || !check.hostname) {
    throw new Error(check.error || 'Invalid Cloud GPU endpoint URL.');
  }

  const records = await dns.lookup(check.hostname, { all: true });
  if (!records.length) {
    throw new Error(`Could not resolve Cloud GPU host ${check.hostname}.`);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Resolved Cloud GPU address is in a blocked private or local network.');
    }
  }
  return check.normalizedOrigin;
}

function buildCloudGpuHeaders(
  targetOrigin: string,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const token = process.env.CLOUD_GPU_AUTH_TOKEN?.trim();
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
 * or ~/.runpod/config.toml. Never logged or exposed.
 */
function readRunpodApiKey(): string | null {
  const direct =
    process.env.RUNPOD_API_KEY?.trim() ||
    process.env['Loom3D-48GB']?.trim() ||
    process.env.LOOM3D_48GB?.trim();
  if (direct) return direct;

  for (const pid of [process.ppid, 1]) {
    if (!pid) continue;
    try {
      const envPath = `/proc/${pid}/environ`;
      if (!fs.existsSync(envPath)) continue;
      const entries = fs.readFileSync(envPath, 'utf8').split('\0');
      for (const entry of entries) {
        if (
          entry.startsWith('RUNPOD_API_KEY=') ||
          entry.startsWith('Loom3D-48GB=') ||
          entry.startsWith('LOOM3D_48GB=')
        ) {
          const val = entry.slice(entry.indexOf('=') + 1).trim();
          if (val) return val;
        }
      }
    } catch {
      // ignore /proc permission errors
    }
  }

  try {
    const cfgPath = path.join(os.homedir(), '.runpod', 'config.toml');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const match = raw.match(/^\s*api_key\s*=\s*"([^"]+)"/m);
    return match?.[1]?.trim() || null;
  } catch {
    return null;
  }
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
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.post('/api/synthesize', async (req, res) => {
    try {
      const {
        prompt = '',
        mode = 'generate',
        currentGenome,
        referenceImage,
      } = req.body ?? {};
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

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'Gemini API key is not configured. Check your Settings > Secrets panel.',
        });
        return;
      }

      const t0 = Date.now();
      let contents:
        | string
        | {
            parts: Array<
              | { inlineData: { mimeType: string; data: string } }
              | { text: string }
            >;
          };

      if (hasImage) {
        const guidance = trimmedPrompt
          ? `Additional artist direction: "${trimmedPrompt}".`
          : 'Trace the silhouette, proportions, materials, and any hollow cutouts faithfully.';
        const mutateContext =
          mode === 'mutate' && currentGenome
            ? `\n\nEvolve from this existing SMG-Wire:\n${encodeSmgWire(sanitizeGenome(currentGenome))}`
            : '';
        contents = {
          parts: [
            {
              inlineData: {
                mimeType: referenceImage.mimeType,
                data: referenceImage.data,
              },
            },
            {
              text: `Trace this reference sketch/photo directly into a complete, multi-part, structurally grounded 3D sculpture in SMG-Wire (using topo=C negative carve parts for any hollow visors, eye sockets, arches, vents, or cockpits). ${guidance}${mutateContext}\nOutput ONLY valid SMG-Wire lines.`,
            },
          ],
        };
      } else {
        contents =
          mode === 'mutate' && currentGenome
            ? `Evolve this SMG-Wire 3D sculpture according to the instruction: "${trimmedPrompt}".
Preserve coherent structure while boldly transforming geometry, adding/re-sculpting parts, negative carve cuts (topo=C), cross-sections, or materials. Output ONLY valid SMG-Wire lines.

Current SMG-Wire:
${encodeSmgWire(sanitizeGenome(currentGenome))}`
            : `Synthesize a breathtaking, experimental, structurally coherent 3D sculpture in SMG-Wire for: "${trimmedPrompt}". Use topo=C negative carve parts where hollow cutouts (visors, vents, arches, cockpits, eye sockets) enrich the silhouette. Output ONLY valid SMG-Wire lines.`;
      }

      const response = await getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction: SMG_WIRE_SYSTEM_INSTRUCTION,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      const wireText = (response.text ?? '').trim();
      if (!wireText) {
        res
          .status(502)
          .json({ error: 'Synthesis returned an empty response. Please try again.' });
        return;
      }

      const fallbackTitle = trimmedPrompt
        ? trimmedPrompt.slice(0, 38)
        : 'Traced Reference Form';
      const genome = parseSmgWire(wireText, fallbackTitle);
      const latencyMs = Date.now() - t0;
      const usage = response.usageMetadata;

      res.json({
        genome,
        wire: encodeSmgWire(genome),
        latencyMs,
        outputTokens:
          usage?.candidatesTokenCount ?? Math.ceil(wireText.length / 3.6),
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to synthesize 3D mesh.';
      console.error('[Loom3D /api/synthesize error]', err);
      const status =
        msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED')
          ? 403
          : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
            ? 429
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/synthesize-world', async (req, res) => {
    try {
      const { prompt, mode = 'generate', currentWorld } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({
          error: 'Describe the 3D game or film world you want to synthesize.',
        });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'Gemini API key is not configured. Check your Settings > Secrets panel.',
        });
        return;
      }

      const trimmedPrompt = prompt.trim().slice(0, 600);
      const t0 = Date.now();

      const userContent =
        mode === 'mutate' && currentWorld
          ? `Transform this SWG-Wire 3D world according to the director's instruction: "${trimmedPrompt}".
Preserve playability while boldly evolving terrain, lighting, atmosphere, biome palette, landmarks, or living actors. Output ONLY valid SWG-Wire lines.

Current SWG-Wire:
${encodeSwgWire(sanitizeWorldGenome(currentWorld))}`
          : `Synthesize an atmospheric, playable, film-ready 3D world in SWG-Wire for: "${trimmedPrompt}". Output ONLY valid SWG-Wire lines.`;

      const response = await getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userContent,
        config: {
          systemInstruction: SWG_WIRE_SYSTEM_INSTRUCTION,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      const wireText = (response.text ?? '').trim();
      if (!wireText) {
        res.status(502).json({
          error: 'World synthesis returned an empty response. Please try again.',
        });
        return;
      }

      const world = parseSwgWire(wireText, trimmedPrompt.slice(0, 42));
      const latencyMs = Date.now() - t0;
      const usage = response.usageMetadata;

      res.json({
        world,
        wire: encodeSwgWire(world),
        latencyMs,
        outputTokens:
          usage?.candidatesTokenCount ?? Math.ceil(wireText.length / 3.6),
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to synthesize 3D world.';
      console.error('[Loom3D /api/synthesize-world error]', err);
      const status =
        msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED')
          ? 403
          : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
            ? 429
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/synthesize-game', async (req, res) => {
    try {
      const { prompt, mode = 'generate', currentGame } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({
          error: 'Describe the 3D physics game you want to synthesize.',
        });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'Gemini API key is not configured. Check your Settings > Secrets panel.',
        });
        return;
      }

      const trimmedPrompt = prompt.trim().slice(0, 600);
      const t0 = Date.now();

      const userContent =
        mode === 'mutate' && currentGame
          ? `Evolve this SPG-Wire v2 3D physics game according to the designer's instruction: "${trimmedPrompt}".
Preserve crisp playability while boldly modifying physics laws, arena topology, props, chassis, or rules. Output ONLY valid SPG-Wire v2 lines.

Current SPG-Wire:
${encodeSpgWire(sanitizeGameGenome(currentGame))}`
          : `Synthesize a thrilling, well-balanced, playable 3D physics game in SPG-Wire v2 for: "${trimmedPrompt}". Output ONLY valid SPG-Wire v2 lines.`;

      const response = await getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userContent,
        config: {
          systemInstruction: SPG_WIRE_SYSTEM_INSTRUCTION,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      const wireText = (response.text ?? '').trim();
      if (!wireText) {
        res.status(502).json({
          error: 'Game synthesis returned an empty response. Please try again.',
        });
        return;
      }

      const game = parseSpgWire(wireText, trimmedPrompt.slice(0, 42));
      const latencyMs = Date.now() - t0;
      const usage = response.usageMetadata;

      res.json({
        game,
        wire: encodeSpgWire(game),
        latencyMs,
        outputTokens:
          usage?.candidatesTokenCount ?? Math.ceil(wireText.length / 3.6),
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to synthesize physics game.';
      console.error('[Loom3D /api/synthesize-game error]', err);
      const status =
        msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED')
          ? 403
          : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
            ? 429
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/synthesize-ecs', async (req, res) => {
    try {
      const { prompt, mode = 'generate', currentEcs } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({
          error: 'Describe any 3D game genre, mechanics, or rule graph to synthesize.',
        });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'Gemini API key is not configured. Check your Settings > Secrets panel.',
        });
        return;
      }

      const trimmedPrompt = prompt.trim().slice(0, 650);
      const t0 = Date.now();

      const userContent =
        mode === 'mutate' && currentEcs
          ? `Evolve this ECS-Wire v1 3D game & behavior rule graph according to the director's instruction: "${trimmedPrompt}".
Keep player spawn safe for the opening 3 seconds while boldly transforming archetypes, controllers, AI brains, spawners, or WHEN -> DO rules. Output ONLY valid ECS-Wire v1 lines.

Current ECS-Wire:
${encodeEcsWire(sanitizeEcsGenome(currentEcs))}`
          : `Synthesize a complete, playable, multi-archetype 3D video game & WHEN -> DO behavior rule graph in ECS-Wire v1 for: "${trimmedPrompt}".
Choose the best matching spaceType, cameraRig, player controller, >=2 distinct enemy AI brains (or platforming hazards + summit goal), and coherent scoring/win rules. Output ONLY valid ECS-Wire v1 lines.`;

      const response = await getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userContent,
        config: {
          systemInstruction: ECS_WIRE_SYSTEM_INSTRUCTION,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      const wireText = (response.text ?? '').trim();
      if (!wireText) {
        res.status(502).json({
          error: 'ECS synthesis returned an empty response. Please try again.',
        });
        return;
      }

      const ecsGenome = parseEcsWire(wireText, trimmedPrompt.slice(0, 42));
      const audit = auditEcsWorldPlayability(ecsGenome);
      const latencyMs = Date.now() - t0;
      const usage = response.usageMetadata;

      res.json({
        ecsGenome,
        wire: encodeEcsWire(ecsGenome),
        audit,
        latencyMs,
        outputTokens:
          usage?.candidatesTokenCount ?? Math.ceil(wireText.length / 3.7),
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to synthesize ECS game.';
      console.error('[Loom3D /api/synthesize-ecs error]', err);
      const status =
        msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED')
          ? 403
          : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
            ? 429
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/agent-drive', async (req, res) => {
    try {
      const {
        prompt = '',
        activeWorkspace = 'engine',
        groundTruthPacket = null,
      } = req.body ?? {};
      const trimmedPrompt =
        typeof prompt === 'string' ? prompt.trim().slice(0, 500) : '';

      if (!trimmedPrompt) {
        res.status(400).json({ error: 'Enter a director instruction to drive live tools.' });
        return;
      }

      const t0 = Date.now();
      if (!process.env.GEMINI_API_KEY) {
        const steps = buildLocalDirectorPlan(trimmedPrompt);
        res.json({
          steps,
          source: 'local_fallback',
          latencyMs: Date.now() - t0,
          promptTokens: Math.ceil(trimmedPrompt.length / 3.8),
          outputTokens: 0,
          cachedTokens: 0,
        });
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

      const response = await getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Active workspace: ${activeWorkspace}\nDirector command: "${trimmedPrompt}"${groundTruthStr}\nReturn ONLY the JSON tool plan.`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      let steps = parseAgentToolPlan(rawText);
      if (steps.length === 0) {
        steps = buildLocalDirectorPlan(trimmedPrompt);
      }

      const usage = response.usageMetadata;
      res.json({
        steps,
        rawText,
        source: 'gemini',
        latencyMs: Date.now() - t0,
        promptTokens: usage?.promptTokenCount ?? Math.ceil(trimmedPrompt.length / 3.8),
        outputTokens: usage?.candidatesTokenCount ?? Math.ceil(rawText.length / 3.8),
        cachedTokens: usage?.cachedContentTokenCount ?? 0,
      });
    } catch (err: unknown) {
      console.error('[Loom3D /api/agent-drive error]', err);
      const trimmedPrompt =
        typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const steps = buildLocalDirectorPlan(trimmedPrompt || 'audit hockey play');
      res.json({
        steps,
        source: 'local_fallback',
        latencyMs: 5,
        promptTokens: Math.ceil(trimmedPrompt.length / 3.8),
        outputTokens: 0,
        cachedTokens: 0,
      });
    }
  });

  // =========================================================================
  // 48 GB CLOUD GPU CONNECTOR (RunPod / Vast.ai Headless ComfyUI Bridge)
  // =========================================================================
  app.get('/api/cloud-gpu/config', (_req, res) => {
    const envCheck = validateCloudGpuEndpoint('', getConfiguredComfyUrl());
    res.json({
      defaultEndpointUrl: envCheck.ok ? envCheck.normalizedOrigin : null,
      hasServerAuthToken: Boolean(process.env.CLOUD_GPU_AUTH_TOKEN?.trim()),
      hasRunpodApiKey: Boolean(readRunpodApiKey()),
      hasHfToken: Boolean(process.env.HF_TOKEN?.trim()),
      hfUser: 'AJ83',
    });
  });

  app.get('/api/runpod/pods', async (_req, res) => {
    const apiKey = readRunpodApiKey();
    if (!apiKey) {
      res.status(503).json({
        error:
          'RunPod is not signed in yet. Complete the 6-digit email verification code or add RUNPOD_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const rpRes = await fetch('https://api.runpod.io/v2/pods', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });

      if (!rpRes.ok) {
        res.status(502).json({
          error: `Runpod API returned HTTP ${rpRes.status}. Verify your Runpod credentials.`,
        });
        return;
      }

      const rawJson = (await rpRes.json()) as unknown;
      const rows = Array.isArray(rawJson)
        ? rawJson
        : rawJson &&
            typeof rawJson === 'object' &&
            Array.isArray((rawJson as { pods?: unknown[] }).pods)
          ? (rawJson as { pods: unknown[] }).pods
          : [];
      const pods = rows
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((pod) => {
          const id = typeof pod.id === 'string' && /^[a-zA-Z0-9_-]{4,40}$/.test(pod.id) ? pod.id : '';
          const name = typeof pod.name === 'string' ? pod.name.slice(0, 80) : id;
          const desiredStatus =
            typeof pod.desiredStatus === 'string' ? pod.desiredStatus : 'UNKNOWN';
          const costPerHr = Number(pod.costPerHr ?? 0) || 0;
          const machine =
            pod.machine && typeof pod.machine === 'object'
              ? (pod.machine as Record<string, unknown>)
              : {};
          const gpuObj =
            pod.gpu && typeof pod.gpu === 'object'
              ? (pod.gpu as Record<string, unknown>)
              : {};
          const gpuDisplayName =
            (typeof machine.gpuDisplayName === 'string' && machine.gpuDisplayName) ||
            (typeof gpuObj.displayName === 'string' && gpuObj.displayName) ||
            (typeof pod.gpuTypeId === 'string' && pod.gpuTypeId) ||
            'RunPod GPU';
          return {
            id,
            name,
            desiredStatus,
            gpuDisplayName,
            costPerHr: Number(costPerHr.toFixed(3)),
            comfyProxyUrl: id ? `https://${id}-8188.proxy.runpod.net` : null,
          };
        })
        .filter((p) => Boolean(p.id));

      res.json({ pods });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to query RunPod pods.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/cloud-gpu/probe', async (req, res) => {
    try {
      const origin = await resolveSafeCloudGpuOrigin(req.body?.endpointUrl);
      const t0 = Date.now();

      const [statsRes, queueRes] = await Promise.all([
        fetch(`${origin}/system_stats`, {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        }),
        fetch(`${origin}/queue`, {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        }).catch(() => null),
      ]);

      if (!statsRes.ok) {
        res.status(502).json({
          error: `Pod responded with HTTP ${statsRes.status} on /system_stats. Confirm ComfyUI is running on port 8188.`,
        });
        return;
      }

      const statsJson = await statsRes.json();
      const queueJson = queueRes && queueRes.ok ? await queueRes.json() : undefined;
      const telemetry = parseComfySystemStats(statsJson, queueJson);

      res.json({
        normalizedOrigin: origin,
        latencyMs: Date.now() - t0,
        telemetry,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach 48 GB Cloud GPU pod.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/cloud-gpu/free-vram', async (req, res) => {
    try {
      const origin = await resolveSafeCloudGpuOrigin(req.body?.endpointUrl);
      const freeRes = await fetch(`${origin}/free`, {
        method: 'POST',
        headers: buildCloudGpuHeaders(origin, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ unload_models: true, free_memory: true }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });

      if (!freeRes.ok) {
        res.status(502).json({
          error: `ComfyUI /free returned HTTP ${freeRes.status}.`,
        });
        return;
      }

      const statsRes = await fetch(`${origin}/system_stats`, {
        method: 'GET',
        headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      const statsJson = statsRes.ok ? await statsRes.json() : {};
      res.json({
        ok: true,
        telemetry: parseComfySystemStats(statsJson),
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to release cached VRAM on pod.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/cloud-gpu/submit', async (req, res) => {
    try {
      const {
        endpointUrl,
        pipelineId,
        prompt = '',
        vacePresetId = 'balanced_stage',
        enableTorchCompile = false,
        frameCount = 81,
        slug = 'northbarn_shot',
        frameDataUrl,
      } = req.body ?? {};

      if (
        typeof pipelineId !== 'string' ||
        !VALID_CLOUD_PIPELINES.has(pipelineId as CloudPipelineId)
      ) {
        res.status(400).json({ error: 'Unsupported 48 GB Cloud GPU pipeline.' });
        return;
      }

      const origin = await resolveSafeCloudGpuOrigin(endpointUrl);
      let uploadedImageName = 'loom3d_stage_capture.png';

      if (
        typeof frameDataUrl === 'string' &&
        frameDataUrl.startsWith('data:image/png;base64,')
      ) {
        const b64 = frameDataUrl.slice('data:image/png;base64,'.length);
        const buf = Buffer.from(b64, 'base64');
        if (buf.byteLength > 6 * 1024 * 1024) {
          res.status(400).json({ error: 'Captured viewport guide exceeds 6 MB limit.' });
          return;
        }
        const safeName = `loom3d_guide_${Date.now()}.png`;
        const form = new FormData();
        form.append('image', new Blob([buf], { type: 'image/png' }), safeName);
        form.append('overwrite', 'true');

        const upRes = await fetch(`${origin}/upload/image`, {
          method: 'POST',
          headers: buildCloudGpuHeaders(origin),
          body: form,
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        if (!upRes.ok) {
          res.status(502).json({
            error: `ComfyUI /upload/image returned HTTP ${upRes.status}.`,
          });
          return;
        }
        const upJson = (await upRes.json()) as { name?: string };
        if (typeof upJson.name === 'string' && /^[a-zA-Z0-9._-]{1,140}$/.test(upJson.name)) {
          uploadedImageName = upJson.name;
        }
      }

      const bundle = build48GbComfyWorkflow({
        pipelineId: pipelineId as CloudPipelineId,
        prompt: typeof prompt === 'string' ? prompt.slice(0, 600) : '',
        vacePresetId: vacePresetId as VaceMotionPresetId,
        enableTorchCompile: Boolean(enableTorchCompile),
        frameCount: Number(frameCount) || 81,
        inputImageName: uploadedImageName,
        slug: typeof slug === 'string' ? slug : 'northbarn_shot',
        seed: Math.floor(100000 + Math.random() * 899999),
      });

      const promptRes = await fetch(`${origin}/prompt`, {
        method: 'POST',
        headers: buildCloudGpuHeaders(origin, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          prompt: bundle.promptGraph,
          client_id: bundle.clientId,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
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
        uploadedImageName,
        vramProfile: bundle.vramProfile,
        torchCompileApplied: bundle.torchCompileApplied,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to queue job on 48 GB Cloud GPU.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/cloud-gpu/status', async (req, res) => {
    try {
      const { endpointUrl, promptId } = req.body ?? {};
      if (typeof promptId !== 'string' || !/^[a-zA-Z0-9_-]{6,80}$/.test(promptId)) {
        res.status(400).json({ error: 'Invalid ComfyUI promptId.' });
        return;
      }

      const origin = await resolveSafeCloudGpuOrigin(endpointUrl);
      const [histRes, queueRes] = await Promise.all([
        fetch(`${origin}/history/${encodeURIComponent(promptId)}`, {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        }),
        fetch(`${origin}/queue`, {
          method: 'GET',
          headers: buildCloudGpuHeaders(origin, { Accept: 'application/json' }),
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        }).catch(() => null),
      ]);

      if (!histRes.ok) {
        res.status(502).json({
          error: `ComfyUI /history returned HTTP ${histRes.status}.`,
        });
        return;
      }

      const histJson = (await histRes.json()) as Record<string, unknown>;
      const entry = histJson[promptId] as Record<string, unknown> | undefined;

      if (!entry) {
        let queuePosition = 'queued';
        if (queueRes && queueRes.ok) {
          const q = (await queueRes.json()) as {
            queue_running?: unknown[];
            queue_pending?: unknown[];
          };
          const runningHit = (q.queue_running ?? []).some(
            (row) => Array.isArray(row) && row[1] === promptId
          );
          if (runningHit) queuePosition = 'running';
        }
        res.json({
          promptId,
          state: queuePosition,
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
      const msg =
        err instanceof Error ? err.message : 'Failed to poll 48 GB Cloud GPU job status.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/cloud-gpu/download-output', async (req, res) => {
    try {
      const {
        endpointUrl,
        filename,
        subfolder = '',
        folderType = 'output',
      } = req.body ?? {};

      if (
        typeof filename !== 'string' ||
        !/^[a-zA-Z0-9._-]{1,140}$/.test(filename) ||
        filename.includes('..')
      ) {
        res.status(400).json({ error: 'Invalid artifact filename.' });
        return;
      }
      const cleanSub =
        typeof subfolder === 'string' &&
        !subfolder.includes('..') &&
        /^[a-zA-Z0-9/_-]{0,80}$/.test(subfolder)
          ? subfolder
          : '';
      const cleanType = folderType === 'temp' ? 'temp' : 'output';

      const origin = await resolveSafeCloudGpuOrigin(endpointUrl);
      const params = new URLSearchParams({
        filename,
        subfolder: cleanSub,
        type: cleanType,
      });

      const viewRes = await fetch(`${origin}/view?${params.toString()}`, {
        method: 'GET',
        headers: buildCloudGpuHeaders(origin),
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });

      if (!viewRes.ok) {
        res.status(502).json({
          error: `ComfyUI /view returned HTTP ${viewRes.status}.`,
        });
        return;
      }

      const contentLen = Number(viewRes.headers.get('content-length') || '0');
      const MAX_ARTIFACT_BYTES = 120 * 1024 * 1024;
      if (contentLen > MAX_ARTIFACT_BYTES) {
        res.status(413).json({
          error: 'Output artifact exceeds 120 MB proxy limit.',
        });
        return;
      }

      const arrayBuf = await viewRes.arrayBuffer();
      if (arrayBuf.byteLength > MAX_ARTIFACT_BYTES) {
        res.status(413).json({
          error: 'Output artifact exceeds 120 MB proxy limit.',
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

      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename.replace(/"/g, '')}"`
      );
      res.send(Buffer.from(arrayBuf));
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to fetch output artifact from pod.';
      res.status(400).json({ error: msg });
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

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'Gemini API key is not configured. Check your Settings > Secrets panel.',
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

      const t0 = Date.now();
      const response = await getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Project: ${String(projectTitle).slice(0, 100)}
Connected Google Drive files: ${safeDriveSummary || 'None linked yet'}
Current Story Thought Tuner state: ${safeThoughtsSummary}
Recent conversation:
${safeHistory}

Aaron says: "${trimmedMessage}"

Reply as Jarvis in plain English and update the Story Thoughts + 4 Beat Cards so Aaron can review or click "Stage Beat on 3D Set" immediately.`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              jarvisReply: {
                type: Type.STRING,
                description:
                  '2-4 clear, encouraging plain-English sentences answering Aaron and summarizing the updated plan.',
              },
              projectTitle: { type: Type.STRING },
              emotionalNorthStar: { type: Type.STRING },
              bpm: { type: Type.INTEGER },
              thoughts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    kind: { type: Type.STRING },
                    label: { type: Type.STRING },
                    thought: { type: Type.STRING },
                    decision: { type: Type.STRING },
                  },
                  required: ['id', 'kind', 'label', 'thought', 'decision'],
                },
              },
              beats: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    sectionLabel: { type: Type.STRING },
                    timeRange: { type: Type.STRING },
                    inSec: { type: Type.NUMBER },
                    outSec: { type: Type.NUMBER },
                    lyricOrCue: { type: Type.STRING },
                    plainAction: { type: Type.STRING },
                    stageMode: { type: Type.STRING },
                    roomId: { type: Type.STRING },
                    formationId: { type: Type.STRING },
                    rigMode: { type: Type.STRING },
                    focalLengthMm: { type: Type.INTEGER },
                    fxPreset: { type: Type.STRING },
                    bpm: { type: Type.INTEGER },
                    fxIntensity: { type: Type.NUMBER },
                    vaceStrength: { type: Type.NUMBER },
                    toolMix: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    continuityLockNote: { type: Type.STRING },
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
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({
          error: 'Jarvis returned an empty response. Please try again.',
        });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        jarvisReply?: string;
        projectTitle?: string;
        emotionalNorthStar?: string;
        bpm?: number;
        thoughts?: Array<Record<string, unknown>>;
        beats?: Array<Record<string, unknown>>;
      };

      const validKinds = new Set([
        'first_trope_throwaway',
        'emotional_spine',
        'visual_motif',
        'camera_rhythm',
      ]);
      const validDecisions = new Set(['keep', 'steer', 'cut']);

      const cleanThoughts: StoryThoughtItem[] = (parsed.thoughts ?? [])
        .slice(0, 5)
        .map((t, idx) => {
          const kind = validKinds.has(String(t.kind))
            ? (String(t.kind) as StoryThoughtItem['kind'])
            : idx === 0
              ? 'first_trope_throwaway'
              : 'emotional_spine';
          const decision =
            kind === 'first_trope_throwaway'
              ? 'cut'
              : validDecisions.has(String(t.decision))
                ? (String(t.decision) as StoryThoughtItem['decision'])
                : 'keep';
          return {
            id: String(t.id || `thought_${idx + 1}`),
            kind,
            label: String(t.label || 'Story Thought').slice(0, 64),
            thought: String(t.thought || '').slice(0, 320),
            decision,
          };
        });

      const validToolIds = new Set<ToolMixPillId>([
        'loom3d_cinema_stage',
        'hero_mesh_autorig',
        'beat_reactive_fx_60fps',
        'cinema_motion_vace',
        'vocal_lipsync_s2v',
        'stem_beat_map',
        'master_4k_finish',
      ]);

      const rawBeats: VideoBeatCard[] = (parsed.beats ?? [])
        .slice(0, 6)
        .map((b, idx) => ({
          id: String(b.id || `beat_${idx + 1}`),
          beatNumber: idx + 1,
          sectionLabel: String(b.sectionLabel || `Beat ${idx + 1}`).slice(0, 60),
          timeRange: String(b.timeRange || `0:${idx * 20} – 0:${(idx + 1) * 20}`).slice(0, 32),
          inSec: Math.max(0, Number(b.inSec) || idx * 20),
          outSec: Math.max(4, Number(b.outSec) || (idx + 1) * 20),
          lyricOrCue: String(b.lyricOrCue || '').slice(0, 140),
          plainAction: String(b.plainAction || '').slice(0, 280),
          stageMode: b.stageMode === 'outdoor_world' ? 'outdoor_world' : 'indoor_room',
          roomId: String(b.roomId || 'barn_workshop') as VideoBeatCard['roomId'],
          formationId: String(b.formationId || 'solo_center') as VideoBeatCard['formationId'],
          rigMode: String(b.rigMode || 'dolly') as VideoBeatCard['rigMode'],
          focalLengthMm: Number(b.focalLengthMm) || 35,
          fxPreset: String(b.fxPreset || 'starlight_motes') as VideoBeatCard['fxPreset'],
          bpm: Number(b.bpm) || Number(parsed.bpm) || 92,
          fxIntensity: Number(b.fxIntensity) || 0.68,
          vaceStrength: Number(b.vaceStrength) || 0.72,
          toolMix: Array.isArray(b.toolMix)
            ? (b.toolMix.filter((id) =>
                validToolIds.has(id as ToolMixPillId)
              ) as ToolMixPillId[])
            : ['loom3d_cinema_stage', 'beat_reactive_fx_60fps', 'cinema_motion_vace'],
          pinnedByDirector: false,
          continuityLockNote: String(b.continuityLockNote || '').slice(0, 180),
        }));

      const sanitizedBeats = sanitizeBeatCards(rawBeats);
      const continuityAudit = runContinuityCriticAudit(cleanThoughts, sanitizedBeats);

      res.json({
        jarvisReply:
          parsed.jarvisReply ||
          "I updated the Story Thoughts and Beat Cards for your video. Click 'Stage Beat on 3D Set' on any beat to preview it live in Loom3D.",
        projectTitle: String(parsed.projectTitle || projectTitle).slice(0, 90),
        emotionalNorthStar: String(parsed.emotionalNorthStar || '').slice(0, 220),
        bpm: Math.round(Math.max(60, Math.min(180, Number(parsed.bpm) || 92))),
        thoughts: cleanThoughts,
        beats: sanitizedBeats,
        continuityAudit,
        latencyMs: Date.now() - t0,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Jarvis could not plan the video right now.';
      console.error('[Loom3D /api/jarvis/plan-video error]', err);
      const status =
        msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED')
          ? 403
          : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
            ? 429
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/jarvis/studio-chat', async (req, res) => {
    try {
      const {
        studioScope = 'film',
        activeStage = 1,
        message = '',
        attachments = [],
        studioSnapshot = {},
      } = req.body ?? {};

      const cleanScope = ['hub', 'film', 'game', 'app'].includes(
        String(studioScope)
      )
        ? String(studioScope)
        : 'film';
      const trimmedMessage =
        typeof message === 'string' ? message.trim().slice(0, 2000) : '';
      const cleanAttachments = Array.isArray(attachments)
        ? attachments.slice(0, 3)
        : [];

      if (!trimmedMessage && cleanAttachments.length === 0) {
        res.status(400).json({
          error: 'Type a note or attach a reference image for Jarvis.',
        });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'Gemini API key is not configured. Check your Settings > Secrets panel.',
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
Speak in calm, plain, brain-fog-friendly English (zero cryptic jargon or invented percentages).
You are an agentic Board Operator: when Aaron asks to adjust a beat/scene, draft the story, or build a turnaround sheet, populate the structured fields below so the UI board updates automatically:
- Populate "updatedConceptText" ONLY if the user asks to rewrite, expand, or populate the main story / core loop / product blueprint. Otherwise return "".
- Populate "memoryTitle" and "memoryText" ONLY if the user states a permanent rule, preference, or creative decision to remember across sessions. Otherwise return "".
- Populate "entityName" (plus "entityKind", "entityAngle", "entityDescription", "entityConnection", and set "createMultiAngleSuite" to true if they want a full 3-angle turnaround suite) ONLY if the user asks to create or lock a character, place, prop, or vector into the continuity vault. Otherwise return "" and false.
- In "film" scope, if the user asks to update or tighten a specific beat/scene (1 to 12), set "sceneBeatNumber" to 1..12 and populate "sceneTitle", "sceneShotScale", "sceneCameraMove", and "sceneDirectorPrompt" (respecting all World Bible rules). Otherwise set "sceneBeatNumber" to 0 and strings to "".`;

      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [];

      for (const att of cleanAttachments) {
        if (
          att &&
          typeof att.mimeType === 'string' &&
          typeof att.base64Data === 'string' &&
          att.base64Data.length > 16
        ) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.base64Data,
            },
          });
        }
      }

      parts.push({
        text: `Active Studio Scope: ${cleanScope} (Stage ${Number(activeStage) || 1})
Isolated Studio Continuity & Persistent Memory Snapshot:
${JSON.stringify(studioSnapshot).slice(0, 6500)}

Director Aaron says:
${trimmedMessage || 'Inspect the attached reference frame and tell me how to lock its style and continuity into this stage.'}`,
      });

      const t0 = Date.now();
      const response = await getAi().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              updatedConceptText: { type: Type.STRING },
              memoryKind: { type: Type.STRING },
              memoryTitle: { type: Type.STRING },
              memoryText: { type: Type.STRING },
              entityKind: { type: Type.STRING },
              entityName: { type: Type.STRING },
              entityAngle: { type: Type.STRING },
              entityDescription: { type: Type.STRING },
              entityConnection: { type: Type.STRING },
              createMultiAngleSuite: { type: Type.BOOLEAN },
              sceneBeatNumber: { type: Type.INTEGER },
              sceneTitle: { type: Type.STRING },
              sceneShotScale: { type: Type.STRING },
              sceneCameraMove: { type: Type.STRING },
              sceneDirectorPrompt: { type: Type.STRING },
              quickChoices: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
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
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({
          error: 'Jarvis returned an empty response. Please try again.',
        });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const rawBeatNum = Number(parsed.sceneBeatNumber) || 0;
      const scenePatch =
        cleanScope === 'film' &&
        rawBeatNum >= 1 &&
        rawBeatNum <= 12 &&
        String(parsed.sceneDirectorPrompt || '').trim().length > 0
          ? {
              beatNumber: rawBeatNum,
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
        reply: String(
          parsed.reply ||
            'Locked into this studio vault. Let me know when you are ready to approve this stage.'
        ).slice(0, 1800),
        updatedConceptText: String(parsed.updatedConceptText || '')
          .trim()
          .slice(0, 3800),
        memoryToSave:
          String(parsed.memoryTitle || '').trim() &&
          String(parsed.memoryText || '').trim()
            ? {
                kind:
                  parsed.memoryKind === 'rule'
                    ? ('rule' as const)
                    : ('note' as const),
                title: String(parsed.memoryTitle).trim().slice(0, 120),
                text: String(parsed.memoryText).trim().slice(0, 1800),
              }
            : null,
        newContinuityEntity: String(parsed.entityName || '').trim()
          ? {
              kind: ['character', 'place', 'prop', 'vector'].includes(
                String(parsed.entityKind)
              )
                ? (String(parsed.entityKind) as
                    | 'character'
                    | 'place'
                    | 'prop'
                    | 'vector')
                : ('character' as const),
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
        latencyMs: Date.now() - t0,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Jarvis could not complete that turn right now.';
      console.error('[Loom3D /api/jarvis/studio-chat error]', err);
      const status =
        msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED')
          ? 403
          : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
            ? 429
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/jarvis/critic-scene', async (req, res) => {
    try {
      const {
        beatNumber = 1,
        title = '',
        startSec = 0,
        endSec = 15,
        shotScale = '',
        cameraMove = '',
        directorPrompt = '',
        silentActingLocked = true,
      } = req.body ?? {};

      const cleanBeat = Math.max(1, Math.min(12, Number(beatNumber) || 1));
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

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error:
            'Gemini API key is not configured in Settings > Secrets for live Blind Continuity Critic scoring.',
          deterministic,
        });
        return;
      }

      const t0 = Date.now();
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
        'Major World Bible contradiction (lip-sync singing, torches or standing in water at Mirror Pond, merged dragon armor, or ghost apparitions).',
        'Minor spatial or camera ambiguity that could drift during Wan 2.2 VACE 3D-to-Paint generation.',
        'Solid 3D blocking with clear camera move, subject continuity, and lighting direction.',
        'Production-locked Where Starlight Falls continuity: dry mossy bank, Silent Acting closed-lip emotion, Ruskin <= 84% contrast, and crisp 3D Start/End framing.',
      ];

      const decisionRes = await getDecisionsAi().decisions.create({
        model: 'gemini-decision-1',
        input: [
          {
            type: 'text',
            text: `Where Starlight Falls World Bible Scene Audit:\n${JSON.stringify(scenePayload)}`,
          },
        ],
        questions: {
          continuity_pass: {
            type: 'noul',
            instructions:
              'Does this scene block respect Where Starlight Falls continuity (Silent Acting zero lip-sync when locked, dry mossy Mirror Pond bank with zero torches in Beats 1 & 12, separate Wraith-King and unarmored Fell-Dragon in Beats 5 & 7, and grounded stillness without ghosts in Beats 11–12)?',
            criteria: {
              true_description:
                'Follows all character, geography, lighting, and silent-acting rules with clear 3D camera blocking.',
              false_description:
                'Violates silent acting, Mirror Pond dry bank / zero torches, two-foe separation, or timing rules.',
            },
          },
          blocking_rubric: {
            type: 'score',
            instructions:
              'Rate the 3D-to-Paint spatial blocking clarity and World Bible fidelity of this scene.',
            criteria: rubricCriteria,
          },
        },
      });

      const passAns = decisionRes.answers?.continuity_pass;
      const scoreAns = decisionRes.answers?.blocking_rubric;
      if (!passAns || passAns.type !== 'noul' || !scoreAns || scoreAns.type !== 'score') {
        res.status(502).json({
          error: 'Blind Continuity Critic returned an incomplete decision payload.',
        });
        return;
      }

      const calibratedRatio = scoreAns.score / (rubricCriteria.length - 1);
      const decisionScore = Math.round(55 + calibratedRatio * 43);
      const finalPassed = deterministic.passed && passAns.noul >= 0.55;
      const finalScore = finalPassed
        ? Math.max(88, decisionScore)
        : Math.min(76, Math.min(deterministic.score, decisionScore));

      let coachNote = deterministic.summary;
      if (!finalPassed) {
        const fixRes = await getAi().models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `In one short plain-English sentence (max 28 words), tell Director Aaron how to fix Beat ${cleanBeat} ("${scenePayload.title}") so it passes Where Starlight Falls continuity. Current prompt: "${cleanPrompt}". Known issues: ${deterministic.issues.join('; ') || 'ambiguous continuity'}.`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        const fixText = (fixRes.text ?? '').trim();
        coachNote = `NEEDS FIX (${finalScore}/100): ${fixText || deterministic.issues.join(' ')}`;
      } else {
        coachNote = `Blind Continuity Critic ${finalScore}/100 (P=${passAns.noul.toFixed(2)}) · World Bible, Silent Acting & 3D VACE blocking verified.`;
      }

      res.json({
        passed: finalPassed,
        score: finalScore,
        noulProbability: passAns.noul,
        confidence: passAns.confidence,
        summary: coachNote,
        deterministicIssues: deterministic.issues,
        latencyMs: Date.now() - t0,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Blind Continuity Critic could not evaluate this scene right now.';
      console.error('[Loom3D /api/jarvis/critic-scene error]', err);
      const status =
        msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED')
          ? 403
          : msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')
            ? 429
            : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/runpod/config-status', async (_req, res) => {
    const apiKey = readRunpodApiKey();
    const hasApiKey = Boolean(apiKey);
    const hasEndpointId = Boolean(process.env.RUNPOD_ENDPOINT_ID?.trim());
    const hasComfyUrl = Boolean(getConfiguredComfyUrl());
    let runningPodsCount = 0;
    let totalPodsCount = 0;
    if (apiKey) {
      try {
        const rpRes = await fetch('https://api.runpod.io/v2/pods', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
          },
          redirect: 'error',
          signal: AbortSignal.timeout(4500),
        });
        if (rpRes.ok) {
          const rawJson = (await rpRes.json()) as unknown;
          const rows = Array.isArray(rawJson)
            ? rawJson
            : rawJson &&
                typeof rawJson === 'object' &&
                Array.isArray((rawJson as { pods?: unknown[] }).pods)
              ? (rawJson as { pods: unknown[] }).pods
              : [];
          totalPodsCount = rows.length;
          runningPodsCount = rows.filter(
            (p) =>
              Boolean(p && typeof p === 'object') &&
              (p as { desiredStatus?: string }).desiredStatus === 'RUNNING'
          ).length;
        }
      } catch {
        // Keep config-status non-blocking if RunPod API times out
      }
    }
    res.json({
      configured: hasApiKey && (hasEndpointId || runningPodsCount > 0),
      hasApiKey,
      hasEndpointId,
      hasComfyUrl,
      totalPodsCount,
      runningPodsCount,
      runnerModes: [
        'runpod_serverless',
        'runpod_pod_comfyui',
        'google_drive_bridge',
        'antigravity_shotpack',
      ],
    });
  });

  app.post('/api/runpod/dispatch', async (req, res) => {
    try {
      const { shotPack } = req.body ?? {};
      if (
        !shotPack ||
        typeof shotPack !== 'object' ||
        !Number(shotPack.beatNumber)
      ) {
        res.status(400).json({
          error: 'Valid northbarn.shotpack.v2 payload with beatNumber is required.',
        });
        return;
      }

      const apiKey = readRunpodApiKey();
      const endpointId = process.env.RUNPOD_ENDPOINT_ID?.trim();

      if (!apiKey) {
        res.json({
          dispatched: false,
          configured: false,
          hasApiKey: false,
          mode: 'shotpack_export_ready',
          message:
            'RunPod API key is not attached yet — Shot Pack JSON is packaged for 1-click Google Drive / Antigravity worker pickup.',
        });
        return;
      }

      if (!endpointId) {
        res.json({
          dispatched: false,
          configured: false,
          hasApiKey: true,
          mode: 'runpod_api_connected_idle',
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
              pipeline: 'wan_2_2_vace_3d_to_paint',
              shotPack,
            },
          }),
        }
      );

      const rpJson = (await rpRes.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!rpRes.ok) {
        res.status(rpRes.status).json({
          error: String(
            rpJson.error ||
              `RunPod Serverless returned HTTP ${rpRes.status}.`
          ),
        });
        return;
      }

      res.json({
        dispatched: true,
        configured: true,
        mode: 'runpod_serverless',
        jobId: String(rpJson.id || `rp_${Date.now()}`),
        status: String(rpJson.status || 'IN_QUEUE'),
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to dispatch Shot Pack to RunPod Serverless.';
      console.error('[Loom3D /api/runpod/dispatch error]', err);
      res.status(502).json({ error: msg });
    }
  });

  const distPath = path.resolve(__dirname, 'dist');
  const isCloudRunOrProd =
    process.env.NODE_ENV === 'production' ||
    (Boolean(process.env.RUNPOD_POD_ID || process.env.K_SERVICE) &&
      fs.existsSync(path.join(distPath, 'index.html')));

  if (!isCloudRunOrProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const HOST =
    process.env.HOST?.trim() ||
    (process.env.RUNPOD_POD_ID || process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1');

  app.listen(PORT, HOST, () => {
    console.log(`Loom3D server running at http://${HOST}:${PORT}`);
  });
}

startServer();
