#!/bin/sh
# BUYWISE single-container backend entrypoint (Render Free, Stage 4.2).
#
# Supervises two children inside one container:
#   1. upstream ru-marketplace-mcp (`compare-mcp`, Python 3.12) — HTTP
#      transport bound to LOOPBACK ONLY (127.0.0.1:$MCP_HTTP_PORT). It is
#      never reachable from outside the container.
#   2. BUYWISE API (Node/Fastify) — public surface on 0.0.0.0:$API_PORT,
#      where API_PORT is mapped from the platform-provided $PORT.
#
# PID 1 in the image is dumb-init, which forwards SIGTERM/SIGINT here; this
# script forwards them to both children so Fastify and the Python server shut
# down gracefully. If either child exits unexpectedly, the other is stopped
# and the container exits non-zero so the platform restarts it as a whole.
#
# Local-test overrides (not set in the image): COMPARE_MCP_BIN,
# BUYWISE_API_CMD. Both allow intentional word splitting.
set -eu

: "${MCP_HTTP_AUTH_TOKEN:?ERROR: MCP_HTTP_AUTH_TOKEN is required (set a fresh secret in the platform env; never reuse the historical committed token)}"
: "${MCP_HTTP_TENANT_ID:?ERROR: MCP_HTTP_TENANT_ID is required}"

export API_PORT="${PORT:-${API_PORT:-3001}}"
export MCP_TRANSPORT="${MCP_TRANSPORT:-http}"
# Loopback only: even if someone sets MCP_HTTP_HOST in the platform env, refuse
# to expose the MCP server beyond this container.
export MCP_HTTP_HOST="${MCP_HTTP_HOST:-127.0.0.1}"
export MCP_HTTP_PORT="${MCP_HTTP_PORT:-8000}"
export MCP_HTTP_PATH="${MCP_HTTP_PATH:-/mcp}"
export MCP_URL="${MCP_URL:-http://127.0.0.1:${MCP_HTTP_PORT}${MCP_HTTP_PATH}}"
export PYTHONUNBUFFERED=1
export PYTHONDONTWRITEBYTECODE=1
export NODE_ENV="${NODE_ENV:-production}"

# This backend image intentionally contains no Chrome/CDP runtime. Enforce the
# public Wildberries HTTP API route before compare-mcp starts, overriding any
# inherited Render Dashboard values that could re-enable DOM/CDP fallback.
# WB_API_MODE=web prevents accidental use of the authenticated Seller API,
# which only searches the configured seller catalog.
export WB_TRANSPORT=api
export WB_API_MODE=web
export WB_DOM_FALLBACK=0

# Free-tier mode: no Chrome/CDP runtime is present. Use only anonymous
# HTTP comparison sources by default. MARKETPLACE_SOURCES may be overridden
# explicitly by the service operator, but browser-only/hybrid sources will
# remain unavailable unless a separate browser transport is provisioned.
export MARKETPLACE_SOURCES="${MARKETPLACE_SOURCES:-wildberries,yandex_market,regard,compday,bit28,mvideo,eldorado,priceru,youla,kns,nix,vkusvill,globus,magnit,auchan,metro,lavka,uteka,zdravcity,eapteka,chitaigorod,domlenta,baucenter,maxidom,plati,ggsel,wmcentre,funpay,playerok}"

if [ "$MCP_HTTP_HOST" != "127.0.0.1" ]; then
  echo "ERROR: MCP_HTTP_HOST must stay 127.0.0.1 in the single-container backend (got: $MCP_HTTP_HOST)" >&2
  exit 1
fi

MCP_BIN="${COMPARE_MCP_BIN:-compare-mcp}"
API_CMD="${BUYWISE_API_CMD:-node apps/api/dist/index.js}"
MCP_PID=""
API_PID=""

if [ -z "${WEB_ORIGINS:-}" ]; then
  echo "WARN: WEB_ORIGINS is unset - cross-origin browser calls will be blocked by CORS (same-origin only). Set it to the frontend origin." >&2
fi

alive() {
  [ -n "$1" ] && kill -0 "$1" 2>/dev/null
}

stop_children() {
  trap - TERM INT
  if alive "$MCP_PID"; then kill -TERM "$MCP_PID" 2>/dev/null || true; fi
  if alive "$API_PID"; then kill -TERM "$API_PID" 2>/dev/null || true; fi
  _grace=0
  while alive "$MCP_PID" || alive "$API_PID"; do
    _grace=$((_grace + 1))
    if [ "$_grace" -ge 10 ]; then
      if alive "$MCP_PID"; then kill -KILL "$MCP_PID" 2>/dev/null || true; fi
      if alive "$API_PID"; then kill -KILL "$API_PID" 2>/dev/null || true; fi
      break
    fi
    sleep 1
  done
  if [ -n "$MCP_PID" ]; then wait "$MCP_PID" 2>/dev/null || true; fi
  if [ -n "$API_PID" ]; then wait "$API_PID" 2>/dev/null || true; fi
  exit "$1"
}

on_signal() {
  echo "buywise-backend: termination signal received, stopping children..." >&2
  stop_children 0
}
trap on_signal TERM INT

echo "buywise-backend: starting MCP ($MCP_BIN) on http://$MCP_HTTP_HOST:$MCP_HTTP_PORT$MCP_HTTP_PATH (loopback only)"
echo "buywise-backend: Wildberries forced to public API; Chrome/CDP fallback disabled" >&2
# shellcheck disable=SC2086: intentional word splitting for the test override
$MCP_BIN &
MCP_PID=$!

# Wait until MCP accepts TCP connections on loopback (max ~90s). The MCP
# endpoint is JSON-RPC over streamable HTTP, not a plain HTTP health route,
# so a successful TCP connect is the truthful readiness signal at this layer;
# the API verifies the real MCP handshake through GET /api/status.
echo "buywise-backend: waiting for MCP to listen on $MCP_HTTP_HOST:$MCP_HTTP_PORT ..."
_tries=0
while [ "$_tries" -lt 45 ]; do
  if ! alive "$MCP_PID"; then
    echo "ERROR: MCP process exited during startup" >&2
    exit 1
  fi
  if python3 -c 'import socket, sys; s = socket.socket(); s.settimeout(1); sys.exit(0 if s.connect_ex((sys.argv[1], int(sys.argv[2]))) == 0 else 1)' "$MCP_HTTP_HOST" "$MCP_HTTP_PORT" 2>/dev/null; then
    break
  fi
  _tries=$((_tries + 1))
  sleep 2
done
if [ "$_tries" -ge 45 ]; then
  echo "ERROR: MCP did not start listening on $MCP_HTTP_HOST:$MCP_HTTP_PORT within ~90s" >&2
  stop_children 1
fi

echo "buywise-backend: starting API on 0.0.0.0:$API_PORT (MCP_URL=$MCP_URL)"
# shellcheck disable=SC2086: intentional word splitting for the test override
$API_CMD &
API_PID=$!

# Supervise: when either child exits, stop the other and fail the container.
while alive "$MCP_PID" && alive "$API_PID"; do
  sleep 2
done
if ! alive "$MCP_PID"; then
  echo "ERROR: MCP process exited; stopping API and failing container" >&2
else
  echo "ERROR: API process exited; stopping MCP and failing container" >&2
fi
stop_children 1
