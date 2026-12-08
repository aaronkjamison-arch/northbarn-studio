# North Barn Studio — Hub v1.0.0 (Loom 3D + RunPod 48 GB)

Unified creative production studio uniting the **Music & Video Studio**, **Game Studio** (Home Barn Hockey & Universal 3D ECS Engine), **3D Sculpt & WebGPU Character Forge**, and **App & Web Studio** with a headless **48 GB RunPod ComfyUI** open-weight GPU worker.

## What Is Inside
- **Unified Studio Hub:** Isolated workspaces for **Music & Video** (7-stage pipeline, Jarvis Co-Director, Story Thought Tuner, Beat Cards, 5-Lock Continuity), **Game Studio** (HBHL Hockey physics sim, 12-future time-travel forking, Universal ECS HTML5 3D Game Exporter), **3D Sculpt & Hero Character Forge** (WebGPU sparse-grid organic sculpting, 50+ bone humanoid rig, cloth/braid physics, reference texture projection, `.glb` export), and **App & Web Studio**.
- **Loom 3D Cinema & AOV Stage:** Interactive Three.js / WebGPU 3D sets with multi-actor `.glb` mounting, 60fps Beat-Reactive FX, and 24fps Depth + Normal AOV (`control_video`) capture.
- **48 GB RunPod Headless ComfyUI Pipelines (`:8188`):**
  - `wan22_vace_48gb` — Wan 2.2 VACE 14B 720p 3D-to-Paint Cinema Video
  - `seedvr2_4k_48gb` — SeedVR2 7B Native `3840x2160` 4K Mastering
  - `trellis2_glb_48gb` — TRELLIS.2 Single-View 3D Hero Mesh & PBR Bake to `.glb`
  - `wan22_s2v_48gb` — Wan 2.2 S2V 14B Vocal & Dialogue Lip-Sync
  - `qwen_image_edit_style_48gb` — Qwen-Image-Edit 2511 (20B) Zero-API Style Switching & Multi-Ref Stitching
  - `flux_kontext_style_48gb` — FLUX.1 Kontext Dev Geometry-Locked Restyling

---

## RunPod 48 GB Pod Setup
1. **Attach a Network Volume:** Mount a persistent volume at `/workspace` (recommended `150–200 GB`) so open-weight model checkpoints and Hugging Face / Inductor / Triton caches persist across pod restarts.
2. **Choose a 48 GB GPU Pod:** Select **NVIDIA A40 (48 GB)**, **L40S (48 GB)**, or **RTX 6000 Ada (48 GB)** on a PyTorch template.
3. **Expose HTTP Ports:** Add `3000` (North Barn Studio Hub) and `8188` (Headless ComfyUI) under **Expose HTTP Ports**.
4. **Configure Environment Variables:** Copy `.env.example` keys as Pod Environment Variables:
   - `GEMINI_API_KEY` (required for Gemini synthesis & Jarvis routes)
   - `RUNPOD_API_KEY` (optional, enables live pod discovery & serverless dispatch)
   - `HF_TOKEN` (optional, for gated Hugging Face downloads)
   *(On RunPod pods, `server.ts` automatically detects `RUNPOD_POD_ID` and links port `3000` to `https://<pod-id>-8188.proxy.runpod.net` unless `CLOUD_GPU_COMFY_URL` overrides it.)*
5. **Pod Start Command (1-line pull & boot):**
   ```bash
   bash -c "cd /workspace && ( [ -d northbarn-studio/.git ] && git -C northbarn-studio pull --ff-only || git clone https://github.com/aaronkjamison-arch/northbarn-studio.git northbarn-studio ) && bash /workspace/northbarn-studio/start-pod.sh"
   ```
6. **Open the Hub:** Click HTTP Service **Port 3000** (`https://<pod-id>-3000.proxy.runpod.net`), or run locally and click **Pod Link** to connect to your pod's `:8188` URL.

---

## Run Locally (Windows / macOS / Linux)
**Prerequisites:** Node.js `>= 20`

1. Copy `.env.example` to `.env.local` and set your keys (`GEMINI_API_KEY`, etc.).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run development server (binds cleanly to `http://127.0.0.1:3000`):
   ```bash
   npm run dev
   ```
4. Verify types, unit tests, and production bundle:
   ```bash
   npm run lint
   npm test
   npm run build
   ```
