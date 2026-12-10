#!/usr/bin/env bash
# North Barn Studio — RunPod 48 GB Boot Script
# Default mode: Pure Headless ComfyUI (127.0.0.1:8189) + Bearer Auth Proxy (0.0.0.0:8188)
# Opt-in Hub mode (START_POD_HOST_HUB=1): also builds and hosts North Barn Studio Hub (:3000)
set -euo pipefail

trim_ws() {
  local val="$1"
  val="${val#"${val%%[![:space:]]*}"}"
  val="${val%"${val##*[![:space:]]}"}"
  printf '%s' "${val}"
}

export WORKSPACE_DIR="${WORKSPACE_DIR:-/workspace}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "${SCRIPT_DIR}/package.json" ]; then
  HUB_DIR="${SCRIPT_DIR}"
else
  HUB_DIR="${WORKSPACE_DIR}/northbarn-studio"
fi

echo "==> Checking GPU memory floor (>= 44,000 MiB required for 14B BF16 + 4K pipelines)..."
if ! command -v nvidia-smi >/dev/null 2>&1; then
  echo "ERROR: nvidia-smi not found; refusing to boot without >= 44,000 MiB GPU VRAM verification." >&2
  exit 1
fi

VRAM_MIB="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits 2>/dev/null | head -n 1 | tr -d '[:space:]' || true)"
GPU_NAME="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -n 1 || true)"

if [ -z "${VRAM_MIB}" ] || [[ ! "${VRAM_MIB}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: Unable to read numeric GPU VRAM from nvidia-smi (got: '${VRAM_MIB}'). Refusing to boot without >= 44,000 MiB GPU verification." >&2
  exit 1
fi

echo "Detected GPU: ${GPU_NAME:-unknown} (${VRAM_MIB} MiB)"
if [ "${VRAM_MIB}" -lt 44000 ]; then
  echo "ERROR: Pod has only ${VRAM_MIB} MiB. Boot an A40 (48GB), L40S (48GB), or RTX 6000 Ada (48GB)." >&2
  exit 1
fi

COMFY_AUTH_TOKEN="$(trim_ws "${CLOUD_GPU_AUTH_TOKEN:-}")"
if [ -z "${COMFY_AUTH_TOKEN}" ]; then
  COMFY_AUTH_TOKEN="$(trim_ws "${NORTHBARN_API_TOKEN:-}")"
fi

if [ -z "${COMFY_AUTH_TOKEN}" ]; then
  echo "ERROR: CLOUD_GPU_AUTH_TOKEN or NORTHBARN_API_TOKEN must be set before launching ComfyUI on RunPod." >&2
  echo "Set CLOUD_GPU_AUTH_TOKEN (or NORTHBARN_API_TOKEN) in your RunPod Pod Environment Variables and restart the pod." >&2
  exit 1
fi

START_POD_HOST_HUB="$(trim_ws "${START_POD_HOST_HUB:-0}")"
if [ "${START_POD_HOST_HUB}" = "1" ] && [ -z "$(trim_ws "${NORTHBARN_API_TOKEN:-}")" ]; then
  echo "ERROR: NORTHBARN_API_TOKEN must be set when START_POD_HOST_HUB=1 is enabled to host North Barn Studio Hub (:3000) on RunPod." >&2
  echo "Set NORTHBARN_API_TOKEN in your RunPod Pod Environment Variables or omit START_POD_HOST_HUB=1 for pure headless :8188 worker mode." >&2
  exit 1
fi

export HF_USER="${HF_USER:-}"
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

POD_READY_TIMEOUT_SEC="${POD_READY_TIMEOUT_SEC:-60}"
POD_READY_POLL_INTERVAL_SEC="${POD_READY_POLL_INTERVAL_SEC:-0.5}"
COMFY_PID=""
PROXY_PID=""

stop_background_processes() {
  local pid
  for pid in "${PROXY_PID:-}" "${COMFY_PID:-}"; do
    if [ -n "${pid}" ] && kill -0 "${pid}" 2>/dev/null; then
      kill "${pid}" 2>/dev/null || true
    fi
  done
  for pid in "${PROXY_PID:-}" "${COMFY_PID:-}"; do
    if [ -n "${pid}" ] && kill -0 "${pid}" 2>/dev/null; then
      sleep 0.2
      kill -9 "${pid}" 2>/dev/null || true
    fi
  done
}

probe_http_ready() {
  local url="$1"
  node -e '
    const http = require("node:http");
    const req = http.get(process.argv[1], { timeout: 1000 }, (res) => {
      res.resume();
      const code = res.statusCode || 0;
      process.exit(code >= 200 && code < 500 ? 0 : 1);
    });
    req.on("timeout", () => { req.destroy(); process.exit(1); });
    req.on("error", () => process.exit(1));
  ' "${url}"
}

wait_for_service() {
  local service_name="$1"
  local pid="$2"
  local probe_url="$3"
  local log_file="$4"
  local timeout_sec="${POD_READY_TIMEOUT_SEC}"
  local deadline=$(( $(date +%s) + timeout_sec ))

  while true; do
    if ! kill -0 "${pid}" 2>/dev/null; then
      echo "ERROR: ${service_name} (PID ${pid}) exited before becoming ready." >&2
      if [ -f "${log_file}" ]; then
        echo "--- Tail of ${log_file} ---" >&2
        tail -n 40 "${log_file}" >&2 || true
      fi
      stop_background_processes
      exit 1
    fi

    if probe_http_ready "${probe_url}"; then
      echo "==> ${service_name} is ready (${probe_url}, PID ${pid})."
      return 0
    fi

    if [ "$(date +%s)" -ge "${deadline}" ]; then
      echo "ERROR: Timed out after ${timeout_sec}s waiting for ${service_name} (${probe_url}, PID ${pid})." >&2
      if [ -f "${log_file}" ]; then
        echo "--- Tail of ${log_file} ---" >&2
        tail -n 40 "${log_file}" >&2 || true
      fi
      stop_background_processes
      exit 1
    fi

    sleep "${POD_READY_POLL_INTERVAL_SEC}"
  done
}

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
COMFY_PID=$!

echo "==> Preparing North Barn Studio proxy runtime in ${HUB_DIR}..."
cd "${HUB_DIR}"
if [ ! -d "node_modules" ] || [ "package-lock.json" -nt "node_modules" ] || [ "package.json" -nt "node_modules" ]; then
  npm ci
  touch node_modules
fi

wait_for_service \
  "Headless ComfyUI" \
  "${COMFY_PID}" \
  "${COMFY_PROBE_URL:-http://127.0.0.1:8189/}" \
  "${WORKSPACE_DIR}/comfyui.log"

echo "==> Launching ComfyUI Bearer-token reverse proxy (0.0.0.0:8188 -> 127.0.0.1:8189)..."
nohup node "${HUB_DIR}/node_modules/tsx/dist/cli.mjs" "${HUB_DIR}/src/cloud-gpu/comfyAuthProxy.ts" \
  > "${WORKSPACE_DIR}/comfyui-proxy.log" 2>&1 &
PROXY_PID=$!

# Unauthenticated probes to comfyAuthProxy receive HTTP 401 once listening, which probe_http_ready treats as ready.
wait_for_service \
  "ComfyUI Bearer-token proxy" \
  "${PROXY_PID}" \
  "${PROXY_PROBE_URL:-http://127.0.0.1:8188/}" \
  "${WORKSPACE_DIR}/comfyui-proxy.log"

if ! kill -0 "${COMFY_PID}" 2>/dev/null; then
  echo "ERROR: Headless ComfyUI (PID ${COMFY_PID}) exited before pod worker startup completed." >&2
  if [ -f "${WORKSPACE_DIR}/comfyui.log" ]; then
    echo "--- Tail of ${WORKSPACE_DIR}/comfyui.log ---" >&2
    tail -n 40 "${WORKSPACE_DIR}/comfyui.log" >&2 || true
  fi
  stop_background_processes
  exit 1
fi

if [ "${START_POD_HOST_HUB}" = "1" ]; then
  # Configure same-pod loopback ComfyUI URL automatically so the opt-in Hub backend reaches ComfyUI directly on 127.0.0.1:8189
  if [ -z "${CLOUD_GPU_COMFY_URL:-}" ]; then
    export CLOUD_GPU_COMFY_URL="http://127.0.0.1:8189"
    echo "==> Auto-linked ComfyUI URL: ${CLOUD_GPU_COMFY_URL}"
  fi

  echo "==> START_POD_HOST_HUB=1 enabled; building and starting North Barn Studio Hub (:3000)..."
  npm run build

  export NODE_ENV=production
  export HOST=0.0.0.0
  export PORT="${PORT:-3000}"

  echo "==> North Barn Studio Hub listening on http://0.0.0.0:${PORT}"
  exec npm start
fi

echo "==> Pure Headless 48 GB RunPod Worker ready: ComfyUI (127.0.0.1:8189) + Bearer Proxy (0.0.0.0:8188)."
echo "==> Remote :3000 Hub is disabled by default (set START_POD_HOST_HUB=1 with NORTHBARN_API_TOKEN to opt in)."

if [ "$(trim_ws "${START_POD_EXIT_AFTER_READY:-0}")" = "1" ]; then
  stop_background_processes
  exit 0
fi

trap 'stop_background_processes; exit 0' INT TERM

while true; do
  if ! kill -0 "${COMFY_PID}" 2>/dev/null; then
    echo "ERROR: Headless ComfyUI (PID ${COMFY_PID}) exited unexpectedly." >&2
    if [ -f "${WORKSPACE_DIR}/comfyui.log" ]; then
      echo "--- Tail of ${WORKSPACE_DIR}/comfyui.log ---" >&2
      tail -n 40 "${WORKSPACE_DIR}/comfyui.log" >&2 || true
    fi
    stop_background_processes
    exit 1
  fi

  if ! kill -0 "${PROXY_PID}" 2>/dev/null; then
    echo "ERROR: ComfyUI Bearer-token proxy (PID ${PROXY_PID}) exited unexpectedly." >&2
    if [ -f "${WORKSPACE_DIR}/comfyui-proxy.log" ]; then
      echo "--- Tail of ${WORKSPACE_DIR}/comfyui-proxy.log ---" >&2
      tail -n 40 "${WORKSPACE_DIR}/comfyui-proxy.log" >&2 || true
    fi
    stop_background_processes
    exit 1
  fi

  sleep "${POD_READY_POLL_INTERVAL_SEC}"
done
