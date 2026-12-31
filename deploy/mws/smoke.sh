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
DC=(docker compose --project-name buywise-mws-smoke --env-file "$ENV_FILE" -f "$COMPOSE_FILE")
cleanup() { "${DC[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT

"${DC[@]}" config --quiet
"${DC[@]}" build browser-worker
"${DC[@]}" up -d --remove-orphans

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

MCP_BASE_URL="http://127.0.0.1:10000/mcp"
WORKER_HEALTH_URL="http://127.0.0.1:10000/healthz"

wait_healthy browser-worker

curl --retry 20 --retry-connrefused --retry-delay 2 --max-time 10 --silent --show-error --fail \
  "$WORKER_HEALTH_URL" >/dev/null

# Same Streamable HTTP SDK/headers as the API; list tools only, never search.
MCP_SMOKE_URL="$MCP_BASE_URL" \
  node "$DIR/mcp-smoke.mjs"

BAD_AUTH_STATUS="$(curl --silent --show-error --http1.1 --output /dev/null --write-out '%{http_code}' \
  --header 'Authorization: Bearer bad-ci-token' \
  --header "X-MCP-Tenant: $MCP_HTTP_TENANT_ID" \
  --header 'Accept: application/json, text/event-stream' --header 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"buywise-mws-smoke","version":"1.0.0"}}}' \
  "$MCP_BASE_URL")"

WRONG_TENANT_STATUS="$(curl --silent --show-error --http1.1 --output /dev/null --write-out '%{http_code}' \
  --header "Authorization: Bearer $MCP_HTTP_AUTH_TOKEN" \
  --header 'X-MCP-Tenant: wrong-tenant' \
  --header 'Accept: application/json, text/event-stream' --header 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":3,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"buywise-mws-smoke","version":"1.0.0"}}}' \
  "$MCP_BASE_URL")"
[[ "$WRONG_TENANT_STATUS" == 403 ]] || {
  echo "Wrong MCP tenant returned HTTP $WRONG_TENANT_STATUS (expected 403)." >&2
  exit 1
}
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
MCP_SMOKE_URL="$MCP_BASE_URL" \
  node "$DIR/mcp-smoke.mjs"
LOGS="$("${DC[@]}" logs --no-color browser-worker 2>&1)"
if [[ "$LOGS" == *"$MCP_HTTP_AUTH_TOKEN"* ]]; then
  echo "MCP bearer secret appeared in container logs." >&2
  exit 1
fi
unset LOGS

echo "Worker health/CDP/MCP, TLS/auth, SIGTERM, restart recovery and log-secret checks: PASS"
echo "No marketplace search tool was invoked by this smoke test."
