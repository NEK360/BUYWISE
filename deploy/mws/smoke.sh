#!/usr/bin/env bash
set -Eeuo pipefail

DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${MWS_ENV_FILE:-$DIR/.env}"
COMPOSE_FILE="$DIR/docker-compose.yml"
[[ -f "$ENV_FILE" ]] || { echo "Missing smoke env: $ENV_FILE" >&2; exit 2; }
set -a
. "$ENV_FILE"
set +a
: "${MCP_HTTP_AUTH_TOKEN:?required}"
: "${MCP_HTTP_TENANT_ID:?required}"
: "${BROWSER_WORKER_PUBLIC_HOST:?required}"
HTTPS_PORT="${MWS_HTTPS_PORT:-443}"
DC=(docker compose --project-name buywise-mws-smoke --env-file "$ENV_FILE" -f "$COMPOSE_FILE")
cleanup() { "${DC[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT

"${DC[@]}" config --quiet
"${DC[@]}" pull edge
"${DC[@]}" build browser-worker
"${DC[@]}" up -d

wait_healthy() {
  local service="$1" cid health
  for _ in $(seq 1 120); do
    cid="$("${DC[@]}" ps -q "$service")"
    if [[ -n "$cid" ]]; then
      health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}' "$cid")"
      [[ "$health" == healthy ]] && return 0
      if [[ "$health" == unhealthy ]]; then
        docker logs --tail 100 "$cid" >&2 || true
        return 1
      fi
    fi
    sleep 2
  done
  echo "$service did not become healthy in 240 seconds" >&2
  return 1
}

wait_healthy browser-worker
wait_healthy edge
curl --retry 20 --retry-connrefused --retry-delay 2 --max-time 10 --silent --show-error --fail --insecure \
  --resolve "${BROWSER_WORKER_PUBLIC_HOST}:$HTTPS_PORT:127.0.0.1" \
  "https://${BROWSER_WORKER_PUBLIC_HOST}:$HTTPS_PORT/healthz" >/dev/null

# Same Streamable HTTP SDK/headers as the API; list tools only, never search.
MCP_SMOKE_URL="https://${BROWSER_WORKER_PUBLIC_HOST}:$HTTPS_PORT/mcp" NODE_TLS_REJECT_UNAUTHORIZED=0 \
  node "$DIR/mcp-smoke.mjs"

BAD_AUTH_STATUS="$(curl --silent --show-error --insecure --http1.1 --output /dev/null --write-out '%{http_code}' \
  --resolve "${BROWSER_WORKER_PUBLIC_HOST}:$HTTPS_PORT:127.0.0.1" \
  --header "Host: ${BROWSER_WORKER_PUBLIC_HOST}" \
  --header 'Authorization: Bearer bad-ci-token' \
  --header "X-MCP-Tenant: $MCP_HTTP_TENANT_ID" \
  --header 'Accept: application/json, text/event-stream' --header 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"buywise-mws-smoke","version":"1.0.0"}}}' \
  "https://${BROWSER_WORKER_PUBLIC_HOST}:$HTTPS_PORT/mcp")"
[[ "$BAD_AUTH_STATUS" == 401 || "$BAD_AUTH_STATUS" == 403 ]] || {
  echo "Bad MCP credentials returned HTTP $BAD_AUTH_STATUS (expected 401/403)." >&2
  exit 1
}

WORKER_CID="$("${DC[@]}" ps -q browser-worker)"
POLICY="$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$WORKER_CID")"
[[ "$POLICY" == unless-stopped ]]
"${DC[@]}" stop --timeout 30 browser-worker
EXIT_CODE="$(docker inspect -f '{{.State.ExitCode}}' "$WORKER_CID")"
OOM_KILLED="$(docker inspect -f '{{.State.OOMKilled}}' "$WORKER_CID")"
[[ "$EXIT_CODE" == 0 && "$OOM_KILLED" == false ]] || {
  echo "Graceful stop failed (exit=$EXIT_CODE, OOMKilled=$OOM_KILLED)." >&2
  exit 1
}

"${DC[@]}" up -d --no-deps browser-worker
wait_healthy browser-worker
MCP_SMOKE_URL="https://${BROWSER_WORKER_PUBLIC_HOST}:$HTTPS_PORT/mcp" NODE_TLS_REJECT_UNAUTHORIZED=0 \
  node "$DIR/mcp-smoke.mjs"
LOGS="$("${DC[@]}" logs --no-color browser-worker 2>&1)"
if [[ "$LOGS" == *"$MCP_HTTP_AUTH_TOKEN"* ]]; then
  echo "MCP bearer secret appeared in container logs." >&2
  exit 1
fi
unset LOGS

echo "Worker health/CDP/MCP, TLS/auth, SIGTERM, restart recovery and log-secret checks: PASS"
echo "No marketplace search tool was invoked by this smoke test."
