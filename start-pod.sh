#!/usr/bin/env bash
# North Barn Studio Hub v1.0.0 — RunPod 48 GB Boot Script
# Starts Headless ComfyUI (:8188) in 48 GB Smart-Swap Mode + North Barn Studio Hub (:3000)
set -euo pipefail

export WORKSPACE_DIR="${WORKSPACE_DIR:-/workspace}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "${SCRIPT_DIR}/package.json" ]; then
  HUB_DIR="${SCRIPT_DIR}"
else
  HUB_DIR="${WORKSPACE_DIR}/northbarn-studio"
fi

echo "==> Checking GPU memory floor (>= 44,000 MiB required for 14B BF16 + 4K pipelines)..."
if command -v nvidia-smi >/dev/null 2>&1; then
  VRAM_MIB="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits | head -n 1 | tr -d '[:space:]')"
  GPU_NAME="$(nvidia-smi --query-gpu=name --format=csv,noheader | head -n 1)"
  echo "Detected GPU: ${GPU_NAME} (${VRAM_MIB} MiB)"
  if [ -n "${VRAM_MIB}" ] && [ "${VRAM_MIB}" -lt 44000 ]; then
    echo "ERROR: Pod has only ${VRAM_MIB} MiB. Boot an A40 (48GB), L40S (48GB), or RTX 6000 Ada (48GB)."
    exit 1
  fi
else
  echo "WARNING: nvidia-smi not found; continuing without GPU VRAM verification."
fi

export HF_USER="${HF_USER:-AJ83}"
export HF_HOME="${WORKSPACE_DIR}/cache/huggingface"
export HF_HUB_ENABLE_HF_TRANSFER=1
export TORCHINDUCTOR_CACHE_DIR="${WORKSPACE_DIR}/cache/torchinductor"
export TRITON_CACHE_DIR="${WORKSPACE_DIR}/cache/triton"
export NORTHBARN_DB_PATH="${NORTHBARN_DB_PATH:-${WORKSPACE_DIR}/data/northbarn-hub.db}"
mkdir -p "${HF_HOME}" "${TORCHINDUCTOR_CACHE_DIR}" "${TRITON_CACHE_DIR}" "${WORKSPACE_DIR}/models" "${WORKSPACE_DIR}/data"

# Ensure Node.js >= 22 is installed (required for built-in node:sqlite WAL + STRICT persistence)
NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
  NEED_NODE=1
else
  NODE_MAJOR="$(node -p "parseInt(process.versions.node.split('.')[0], 10)")"
  if [ "${NODE_MAJOR}" -lt 22 ]; then
    NEED_NODE=1
  fi
fi

if [ "${NEED_NODE}" -eq 1 ]; then
  echo "==> Installing Node.js 22 LTS (built-in node:sqlite support)..."
  if command -v apt-get >/dev/null 2>&1 && command -v curl >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
  else
    echo "ERROR: Node.js >= 22 is required for built-in node:sqlite (could not auto-install)."
    exit 1
  fi
fi

# Install / update Headless ComfyUI + core video/upscale nodes under persistent /workspace
COMFY_DIR="${WORKSPACE_DIR}/ComfyUI"
if [ ! -d "${COMFY_DIR}" ]; then
  echo "==> Cloning ComfyUI into ${COMFY_DIR}..."
  git clone https://github.com/comfyanonymous/ComfyUI.git "${COMFY_DIR}"
fi

mkdir -p "${COMFY_DIR}/custom_nodes"
for repo in \
  "https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite.git" \
  "https://github.com/kijai/ComfyUI-KJNodes.git" \
  "https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler.git"; do
  name="$(basename "${repo}" .git)"
  if [ ! -d "${COMFY_DIR}/custom_nodes/${name}" ]; then
    echo "==> Installing custom node: ${name}..."
    git clone "${repo}" "${COMFY_DIR}/custom_nodes/${name}"
  fi
done

if [ ! -f "${COMFY_DIR}/.deps_installed" ] && [ -f "${COMFY_DIR}/requirements.txt" ]; then
  echo "==> Installing ComfyUI Python dependencies (first-time volume setup)..."
  python3 -m pip install --no-cache-dir -r "${COMFY_DIR}/requirements.txt"
  for req in "${COMFY_DIR}"/custom_nodes/*/requirements.txt; do
    if [ -f "${req}" ]; then
      python3 -m pip install --no-cache-dir -r "${req}" || true
    fi
  done
  touch "${COMFY_DIR}/.deps_installed"
fi

SAGE_FLAG=""
if python3 -c "import sageattention" >/dev/null 2>&1; then
  SAGE_FLAG="--use-sage-attention"
fi

# NOTE: --highvram is intentionally OMITTED on 48 GB cards so ComfyUI smart-swaps
# Wan 2.2 VACE High-Noise 14B -> Low-Noise 14B -> SeedVR2 7B cleanly in system RAM.
echo "==> Launching Headless ComfyUI (:8188) in background..."
nohup python3 "${COMFY_DIR}/main.py" \
  --listen 0.0.0.0 \
  --port 8188 \
  --disable-auto-launch \
  --fast \
  ${SAGE_FLAG} \
  > "${WORKSPACE_DIR}/comfyui.log" 2>&1 &

# Configure same-pod ComfyUI URL automatically when running inside RunPod
if [ -z "${CLOUD_GPU_COMFY_URL:-}" ] && [ -n "${RUNPOD_POD_ID:-}" ]; then
  export CLOUD_GPU_COMFY_URL="https://${RUNPOD_POD_ID}-8188.proxy.runpod.net"
  echo "==> Auto-linked ComfyUI URL: ${CLOUD_GPU_COMFY_URL}"
fi

echo "==> Starting North Barn Studio Hub in ${HUB_DIR}..."
cd "${HUB_DIR}"
if [ ! -d "node_modules" ] || [ "package.json" -nt "node_modules" ]; then
  npm install
  touch node_modules
fi

npm run build

export NODE_ENV=production
export HOST=0.0.0.0
export PORT="${PORT:-3000}"

echo "==> North Barn Studio Hub listening on http://0.0.0.0:${PORT}"
exec npm start
