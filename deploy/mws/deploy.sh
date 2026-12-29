#!/usr/bin/env bash
set -Eeuo pipefail

DEPLOY_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$DEPLOY_DIR" rev-parse --show-toplevel)"
ENV_FILE="$DEPLOY_DIR/.env"
COMPOSE_FILE="$DEPLOY_DIR/docker-compose.yml"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Copy .env.example to .env and fill the required values." >&2
  exit 2
fi
chmod 600 "$ENV_FILE"

EXPECTED_SHA="$(awk -F= '$1 == "BUYWISE_WORKER_SHA" { print $2; exit }' "$ENV_FILE" | tr -d '\r\"\047[:space:]')"
if [[ ! "$EXPECTED_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "BUYWISE_WORKER_SHA must be a 40-character lowercase Git commit SHA." >&2
  exit 2
fi
ACTUAL_SHA="$(git -C "$REPO_ROOT" rev-parse HEAD)"
if [[ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]]; then
  echo "Refusing to build: checked-out HEAD ($ACTUAL_SHA) differs from BUYWISE_WORKER_SHA ($EXPECTED_SHA)." >&2
  exit 2
fi
if [[ -n "$(git -C "$REPO_ROOT" status --porcelain --untracked-files=normal)" ]]; then
  echo "Refusing to build a dirty checkout. Keep .env ignored; commit or discard all source changes first." >&2
  exit 2
fi

DC=(docker compose --project-name buywise-mws --env-file "$ENV_FILE" -f "$COMPOSE_FILE")
"${DC[@]}" config --quiet
"${DC[@]}" pull edge
"${DC[@]}" build browser-worker
"${DC[@]}" up -d --remove-orphans

for attempt in $(seq 1 120); do
  CID="$("${DC[@]}" ps -q browser-worker)"
  if [[ -n "$CID" ]]; then
    HEALTH="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}' "$CID")"
    if [[ "$HEALTH" == healthy ]]; then
      echo "BUYWISE Browser Worker is healthy at source SHA $ACTUAL_SHA."
      "${DC[@]}" ps
      exit 0
    fi
    if [[ "$HEALTH" == unhealthy ]]; then
      echo "Browser Worker healthcheck failed; last container log lines follow." >&2
      docker logs --tail 100 "$CID" >&2 || true
      exit 1
    fi
  fi
  sleep 2
done

echo "Browser Worker did not become healthy within 240 seconds." >&2
"${DC[@]}" ps >&2 || true
CID="$("${DC[@]}" ps -q browser-worker)"
if [[ -n "$CID" ]]; then docker logs --tail 100 "$CID" >&2 || true; fi
exit 1
