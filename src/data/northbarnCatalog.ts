import heroArchitectureImg from '../assets/images/northbarn_system_isometric_1796755653223.jpg';
import cinemaAovStageImg from '../assets/images/cinema_aov_stage_diagram_1796755651737.jpg';
import characterForgeRigImg from '../assets/images/character_forge_rig_render_1796755651572.jpg';

export type AgentRoleId =
  | 'full_stack'
  | 'film_director'
  | 'game_physicist'
  | 'character_sculptor';

export type ReferenceCategory =
  | 'all'
  | 'live_tool'
  | 'http_endpoint'
  | 'gpu_pipeline';

export interface AgentRoleProfile {
  id: AgentRoleId;
  label: string;
  targetWorkspace: string;
  primaryObjective: string;
  coreTools: string[];
  criticalInvariants: string[];
}

export interface PlaybookStep {
  stepNumber: string;
  title: string;
  rationale: string;
  verificationCheck: string;
  codeBlock?: {
    label: string;
    content: string;
  };
}

export interface PlaybookFailureMode {
  symptom: string;
  rootCause: string;
  deterministicFix: string;
}

export interface AgentPlaybook {
  id: string;
  indexLabel: string;
  subsystem: string;
  title: string;
  subtitle: string;
  readTime: string;
  visualAsset?: {
    src: string;
    alt: string;
    caption: string;
  };
  steps: PlaybookStep[];
  failureModes: PlaybookFailureMode[];
}

export interface ReferenceCatalogItem {
  id: string;
  category: Exclude<ReferenceCategory, 'all'>;
  name: string;
  methodOrScope: string;
  metricBadge: string;
  summary: string;
  parametersSchema: string;
  guardrailNote: string;
}

export interface WireDslSpec {
  id: string;
  name: string;
  tokenReduction: string;
  purpose: string;
  codeLookupSummary: string;
  samplePayload: string;
}

export const GENERATED_MANUAL_IMAGES = {
  heroArchitecture: heroArchitectureImg,
  cinemaAovStage: cinemaAovStageImg,
  characterForgeRig: characterForgeRigImg,
} as const;

export const AGENT_ROLE_PROFILES: AgentRoleProfile[] = [
  {
    id: 'full_stack',
    label: 'Full-Stack Hub Orchestrator',
    targetWorkspace: 'hub · film · game · asset · app',
    primaryObjective:
      'Coordinate all four isolated creative studios with deterministic 3D Pair Runtime steps, local node:sqlite WAL persistence, and zero-fallback Ollama + RunPod 48 GB pipelines.',
    coreTools: [
      'set_workspace',
      'POST /api/agent-drive',
      'GET /api/hub/state',
      'GET /api/ai/status',
      'POST /api/cloud-gpu/submit',
    ],
    criticalInvariants: [
      'Strict Tool Cage: reject hallucinated tool names and non-allowlisted enum values.',
      'Zero-Fallback Local Ollama: fail explicitly with 4xx/5xx if qwen3:14b or qwen3-vl:8b is offline.',
      'Never pass --highvram on 48 GB RunPod pods; allow ComfyUI smart-swap in system RAM.',
    ],
  },
  {
    id: 'film_director',
    label: 'Music & Video Director (Jarvis Crew)',
    targetWorkspace: 'film · world',
    primaryObjective:
      'Plan 12-Beat / 4-Act story arcs, stage 3D cast blocking, enforce 5-Lock continuity, and bake northbarn.shotpack.v2 Start/Mid/End PNGs + 24fps Depth/Normal AOVs.',
    coreTools: [
      'stage_sculpt_in_cinema',
      'set_cinema_stage_and_cast',
      'set_cinema_beat_fx',
      'set_cinema_rig',
      'build_wan22_shot_pack',
    ],
    criticalInvariants: [
      'Ruskin luminance ceiling <= 0.84 and flash rate <= 3.0 Hz on every Beat FX frame.',
      'VACE motion lock strictly clamped to [0.55, 0.85] (never 0.96 stiff polygon lock).',
      'Anti-Faker Receipt Gate: require non-zero PNG/AOV/GLB byte receipts before completion.',
    ],
  },
  {
    id: 'game_physicist',
    label: 'HBHL & ECS Physics Engineer',
    targetWorkspace: 'game · engine',
    primaryObjective:
      'Run deterministic 60 Hz HBHL ice simulation, fork 12 parallel counterfactual futures, evolve honest Fair-Play AI, and pass mandatory 3-second ECS Playability Audits.',
    coreTools: [
      'load_ecs_cartridge',
      'set_age_tier',
      'capture_sim_burst',
      'fork_12_futures',
      'adopt_best_future',
      'train_fair_play_ai',
    ],
    criticalInvariants: [
      'Zero NaN or out-of-bounds invariant errors across all 12 forked future branches.',
      'Anti-rubber-band Fair-Play AI: reward Teamwork IQ and spacing without artificial stat boosts.',
      'ECS synthesis fails closed (422) if the 3-second Playability Audit does not pass.',
    ],
  },
  {
    id: 'character_sculptor',
    label: 'Hero Character Forge Sculptor',
    targetWorkspace: 'asset · stage-3',
    primaryObjective:
      'Compile adaptive 256^3+ sparse SDF character meshes (60,000 tris), unwrap non-overlapping UVs, bake 2048x2048 albedo, skin 79-bone rigs, and export 0-error GLBs.',
    coreTools: [
      'POST /api/synthesize',
      'buildCharacterForgeGlb',
      'stage_sculpt_in_cinema',
      'trellis2_glb_48gb',
    ],
    criticalInvariants: [
      'Khronos glTF-Validator must report numErrors === 0 on every exported GLB.',
      'Maintain 4-joint heat-diffusion skin weights and PBD cloth/braid collision resolution.',
      'Keep compiled Loom 3D meshes grounded flush at y = 0 with finite vertex positions.',
    ],
  },
];

export const AGENT_PLAYBOOKS: AgentPlaybook[] = [
  {
    id: 'pod-boot',
    indexLabel: '01',
    subsystem: 'RunPod 48 GB + SQLite Boot',
    title: 'Pod Boot, SQLite WAL Hydration & Smart-Swap Guard',
    subtitle:
      'Initialize persistent SQLite storage at /workspace/data/northbarn-hub.db and verify 48 GB VRAM smart-swap configuration before dispatching GPU work.',
    readTime: '3 min',
    visualAsset: {
      src: heroArchitectureImg,
      alt: 'NorthBarn Studio unified system architecture diagram',
      caption:
        'Unified NorthBarn Studio Hub topology: local SQLite WAL, zero-fallback Ollama, and 48 GB RunPod ComfyUI worker.',
    },
    steps: [
      {
        stepNumber: '1.1',
        title: 'Verify SQLite WAL & STRICT tables',
        rationale:
          'Confirm node:sqlite opened with WAL journaling and all three STRICT tables (studio_rooms, continuity_entities, agent_memories) are ready.',
        verificationCheck: 'GET /api/hub/sqlite-status returns journalMode === "wal"',
        codeBlock: {
          label: 'Probe SQLite status',
          content: 'curl -s http://127.0.0.1:3000/api/hub/sqlite-status',
        },
      },
      {
        stepNumber: '1.2',
        title: 'Probe local Ollama models (Zero-Fallback)',
        rationale:
          'Ensure both qwen3:14b and qwen3-vl:8b are installed on 127.0.0.1:11434 before invoking any synthesis or Jarvis endpoints.',
        verificationCheck: 'GET /api/ai/status returns HTTP 200',
        codeBlock: {
          label: 'Probe local Ollama readiness',
          content: 'curl -s http://127.0.0.1:3000/api/ai/status',
        },
      },
      {
        stepNumber: '1.3',
        title: 'Start ComfyUI without --highvram',
        rationale:
          'Dual Wan 2.2 VACE 14B BF16 + UMT5-XXL + SeedVR2 7B exceed 48 GB if pinned simultaneously; omitting --highvram keeps peak VRAM at 36.4 GB.',
        verificationCheck: 'start-pod.sh omits --highvram and GPU VRAM >= 44,000 MiB',
      },
    ],
    failureModes: [
      {
        symptom: 'CUDA OOM on Wan 2.2 VACE 14B',
        rootCause: '--highvram flag pinned both High-Noise and Low-Noise 14B models in VRAM.',
        deterministicFix: 'Remove --highvram and call POST /api/ai/unload to free Ollama VRAM before ComfyUI dispatch.',
      },
      {
        symptom: 'HTTP 503 on /api/ai/status',
        rootCause: 'Ollama daemon is stopped or qwen3:14b / qwen3-vl:8b is not pulled.',
        deterministicFix: 'Start ollama serve and pull the missing model; never introduce silent fallback mocks.',
      },
    ],
  },
  {
    id: 'task-guard',
    indexLabel: '02',
    subsystem: 'Mechanical Hard Guardrails',
    title: 'Enforcing the 5 TaskGuard Cages on Pair-Runtime Plans',
    subtitle:
      'Every /api/agent-drive plan passes through enforceTaskGuardOnPlan() to mathematically clamp safety, motion, scope, and receipt invariants.',
    readTime: '3 min',
    steps: [
      {
        stepNumber: '2.1',
        title: 'Validate tool allowlist and workspace scope',
        rationale:
          'Prevent hallucinated tool names and cross-workspace drift by matching inferred ExpectedTaskContract against the 14 allowlisted LiveToolName tools.',
        verificationCheck: 'Zero hallucinated_tool or off_task_drift rejections',
      },
      {
        stepNumber: '2.2',
        title: 'Clamp visual safety and VACE strength',
        rationale:
          'Keep luminance <= 0.84, flash rate <= 3.0 Hz, and vaceStrength inside [0.55, 0.85].',
        verificationCheck: 'All emitted steps satisfy Ruskin and VACE bounds',
      },
    ],
    failureModes: [
      {
        symptom: 'HTTP 422 from /api/agent-drive',
        rootCause: 'All proposed steps failed tool_allowlist or scope_drift_lock.',
        deterministicFix: 'Emit ordered steps strictly from the 14 LiveToolName tools matching the active workspace.',
      },
    ],
  },
  {
    id: 'character-forge',
    indexLabel: '03',
    subsystem: '3D Sculpt & Hero Character Forge',
    title: 'Adaptive 256^3+ SDF Sculpting, 79-Bone Rig & GLB Export',
    subtitle:
      'Build 60,000-triangle organic characters with 2048x2048 albedo baking, 4-influence skinning, PBD silk cloth/braids, and 0-error glTF validation.',
    readTime: '4 min',
    visualAsset: {
      src: characterForgeRigImg,
      alt: 'Hero Character Forge 79-bone rig and high-resolution sculpt render',
      caption:
        'Stage 3 Hero Character Forge: 256^3+ sparse SDF meshing, 79-bone Mixamo/VRM rig, and PBD cloth/hair clips.',
    },
    steps: [
      {
        stepNumber: '3.1',
        title: 'Run buildCharacterForgeGlb() with validated spec',
        rationale:
          'Extracts high-resolution sparse SDF mesh, unwraps non-overlapping UVs, bakes 2048x2048 albedo, and solves 6 secondary-motion clips.',
        verificationCheck: 'report.gltfValidation.numErrors === 0 and triangleCount in [40000, 80000]',
      },
      {
        stepNumber: '3.2',
        title: 'Mount validated GLB in Cinema Stage',
        rationale:
          'Transfer the validated GLB blob directly onto lead, support_a, or support_b stage marks.',
        verificationCheck: 'stage_sculpt_in_cinema returns non-zero GLB byte receipt',
      },
    ],
    failureModes: [
      {
        symptom: 'glTF-Validator reports non-zero errors',
        rootCause: 'Invalid accessor bounds, unnormalized skin weights, or NaN vertex positions.',
        deterministicFix: 'Run npm test to isolate characterForge.test.ts and verify weight normalization.',
      },
    ],
  },
  {
    id: 'cinema-stage',
    indexLabel: '04',
    subsystem: 'Music & Video Studio (7 Stages)',
    title: 'Cinema Stage Blocking, Beat FX & Wan 2.2 Shot Pack Export',
    subtitle:
      'Configure indoor soundstages or outdoor worlds, sync Beat FX to BPM under Ruskin caps, and bake northbarn.shotpack.v2 manifests.',
    readTime: '4 min',
    visualAsset: {
      src: cinemaAovStageImg,
      alt: 'Cinema Stage AOV depth and normal pass pipeline diagram',
      caption:
        'Stage 5 Cinema AOV pipeline: Start/Mid/End PNG frames plus continuous 24fps Depth and Normal control passes.',
    },
    steps: [
      {
        stepNumber: '4.1',
        title: 'Set stage mode, room, and cast formation',
        rationale:
          'Use set_cinema_stage_and_cast to place actors cleanly inside architectural wall clearances.',
        verificationCheck: 'All actor marks stay within stage bounds',
      },
      {
        stepNumber: '4.2',
        title: 'Bake Wan 2.2 Shot Pack (northbarn.shotpack.v2)',
        rationale:
          'Call build_wan22_shot_pack to render Start/Mid/End PNGs and 24fps Depth/Normal AOVs.',
        verificationCheck: 'Manifest schema === "northbarn.shotpack.v2" with non-zero byte receipts',
      },
    ],
    failureModes: [
      {
        symptom: 'Anti-Faker Receipt Gate blocks completion',
        rootCause: 'build_wan22_shot_pack was skipped or produced 0-byte image buffers.',
        deterministicFix: 'Execute build_wan22_shot_pack and verify non-empty PNG/AOV buffers.',
      },
    ],
  },
  {
    id: 'hbhl-time-travel',
    indexLabel: '05',
    subsystem: 'Game Studio — HBHL Ice Simulator',
    title: '60 Hz Burst Capture, 12-Future Forking & Fair-Play AI',
    subtitle:
      'Record deterministic 60 Hz snapshots in TimelineRecorder, evaluate 12 counterfactual branches, and adopt the highest-fitness physics/tactics branch.',
    readTime: '3 min',
    steps: [
      {
        stepNumber: '5.1',
        title: 'Capture live 60 Hz burst into ring buffer',
        rationale:
          'Seed TimelineRecorder with deterministic 60 Hz frames for zero-drift rewind and counterfactual branching.',
        verificationCheck: 'recorder.getMeta().frameCount >= 60',
      },
      {
        stepNumber: '5.2',
        title: 'Fork 12 parallel futures and adopt winner',
        rationale:
          'Evaluate physics and tactics variants over a 2.5s-3.0s horizon and commit the top-fitness branch.',
        verificationCheck: 'report.branches.length === 12 and all invariantErrors === 0',
      },
    ],
    failureModes: [
      {
        symptom: 'Branch invariantErrors > 0',
        rootCause: 'Unclamped physics patch pushed ball or actor out of arena bounds.',
        deterministicFix: 'Clamp lateralGrip, glideFriction, and impulse patches inside FORK_VARIANTS bounds.',
      },
    ],
  },
  {
    id: 'ecs-cartridges',
    indexLabel: '06',
    subsystem: 'Universal 3D ECS Engine',
    title: 'ECS-Wire Synthesis, 3-Second Playability Audit & HTML5 Export',
    subtitle:
      'Load or synthesize 3D game cartridges (space_6dof, sky_platformer, mech_dungeon, canyon_hover) and verify playability before standalone export.',
    readTime: '3 min',
    steps: [
      {
        stepNumber: '6.1',
        title: 'Load or synthesize ECS cartridge',
        rationale:
          'Use load_ecs_cartridge or POST /api/synthesize-ecs to compile an ECS-Wire blueprint.',
        verificationCheck: '3-second Playability Audit passes with finite transforms and valid win condition',
      },
    ],
    failureModes: [
      {
        symptom: 'HTTP 422 on /api/synthesize-ecs',
        rootCause: 'Synthesized ECS-Wire failed structural validation or the 3-second Playability Audit.',
        deterministicFix: 'Verify player controller, camera rig, and win condition entities in the ECS-Wire payload.',
      },
    ],
  },
  {
    id: 'verification-gate',
    indexLabel: '07',
    subsystem: 'CI & Performance Verification',
    title: 'Pre-Commit Lint, Test, Build & Performance Benchmark Gate',
    subtitle:
      'Verify TypeScript types, all unit test suites, production Vite bundle, and the three performance loop benchmarks before pushing.',
    readTime: '2 min',
    steps: [
      {
        stepNumber: '7.1',
        title: 'Run lint, unit tests, and production build',
        rationale:
          'Matches the GitHub Actions CI workflow executed on every push and pull request.',
        verificationCheck: 'All three commands exit with status 0',
        codeBlock: {
          label: 'Standard verification suite',
          content: 'npm run lint && npm test && npm run build',
        },
      },
      {
        stepNumber: '7.2',
        title: 'Run standalone performance benchmarks',
        rationale:
          'Measure Character Forge build time, Loom 3D seed archetype compile median, and 12-future fork latency separately from unit tests.',
        verificationCheck: 'npm run bench prints timing results and target thresholds cleanly',
        codeBlock: {
          label: 'Run performance benchmarks',
          content: 'npm run bench',
        },
      },
    ],
    failureModes: [
      {
        symptom: 'tsc --noEmit fails on missing module',
        rootCause: 'Source file ignored by .gitignore or broken relative import.',
        deterministicFix: 'Inspect git status --ignored and fix import paths before committing.',
      },
    ],
  },
];

export const REFERENCE_CATALOG: ReferenceCatalogItem[] = [
  // 14 Live Pair-Runtime Tools
  {
    id: 'tool_set_workspace',
    category: 'live_tool',
    name: 'set_workspace',
    methodOrScope: 'any',
    metricBadge: 'Live Tool',
    summary: 'Switch active 3D runtime workspace between engine, asset, and world.',
    parametersSchema: '{ workspace: "engine" | "asset" | "world" }',
    guardrailNote: 'Validated against allowlisted workspace enum.',
  },
  {
    id: 'tool_load_ecs_cartridge',
    category: 'live_tool',
    name: 'load_ecs_cartridge',
    methodOrScope: 'engine',
    metricBadge: '3s Audit',
    summary: 'Load a universal 3D ECS cartridge and run the mandatory 3-second Playability Audit.',
    parametersSchema: '{ cartridgeId: "space_6dof" | "sky_platformer" | "mech_dungeon" | "canyon_hover" }',
    guardrailNote: 'Fails closed if 3-second Playability Audit detects invalid state.',
  },
  {
    id: 'tool_set_age_tier',
    category: 'live_tool',
    name: 'set_age_tier',
    methodOrScope: 'engine',
    metricBadge: '60 Hz',
    summary: 'Configure HBHL skating speed, reaction cadence, and coaching tier.',
    parametersSchema: '{ tierId: "u8" | "u11" | "u14" | "u18" }',
    guardrailNote: 'Enum-locked to valid HBHL age coaching tiers.',
  },
  {
    id: 'tool_select_hbhl_play',
    category: 'live_tool',
    name: 'select_hbhl_play',
    methodOrScope: 'engine',
    metricBadge: 'Playbook',
    summary: 'Project 3D HBHL playbook splines onto the ice surface.',
    parametersSchema: '{ playId: string }',
    guardrailNote: 'Requires engine workspace scope.',
  },
  {
    id: 'tool_select_hbhl_club',
    category: 'live_tool',
    name: 'select_hbhl_club',
    methodOrScope: 'engine',
    metricBadge: '8 Clubs',
    summary: 'Apply one of the 8 HBHL club jersey palettes and tactical profiles.',
    parametersSchema: '{ clubId: string }',
    guardrailNote: 'Requires engine workspace scope.',
  },
  {
    id: 'tool_capture_sim_burst',
    category: 'live_tool',
    name: 'capture_sim_burst',
    methodOrScope: 'engine',
    metricBadge: 'Ring Buffer',
    summary: 'Record a deterministic 60 Hz physics burst into TimelineRecorder.',
    parametersSchema: '{ frames?: number }',
    guardrailNote: 'Stores up to 360 snapshots at 30 Hz cadence.',
  },
  {
    id: 'tool_fork_12_futures',
    category: 'live_tool',
    name: 'fork_12_futures',
    methodOrScope: 'engine',
    metricBadge: '12 Branches',
    summary: 'Simulate 12 parallel counterfactual physics/tactics futures from the current snapshot.',
    parametersSchema: '{ horizonSec?: number }',
    guardrailNote: 'Must report 0 NaN/out-of-bounds invariant errors.',
  },
  {
    id: 'tool_adopt_best_future',
    category: 'live_tool',
    name: 'adopt_best_future',
    methodOrScope: 'engine',
    metricBadge: 'Top Fitness',
    summary: 'Commit the highest-fitness forked future branch to live physics and AI.',
    parametersSchema: '{ branchIndex?: number }',
    guardrailNote: 'Requires an active parallel fork report.',
  },
  {
    id: 'tool_train_fair_play_ai',
    category: 'live_tool',
    name: 'train_fair_play_ai',
    methodOrScope: 'engine',
    metricBadge: 'Anti-Cheat',
    summary: 'Evolve honest Teamwork IQ policies with zero rubber-banding.',
    parametersSchema: '{ generations?: number }',
    guardrailNote: 'Blocks adversarial exploit mutants automatically.',
  },
  {
    id: 'tool_stage_sculpt_in_cinema',
    category: 'live_tool',
    name: 'stage_sculpt_in_cinema',
    methodOrScope: 'world',
    metricBadge: 'GLB Mount',
    summary: 'Mount a compiled Loom 3D sculpt or Hero Character Forge GLB onto a stage mark.',
    parametersSchema: '{ slotRole?: "lead" | "support_a" | "support_b" }',
    guardrailNote: 'Verifies non-zero GLB receipt before marking complete.',
  },
  {
    id: 'tool_set_cinema_stage_and_cast',
    category: 'live_tool',
    name: 'set_cinema_stage_and_cast',
    methodOrScope: 'world',
    metricBadge: 'Blocking',
    summary: 'Select indoor room or outdoor world stage and position multi-actor formation marks.',
    parametersSchema:
      '{ mode: "indoor_room" | "outdoor_world", roomId?: string, formationId?: string }',
    guardrailNote: 'Clamps all actor marks inside architectural wall bounds.',
  },
  {
    id: 'tool_set_cinema_beat_fx',
    category: 'live_tool',
    name: 'set_cinema_beat_fx',
    methodOrScope: 'world',
    metricBadge: '<= 0.84 Lum',
    summary: 'Configure BPM-synced atmospheric Beat FX presets for the Cinema Stage.',
    parametersSchema:
      '{ preset: "off" | "rain_streaks" | "starlight_motes" | "aurora_ribbons" | "reflection_ripple" | "beat_bloom", bpm: number, intensity: number }',
    guardrailNote: 'Hard-clamped to Ruskin luminance <= 0.84 and flash rate <= 3.0 Hz.',
  },
  {
    id: 'tool_set_cinema_rig',
    category: 'live_tool',
    name: 'set_cinema_rig',
    methodOrScope: 'world',
    metricBadge: 'Camera Rig',
    summary: 'Select Cinema camera rig motion path and playback state.',
    parametersSchema: '{ rigMode: "orbit" | "crane" | "dolly" | "canyon", playing: boolean }',
    guardrailNote: 'Maintains strict wall, ceiling, terrain, and water clearance.',
  },
  {
    id: 'tool_build_wan22_shot_pack',
    category: 'live_tool',
    name: 'build_wan22_shot_pack',
    methodOrScope: 'world',
    metricBadge: 'shotpack.v2',
    summary: 'Bake Start/Mid/End PNGs and 24fps Depth/Normal AOVs into northbarn.shotpack.v2.',
    parametersSchema: '{ openCloudDrawer?: boolean }',
    guardrailNote: 'Enforced by Anti-Faker Receipt Gate (non-zero byte receipts required).',
  },

  // Key HTTP Endpoints
  {
    id: 'http_sqlite_status',
    category: 'http_endpoint',
    name: 'GET /api/hub/sqlite-status',
    methodOrScope: 'HTTP GET',
    metricBadge: 'node:sqlite',
    summary: 'Return active SQLite engine, dbPath, WAL journal mode, STRICT tables, and row counts.',
    parametersSchema: 'No request body',
    guardrailNote: 'Zero external cloud DB; resolves NORTHBARN_DB_PATH -> /workspace/data -> ./data.',
  },
  {
    id: 'http_hub_state',
    category: 'http_endpoint',
    name: 'GET /api/hub/state',
    methodOrScope: 'HTTP GET',
    metricBadge: 'Hydration',
    summary: 'Return full persisted snapshot of rooms, continuity entities, and agent memories.',
    parametersSchema: 'No request body',
    guardrailNote: 'Backed by STRICT tables with foreign_keys = ON.',
  },
  {
    id: 'http_ai_status',
    category: 'http_endpoint',
    name: 'GET /api/ai/status',
    methodOrScope: 'HTTP GET',
    metricBadge: 'Ollama',
    summary: 'Probe local Ollama reachability, required models (qwen3:14b, qwen3-vl:8b), and VRAM state.',
    parametersSchema: 'No request body',
    guardrailNote: 'Returns 200 when ready, 503 if offline or missing models (zero fallback).',
  },
  {
    id: 'http_agent_drive',
    category: 'http_endpoint',
    name: 'POST /api/agent-drive',
    methodOrScope: 'HTTP POST',
    metricBadge: 'TaskGuard',
    summary: 'Compile director prompt and Ground-Truth Bus state into guarded LiveToolName steps.',
    parametersSchema: '{ prompt: string, groundTruth?: object, workspace?: string }',
    guardrailNote: 'Returns HTTP 422 if zero valid steps survive enforceTaskGuardOnPlan().',
  },
  {
    id: 'http_cloud_gpu_submit',
    category: 'http_endpoint',
    name: 'POST /api/cloud-gpu/submit',
    methodOrScope: 'HTTP POST',
    metricBadge: 'ComfyUI :8188',
    summary: 'Submit a deterministic 48 GB workflow payload to the headless RunPod ComfyUI worker.',
    parametersSchema: '{ pipelineId: string, payload: object }',
    guardrailNote: 'Requires reachable RunPod ComfyUI endpoint; never fakes connection state.',
  },

  // 6 Deterministic 48 GB GPU Pipelines
  {
    id: 'gpu_wan22_vace_48gb',
    category: 'gpu_pipeline',
    name: 'wan22_vace_48gb',
    methodOrScope: 'Stage 5',
    metricBadge: '36.4 GB peak',
    summary: '720p 24fps 3D-to-Paint Cinema pipeline with VACE depth/normal control conditioning.',
    parametersSchema: 'vaceStrength in [0.55, 0.85], 24fps Depth+Normal AOV control video',
    guardrailNote: 'Never pass --highvram; relies on ComfyUI smart-swap in system RAM.',
  },
  {
    id: 'gpu_trellis2_glb_48gb',
    category: 'gpu_pipeline',
    name: 'trellis2_glb_48gb',
    methodOrScope: 'Stage 3',
    metricBadge: '29.8 GB peak',
    summary: '3D Mesh Forge and 4K PBR .glb generation with TorchCompile stripped for stability.',
    parametersSchema: 'Reference turnaround image + PBR material bake target',
    guardrailNote: 'Validate output GLB with Khronos glTF-Validator (numErrors === 0).',
  },
  {
    id: 'gpu_wan22_s2v_48gb',
    category: 'gpu_pipeline',
    name: 'wan22_s2v_48gb',
    methodOrScope: 'Stage 5',
    metricBadge: '34.8 GB peak',
    summary: 'Vocal and dialogue lip-sync generation driven by wav2vec2 audio features.',
    parametersSchema: 'Audio stem + character keyframe + allowSinging lock',
    guardrailNote: 'Respects allowSinging: 0 Silent Acting default unless explicitly unlocked.',
  },
  {
    id: 'gpu_seedvr2_4k_48gb',
    category: 'gpu_pipeline',
    name: 'seedvr2_4k_48gb',
    methodOrScope: 'Stage 7',
    metricBadge: '38.2 GB peak',
    summary: 'Native 3840x2160 4K temporal master upscaling in 17-frame chunks.',
    parametersSchema: '720p/1080p master frames -> 17-frame temporal 4K chunks',
    guardrailNote: 'Requires >= 44,000 MiB VRAM floor (A40 / L40S / RTX 6000 Ada).',
  },
  {
    id: 'gpu_qwen_image_edit_style_48gb',
    category: 'gpu_pipeline',
    name: 'qwen_image_edit_style_48gb',
    methodOrScope: 'Stage 2',
    metricBadge: '35.0 GB peak',
    summary: 'Zero-API 20B style switching and 3-angle Soul-ID turnaround stitching.',
    parametersSchema: 'Source portrait + target look-dev prompt + 3-angle sheet layout',
    guardrailNote: 'Pinned turnarounds lock identity across all downstream stages.',
  },
  {
    id: 'gpu_flux_kontext_style_48gb',
    category: 'gpu_pipeline',
    name: 'flux_kontext_style_48gb',
    methodOrScope: 'Stage 4',
    metricBadge: '28.4 GB peak',
    summary: 'Geometry-locked look-dev restyling preserving silhouette and lighting structure.',
    parametersSchema: 'Viewport render + style reference + geometry lock weight',
    guardrailNote: 'Preserves 3D camera geometry while updating surface look-dev.',
  },
];

export const WIRE_DSL_SPECS: WireDslSpec[] = [
  {
    id: 'smg_wire',
    name: 'SMG-Wire (3D Sculpt Genome)',
    tokenReduction: '~75% fewer tokens vs JSON',
    purpose:
      'Compact line-oriented DSL for Loom 3D procedural assemblies, mirrored appendages, and SDF/loft blends.',
    codeLookupSummary: 'src/engine/smgWire.ts · encodeSmgWire / parseSmgWire',
    samplePayload: `#Mantis Automaton|Biomech|-0.55,0.35|Articulated biomimetic sculpture
P:abdomen|Segmented Abdomen|core|0|S|0.14|#3b5c7d,0.32,0.72,0.35|0,0.92,-0.15,0.16,1.15,O,0,0;0,0.88,-0.58,0.27,1.25,H,0,0`,
  },
  {
    id: 'swg_wire',
    name: 'SWG-Wire (Outdoor World Genome)',
    tokenReduction: '~74% fewer tokens vs JSON',
    purpose:
      'Compact terrain heightfield, water plane (OC/LV/IC/CL), flora (PN/PM/CY/CR/AP), and landmark (MA/CS/OD/AQ/OR/BT) spec.',
    codeLookupSummary: 'src/world/swgWire.ts · encodeSwgWire / parseSwgWire',
    samplePayload: `#Starlight Fjord|Alpine|0.2,-0.4|Glacial valley with clear reflection basin
W:OC|0.0|#0f2942|0.18
F:PN|120|0.4,1.2|0.8`,
  },
  {
    id: 'spg_wire',
    name: 'SPG-Wire (60 Hz Physics Game Genome)',
    tokenReduction: '~76% fewer tokens vs JSON',
    purpose:
      'Deterministic 60 Hz arena bounds (34..68m), surface physics (ice/turf/asphalt/lunar_regolith/neon_grid), and tactical AI policies.',
    codeLookupSummary: 'src/physics-engine/spgWire.ts · GAME_TEMPLATES',
    samplePayload: `#HBHL Barn Hockey|ice|56,28|0.18,7.4,0.78|balanced_122
A:home|3|14.2,28.5|away|3|14.2,28.5`,
  },
  {
    id: 'ecs_wire',
    name: 'ECS-Wire (Universal 3D Game Cartridge)',
    tokenReduction: '~75% fewer tokens vs JSON',
    purpose:
      'Space type (void_space, ground_plane, sky_islands, dungeon_grid, canyon_corridor), camera rig, win condition, entities, and AI brains.',
    codeLookupSummary: 'src/ecs-engine/ecsWire.ts · compileEcsWire',
    samplePayload: `#Canyon Hover|canyon_corridor|chase_cam|checkpoint_race
E:player|hover_craft|0,1.2,0|ctrl:arcade_hover|hp:100`,
  },
];
