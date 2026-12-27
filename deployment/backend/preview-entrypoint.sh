#!/bin/sh
# Preview-only supervisor: private MCP + public Fastify API, without browser stack.
set -eu

: "${MCP_HTTP_AUTH_TOKEN:?ERROR: MCP_HTTP_AUTH_TOKEN is required}"
: "${MCP_HTTP_TENANT_ID:?ERROR: MCP_HTTP_TENANT_ID is required}"

export PORT="${PORT:-10000}"
export HOME=/home/buywise
export USER=buywise
export LOGNAME=buywise
export XDG_CACHE_HOME=/home/buywise/.cache
export XDG_DATA_HOME=/home/buywise/.local/share
mkdir -p "$XDG_CACHE_HOME" "$XDG_DATA_HOME"
chown -R buywise:buywise /home/buywise/.cache /home/buywise/.local
export API_PORT="$PORT"
export API_HOST=0.0.0.0
export MCP_TRANSPORT=http
export MCP_HTTP_HOST=127.0.0.1
export MCP_HTTP_PORT="${MCP_HTTP_PORT:-8000}"
export MCP_HTTP_PATH="${MCP_HTTP_PATH:-/mcp}"
export MCP_URL="${MCP_URL:-http://127.0.0.1:${MCP_HTTP_PORT}${MCP_HTTP_PATH}}"
export NODE_ENV="${NODE_ENV:-production}"
export PYTHONUNBUFFERED=1
export PYTHONDONTWRITEBYTECODE=1
export BROWSER_ENABLED=false
export WB_DOM_FALLBACK=0

APP_UID="$(id -u buywise)"
APP_GID="$(id -g buywise)"
MCP_PID=""
API_PID=""

run_as_app() {
  setpriv --reuid="$APP_UID" --regid="$APP_GID" --clear-groups --no-new-privs -- "$@"
}
run_shell_as_app() {
  exec setpriv --reuid="$APP_UID" --regid="$APP_GID" --clear-groups --no-new-privs -- /bin/sh -c "$1"
}

stop_children() {
  code="$1"
  trap - TERM INT
  for pid in "$API_PID" "$MCP_PID"; do
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done
  for pid in "$API_PID" "$MCP_PID"; do
    if [ -n "$pid" ]; then wait "$pid" 2>/dev/null || true; fi
  done
  exit "$code"
}
on_signal() {
  echo "buywise-preview: termination signal received" >&2
  stop_children 0
}
trap on_signal TERM INT

echo "buywise-preview: starting loopback MCP server on $MCP_HTTP_PORT"
run_shell_as_app "compare-mcp" &
MCP_PID=$!

tries=0
while [ "$tries" -lt 45 ]; do
  if ! kill -0 "$MCP_PID" 2>/dev/null; then
    echo "ERROR: MCP process exited during startup" >&2
    stop_children 1
  fi
  if python3 -c 'import socket, sys; s = socket.socket(); s.settimeout(1); sys.exit(0 if s.connect_ex((sys.argv[1], int(sys.argv[2]))) == 0 else 1)' 127.0.0.1 "$MCP_HTTP_PORT" 2>/dev/null; then
    break
  fi
  tries=$((tries + 1))
  sleep 2
done
if [ "$tries" -ge 45 ]; then
  echo "ERROR: MCP did not listen within ~90s" >&2
  stop_children 1
fi

echo "buywise-preview: starting API on 0.0.0.0:$API_PORT"
run_shell_as_app "node apps/api/dist/index.js" &
API_PID=$!

while :; do
  if ! kill -0 "$API_PID" 2>/dev/null; then
    echo "ERROR: API process exited" >&2
    stop_children 1
  fi
  if ! kill -0 "$MCP_PID" 2>/dev/null; then
    echo "ERROR: MCP process exited" >&2
    stop_children 1
  fi
  sleep 2
done
