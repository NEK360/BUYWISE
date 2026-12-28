#!/usr/bin/env bash
set -euo pipefail

IMAGE="buywise-browser-runtime-benchmark"
PASSWORD="buywise-ci-benchmark-browser-only"
MCP_TOKEN="buywise-ci-benchmark-token"
MCP_TENANT="buywise-ci-benchmark-tenant"
QUERY="iPhone 16 128GB"
SOURCES="yandex_market,regard,compday,bit28,mvideo,eldorado,priceru,kns"
LOG_DIR="${RUNNER_TEMP:-/tmp}/buywise-browser-benchmark"
mkdir -p "$LOG_DIR"
CONTAINER=""
MONITOR_PID=""
FAILED=0

cleanup() {
  if [ -n "${MONITOR_PID:-}" ]; then
    kill "$MONITOR_PID" >/dev/null 2>&1 || true
    wait "$MONITOR_PID" >/dev/null 2>&1 || true
  fi
  if [ -n "${CONTAINER:-}" ]; then docker rm -f "$CONTAINER" >/dev/null 2>&1 || true; fi
  docker image rm "$IMAGE" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker build -f Dockerfile.backend -t "$IMAGE" .

for limit in 4 6 8; do
  CONTAINER="buywise-browser-benchmark-${limit}"
  PORT="$((12100 + limit))"
  STATS_LOG="$LOG_DIR/stats-${limit}.log"
  SEARCH_LOG="$LOG_DIR/search-${limit}.json"
  SEARCH_ERR="$LOG_DIR/search-${limit}.stderr"
  RUNTIME_LOG="$LOG_DIR/runtime-${limit}.log"
  : > "$STATS_LOG"; : > "$SEARCH_LOG"; : > "$SEARCH_ERR"; : > "$RUNTIME_LOG"

  echo "Starting concurrency=${limit}; fixed resources: RAM=1GiB, CPU=0.5 vCPU"
  docker run -d \
    --name "$CONTAINER" --memory=1g --memory-swap=1g --cpus=0.5 \
    -p "127.0.0.1:${PORT}:10000" \
    -e "PORT=10000" \
    -e "MCP_HTTP_AUTH_TOKEN=${MCP_TOKEN}" \
    -e "MCP_HTTP_TENANT_ID=${MCP_TENANT}" \
    -e "TRUST_PROXY=true" \
    -e "WEB_ORIGINS=https://benchmark.invalid" \
    -e "BROWSER_ENABLED=true" \
    -e "BROWSER_ACCESS_PASSWORD=${PASSWORD}" \
    -e "BUYWISE_MAX_CONCURRENT_SOURCES=${limit}" \
    "$IMAGE" >/dev/null

  ready=false
  for attempt in $(seq 1 180); do
    if curl --silent --fail "http://127.0.0.1:${PORT}/healthz" >/dev/null; then ready=true; break; fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" != "true" ]; then
      docker logs "$CONTAINER" > "$RUNTIME_LOG" 2>&1 || true
      FAILED=1
      break
    fi
    sleep 2
  done
  if [ "$ready" != "true" ]; then
    docker inspect "$CONTAINER" >> "$RUNTIME_LOG" 2>&1 || true
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
    CONTAINER=""
    continue
  fi

  idle_stats="$(docker stats --no-stream --format '{{.MemUsage}};{{.CPUPerc}}' "$CONTAINER")"
  echo "IDLE_STATS concurrency=${limit} ${idle_stats}" | tee -a "$RUNTIME_LOG"
  (
    while [ "$(docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null || true)" = "true" ]; do
      docker stats --no-stream --format '{{.MemUsage}};{{.CPUPerc}}' "$CONTAINER" >> "$STATS_LOG" 2>/dev/null || break
      sleep 1
    done
  ) &
  MONITOR_PID=$!

  if ! docker exec -i \
    -e "MCP_HTTP_AUTH_TOKEN=${MCP_TOKEN}" \
    -e "MCP_HTTP_TENANT_ID=${MCP_TENANT}" \
    -e "BENCHMARK_CONCURRENCY=${limit}" \
    -e "BENCHMARK_QUERY=${QUERY}" \
    -e "BENCHMARK_SOURCES=${SOURCES}" \
    "$CONTAINER" /opt/mcp/.venv/bin/python - <<'PY' > "$SEARCH_LOG" 2> "$SEARCH_ERR"
import asyncio, json, os, time
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport

def mapping(value):
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    return value if isinstance(value, dict) else {}

async def main():
    sources = [x for x in os.environ["BENCHMARK_SOURCES"].split(",") if x]
    headers = {
        "Authorization": "Bearer " + os.environ["MCP_HTTP_AUTH_TOKEN"],
        "X-MCP-Tenant": os.environ["MCP_HTTP_TENANT_ID"],
    }
    transport = StreamableHttpTransport("http://127.0.0.1:8000/mcp", headers=headers)
    start = time.perf_counter()
    out = {
        "concurrency": int(os.environ["BENCHMARK_CONCURRENCY"]),
        "query": os.environ["BENCHMARK_QUERY"],
        "sources_requested": sources,
    }
    try:
        async with Client(transport, mode="auto", timeout=210) as client:
            tools = {item.name for item in await client.list_tools()}
            if "compare_prices" not in tools:
                raise RuntimeError("compare_prices missing from MCP tool list")
            result = await asyncio.wait_for(
                client.call_tool(
                    "compare_prices",
                    {"query": out["query"], "sources": sources, "per_source_limit": 1},
                    raise_on_error=False,
                ),
                timeout=180,
            )
        out["duration_ms"] = round((time.perf_counter() - start) * 1000)
        if result.is_error:
            out.update(status="tool_error", error=str(result.content[0].text if result.content else "unknown")[:400])
        else:
            payload = mapping(result.structured_content or result.data)
            outcomes = [mapping(x) for x in payload.get("source_outcomes", [])]
            out.update(
                status="ok",
                sources_queried=payload.get("sources_queried", []),
                sources_ok=payload.get("sources_ok", []),
                complete=payload.get("complete", False),
                total_offers=payload.get("total_offers", 0),
                visible_offers=len(payload.get("offers", [])),
                outcomes=outcomes,
                error_count=sum(1 for x in outcomes if x.get("status") != "ok"),
                timeout_count=sum(1 for x in outcomes if x.get("status") == "timeout"),
            )
    except asyncio.TimeoutError:
        out.update(status="client_timeout", duration_ms=round((time.perf_counter() - start) * 1000))
    except Exception as exc:
        out.update(status="client_error", duration_ms=round((time.perf_counter() - start) * 1000), error=f"{type(exc).__name__}: {str(exc)[:300]}")
    print(json.dumps(out, ensure_ascii=False))

asyncio.run(main())
PY
  then
    echo "{\"concurrency\":${limit},\"status\":\"docker_exec_failed\"}" > "$SEARCH_LOG"
  fi

  echo "SEARCH_RESULT concurrency=${limit}:"
  cat "$SEARCH_LOG"
  cat "$SEARCH_ERR" >> "$RUNTIME_LOG" 2>/dev/null || true
  docker exec "$CONTAINER" sh -c '
    echo "cgroup_current=$(cat /sys/fs/cgroup/memory.current 2>/dev/null || echo unavailable)"
    echo "cgroup_peak=$(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo unavailable)"
    echo "cgroup_limit=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo unavailable)"
    if [ -r /sys/fs/cgroup/memory.events ]; then grep "^oom_kill " /sys/fs/cgroup/memory.events || true; fi
    echo "process_count=$(find /proc -mindepth 1 -maxdepth 1 -type d 2>/dev/null | wc -l)"
  ' >> "$RUNTIME_LOG" 2>&1 || true

  kill "$MONITOR_PID" >/dev/null 2>&1 || true
  wait "$MONITOR_PID" >/dev/null 2>&1 || true
  MONITOR_PID=""
  state="$(docker inspect -f '{{.State.OOMKilled}};{{.RestartCount}};{{.State.Running}}' "$CONTAINER" 2>/dev/null || echo 'unknown;unknown;false')"
  echo "CONTAINER_STATE_BEFORE_STOP concurrency=${limit} ${state}" | tee -a "$RUNTIME_LOG"
  docker stop --time 20 "$CONTAINER" >/dev/null 2>&1 || true
  final_state="$(docker inspect -f '{{.State.OOMKilled}};{{.State.ExitCode}};{{.RestartCount}}' "$CONTAINER" 2>/dev/null || echo 'unknown;unknown;unknown')"
  echo "CONTAINER_STATE_AFTER_STOP concurrency=${limit} ${final_state}" | tee -a "$RUNTIME_LOG"

  python3 - "$limit" "$idle_stats" "$STATS_LOG" "$SEARCH_LOG" "$final_state" "$RUNTIME_LOG" <<'PY'
import json, re, sys
limit, idle_text, stats_path, search_path, state, runtime_path = sys.argv[1:]
scale = {"B": 1, "KiB": 1024, "MiB": 1024**2, "GiB": 1024**3}
def parse(text):
    mem = re.search(r"([0-9.]+)\s*(B|KiB|MiB|GiB)\s*/", text)
    cpu = re.search(r"([0-9.]+)%", text)
    return (float(mem.group(1))*scale[mem.group(2)] if mem else None, float(cpu.group(1)) if cpu else None)
idle_ram, _ = parse(idle_text)
samples = [parse(line) for line in open(stats_path, encoding="utf-8")]
samples = [(ram, cpu) for ram, cpu in samples if ram is not None]
try:
    search = json.load(open(search_path, encoding="utf-8"))
except Exception:
    search = {"status": "unreadable"}
ram = [item[0] for item in samples]
cpu = [item[1] for item in samples if item[1] is not None]
runtime_text = open(runtime_path, encoding="utf-8").read()
peak_match = re.search(r"cgroup_peak=([0-9]+)", runtime_text)
cgroup_peak_mib = round(int(peak_match.group(1)) / 1024**2, 1) if peak_match else None
oom, exit_code, restarts = state.split(";")
summary = {
    "concurrency": int(limit),
    "resources": {"ram_limit_mib": 1024, "cpu_limit_vcpu": 0.5},
    "ram_idle_mib": round(idle_ram/1024**2, 1) if idle_ram is not None else None,
    "ram_peak_sampled_mib": round(max(ram)/1024**2, 1) if ram else None,
    "ram_peak_cgroup_mib": cgroup_peak_mib,
    "cpu_avg_sampled_pct": round(sum(cpu)/len(cpu), 2) if cpu else None,
    "cpu_peak_sampled_pct": round(max(cpu), 2) if cpu else None,
    "stats_samples": len(samples),
    "search": search,
    "oom_killed": oom == "true",
    "exit_code": exit_code,
    "restart_count": restarts,
}
print("BENCHMARK_VARIANT_RESULT " + json.dumps(summary, ensure_ascii=False))
PY

  state_oom="${state%%;*}"
  state_rest="${state#*;}"
  state_restarts="${state_rest%%;*}"
  state_running="${state_rest#*;}"
  final_oom="${final_state%%;*}"
  final_rest="${final_state#*;}"
  final_exit="${final_rest%%;*}"
  final_restarts="${final_rest#*;}"
  if [ "$state_oom" != "false" ] || [ "$state_running" != "true" ] || [ "$final_oom" != "false" ] || [ "$final_exit" != "0" ] || [ "$final_restarts" != "0" ]; then FAILED=1; fi
  docker logs "$CONTAINER" > "$RUNTIME_LOG.container.log" 2>&1 || true
  docker rm "$CONTAINER" >/dev/null 2>&1 || true
  CONTAINER=""
done

echo "Benchmark logs saved to $LOG_DIR"
if [ "$FAILED" != "0" ]; then
  echo "At least one 1 GiB / 0.5 vCPU variant OOMed or exited unexpectedly." >&2
  exit 1
fi
echo "All 4/6/8 benchmark containers finished without OOM or unexpected exit."
