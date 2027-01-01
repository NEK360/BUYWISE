#!/usr/bin/env bash
set -euo pipefail
TICKET_PUBLIC_KEY_B64="$(openssl genpkey -algorithm ed25519 -outform DER | openssl pkey -pubout -inform DER -outform DER | base64 -w0)"

BASE_DIR="${1:?usage: $0 BASE_DIR OPTIMIZED_DIR}"
OPT_DIR="${2:?usage: $0 BASE_DIR OPTIMIZED_DIR}"
BASE_SHA="$(git -C "$BASE_DIR" rev-parse HEAD)"
OPT_SHA="$(git -C "$OPT_DIR" rev-parse HEAD)"
DIAG_SCRIPT="${HARNESS_DIR:-$OPT_DIR}/scripts/browser_worker_benchmark_diagnostics.py"
STATUS_SCRIPT="${HARNESS_DIR:-$OPT_DIR}/scripts/browser_worker_benchmark_status.py"
RUN_TAG="${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}"
BASE_IMAGE="buywise-ram-baseline:$RUN_TAG"
OPT_IMAGE="buywise-ram-optimized:$RUN_TAG"
LOG_DIR="${RUNNER_TEMP:-/tmp}/buywise-ram-comparison-smartphones-$RUN_TAG"
MCP_TOKEN="buywise-ci-ram-benchmark-mcp-token"
MCP_TENANT="buywise-ci-ram-benchmark-tenant"
SOURCES="wildberries,ozon,yandex_market,avito,taobao,megamarket,lamoda,dns,citilink,aliexpress,regard,compday,bit28,mvideo,eldorado,priceru,youla,kns,nix,onlinetrade,vkusvill,globus,magnit,lenta,auchan,metro,pyaterochka,perekrestok,av,dixy,lavka,yandex_eda,uteka,zdravcity,eapteka,apteka,chitaigorod,petrovich,vseinstrumenti,goldapple,domlenta,baucenter,maxidom,lemanapro,plati,ggsel,wmcentre,funpay,playerok"
QUERY="смартфоны"
SOURCE_TIMEOUT=20
# Explicit concurrency overrides passed to each Worker as BUYWISE_MAX_CONCURRENT_SOURCES.
# Native defaults are NOT used: the baseline image (f512b6e) already contains the
# optimization patch, so both images natively default to 4 (recorded below). The
# effective value is verified from each container's compare.source_concurrency_configured log event.
BASE_SOURCE_CONCURRENCY_OVERRIDE=16
OPT_SOURCE_CONCURRENCY_OVERRIDE=4
# EXPLICIT CONCURRENCY OVERRIDE COMPARISON. Both images carry the same source-concurrency
# patch (applied by Dockerfile.backend), so their native defaults are both 4. This run
# therefore compares 16 vs 4 by explicit override and is NOT a native-default comparison;
# it must not be cited as evidence of stock-version memory differences.
BENCHMARK_MODE="${BENCHMARK_MODE:-explicit_override}"
# PREFLIGHT_ONLY=true: start both pinned images, probe the live MCP process, verify runtime
# concurrency and event, shut down cleanly. No 49-source workload and no repeats.
PREFLIGHT_ONLY="${PREFLIGHT_ONLY:-false}"
case "$PREFLIGHT_ONLY" in true|false) ;; *) echo "ERROR: PREFLIGHT_ONLY must be true or false" >&2; exit 1 ;; esac
if [ "$PREFLIGHT_ONLY" = "true" ] && [ "$BENCHMARK_MODE" != "native_default" ]; then
  echo "ERROR: PREFLIGHT_ONLY requires BENCHMARK_MODE=native_default" >&2; exit 1
fi
case "$BENCHMARK_MODE" in
  explicit_override)
    # Explicit concurrency override comparison (original experiment): 16 vs 4 forced by env.
    EXPERIMENT_KIND="explicit_concurrency_override_comparison"
    NATIVE_DEFAULT_COMPARISON=false
    BASE_OVERRIDE_DISPLAY="$BASE_SOURCE_CONCURRENCY_OVERRIDE"
    OPT_OVERRIDE_DISPLAY="$OPT_SOURCE_CONCURRENCY_OVERRIDE"
    BASE_EXPECTED_CONCURRENCY="$BASE_SOURCE_CONCURRENCY_OVERRIDE"
    OPT_EXPECTED_CONCURRENCY="$OPT_SOURCE_CONCURRENCY_OVERRIDE"
    SOURCE_CONCURRENCY_MODE="explicit_override"
    ;;
  native_default)
    # Native-default comparison: BUYWISE_MAX_CONCURRENT_SOURCES is passed to NO container.
    # Expected native defaults: baseline dc3e664 = upstream 16 (unpatched); optimized 1e192ab = patched 4.
    EXPERIMENT_KIND="native_default_comparison"
    NATIVE_DEFAULT_COMPARISON=true
    BASE_OVERRIDE_DISPLAY=none
    OPT_OVERRIDE_DISPLAY=none
    BASE_EXPECTED_CONCURRENCY=16
    OPT_EXPECTED_CONCURRENCY=4
    SOURCE_CONCURRENCY_MODE="native_default"
    ;;
  *)
    echo "ERROR: BENCHMARK_MODE must be explicit_override or native_default (got '$BENCHMARK_MODE')" >&2
    exit 2
    ;;
esac
# f512b6e requires BROWSER_AUTH_URL in browser-worker mode; it is only the proxy target of
# the old browser-auth routes (/_browser_auth, /_browser_ticket_auth). The optimized Worker
# does not read it. Benchmark-only closed loopback port: no request in this benchmark uses
# /browser/access, /_browser_auth or /_browser_ticket_auth, so it is never contacted.
BASE_BROWSER_AUTH_URL="https://127.0.0.1:9"
# Upstream ru-marketplace-mcp ea295dab natively defines 16; reported for the record only.
UPSTREAM_NATIVE_SOURCE_CONCURRENCY_REFERENCE=16
MEMORY_LIMIT=2g
CPU_LIMIT=1.0
RENDERER_LIMIT=2
# Pinned for both variants: the baseline hard-codes --renderer-process-limit=2 and the optimized
# image reads CHROME_RENDERER_PROCESS_LIMIT (default 2). The running browser value is checked per replicate.
EXPECTED_RENDERER_LIMIT=2
MONITOR_PID=""
RSS_MONITOR_PID=""
RSS_MONITOR_NAME=""
FAILED=0
FINALIZED=0
FINALIZE_RC=0

mkdir -p "$LOG_DIR"
SUMMARY_SCRIPT="${RUNNER_TEMP:-/tmp}/buywise-ram-build-summary-$$.py"
cat >"$SUMMARY_SCRIPT" <<'PY'
import csv, json, os, re, statistics, sys
root, base_sha, opt_sha = sys.argv[1:]
def env_int(name):
    # Unreadable or missing values are None (reported by the status module), never a crash.
    try:
        return int(os.environ[name])
    except (KeyError, ValueError):
        return None
NATIVE = os.environ["BENCHMARK_MODE"] == "native_default"
EXP_OVERRIDE = None if NATIVE else {"baseline": env_int("BASE_OVERRIDE"), "optimized": env_int("OPT_OVERRIDE")}
EXP_EXPECTED = {"baseline": env_int("BASE_EXPECTED"), "optimized": env_int("OPT_EXPECTED")}
NOTE_TEXT = ("No BUYWISE_MAX_CONCURRENT_SOURCES in any container. Expected native defaults: baseline dc3e664 = 16 (upstream ea295dab, unpatched), "
             "optimized 1e192ab = 4 (patched). Runtime value from an in-process probe of the live MCP environment; optimized also emits the runtime event. "
             "Historical end-to-end comparison: the two commits differ in more than concurrency.") if NATIVE else (
             "Both images natively default to 4 (baseline image already contains the optimization patch); concurrency is an explicit, log-verified override.")
EXP_NATIVE_BY_VARIANT = {"baseline": env_int("BASE_NATIVE"), "optimized": env_int("OPT_NATIVE")}
summary = {
    "requested_sources": os.environ.get("REQUESTED_SOURCES", "").split(","),
    "configured_renderer_limit": int(os.environ.get("RENDERER_LIMIT", "0") or 0),
    "expected_renderer_limit": int(os.environ.get("EXPECTED_RENDERER_LIMIT", "0") or 0),
    "docker_server_version": os.environ.get("DOCKER_SERVER_VERSION", "unknown"),
    "experiment_kind": os.environ["EXPERIMENT_KIND"],
    "native_default_comparison": NATIVE,
    "native_source_concurrency_default": EXP_NATIVE_BY_VARIANT,
    "native_source_concurrency_defaults_image": EXP_NATIVE_BY_VARIANT,
    "explicit_source_concurrency_override": EXP_OVERRIDE,
    "explicit_source_concurrency_overrides": EXP_OVERRIDE,
    "expected_source_concurrency": EXP_EXPECTED,
    "upstream_native_source_concurrency_reference": env_int("UPSTREAM_REF"),
    "baseline_browser_auth_url": {"value": os.environ["BASE_AUTH_URL"], "benchmark_only": True,
        "note": "required by the f512b6e browser-worker entrypoint; proxy target of old browser-auth routes that this benchmark never calls"},
    "auth_routes_not_exercised": ["/browser/access", "/_browser_auth", "/_browser_ticket_auth"],
    "baseline_sha": base_sha,
    "optimized_sha": opt_sha,
    "query": "смартфоны",
    "scenario": "49-source-two-sequential-searches-plus-two-parallel-mcp-searches",
    "conditions": {
        "python": "same Docker runner image; version recorded in runtime-versions.txt",
        "chromium": "same Docker runner image; version recorded in runtime-versions.txt",
        "docker_runner": "ubuntu-latest, sequential container runs",
        "memory_limit": "2g",
        "cpu_limit": 1.0,
        "renderer_limit": int(os.environ.get("RENDERER_LIMIT", "0") or 0),
        "source_concurrency_mode": "native_default" if NATIVE else "explicit_override",
        "base_source_concurrency_override": None if NATIVE else EXP_OVERRIDE["baseline"],
        "optimized_source_concurrency_override": None if NATIVE else EXP_OVERRIDE["optimized"],
        "note": NOTE_TEXT,
        "source_timeout_seconds": 20,
        "marketplace_sources": 49,
        "query": "смартфоны",
        "repetitions_per_variant": 3,
        "sequential_searches_per_replicate": 2,
        "parallel_searches_per_replicate": 2,
        "parallel_search_completion_required": 2,
        "sequence": "three baseline containers then three optimized containers; two sequential full searches followed by two independent concurrent full-source MCP searches per container",
        "parallel_mcp_requests": 2,
        "parallel_search_queries": ["смартфоны", "ноутбуки"],
        "process_rss_sampling_interval_seconds": 1,
    },
    "runtime_versions": (open(os.path.join(root, "runtime-versions.txt"), encoding="utf-8").read().splitlines()
                         if os.path.exists(os.path.join(root, "runtime-versions.txt")) else []),
    "replicates": [],
}
for variant in ("baseline", "optimized"):
    for rep in (1, 2, 3):
        prefix = os.path.join(root, f"{variant}-{rep}")
        if not os.path.exists(prefix + ".log"):
            summary["replicates"].append({"variant":variant,"replicate":rep,"parse_error":"missing replicate log"})
            continue
        log = open(prefix + ".log", encoding="utf-8").read()
        match = re.search(r"^BUYWISE_RAM_RESULT (.+)$", log, re.M)
        if not match:
            summary["replicates"].append({"variant":variant,"replicate":rep,"parse_error":"missing result marker"})
            continue
        try:
            record = json.loads(match.group(1))
        except ValueError:
            summary["replicates"].append({"variant":variant,"replicate":rep,"parse_error":"invalid result JSON"})
            continue
        if not isinstance(record, dict):
            summary["replicates"].append({"variant":variant,"replicate":rep,"parse_error":"result is not an object"})
            continue
        record.update(variant=variant, replicate=rep)
        # Source outcomes by the status the marketplace/worker returned (ok, no_offers, blocked,
        # captcha, waf, http_403, timeout, parse_error, error, ...). Recorded as-is, never remapped.
        status_counts = {}
        for label, block in (record.get("results") or {}).items():
            if isinstance(block, dict) and isinstance(block.get("source_outcomes"), list):
                tally = {}
                for item in block["source_outcomes"]:
                    key = str(item.get("status", "unknown")) if isinstance(item, dict) else "unknown"
                    tally[key] = tally.get(key, 0) + 1
                status_counts[label] = tally
        record["source_status_counts_by_search"] = status_counts
        if NATIVE:
            verdict_path = os.path.join(root, f"{variant}-{rep}-runtime-verification.json")
            verdict = None
            if os.path.exists(verdict_path):
                try:
                    verdict = json.load(open(verdict_path, encoding="utf-8"))
                except ValueError:
                    verdict = {"ok": False, "error_codes": ["verdict_corrupt"]}
            record["runtime_concurrency_verification"] = verdict
            record["observed_runtime_source_concurrency"] = ((verdict.get("runtime_concurrency") or {}).get("observed")) if isinstance(verdict, dict) else None
            record["explicit_source_concurrency_override"] = None
        else:
            effective = re.search(r"EFFECTIVE_SOURCE_CONCURRENCY mode=\S+ effective=(\d+) override=(\d+)", log)
            record["observed_runtime_source_concurrency"] = int(effective.group(1)) if effective else None
            record["explicit_source_concurrency_override"] = int(effective.group(2)) if effective else None
        env_names_path = os.path.join(root, f"{variant}-{rep}-container-env-names.txt")
        env_names = open(env_names_path, encoding="utf-8").read().split() if os.path.exists(env_names_path) else None
        record["container_env_has_concurrency_override"] = None if env_names is None else ("BUYWISE_MAX_CONCURRENT_SOURCES" in env_names)
        record["native_source_concurrency_default"] = EXP_NATIVE_BY_VARIANT[variant]
        # Marketplace outcomes for WB and Ozon, per search: status, error code, elapsed time. Never remapped.
        record["marketplace_outcomes"] = {
            label: {
                src: next(({"status": it.get("status"), "error_code": it.get("error_code"), "elapsed_ms": it.get("elapsed_ms")}
                           for it in block["source_outcomes"] if isinstance(it, dict) and it.get("source") == src), None)
                for src in ("wildberries", "ozon")
            }
            for label, block in (record.get("results") or {}).items()
            if isinstance(block, dict) and isinstance(block.get("source_outcomes"), list)
        }
        startup = re.search(r"CONTAINER_STARTUP_MS (\d+)", log)
        record["startup_ms"] = int(startup.group(1)) if startup else None
        rss = re.search(r"FINAL_PROCESS_RSS (\{.+\})", log)
        try:
            record["final_process_rss"] = json.loads(rss.group(1)) if rss else None
        except ValueError:
            record["final_process_rss"] = None
        cgroup = re.search(r"FINAL_CGROUP current=(\d+) peak=(\d+) limit=(\d+)", log)
        record["final_cgroup"] = {
            "memory_current_bytes":int(cgroup.group(1)),
            "memory_peak_bytes":int(cgroup.group(2)),
            "memory_limit_bytes":int(cgroup.group(3)),
        } if cgroup else None
        state = re.search(r"CONTAINER_STATE_AFTER_STOP ([^\n]+)", log)
        record["container_state_after_stop"] = state.group(1) if state else None
        state_before = next((line.split(" ", 1)[1].strip() for line in log.splitlines() if line.startswith("CONTAINER_STATE_BEFORE_STOP ")), None)
        record["container_state_before_stop"] = state_before

        samples=[]
        stats_path=prefix+"-stats.csv"
        sampling_rows=0
        sampling_unreadable=0
        if os.path.exists(stats_path):
            for row in csv.reader(open(stats_path,encoding="utf-8"),delimiter=";"):
                if not row: continue
                sampling_rows += 1
                if len(row) != 3:
                    sampling_unreadable += 1
                    continue
                try: samples.append((float(row[0]),int(row[1]),float(row[2].rstrip("%"))))
                except ValueError: sampling_unreadable += 1
        record["cgroup_sampling"] = {"file_present": os.path.exists(stats_path), "rows": sampling_rows, "unreadable": sampling_unreadable}
        record["variant_sha"] = base_sha if variant == "baseline" else opt_sha
        renderer_path = prefix + "-renderer-limit.txt"
        renderer_lines = {}
        if os.path.exists(renderer_path):
            for line in open(renderer_path, encoding="utf-8").read().splitlines():
                key, sep, value = line.partition("=")
                if sep:
                    renderer_lines[key.strip()] = value.strip()
        # configured = what the harness asked for; observed = read from the running browser command line.
        configured_text = renderer_lines.get("configured", "")
        observed_text = renderer_lines.get("effective", "")
        record["configured_renderer_process_limit"] = int(configured_text) if configured_text.isdigit() else None
        record["observed_renderer_process_limit"] = int(observed_text) if observed_text.isdigit() else None
        config_path = prefix + "-runtime-config.txt"
        config_text = open(config_path, encoding="utf-8").read().strip() if os.path.exists(config_path) else ""
        parts = config_text.split(";")
        record["runtime_config"] = {"docker_server_version": os.environ.get("DOCKER_SERVER_VERSION", "unknown")}
        if len(parts) == 4 and all(x.lstrip("-").isdigit() for x in parts[:3]):
            record["runtime_config"].update({"memory_limit_bytes": int(parts[0]), "memory_swap_bytes": int(parts[1]),
                                             "nano_cpus": int(parts[2]), "image_id": parts[3]})
        timeline=record.get("timeline",{})
        def stage_stats(start,end):
            part=[x for x in samples if (start is None or x[0]>=start) and (end is None or x[0]<=end)]
            return {
                "samples":len(part),
                "sum_cgroup_current_bytes":sum(x[1] for x in part),
                "average_cgroup_current_mib":round(statistics.mean(x[1] for x in part)/1024**2,1) if part else None,
                "peak_cgroup_current_mib":round(max(x[1] for x in part)/1024**2,1) if part else None,
                "cpu_average_percent":round(statistics.mean(x[2] for x in part),2) if part else None,
                "cpu_peak_percent":round(max(x[2] for x in part),2) if part else None,
            }
        record["stage_samples"]={
            "cold_start":stage_stats(samples[0][0] if samples else None,timeline.get("cold_end_ts")),
            "first_full_search":stage_stats(timeline.get("first_full_search_started_ts"),timeline.get("first_full_search_finished_ts")),
            "repeat_full_search":stage_stats(timeline.get("repeat_full_search_started_ts"),timeline.get("repeat_full_search_finished_ts")),
            "parallel_search":stage_stats(timeline.get("parallel_search_started_ts"),timeline.get("parallel_search_finished_ts")),
        }
        rss_phases = {
            "cold_metrics": record.get("results", {}).get("cold_metrics", {}),
            "first_full_search": record.get("results", {}).get("first_full_search", {}).get("metrics", {}),
            "repeat_full_search": record.get("results", {}).get("repeat_full_search", {}).get("metrics", {}),
            "parallel_search": record.get("results", {}).get("parallel_search_metrics", {}),
        }
        rss_missing = {}
        for phase, metrics in rss_phases.items():
            missing = [key for key in ("python_rss_bytes", "chromium_rss_bytes") if metrics.get(key, 0) <= 0]
            if phase != "cold_metrics" and metrics.get("renderer_rss_bytes", 0) <= 0:
                missing.append("renderer_rss_bytes")
            if missing:
                rss_missing[phase] = missing
        rss_samples = []
        rss_path = prefix + "-process-rss.jsonl"
        if os.path.exists(rss_path):
            for line in open(rss_path, encoding="utf-8"):
                try:
                    row = json.loads(line)
                    if isinstance(row, dict):
                        rss_samples.append(row)
                except (TypeError, ValueError):
                    continue
        record["process_rss_time_series"] = {
            "sample_count": len(rss_samples),
            "sampling_interval_seconds": 1,
            "python_rss_peak_bytes": max((row.get("python_rss_bytes", 0) for row in rss_samples), default=None),
            "chromium_rss_peak_bytes": max((row.get("chromium_rss_bytes", 0) for row in rss_samples), default=None),
            "renderer_rss_peak_bytes": max((row.get("renderer_rss_bytes", 0) for row in rss_samples), default=None),
            "python_chromium_rss_sum_peak_bytes": max((row.get("python_chromium_rss_sum_bytes", 0) for row in rss_samples), default=None),
            "process_scan_errors": sum(row.get("process_scan_errors", 0) for row in rss_samples),
        }
        if len(rss_samples) < 2:
            rss_missing["continuous_process_rss"] = [f"insufficient one-second samples: {len(rss_samples)}"]
        else:
            for field in ("python_rss_peak_bytes", "chromium_rss_peak_bytes", "renderer_rss_peak_bytes"):
                if not isinstance(record["process_rss_time_series"].get(field), (int, float)) or record["process_rss_time_series"][field] <= 0:
                    rss_missing.setdefault("continuous_process_rss", []).append(field)
        record["rss_validation"] = {"complete": not rss_missing, "missing": rss_missing}
        summary["replicates"].append(record)
# Summarize three matched repeats with absolute values and optimized-vs-baseline deltas.
def phase_metrics(record):
    results = record.get("results", {})
    snapshots = [
        results.get("cold_metrics", {}),
        results.get("first_full_search", {}).get("metrics", {}),
        results.get("repeat_full_search", {}).get("metrics", {}),
        results.get("parallel_search_metrics", {}),
        results.get("final_metrics", {}),
    ]
    def maximum(key):
        values = [snap.get(key) for snap in snapshots if isinstance(snap.get(key), (int, float))]
        return max(values) if values else None
    def responded(label):
        outcomes = results.get(label, {}).get("source_outcomes", [])
        return sum(1 for item in outcomes if item.get("status") in {"ok", "success", "no_offers"})
    def duration(label):
        value = results.get(label, {}).get("duration_ms")
        return value if isinstance(value, (int, float)) else None
    def offers(label):
        value = results.get(label, {}).get("offers_count")
        return value if isinstance(value, (int, float)) else None
    stages = record.get("stage_samples", {})
    search_stages = [stages.get(label, {}) for label in ("first_full_search", "repeat_full_search", "parallel_search")]
    cgroup_sample_count = sum(stage.get("samples", 0) for stage in search_stages)
    cgroup_sample_sum = sum(stage.get("sum_cgroup_current_bytes", 0) for stage in search_stages)
    cgroup_average_mib = (cgroup_sample_sum / cgroup_sample_count / 1024**2) if cgroup_sample_count else None
    cpu_sample_count = sum(stage.get("samples", 0) for stage in search_stages if isinstance(stage.get("cpu_average_percent"), (int, float)))
    cpu_sample_sum = sum(stage.get("cpu_average_percent", 0) * stage.get("samples", 0) for stage in search_stages if isinstance(stage.get("cpu_average_percent"), (int, float)))
    cpu_average = (cpu_sample_sum / cpu_sample_count) if cpu_sample_count else None
    cpu_peak_values = [stage.get("cpu_peak_percent") for stage in search_stages if isinstance(stage.get("cpu_peak_percent"), (int, float))]
    peak_bytes = maximum("memory_peak_bytes")
    final_metrics = record.get("final_metrics", {})
    oom_events = final_metrics.get("oom_events", {}) if isinstance(final_metrics, dict) else {}
    state_text = record.get("container_state_before_stop") or ""
    restart_count = None
    try:
        restart_count = int(str(state_text).split(";")[1])
    except (ValueError, IndexError):
        pass
    startup_ms = record.get("startup_ms")
    process_rss = record.get("process_rss_time_series", {})
    parallel_start = record.get("timeline", {}).get("parallel_search_started_ts")
    parallel_finish = record.get("timeline", {}).get("parallel_search_finished_ts")
    return {
        "observed_runtime_source_concurrency": record.get("observed_runtime_source_concurrency"),
        "explicit_source_concurrency_override": record.get("explicit_source_concurrency_override"),
        "native_source_concurrency_default": record.get("native_source_concurrency_default"),
        "container_env_has_concurrency_override": record.get("container_env_has_concurrency_override"),
        "source_status_counts_by_search": record.get("source_status_counts_by_search"),
        "container_startup_ms": startup_ms,
        "cgroup_current_average_mib_during_search": round(cgroup_average_mib, 2) if cgroup_average_mib is not None else None,
        "cgroup_current_sample_count_during_search": cgroup_sample_count,
        "cpu_average_percent_during_search": round(cpu_average, 2) if cpu_average is not None else None,
        "cpu_peak_percent_during_search": round(max(cpu_peak_values), 2) if cpu_peak_values else None,
        "cgroup_peak_mib": round(peak_bytes / 1024**2, 2) if peak_bytes is not None else None,
        "python_rss_peak_mib": round(process_rss.get("python_rss_peak_bytes") / 1024**2, 2) if isinstance(process_rss.get("python_rss_peak_bytes"), (int, float)) else (round(maximum("python_rss_bytes") / 1024**2, 2) if maximum("python_rss_bytes") is not None else None),
        "chromium_rss_peak_mib": round(process_rss.get("chromium_rss_peak_bytes") / 1024**2, 2) if isinstance(process_rss.get("chromium_rss_peak_bytes"), (int, float)) else (round(maximum("chromium_rss_bytes") / 1024**2, 2) if maximum("chromium_rss_bytes") is not None else None),
        "renderer_rss_peak_mib": round(process_rss.get("renderer_rss_peak_bytes") / 1024**2, 2) if isinstance(process_rss.get("renderer_rss_peak_bytes"), (int, float)) else (round(maximum("renderer_rss_bytes") / 1024**2, 2) if maximum("renderer_rss_bytes") is not None else None),
        "python_chromium_rss_sum_peak_mib": round(process_rss.get("python_chromium_rss_sum_peak_bytes") / 1024**2, 2) if isinstance(process_rss.get("python_chromium_rss_sum_peak_bytes"), (int, float)) else None,
        "process_rss_sample_count": process_rss.get("sample_count"),
        "first_search_duration_ms": duration("first_full_search"),
        "repeat_search_duration_ms": duration("repeat_full_search"),
        "first_search_offers": offers("first_full_search"),
        "repeat_search_offers": offers("repeat_full_search"),
        "first_search_responded_sources": responded("first_full_search"),
        "repeat_search_responded_sources": responded("repeat_full_search"),
        "parallel_search_wall_duration_ms": round((parallel_finish - parallel_start) * 1000) if isinstance(parallel_start, (int, float)) and isinstance(parallel_finish, (int, float)) else None,
        "parallel_search_overlap_ms": record.get("timeline", {}).get("parallel_search_overlap_ms"),
        "parallel_search_a_duration_ms": duration("parallel_search_a"),
        "parallel_search_b_duration_ms": duration("parallel_search_b"),
        "parallel_search_a_offers": offers("parallel_search_a"),
        "parallel_search_b_offers": offers("parallel_search_b"),
        "parallel_search_a_responded_sources": responded("parallel_search_a"),
        "parallel_search_b_responded_sources": responded("parallel_search_b"),
        "parallel_search_completed_requests": results.get("parallel_search_completed_requests"),
        "parallel_search_tool_errors": sum(1 for label in ("parallel_search_a", "parallel_search_b") if results.get(label, {}).get("tool_error")),
        "parallel_search_source_errors": sum(results.get(label, {}).get("errors", 0) for label in ("parallel_search_a", "parallel_search_b")),
        "parallel_search_source_timeouts": sum(results.get(label, {}).get("timeouts", 0) for label in ("parallel_search_a", "parallel_search_b")),
        "oom_events": oom_events if isinstance(oom_events, dict) else None,
        "oom_kill_events": oom_events.get("oom_kill", 0) if isinstance(oom_events, dict) else None,
        "container_restart_count": restart_count,
    }

metrics_by_variant = {}
for variant in ("baseline", "optimized"):
    variant_rows = [row for row in summary["replicates"] if row.get("variant") == variant and "results" in row]
    # Fewer than three valid replicates is NOT a crash: the summary is still written and the
    # status module reports INCONCLUSIVE (replicate_count shows what was parsed).
    measures = [phase_metrics(row) for row in variant_rows]
    medians = {}
    spread = {}
    for key in (list(measures[0].keys()) if measures else []):
        values = [item[key] for item in measures if isinstance(item.get(key), (int, float))]
        medians[key] = round(statistics.median(values), 2) if values else None
        spread[key] = {"min": round(min(values), 2), "max": round(max(values), 2)} if values else None
    metrics_by_variant[variant] = {"replicate_count": len(variant_rows), "median": medians, "min_max_of_three": spread}

comparison = {}
for key, baseline_value in metrics_by_variant["baseline"]["median"].items():
    optimized_value = metrics_by_variant["optimized"]["median"].get(key)
    if not isinstance(baseline_value, (int, float)) or not isinstance(optimized_value, (int, float)):
        comparison[key] = {"baseline_median": baseline_value, "optimized_median": optimized_value, "absolute_delta": None, "percent_delta": None}
    else:
        delta = optimized_value - baseline_value
        comparison[key] = {
            "baseline_median": baseline_value,
            "optimized_median": optimized_value,
            "absolute_delta": round(delta, 2),
            "percent_delta": round((delta / baseline_value) * 100, 2) if baseline_value else None,
        }
summary["comparison"] = {
    "method": "median of three independent matched Docker container replicates per version; optimized minus baseline",
    "baseline": metrics_by_variant["baseline"],
    "optimized": metrics_by_variant["optimized"],
    "deltas": comparison,
}

# Legacy validation items. Every item carries a `code`; the status module classifies by code:
# FAIL codes are confirmed violations, INCONCLUSIVE codes are missing or unreadable evidence.
# No item here can make a result PASS, and an item without a known code is INCONCLUSIVE.
validation_failures = []
def add(code, variant, replicate, reason, **extra):
    item = {"code": code, "variant": variant, "replicate": replicate, "reason": reason}
    item.update(extra)
    validation_failures.append(item)
def is_num(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)
MISMATCH_CODES = {"runtime_concurrency_mismatch", "runtime_event_mismatch"}
if NATIVE and EXP_NATIVE_BY_VARIANT != {"baseline": 16, "optimized": 4}:
    add("native_default_mismatch", None, None, "native defaults are not 16 (baseline) and 4 (optimized)", observed=EXP_NATIVE_BY_VARIANT)
for row in summary["replicates"]:
    variant = row.get("variant")
    replicate = row.get("replicate")
    if "parse_error" in row:
        add("result_parse_error", variant, replicate, str(row.get("parse_error")))
        continue
    results = row.get("results") if isinstance(row.get("results"), dict) else {}
    if not results:
        add("result_missing", variant, replicate, "missing benchmark results")
        continue
    expected_source_default = EXP_EXPECTED.get(variant)
    if NATIVE:
        verdict = row.get("runtime_concurrency_verification")
        if not isinstance(verdict, dict):
            add("result_missing", variant, replicate, "runtime concurrency verification missing")
        elif verdict.get("ok") is not True:
            codes = set(verdict.get("error_codes") or [])
            if codes & MISMATCH_CODES:
                add("runtime_verification_failed", variant, replicate, "runtime concurrency verification mismatch", error_codes=sorted(codes))
            else:
                add("runtime_verification_incomplete", variant, replicate, "runtime concurrency verification incomplete", error_codes=sorted(codes))
        override = row.get("container_env_has_concurrency_override")
        if override is True:
            add("concurrency_violation", variant, replicate, "BUYWISE_MAX_CONCURRENT_SOURCES present in native container environment")
        elif override is None:
            add("override_unknown", variant, replicate, "container environment names unknown; override absence not proven")
    observed_concurrency = row.get("observed_runtime_source_concurrency")
    if observed_concurrency is None:
        add("runtime_verification_incomplete", variant, replicate, "observed runtime source concurrency unknown")
    elif observed_concurrency != expected_source_default:
        add("concurrency_violation", variant, replicate, "observed runtime source concurrency did not match the expected value",
            expected=expected_source_default, observed=observed_concurrency)
    configured_r = row.get("configured_renderer_process_limit")
    observed_r = row.get("observed_renderer_process_limit")
    if configured_r is None or observed_r is None:
        add("renderer_limit_unreadable", variant, replicate, "renderer limit configured or observed value unknown")
    elif observed_r != configured_r:
        add("renderer_limit_violation", variant, replicate, "configured renderer limit not applied by the running browser",
            configured=configured_r, observed=observed_r)
    for label in ("first_full_search", "repeat_full_search", "parallel_search_a", "parallel_search_b"):
        result = results.get(label) if isinstance(results.get(label), dict) else {}
        if result.get("tool_error") is True:
            add("tool_error", variant, replicate, f"{label} top-level MCP error", label=label)
        queried = result.get("sources_queried_count")
        outcomes = result.get("source_outcomes_count")
        if queried is None or outcomes is None:
            add("result_missing", variant, replicate, f"{label} source counts missing")
        elif queried != 49 or outcomes != 49:
            add("source_set_violation", variant, replicate, f"{label} did not return 49 source outcomes",
                queried=queried, outcomes=outcomes)
    completed = results.get("parallel_search_completed_requests")
    if completed is None:
        add("parallel_incomplete", variant, replicate, "parallel MCP completion count missing", key="completed")
    elif completed != 2:
        add("parallel_incomplete", variant, replicate, "parallel MCP request pair incomplete", key="completed")
    timeline = row.get("timeline") if isinstance(row.get("timeline"), dict) else {}
    overlap_ms = timeline.get("parallel_search_overlap_ms")
    if not is_num(overlap_ms):
        add("parallel_incomplete", variant, replicate, "parallel MCP overlap not recorded", key="overlap")
    elif overlap_ms <= 0:
        add("parallel_no_overlap", variant, replicate, "parallel MCP sessions did not overlap", overlap_ms=overlap_ms)
    final_metrics = row.get("final_metrics") if isinstance(row.get("final_metrics"), dict) else {}
    oom_events = final_metrics.get("oom_events") if isinstance(final_metrics.get("oom_events"), dict) else None
    if oom_events is None:
        add("cgroup_read_failed", variant, replicate, "missing cgroup memory.events", key="oom_counters")
    else:
        for key in ("oom", "oom_kill", "oom_group_kill"):
            value = oom_events.get(key)
            if not is_num(value):
                add("cgroup_read_failed", variant, replicate, f"{key} counter missing", key=key)
            elif value != 0:
                add("oom_event_nonzero", variant, replicate, f"{key}={value} at final measurement", value=value, key=key)
    before_parts = str(row.get("container_state_before_stop") or "").split(";")
    if len(before_parts) != 3 or before_parts[0] not in ("true", "false") or not before_parts[1].isdigit():
        add("container_state_unreadable", variant, replicate, "container state before stop unreadable", key="before_stop", state=row.get("container_state_before_stop"))
    elif before_parts[0] == "true":
        add("container_oom_killed", variant, replicate, "container OOM-killed before stop", state=row.get("container_state_before_stop"))
    elif before_parts[1] != "0":
        add("container_restarted", variant, replicate, "container restarted before stop", state=row.get("container_state_before_stop"))
    elif before_parts[2] != "true":
        add("container_state_violation", variant, replicate, "container not running before stop", state=row.get("container_state_before_stop"))
    after_parts = str(row.get("container_state_after_stop") or "").split(";")
    if len(after_parts) != 3 or after_parts[0] not in ("true", "false") or not after_parts[1].lstrip("-").isdigit():
        add("container_state_unreadable", variant, replicate, "container state after stop unreadable", key="after_stop", state=row.get("container_state_after_stop"))
    elif after_parts != ["false", "0", "0"]:
        add("clean_shutdown_violation", variant, replicate, "container did not stop cleanly", state=row.get("container_state_after_stop"))
    rss_validation = row.get("rss_validation") if isinstance(row.get("rss_validation"), dict) else {}
    if rss_validation.get("complete") is not True:
        add("rss_incomplete", variant, replicate, "RSS evidence incomplete", missing=rss_validation.get("missing"))
    rss_series = row.get("process_rss_time_series") if isinstance(row.get("process_rss_time_series"), dict) else {}
    if not isinstance(rss_series.get("sample_count"), int) or rss_series.get("sample_count", 0) < 2:
        add("sampler_failed", variant, replicate, "insufficient one-second RSS samples", sample_count=rss_series.get("sample_count"))
    for key in ("python_rss_peak_bytes", "chromium_rss_peak_bytes", "renderer_rss_peak_bytes", "python_chromium_rss_sum_peak_bytes"):
        if not is_num(rss_series.get(key)) or rss_series[key] <= 0:
            add("sampler_failed", variant, replicate, f"missing process RSS peak: {key}")
    final_cgroup = row.get("final_cgroup")
    if not isinstance(final_cgroup, dict):
        add("cgroup_read_failed", variant, replicate, "final cgroup snapshot unreadable", key="final_cgroup")
    elif not is_num(final_cgroup.get("memory_limit_bytes")):
        add("cgroup_read_failed", variant, replicate, "final cgroup memory.max not numeric", key="cgroup_limit")
    elif final_cgroup.get("memory_limit_bytes") != 2147483648:
        add("memory_limit_violation", variant, replicate, "unexpected cgroup limit (not 2 GiB)", final_cgroup=final_cgroup)

if len(summary["replicates"]) != 6:
    add("result_missing", None, None, "expected six replicate rows (3 baseline + 3 optimized)", parsed=len(summary["replicates"]))

# Harness diagnostic events (docker exec / inspect / stop, sampler, replicate failures, ...).
harness_events = []
events_path = os.path.join(root, "harness-events.jsonl")
if os.path.exists(events_path):
    for line in open(events_path, encoding="utf-8"):
        line = line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
        except ValueError:
            item = None
        harness_events.append(item if isinstance(item, dict) else {"code": "events_unreadable", "detail": "corrupt event line"})
summary["harness_events"] = harness_events
summary["validation_failures"] = validation_failures
summary["comparison_valid"] = False  # set only by the status module (overall_status == PASS)

with open(os.path.join(root,"smartphones-49-source-summary.json"),"w",encoding="utf-8") as f:
    json.dump(summary,f,ensure_ascii=False,indent=2)
print(json.dumps({
    "replicates": len(summary["replicates"]),
    "summary": os.path.join(root,"smartphones-49-source-summary.json"),
    "rss_incomplete": [
        {"variant": r.get("variant"), "replicate": r.get("replicate"), "missing": r["rss_validation"]["missing"]}
        for r in summary["replicates"] if "rss_validation" in r and not r["rss_validation"]["complete"]
    ],
    "comparison_valid": summary["comparison_valid"],
    "validation_failures": validation_failures,
}, ensure_ascii=False))
PY
: >>"$LOG_DIR/harness-events.jsonl"
HARNESS_EVENTS="$LOG_DIR/harness-events.jsonl"
printf 'BASE_SHA=%s\nOPTIMIZED_SHA=%s\nQUERY=%s\nSOURCES=%s\nSOURCE_CONCURRENCY_MODE=%s\nBASE_SOURCE_CONCURRENCY_OVERRIDE=%s\nOPTIMIZED_SOURCE_CONCURRENCY_OVERRIDE=%s\nSOURCE_TIMEOUT=%s\nMEMORY_LIMIT=%s\nCPU_LIMIT=%s\nRENDERER_LIMIT=%s\n' \
  "$BASE_SHA" "$OPT_SHA" "$QUERY" "$SOURCES" "$SOURCE_CONCURRENCY_MODE" "$BASE_OVERRIDE_DISPLAY" "$OPT_OVERRIDE_DISPLAY" "$SOURCE_TIMEOUT" "$MEMORY_LIMIT" "$CPU_LIMIT" "$RENDERER_LIMIT" | tee "$LOG_DIR/experiment.txt"
{
  echo "EXPERIMENT_KIND=$EXPERIMENT_KIND"
  echo "NATIVE_DEFAULT_COMPARISON=$NATIVE_DEFAULT_COMPARISON"
  echo "BASE_BROWSER_AUTH_URL=$BASE_BROWSER_AUTH_URL (benchmark-only; baseline contract requires a value; not contacted by this benchmark)"
  echo "UPSTREAM_NATIVE_SOURCE_CONCURRENCY_REFERENCE=$UPSTREAM_NATIVE_SOURCE_CONCURRENCY_REFERENCE (upstream ea295dab; not built by this experiment)"
} | tee -a "$LOG_DIR/experiment.txt"

cleanup() {
  if [ -n "$RSS_MONITOR_NAME" ]; then docker exec "$RSS_MONITOR_NAME" sh -c 'touch /tmp/buywise-ram-rss-stop' >/dev/null 2>&1 || true; fi
  if [ -n "$RSS_MONITOR_PID" ]; then wait "$RSS_MONITOR_PID" >/dev/null 2>&1 || true; RSS_MONITOR_PID=""; RSS_MONITOR_NAME=""; fi
  if [ -n "$MONITOR_PID" ]; then kill "$MONITOR_PID" >/dev/null 2>&1 || true; wait "$MONITOR_PID" >/dev/null 2>&1 || true; fi
  docker rm -f buywise-ram-baseline-r1 buywise-ram-baseline-r2 buywise-ram-baseline-r3 buywise-ram-optimized-r1 buywise-ram-optimized-r2 buywise-ram-optimized-r3 >/dev/null 2>&1 || true
  docker image rm "$BASE_IMAGE" "$OPT_IMAGE" >/dev/null 2>&1 || true
}
# ---- helpers: diagnostic events, renderer probe, replicate isolation, finalizer ----
harness_event() {
  # One JSON line per diagnostic event. Arguments are static codes and short text, never values.
  local code="$1" variant="${2:-}" rep="${3:-}" detail="${4:-}" key="${5:-}"
  python3 -c 'import json,sys; c,v,r,d,k=sys.argv[1:6]; print(json.dumps({"code":c,"variant":v or None,"replicate":int(r) if r.isdigit() else None,"detail":d[:300],"key":k or None}))' "$code" "$variant" "$rep" "$detail" "$key" >>"$HARNESS_EVENTS" 2>/dev/null || echo "WARN: could not record harness event $code" >&2
}

record_renderer_limit() {
  local mode="$1" rep="$2" observed=""
  observed="$(tr -d '[:space:]' <"$LOG_DIR/$mode-$rep-renderer-observed.txt" 2>/dev/null)" || observed=""
  printf 'configured=%s\neffective=%s\n' "$RENDERER_LIMIT" "$observed" >"$LOG_DIR/$mode-$rep-renderer-limit.txt"
  case "$observed" in
    ''|*[!0-9]*) harness_event renderer_limit_unreadable "$mode" "$rep" "browser command line did not expose --renderer-process-limit" ;;
  esac
}

probe_renderer_limit() {
  local mode="$1" rep="$2" name="$3"
  # Effective Chromium renderer limit, read from the running browser process command line (not from
  # the env we pass). Only the integer is kept. A baseline that hard-codes its own limit shows here.
  docker exec "$name" sh -c 'for p in /proc/[0-9]*/cmdline; do c=$(tr "\0" " " <"$p" 2>/dev/null); case "$c" in *--remote-debugging-port=*) case "$c" in *--type=*) ;; *) printf "%s\n" "$c"; break ;; esac ;; esac; done' 2>/dev/null \
    | grep -o -- '--renderer-process-limit=[0-9]*' | head -1 | sed 's/.*=//' >"$LOG_DIR/$mode-$rep-renderer-observed.txt" || true
  record_renderer_limit "$mode" "$rep"
}

run_replicate() {
  # Each replicate runs in its own subshell with errors fatal inside it. A failed replicate is
  # recorded as an event and the next replicate still runs (no abort, no lost summary).
  local mode="$1" image="$2" rep="$3" rc=0
  set +e
  ( set -e; run_one "$mode" "$image" "$rep" )
  rc=$?
  set -e
  if [ "$rc" != "0" ]; then
    FAILED=1
    harness_event replicate_failed "$mode" "$rep" "replicate exited $rc; its evidence is incomplete"
    docker rm -f "buywise-ram-$mode-$rep" >/dev/null 2>&1 || harness_event docker_rm_failed "$mode" "$rep" "docker rm -f after failed replicate"
  fi
}

finalize_outputs() {
  # Runs once, from on_exit, on every path (success, failure, abort, finalize error).
  # Never recursive: FINALIZED guards it. Only the summary and WB/Ozon table are produced here.
  if [ "$FINALIZED" != "0" ] || [ "$PREFLIGHT_ONLY" = "true" ]; then return 0; fi
  FINALIZED=1
  local summary="$LOG_DIR/smartphones-49-source-summary.json"
  local md="$LOG_DIR/wb-ozon-outcomes.md"
  local build_rc=0 status_rc=0
EXPERIMENT_KIND="${EXPERIMENT_KIND:-}" BENCHMARK_MODE="${BENCHMARK_MODE:-}" BASE_EXPECTED="${BASE_EXPECTED_CONCURRENCY:-}" OPT_EXPECTED="${OPT_EXPECTED_CONCURRENCY:-}" BASE_OVERRIDE="${BASE_SOURCE_CONCURRENCY_OVERRIDE:-}" OPT_OVERRIDE="${OPT_SOURCE_CONCURRENCY_OVERRIDE:-}" \
  BASE_NATIVE="${BASE_NATIVE_DEFAULT:-}" OPT_NATIVE="${OPT_NATIVE_DEFAULT:-}" BASE_AUTH_URL="${BASE_BROWSER_AUTH_URL:-}" UPSTREAM_REF="${UPSTREAM_NATIVE_SOURCE_CONCURRENCY_REFERENCE:-}" \
  REQUESTED_SOURCES="${SOURCES:-}" DOCKER_SERVER_VERSION="${DOCKER_SERVER_VERSION:-}" RENDERER_LIMIT="${RENDERER_LIMIT:-}" EXPECTED_RENDERER_LIMIT="${EXPECTED_RENDERER_LIMIT:-}" python3 "${SUMMARY_SCRIPT:-}" "${LOG_DIR:-}" "${BASE_SHA:-}" "$OPT_SHA" >"$LOG_DIR/summary-build.log" 2>&1
  build_rc=$?
  if [ "$build_rc" != "0" ]; then
    echo "WARN: summary builder exited $build_rc; writing a fallback summary (see summary-build.log)" >&2
    harness_event summary_failed "" "" "summary builder exited $build_rc"
    python3 - "$LOG_DIR" "$summary" <<'PY'
import json, os, sys
root, out = sys.argv[1], sys.argv[2]
events = []
path = os.path.join(root, "harness-events.jsonl")
if os.path.exists(path):
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
            events.append(item if isinstance(item, dict) else {"code": "events_unreadable", "detail": "event is not an object"})
        except ValueError:
            events.append({"code": "events_unreadable", "detail": "corrupt event line"})
json.dump({"summary_error": "summary builder failed; see summary-build.log", "replicates": [],
           "harness_events": events, "comparison_valid": False}, open(out, "w", encoding="utf-8"), indent=2)
PY
  fi
  EXPECTED_BASE_SHA="${EXPECTED_BASE_SHA:-}" EXPECTED_OPTIMIZED_SHA="${EXPECTED_OPTIMIZED_SHA:-}" \
    timeout 300 python3 "$STATUS_SCRIPT" finalize --summary "$summary" --out "$summary" --markdown-out "$md" \
    >"$LOG_DIR/status-finalize.txt" 2>&1
  status_rc=$?
  if [ "$status_rc" = "2" ] || [ "$status_rc" = "124" ] || [ ! -s "$summary" ]; then
    # Internal error: no verdict was produced. The summary is still written, marked INCONCLUSIVE.
    harness_event finalize_failed "" "" "status finalize exited $status_rc"
    python3 - "$LOG_DIR" "$summary" "$status_rc" <<'PY'
import json, os, sys
root, path, rc = sys.argv[1], sys.argv[2], sys.argv[3]
data = {}
if os.path.exists(path):
    try:
        data = json.load(open(path, encoding="utf-8"))
    except ValueError:
        data = {}
if not isinstance(data, dict):
    data = {}
# Re-read the event log: finalize_failed was appended after the summary builder took its snapshot.
events = []
events_path = os.path.join(root, "harness-events.jsonl")
if os.path.exists(events_path):
    for line in open(events_path, encoding="utf-8"):
        line = line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
            events.append(item if isinstance(item, dict) else {"code": "events_unreadable", "detail": "event is not an object"})
        except ValueError:
            events.append({"code": "events_unreadable", "detail": "corrupt event line"})
data["harness_events"] = events
data.update({"overall_status": "INCONCLUSIVE", "concurrency_status": "INCONCLUSIVE", "measurement_status": "INCONCLUSIVE",
             "oom_safety_status": "INCONCLUSIVE", "comparison_valid": False, "finalize_error": "status finalize exit " + rc})
json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
PY
  fi
  if [ ! -s "$md" ]; then echo "WB/Ozon table not produced (status finalize exit $status_rc)." >"$md"; fi
  if [ "$build_rc" != "0" ] || [ "$status_rc" != "0" ]; then FINALIZE_RC=1; fi
  if [ -f "$summary" ]; then cat "$summary"; fi
  echo "ARTIFACT_DIR=$LOG_DIR"
  if [ "$FAILED" != "0" ]; then echo "At least one replicate failed to start, complete its MCP run, or stop cleanly." >&2; fi
  if [ "$FINALIZE_RC" != "0" ] || [ "$status_rc" != "0" ]; then
    echo "RAM comparison is NOT PASS (see statuses in smartphones-49-source-summary.json). Not a valid comparison." >&2
  else
    echo "Four statuses are PASS. Still read the WB/Ozon table and comparison_scope before interpreting RAM deltas."
  fi
}

on_exit() {
  local rc=$?
  trap - EXIT
  set +e
  cleanup
  finalize_outputs
  if [ "$rc" != "0" ]; then exit "$rc"; fi
  if [ "$FAILED" != "0" ] || [ "$FINALIZE_RC" != "0" ]; then exit 1; fi
  exit 0
}
trap on_exit EXIT

# No auth sidecar: the Worker verifies v2 tickets locally with the public key
# (BROWSER_TICKET_PUBLIC_KEY_B64). Benchmark requests do not exercise /browser/access.

echo "BUILD baseline $BASE_SHA" | tee -a "$LOG_DIR/experiment.txt"
docker build --pull=false -f "$BASE_DIR/Dockerfile.backend" -t "$BASE_IMAGE" "$BASE_DIR" 2>&1 | tee "$LOG_DIR/build-baseline.log"
echo "BUILD optimized $OPT_SHA" | tee -a "$LOG_DIR/experiment.txt"
docker build --pull=false -f "$OPT_DIR/Dockerfile.backend" -t "$OPT_IMAGE" "$OPT_DIR" 2>&1 | tee "$LOG_DIR/build-optimized.log"

BASE_RUNTIME="$(docker run --rm --entrypoint /bin/sh "$BASE_IMAGE" -c 'python3 --version; chromium --version')"
OPT_RUNTIME="$(docker run --rm --entrypoint /bin/sh "$OPT_IMAGE" -c 'python3 --version; chromium --version')"
printf 'BASELINE\\n%s\\nOPTIMIZED\\n%s\\n' "$BASE_RUNTIME" "$OPT_RUNTIME" | tee "$LOG_DIR/runtime-versions.txt"
if [ "$BASE_RUNTIME" != "$OPT_RUNTIME" ]; then
  echo "ERROR: baseline and optimized Python/Chromium versions differ; this is not a matched experiment" >&2
  exit 1
fi

DOCKER_SERVER_VERSION="$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo unknown)"
echo "DOCKER_SERVER_VERSION=$DOCKER_SERVER_VERSION" | tee -a "$LOG_DIR/experiment.txt"
# Native defaults are read for the record only; the experiment uses explicit overrides.
read_source_default() {
  docker run --rm --entrypoint python "$1" -c 'import pathlib,re; p=pathlib.Path("/opt/mcp/packages/compare-connector/src/compare_connector/isolation.py"); text=p.read_text(); m=re.search(r"^_DEFAULT_SOURCE_CONCURRENCY\s*=\s*(\d+)",text,re.M); print(m.group(1) if m else "missing")'
}
BASE_NATIVE_DEFAULT="$(read_source_default "$BASE_IMAGE")"
OPT_NATIVE_DEFAULT="$(read_source_default "$OPT_IMAGE")"
{
  echo "BASE_NATIVE_SOURCE_CONCURRENCY_DEFAULT=$BASE_NATIVE_DEFAULT"
  echo "OPTIMIZED_NATIVE_SOURCE_CONCURRENCY_DEFAULT=$OPT_NATIVE_DEFAULT"
  echo "BASE_EXPLICIT_SOURCE_CONCURRENCY_OVERRIDE=$BASE_OVERRIDE_DISPLAY"
  echo "OPTIMIZED_EXPLICIT_SOURCE_CONCURRENCY_OVERRIDE=$OPT_OVERRIDE_DISPLAY"
} | tee "$LOG_DIR/source-concurrency-defaults.txt"
if [ "$BENCHMARK_MODE" = "native_default" ]; then
  if [ "$BASE_NATIVE_DEFAULT" != "16" ] || [ "$OPT_NATIVE_DEFAULT" != "4" ]; then
    echo "ERROR: native defaults are baseline=$BASE_NATIVE_DEFAULT optimized=$OPT_NATIVE_DEFAULT; expected 16 and 4. Experiment stopped before any run." >&2
    exit 1
  fi
fi

# Readiness failure: keep the full container log, classify it, and print only a
# redacted excerpt to the Actions log. Returns non-zero so the experiment stops; the
# EXIT trap removes containers and the workflow uploads $LOG_DIR with if: always().
diagnose_startup_failure() {
  local mode="$1" rep="$2" name="$3" log="$4"
  local prefix="$LOG_DIR/$mode-$rep"
  local category="unknown"
  docker logs "$name" >"$prefix-container.raw.log" 2>&1 || true
  docker inspect "$name" 2>/dev/null | python3 -c 'import json,sys
rows=json.load(sys.stdin)
state=dict(rows[0].get("State",{})) if rows else {}
state["RestartCount"]=rows[0].get("RestartCount",0) if rows else 0
print(json.dumps(state))' >"$prefix-inspect.json" 2>/dev/null || echo '{}' >"$prefix-inspect.json"
  BENCH_MCP_TOKEN="$MCP_TOKEN" python3 "$DIAG_SCRIPT" diagnose \
    --log "$prefix-container.raw.log" --inspect "$prefix-inspect.json" \
    --out "$prefix-startup-diagnosis.json" --secret-env BENCH_MCP_TOKEN \
    | tee "$prefix-startup-diagnosis.txt" || true
  category="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["category"])' "$prefix-startup-diagnosis.json" 2>/dev/null || echo unknown)"
  BENCH_MCP_TOKEN="$MCP_TOKEN" python3 "$DIAG_SCRIPT" redact-file \
    --in "$prefix-container.raw.log" --out "$prefix-container.log" --secret-env BENCH_MCP_TOKEN
  rm -f "$prefix-container.raw.log"
  echo "FAIL $mode rep=$rep did not become ready: category=$category" | tee "$log"
  echo "::error title=Browser Worker $mode rep=$rep not ready::category=$category (see $mode-$rep-startup-diagnosis.txt in the artifact)"
  BENCHMARK_MODE="$BENCHMARK_MODE" EXPERIMENT_KIND="$EXPERIMENT_KIND" FAIL_MODE="$mode" FAIL_REP="$rep" FAIL_CATEGORY="$category" \
  LOG_DIR="$LOG_DIR" BASE_SHA="$BASE_SHA" OPT_SHA="$OPT_SHA" python3 - <<'FAILSUMMARY'
import json, os
root = os.environ["LOG_DIR"]
diag = {}
try:
    with open(os.path.join(root, f"{os.environ['FAIL_MODE']}-{os.environ['FAIL_REP']}-startup-diagnosis.json"), encoding="utf-8") as fh:
        diag = json.load(fh)
except OSError:
    pass
summary = {
    "experiment_kind": os.environ["EXPERIMENT_KIND"],
    "native_default_comparison": os.environ.get("BENCHMARK_MODE") == "native_default",
    "baseline_sha": os.environ["BASE_SHA"],
    "optimized_sha": os.environ["OPT_SHA"],
    "comparison_valid": False,
    "invalid_reason": "startup failure: " + os.environ["FAIL_MODE"] + " replicate " + os.environ["FAIL_REP"],
    "startup_failure_category": os.environ["FAIL_CATEGORY"],
    "startup_failure_reason": diag.get("reason"),
    "container_state": {k: diag.get(k) for k in ("status", "exit_code", "oom_killed", "restart_count")},
    "validation_failures": [{"variant": os.environ["FAIL_MODE"], "replicate": int(os.environ["FAIL_REP"]),
                             "reason": "container did not become ready: " + os.environ["FAIL_CATEGORY"]}],
}
with open(os.path.join(root, "startup-failure-summary.json"), "w", encoding="utf-8") as fh:
    json.dump(summary, fh, ensure_ascii=False, indent=2)
print(json.dumps(summary, ensure_ascii=False, indent=2))
FAILSUMMARY
}

preflight_finish() {
  local mode="$1" rep="$2" name="$3" log="$4"
  local rc=0
  if [ -n "$RSS_MONITOR_NAME" ]; then docker exec "$name" sh -c 'touch /tmp/buywise-ram-rss-stop' >/dev/null 2>&1 || true; fi
  if [ -n "$RSS_MONITOR_PID" ]; then wait "$RSS_MONITOR_PID" >/dev/null 2>&1 || true; RSS_MONITOR_PID=""; RSS_MONITOR_NAME=""; fi
  if [ -n "$MONITOR_PID" ]; then kill "$MONITOR_PID" >/dev/null 2>&1 || true; wait "$MONITOR_PID" >/dev/null 2>&1 || true; MONITOR_PID=""; fi
  # One single-source call (dns, one result). The optimized image emits
  # compare.source_concurrency_configured lazily when its first source limiter is created,
  # so this call is the minimal trigger. It is NOT the 49-source workload.
  docker exec -i \
    -e MCP_HTTP_AUTH_TOKEN="$MCP_TOKEN" \
    -e MCP_HTTP_TENANT_ID="$MCP_TENANT" \
    -e BENCHMARK_QUERY="$QUERY" \
    "$name" /opt/mcp/.venv/bin/python - <<'PY' | tee -a "$log" || true
import asyncio, os
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport

async def main():
    headers = {
        "Authorization": "Bearer " + os.environ["MCP_HTTP_AUTH_TOKEN"],
        "X-MCP-Tenant": os.environ["MCP_HTTP_TENANT_ID"],
    }
    transport = StreamableHttpTransport("http://127.0.0.1:8000/mcp", headers=headers)
    try:
        async with Client(transport, mode="auto", timeout=120) as client:
            await asyncio.wait_for(client.call_tool(
                "compare_prices",
                {"query": os.environ["BENCHMARK_QUERY"], "sources": ["dns"], "per_source_limit": 1},
                raise_on_error=False), timeout=120)
        print("PREFLIGHT_SINGLE_SOURCE_CALL completed", flush=True)
    except Exception as exc:
        print("PREFLIGHT_SINGLE_SOURCE_CALL error_type=" + type(exc).__name__, flush=True)

asyncio.run(main())
PY
  docker logs "$name" >"$LOG_DIR/$mode-$rep-container.raw.log" 2>&1 || true
  BENCH_MCP_TOKEN="$MCP_TOKEN" python3 "$DIAG_SCRIPT" redact-file --in "$LOG_DIR/$mode-$rep-container.raw.log" --out "$LOG_DIR/$mode-$rep-container.log" --secret-env BENCH_MCP_TOKEN
  rm -f "$LOG_DIR/$mode-$rep-container.raw.log"
  if ! python3 "$DIAG_SCRIPT" verify-runtime --variant "$mode" --startup-log "$LOG_DIR/$mode-$rep-startup.log" --container-log "$LOG_DIR/$mode-$rep-container.log" --probe-log "$log" --out "$LOG_DIR/$mode-$rep-runtime-verification.json" | tee -a "$log"; then
    echo "ERROR: $mode replicate $rep failed native runtime verification (preflight)" | tee -a "$log" >&2
    rc=1
  fi
  probe_renderer_limit "$mode" "$rep" "$name"
  # Graceful stop, then record the exit state (no values, only status fields).
  docker stop -t 30 "$name" >/dev/null 2>&1 || harness_event docker_stop_failed "$mode" "$rep" "preflight stop returned non-zero"
  docker inspect "$name" | python3 -c 'import json, sys
d = json.load(sys.stdin)[0]; st = d["State"]
json.dump({"status": st.get("Status"), "exit_code": st.get("ExitCode"), "oom_killed": bool(st.get("OOMKilled")),
           "restart_count": int(d.get("RestartCount", 0) or 0)}, open(sys.argv[1], "w"), indent=2)' "$LOG_DIR/$mode-$rep-preflight-state.json" || rc=1
  docker rm -f "$name" >/dev/null 2>&1 || true
  return "$rc"
}

run_one() {
  local mode="$1" image="$2" rep="$3"
  local name="buywise-ram-$mode-$rep"
  FAILED=0
  local expected="$BASE_EXPECTED_CONCURRENCY"
  if [ "$mode" = "optimized" ]; then expected="$OPT_EXPECTED_CONCURRENCY"; fi
  local concurrency_env=()
  if [ "$BENCHMARK_MODE" = "explicit_override" ]; then
    concurrency_env=(-e "BUYWISE_MAX_CONCURRENT_SOURCES=$expected")
  fi
  local port
  if [ "$mode" = "optimized" ]; then port="$((14110 + rep))"; else port="$((14100 + rep))"; fi
  local log="$LOG_DIR/$mode-$rep.log"
  local stats="$LOG_DIR/$mode-$rep-stats.csv"
  local start_ms ready_ms startup_ms
  local extra_env=()
  if [ "$mode" = "baseline" ]; then extra_env=(-e "BROWSER_AUTH_URL=$BASE_BROWSER_AUTH_URL"); fi
  : >"$stats"
  start_ms="$(date +%s%3N)"

  docker run -d \
    --name "$name" \
    --add-host=host.docker.internal:host-gateway \
    --memory="$MEMORY_LIMIT" --memory-swap="$MEMORY_LIMIT" --cpus="$CPU_LIMIT" \
    -p "127.0.0.1:$port:10000" \
    -e PORT=10000 \
    -e MCP_HTTP_AUTH_TOKEN="$MCP_TOKEN" \
    -e MCP_HTTP_TENANT_ID="$MCP_TENANT" \
    -e TRUST_PROXY=true \
    -e WEB_ORIGINS=https://benchmark.invalid \
    -e BROWSER_ENABLED=true \
    -e BROWSER_WORKER_ONLY=true \
    -e BROWSER_TICKET_PUBLIC_KEY_B64="$TICKET_PUBLIC_KEY_B64" \
    -e BROWSER_TICKET_AUDIENCE=https://benchmark.invalid \
    -e CHROME_HEADLESS=0 \
    -e CHROME_RENDERER_PROCESS_LIMIT="$RENDERER_LIMIT" \
    -e CHROME_ISOLATE_CONTEXTS=true \
    -e CHROME_SINGLE_BROWSER_SESSION=true \
    -e COMPARE_SOURCE_TIMEOUT="$SOURCE_TIMEOUT" \
    -e MARKETPLACE_SOURCES="$SOURCES" \
    ${concurrency_env[@]+"${concurrency_env[@]}"} \
    ${extra_env[@]+"${extra_env[@]}"} \
    "$image" >/dev/null
  # Names only (never values): the container environment must not carry the override in native mode.
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$name" | sed 's/=.*$//' >"$LOG_DIR/$mode-$rep-container-env-names.txt"
  # Limits and image as Docker reports them for this container: memory, swap, nano-CPUs, image id.
  docker inspect -f '{{.HostConfig.Memory}};{{.HostConfig.MemorySwap}};{{.HostConfig.NanoCpus}};{{.Image}}' "$name" \
    >"$LOG_DIR/$mode-$rep-runtime-config.txt" 2>/dev/null || { echo "unavailable" >"$LOG_DIR/$mode-$rep-runtime-config.txt"; harness_event docker_inspect_failed "$mode" "$rep" "runtime config unavailable"; }
  if [ "$BENCHMARK_MODE" = "native_default" ] && grep -qx 'BUYWISE_MAX_CONCURRENT_SOURCES' "$LOG_DIR/$mode-$rep-container-env-names.txt"; then
    echo "ERROR: $mode replicate $rep container environment contains BUYWISE_MAX_CONCURRENT_SOURCES; native-default run stopped" | tee -a "$log"
    docker rm -f "$name" >/dev/null 2>&1 || true
    exit 1
  fi

  (
    while [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" = "true" ]; do
      # Unreadable values are recorded as NA (counted as unreadable), never as 0.
      current="$(docker exec "$name" sh -c 'cat /sys/fs/cgroup/memory.current' 2>/dev/null || echo NA)"
      cpu="$(docker stats --no-stream --format '{{.CPUPerc}}' "$name" 2>/dev/null || echo NA)"
      printf '%s;%s;%s\n' "$(date +%s.%N)" "$current" "$cpu" >>"$stats"
      sleep 1
    done
  ) &
  MONITOR_PID=$!

  # Sample worker Python, Chromium and renderer RSS continuously at ~1 s.
  # The sampler's own "python -" process is excluded; both matched variants
  # carry the same small, fixed diagnostic overhead.
  docker exec -i "$name" /opt/mcp/.venv/bin/python - <<'PY' >"$LOG_DIR/$mode-$rep-process-rss.jsonl" 2>&1 &
import json, os, time
stop = "/tmp/buywise-ram-rss-stop"
try:
    os.unlink(stop)
except FileNotFoundError:
    pass
def sample():
    py = chrome = renderer = 0
    python_count = chrome_count = renderer_count = 0
    scan_errors = 0
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            cmd = open(f"/proc/{entry}/cmdline", "rb").read().replace(b"\0", b" ").decode(errors="replace").strip()
            comm = open(f"/proc/{entry}/comm", encoding="utf-8").read().strip().lower()
            status = open(f"/proc/{entry}/status", encoding="utf-8").read()
            line = next((x for x in status.splitlines() if x.startswith("VmRSS:")), "")
            rss = int(line.split()[1]) * 1024 if line else 0
        except (OSError, ValueError, StopIteration):
            scan_errors += 1
            continue
        if cmd.endswith(" -"):
            continue
        if comm.startswith("python") or comm == "compare-mcp" or "compare-mcp" in cmd.lower():
            py += rss
            python_count += 1
        if "chrom" in comm or "chrome" in cmd.lower():
            chrome += rss
            chrome_count += 1
            if "--type=renderer" in cmd:
                renderer += rss
                renderer_count += 1
    return {
        "timestamp": time.time(),
        "python_rss_bytes": py,
        "chromium_rss_bytes": chrome,
        "renderer_rss_bytes": renderer,
        "python_chromium_rss_sum_bytes": py + chrome,
        "python_processes": python_count,
        "chromium_processes": chrome_count,
        "renderer_processes": renderer_count,
        "process_scan_errors": scan_errors,
    }
while not os.path.exists(stop):
    print(json.dumps(sample()), flush=True)
    time.sleep(1)
PY
  RSS_MONITOR_PID=$!
  RSS_MONITOR_NAME="$name"

  local ready=false
  for _ in $(seq 1 180); do
    if curl --silent --fail "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then ready=true; break; fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" != "true" ]; then break; fi
    sleep 1
  done
  ready_ms="$(date +%s%3N)"
  startup_ms="$((ready_ms - start_ms))"
  if [ "$ready" != "true" ]; then
    FAILED=1
    if [ -n "$RSS_MONITOR_NAME" ]; then docker exec "$name" sh -c 'touch /tmp/buywise-ram-rss-stop' >/dev/null 2>&1 || true; fi
    if [ -n "$RSS_MONITOR_PID" ]; then wait "$RSS_MONITOR_PID" >/dev/null 2>&1 || true; RSS_MONITOR_PID=""; RSS_MONITOR_NAME=""; fi
    kill "$MONITOR_PID" >/dev/null 2>&1 || true
    wait "$MONITOR_PID" >/dev/null 2>&1 || true
    MONITOR_PID=""
    diagnose_startup_failure "$mode" "$rep" "$name" "$log" || true
    docker rm -f "$name" >/dev/null 2>&1 || true
    return 1
  fi

  docker exec "$name" python3 -c 'import json,urllib.request; print("CHROMIUM_CDP", json.load(urllib.request.urlopen("http://127.0.0.1:9222/json/version",timeout=5)).get("Browser","unknown"))' | tee "$log"
  echo "CONTAINER_STARTUP_MS $startup_ms" | tee -a "$log"
  probe_renderer_limit "$mode" "$rep" "$name"
  if [ "$BENCHMARK_MODE" = "native_default" ]; then
    # MCP PID comes from the container startup log ("MCP process PID is N"), cross-checked
    # against "Started server process [N]" when present. Wait briefly for the line to appear.
    startup_raw="$LOG_DIR/$mode-$rep-startup.raw.log"
    mcp_pid=""
    for _ in $(seq 1 60); do
      docker logs "$name" >"$startup_raw" 2>&1 || true
      if mcp_pid="$(python3 "$DIAG_SCRIPT" mcp-pid --startup-log "$startup_raw" 2>>"$log")"; then break; fi
      mcp_pid=""
      sleep 1
    done
    BENCH_MCP_TOKEN="$MCP_TOKEN" python3 "$DIAG_SCRIPT" redact-file --in "$startup_raw" --out "$LOG_DIR/$mode-$rep-startup.log" --secret-env BENCH_MCP_TOKEN
    rm -f "$startup_raw"
    echo "MCP_PID_FROM_STARTUP_LOG mode=$mode replicate=$rep pid=${mcp_pid:-none}" | tee -a "$log"
    # The MCP process runs as the unprivileged app uid (entrypoint setpriv), while docker exec
    # defaults to root. Root without CAP_SYS_PTRACE cannot read another uid's /proc/PID/environ,
    # so the probe runs as the MCP process's own real uid/gid (read from /proc/PID/status, which
    # is world-readable). It still fails closed if environ is unreadable.
    mcp_uid=""; mcp_gid=""
    if [ -n "$mcp_pid" ]; then
      read -r mcp_uid mcp_gid <<<"$(docker exec "$name" sh -c "awk '/^Uid:/{u=\$2} /^Gid:/{g=\$2} END{print u, g}' /proc/$mcp_pid/status" 2>>"$log" || true)"
    fi
    case "${mcp_uid:-x}" in ''|*[!0-9]*) mcp_uid="" ;; esac
    case "${mcp_gid:-x}" in ''|*[!0-9]*) mcp_gid="" ;; esac
    echo "MCP_PROCESS_IDENTITY mode=$mode replicate=$rep uid=${mcp_uid:-unknown} gid=${mcp_gid:-unknown}" | tee -a "$log"
    probe_user=()
    if [ -n "$mcp_uid" ] && [ -n "$mcp_gid" ]; then probe_user=(-u "$mcp_uid:$mcp_gid"); fi
    # Runtime probe inside the same container. It reads /proc/<pid>/environ of THAT PID and
    # evaluates _configured_source_concurrency() with it. Prints only integers/booleans/codes.
    docker exec -i ${probe_user[@]+"${probe_user[@]}"} -e EXPECT_MCP_PID="$mcp_pid" "$name" /opt/mcp/.venv/bin/python - <<'PY' | tee -a "$log" || true
import json, os, subprocess
PROBE_PYTHON = "/opt/mcp/.venv/bin/python"
out = {"pid": None, "alive": False, "environ_readable": False, "error": None,
       "override_in_mcp_env": None, "values": [], "mcp_process_count": 0, "pids": []}
pid_text = os.environ.get("EXPECT_MCP_PID", "")
if not pid_text.isdigit():
    out["error"] = "mcp_pid_not_provided"
else:
    pid = int(pid_text)
    out["pid"] = pid
    out["probe_uid"] = os.getuid()
    try:
        stat = open(f"/proc/{pid}/stat", encoding="utf-8").read()
        state = stat.rsplit(")", 1)[1].split()[0]
        out["alive"] = state not in ("Z", "X")
    except (OSError, IndexError):
        out["alive"] = False
    if not out["alive"]:
        out["error"] = "mcp_process_not_alive"
    else:
        try:
            out["process_uid"] = int(next(l.split()[1] for l in open(f"/proc/{pid}/status", encoding="utf-8") if l.startswith("Uid:")))
        except (OSError, StopIteration, ValueError, IndexError):
            out["process_uid"] = None
        try:
            out["exe"] = os.path.basename(os.readlink(f"/proc/{pid}/exe"))
        except OSError:
            out["exe"] = None
        if not (isinstance(out["exe"], str) and out["exe"].startswith("python")):
            out["error"] = "mcp_process_not_python"
    if out["alive"] and out["error"] is None:
        raw = None
        try:
            raw = open(f"/proc/{pid}/environ", "rb").read()
            out["environ_readable"] = True
        except OSError:
            out["error"] = "mcp_environ_unreadable"
        if raw is not None:
            env = {}
            for item in raw.split(b"\0"):
                if b"=" in item:
                    key, value = item.split(b"=", 1)
                    env[key.decode(errors="replace")] = value.decode(errors="replace")
            out["override_in_mcp_env"] = "BUYWISE_MAX_CONCURRENT_SOURCES" in env
            done = subprocess.run(
                [PROBE_PYTHON, "-c", "from compare_connector.isolation import _configured_source_concurrency as f; print(f())"],
                env=env, cwd="/", capture_output=True, text=True, timeout=60)
            text = done.stdout.strip()
            value = int(text) if done.returncode == 0 and text.isdigit() else None
            if value is None:
                out["error"] = "concurrency_evaluation_failed"
            else:
                out["values"] = [value]
            out["mcp_process_count"] = 1
            out["pids"] = [pid]
print("NATIVE_RUNTIME_PROBE " + json.dumps(out, sort_keys=True))
PY
  fi
  if [ "$PREFLIGHT_ONLY" = "true" ]; then
    # Preflight: single-source trigger, runtime verdict, clean stop. No workload.
    if preflight_finish "$mode" "$rep" "$name" "$log"; then return 0; fi
    FAILED=1
    return 1
  fi
  echo "RUNTIME_CONFIG cpu=$CPU_LIMIT memory=$MEMORY_LIMIT renderer=$RENDERER_LIMIT source_concurrency_mode=$SOURCE_CONCURRENCY_MODE source_concurrency_expected=$expected source_timeout=$SOURCE_TIMEOUT" | tee -a "$log"

  docker exec -i \
    -e MCP_HTTP_AUTH_TOKEN="$MCP_TOKEN" \
    -e MCP_HTTP_TENANT_ID="$MCP_TENANT" \
    -e BENCHMARK_QUERY="$QUERY" \
    -e BENCHMARK_SOURCES="$SOURCES" \
    -e BENCHMARK_STARTUP_MS="$startup_ms" \
    "$name" /opt/mcp/.venv/bin/python - <<'PY' | tee -a "$log"
import asyncio, json, os, time
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport

def mapping(value):
    if hasattr(value, "model_dump"):
        value = value.model_dump(mode="json")
    # FastMCP may expose untyped return data as structuredContent={"result": ...}.
    # Accept both the structured wrapper and ClientResult.data, which is already unwrapped.
    if isinstance(value, dict) and set(value) == {"result"}:
        value = value["result"]
    return value if isinstance(value, dict) else {}

def process_rss():
    py, chrome, renderer, chrome_count, renderer_count = 0, 0, 0, 0, 0
    process_scan_errors = 0
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            cmd = open(f"/proc/{entry}/cmdline", "rb").read().replace(b"\0", b" ").decode(errors="replace").strip()
            comm = open(f"/proc/{entry}/comm", encoding="utf-8").read().strip().lower()
            status = open(f"/proc/{entry}/status", encoding="utf-8").read()
            line = next((x for x in status.splitlines() if x.startswith("VmRSS:")), "")
            rss = int(line.split()[1]) * 1024 if line else 0
        except (OSError, ValueError, StopIteration):
            process_scan_errors += 1
            continue

        # Do not make RSS visibility depend on /proc/<pid>/exe: Linux intentionally
        # restricts that symlink across UIDs even when /proc/<pid>/status is readable.
        executable = ""
        try:
            executable = os.path.basename(os.readlink(f"/proc/{entry}/exe")).lower()
        except OSError:
            pass
        is_python = (
            executable.startswith("python")
            or comm.startswith("python")
            or comm == "compare-mcp"
            or "compare-mcp" in cmd.lower()
        )
        if is_python and not cmd.endswith(" -"):
            py += rss
        if "chrom" in comm or "chrome" in cmd.lower():
            chrome += rss
            chrome_count += 1
            if "--type=renderer" in cmd:
                renderer += rss
                renderer_count += 1
    return {
        "python_rss_bytes": py,
        "chromium_rss_bytes": chrome,
        "renderer_rss_bytes": renderer,
        "chromium_processes": chrome_count,
        "renderer_processes": renderer_count,
        "process_scan_errors": process_scan_errors,
    }

def cgroup_snapshot():
    def read(path):
        try:
            return open(path, encoding="utf-8").read().strip()
        except OSError:
            return None
    def as_int(path):
        try:
            return int(read(path))
        except (TypeError, ValueError):
            return None

    events = read("/sys/fs/cgroup/memory.events") or ""
    oom = {}
    for line in events.splitlines():
        bits = line.split()
        if len(bits) == 2:
            oom[bits[0]] = int(bits[1])
    return {
        "memory_current_bytes": as_int("/sys/fs/cgroup/memory.current"),
        "memory_peak_bytes": as_int("/sys/fs/cgroup/memory.peak"),
        "memory_limit_bytes": read("/sys/fs/cgroup/memory.max"),
        "oom_events": oom,
        **process_rss(),
    }

async def main():
    sources = os.environ["BENCHMARK_SOURCES"].split(",")
    assert len(sources) == 49 and len(set(sources)) == 49, (len(sources), len(set(sources)))
    headers = {
        "Authorization": "Bearer " + os.environ["MCP_HTTP_AUTH_TOKEN"],
        "X-MCP-Tenant": os.environ["MCP_HTTP_TENANT_ID"],
    }
    transport = StreamableHttpTransport("http://127.0.0.1:8000/mcp", headers=headers)
    timeline = {"container_startup_ms": int(os.environ["BENCHMARK_STARTUP_MS"])}
    result_records = {}
    async with Client(transport, mode="auto", timeout=900) as client:
        tools = {t.name for t in await client.list_tools()}
        assert {"compare_prices", "compare_sources"} <= tools
        before = mapping((await client.call_tool("compare_sources", {})).structured_content)
        if not before:
            before = mapping((await client.call_tool("compare_sources", {})).data)
        timeline["cold_end_ts"] = time.time()
        legacy_inventory = before.get("installed", [])
        result_records["cold_inventory"] = {
            # Base uses eager imports and has no separate registered/loaded fields.
            # Fallback to its installed list so the two versions are comparable.
            "registered_count": len(before.get("registered", legacy_inventory)),
            "not_loaded_count": len(before.get("not_loaded", [])),
            "loaded_count": len(before.get("loaded", legacy_inventory)),
            "failed_count": len(before.get("failed", [])),
            "searchable_count": len(before.get("searchable", [])),
            "not_installed_count": len(before.get("not_installed", [])),
        }
        result_records["cold_metrics"] = cgroup_snapshot()

        async def run_search(label, query=None, search_client=None):
            search_query = query or os.environ["BENCHMARK_QUERY"]
            client_for_search = search_client or client
            started = time.time()
            timeline[label + "_started_ts"] = started
            call = await asyncio.wait_for(
                client_for_search.call_tool(
                    "compare_prices",
                    {"query": search_query, "sources": sources, "per_source_limit": 1},
                    raise_on_error=False,
                ),
                timeout=900,
            )
            finished = time.time()
            timeline[label + "_finished_ts"] = finished
            payload = mapping(call.structured_content or call.data)
            outcomes = [mapping(x) for x in payload.get("source_outcomes", [])]
            statuses = {}
            error_codes = {}
            outcome_details = []
            for item in outcomes:
                key = str(item.get("status", "unknown"))
                statuses[key] = statuses.get(key, 0) + 1
                error_code = item.get("error_code")
                if error_code:
                    error_codes[str(error_code)] = error_codes.get(str(error_code), 0) + 1
                outcome_details.append({
                    "source": item.get("source"),
                    "status": key,
                    "error_code": error_code,
                    "elapsed_ms": item.get("elapsed_ms"),
                    "detail": str(item.get("detail", ""))[:300],
                    "offers_returned": item.get("offers_returned"),
                    "challenge_type": item.get("challenge_type"),
                    "requires_user_action": item.get("requires_user_action"),
                })
            record = {
                "tool_error": bool(call.is_error),
                "tool_error_message": str(call.content[0].text if call.is_error and call.content else "")[:350],
                "duration_ms": round((finished - started) * 1000),
                "query": search_query,
                "requested_sources_count": len(sources),
                "sources_queried_count": len(payload.get("sources_queried", [])),
                "sources_queried": payload.get("sources_queried", []),
                "source_outcomes_count": len(outcomes),
                "outcome_status_counts": statuses,
                "outcome_error_code_counts": error_codes,
                "source_outcomes": outcome_details,
                "timeout_sources": [item.get("source") for item in outcomes if item.get("status") == "timeout"],
                "error_sources": [item.get("source") for item in outcomes if item.get("status") not in {"ok", "timeout"}],
                "offers_count": len(payload.get("offers", [])),
                "complete": payload.get("complete"),
                "missing_sources": payload.get("missing_sources", []),
                "timeouts": sum(1 for x in outcomes if x.get("status") == "timeout"),
                "errors": sum(1 for x in outcomes if x.get("status") not in {"ok", "timeout"}),
            }
            inventory = mapping((await client_for_search.call_tool("compare_sources", {})).structured_content)
            if not inventory:
                inventory = mapping((await client_for_search.call_tool("compare_sources", {})).data)
            legacy_inventory = inventory.get("installed", [])
            record["loaded_modules_after_search"] = len(inventory.get("loaded", legacy_inventory))
            record["registered_modules_after_search"] = len(inventory.get("registered", legacy_inventory))
            record["failed_modules_after_search"] = len(inventory.get("failed", []))
            record["not_loaded_after_search"] = len(inventory.get("not_loaded", []))
            record["searchable_modules_after_search"] = len(inventory.get("searchable", []))
            record["metrics"] = cgroup_snapshot()
            metrics = record["metrics"]
            record["rss_metrics_available"] = {
                "python": metrics.get("python_rss_bytes", 0) > 0,
                "chromium": metrics.get("chromium_rss_bytes", 0) > 0,
                "renderer": metrics.get("renderer_rss_bytes", 0) > 0,
                "python_process_scan_errors": metrics.get("process_scan_errors", 0),
                "chromium_processes": metrics.get("chromium_processes", 0),
                "renderer_processes": metrics.get("renderer_processes", 0),
            }
            result_records[label] = record
            queried = set(record["sources_queried"])
            if record["tool_error"]:
                raise RuntimeError(f"{label} top-level MCP call failed: {record['tool_error_message']}")
            if (
                record["sources_queried_count"] != len(sources)
                or record["source_outcomes_count"] != len(sources)
                or queried != set(sources)
            ):
                raise RuntimeError(
                    f"{label} did not execute the exact full source set: "
                    f"queried={record['sources_queried_count']}, outcomes={record['source_outcomes_count']}, "
                    f"missing={sorted(set(sources) - queried)}, extra={sorted(queried - set(sources))}"
                )

        await run_search("first_full_search")
        await run_search("repeat_full_search")
        async def run_parallel_search(label, query):
            parallel_transport = StreamableHttpTransport("http://127.0.0.1:8000/mcp", headers=headers)
            async with Client(parallel_transport, mode="auto", timeout=900) as parallel_client:
                parallel_tools = {t.name for t in await parallel_client.list_tools()}
                assert {"compare_prices", "compare_sources"} <= parallel_tools
                return await run_search(label, query, parallel_client)

        parallel_results = await asyncio.gather(
            run_parallel_search("parallel_search_a", "смартфоны"),
            run_parallel_search("parallel_search_b", "ноутбуки"),
        )
        if len(parallel_results) != 2:
            raise RuntimeError(f"expected two parallel MCP results, got {len(parallel_results)}")
        # Exact interval intersection in ms (no rounding: a sub-millisecond overlap is still an overlap).
        # A value <= 0 is recorded and classified as parallel_no_overlap (FAIL) by the status module.
        overlap_ms = (
            min(timeline["parallel_search_a_finished_ts"], timeline["parallel_search_b_finished_ts"])
            - max(timeline["parallel_search_a_started_ts"], timeline["parallel_search_b_started_ts"])
        ) * 1000
        timeline["parallel_search_overlap_ms"] = overlap_ms
        timeline["parallel_search_started_ts"] = min(
            timeline["parallel_search_a_started_ts"],
            timeline["parallel_search_b_started_ts"],
        )
        timeline["parallel_search_finished_ts"] = max(
            timeline["parallel_search_a_finished_ts"],
            timeline["parallel_search_b_finished_ts"],
        )
        result_records["parallel_search_metrics"] = cgroup_snapshot()
        result_records["parallel_search_completed_requests"] = len(parallel_results)

    result = {
        "timeline": timeline,
        "results": result_records,
        "final_metrics": cgroup_snapshot(),
    }
    print("BUYWISE_RAM_RESULT " + json.dumps(result, ensure_ascii=False))
    if any(item.get("tool_error") for item in result_records.values() if isinstance(item, dict)):
        raise RuntimeError("compare_prices returned a top-level MCP tool error; RAM measurements are invalid")
    rss_missing = []
    for phase in ("cold_metrics", "first_full_search", "repeat_full_search", "parallel_search_metrics"):
        if phase in ("cold_metrics", "parallel_search_metrics"):
            snapshot = result_records[phase]
        else:
            snapshot = result_records[phase]["metrics"]
        required = ("python_rss_bytes", "chromium_rss_bytes")
        missing = [key for key in required if snapshot.get(key, 0) <= 0]
        if phase != "cold_metrics" and snapshot.get("renderer_rss_bytes", 0) <= 0:
            missing.append("renderer_rss_bytes")
        if missing:
            rss_missing.append({"phase": phase, "missing": missing})
    result["rss_validation"] = {
        "complete": not rss_missing,
        "missing": rss_missing,
    }
asyncio.run(main())
PY

  # Capture final source/renderer RSS outside the temporary MCP client process.
  docker exec "$name" /opt/mcp/.venv/bin/python - <<'PY' | tee -a "$log"
import json, os
py=chrome=renderer=chrome_count=renderer_count=scan_errors=0
for entry in os.listdir("/proc"):
    if not entry.isdigit(): continue
    try:
        cmd=open(f"/proc/{entry}/cmdline","rb").read().replace(b"\0",b" ").decode(errors="replace").strip()
        comm=open(f"/proc/{entry}/comm",encoding="utf-8").read().strip().lower()
        status=open(f"/proc/{entry}/status",encoding="utf-8").read()
        line=next((x for x in status.splitlines() if x.startswith("VmRSS:")),"")
        rss=int(line.split()[1])*1024 if line else 0
    except (OSError,ValueError,StopIteration):
        scan_errors+=1
        continue
    try: executable=os.path.basename(os.readlink(f"/proc/{entry}/exe")).lower()
    except OSError: executable=""
    is_python=executable.startswith("python") or comm.startswith("python") or comm=="compare-mcp" or "compare-mcp" in cmd.lower()
    if is_python and not cmd.endswith(" -"): py+=rss
    if "chrom" in comm or "chrome" in cmd.lower():
        chrome+=rss; chrome_count+=1
        if "--type=renderer" in cmd: renderer+=rss; renderer_count+=1
print("FINAL_PROCESS_RSS "+json.dumps({"python_rss_bytes":py,"chromium_rss_bytes":chrome,"renderer_rss_bytes":renderer,"chromium_processes":chrome_count,"renderer_processes":renderer_count,"process_scan_errors":scan_errors}))
PY

  docker exec "$name" sh -c 'echo "FINAL_CGROUP current=$(cat /sys/fs/cgroup/memory.current) peak=$(cat /sys/fs/cgroup/memory.peak) limit=$(cat /sys/fs/cgroup/memory.max)"; cat /sys/fs/cgroup/memory.events' | tee -a "$log"

  kill "$MONITOR_PID" >/dev/null 2>&1 || true
  wait "$MONITOR_PID" >/dev/null 2>&1 || true
  MONITOR_PID=""

  docker logs "$name" >"$LOG_DIR/$mode-$rep-container.raw.log" 2>&1 || true
  BENCH_MCP_TOKEN="$MCP_TOKEN" python3 "$DIAG_SCRIPT" redact-file --in "$LOG_DIR/$mode-$rep-container.raw.log" --out "$LOG_DIR/$mode-$rep-container.log" --secret-env BENCH_MCP_TOKEN
  rm -f "$LOG_DIR/$mode-$rep-container.raw.log"
  if [ "$BENCHMARK_MODE" = "explicit_override" ]; then
    observed_source_default="$(python3 "$DIAG_SCRIPT" concurrency --log "$LOG_DIR/$mode-$rep-container.log")"
    if [ "$observed_source_default" != "$expected" ]; then
      echo "ERROR: $mode Worker reported source concurrency '$observed_source_default', expected explicit override $expected" >&2
      FAILED=1
    fi
    actual_source_default="$observed_source_default"
    echo "EFFECTIVE_SOURCE_CONCURRENCY mode=$mode effective=$actual_source_default override=$expected" | tee -a "$log"
  else
    # Native runtime verdict: in-process probe (MCP environment) + compare.source_concurrency_configured if emitted.
    if ! python3 "$DIAG_SCRIPT" verify-runtime --variant "$mode" --startup-log "$LOG_DIR/$mode-$rep-startup.log" --container-log "$LOG_DIR/$mode-$rep-container.log" --probe-log "$log" --out "$LOG_DIR/$mode-$rep-runtime-verification.json" | tee -a "$log"; then
      echo "ERROR: $mode replicate $rep failed native runtime concurrency verification (expected $expected)" >&2
      FAILED=1
    fi
  fi
  if [ -n "$RSS_MONITOR_NAME" ]; then docker exec "$name" sh -c 'touch /tmp/buywise-ram-rss-stop' >/dev/null 2>&1 || true; fi
  if [ -n "$RSS_MONITOR_PID" ]; then wait "$RSS_MONITOR_PID" >/dev/null 2>&1 || true; RSS_MONITOR_PID=""; RSS_MONITOR_NAME=""; fi
  state="$(docker inspect -f '{{.State.OOMKilled}};{{.RestartCount}};{{.State.Running}}' "$name")" || { harness_event docker_inspect_failed "$mode" "$rep" "state before stop unavailable" before_stop; state="unavailable"; }
  docker stop --time 20 "$name" >/dev/null || harness_event docker_stop_failed "$mode" "$rep" "docker stop returned non-zero"
  final="$(docker inspect -f '{{.State.OOMKilled}};{{.State.ExitCode}};{{.RestartCount}}' "$name")" || { harness_event docker_inspect_failed "$mode" "$rep" "state after stop unavailable" after_stop; final="unavailable"; }
  echo "CONTAINER_STATE_BEFORE_STOP $state" | tee -a "$log"
  echo "CONTAINER_STATE_AFTER_STOP $final" | tee -a "$log"
  if [ "$state" != "false;0;true" ] || [ "$final" != "false;0;0" ]; then FAILED=1; fi
  if ! grep -q '^BUYWISE_RAM_RESULT ' "$log"; then FAILED=1; fi
  if [ "$(grep -c '^BUYWISE_RAM_RESULT ' "$log" || true)" -gt 1 ]; then FAILED=1; fi
  docker rm "$name" >/dev/null
  if [ "$FAILED" != "0" ]; then return 1; fi
}

if [ "$PREFLIGHT_ONLY" = "true" ]; then
  run_replicate baseline "$BASE_IMAGE" 1
  run_replicate optimized "$OPT_IMAGE" 1
  if ! python3 "$DIAG_SCRIPT" preflight-summary --log-dir "$LOG_DIR" --out "$LOG_DIR/native-preflight-summary.json"; then FAILED=1; fi
  cat "$LOG_DIR/native-preflight-summary.json"
  echo "ARTIFACT_DIR=$LOG_DIR"
  if [ "$FAILED" != "0" ]; then echo "NATIVE PREFLIGHT FAILED" >&2; exit 1; fi
  echo "NATIVE PREFLIGHT PASSED. No 49-source workload and no repeats were run."
  exit 0
fi
# Every replicate is attempted; a failure is recorded and does not stop the remaining runs.
for rep in 1 2 3; do run_replicate baseline "$BASE_IMAGE" "$rep"; done
for rep in 1 2 3; do run_replicate optimized "$OPT_IMAGE" "$rep"; done

# Summary JSON, WB/Ozon table, statuses and the exit code are produced by on_exit (EXIT trap)
# on every path: success, replicate failure, abort, or finalize error.
