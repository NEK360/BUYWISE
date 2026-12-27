#!/usr/bin/env bash
set -euo pipefail

IMAGE="buywise-browser-runtime-smoke"
CONTAINER="buywise-browser-runtime-smoke"
PORT="10000"
PASSWORD="buywise-ci-browser-access-only"
MCP_TOKEN="buywise-ci-mcp-token-not-for-production"
MCP_TENANT="buywise-ci-tenant"

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker image rm "$IMAGE" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker build -f Dockerfile.backend -t "$IMAGE" .
docker run -d \
  --name "$CONTAINER" \
  --memory=512m --memory-swap=512m --cpus=0.1 \
  -p "127.0.0.1:${PORT}:${PORT}" \
  -e "PORT=${PORT}" \
  -e "MCP_HTTP_AUTH_TOKEN=${MCP_TOKEN}" \
  -e "MCP_HTTP_TENANT_ID=${MCP_TENANT}" \
  -e "TRUST_PROXY=true" \
  -e "WEB_ORIGINS=https://buywise-web-774i.onrender.com" \
  -e "BROWSER_ENABLED=true" \
  -e "BROWSER_ACCESS_PASSWORD=${PASSWORD}" \
  -e "MARKETPLACE_SOURCES=wildberries,ozon,yandex_market,avito,taobao,megamarket,lamoda,dns,citilink,aliexpress,regard,compday,bit28,mvideo,eldorado,priceru,youla,kns,nix,onlinetrade,uteka,zdravcity,eapteka,apteka,chitaigorod,petrovich,vseinstrumenti,goldapple,domlenta,baucenter,maxidom,lemanapro,vkusvill,globus,magnit,lenta,auchan,metro,pyaterochka,perekrestok,av,dixy,lavka,yandex_eda,plati,ggsel,wmcentre,funpay,playerok" \
  "$IMAGE" >/dev/null

ready=false
for attempt in $(seq 1 180); do
  if curl --silent --fail "http://127.0.0.1:${PORT}/healthz" >/dev/null; then
    ready=true
    break
  fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" != "true" ]; then
    docker logs "$CONTAINER" >&2 || true
    echo "Container exited before health check" >&2
    exit 1
  fi
  sleep 2
done
if [ "$ready" != "true" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "API health check did not become ready" >&2
  exit 1
fi

unauth_status="$(curl --silent --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:${PORT}/browser/vnc.html?host=127.0.0.1&port=${PORT}&path=browser/websockify&autoconnect=1")"
test "$unauth_status" = "401"

auth_status="$(curl --silent --output /dev/null --write-out '%{http_code}' --user "buywise:${PASSWORD}" "http://127.0.0.1:${PORT}/browser/vnc.html?host=127.0.0.1&port=${PORT}&path=browser/websockify&autoconnect=1")"
test "$auth_status" = "200"

docker exec "$CONTAINER" python3 - <<'PY'
import json
import urllib.request

with urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=4) as response:
    payload = json.load(response)
assert response.status == 200
assert "Browser" in payload
print("Loopback CDP is ready:", payload.get("Browser", "unknown"))
PY

published_ports="$(docker port "$CONTAINER")"
case "$published_ports" in
  *9222*|*5900*|*6080*) echo "Private browser ports were published: $published_ports" >&2; exit 1 ;;
esac

oom_killed="$(docker inspect -f '{{.State.OOMKilled}}' "$CONTAINER")"
test "$oom_killed" = "false"
docker stats --no-stream --format 'BUYWISE browser/API memory: {{.MemUsage}}; CPU: {{.CPUPerc}}' "$CONTAINER"
echo "Protected noVNC route, private loopback CDP, API health and 512 MB runtime smoke passed."
