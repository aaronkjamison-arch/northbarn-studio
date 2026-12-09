#!/usr/bin/env bash
# North Barn Studio Hub v1.0.0 — RunPod 48 GB Boot Script
# Starts Headless ComfyUI (127.0.0.1:8189) + Bearer Auth Proxy (0.0.0.0:8188) + North Barn Studio Hub (:3000)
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

if [ -z "${NORTHBARN_API_TOKEN:-}" ]; then
  echo "ERROR: NORTHBARN_API_TOKEN must be set before launching North Barn Studio Hub on RunPod." >&2
  echo "Set NORTHBARN_API_TOKEN in your RunPod Pod Environment Variables and restart the pod." >&2
  exit 1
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
  NODE_VERSION="22.23.5"
  NODE_SHA256_X64="cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8"
  NODE_SHA256_ARM64="2babb9eb5264860d540849f4b064a6fbdebcdc323657d9d382ce23d313fd5e09"

  case "$(uname -m)" in
    x86_64|amd64)
      NODE_ARCH="x64"
      NODE_EXPECTED_SHA256="${NODE_SHA256_X64}"
      ;;
    aarch64|arm64)
      NODE_ARCH="arm64"
      NODE_EXPECTED_SHA256="${NODE_SHA256_ARM64}"
      ;;
    *)
      echo "ERROR: Unsupported architecture $(uname -m) for pinned Node.js ${NODE_VERSION} tarball." >&2
      exit 1
      ;;
  esac

  echo "==> Installing SHA-256-verified Node.js v${NODE_VERSION} (${NODE_ARCH}) (built-in node:sqlite support)..."
  if ! command -v curl >/dev/null 2>&1 || ! command -v tar >/dev/null 2>&1; then
    echo "ERROR: curl and tar are required to install verified Node.js v${NODE_VERSION}." >&2
    exit 1
  fi

  NODE_TARBALL="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  NODE_URL="https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TARBALL}"
  NODE_INSTALL_PREFIX="${NODE_INSTALL_PREFIX:-/usr/local}"
  NODE_TMPDIR="$(mktemp -d)"

  curl -fsSL -o "${NODE_TMPDIR}/${NODE_TARBALL}" "${NODE_URL}"
  if command -v sha256sum >/dev/null 2>&1; then
    if ! printf '%s  %s\n' "${NODE_EXPECTED_SHA256}" "${NODE_TMPDIR}/${NODE_TARBALL}" | sha256sum -c -; then
      echo "ERROR: SHA-256 checksum verification failed for ${NODE_TARBALL}." >&2
      rm -rf "${NODE_TMPDIR}"
      exit 1
    fi
  elif command -v shasum >/dev/null 2>&1; then
    if ! printf '%s  %s\n' "${NODE_EXPECTED_SHA256}" "${NODE_TMPDIR}/${NODE_TARBALL}" | shasum -a 256 -c -; then
      echo "ERROR: SHA-256 checksum verification failed for ${NODE_TARBALL}." >&2
      rm -rf "${NODE_TMPDIR}"
      exit 1
    fi
  else
    echo "ERROR: Neither sha256sum nor shasum is available to verify ${NODE_TARBALL}." >&2
    rm -rf "${NODE_TMPDIR}"
    exit 1
  fi

  mkdir -p "${NODE_INSTALL_PREFIX}"
  tar -xJf "${NODE_TMPDIR}/${NODE_TARBALL}" -C "${NODE_INSTALL_PREFIX}" --strip-components=1
  rm -rf "${NODE_TMPDIR}"
  export PATH="${NODE_INSTALL_PREFIX}/bin:${PATH}"
fi

# Install / pin Headless ComfyUI + core video/upscale nodes under persistent /workspace
COMFYUI_REPO="https://github.com/comfyanonymous/ComfyUI.git"
COMFYUI_COMMIT="f45d1ff5174be3a5afe6fa5e4921434438075069"
VHS_REPO="https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite.git"
VHS_COMMIT="775ae691ecbab6a6d09a2c186f95d130cf8a10d3"
KJNODES_REPO="https://github.com/kijai/ComfyUI-KJNodes.git"
KJNODES_COMMIT="7e3db9e2f50d5ac05dfe1d317fdd8baaf10c6365"
SEEDVR2_REPO="https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler.git"
SEEDVR2_COMMIT="f7362118d67db1045f4374428a0f5c814c7d0b7a"

sync_pinned_repo() {
  local repo_url="$1"
  local target_dir="$2"
  local pinned_sha="$3"

  if [[ ! "${pinned_sha}" =~ ^[0-9a-f]{40}$ ]]; then
    echo "ERROR: Invalid pinned commit SHA for ${target_dir}: ${pinned_sha}" >&2
    exit 1
  fi

  if [ ! -d "${target_dir}" ]; then
    echo "==> Cloning $(basename "${target_dir}") into ${target_dir}..."
    git clone "${repo_url}" "${target_dir}"
  else
    if ! git -C "${target_dir}" cat-file -e "${pinned_sha}^{commit}" 2>/dev/null; then
      git -C "${target_dir}" fetch --tags origin "${pinned_sha}" || git -C "${target_dir}" fetch --tags origin
    fi
  fi

  git -C "${target_dir}" checkout --detach "${pinned_sha}"
  local actual_sha
  actual_sha="$(git -C "${target_dir}" rev-parse HEAD)"
  if [ "${actual_sha}" != "${pinned_sha}" ]; then
    echo "ERROR: Commit verification failed for ${target_dir}: expected ${pinned_sha}, got ${actual_sha}" >&2
    exit 1
  fi
}

COMFY_DIR="${WORKSPACE_DIR}/ComfyUI"
sync_pinned_repo "${COMFYUI_REPO}" "${COMFY_DIR}" "${COMFYUI_COMMIT}"

mkdir -p "${COMFY_DIR}/custom_nodes"
sync_pinned_repo "${VHS_REPO}" "${COMFY_DIR}/custom_nodes/ComfyUI-VideoHelperSuite" "${VHS_COMMIT}"
sync_pinned_repo "${KJNODES_REPO}" "${COMFY_DIR}/custom_nodes/ComfyUI-KJNodes" "${KJNODES_COMMIT}"
sync_pinned_repo "${SEEDVR2_REPO}" "${COMFY_DIR}/custom_nodes/ComfyUI-SeedVR2_VideoUpscaler" "${SEEDVR2_COMMIT}"

POD_REQUIREMENTS_LOCK="${HUB_DIR}/requirements-pod.lock"
if [ ! -f "${COMFY_DIR}/.deps_installed" ]; then
  if [ ! -f "${POD_REQUIREMENTS_LOCK}" ]; then
    echo "ERROR: Missing hash-pinned Python lockfile: ${POD_REQUIREMENTS_LOCK}" >&2
    exit 1
  fi
  echo "==> Installing hash-verified ComfyUI Python dependencies (first-time volume setup)..."
  python3 -m pip install --no-cache-dir --require-hashes -r "${POD_REQUIREMENTS_LOCK}"
  touch "${COMFY_DIR}/.deps_installed"
fi

SAGE_FLAG=""
if python3 -c "import sageattention" >/dev/null 2>&1; then
  SAGE_FLAG="--use-sage-attention"
fi

# NOTE: --highvram is intentionally OMITTED on 48 GB cards so ComfyUI smart-swaps
# Wan 2.2 VACE High-Noise 14B -> Low-Noise 14B -> SeedVR2 7B cleanly in system RAM.
echo "==> Launching Headless ComfyUI (127.0.0.1:8189) in background..."
nohup python3 "${COMFY_DIR}/main.py" \
  --listen 127.0.0.1 \
  --port 8189 \
  --disable-auto-launch \
  --fast \
  ${SAGE_FLAG} \
  > "${WORKSPACE_DIR}/comfyui.log" 2>&1 &

# Configure same-pod loopback ComfyUI URL automatically so the authenticated backend reaches ComfyUI directly on 127.0.0.1:8189
if [ -z "${CLOUD_GPU_COMFY_URL:-}" ]; then
  export CLOUD_GPU_COMFY_URL="http://127.0.0.1:8189"
  echo "==> Auto-linked ComfyUI URL: ${CLOUD_GPU_COMFY_URL}"
fi

echo "==> Starting North Barn Studio Hub in ${HUB_DIR}..."
cd "${HUB_DIR}"
if [ ! -d "node_modules" ] || [ "package-lock.json" -nt "node_modules" ] || [ "package.json" -nt "node_modules" ]; then
  npm ci
  touch node_modules
fi

npm run build

echo "==> Launching ComfyUI Bearer-token reverse proxy (0.0.0.0:8188 -> 127.0.0.1:8189)..."
nohup node "${HUB_DIR}/node_modules/tsx/dist/cli.mjs" "${HUB_DIR}/src/cloud-gpu/comfyAuthProxy.ts" \
  > "${WORKSPACE_DIR}/comfyui-proxy.log" 2>&1 &

export NODE_ENV=production
export HOST=0.0.0.0
export PORT="${PORT:-3000}"

echo "==> North Barn Studio Hub listening on http://0.0.0.0:${PORT}"
exec npm start
