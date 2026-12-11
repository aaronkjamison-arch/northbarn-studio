# NorthBarn Studio Hub — AI Agent Operational Field Manual (`AGENTS.md`)

> **Repository:** `https://github.com/aaronkjamison-arch/northbarn-studio`
> **Architecture:** NorthBarn Studio Hub v1.1.0 (`Loom 3D` + Built-in `node:sqlite` WAL/STRICT + `RunPod 48 GB` Headless ComfyUI)
> **Persistence:** Zero external cloud DB / Zero Firebase — 100% local & RunPod persistent volume SQLite (`node:sqlite` · `WAL` + `STRICT` tables at `/workspace/data/northbarn-hub.db` on RunPod or `./data/northbarn-hub.db` locally).

---

## 1. System Topology & Core Invariants

NorthBarn Studio unites four isolated creative production environments with a deterministic 3D Pair Runtime and a headless 48 GB open-weight GPU worker:

1. **Unified Multi-Studio Hub (`src/hub/northBarnStudioStore.ts` + `src/hub/sqliteHubDb.ts`)**
   - **Music & Video Studio (`film` — 7 Stages):** 12-Beat / 4-Act Story Arc, 4-Agent Jarvis Crew (Showrunner, Board Op, Tea-Ride, Blind Critic), 5-Lock Continuity (`allowSinging: 0` Silent Acting default, Ruskin luminance `<= 0.84`, flash rate `<= 3.0 Hz`, pinned 3-angle Soul-ID turnarounds, `@Ingredient` locks), and canonical `northbarn.shotpack.v3` / `northbarn.shotpack_bundle.v3` export.
   - **Game Studio (`game` — 6 Stages):** 60Hz deterministic Home Barn Hockey League (`HBHL`) ice simulator (`u8`/`u11`/`u14`/`u18` age tiers, `standard` / `hbhl_sim` / `pure_beef` rule fences, 12-future time-travel ring buffer, anti-rubber-band Fair-Play AI) + Universal 3D ECS Engine (`space_6dof`, `sky_platformer`, `mech_dungeon`, `canyon_hover`) with mandatory 3-second Playability Audit and standalone single-file HTML5 export.
   - **3D Sculpt & Hero Character Forge (`asset` / Stage 3):** Adaptive `256³+` sparse-grid organic SDF meshing (60,000 triangles), non-overlapping UV unwrap + `2048×2048` camera-aligned reference albedo baking, 79-bone Mixamo/VRM humanoid rig + 4-joint heat-diffusion skin weights, PBD silk cloth & twin-braid secondary motion across 6 clips (`idle`, `walk`, `kneel`, `head_turn`, `reach`, `surge`), validated by Khronos `glTF-Validator` (`numErrors === 0`).
   - **App & Web Studio (`app`):** Isolated vault with Obsidian Dark (`#0B0E14`) + Sunlight (`#F4F5F7`) contrast auditing and offline-first blueprint generation.

2. **Built-in SQLite (`node:sqlite` · WAL + STRICT) Persistence (`server.ts` + `src/hub/sqliteHubDb.ts`)**
   - **Database Path Resolution:**
     1. `NORTHBARN_DB_PATH` environment variable if set.
     2. `/workspace/data/northbarn-hub.db` automatically on RunPod pods whenever `/workspace` exists.
     3. `./data/northbarn-hub.db` in local development.
   - **Pragmas & Schema:** `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;` across three `STRICT` tables:
     - `studio_rooms` (`studio_id` PK `'film' | 'game' | 'app'`, stage approvals, locked style, rule fence, `room_extra_json`)
     - `continuity_entities` (`id` PK, `studio_id`, Soul-ID multi-angle sheets, `pinned_to_world_bible` `0|1`)
     - `agent_memories` (`id` PK, `target_scope` `'hub'|'film'|'game'|'app'`, `kind` `'rule'|'note'|'chat_turn'`, `pinned` `0|1`)

---

## 2. The 5 Mechanical Hard Guardrails (`src/agent/taskGuard.ts`)

Agents cannot bypass these rules via prose; `enforceTaskGuardOnPlan()` enforces them mathematically on every turn:

1. **Strict Tool Cage (`tool_allowlist`):** Rejects hallucinated tool names, shell/DB commands, and non-allowlisted enum values (`hallucinated_tool`).
2. **Ruskin & Flash Ceiling (`visual_safety_clamp`):** Clamps luminance/intensity `<= 0.84` (`RUSKIN_MAX_LUMINANCE`) and pulse rate `<= 3.0 Hz` (`MAX_SAFE_FLASH_HZ`).
3. **VACE 0.55–0.85 Motion Lock (`vace_motion_clamp`):** Blocks stiff `0.96` polygon lock; clamps `vaceStrength` strictly to `[0.55, 0.85]` (`closeup_acting: 0.62`, `balanced_stage: 0.72`, `wide_crane: 0.82`).
4. **On-Task Scope Lock (`scope_drift_lock`):** Infers `ExpectedTaskContract` from the director's prompt (`inferExpectedTaskContract`) and prevents cross-workspace drift (`off_task_drift`).
5. **Anti-Faker Receipt Gate (`real_receipt_proof`):** Verifies actual 3D state mutations and non-zero PNG/AOV/GLB byte receipts before allowing completion (`fake_completion`, `unverified_artifact`), automatically queuing missing required steps.

---

## 3. All 14 Live Pair-Runtime Tools (`src/agent/pairRuntime.ts`)

Emit ordered `{ tool, args, reason }` steps via `POST /api/agent-drive`:

| Tool Name | Workspace | Purpose & Key Arguments |
| :--- | :--- | :--- |
| `set_workspace` | `any` | `{ workspace: "engine" \| "asset" \| "world" }` |
| `load_ecs_cartridge` | `engine` | `{ cartridgeId: "space_6dof" \| "sky_platformer" \| "mech_dungeon" \| "canyon_hover" }` + 3s Playability Audit |
| `set_age_tier` | `engine` | `{ tierId: "u8" \| "u11" \| "u14" \| "u18" }` skating & reaction physics |
| `select_hbhl_play` | `engine` | `{ playId: string }` project 3D playbook splines onto ice |
| `select_hbhl_club` | `engine` | `{ clubId: string }` apply 8-club HBHL jersey palette & tactics |
| `capture_sim_burst` | `engine` | `{ frames?: number }` record deterministic 60Hz burst into ring buffer |
| `fork_12_futures` | `engine` | `{ horizonSec?: number }` simulate 12 parallel 3s counterfactual branches |
| `adopt_best_future` | `engine` | `{ branchIndex?: number }` commit top-fitness branch to live physics/AI |
| `train_fair_play_ai` | `engine` | `{ generations?: number }` evolve honest Teamwork IQ (zero rubber-banding) |
| `stage_sculpt_in_cinema` | `world` | `{ slotRole?: "lead" \| "support_a" \| "support_b" }` mount Sculpt/GLB onto stage mark |
| `set_cinema_stage_and_cast` | `world` | `{ mode: "indoor_room" \| "outdoor_world", roomId?: "recording_loft" \| "obsidian_soundstage" \| "cathedral_hall" \| "barn_workshop", formationId?: "solo_center" \| "duet_conversation" \| "band_triangle" \| "dramatic_diagonal" }` |
| `set_cinema_beat_fx` | `world` | `{ preset: "off" \| "rain_streaks" \| "starlight_motes" \| "aurora_ribbons" \| "reflection_ripple" \| "beat_bloom", bpm: number, intensity: number }` (`<= 0.84`) |
| `set_cinema_rig` | `world` | `{ rigMode: "orbit" \| "crane" \| "dolly" \| "canyon", playing: boolean }` |
| `build_wan22_shot_pack` | `world` | `{ openCloudDrawer?: boolean }` bake Start/Mid/End PNGs + 24fps Depth/Normal AOVs (`loom3d.wan22_shot_pack.v2`, normalized to canonical `northbarn.shotpack.v3` / `northbarn.shotpack_bundle.v3` via `src/hub/shotPackV3.ts`) |

---

## 4. Token-Compact Wire DSLs (~75% Fewer Tokens Than JSON)

- **SMG-Wire (`src/engine/smgWire.ts`):**
  `#Name|Category|lx,ly|Description`
  `P:id|name|role|mirror(0/1)|topo(L/S/C)|blend|hex,rough,metal,coat|x,y,z,r,aspect,profile(C/O/B/H/A/D/R),sharp,roll;...`
- **SWG-Wire (`src/world/swgWire.ts`):** Compact outdoor terrain, water (`OC`/`LV`/`IC`/`CL`), flora (`PN`/`PM`/`CY`/`CR`/`AP`), and landmarks (`MA`/`CS`/`OD`/`AQ`/`OR`/`BT`).
- **SPG-Wire (`src/physics-engine/spgWire.ts`):** 60Hz arena bounds (`34..68m`), surface (`ice`/`turf`/`asphalt`/`lunar_regolith`/`neon_grid`), glide friction, lateral carving grip, and tactical policies (`balanced_122`, `aggressive_press`, `defensive_counter`, `chaos_brawl`).
- **ECS-Wire (`src/ecs-engine/ecsWire.ts`):** Space type (`void_space`, `ground_plane`, `sky_islands`, `dungeon_grid`, `canyon_corridor`), camera rig, win condition, entities, controllers, AI brains, and weapons.

---

## 5. HTTP Server Endpoints (`server.ts` on `:3000`)

### SQLite Hub Persistence (`node:sqlite` WAL + STRICT)
- `GET /api/hub/sqlite-status` — Engine (`node:sqlite`), `dbPath`, `journalMode` (`wal`), `strictTables`, and row counts.
- `GET /api/hub/state` — Full persisted snapshot (`rooms`, `entities`, `memories`) for instant boot/refresh hydration.
- `PUT /api/hub/rooms/:studioId` — Upsert isolated studio room (`film`, `game`, `app`) + `roomExtra` JSON.
- `PUT /api/hub/entities/:id` & `POST /api/hub/entities/batch` & `DELETE /api/hub/entities/:id` — Upsert/delete Continuity Vault sheets.
- `PUT /api/hub/memories/:id` & `DELETE /api/hub/memories/:id` — Upsert/delete permanent Jarvis rules, notes, and chat turns.

### 3D Synthesis, Pair Runtime & Jarvis Crew (100% Signed-In Antigravity CLI — Zero Ollama)
- **Permanent AI Engine Boundary Rule (Enforced in Unit Tests & CI):**
  - **100% of `/api/jarvis/*`, `/api/agent-drive`, `/api/synthesize*`, and `GET /api/ai/status` run exclusively through signed-in Antigravity CLI (`agy` / `agy.exe` via `src/hub/agyCliRouter.ts`, default model `gemini-4-carbon-high`, `0 MB` local GPU VRAM).**
  - **Ollama (`src/hub/localAiRouter.ts`) is strictly fenced to optional lightweight context search only (plus `POST /api/ai/unload` VRAM cleanup) and MUST NEVER be wired to Jarvis, planning, critic, driver, or synthesis routes.** `server.ts` must never import or call `runLocalOllamaChat`, `runLocalOllamaJson`, or `getOllamaStatus` (enforced by `src/hub/noOllamaOnJarvis.test.ts` and `.github/workflows/ci.yml`).
- **Antigravity CLI Execution & Lock Flags (`src/hub/agyCliRouter.ts`):**
  - Spawns `agy` / `agy.exe` via `child_process.spawn(..., { shell: false, env: buildMinimalAgyEnv() })` with NDJSON over stdin/stdout (`--sandbox --disable-slash-commands --print-timeout "${timeoutMs}ms" --model gemini-4-carbon-high --input-format stream-json --output-format stream-json`), an explicit minimal child `env` allowlist (stripping server secrets), delimited untrusted prompt/snapshot blocks, isolated temp directory `--json-schema`, magic-byte validated PNG/JPEG/WEBP image staging (`<= 6 MB`) via `--add-dir`, hard timeout kill + `finished_reason === "print_timeout"` mapping (`504`), fail-closed `400`/`415`/`422`/`502`/`503`/`504` errors (zero silent fallbacks), and temp conversation cleanup (`agy conversations clean -y <id>`).
  - Verified lock/isolation flags supported by `agy.exe`: `--sandbox`, `--disable-slash-commands`, `--print-timeout "${timeoutMs}ms"` (Go duration unit such as `ms` or `s` is required; never pass a bare number, and never pass `--dangerously-skip-permissions`).
  - When `agy.exe` hits `--print-timeout`, it emits `result.status: "SUCCESS"` with `result.finished_reason: "print_timeout"`; `src/hub/agyCliRouter.ts` maps `finished_reason === "print_timeout"` to HTTP `504` (`AgyCliError`).
  - **CRITICAL:** `agy.exe` has **NO `--allowed-tools` flag**, rejects unknown `--agent` values, and treats `--mode` as a no-op warning when `--disable-slash-commands` is set. Use the verified lock flags above together with isolated temp working directories, minimal `env` allowlist, and `--json-schema`.
- **Antigravity CLI Endpoints (`src/hub/agyCliRouter.ts` · `0 MB` Local GPU VRAM):**
  - `GET /api/ai/status` — Probe signed-in Antigravity CLI reachability & available models via `getAgyCliStatus()` (`200` ready / `503` unreachable, returning `{ engine: "agy", ...status }`).
  - `POST /api/jarvis/studio-chat` — Jarvis Co-Director Chat (`runAgyJsonTurn`) with **Propose-then-Apply Board Gate (`src/App.tsx` + `src/components/northbarn/JarvisSideSnapDock.tsx`)**: never silently mutates studio state; structured outputs (`updatedConceptText`, `memoryToSave`, `newContinuityEntity`, `scenePatch`) appear in a `Pending Board Proposal (Not Saved Yet)` card with explicit **Apply Proposal** / **Dismiss** buttons before SQLite writes.
  - `POST /api/jarvis/plan-video` — 12-Beat / 4-Act video blueprint synced to BPM (`runAgyJsonTurn` with strict enum JSON Schema + fail-closed `422` validation + `runContinuityCriticAudit`).
  - `POST /api/jarvis/critic-scene` — Blind Continuity Critic (`runAgyJsonTurn` calibrated rubric + deterministic 5-Lock audit + fail-closed `422` rubric validation).
  - `POST /api/agent-drive` — Compile director prompt + Ground-Truth Bus state into guarded `LiveToolName` steps (`runAgyJsonTurn` with strict `LIVE_TOOL_SPECS` enum schema; `422` if zero valid steps).
  - `POST /api/synthesize` (`SMG-Wire`, supports magic-byte validated vision trace attachments via `runAgyTextTurn`), `POST /api/synthesize-world` (`SWG-Wire`), `POST /api/synthesize-game` (`SPG-Wire`), `POST /api/synthesize-ecs` (`ECS-Wire`, fails closed `422` on failed 3-second playability audit).
  - If Antigravity CLI is unreachable, times out, returns malformed JSON, or emits a Wire payload that fails structural validation, endpoints stop and return an explicit `4xx`/`5xx` error without silent fallbacks.
- **Optional Local VRAM Cleanup Only:**
  - `POST /api/ai/unload` — Unload any optional local Ollama context-search models from VRAM (`keep_alive: 0`) via `unloadOllamaModels()` and return remaining loaded models.

### RunPod 48 GB & Headless ComfyUI (`:8188`) Bridge
- `GET /api/cloud-gpu/config`, `POST /api/cloud-gpu/probe`, `POST /api/cloud-gpu/free-vram`, `POST /api/cloud-gpu/submit`, `POST /api/cloud-gpu/status`, `POST /api/cloud-gpu/download-output`.
- `GET /api/runpod/pods`, `GET /api/runpod/config-status`, `POST /api/runpod/dispatch`.

---

## 6. RunPod 48 GB Smart-Swap Rules (`start-pod.sh`)

- **Minimum VRAM Floor:** `>= 44,000 MiB` (`NVIDIA A40 48 GB`, `L40S 48 GB`, or `RTX 6000 Ada 48 GB`).
- **CRITICAL — Never Pass `--highvram`:** Dual Wan 2.2 VACE 14B BF16 + UMT5-XXL + SeedVR2 7B total ~67 GB if pinned in VRAM simultaneously. `start-pod.sh` intentionally omits `--highvram` so ComfyUI smart-swaps High-Noise 14B -> Low-Noise 14B -> SeedVR2 7B in system RAM (`36.4 GB` peak VRAM).
- **6 Deterministic 48 GB Pipelines:**
  1. `wan22_vace_48gb` (`36.4 GB` peak · Stage 5 720p 24fps 3D-to-Paint Cinema)
  2. `trellis2_glb_48gb` (`29.8 GB` peak · Stage 3 3D Mesh Forge & 4K PBR `.glb`, `TorchCompile` stripped)
  3. `wan22_s2v_48gb` (`34.8 GB` peak · Stage 5 Vocal/Dialogue Lip-Sync + `wav2vec2`)
  4. `seedvr2_4k_48gb` (`38.2 GB` peak · Stage 7 Native `3840×2160` 4K Master in 17-frame temporal chunks)
  5. `qwen_image_edit_style_48gb` (`35.0 GB` peak · Zero-API 20B Style Switching & Turnaround Stitching)
  6. `flux_kontext_style_48gb` (`28.4 GB` peak · Geometry-Locked Look-Dev Restyling)

---

## 7. World Bible Protection, Asset Integrity & 3D/Sim Quality Floors

### *Where Starlight Falls* World Bible Protection (Enforced in CI)
- **Never edit or delete *Where Starlight Falls* World Bible files or canonical rules.** Protected artifacts include:
  - The 6 canonical visual assets in `src/assets/images/`: `cast_aiyla_singer_1796693438851.jpg`, `cast_twilight_ranger_1796693442353.jpg`, `misty_shoreline_chorus_1796693438790.jpg`, `prop_amber_lantern_1796693440487.jpg`, `starlight_clearing_hero_1796693436652.jpg`, and `starlight_crown_bridge_1796693438004.jpg`.
  - The 6 Hard World Bible Rules in `server.ts` (`Hard World Bible Rules:`) and the 12-beat canon (`WHERE_STARLIGHT_FALLS_12_BEATS`) in `src/hub/northBarnStudioStore.ts`.
  - Any repository file matching `world-bible` / `world_bible` / `where-starlight-falls`.
  - `.github/workflows/ci.yml` enforces a World Bible diff gate on `pull_request` and `push` that fails CI if any protected World Bible file or canonical block is modified or deleted.
- **Never recreate missing catalog or asset files:** If an expected catalog entry, reference image, or disk media file is missing, surface an honest empty/missing state or explicit error (`No Audio on Disk`, `404`/`503`) instead of fabricating, regenerating, or stubbing placeholder files.

### 3D & Simulation Performance Quality Floors
- **Never shrink the `256³` SDF grid** (`effectiveGridResolution >= 256` in `src/engine/characterForge/organicSdfMesher.ts`).
- **Never drop the `~60k` triangle budget** (`targetTriangles: 60000` default / `40k–80k` hero envelope in `src/engine/characterForge/characterForgeApi.ts`).
- **Never cut PBD cloth simulation steps or iterations** (`src/engine/characterForge/humanoidRigAndPhysics.ts`).
- **Zero-Regression Verification:** Every performance optimization must preserve **`0` Khronos `glTF-Validator` errors** (`numErrors === 0`) and **identical deterministic simulation outcomes** (60Hz HBHL rigid-body physics, 12-future time-travel ring buffer, and ECS playability audit), verified via `npm test` and `npm run bench`.

### UI & Accessibility Design System
- Follow root **[`DESIGN.md`](./DESIGN.md)** for all UI, theme, and accessibility work — Dual-Theme tokens (`#0B0E14` dark, `#F4F5F7` light, `#F59E0B` amber accent), `>= 44×44px` tap targets, `>= 40%` breathing room, Ruskin luminance `<= 0.84`, flash rate `<= 3.0 Hz`, `prefers-reduced-motion`, high-contrast `focus-visible` rings (never bare `outline-none`), and `useDialogA11y` for all modals/drawers.

---

## 8. Verification Commands Before Committing Changes

```bash
npm run lint
npm test
npm run build
npm run bench
```
