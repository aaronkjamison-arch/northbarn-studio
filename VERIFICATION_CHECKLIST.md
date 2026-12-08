# NorthBarn-Hub — Fail-Safe Verification Checklist

How to check everything locally on your own in under 2 minutes:

1. Start the dev server from `C:\Users\aaron\Documents\NorthBarn-Hub`:
   ```powershell
   npm run dev
   ```
2. Open: `http://127.0.0.1:3000/?route=film`
3. Run the automated static + unit test suite anytime:
   ```powershell
   npm run lint
   npm test
   npm run build
   ```

---

## Completed & Verified

### [x] Task 1 — Real Disk Audio & 4-Stem FLAC Web Audio Player
- **Status:** `checked` / `tested` / `PASS` (Certified by Monitor Agent `1f7949e3-0b0d-42f5-8fa9-cb2f42f215c8`)
- **Local Commit:** `a3f71a3` (`Task 1: Wire real disk audio & 4-stem FLAC Web Audio player`)
- **What Changed:**
  - Replaced fake Web Audio oscillator tones, hardcoded waveform arrays, `Math.sin` stems, and fake `"4 Stems Synced"` badges with real disk assets under `data/media/prj_90f9526b6de8/` (master MP3 + 4 FLAC stems + `stem-score.json`).
  - Added `/api/media/*` HTTP `206` range streaming and audio upload routes plus `StudioAudioPlayer` (`Solo`, `-36` to `+6 dB` gain sliders, `Reset Mix`).
  - Wired honest disabled states (`No Audio on Disk`) when a project has no audio files on disk.
- **Aaron's 30-Second Click Checks:**
  1. In **Sister's Video (Where Starlight Falls)** Stage 1 (`Song & 4-Stems`), click Play and scrub — verify real music plays and timecode advances cleanly.
  2. Open the Jarvis `Tools` / 4-Stem Tea Mix controls, toggle `Solo` on vocals/drums/bass/other and drag gain (`-36..+6 dB`), then click `Reset Mix` — verify real stem separation responds in audio output.
  3. Switch to an empty preset project with no disk media — verify the player displays `No Audio on Disk` honestly instead of synthetic audio.
  4. Refresh (`F5`) and verify audio metadata & playback stay intact.

---

### [x] Task 2 — Signed-In Antigravity CLI (Carbon) Jarvis Router & Propose-then-Apply Board Gate
- **Status:** `built` / `checked` / `tested` (Submitted to Monitor Agent `1f7949e3-0b0d-42f5-8fa9-cb2f42f215c8` for sign-off)
- **What Changed:**
  - Replaced local Ollama routing on `POST /api/jarvis/studio-chat` with signed-in Antigravity CLI (`C:\Users\aaron\AppData\Local\agy\bin\agy.exe`, `gemini-4-carbon-high`, `0 MB` local GPU VRAM) in `src/hub/agyCliRouter.ts` using `spawn` (`shell: false`), strict `stdin` NDJSON (`--input-format stream-json --output-format stream-json`), isolated temp `--json-schema` + `--add-dir` image staging, hard timeout kill (`504`), fail-closed `422`/`502`/`503`/`504` errors (zero silent fallbacks), and temp conversation cleanup.
  - Preserved verbatim the full 6-rule *Where Starlight Falls* World Bible in `server.ts` (`0` deletions confirmed via `git diff`) and restored verbatim `STUDIO_PERSONA_LABELS` / World Bible quick chips + `Populate Current Step` in `src/components/northbarn/JarvisSideSnapDock.tsx`.
  - Replaced silent auto-commits from Jarvis chat with **Propose-then-Apply** (`Pending Board Proposal (Not Saved Yet)` preview + `Apply Proposal` / `Dismiss` buttons) in `src/App.tsx` and `src/components/northbarn/JarvisSideSnapDock.tsx`.
- **Observed Verification Evidence:**
  - World Bible diff gate: `0` deleted World Bible lines across `server.ts` and `JarvisSideSnapDock.tsx`.
  - `npm run lint` (`tsc --noEmit`): exit `0`.
  - `npm test` (23 test files including `src/hub/agyCliRouter.test.ts`): `110` tests passed, `0` failed, `0` skipped.
  - `npm run build` (`vite build`): exit `0` (`1751` modules).
  - Live HTTP Check A (Tolkien conversational question): HTTP `200`, `model=gemini-4-carbon-high`, `latencyMs=61479`, empty proposal fields (`updatedConceptText=''`, `memoryToSave=null`, `newContinuityEntity=null`, `scenePatch=null`).
  - Live HTTP Check B (Beat 1 Mirror Pond proposal): HTTP `200`, `model=gemini-4-carbon-high`, `latencyMs=53388`, returned `scenePatch` (`beatNumber: 1`) obeying Silent Acting ON, dry mossy bank, Crystal Teardrop, cool indigo starlight, zero torches.
  - Direct API SQLite `0`-write proof (`GET /api/hub/sqlite-status` before vs after `POST /api/jarvis/studio-chat`): identical row counts (`{"rooms":1,"entities":3,"memories":7,"total":11}`).
  - Live Browser Check (`http://127.0.0.1:3000/?route=film`): verified `4-Agent Film Producer Crew (Jarvis)`, quick chips, `Populate Current Step`, `Dismiss` (`0` mutations to `#film-story-mood-box` or Vault), `Apply Proposal` (`Proposal Applied to Board & SQLite ✓` badge + immediate `#film-story-mood-box` update), SQLite survival after page reload, `0` console errors, and `0` failed HTTP `>= 400` responses.
- **Honest Architecture Notes (Scope & Behavior):**
  - Sending messages in the browser UI logs unpinned `kind: 'chat_turn'` history rows to `agent_memories`; `studio_rooms`, `continuity_entities`, and pinned `rule`/`note` rows have `0` writes on chat/Dismiss and write to SQLite only when `Apply Proposal` is clicked.
  - Unapplied pending proposal cards and session `"Proposal Applied..."` UI badges live in React session memory, while applied board fields (`storyOrConceptText`, `filmScenes`, `permanentNotes`, `vaultEntities`) persist in SQLite across reloads.
- **Aaron's 30-Second Click Checks:**
  1. Open `Jarvis` in Stage 1 (`1 · Story & Song`) and confirm `4-Agent Film Producer Crew (Jarvis)`, World Bible quick chips, and `Populate Current Step` are visible.
  2. Ask a conversational question (e.g., *"Why are there zero torches at Mirror Pond?"*) — confirm Jarvis answers cleanly with zero pending proposal card and zero board changes.
  3. Ask *"Propose tightening the Stage 1 story concept box to..."* — confirm `Pending Board Proposal (Not Saved Yet)` appears first without changing the box, then click `Dismiss` and confirm the box stays untouched.
  4. Submit another proposal, click `Apply Proposal`, wait for `Proposal Applied to Board & SQLite ✓`, and refresh (`F5`) — confirm your applied update reloads from SQLite.

---

## Upcoming Backlog (Not Built Yet — One Task at a Time)

- [ ] **Task 3 (not built yet):** Remaining Jarvis/critic/planner backend AI routes (`POST /api/jarvis/critic-scene`, `/api/jarvis/plan-stage`, etc.) — audit and migrate from legacy/local paths to fail-closed Antigravity CLI routing where appropriate.
- [ ] **Task 4 (not built yet):** Vault image reference attachment end-to-end persistence & multi-angle turnaround disk storage audit (replace any residual mock/stock URL fallbacks with real saved uploads/artifacts).
- [ ] **Task 5 (not built yet):** Cloud GPU / RunPod / Google Drive integration failsafe & explicit connectivity/error-reporting audit (ensure fail-closed status checks and honest states).
- [ ] **Task 6 (not built yet):** Isolated **Game Studio** & **App/Web Studio** real execution/preview audit (ensure no silent stub buttons or faked outputs).
- [ ] **Task 7 (not built yet):** Full SQLite WAL round-trip & end-to-end smoke suite across Hub + all 3 studios.
