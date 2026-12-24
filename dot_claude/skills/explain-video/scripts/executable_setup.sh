#!/usr/bin/env bash
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CACHE="${EXPLAIN_VIDEO_CACHE:-$HOME/.cache/explain-video}"
PY="$CACHE/venv/bin/python"
MODELS="$CACHE/models"
STAMP="$CACHE/.complete"
RELEASE="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1"

export PLAYWRIGHT_BROWSERS_PATH="$CACHE/browsers"
export UV_CACHE_DIR="$CACHE/uv-cache"
export UV_PYTHON_INSTALL_DIR="$CACHE/python"
export UV_PYTHON_INSTALL_BIN=0

log() { printf 'setup: %s\n' "$*" >&2; }
die() { log "error: $*"; exit 1; }
bytes() { wc -c <"$1" | tr -d ' '; }

model_specs() {
  cat <<SPECS
kokoro-v1.0.onnx 325505369 beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a
voices-v1.0.bin 28214398 bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d
SPECS
}

fingerprint() {
  cat "$SCRIPTS/setup.sh" "$SCRIPTS/requirements.lock" | shasum -a 256 | cut -d' ' -f1
}

complete() {
  [[ -x "$PY" && -f "$STAMP" && "$(cat "$STAMP")" == "$(fingerprint)" ]] || return 1
  [[ -d "$PLAYWRIGHT_BROWSERS_PATH" ]] || return 1
  compgen -G "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-*/*/*headless*shell" >/dev/null || return 1
  while read -r name size _; do
    [[ -f "$MODELS/$name" && "$(bytes "$MODELS/$name")" == "$size" ]] || return 1
  done < <(model_specs)
}

verified() {
  [[ -f "$1" && "$(bytes "$1")" == "$2" && "$(shasum -a 256 "$1" | cut -d' ' -f1)" == "$3" ]]
}

fetch_model() {
  local name="$1" size="$2" sha="$3" part="$MODELS/$1.part"
  if verified "$MODELS/$name" "$size" "$sha"; then return; fi
  log "downloading $name ($((size / 1000000)) MB)"
  curl -fL --retry 3 --progress-bar -o "$part" "$RELEASE/$name" >&2 ||
    die "download of $name failed; check the network and run setup.sh again"
  if ! verified "$part" "$size" "$sha"; then
    rm -f "$part"
    die "$name failed the size/sha256 check; run setup.sh again"
  fi
  mv -f "$part" "$MODELS/$name"
}

if complete; then
  echo "$PY"
  exit 0
fi

command -v uv >/dev/null || die "uv is not on PATH; install it (https://docs.astral.sh/uv/) and run setup.sh again"

mkdir -p "$MODELS"
rm -f "$STAMP"

log "creating the Python environment in $CACHE/venv"
[[ -x "$PY" ]] || uv venv --no-config --managed-python --python 3.12 "$CACHE/venv" >&2
uv pip sync --no-config --require-hashes --python "$PY" "$SCRIPTS/requirements.lock" >&2

while read -r name size sha; do
  fetch_model "$name" "$size" "$sha"
done < <(model_specs)

log "installing headless Chromium"
"$PY" -m playwright install --only-shell chromium >&2

fingerprint >"$STAMP"
complete || die "setup finished but the cache is incomplete; delete $CACHE and run setup.sh again"
echo "$PY"
