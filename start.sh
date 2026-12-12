#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"

if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

BACKEND_HOST="${BACKEND_HOST:-127.0.0.1}"
BACKEND_PORT="${BACKEND_PORT:-8000}"
FRONTEND_HOST="${FRONTEND_HOST:-127.0.0.1}"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"

UVICORN_BIN="$BACKEND_DIR/.venv/bin/uvicorn"

if [[ ! -x "$UVICORN_BIN" ]]; then
  echo "Error: Python virtual environment not found at $BACKEND_DIR/.venv" >&2
  echo "Run: cd backend && uv venv .venv && uv pip install --python .venv/bin/python -r requirements.txt" >&2
  exit 1
fi

if [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
  echo "Installing frontend dependencies..."
  (cd "$FRONTEND_DIR" && npm install)
fi

check_port_free() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    if ss -tln | grep -qE "[:.]${port}[[:space:]]"; then
      echo "Error: Port $port is already in use." >&2
      exit 1
    fi
  fi
}

check_port_free "$BACKEND_PORT"
check_port_free "$FRONTEND_PORT"

BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM
  echo ""
  echo "Stopping SkyFence services..."
  if [[ -n "$FRONTEND_PID" ]] && kill -0 "$FRONTEND_PID" 2>/dev/null; then
    kill "$FRONTEND_PID" 2>/dev/null || true
    wait "$FRONTEND_PID" 2>/dev/null || true
  fi
  if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
    wait "$BACKEND_PID" 2>/dev/null || true
  fi
  exit "$exit_code"
}

trap cleanup EXIT INT TERM

echo "Starting SkyFence Backend on http://${BACKEND_HOST}:${BACKEND_PORT} ..."
(
  cd "$BACKEND_DIR"
  exec "$UVICORN_BIN" app.main:app --host "$BACKEND_HOST" --port "$BACKEND_PORT"
) &
BACKEND_PID=$!

# Wait briefly for backend health before launching frontend
for _ in $(seq 1 30); do
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo "Error: Backend exited unexpectedly." >&2
    exit 1
  fi
  if python3 -c "import urllib.request; urllib.request.urlopen('http://${BACKEND_HOST}:${BACKEND_PORT}/health', timeout=1)" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

echo "Starting SkyFence Frontend on http://${FRONTEND_HOST}:${FRONTEND_PORT} ..."
(
  cd "$FRONTEND_DIR"
  exec "$FRONTEND_DIR/node_modules/.bin/vite" --host "$FRONTEND_HOST" --port "$FRONTEND_PORT"
) &
FRONTEND_PID=$!

echo ""
echo "=================================================="
echo " SkyFence is running!"
echo "   3D Control Room : http://${FRONTEND_HOST}:${FRONTEND_PORT}"
echo "   Backend Health  : http://${BACKEND_HOST}:${BACKEND_PORT}/health"
echo "   API Docs        : http://${BACKEND_HOST}:${BACKEND_PORT}/docs"
echo " Press Ctrl+C to stop both services."
echo "=================================================="

wait -n "$BACKEND_PID" "$FRONTEND_PID"
