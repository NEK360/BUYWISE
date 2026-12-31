#!/usr/bin/env bash
set -euo pipefail

IMAGE="buywise-browser-runtime-smoke"
CONTAINER="buywise-browser-runtime-smoke"
PORT="10000"
STATS_LOG="$(mktemp)"
ACTIVE_SEARCH_LOG="$(mktemp)"
ACTIVE_SEARCH_PID=""
OLD_CHROMIUM_PID=""
MONITOR_PID=""
AUTH_PID=""
TICKET_AUDIENCE="https://smoke.invalid"
TICKET_DIR="$(mktemp -d)"
# Disposable Ed25519 pair for this CI run only. The private key never leaves
# this runner's temp directory; the Worker receives only the public key.
openssl genpkey -algorithm ed25519 -out "$TICKET_DIR/ticket-private.pem" 2>/dev/null
TICKET_PUBLIC_KEY_B64="$(openssl pkey -in "$TICKET_DIR/ticket-private.pem" -pubout -outform DER | base64 -w0)"

# Mint a v2 browser ticket exactly as apps/api/src/browser-ticket.ts does:
# v2.<base64url(claims)>.<base64url(Ed25519 signature over "v2.<payload>")>
mint_browser_ticket() {
  local job_id now exp kid jti claims payload input sig
  job_id="$(cat /proc/sys/kernel/random/uuid)"
  now="$(( $(date +%s) * 1000 ))"
  exp="$(( now + 120000 ))"
  kid="$(openssl pkey -in "$TICKET_DIR/ticket-private.pem" -pubout -outform DER | sha256sum | cut -c1-16)"
  jti="$(openssl rand -base64 18 | tr '+/' '-_' | tr -d '=\n')"
  claims="{\"iss\":\"buywise-api\",\"aud\":\"$TICKET_AUDIENCE\",\"kid\":\"$kid\",\"sub\":\"$job_id\",\"iat\":$now,\"exp\":$exp,\"jti\":\"$jti\"}"
  payload="$(printf '%s' "$claims" | base64 -w0 | tr '+/' '-_' | tr -d '=')"
  input="v2.$payload"
  printf '%s' "$input" > "$TICKET_DIR/input.txt"
  openssl pkeyutl -sign -rawin -inkey "$TICKET_DIR/ticket-private.pem" -in "$TICKET_DIR/input.txt" -out "$TICKET_DIR/sig.bin"
  sig="$(base64 -w0 < "$TICKET_DIR/sig.bin" | tr '+/' '-_' | tr -d '=')"
  printf '%s.%s' "$input" "$sig"
}
MCP_TOKEN="buywise-ci-mcp-token-not-for-production"
MCP_TENANT="buywise-ci-tenant"
AUTH_PORT="13001"
SMOKE_MEMORY_LIMIT="${BROWSER_WORKER_SMOKE_MEMORY:-512m}"
SMOKE_CPU_LIMIT="${BROWSER_WORKER_SMOKE_CPUS:-0.1}"
CHROME_RENDERER_LIMIT="${CHROME_RENDERER_PROCESS_LIMIT:-1}"

cleanup() {
  if [ -n "${MONITOR_PID:-}" ]; then
    kill "$MONITOR_PID" >/dev/null 2>&1 || true
    wait "$MONITOR_PID" >/dev/null 2>&1 || true
  fi
  if [ -n "$ACTIVE_SEARCH_PID" ]; then kill "$ACTIVE_SEARCH_PID" >/dev/null 2>&1 || true; wait "$ACTIVE_SEARCH_PID" >/dev/null 2>&1 || true; fi
  if [ -n "${AUTH_PID:-}" ]; then
    kill "$AUTH_PID" >/dev/null 2>&1 || true
    wait "$AUTH_PID" >/dev/null 2>&1 || true
  fi
  if [ -s "$STATS_LOG" ]; then
    echo "Docker per-second runtime samples (memory usage; CPU):"
    cat "$STATS_LOG"
    python3 - "$STATS_LOG" <<'PY'
import re
import sys

def to_bytes(value, unit):
    scale = {"B": 1, "KiB": 1024, "MiB": 1024**2, "GiB": 1024**3}
    return float(value) * scale[unit]

samples = []
for line in open(sys.argv[1], encoding="utf-8"):
    memory = re.search(r"([0-9.]+)\s*(B|KiB|MiB|GiB)\s*/", line)
    cpu = re.search(r"([0-9.]+)%", line)
    if memory and cpu:
        samples.append((to_bytes(memory.group(1), memory.group(2)), float(cpu.group(1))))
if samples:
    memory = [row[0] for row in samples]
    cpu = [row[1] for row in samples]
    print(
        "DOCKER_STATS_SUMMARY "
        f"samples={len(samples)} "
        f"ram_first_mib={memory[0] / 1024**2:.1f} "
        f"ram_peak_mib={max(memory) / 1024**2:.1f} "
        f"cpu_avg_pct={sum(cpu) / len(cpu):.2f} "
        f"cpu_peak_pct={max(cpu):.2f}"
    )
else:
    print("DOCKER_STATS_SUMMARY unavailable")
PY
  fi
  rm -f "$STATS_LOG" "$ACTIVE_SEARCH_LOG"
  if docker inspect "$CONTAINER" >/dev/null 2>&1; then
    echo "WORKER_FINAL_STATE $(docker inspect -f '{{.State.OOMKilled}};{{.State.ExitCode}};{{.RestartCount}};{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)"
  fi
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  docker image rm "$IMAGE" >/dev/null 2>&1 || true
}
trap 'cleanup; rm -rf "${TICKET_DIR:-/nonexistent}"' EXIT

# Production Browser Worker has no Node API in its cgroup. The Worker verifies
# split-deployment tickets locally with the public key below; no API mock runs.
echo "Worker-only smoke resource limits: memory=${SMOKE_MEMORY_LIMIT}, CPU=${SMOKE_CPU_LIMIT}, renderer-limit=${CHROME_RENDERER_LIMIT}"
docker build -f Dockerfile.backend -t "$IMAGE" .
docker run -d \
  --name "$CONTAINER" \
  --add-host=host.docker.internal:host-gateway \
  --memory="$SMOKE_MEMORY_LIMIT" --memory-swap="$SMOKE_MEMORY_LIMIT" --cpus="$SMOKE_CPU_LIMIT" \
  -p "127.0.0.1:${PORT}:${PORT}" \
  -e "PORT=${PORT}" \
  -e "MCP_HTTP_AUTH_TOKEN=$MCP_TOKEN" \
  -e "MCP_HTTP_TENANT_ID=$MCP_TENANT" \
  -e "TRUST_PROXY=true" \
  -e "WEB_ORIGINS=https://buywise-web-774i.onrender.com" \
  -e "BROWSER_ENABLED=true" \
  -e "BROWSER_WORKER_ONLY=true" \
  -e "BROWSER_TICKET_PUBLIC_KEY_B64=${TICKET_PUBLIC_KEY_B64}" \
  -e "BROWSER_TICKET_AUDIENCE=${TICKET_AUDIENCE}" \
  -e "CHROME_RENDERER_PROCESS_LIMIT=${CHROME_RENDERER_LIMIT}" \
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

echo "Sampling container RAM/CPU once per second during MCP and live-source operations (headed Chrome renderer-process-limit=1)..."
(
  while [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" = "true" ]; do
    docker stats --no-stream --format '{{.MemUsage}};{{.CPUPerc}}' "$CONTAINER" >> "$STATS_LOG" 2>/dev/null || break
    sleep 1
  done
) &
MONITOR_PID=$!
docker exec "$CONTAINER" sh -c '
  for file in /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.max; do
    if [ -r "$file" ]; then printf "%s=" "$file"; cat "$file"; fi
  done
'

echo "Checking authenticated MCP HTTP, all registered sources, and limited live search smoke..."
docker exec -i \
  -e "MCP_HTTP_AUTH_TOKEN=${MCP_TOKEN}" \
  -e "MCP_HTTP_TENANT_ID=${MCP_TENANT}" \
  "$CONTAINER" /opt/mcp/.venv/bin/python - <<'PY'
import asyncio
import json
import os

from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport


def as_mapping(value):
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    # FastMCP may wrap an untyped function result in structuredContent.result.
    if isinstance(value, dict) and set(value) == {"result"}:
        value = value["result"]
    return value if isinstance(value, dict) else {}

def probe_images(urls):
    from urllib.parse import urlsplit
    from urllib.request import Request, urlopen
    probes = []
    for value in list(dict.fromkeys(urls))[:3]:
        host = urlsplit(value).hostname or "unknown"
        try:
            request = Request(value, headers={"Range": "bytes=0-0", "Accept": "image/*"})
            with urlopen(request, timeout=5) as response:
                first_byte = response.read(1)
                probes.append({
                    "host": host,
                    "status": response.status,
                    "content_type": response.headers.get("Content-Type", ""),
                    "first_byte_received": bool(first_byte),
                })
        except Exception as error:
            probes.append({
                "host": host,
                "status": getattr(error, "code", None) or "fetch_failed",
                "error_type": type(error).__name__,
            })
    return probes


async def main():
    headers = {
        "Authorization": "Bearer " + os.environ["MCP_HTTP_AUTH_TOKEN"],
        "X-MCP-Tenant": os.environ["MCP_HTTP_TENANT_ID"],
    }
    transport = StreamableHttpTransport(
        "http://127.0.0.1:8000/mcp",
        headers=headers,
    )
    async with Client(transport, mode="auto", timeout=650) as client:
        tools = {tool.name for tool in await client.list_tools()}
        assert "compare_sources" in tools and "compare_prices" in tools, tools

        inventory_result = await client.call_tool("compare_sources", {})
        assert not inventory_result.is_error, inventory_result
        raw_inventory = inventory_result.structured_content or inventory_result.data
        inventory = as_mapping(raw_inventory)
        searchable = inventory.get("searchable", [])
        diagnostic = {
            "marketplace_sources_env_count": len([x for x in os.environ.get("MARKETPLACE_SOURCES", "").split(",") if x.strip()]),
            "structured_content_type": type(inventory_result.structured_content).__name__,
            "data_type": type(inventory_result.data).__name__,
            "inventory_keys": sorted(inventory),
            "installed_count": len(inventory.get("installed", [])),
            "registered_count": len(inventory.get("registered", [])),
            "not_loaded_count": len(inventory.get("not_loaded", [])),
            "loaded_count": len(inventory.get("loaded", [])),
            "failed_count": len(inventory.get("failed", [])),
            "searchable_count": len(searchable),
            "not_installed_count": len(inventory.get("not_installed", [])),
            "failed_names": inventory.get("failed", [])[:10],
            "registered_names": inventory.get("registered", [])[:10],
            "searchable_names": searchable[:10],
            "result_text_prefix": str(inventory_result.content[0].text if inventory_result.content else "")[:800],
        }
        print("COMPARE_SOURCES_DIAGNOSTIC " + json.dumps(diagnostic, ensure_ascii=False))
        assert len(inventory.get("registered", [])) == 49, (
            "expected 49 registered sources; compare_sources contract mismatch: "
            + json.dumps(diagnostic, ensure_ascii=False)
        )
        assert len(searchable) == 49, (
            "expected 49 searchable sources; compare_sources contract mismatch: "
            + json.dumps(diagnostic, ensure_ascii=False)
        )
        print("MCP_OK tools/list and compare_sources; searchable_sources=49")

        query = "смартфоны"
        for source in ("wildberries", "ozon", "yandex_market"):
            try:
                result = await asyncio.wait_for(
                    client.call_tool(
                        "compare_prices",
                        {"query": query, "sources": [source], "per_source_limit": 1},
                        raise_on_error=False,
                    ),
                    timeout=90,
                )
                if result.is_error:
                    print("LIVE_SOURCE_RESULT " + json.dumps({
                        "source": source,
                        "query": query,
                        "status": "top_level_mcp_error",
                        "error": str(result.content[0].text if result.content else "unknown")[:240],
                    }, ensure_ascii=False))
                    continue

                payload = as_mapping(result.structured_content or result.data)
                outcomes = payload.get("source_outcomes", [])
                outcome = outcomes[0] if outcomes else {}
                offers = payload.get("offers", [])
                image_urls = []
                for offer_row in offers if isinstance(offers, list) else []:
                    if not isinstance(offer_row, dict):
                        continue
                    for key in ("image_url", "imageUrl", "image", "photo_url", "thumbnail_url", "picture"):
                        value = offer_row.get(key)
                        if isinstance(value, str) and value.startswith(("http://", "https://")):
                            image_urls.append(value)
                    images = offer_row.get("images")
                    if isinstance(images, list):
                        image_urls.extend(value for value in images if isinstance(value, str) and value.startswith(("http://", "https://")))
                from urllib.parse import urlsplit
                image_urls = list(dict.fromkeys(image_urls))
                image_domains = sorted({urlsplit(value).hostname or "unknown" for value in image_urls})
                image_probes = probe_images(image_urls)
                print("LIVE_SOURCE_RESULT " + json.dumps({
                    "source": source,
                    "query": query,
                    "sources_queried": payload.get("sources_queried", []),
                    "status": outcome.get("status", "response_without_outcome"),
                    "offers_returned": outcome.get("offers_returned", len(offers) if isinstance(offers, list) else 0),
                    "image_url_count": len(image_urls),
                    "image_domains": image_domains,
                    "image_probes": image_probes,
                    "elapsed_ms": outcome.get("elapsed_ms"),
                    "error_code": outcome.get("error_code"),
                    "detail": str(outcome.get("detail", ""))[:180],
                }, ensure_ascii=False))
            except asyncio.TimeoutError:
                print("LIVE_SOURCE_RESULT " + json.dumps({
                    "source": source,
                    "query": query,
                    "status": "client_timeout",
                    "timeout_s": 90,
                }, ensure_ascii=False))

asyncio.run(main())
PY

echo "Browser Worker cgroup memory after MCP/live-search smoke:"
docker exec "$CONTAINER" sh -c '
  for file in /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.max; do
    if [ -r "$file" ]; then printf "%s=" "$file"; cat "$file"; fi
  done
  if [ -r /sys/fs/cgroup/memory.events ]; then
    grep "^oom_kill " /sys/fs/cgroup/memory.events || true
  fi
'
echo "Checking Worker-only browser ticket gate and noVNC route..."
BROWSER_TICKET="$(mint_browser_ticket)"
ticket_status="$(curl --silent --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:${PORT}/browser/access?ticket=$BROWSER_TICKET")"
echo "Valid browser ticket response: HTTP ${ticket_status}"
if [ "$ticket_status" != "302" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Expected HTTP 302 from the Worker-only browser access ticket route" >&2
  exit 1
fi
unauth_status="$(curl --silent --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:${PORT}/browser/vnc.html?host=127.0.0.1&port=${PORT}&path=browser/websockify&autoconnect=1")"
echo "Anonymous noVNC response: HTTP ${unauth_status}"
if [ "$unauth_status" != "401" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Expected HTTP 401 from the Worker-only noVNC route without a ticket cookie" >&2
  exit 1
fi
# One-time exchange: the same ticket must now be refused by the Worker.
replay_status="$(curl --silent --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:${PORT}/browser/access?ticket=$BROWSER_TICKET")"
echo "Replayed browser ticket response: HTTP ${replay_status}"
if [ "$replay_status" != "401" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Expected HTTP 401 when a one-time browser ticket is replayed" >&2
  exit 1
fi
forged_ticket="$(mint_browser_ticket)"
forged_status="$(curl --silent --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:${PORT}/browser/access?ticket=${forged_ticket%.*}.AAAA")"
echo "Forged browser ticket response: HTTP ${forged_status}"
if [ "$forged_status" != "401" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Expected HTTP 401 for a ticket with an invalid signature" >&2
  exit 1
fi

auth_status="$(curl --silent --output /dev/null --write-out '%{http_code}' \
  -H "Cookie: buywise_browser_access=$BROWSER_TICKET" \
  "http://127.0.0.1:${PORT}/browser/vnc.html?host=127.0.0.1&port=${PORT}&path=browser/websockify&autoconnect=1")"
echo "Ticket-authenticated noVNC response: HTTP ${auth_status}"
if [ "$auth_status" != "200" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Expected HTTP 200 from the Worker-only noVNC route with a valid ticket cookie" >&2
  exit 1
fi

echo "Checking loopback CDP and Browser Worker process isolation..."
# Worker-only smoke containers must not carry API-only signing or browser-password secrets.
container_environment="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$CONTAINER")"
if grep -Eq '^(BROWSER_HANDOFF_TOKEN_SECRET|BROWSER_ACCESS_PASSWORD)=' <<< "$container_environment"; then
  echo "Worker-only container unexpectedly includes an API/browser access secret" >&2
  exit 1
fi
if ! docker exec -i "$CONTAINER" python3 - <<'PY'
import json
import os
import pwd
import stat
import urllib.request

with urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=4) as response:
    payload = json.load(response)
assert response.status == 200
assert "Browser" in payload
print("Loopback CDP is ready:", payload.get("Browser", "unknown"))

browser_uid = pwd.getpwnam("buywise-browser").pw_uid
mcp_uid = pwd.getpwnam("buywise").pw_uid
assert browser_uid != mcp_uid, "browser and MCP must run under different Linux UIDs"

def processes():
    for item in os.listdir("/proc"):
        if not item.isdigit():
            continue
        try:
            root = f"/proc/{item}"
            argv = open(f"{root}/cmdline", "rb").read().split(b"\0")
            argv = [part for part in argv if part]
            status = open(f"{root}/status", encoding="utf-8").read()
            uid_line = next(line for line in status.splitlines() if line.startswith("Uid:"))
            uid = int(uid_line.split()[1])
            yield int(item), uid, argv, root
        except (OSError, StopIteration, ValueError):
            continue

all_processes = list(processes())

def require_browser_process(fragment):
    return next(
        entry for entry in all_processes
        if entry[1] == browser_uid
        and any(fragment in arg for arg in entry[2])
    )

chrome = require_browser_process(b"--remote-debugging-port=9222")
xvfb = require_browser_process(b"Xvfb")
vnc = require_browser_process(b"x11vnc")
websockify = require_browser_process(b"websockify")
mcp = next(
    entry for entry in all_processes
    if entry[1] == mcp_uid
    and any(b"compare-mcp" in arg for arg in entry[2])
)
assert any(b"--no-sandbox" == arg for arg in chrome[2]), "approved experimental mode must be explicit"
assert not any(b"--headless" in arg for arg in chrome[2]), "Chromium must remain headed"
for process in (xvfb, vnc, websockify):
    assert process[1] == browser_uid, "Xvfb, x11vnc and websockify must run as the browser UID"
assert chrome[1] == browser_uid, "Chromium must run as the isolated browser UID"
assert mcp[1] == mcp_uid, "MCP must run as the application UID"
assert browser_uid != mcp_uid, "browser and MCP must run under different Linux UIDs"

# Linux restricts /proc/<pid>/environ reads across UID boundaries when the
# caller lacks ptrace privileges. Do not attempt to cross that boundary from
# this root-side diagnostic: validate the exact env -i allowlist in the
# supervisor that launched this live Chromium process instead.
supervisor_path = "/usr/local/bin/buywise-backend-entrypoint"
with open(supervisor_path, encoding="utf-8") as handle:
    supervisor_source = handle.read()
launch_marker = "launch_browser_session() {"
assert launch_marker in supervisor_source, "browser supervisor launch function is missing"
launch_block = supervisor_source.split(launch_marker, 1)[1].split("\n}", 1)[0]
assert "env -i" in launch_block, "browser environment must be rebuilt from an empty environment"
for required in (
    "HOME=/home/buywise-browser",
    "USER=buywise-browser",
    "LOGNAME=buywise-browser",
    "PATH=/usr/bin:/bin",
    "LANG=C.UTF-8",
    "XDG_DATA_HOME=/home/buywise-browser/.local/share",
    'DISPLAY="$DISPLAY"',
    "XAUTHORITY=/home/buywise-browser/.Xauthority",
):
    assert required in launch_block, f"browser environment allowlist is missing {required}"
for forbidden in (
    "MCP_HTTP_AUTH_TOKEN",
    "MCP_HTTP_TENANT_ID",
    "BROWSER_ACCESS_PASSWORD",
    "BROWSER_HANDOFF_TOKEN_SECRET",
    "BROWSER_AUTH_URL",
):
    assert forbidden not in launch_block, f"browser launch allowlist contains forbidden variable {forbidden}"
assert "launch_browser_session /usr/bin/chromium" in supervisor_source

sandbox_helper = os.stat("/usr/lib/chromium/chrome-sandbox")
assert not (sandbox_helper.st_mode & stat.S_ISUID), "unused setuid Chromium helper must not retain elevated privileges"

profile = "/home/buywise-browser/profile"
authority = "/home/buywise-browser/.Xauthority"
home_mode = stat.S_IMODE(os.stat("/home/buywise-browser").st_mode)
profile_stat = os.stat(profile)
authority_stat = os.stat(authority)
assert home_mode == 0o700
assert stat.S_IMODE(profile_stat.st_mode) == 0o700
assert profile_stat.st_uid == browser_uid
assert stat.S_IMODE(authority_stat.st_mode) == 0o600
assert authority_stat.st_uid == browser_uid
assert not any(
    any(b"apps/api/dist/index.js" in arg for arg in item[2])
    for item in all_processes
), "Worker-only container must not run Node API"
print("Isolation OK: Chromium/MCP use separate UIDs; headed CDP is live; Chromium receives only the env -i allowlist; profile and X11 cookie are private.")
PY
then
  docker logs "$CONTAINER" >&2 || true
  echo "Loopback CDP or browser process isolation check failed" >&2
  exit 1
fi

published_ports="$(docker port "$CONTAINER")"
case "$published_ports" in
  *9222*|*5900*|*6080*) echo "Private browser ports were published: $published_ports" >&2; exit 1 ;;
esac

# Start two independent 49-source compare_prices calls concurrently. The two
# client sessions must both be active before the supervised Chromium parent dies.
echo "Starting two concurrent full 49-source searches before Chromium crash..."
docker exec -i \
  -e "MCP_HTTP_AUTH_TOKEN=$MCP_TOKEN" \
  -e "MCP_HTTP_TENANT_ID=$MCP_TENANT" \
  "$CONTAINER" /opt/mcp/.venv/bin/python - <<'PY' >"$ACTIVE_SEARCH_LOG" 2>&1 &
import asyncio, json, os
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
SOURCES = "wildberries,ozon,yandex_market,avito,taobao,megamarket,lamoda,dns,citilink,aliexpress,regard,compday,bit28,mvideo,eldorado,priceru,youla,kns,nix,onlinetrade,uteka,zdravcity,eapteka,apteka,chitaigorod,petrovich,vseinstrumenti,goldapple,domlenta,baucenter,maxidom,lemanapro,vkusvill,globus,magnit,lenta,auchan,metro,pyaterochka,perekrestok,av,dixy,lavka,yandex_eda,plati,ggsel,wmcentre,funpay,playerok".split(",")
HEADERS = {
    "Authorization": "Bearer " + os.environ["MCP_HTTP_AUTH_TOKEN"],
    "X-MCP-Tenant": os.environ["MCP_HTTP_TENANT_ID"],
}
async def run_search(query):
    transport = StreamableHttpTransport("http://127.0.0.1:8000/mcp", headers=HEADERS)
    async with Client(transport, mode="auto", timeout=650) as client:
        print("ACTIVE_SEARCH_CALL_STARTED " + json.dumps({"query": query, "sources": len(SOURCES)}), flush=True)
        result = await asyncio.wait_for(client.call_tool(
            "compare_prices",
            {"query": query, "sources": SOURCES, "per_source_limit": 3},
            raise_on_error=False,
        ), timeout=640)
        payload = result.structured_content or result.data
        print("ACTIVE_SEARCH_RESULT " + json.dumps({
            "query": query,
            "is_error": result.is_error,
            "sources_queried": len(payload.get("sources_queried", [])) if isinstance(payload, dict) else 0,
        }, ensure_ascii=False), flush=True)
async def main():
    await asyncio.gather(run_search("смартфоны"), run_search("ноутбуки"))
try:
    asyncio.run(main())
except BaseException as error:
    print("ACTIVE_SEARCH_EXCEPTION " + json.dumps({
        "type": type(error).__name__, "message": str(error)[:250]
    }, ensure_ascii=False), flush=True)
PY
ACTIVE_SEARCH_PID=$!

search_smartphones_started=false
search_laptops_started=false
for attempt in $(seq 1 90); do
  if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" != "true" ]; then
    docker logs "$CONTAINER" >&2 || true
    cat "$ACTIVE_SEARCH_LOG" >&2 || true
    echo "Worker exited before both active compare_prices calls started" >&2
    exit 1
  fi
  current_logs="$(docker logs "$CONTAINER" 2>&1 || true)"
  if printf '%s\n' "$current_logs" | grep -F '"event": "compare_prices.start"' | grep -F '"query": "смартфоны"' >/dev/null; then
    search_smartphones_started=true
  fi
  if printf '%s\n' "$current_logs" | grep -F '"event": "compare_prices.start"' | grep -F '"query": "ноутбуки"' >/dev/null; then
    search_laptops_started=true
  fi
  if grep -E 'ACTIVE_SEARCH_(RESULT|EXCEPTION)' "$ACTIVE_SEARCH_LOG" >/dev/null 2>&1; then
    cat "$ACTIVE_SEARCH_LOG" >&2
    echo "One or more search calls completed or failed before the parallel crash window" >&2
    exit 1
  fi
  if [ "$search_smartphones_started" = "true" ] && [ "$search_laptops_started" = "true" ]; then break; fi
  sleep 1
done
if [ "$search_smartphones_started" != "true" ] || [ "$search_laptops_started" != "true" ]; then
  docker logs "$CONTAINER" >&2 || true
  cat "$ACTIVE_SEARCH_LOG" >&2 || true
  echo "Did not observe both concurrent compare_prices.start events" >&2
  exit 1
fi
sleep 3
if ! kill -0 "$ACTIVE_SEARCH_PID" 2>/dev/null || grep -E 'ACTIVE_SEARCH_(RESULT|EXCEPTION)' "$ACTIVE_SEARCH_LOG" >/dev/null 2>&1; then
  cat "$ACTIVE_SEARCH_LOG" >&2 || true
  echo "Both searches were not still pending at the controlled Chromium crash window" >&2
  exit 1
fi
OLD_CHROMIUM_PID="$(docker exec -i "$CONTAINER" python3 - <<'PY'
import os
targets = []
for entry in os.listdir("/proc"):
    if not entry.isdigit():
        continue
    try:
        cmd = open(f"/proc/{entry}/cmdline", "rb").read().replace(b"\0", b" ")
        if b"--remote-debugging-port=9222" in cmd and b"--type=" not in cmd:
            targets.append(int(entry))
    except OSError:
        continue
assert len(targets) == 1, f"expected one Chromium parent during active search, got {targets}"
print(targets[0])
PY
)"
if [[ ! "$OLD_CHROMIUM_PID" =~ ^[0-9]+$ ]]; then
  echo "Could not capture Chromium parent PID; refusing to run an unverified crash test" >&2
  exit 1
fi
tracked_chromium_pid="$(docker logs "$CONTAINER" 2>&1 | python3 -c '
import json, sys
pids = []
for line in sys.stdin:
    try:
        item = json.loads(line)
    except (TypeError, ValueError):
        continue
    if isinstance(item, dict) and item.get("event") == "browser.process.started" and item.get("process") == "chromium":
        pid = item.get("pid")
        if isinstance(pid, int) and pid > 0:
            pids.append(pid)
print(pids[-1] if pids else "")
')"
if [ "$OLD_CHROMIUM_PID" != "$tracked_chromium_pid" ]; then
  echo "Detected Chromium PID does not match the supervisor-owned PID: detected=$OLD_CHROMIUM_PID tracked=$tracked_chromium_pid" >&2
  exit 1
fi
echo "ACTIVE_SEARCH_CONFIRMED chromium_parent_pid=$OLD_CHROMIUM_PID"

# Controlled Chromium crash/recovery: kill only the supervised browser parent,
# require the existing supervisor to stop the unhealthy container, then start the
# same container again and prove that one fresh headed browser serves the 49-source registry.
if [ -n "$MONITOR_PID" ]; then
  kill "$MONITOR_PID" >/dev/null 2>&1 || true
  wait "$MONITOR_PID" >/dev/null 2>&1 || true
  MONITOR_PID=""
fi
echo "Injecting a controlled Chromium parent-process crash (not an OOM)..."
docker exec -i "$CONTAINER" python3 - <<'PY'
import os
import signal
targets = []
for entry in os.listdir("/proc"):
    if not entry.isdigit():
        continue
    try:
        cmd = open(f"/proc/{entry}/cmdline", "rb").read().replace(b"\0", b" ")
        if b"--remote-debugging-port=9222" in cmd and b"--type=" not in cmd:
            targets.append(int(entry))
    except OSError:
        continue
assert len(targets) == 1, f"expected exactly one supervised Chromium browser parent, found {targets}"
os.kill(targets[0], signal.SIGKILL)
print("KILLED_CHROMIUM_PARENT", targets[0])
PY

crash_stopped=false
for attempt in $(seq 1 40); do
  running="$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || echo false)"
  if [ "$running" != "true" ]; then crash_stopped=true; break; fi
  sleep 1
done
if [ "$crash_stopped" != "true" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Supervisor did not stop the Worker after the Chromium process died" >&2
  exit 1
fi
crash_exit_code="$(docker inspect -f '{{.State.ExitCode}}' "$CONTAINER")"
if [ "$crash_exit_code" = "0" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Chromium crash did not produce the expected controlled Worker failure exit" >&2
  exit 1
fi
crash_logs="$(docker logs "$CONTAINER" 2>&1)"
printf '%s\n' "$crash_logs" | grep '"event":"browser.process.exited","process":"chromium"' >/dev/null || {
  printf '%s\n' "$crash_logs" >&2
  echo "Supervisor did not identify the exited Chromium process" >&2
  exit 1
}

# The stopped Worker process tree must terminate its in-flight MCP operation.
active_search_stopped=false
for attempt in $(seq 1 20); do
  active_state="$(ps -o stat= -p "$ACTIVE_SEARCH_PID" 2>/dev/null | tr -d ' ' || true)"
  case "$active_state" in ""|Z*) active_search_stopped=true; break ;; esac
  sleep 1
done
if [ "$active_search_stopped" != "true" ]; then
  cat "$ACTIVE_SEARCH_LOG" >&2 || true
  echo "Active MCP search client remained blocked after Worker exit" >&2
  exit 1
fi
wait "$ACTIVE_SEARCH_PID" >/dev/null 2>&1 || true
ACTIVE_SEARCH_PID=""
if grep -F "ACTIVE_SEARCH_RESULT " "$ACTIVE_SEARCH_LOG" >/dev/null 2>&1; then
  cat "$ACTIVE_SEARCH_LOG" >&2 || true
  echo "Active full search unexpectedly completed after Chromium crash" >&2
  exit 1
fi
echo "ACTIVE_SEARCH_ABORTED_WITH_WORKER_EXIT; in-container MCP/browser tasks terminated with the old process tree."

echo "Restarting the same Worker container after its supervised browser exit..."
docker start "$CONTAINER" >/dev/null
recovered=false
for attempt in $(seq 1 90); do
  if curl --silent --fail "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then recovered=true; break; fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" != "true" ]; then break; fi
  sleep 2
done
if [ "$recovered" != "true" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Worker failed to recover after the supervised Chromium exit" >&2
  exit 1
fi
restart_logs="$(docker logs "$CONTAINER" 2>&1)"
printf '%s\n' "$restart_logs" | grep '"event":"browser.process.restarted"' >/dev/null || {
  printf '%s\n' "$restart_logs" >&2
  echo "Supervisor did not emit browser.process.restarted after reusing the container" >&2
  exit 1
}

docker exec -i "$CONTAINER" python3 - "$OLD_CHROMIUM_PID" <<'PY'
import json
import os
import sys
import urllib.request
with urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=5) as response:
    payload = json.load(response)
assert response.status == 200 and "Browser" in payload, payload
parents = []
for entry in os.listdir("/proc"):
    if not entry.isdigit():
        continue
    try:
        cmd = open(f"/proc/{entry}/cmdline", "rb").read().replace(b"\0", b" ")
        if b"--remote-debugging-port=9222" in cmd and b"--type=" not in cmd:
            parents.append(int(entry))
    except OSError:
        continue
assert len(parents) == 1, f"expected exactly one new headed Chromium parent, found {parents}"
assert parents[0] != int(sys.argv[1]), f"Chromium PID was not replaced: old={sys.argv[1]} new={parents}"
print("BROWSER_RECOVERED", json.dumps({"browser": payload.get("Browser"), "old_chromium_parent_pid": int(sys.argv[1]), "new_chromium_parent_pids": parents}))
PY

echo "Sampling memory/CPU after Chromium recovery..."
(
  while [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" = "true" ]; do
    docker stats --no-stream --format '{{.MemUsage}};{{.CPUPerc}}' "$CONTAINER" >> "$STATS_LOG" 2>/dev/null || break
    sleep 1
  done
) &
MONITOR_PID=$!

echo "Verifying inventory and live WB/Ozon/Yandex Market calls after browser recovery..."
docker exec -i \
  -e "MCP_HTTP_AUTH_TOKEN=$MCP_TOKEN" \
  -e "MCP_HTTP_TENANT_ID=$MCP_TENANT" \
  "$CONTAINER" /opt/mcp/.venv/bin/python - <<'PY'
import asyncio, json, os
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport

def mapping(value):
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    if isinstance(value, dict) and set(value) == {"result"}:
        value = value["result"]
    return value if isinstance(value, dict) else {}

def probe_images(urls):
    from urllib.parse import urlsplit
    from urllib.request import Request, urlopen
    probes = []
    for value in list(dict.fromkeys(urls))[:3]:
        host = urlsplit(value).hostname or "unknown"
        try:
            request = Request(value, headers={"Range":"bytes=0-0","Accept":"image/*"})
            with urlopen(request, timeout=5) as response:
                first_byte = response.read(1)
                probes.append({"host":host,"status":response.status,"content_type":response.headers.get("Content-Type",""),"first_byte_received":bool(first_byte)})
        except Exception as error:
            probes.append({"host":host,"status":getattr(error,"code",None) or "fetch_failed","error_type":type(error).__name__})
    return probes

async def main():
    headers = {
        "Authorization": "Bearer " + os.environ["MCP_HTTP_AUTH_TOKEN"],
        "X-MCP-Tenant": os.environ["MCP_HTTP_TENANT_ID"],
    }
    transport = StreamableHttpTransport("http://127.0.0.1:8000/mcp", headers=headers)
    async with Client(transport, mode="auto", timeout=650) as client:
        inventory_result = await client.call_tool("compare_sources", {})
        assert not inventory_result.is_error, inventory_result
        inventory = mapping(inventory_result.structured_content or inventory_result.data)
        registered = inventory.get("registered", [])
        searchable = inventory.get("searchable", [])
        assert len(registered) == 49 and len(searchable) == 49, (len(registered), len(searchable))
        print("POST_RESTART_INVENTORY", json.dumps({"registered":len(registered),"searchable":len(searchable),"failed":inventory.get("failed",[])}))
        sources = "wildberries,ozon,yandex_market,avito,taobao,megamarket,lamoda,dns,citilink,aliexpress,regard,compday,bit28,mvideo,eldorado,priceru,youla,kns,nix,onlinetrade,uteka,zdravcity,eapteka,apteka,chitaigorod,petrovich,vseinstrumenti,goldapple,domlenta,baucenter,maxidom,lemanapro,vkusvill,globus,magnit,lenta,auchan,metro,pyaterochka,perekrestok,av,dixy,lavka,yandex_eda,plati,ggsel,wmcentre,funpay,playerok".split(",")
        for repeat_index in (1, 2):
            result = await asyncio.wait_for(client.call_tool(
                "compare_prices",
                {"query": "смартфоны", "sources": sources, "per_source_limit": 1},
                raise_on_error=False,
            ), timeout=640)
            assert not result.is_error, (result.content[0].text if result.content else "post-restart MCP compare error")
            payload = mapping(result.structured_content or result.data)
            outcomes = payload.get("source_outcomes", [])
            queried = payload.get("sources_queried", [])
            offers = payload.get("offers", [])
            assert set(queried) == set(sources), {
                "queried_count": len(queried),
                "missing": sorted(set(sources) - set(queried)),
                "extra": sorted(set(queried) - set(sources)),
            }
            assert len(outcomes) == 49, {"source_outcomes_count": len(outcomes)}
            offers_by_source = {}
            image_offers_by_source = {}
            priced_offers_by_source = {}
            all_image_urls = []
            for offer in offers if isinstance(offers, list) else []:
                if not isinstance(offer, dict):
                    continue
                source = str(offer.get("source", "unknown"))
                offers_by_source[source] = offers_by_source.get(source, 0) + 1
                urls = []
                for key in ("image_url", "imageUrl", "image", "photo_url", "thumbnail_url", "picture"):
                    value = offer.get(key)
                    if isinstance(value, str) and value.startswith(("http://", "https://")):
                        urls.append(value)
                image_values = offer.get("images")
                if isinstance(image_values, list):
                    urls.extend(value for value in image_values if isinstance(value, str) and value.startswith(("http://", "https://")))
                urls = list(dict.fromkeys(urls))
                if urls:
                    image_offers_by_source[source] = image_offers_by_source.get(source, 0) + 1
                    all_image_urls.extend(urls)
                price = next((offer.get(key) for key in ("price_rub", "priceRub", "price", "amount") if offer.get(key) not in (None, "")), None)
                if price is not None:
                    priced_offers_by_source[source] = priced_offers_by_source.get(source, 0) + 1
            rows = []
            for outcome in outcomes:
                source = str(outcome.get("source", "unknown"))
                rows.append({
                    "source": source,
                    "status": outcome.get("status", "unknown"),
                    "offers_returned": outcome.get("offers_returned", offers_by_source.get(source, 0)),
                    "offers_with_price": priced_offers_by_source.get(source, 0),
                    "offers_with_image": image_offers_by_source.get(source, 0),
                    "elapsed_ms": outcome.get("elapsed_ms"),
                    "error_code": outcome.get("error_code"),
                    "detail": str(outcome.get("detail", ""))[:180],
                })
            for source in ("wildberries", "ozon", "yandex_market"):
                row = next((item for item in rows if item["source"] == source), None)
                assert row is not None, f"missing actual outcome for {source}"
                print("POST_RESTART_PRIORITY_SOURCE " + json.dumps({
                    "repeat_index": repeat_index, **row
                }, ensure_ascii=False), flush=True)
            print("POST_RESTART_SEARCH_SUMMARY " + json.dumps({
                "repeat_index": repeat_index,
                "query": "смартфоны",
                "requested_sources": 49,
                "queried_sources": len(queried),
                "source_outcomes": len(outcomes),
                "offers": len(offers),
                "complete": payload.get("complete"),
                "image_url_count": len(set(all_image_urls)),
                "image_probes": probe_images(all_image_urls),
                "status_counts": {
                    status: sum(1 for row in rows if row["status"] == status)
                    for status in sorted({str(row["status"]) for row in rows})
                },
            }, ensure_ascii=False), flush=True)
            print("POST_RESTART_SOURCE_OUTCOMES " + json.dumps({
                "repeat_index": repeat_index, "rows": rows
            }, ensure_ascii=False), flush=True)
        
asyncio.run(main())
PY

echo "Post-recovery cgroup memory and OOM counters after two full searches:"
docker exec "$CONTAINER" sh -c '
  for file in /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.max; do
    if [ -r "$file" ]; then printf "%s=" "$file"; cat "$file"; fi
  done
  if [ -r /sys/fs/cgroup/memory.events ]; then
    cat /sys/fs/cgroup/memory.events
  fi
'
echo "Post-recovery Docker state: $(docker inspect -f '{{.State.OOMKilled}};{{.State.ExitCode}};{{.RestartCount}};{{.State.Running}}' "$CONTAINER")"
oom_killed="$(docker inspect -f '{{.State.OOMKilled}}' "$CONTAINER")"
if [ "$oom_killed" != "false" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Browser Worker container was OOM-killed" >&2
  exit 1
fi
docker stats --no-stream --format 'BUYWISE Browser Worker memory: {{.MemUsage}}; CPU: {{.CPUPerc}}' "$CONTAINER"
# Prove the supervisor handles SIGTERM cleanly; do not rely on force removal.
if [ -n "${MONITOR_PID:-}" ]; then
  kill "$MONITOR_PID" >/dev/null 2>&1 || true
  wait "$MONITOR_PID" >/dev/null 2>&1 || true
  MONITOR_PID=""
fi
docker stop --time 20 "$CONTAINER" >/dev/null 2>&1 || true
exit_code="$(docker inspect -f '{{.State.ExitCode}}' "$CONTAINER")"
oom_after_stop="$(docker inspect -f '{{.State.OOMKilled}}' "$CONTAINER")"
if [ "$exit_code" != "0" ] || [ "$oom_after_stop" != "false" ]; then
  docker logs "$CONTAINER" >&2 || true
  echo "Container did not stop cleanly: exit_code=$exit_code oom_killed=$oom_after_stop" >&2
  exit 1
fi

echo "Protected noVNC, Xvfb/x11vnc/websockify, CDP, MCP live search and graceful shutdown checks passed under ${SMOKE_MEMORY_LIMIT} / ${SMOKE_CPU_LIMIT} CPU."
