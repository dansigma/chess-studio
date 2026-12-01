#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"

PLENTYCHESS_REPO="https://github.com/Yoshie2000/PlentyChess.git"
PLENTYCHESS_COMMIT="fb2e2b2"
EMSDK_VERSION="7.0.1"
EMSDK_DIR="${HOME}/.cache/chess-studio/emsdk"

OUT_DIR="${REPO_ROOT}/public/engine/plentychess"

echo "==> Checking emsdk ${EMSDK_VERSION} in ${EMSDK_DIR}"
if [[ ! -f "${EMSDK_DIR}/emsdk_env.sh" ]]; then
  mkdir -p "$(dirname "${EMSDK_DIR}")"
  git clone --depth 1 https://github.com/emscripten-core/emsdk.git "${EMSDK_DIR}"
  (
    cd "${EMSDK_DIR}"
    ./emsdk install "${EMSDK_VERSION}"
    ./emsdk activate "${EMSDK_VERSION}"
  )
fi

# emsdk_env.sh can reference unset variables
set +u
# shellcheck source=/dev/null
source "${EMSDK_DIR}/emsdk_env.sh"
set -u

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT

echo "==> Cloning PlentyChess at ${PLENTYCHESS_COMMIT} into ${WORK_DIR}"
git clone --filter=blob:none --no-checkout "${PLENTYCHESS_REPO}" "${WORK_DIR}/PlentyChess"
cd "${WORK_DIR}/PlentyChess"
git checkout "${PLENTYCHESS_COMMIT}"

NET_ID="$(tr -d '[:space:]' < network.txt)"
OUT_BASE="plentychess-${PLENTYCHESS_COMMIT}-${NET_ID}"
echo "==> Network ID: ${NET_ID} (output: ${OUT_BASE}.js / ${OUT_BASE}.wasm)"

echo "==> Applying patches"
for patch in "${SCRIPT_DIR}"/patches/*.patch; do
  echo "  -> $(basename "${patch}")"
  git apply "${patch}"
done

echo "==> Processing NNUE network (${NET_ID})"
make process-net arch=ssse3 CXX=g++

echo "==> Compiling tbprobe.c"
emcc -O3 -pthread -msimd128 -w -c src/fathom/src/tbprobe.c -o tbprobe.o

CPP_SOURCES="$(grep -E '^SOURCES[[:space:]]*=' Makefile | sed 's/^SOURCES[[:space:]]*=[[:space:]]*//' | tr ' ' '\n' | grep '\.cpp$' | tr '\n' ' ')"
echo "==> Compiling and linking ${OUT_BASE}"
mkdir -p "${OUT_DIR}"

# shellcheck disable=SC2086
em++ -std=c++17 -O3 -DNDEBUG -DARCH_X86 -msimd128 -mssse3 \
  -DEVALFILE=\"processed.bin\" -pthread -w \
  ${CPP_SOURCES} tbprobe.o \
  -sINITIAL_MEMORY=256MB \
  -sALLOW_MEMORY_GROWTH=1 \
  -sMAXIMUM_MEMORY=2GB \
  -sSTACK_SIZE=8MB \
  -sEXIT_RUNTIME=0 \
  -sPTHREAD_POOL_SIZE=32 \
  -sENVIRONMENT=web,worker,node \
  -sEXPORTED_FUNCTIONS=_main,_uci_command \
  -sEXPORTED_RUNTIME_METHODS=ccall,cwrap \
  --post-js "${SCRIPT_DIR}/post.js" \
  -o "${OUT_DIR}/${OUT_BASE}.js"

echo "==> Build complete:"
ls -lh "${OUT_DIR}/${OUT_BASE}.js" "${OUT_DIR}/${OUT_BASE}.wasm"
