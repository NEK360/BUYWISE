#!/usr/bin/env bash
set -euo pipefail
TICKET_PUBLIC_KEY_B64="$(openssl genpkey -algorithm ed25519 -outform DER | openssl pkey -pubout -inform DER -outform DER | base64 -w0)"

IMAGE="buywise-browser-worker-only-benchmark"
MCP_TOKEN="buywise-ci-worker-benchmark-token"
MCP_TENANT="buywise-ci-worker-benchmark-tenant"
MOCK_BROWSER_TICKET="buywise-ci-worker-benchmark-ticket"
AUTH_PORT="13002"
QUERY="смартфоны"
SOURCES="wildberries,ozon,yandex_market,avito,lamoda,dns,mvideo,eldorado"
LOG_DIR="/tmp/buywise-browser-worker-only-benchmark"
mkdir -p "$LOG_DIR"
AUTH_PID=""
MONITOR_PID=""
FAILED=0

cleanup() {
  if [ -n "$MONITOR_PID" ]; then
    kill "$MONITOR_PID" >/dev/null 2>&1 || true
    wait "$MONITOR_PID" >/dev/null 2>&1 || true
  fi
  if [ -n "$AUTH_PID" ]; then
    kill "$AUTH_PID" >/dev/null 2>&1 || true
    wait "$AUTH_PID" >/dev/null 2>&1 || true
  fi
  docker rm -f buywise-worker-only-benchmark-4 buywise-worker-only-benchmark-6 buywise-worker-only-benchmark-8 >/dev/null 2>&1 || true
  docker image rm "$IMAGE" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# Browser Worker-only mode still validates browser tickets against the API.
# Mock only that verification endpoint on the CI host.
python3 - "$MOCK_BROWSER_TICKET" "$AUTH_PORT" <<'PY' >/tmp/buywise-worker-benchmark-auth.log 2>&1 &
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlsplit
import sys
ticket, port = sys.argv[1], int(sys.argv[2])
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/healthz":
            self.send_response(200); self.end_headers(); return
        bearer = self.headers.get("Authorization", "")
        original = self.headers.get("X-Original-URI", "")
        query = parse_qs(urlsplit(original).query)
        allowed = bearer == f"Bearer {ticket}" or query.get("ticket", [None])[0] == ticket
        self.send_response(204 if allowed else 401)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
    def log_message(self, *_args): pass
HTTPServer(("0.0.0.0", port), Handler).serve_forever()
PY
AUTH_PID=$!
for attempt in $(seq 1 30); do
  if curl --silent --fail "http://127.0.0.1:$AUTH_PORT/healthz" >/dev/null 2>&1; then break; fi
  sleep 0.1
done

docker build -f Dockerfile.backend -t "$IMAGE" .

for limit in 4 6 8; do
  name="buywise-worker-only-benchmark-$limit"
  port="$((12200 + limit))"
  log="$LOG_DIR/concurrency-$limit.log"
  stats_log="$LOG_DIR/stats-$limit.log"
  : > "$stats_log"
  echo "START Worker-only profile concurrency=$limit RAM=2GiB CPU=1.0" | tee "$log"

  docker run -d \
    --name "$name" \
    --add-host=host.docker.internal:host-gateway \
    --memory=2g --memory-swap=2g --cpus=1.0 \
    -p "127.0.0.1:$port:10000" \
    -e "PORT=10000" \
    -e "MCP_HTTP_AUTH_TOKEN=$MCP_TOKEN" \
    -e "MCP_HTTP_TENANT_ID=$MCP_TENANT" \
    -e "TRUST_PROXY=true" \
    -e "WEB_ORIGINS=https://benchmark.invalid" \
    -e "BROWSER_ENABLED=true" \
    -e "BROWSER_WORKER_ONLY=true" \
    -e "BROWSER_TICKET_PUBLIC_KEY_B64=$TICKET_PUBLIC_KEY_B64" \
    -e "BROWSER_TICKET_AUDIENCE=https://benchmark.invalid" \
    -e "CHROME_RENDERER_PROCESS_LIMIT=1" \
    -e "BUYWISE_MAX_CONCURRENT_SOURCES=$limit" \
    -e "MARKETPLACE_SOURCES=wildberries,ozon,yandex_market,avito,taobao,megamarket,lamoda,dns,citilink,aliexpress,regard,compday,bit28,mvideo,eldorado,priceru,youla,kns,nix,onlinetrade,uteka,zdravcity,eapteka,apteka,chitaigorod,petrovich,vseinstrumenti,goldapple,domlenta,baucenter,maxidom,lemanapro,vkusvill,globus,magnit,lenta,auchan,metro,pyaterochka,perekrestok,av,dixy,lavka,yandex_eda,plati,ggsel,wmcentre,funpay,playerok" \
    "$IMAGE" >/dev/null

  ready=false
  for attempt in $(seq 1 180); do
    if curl --silent --fail "http://127.0.0.1:$port/healthz" >/dev/null; then ready=true; break; fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" != "true" ]; then break; fi
    sleep 2
  done
  if [ "$ready" != "true" ]; then
    docker logs "$name" >> "$log" 2>&1 || true
    echo "FAIL worker did not become ready" | tee -a "$log"
    FAILED=1
    docker rm -f "$name" >/dev/null 2>&1 || true
    continue
  fi

  docker exec "$name" python3 -c 'import json,urllib.request; print("CDP_READY", json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/version",timeout=5)).get("Browser","unknown"))' | tee -a "$log"
  docker stats --no-stream --format 'DOCKER_IDLE {{.MemUsage}} CPU={{.CPUPerc}}' "$name" | tee -a "$log"
  (
    while [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" = "true" ]; do
      docker stats --no-stream --format '{{.MemUsage}};{{.CPUPerc}}' "$name" >> "$stats_log" 2>/dev/null || break
      sleep 1
    done
  ) &
  MONITOR_PID=$!

  if ! docker exec -i \
    -e "MCP_HTTP_AUTH_TOKEN=$MCP_TOKEN" \
    -e "MCP_HTTP_TENANT_ID=$MCP_TENANT" \
    -e "BENCHMARK_CONCURRENCY=$limit" \
    -e "BENCHMARK_QUERY=$QUERY" \
    -e "BENCHMARK_SOURCES=$SOURCES" \
    "$name" /opt/mcp/.venv/bin/python - <<'PY' | tee -a "$log"
import asyncio, json, os, time
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
def mapping(value):
    if hasattr(value, "model_dump"): value = value.model_dump(mode="json")
    return value if isinstance(value, dict) else {}
async def main():
    sources = os.environ["BENCHMARK_SOURCES"].split(",")
    headers = {"Authorization":"Bearer "+os.environ["MCP_HTTP_AUTH_TOKEN"],"X-MCP-Tenant":os.environ["MCP_HTTP_TENANT_ID"]}
    transport = StreamableHttpTransport("http://127.0.0.1:8000/mcp", headers=headers)
    start = time.perf_counter()
    out = {"profile":"BROWSER_WORKER_ONLY","concurrency":int(os.environ["BENCHMARK_CONCURRENCY"]),"sources_requested":sources}
    try:
        async with Client(transport,mode="auto",timeout=240) as client:
            tools = {t.name for t in await client.list_tools()}
            assert {"compare_prices","compare_sources"} <= tools
            inventory = await client.call_tool("compare_sources",{})
            assert not inventory.is_error
            payload_inventory = mapping(inventory.structured_content or inventory.data)
            assert len(payload_inventory.get("searchable",[])) == 49
            result = await asyncio.wait_for(client.call_tool("compare_prices",{"query":os.environ["BENCHMARK_QUERY"],"sources":sources,"per_source_limit":1},raise_on_error=False),timeout=210)
        out["duration_ms"] = round((time.perf_counter()-start)*1000)
        if result.is_error:
            out.update(status="tool_error",error=str(result.content[0].text if result.content else "unknown")[:400])
        else:
            payload = mapping(result.structured_content or result.data)
            outcomes = [mapping(x) for x in payload.get("source_outcomes",[])]
            out.update(status="ok",searchable_sources=49,sources_queried=payload.get("sources_queried",[]),complete=payload.get("complete",False),offers=len(payload.get("offers",[])),outcomes=outcomes,error_count=sum(x.get("status")!="ok" for x in outcomes),timeout_count=sum(x.get("status")=="timeout" for x in outcomes))
    except asyncio.TimeoutError:
        out.update(status="client_timeout",duration_ms=round((time.perf_counter()-start)*1000))
    except Exception as exc:
        out.update(status="client_error",error=f"{type(exc).__name__}: {str(exc)[:300]}",duration_ms=round((time.perf_counter()-start)*1000))
    print("WORKER_ONLY_SEARCH_RESULT "+json.dumps(out,ensure_ascii=False))
asyncio.run(main())
PY
  then
    echo "FAIL MCP execution failed" | tee -a "$log"
    FAILED=1
  fi

  kill "$MONITOR_PID" >/dev/null 2>&1 || true
  wait "$MONITOR_PID" >/dev/null 2>&1 || true
  MONITOR_PID=""
  python3 - "$stats_log" <<'PY' | tee -a "$log"
import re, sys
scale = {"B":1,"KiB":1024,"MiB":1024**2,"GiB":1024**3}
mem, cpu = [], []
for line in open(sys.argv[1], encoding="utf-8"):
    m = re.search(r"([0-9.]+)\s*(B|KiB|MiB|GiB)\s*/", line)
    c = re.search(r"([0-9.]+)%", line)
    if m: mem.append(float(m.group(1))*scale[m.group(2)])
    if c: cpu.append(float(c.group(1)))
print("DOCKER_STATS_SUMMARY samples={} ram_peak_mib={} cpu_avg_pct={} cpu_peak_pct={}".format(
    len(mem), round(max(mem)/1024**2,1) if mem else "unavailable",
    round(sum(cpu)/len(cpu),2) if cpu else "unavailable",
    round(max(cpu),2) if cpu else "unavailable"))
PY
  docker exec "$name" sh -c 'echo "CGROUP current=$(cat /sys/fs/cgroup/memory.current) peak=$(cat /sys/fs/cgroup/memory.peak) limit=$(cat /sys/fs/cgroup/memory.max)"; grep "^oom_kill " /sys/fs/cgroup/memory.events || true' | tee -a "$log"
  state="$(docker inspect -f '{{.State.OOMKilled}};{{.RestartCount}};{{.State.Running}}' "$name")"
  echo "STATE_BEFORE_STOP $state" | tee -a "$log"
  docker stop --time 20 "$name" >/dev/null
  final="$(docker inspect -f '{{.State.OOMKilled}};{{.State.ExitCode}};{{.RestartCount}}' "$name")"
  echo "STATE_AFTER_STOP $final" | tee -a "$log"
  if [ "$state" != "false;0;true" ] || [ "$final" != "false;0;0" ]; then FAILED=1; fi
  if ! grep -q '"status": "ok"' "$log"; then FAILED=1; fi
  docker logs "$name" > "$LOG_DIR/container-$limit.log" 2>&1 || true
  docker rm "$name" >/dev/null
done

echo "Worker-only benchmark artifacts: $LOG_DIR"
if [ "$FAILED" != "0" ]; then
  echo "Worker-only 4/6/8 matrix had an OOM, timeout, tool or shutdown failure" >&2
  exit 1
fi
echo "All Worker-only concurrency 4/6/8 runs passed without OOM or unexpected exit."
