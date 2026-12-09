export type AgentRoleId =
  | 'full_stack'
  | 'film_director'
  | 'game_architect'
  | 'gpu_ops';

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
  readTime: string;
  title: string;
  subtitle: string;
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
  heroArchitecture:
    '/src/assets/images/northbarn_system_isometric_1796755653223.jpg',
  cinemaAovStage:
    '/src/assets/images/cinema_aov_stage_diagram_1796755651737.jpg',
  characterForgeRig:
    '/src/assets/images/character_forge_rig_render_1796755651572.jpg',
} as const;

export const AGENT_ROLE_PROFILES: AgentRoleProfile[] = [
  {
    id: 'full_stack',
    label: 'Full-Stack Studio Architect',
    targetWorkspace: 'NorthBarn Hub + Loom3D + Built-in SQLite + 48 GB Pod',
    primaryObjective:
      'Coordinate end-to-end 3D asset forging, multi-scene film blocking, 60Hz game physics, and local WAL-mode SQLite persistence across isolated studio rooms.',
    coreTools: [
      'POST /api/agent-drive (14 guarded 3D Pair-Runtime tools)',
      'GET /api/hub/state & PUT /api/hub/rooms/:studioId (node:sqlite WAL + STRICT)',
      'Loom3D Left Sidebar Workbench (Cinema Film Director, Sculpt, Game Engine)',
      'POST /api/cloud-gpu/submit (6 headless 48 GB ComfyUI pipelines)',
    ],
    criticalInvariants: [
      'Zero external cloud DB / Zero Firebase: persist strictly to node:sqlite WAL + STRICT tables (/workspace/data/northbarn-hub.db on RunPod).',
      'Enforce all 5 TaskGuard mechanical cages: tool allowlist, Ruskin luminance <= 0.84, flash <= 3.0 Hz, VACE 0.55–0.85, and non-zero byte receipts.',
      'Never pass --highvram to ComfyUI on 48 GB pods so dual 14B Wan 2.2 VACE models smart-swap cleanly at 36.4 GB peak VRAM.',
    ],
  },
  {
    id: 'film_director',
    label: '3D Cinema & Music Video Director',
    targetWorkspace: 'Music & Video Studio + Loom3D Film Director',
    primaryObjective:
      'Direct multi-scene 3D character blocking, sung/spoken phoneme-to-viseme lip-sync, and keyframed camera cuts in Loom3D before overlaying Wan 2.2 VACE video photorealism.',
    coreTools: [
      'Loom3D Film Director (Scene Sequencer, Start->End Floor Paths, 79-Bone Viseme Lip-Sync)',
      'set_cinema_stage_and_cast / set_cinema_beat_fx / set_cinema_rig',
      'build_wan22_shot_pack (Start/Mid/End PNGs + Continuous Depth+Normal .webm control_video)',
      'POST /api/jarvis/critic-scene (5-Lock Continuity Critic)',
    ],
    criticalInvariants: [
      'Keep VACE motion strength clamped between 0.55 and 0.85 (0.62 vocal close-up, 0.72 tracking two-shot, 0.82 wide crane).',
      'Clamp Beat FX luminance <= 0.84 (Ruskin ceiling) and pulse frequency <= 3.0 Hz.',
      'Lock 3-angle Soul-ID turnaround sheets in the Continuity Vault before queueing 48 GB realism takes.',
    ],
  },
  {
    id: 'game_architect',
    label: '60Hz Physics & ECS Game Architect',
    targetWorkspace: 'Game Studio + Loom3D Game Engine (ECS & HBHL)',
    primaryObjective:
      'Synthesize and audit playable 3D ECS cartridges and deterministic 60Hz HBHL ice-hockey simulations with fair-play AI and 12-branch counterfactual time travel.',
    coreTools: [
      'load_ecs_cartridge (mandatory 3-second Playability Audit)',
      'set_age_tier / select_hbhl_play / select_hbhl_club',
      'capture_sim_burst -> fork_12_futures -> adopt_best_future',
      'train_fair_play_ai (zero rubber-band speed or magnet cheating)',
    ],
    criticalInvariants: [
      'Every ECS cartridge mutation must pass the 3-second Playability Audit (zero unrecoverable void falls or spawn collisions).',
      'Fair-Play AI training evolves tactical positioning IQ only—never hidden speed multipliers or puck magnetism.',
      'Respect active Game Division rule fences (standard, hbhl_sim, pure_beef).',
    ],
  },
  {
    id: 'gpu_ops',
    label: '48 GB RunPod & CharacterForge Operator',
    targetWorkspace: 'CharacterForge 79-Bone Mesher + Cloud GPU Bridge (:8188)',
    primaryObjective:
      'Forge Khronos-valid 79-bone rigged humanoid .GLB actors and dispatch smart-swapped 48 GB ComfyUI workflows without VRAM OOMs.',
    coreTools: [
      'CharacterForge 256³ Sparse-Grid SDF + 79-Bone Mixamo/VRM Rig + PBD Cloth',
      'POST /api/cloud-gpu/probe & POST /api/cloud-gpu/free-vram',
      'POST /api/cloud-gpu/submit (wan22_vace_48gb, trellis2_glb_48gb, wan22_s2v_48gb, seedvr2_4k_48gb)',
      'GET /api/runpod/pods & POST /api/runpod/dispatch',
    ],
    criticalInvariants: [
      'Require >= 44,000 MiB total VRAM (A40 48GB, L40S 48GB, or RTX 6000 Ada 48GB).',
      'Strip TorchCompile on trellis2_glb_48gb mesh forging to prevent dynamic voxel-shape recompilation stalls.',
      'Validate every forged .GLB with glTF-Validator (numErrors === 0) before mounting onto stage marks.',
    ],
  },
];

export const AGENT_PLAYBOOKS: AgentPlaybook[] = [
  {
    id: 'pod-boot',
    indexLabel: '01',
    subsystem: 'Boot & SQLite Persistence',
    readTime: '3 min',
    title: 'Boot NorthBarn Hub & Verify Built-In SQLite WAL + STRICT State',
    subtitle:
      'Confirm zero-Firebase local persistence on ./data/northbarn-hub.db or RunPod /workspace/data/northbarn-hub.db before mutating studio rooms.',
    visualAsset: {
      src: GENERATED_MANUAL_IMAGES.heroArchitecture,
      alt: 'NorthBarn Studio unified architecture diagram',
      caption:
        'Unified topology: Multi-Studio SQLite Hub (:3000), Loom3D Left-Sidebar Workbench, and 48 GB Headless ComfyUI Worker (:8188).',
    },
    steps: [
      {
        stepNumber: '1.1',
        title: 'Probe Built-In Node 22 SQLite Health',
        rationale:
          'Verify node:sqlite is running in WAL journal mode with all three STRICT tables (studio_rooms, continuity_entities, agent_memories) online.',
        verificationCheck:
          'engine === "node:sqlite" && journalMode === "wal" && strictTables === true',
        codeBlock: {
          label: 'Probe SQLite WAL Status',
          content: 'curl -s http://localhost:3000/api/hub/sqlite-status | jq .',
        },
      },
      {
        stepNumber: '1.2',
        title: 'Hydrate Isolated Studio Blueprints & Continuity Vault',
        rationale:
          'Fetch the full persisted snapshot so Film, Game, and App studio rooms preserve stage locks, Soul-ID sheets, and permanent Jarvis rules across restarts.',
        verificationCheck: 'HTTP 200 with { rooms, entities, memories, status }',
        codeBlock: {
          label: 'Fetch Persisted Hub Snapshot',
          content: 'curl -s http://localhost:3000/api/hub/state | jq .status',
        },
      },
    ],
    failureModes: [
      {
        symptom: 'Database locked under rapid concurrent writes',
        rootCause: 'Missing busy_timeout or non-WAL journal on network mount',
        deterministicFix:
          'sqliteHubDb.ts enforces PRAGMA journal_mode = WAL and PRAGMA busy_timeout = 5000 automatically on boot.',
      },
    ],
  },
  {
    id: 'film-director-realism',
    indexLabel: '02',
    subsystem: 'Loom3D Film Director -> Realism Overlay',
    readTime: '5 min',
    title: 'Direct Multi-Scene 3D Cuts, Lip-Sync & Camera Rails for Video Realism',
    subtitle:
      'Build an exact 3D performance base (character movement paths, sung/spoken viseme lip-sync, and camera cuts) in Loom3D, then overlay Wan 2.2 VACE photorealism with zero spatial drift.',
    visualAsset: {
      src: GENERATED_MANUAL_IMAGES.cinemaAovStage,
      alt: 'Loom3D 3D stage blocking to Fused Depth+Normal AOV pass diagram',
      caption:
        'Loom3D bakes Start/Mid/End RGB anchors plus a continuous Fused Depth+Normal .webm control_video for Wan 2.2 VACE.',
    },
    steps: [
      {
        stepNumber: '2.1',
        title: 'Sequence Cuts & Block Start-to-End Floor Waypoints',
        rationale:
          'Open Loom3D -> Cinema -> Film Director in the left sidebar. Add scene cuts, pick indoor rooms or outdoor terrain, and drag each actor’s ○ Start and ● End floor markers.',
        verificationCheck:
          'Unobstructed 3D stage updates actor travel paths, gaze lock, and 2.39:1 framing live.',
      },
      {
        stepNumber: '2.2',
        title: 'Author Sung Lyrics or Spoken Dialogue for 79-Bone Lip-Sync',
        rationale:
          'Switch an actor to Singing or Talking and enter lyrics/dialogue. The deterministic phoneme-to-viseme solver drives Jaw, Lips, Eyebrows, Chest Breath, and optional Web Audio formant vocal guide.',
        verificationCheck:
          'Live subtitle HUD and 3D character jaw/body articulation track every word across the timeline.',
      },
      {
        stepNumber: '2.3',
        title: 'Bake 3D Base & Open Video Realism Overlay Tool',
        rationale:
          'Click "Bake Scene Base & Open Video Realism Tool" to capture Start/Mid/End PNGs + continuous Depth+Normal .webm control_video and pre-load the docked 48 GB Cloud GPU drawer.',
        verificationCheck:
          'Cloud GPU drawer opens docked on the right with Start/Mid/End/AOV previews and VACE clamped to 0.62–0.82.',
      },
    ],
    failureModes: [
      {
        symptom: 'Plastic / rigid facial motion in Wan 2.2 VACE output',
        rootCause: 'VACE motion strength set above 0.85 on a vocal close-up',
        deterministicFix:
          'Use VACE 0.62 for vocal close-ups, 0.72 for tracking two-shots, and 0.82 for wide chorus crane shots.',
      },
    ],
  },
  {
    id: 'character-forge',
    indexLabel: '03',
    subsystem: 'CharacterForge 79-Bone GLB',
    readTime: '4 min',
    title: 'Forge Rigged 79-Bone Humanoid .GLB Performers for Stage Marks',
    subtitle:
      'Generate watertight 60k-triangle humanoid actors with facial jaw/eyebrow bones, 2K UV albedo textures, and PBD cloth/hair physics.',
    visualAsset: {
      src: GENERATED_MANUAL_IMAGES.characterForgeRig,
      alt: 'CharacterForge 79-bone humanoid skeleton and UV-unwrapped mesh',
      caption:
        '79-bone Mixamo/VRM skeleton including Jaw, Eyes, Eyebrows, Spine1/2, and 30 finger bones for full Film Director articulation.',
    },
    steps: [
      {
        stepNumber: '3.1',
        title: 'Forge & Validate Rigged Performer onto Lead or Co-Star Mark',
        rationale:
          'Click "Forge Rigged .GLB" inside Film Director or Stage & Cast to compile a 79-bone humanoid and mount it directly onto mark_lead or mark_support_a.',
        verificationCheck:
          'Khronos glTF-Validator reports 0 errors and discoverHumanoidRigOnObject binds Jaw, Head, Neck, and Arms.',
      },
    ],
    failureModes: [
      {
        symptom: 'Imported custom GLB stays in static T-pose during lyrics',
        rootCause: 'Non-standard bone prefixes (mixamorig: or VRM J_Bip_C_)',
        deterministicFix:
          'indoorStage3D.ts strips mixamorig:/J_Bip_ prefixes automatically and falls back to blendshape morph targets if no Jaw bone exists.',
      },
    ],
  },
  {
    id: 'pair-runtime-guard',
    indexLabel: '04',
    subsystem: 'AI Pair Runtime & TaskGuard',
    readTime: '3 min',
    title: 'Drive Live 3D Workspaces via Guarded Tool Plans',
    subtitle:
      'Submit natural-language director prompts to /api/agent-drive while TaskGuard enforces mechanical safety and anti-faker receipts.',
    steps: [
      {
        stepNumber: '4.1',
        title: 'Compile & Guard a Multi-Step 3D Plan',
        rationale:
          'POST /api/agent-drive inspects live Ground-Truth telemetry and returns ordered LiveToolName calls vetted by enforceTaskGuardOnPlan().',
        verificationCheck:
          'Every span records real post-execution byte/state receipts in AI X-Ray.',
        codeBlock: {
          label: 'Dispatch Guarded Pair-Runtime Prompt',
          content: `curl -s -X POST http://localhost:3000/api/agent-drive \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"Stage duet in recording loft with starlight at 124 BPM and build Wan 2.2 shot pack","workspace":"world"}' | jq .`,
        },
      },
    ],
    failureModes: [
      {
        symptom: 'TaskGuard blocks completion with unverified_artifact',
        rootCause: 'Plan omitted build_wan22_shot_pack when shot pack was requested',
        deterministicFix:
          'TaskGuard automatically appends build_wan22_shot_pack and verifies data:image/png lengths > 512 bytes.',
      },
    ],
  },
  {
    id: 'ecs-and-hbhl',
    indexLabel: '05',
    subsystem: '60Hz HBHL & Universal ECS Engine',
    readTime: '4 min',
    title: 'Synthesize ECS Games, Fork 12 Futures & Train Fair-Play AI',
    subtitle:
      'Run deterministic 60Hz sports and 3D action cartridges inside the unobstructed Game Engine viewport.',
    steps: [
      {
        stepNumber: '5.1',
        title: 'Load or Synthesize an ECS Cartridge with 3s Sensor Audit',
        rationale:
          'Switch Loom3D to Game Engine -> Universal ECS and load or synthesize a cartridge; runPlayabilityAudit() simulates 180 frames to guarantee survivable spawn geometry.',
        verificationCheck: '3s Sensor badge displays PASS in the left sidebar.',
      },
      {
        stepNumber: '5.2',
        title: 'Capture 60Hz Burst & Fork 12 Counterfactual Futures',
        rationale:
          'In HBHL & Sports Arenas -> Physics Lab -> Time-Travel, capture a live physics burst, scrub any frame, and fork 12 parallel 3-second tactical futures.',
        verificationCheck:
          'Top-scoring branch highlights goal/possession delta and adopts cleanly into live play.',
      },
    ],
    failureModes: [
      {
        symptom: 'AI opponents feel unfair for younger age tiers',
        rootCause: 'Mismatch between age coaching tier and tactical press speed',
        deterministicFix:
          'Select u8 or u11 age tier and run Fair-Play AI Trainer (zero rubber-band speed cheats enforced).',
      },
    ],
  },
  {
    id: 'runpod-48gb',
    indexLabel: '06',
    subsystem: 'RunPod 48 GB Headless ComfyUI',
    readTime: '4 min',
    title: 'Run Smart-Swapped 48 GB Video Realism & Native 4K Mastering',
    subtitle:
      'Link an NVIDIA A40 / L40S / 6000 Ada 48 GB pod on :8188 and execute all 6 open-weight pipelines under 38.6 GB peak VRAM.',
    steps: [
      {
        stepNumber: '6.1',
        title: 'Probe 48 GB Pod & Smart-Swap Flags',
        rationale:
          'Ensure ComfyUI booted via start-pod.sh WITHOUT --highvram so High-Noise 14B, Low-Noise 14B, and SeedVR2 7B swap cleanly through host RAM.',
        verificationCheck: 'Total VRAM >= 44,000 MiB and queue status online.',
        codeBlock: {
          label: 'Probe Linked ComfyUI Worker',
          content: `curl -s -X POST http://localhost:3000/api/cloud-gpu/probe \\
  -H "Content-Type: application/json" \\
  -d '{}' | jq .`,
        },
      },
    ],
    failureModes: [
      {
        symptom: 'CUDA OOM when transitioning from Wan 2.2 Low-Noise 14B to SeedVR2 4K',
        rootCause: 'ComfyUI launched with --highvram pinning models in GPU memory',
        deterministicFix:
          'Relaunch with start-pod.sh (no --highvram) and call POST /api/cloud-gpu/free-vram between heavy stages.',
      },
    ],
  },
  {
    id: 'continuity-critic',
    indexLabel: '07',
    subsystem: '5-Lock Continuity Critic',
    readTime: '3 min',
    title: 'Audit Multi-Beat Blueprints Before Full GPU Batch Renders',
    subtitle:
      'Run deterministic 5-Lock checks + calibrated rubric scoring across all 12 story beats.',
    steps: [
      {
        stepNumber: '7.1',
        title: 'Verify Soul-ID Pins & Safe Luminance / VACE Locks',
        rationale:
          'Pin 3-angle character turnaround sheets in the Continuity Vault and run the Blind Critic before dispatching Stage 5–7 renders.',
        verificationCheck:
          'All beats pass Ruskin <= 0.84, Flash <= 3.0 Hz, and VACE 0.55–0.85.',
      },
    ],
    failureModes: [
      {
        symptom: 'Wardrobe or face drift across cuts in AI music video',
        rootCause: 'Unpinned Soul-ID entity sheet or missing 3D Depth+Normal control_video',
        deterministicFix:
          'Pin the character sheet in the Continuity Vault and bake the 3D scene base in Loom3D Film Director.',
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
    methodOrScope: 'Pair Tool · any',
    metricBadge: 'UI Switch',
    summary: 'Switch Loom3D between 3D Cinema Stage, 3D Sculptor, and 60fps Game Engine.',
    parametersSchema: '{ workspace: "world" | "asset" | "engine" }',
    guardrailNote: 'Checked against ExpectedTaskContract to prevent off-task workspace drift.',
  },
  {
    id: 'tool_set_cinema_stage_and_cast',
    category: 'live_tool',
    name: 'set_cinema_stage_and_cast',
    methodOrScope: 'Pair Tool · world',
    metricBadge: 'Stage & Marks',
    summary: 'Configure indoor soundstage/loft room or outdoor terrain and ground multi-character floor marks.',
    parametersSchema:
      '{ mode: "indoor_room" | "outdoor_world", roomId?: "recording_loft" | "obsidian_soundstage" | "cathedral_hall" | "barn_workshop", formationId?: "solo_center" | "duet_conversation" | "band_triangle" | "dramatic_diagonal" }',
    guardrailNote: 'Clamps all actor X/Z coordinates inside room walls automatically.',
  },
  {
    id: 'tool_stage_sculpt_in_cinema',
    category: 'live_tool',
    name: 'stage_sculpt_in_cinema',
    methodOrScope: 'Pair Tool · world',
    metricBadge: 'Actor Mount',
    summary: 'Mount the active 3D Sculpt or imported/forged rigged .GLB onto a stage mark.',
    parametersSchema: '{ slotRole?: "lead" | "support_a" | "support_b" }',
    guardrailNote: 'Preserves 79-bone humanoid rig bindings for Film Director lip-sync.',
  },
  {
    id: 'tool_set_cinema_beat_fx',
    category: 'live_tool',
    name: 'set_cinema_beat_fx',
    methodOrScope: 'Pair Tool · world',
    metricBadge: '60fps Shader FX',
    summary: 'Drive BPM-locked starlight, rain, aurora, floor ripples, or beat halo lighting.',
    parametersSchema:
      '{ preset: "off" | "rain_streaks" | "starlight_motes" | "aurora_ribbons" | "reflection_ripple" | "beat_bloom", bpm: number, intensity: number }',
    guardrailNote: 'Clamped mathematically to Ruskin luminance <= 0.84 and flash <= 3.0 Hz.',
  },
  {
    id: 'tool_set_cinema_rig',
    category: 'live_tool',
    name: 'set_cinema_rig',
    methodOrScope: 'Pair Tool · world',
    metricBadge: 'Camera Rail',
    summary: 'Activate automated orbit, crane, dolly, or close-up camera rail trajectories.',
    parametersSchema:
      '{ rigMode: "orbit" | "crane" | "dolly" | "canyon", playing: boolean }',
    guardrailNote: 'Maps camera motion class directly to recommended Wan 2.2 VACE strength.',
  },
  {
    id: 'tool_build_wan22_shot_pack',
    category: 'live_tool',
    name: 'build_wan22_shot_pack',
    methodOrScope: 'Pair Tool · world',
    metricBadge: 'Shot Pack v2',
    summary: 'Capture Start/Mid/End RGB PNG anchors + Fused Depth/Normal AOV pass for 48 GB video realism.',
    parametersSchema: '{ openCloudDrawer?: boolean }',
    guardrailNote: 'Anti-Faker Gate verifies non-zero PNG data URLs before marking complete.',
  },
  {
    id: 'tool_load_ecs_cartridge',
    category: 'live_tool',
    name: 'load_ecs_cartridge',
    methodOrScope: 'Pair Tool · engine',
    metricBadge: '3s Sensor Audit',
    summary: 'Mount a 3D Universal ECS game cartridge and execute a 180-frame playability audit.',
    parametersSchema:
      '{ cartridgeId: "space_6dof" | "sky_platformer" | "mech_dungeon" | "canyon_hover" }',
    guardrailNote: 'Fails audit if player falls into void or collides unavoidably within 3s.',
  },
  {
    id: 'tool_set_age_tier',
    category: 'live_tool',
    name: 'set_age_tier',
    methodOrScope: 'Pair Tool · engine',
    metricBadge: 'HBHL Physics',
    summary: 'Calibrate skating speed, pass assist, and AI reaction cadence for youth-to-varsity tiers.',
    parametersSchema: '{ tierId: "u8" | "u11" | "u14" | "u18" }',
    guardrailNote: 'Strict enum validation in TaskGuard.',
  },
  {
    id: 'tool_select_hbhl_play',
    category: 'live_tool',
    name: 'select_hbhl_play',
    methodOrScope: 'Pair Tool · engine',
    metricBadge: '3D Playbook',
    summary: 'Project animated coaching spline routes onto the 3D HBHL ice sheet.',
    parametersSchema: '{ playId: string }',
    guardrailNote: 'Updates live AI formation targets immediately.',
  },
  {
    id: 'tool_select_hbhl_club',
    category: 'live_tool',
    name: 'select_hbhl_club',
    methodOrScope: 'Pair Tool · engine',
    metricBadge: '8 HBHL Clubs',
    summary: 'Apply authentic HBHL club jersey colors, crest identity, and line tendencies.',
    parametersSchema: '{ clubId: string }',
    guardrailNote: 'Zero impact on physics fairness invariants.',
  },
  {
    id: 'tool_capture_sim_burst',
    category: 'live_tool',
    name: 'capture_sim_burst',
    methodOrScope: 'Pair Tool · engine',
    metricBadge: '60Hz Ring Buffer',
    summary: 'Snapshot live 60Hz deterministic rigid-body frames for time-travel scrubbing.',
    parametersSchema: '{ frames?: number }',
    guardrailNote: 'Required prerequisite before fork_12_futures.',
  },
  {
    id: 'tool_fork_12_futures',
    category: 'live_tool',
    name: 'fork_12_futures',
    methodOrScope: 'Pair Tool · engine',
    metricBadge: '12x Sim Fork',
    summary: 'Simulate 12 parallel 3-second tactical policy variations from the current physics frame.',
    parametersSchema: '{ horizonSec?: number }',
    guardrailNote: 'Deterministic rollouts scored by honest possession & shot quality.',
  },
  {
    id: 'tool_adopt_best_future',
    category: 'live_tool',
    name: 'adopt_best_future',
    methodOrScope: 'Pair Tool · engine',
    metricBadge: 'Commit Branch',
    summary: 'Adopt the winning counterfactual future policy into live gameplay.',
    parametersSchema: '{ branchIndex?: number }',
    guardrailNote: 'Verifies forkReport exists before committing.',
  },
  {
    id: 'tool_train_fair_play_ai',
    category: 'live_tool',
    name: 'train_fair_play_ai',
    methodOrScope: 'Pair Tool · engine',
    metricBadge: 'Anti-Cheat AI',
    summary: 'Evolve honest AI spacing and passing weights without rubber-band speed cheats.',
    parametersSchema: '{ generations?: number }',
    guardrailNote: 'Hard-locks speedMultiplier === 1.0 and puckMagnet === 0.',
  },

  // HTTP Endpoints
  {
    id: 'http_sqlite_status',
    category: 'http_endpoint',
    name: 'GET /api/hub/sqlite-status',
    methodOrScope: 'HTTP · SQLite WAL',
    metricBadge: '0ms Local DB',
    summary: 'Return built-in node:sqlite WAL journal status, active DB file path, and STRICT row counts.',
    parametersSchema: 'Query: none -> { ok, engine: "node:sqlite", dbPath, journalMode: "wal", counts }',
    guardrailNote: 'Zero Firebase / zero external cloud credentials required.',
  },
  {
    id: 'http_hub_state',
    category: 'http_endpoint',
    name: 'GET /api/hub/state',
    methodOrScope: 'HTTP · SQLite WAL',
    metricBadge: 'Full Hydration',
    summary: 'Load all persisted studio rooms, Continuity Vault sheets, and scoped Jarvis memories.',
    parametersSchema: 'Query: none -> { ok, rooms, entities, memories, status }',
    guardrailNote: 'Used on app boot and page refresh for deterministic state recovery.',
  },
  {
    id: 'http_put_room',
    category: 'http_endpoint',
    name: 'PUT /api/hub/rooms/:studioId',
    methodOrScope: 'HTTP · SQLite WAL',
    metricBadge: 'STRICT Upsert',
    summary: 'Persist stage approvals, locked style, rule fences, and film scene blocks for film | game | app.',
    parametersSchema: 'Body: IsolatedStudioRoomState JSON',
    guardrailNote: 'Validated against studio_rooms STRICT table schema.',
  },
  {
    id: 'http_put_entity',
    category: 'http_endpoint',
    name: 'PUT /api/hub/entities/:id',
    methodOrScope: 'HTTP · SQLite WAL',
    metricBadge: 'Soul-ID Vault',
    summary: 'Upsert a Continuity Vault character, location, or prop sheet (plus /batch and DELETE).',
    parametersSchema: 'Body: { studioId, entity: VaultEntitySheet }',
    guardrailNote: 'Preserves pinnedToWorldBible integer constraint (0 | 1).',
  },
  {
    id: 'http_put_memory',
    category: 'http_endpoint',
    name: 'PUT /api/hub/memories/:id',
    methodOrScope: 'HTTP · SQLite WAL',
    metricBadge: 'Scoped Memory',
    summary: 'Persist permanent co-director rules and notes scoped to hub, film, game, or app.',
    parametersSchema: 'Body: PermanentStudioNote JSON',
    guardrailNote: 'Enforces cross-studio memory isolation.',
  },
  {
    id: 'http_agent_drive',
    category: 'http_endpoint',
    name: 'POST /api/agent-drive',
    methodOrScope: 'HTTP · Pair Runtime',
    metricBadge: 'TaskGuard Vetted',
    summary: 'Compile natural-language direction + 3D telemetry into guarded LiveToolName execution steps.',
    parametersSchema: 'Body: { prompt: string, workspace: string, groundTruth?: object }',
    guardrailNote: 'Falls back to deterministic local planner if Gemini key is absent.',
  },
  {
    id: 'http_synthesize_wires',
    category: 'http_endpoint',
    name: 'POST /api/synthesize[-world|-game|-ecs]',
    methodOrScope: 'HTTP · Wire DSLs',
    metricBadge: '~75% Token Save',
    summary: 'Synthesize or mutate 3D Sculpt (SMG), World (SWG), Arena (SPG), or ECS cartridges.',
    parametersSchema: 'Body: { prompt: string, mode: "generate" | "mutate", currentGenome?: object }',
    guardrailNote: 'Validates and repairs wire grammar deterministically before returning.',
  },
  {
    id: 'http_cloud_gpu_submit',
    category: 'http_endpoint',
    name: 'POST /api/cloud-gpu/submit',
    methodOrScope: 'HTTP · 48 GB Bridge',
    metricBadge: 'ComfyUI :8188',
    summary: 'Upload 3D Shot Pack anchors / Depth+Normal control_video and queue a 48 GB ComfyUI workflow.',
    parametersSchema: 'Body: { pipelineId, prompt, vaceStrength, shotPack?, podUrl? }',
    guardrailNote: 'Clamps VACE strength to [0.55, 0.85] before dispatch.',
  },

  // 6 ComfyUI 48 GB Pipelines
  {
    id: 'gpu_wan22_vace',
    category: 'gpu_pipeline',
    name: 'wan22_vace_48gb',
    methodOrScope: 'Stage 5 · Video Realism',
    metricBadge: '36.4 GB Peak',
    summary: 'Overlay photorealistic skin, fabric, lighting, and hair onto Loom3D Depth+Normal blocking videos.',
    parametersSchema: 'Inputs: Start/Mid/End PNGs + Fused Depth/Normal .webm + VACE 0.62–0.82',
    guardrailNote: 'Smart-swaps High-Noise 14B and Low-Noise 14B BF16 in RAM (never pass --highvram).',
  },
  {
    id: 'gpu_wan22_s2v',
    category: 'gpu_pipeline',
    name: 'wan22_s2v_48gb',
    methodOrScope: 'Stage 5 · Lip-Sync',
    metricBadge: '33.2 GB Peak',
    summary: 'Audio-driven vocal and dialogue lip-sync refinement paired with 3D jaw/viseme blocking.',
    parametersSchema: 'Inputs: Hero portrait/frame + vocal stem WAV + wav2vec2 conditioning',
    guardrailNote: 'Fits comfortably on single 48 GB A40 / L40S with 14.8 GB headroom.',
  },
  {
    id: 'gpu_trellis2_glb',
    category: 'gpu_pipeline',
    name: 'trellis2_glb_48gb',
    methodOrScope: 'Stage 3 · 3D Mesh Forge',
    metricBadge: '29.8 GB Peak',
    summary: 'Image-to-3D textured PBR .GLB hero asset and prop generation for Loom3D stage marks.',
    parametersSchema: 'Inputs: Clean reference turnaround PNG -> 4K PBR .glb',
    guardrailNote: 'TorchCompile stripped automatically to avoid dynamic voxel recompilation hangs.',
  },
  {
    id: 'gpu_seedvr2_4k',
    category: 'gpu_pipeline',
    name: 'seedvr2_4k_48gb',
    methodOrScope: 'Stage 7 · 4K Master',
    metricBadge: '38.6 GB Peak',
    summary: 'Temporal diffusion upscaling from 720p production cuts to native 3840×2160 24fps cinema master.',
    parametersSchema: 'Inputs: Stage 5 MP4/WebM cut -> 17-frame temporal overlapping chunks',
    guardrailNote: 'Call /api/cloud-gpu/free-vram before launching after a Wan 2.2 run.',
  },
  {
    id: 'gpu_qwen_style',
    category: 'gpu_pipeline',
    name: 'qwen_image_edit_style_48gb',
    methodOrScope: 'Stage 1 & 3 · 20B Edit',
    metricBadge: '34.8 GB Peak',
    summary: 'Zero-API 20B style switching and 3-angle Soul-ID character turnaround sheet generation.',
    parametersSchema: 'Inputs: Source frame/concept + locked production style prompt',
    guardrailNote: 'Maintains facial and wardrobe identity across front, 3/4, and profile views.',
  },
  {
    id: 'gpu_flux_kontext',
    category: 'gpu_pipeline',
    name: 'flux_kontext_style_48gb',
    methodOrScope: 'Stage 1 & 3 · Look-Dev',
    metricBadge: '26.4 GB Peak',
    summary: 'Fast geometry-locked set and lighting look-development restyling on 3D viewport captures.',
    parametersSchema: 'Inputs: Loom3D viewport PNG + lighting/material prompt',
    guardrailNote: 'Preserves 3D camera perspective and architectural lines.',
  },
];

export const WIRE_DSL_SPECS: WireDslSpec[] = [
  {
    id: 'smg_wire',
    name: 'SMG-Wire (Semantic Mesh Genome)',
    tokenReduction: '~76% fewer tokens vs JSON',
    purpose:
      'Encodes multi-part 3D articulated sculptures, CSG boolean carves, PBR materials, and spline radii for sub-2s LLM synthesis.',
    codeLookupSummary: 'src/engine/smgWire.ts · encodeSmgWire() / parseSmgWire()',
    samplePayload: `#Aria Stage Mic|prop|0.12,-0.24|Vintage ribbon vocal microphone
P:stand|Tripod Base|limb|0|L|0.08|#2a2f3a,0.35,0.85,0.2|0,0,0,0.18,1,C,0.2,0;0,1.35,0,0.025,1,C,0.3,0
P:capsule|Ribbon Head|head|0|L|0.05|#d4af37,0.22,0.92,0.5|0,1.42,0,0.065,1.2,O,0.4,0;0,1.56,0,0.06,1.2,O,0.4,0`,
  },
  {
    id: 'swg_wire',
    name: 'SWG-Wire (Semantic World Genome)',
    tokenReduction: '~78% fewer tokens vs JSON',
    purpose:
      'Encodes outdoor heightfield geology, erosion, water bodies, biome flora clusters, atmosphere sun/fog, and architectural landmarks.',
    codeLookupSummary: 'src/world/swgWire.ts · encodeSwgWire() / parseSwgWire()',
    samplePayload: `#Aethelgard Basin|cinematic_fantasy|-0.35,0.42| flooded obsidian caldera
T:42|0.58|0.44|0.62|0.18|OC
A:28|195|#f59e0b|#1e293b|0.24
B:PN,0.65|AP,0.35
L:MA,0,0,1.25|OB,-18,22,1.1`,
  },
  {
    id: 'spg_wire',
    name: 'SPG-Wire (60Hz Sports & Arena Physics Genome)',
    tokenReduction: '~74% fewer tokens vs JSON',
    purpose:
      'Encodes rink/arena dimensions, surface glide friction, carving grip, puck/ball restitution, and Fair-Play tactical policies.',
    codeLookupSummary: 'src/physics-engine/spgWire.ts · encodeSpgWire() / parseSpgWire()',
    samplePayload: `#NorthBarn Pond Classic|hockey_5v5|ice|60x28
P:friction=0.014|grip=0.86|restitution=0.78|maxSpeed=9.4
T:home=balanced_122|away=aggressive_press|fairPlay=1`,
  },
  {
    id: 'ecs_wire',
    name: 'ECS-Wire (Universal 3D Entity-Component-System)',
    tokenReduction: '~75% fewer tokens vs JSON',
    purpose:
      'Encodes any 3D game genre (6DoF space dogfighter, sky platformer, mech dungeon, canyon hover-racer) with controllers, AI brains, and win rules.',
    codeLookupSummary: 'src/ecs-engine/ecsWire.ts · encodeEcsWire() / parseEcsWire()',
    samplePayload: `#Nebula Viper 6DoF|space_6dof|void_space|rig=6dof_chase|win=score:500
E:player|ship_viper|0,0,0|ctrl=6dof_flight|wpn=plasma_twin
E:drone_squad|drone_orbiter|0,12,-65|count=8|ai=orbit_strafe`,
  },
];
