#!/bin/sh
# BUYWISE backend supervisor.
# API/MCP run as buywise; the no-sandbox Chromium experiment runs as a
# separate buywise-browser UID with a clean environment and private X11 cookie.
set -eu

: "${MCP_HTTP_AUTH_TOKEN:?ERROR: MCP_HTTP_AUTH_TOKEN is required}"
: "${MCP_HTTP_TENANT_ID:?ERROR: MCP_HTTP_TENANT_ID is required}"

export PORT="${PORT:-10000}"
export API_PORT="${API_PORT:-3001}"
export API_HOST="127.0.0.1"
export MCP_TRANSPORT="${MCP_TRANSPORT:-http}"
export MCP_HTTP_HOST="127.0.0.1"
export MCP_HTTP_PORT="${MCP_HTTP_PORT:-8000}"
export MCP_HTTP_PATH="${MCP_HTTP_PATH:-/mcp}"
export MCP_URL="${MCP_URL:-http://127.0.0.1:${MCP_HTTP_PORT}${MCP_HTTP_PATH}}"
export PYTHONUNBUFFERED=1
export PYTHONDONTWRITEBYTECODE=1
export NODE_ENV="${NODE_ENV:-production}"

# Shopper catalogue only. Never use the seller-only API.
export WB_TRANSPORT=api
export WB_API_MODE=web
export MARKETPLACE_SOURCES="${MARKETPLACE_SOURCES:-wildberries,ozon,yandex_market,avito,taobao,megamarket,lamoda,dns,citilink,aliexpress,regard,compday,bit28,mvideo,eldorado,priceru,youla,kns,nix,onlinetrade,uteka,zdravcity,eapteka,apteka,chitaigorod,petrovich,vseinstrumenti,goldapple,domlenta,baucenter,maxidom,lemanapro,vkusvill,globus,magnit,lenta,auchan,metro,pyaterochka,perekrestok,av,dixy,lavka,yandex_eda,plati,ggsel,wmcentre,funpay,playerok}"

BROWSER_ENABLED="${BROWSER_ENABLED:-false}"
case "$BROWSER_ENABLED" in
  true|1|yes) BROWSER_ENABLED=true ;;
  *) BROWSER_ENABLED=false ;;
esac
BROWSER_WORKER_ONLY="${BROWSER_WORKER_ONLY:-false}"
case "$BROWSER_WORKER_ONLY" in
  true|1|yes) BROWSER_WORKER_ONLY=true ;;
  *) BROWSER_WORKER_ONLY=false ;;
esac
export BROWSER_ENABLED BROWSER_WORKER_ONLY

# The Ed25519 private key signs browser tickets and belongs to the Render API only.
# A Worker that holds it could mint tickets, so refuse to start rather than run with it.
if [ "$BROWSER_WORKER_ONLY" = "true" ] && [ -n "${BROWSER_TICKET_PRIVATE_KEY_B64:-}" ]; then
  echo "ERROR: BROWSER_TICKET_PRIVATE_KEY_B64 must not be set on a browser-worker (API-only signing key); remove it from the Worker environment" >&2
  exit 1
fi

NGINX_CONFIG=/tmp/buywise-nginx.conf
NGINX_TEMPLATE=/etc/buywise/nginx.conf.template
BROWSER_RUNTIME_DIR="${BROWSER_RUNTIME_DIR:-/run/buywise}"
XVFB_PID=""
VNC_PID=""
CHROME_PID=""
WEBSOCKIFY_PID=""
NGINX_PID=""
VERIFIER_PID=""
MCP_PID=""
API_PID=""

if [ "$(id -u)" -eq 0 ]; then
  APP_UID="$(id -u buywise)"
  APP_GID="$(id -g buywise)"
  API_UID="$(id -u buywise-api)"
  API_GID="$(id -g buywise-api)"
  BROWSER_UID="$(id -u buywise-browser)"
  BROWSER_GID="$(id -g buywise-browser)"
  install -d -o "$API_UID" -g "$API_GID" -m 0700 /home/buywise-api/.cache /home/buywise-api/.local/share
  export HOME=/home/buywise USER=buywise LOGNAME=buywise
  export XDG_CACHE_HOME=/home/buywise/.cache
  export XDG_DATA_HOME=/home/buywise/.local/share
  mkdir -p "$XDG_CACHE_HOME" "$XDG_DATA_HOME"
  chown -R buywise:buywise /home/buywise/.cache /home/buywise/.local
else
  APP_UID="$(id -u)"
  APP_GID="$(id -g)"
  API_UID="$APP_UID"
  API_GID="$APP_GID"
  BROWSER_UID=""
  BROWSER_GID=""
fi

launch_as_app() {
  if [ "$(id -u)" -eq 0 ]; then
    setpriv --reuid="$APP_UID" --regid="$APP_GID" --clear-groups --no-new-privs -- "$@"
  else
    "$@"
  fi
}

start_as_app() {
  command="$1"
  if [ "$(id -u)" -eq 0 ]; then
    exec setpriv --reuid="$APP_UID" --regid="$APP_GID" --clear-groups --no-new-privs -- /bin/sh -c "$command"
  else
    exec /bin/sh -c "$command"
  fi
}

# Launch a long-running executable without an intermediate shell. This keeps
# the tracked PID attached to the MCP process rather than a shell wrapper.
start_exec_as_app() {
  if [ "$(id -u)" -eq 0 ]; then
    exec setpriv --reuid="$APP_UID" --regid="$APP_GID" --clear-groups --no-new-privs -- "$@"
  else
    exec "$@"
  fi
}

# The API gets a dedicated Linux UID so it alone can read its ticket-signing
# key. MCP stays on the application UID, and Chromium stays isolated again.
# Processes that are not the API (MCP, connector CLIs) must not inherit API-only
# secrets: signing keys, database/Redis URLs, HMAC secrets, replay-state paths.
# Names are removed by pattern so newly added secrets of these kinds are covered too.
# Values are never printed; only the stripped variable names are logged.
strip_api_only_env() {
  for __name in $(env | cut -d= -f1); do
    case "$__name" in
      *PRIVATE_KEY*|*_SECRET|*_SECRET_*|*PASSWORD*|DATABASE_URL|REDIS_URL|BROWSER_TICKET_REPLAY_DB|BROWSER_TICKET_VERIFIER_PORT)
        unset "$__name" ;;
    esac
  done
}

# Call with `&`: the background fork is the only process that loses these
# variables, and start_exec_as_app execs into MCP so MCP_PID is the MCP itself.
start_mcp_as_app() {
  strip_api_only_env
  start_exec_as_app "$@"
}

start_exec_as_api() {
  if [ "$(id -u)" -eq 0 ]; then
    exec setpriv --reuid="$API_UID" --regid="$API_GID" --clear-groups --no-new-privs -- \
      /usr/bin/env \
        HOME=/home/buywise-api \
        USER=buywise-api \
        LOGNAME=buywise-api \
        XDG_CACHE_HOME=/home/buywise-api/.cache \
        XDG_DATA_HOME=/home/buywise-api/.local/share \
        "$@"
  else
    exec "$@"
  fi
}

launch_as_browser_user() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "ERROR: BROWSER_ENABLED requires the root supervisor to isolate Chromium's UID" >&2
    return 1
  fi
  setpriv --reuid="$BROWSER_UID" --regid="$BROWSER_GID" --clear-groups --no-new-privs -- \
    env -i \
      HOME=/home/buywise-browser \
      USER=buywise-browser \
      LOGNAME=buywise-browser \
      PATH=/usr/bin:/bin \
      LANG=C.UTF-8 \
      XDG_DATA_HOME=/home/buywise-browser/.local/share \
      DISPLAY="$DISPLAY" \
      XAUTHORITY=/home/buywise-browser/.Xauthority \
      "$@"
}

launch_browser_session() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "ERROR: BROWSER_ENABLED requires the root supervisor to isolate Chromium's UID" >&2
    return 1
  fi
  exec setpriv --reuid="$BROWSER_UID" --regid="$BROWSER_GID" --clear-groups --no-new-privs -- \
    env -i \
      HOME=/home/buywise-browser \
      USER=buywise-browser \
      LOGNAME=buywise-browser \
      PATH=/usr/bin:/bin \
      LANG=C.UTF-8 \
      XDG_DATA_HOME=/home/buywise-browser/.local/share \
      DISPLAY="$DISPLAY" \
      XAUTHORITY=/home/buywise-browser/.Xauthority \
      "$@"
}

mkdir -p "$BROWSER_RUNTIME_DIR"
if [ "$BROWSER_ENABLED" = "true" ]; then
  # The hosted Preview has one shared VNC display: each opened page gets a
  # fresh incognito context and only one page may own the display at a time.
  export CHROME_ISOLATE_CONTEXTS=true
  export CHROME_SINGLE_BROWSER_SESSION=true
  if [ "$BROWSER_WORKER_ONLY" = "true" ]; then
    : "${BROWSER_TICKET_PUBLIC_KEY_B64:?ERROR: BROWSER_TICKET_PUBLIC_KEY_B64 is required in browser-worker mode}"
    : "${BROWSER_TICKET_AUDIENCE:?ERROR: BROWSER_TICKET_AUDIENCE is required in browser-worker mode}"
  else
    : "${BROWSER_ACCESS_PASSWORD:?ERROR: BROWSER_ACCESS_PASSWORD is required when BROWSER_ENABLED=true}"
  fi
  if [ "$(id -u)" -ne 0 ]; then
    echo "ERROR: BROWSER_ENABLED requires the root supervisor; refusing an unisolated browser launch" >&2
    exit 1
  fi

  export CHROME_HEADLESS=0
  export CHROME_STEALTH=0
  export CHROME_CDP_HOST=127.0.0.1
  export CHROME_CDP_PORT="${CHROME_CDP_PORT:-9222}"
  CHROME_RENDERER_PROCESS_LIMIT="${CHROME_RENDERER_PROCESS_LIMIT:-2}"
  case "$CHROME_RENDERER_PROCESS_LIMIT" in
    1|2|3|4) ;;
    *) echo "ERROR: CHROME_RENDERER_PROCESS_LIMIT must be one of 1, 2, 3 or 4" >&2; exit 1 ;;
  esac
  export CHROME_SCRAPING_PROFILE=/home/buywise-browser/profile
  export CHROME_BINARY="${CHROME_BINARY:-/usr/local/bin/buywise-chromium}"
  export DISPLAY="${DISPLAY:-:99}"

  umask 027
  mkdir -p "$BROWSER_RUNTIME_DIR"
  chown root:www-data "$BROWSER_RUNTIME_DIR"
  chmod 0750 "$BROWSER_RUNTIME_DIR"

  if [ "$BROWSER_WORKER_ONLY" != "true" ]; then
    # Nginx workers can read the hash, but the API/browser users cannot.
    printf '%s\n' "$BROWSER_ACCESS_PASSWORD" | htpasswd -ni -B buywise > "$BROWSER_RUNTIME_DIR/browser.htpasswd"
    chown root:www-data "$BROWSER_RUNTIME_DIR/browser.htpasswd"
    chmod 0640 "$BROWSER_RUNTIME_DIR/browser.htpasswd"
    # Keep the ticket-signing key in a root-owned runtime file. Only the API
    # UID can read it; the isolated browser UID and Nginx worker cannot.
    python3 -c 'import secrets; print(secrets.token_urlsafe(48))' > /home/buywise-api/.browser-handoff.key
    chown buywise-api:buywise /home/buywise-api/.browser-handoff.key
    chmod 0400 /home/buywise-api/.browser-handoff.key
    unset BROWSER_ACCESS_PASSWORD
  else
    unset BROWSER_ACCESS_PASSWORD || true
  fi

  # The noVNC tab is an authenticated viewer, not a durable session. Poll the
  # same job ticket so a completed/expired handoff unloads its WebSocket before
  # the single shared display can be assigned to another search.
  cat > /usr/share/novnc/buywise-session-guard.js <<'BUYWISE_GUARD'
(() => {
  let stopped = false;
  const expire = () => {
    if (stopped) return;
    stopped = true;
    window.location.replace('/browser-session-ended.html');
  };
  const check = async () => {
    try {
      const response = await fetch('/browser/session-check', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' }
      });
      if (!response.ok) expire();
    } catch {
      expire();
    }
  };
  const timer = window.setInterval(check, 750);
  window.addEventListener('pagehide', () => window.clearInterval(timer), { once: true });
  void check();
})();
BUYWISE_GUARD
  cat > /usr/share/novnc/buywise-session-ended.html <<'BUYWISE_ENDED'
<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Сеанс BUYWISE завершён</title>
<style>body{font:16px system-ui,sans-serif;background:#f6f7f8;color:#20242a;display:grid;min-height:90vh;place-items:center;margin:0}main{max-width:440px;padding:32px;text-align:center;background:white;border-radius:16px}p{line-height:1.55;color:#5a626b}</style>
<main><h1>Окно проверки закрыто</h1><p>Сеанс подтверждения BUYWISE завершён или истёк. Вернитесь на страницу поиска и откройте новое окно проверки при необходимости.</p></main>
</html>
BUYWISE_ENDED
  if ! grep -q 'buywise-session-guard.js' /usr/share/novnc/vnc.html; then
    sed -i 's#</body>#<script src="/browser/buywise-session-guard.js"></script></body>#' /usr/share/novnc/vnc.html
  fi
  if ! grep -q 'buywise-session-guard.js' /usr/share/novnc/vnc.html; then
    echo "ERROR: could not install the noVNC ticket-expiry guard" >&2
    stop_children 1
  fi

  if [ "$BROWSER_WORKER_ONLY" != "true" ]; then
    cat > "$BROWSER_RUNTIME_DIR/browser-locations.conf" <<'NGINX_BROWSER'
    location = /browser { return 301 /browser/; }
    location = /_browser_auth {
      internal;
      proxy_pass http://127.0.0.1:3001/api/internal/browser-auth;
      proxy_pass_request_body off;
      proxy_set_header Content-Length "";
      proxy_set_header Cookie $http_cookie;
      proxy_set_header Host $host;
    }
    location = /browser/session-check {
      proxy_pass http://127.0.0.1:3001/api/internal/browser-auth;
      proxy_pass_request_body off;
      proxy_set_header Content-Length "";
      proxy_set_header Cookie $http_cookie;
      proxy_set_header Host $host;
      add_header Cache-Control "no-store" always;
    }
    location = /browser-session-ended.html {
      default_type text/html;
      alias /usr/share/novnc/buywise-session-ended.html;
      add_header Cache-Control "no-store" always;
    }
    location = /browser/websockify {
      satisfy any;
      auth_request /_browser_auth;
      auth_basic "BUYWISE private browser";
      auth_basic_user_file /run/buywise/browser.htpasswd;
      proxy_pass http://127.0.0.1:6080/websockify;
      proxy_http_version 1.1;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection $connection_upgrade;
      proxy_read_timeout 3600s;
      proxy_buffering off;
    }
    location ^~ /browser/ {
      satisfy any;
      auth_request /_browser_auth;
      auth_basic "BUYWISE private browser";
      auth_basic_user_file /run/buywise/browser.htpasswd;
      alias /usr/share/novnc/;
      index vnc.html;
    }
NGINX_BROWSER
    chown root:www-data "$BROWSER_RUNTIME_DIR/browser-locations.conf"
    chmod 0640 "$BROWSER_RUNTIME_DIR/browser-locations.conf"
  fi
else
  unset BROWSER_ACCESS_PASSWORD || true
  export WB_DOM_FALLBACK=0
  cat > "$BROWSER_RUNTIME_DIR/browser-locations.conf" <<'NGINX_DISABLED'
    location ^~ /browser/ { return 404; }
    location = /browser { return 404; }
NGINX_DISABLED
fi

if [ "$BROWSER_ENABLED" = "true" ]; then
  export WB_DOM_FALLBACK=1
  echo "Wildberries forced to public API; supervised isolated Chrome/CDP fallback enabled" >&2
else
  export WB_DOM_FALLBACK=0
  echo "Wildberries forced to public API; Chrome/CDP fallback disabled" >&2
fi

MCP_BIN="${COMPARE_MCP_BIN:-compare-mcp}"
API_CMD="${BUYWISE_API_CMD:-node apps/api/dist/index.js}"

memory_snapshot() {
  # cgroup counters describe the whole container and are authoritative for
  # OOM diagnosis. Per-process RSS is a breakdown only (shared pages may count
  # more than once when summed).
  memory_current=null
  memory_peak=null
  memory_limit=null
  oom_kill_count=null
  cgroup_root="${BUYWISE_CGROUP_ROOT:-/sys/fs/cgroup}"
  proc_root="${BUYWISE_PROC_ROOT:-/proc}"

  if [ -r "$cgroup_root/memory.current" ]; then
    read -r memory_current < "$cgroup_root/memory.current" || memory_current=null
    read -r memory_peak < "$cgroup_root/memory.peak" 2>/dev/null || memory_peak=null
    read -r memory_limit < "$cgroup_root/memory.max" 2>/dev/null || memory_limit=null
    if [ -r "$cgroup_root/memory.events" ]; then
      oom_kill_count="$(awk '$1 == "oom_kill" { print $2; found=1 } END { if (!found) print 0 }' "$cgroup_root/memory.events")"
    fi
  elif [ -r "$cgroup_root/memory/memory.usage_in_bytes" ]; then
    read -r memory_current < "$cgroup_root/memory/memory.usage_in_bytes" || memory_current=null
    read -r memory_peak < "$cgroup_root/memory/memory.max_usage_in_bytes" 2>/dev/null || memory_peak=null
    read -r memory_limit < "$cgroup_root/memory/memory.limit_in_bytes" 2>/dev/null || memory_limit=null
  fi

  case "$memory_current" in ''|*[!0-9]*) memory_current=null ;; esac
  case "$memory_peak" in ''|*[!0-9]*) memory_peak=null ;; esac
  case "$memory_limit" in ''|*[!0-9]*) memory_limit=null ;; esac
  case "$oom_kill_count" in ''|*[!0-9]*) oom_kill_count=null ;; esac
  # cgroup v1 uses a huge signed-integer sentinel for an unlimited memory limit.
  if [ "$memory_limit" != null ] && [ "$memory_limit" -gt 1152921504606846976 ] 2>/dev/null; then
    memory_limit=null
  fi

  process_rss_json="$(awk '
    FNR == 1 { process_name = "" }
    $1 == "Name:" { process_name = tolower($2) }
    $1 == "VmRSS:" {
      group = "other"
      if (process_name ~ /^(chromium|chrome|chrome_crashpad)/) group = "chromium"
      else if (process_name ~ /^(python|compare-mcp)/) group = "python"
      else if (process_name ~ /^node/) group = "node"
      else if (process_name ~ /^(xvfb|x11vnc|websockify)/) group = "display_bridge"
      else if (process_name ~ /^nginx/) group = "nginx"
      count[group]++
      rss[group] += $2 + 0
    }
    END {
      printf "\"chromium\":{\"processes\":%d,\"rss_kib\":%d},", count["chromium"], rss["chromium"]
      printf "\"python\":{\"processes\":%d,\"rss_kib\":%d},", count["python"], rss["python"]
      printf "\"node\":{\"processes\":%d,\"rss_kib\":%d},", count["node"], rss["node"]
      printf "\"display_bridge\":{\"processes\":%d,\"rss_kib\":%d},", count["display_bridge"], rss["display_bridge"]
      printf "\"nginx\":{\"processes\":%d,\"rss_kib\":%d},", count["nginx"], rss["nginx"]
      printf "\"other\":{\"processes\":%d,\"rss_kib\":%d}", count["other"], rss["other"]
    }
  ' "$proc_root"/[0-9]*/status 2>/dev/null || true)"
  if [ -z "$process_rss_json" ]; then
    process_rss_json='"chromium":{"processes":0,"rss_kib":0},"python":{"processes":0,"rss_kib":0},"node":{"processes":0,"rss_kib":0},"display_bridge":{"processes":0,"rss_kib":0},"nginx":{"processes":0,"rss_kib":0},"other":{"processes":0,"rss_kib":0}'
  fi

  printf '{"event":"buywise.memory_snapshot","cgroup_current_bytes":%s,"cgroup_peak_bytes":%s,"cgroup_limit_bytes":%s,"cgroup_oom_kill_count":%s,"process_rss":{%s}}\n' \
    "$memory_current" "$memory_peak" "$memory_limit" "$oom_kill_count" "$process_rss_json"
}

alive() {
  __alive_pid="$1"
  case "$__alive_pid" in ''|*[!0-9]*) return 1 ;; esac
  [ -r "/proc/$__alive_pid/status" ] || return 1
  __alive_state="$(awk '$1 == "State:" { print $2; exit }' "/proc/$__alive_pid/status" 2>/dev/null)" || return 1
  [ -n "$__alive_state" ] && [ "$__alive_state" != "Z" ] && [ "$__alive_state" != "X" ]
}
browser_process_started() {
  process_name="$1"
  process_pid="$2"
  printf '{"event":"browser.process.started","process":"%s","pid":%s,"headless":false}\n' "$process_name" "$process_pid"
}

browser_process_exited() {
  process_name="$1"
  process_pid="$2"
  reason="$3"
  exit_code=unknown
  if [ -n "$process_pid" ]; then
    if alive "$process_pid"; then
      exit_code=health_check_failed
    else
      exit_code=127
      if wait "$process_pid"; then exit_code=0; else exit_code=$?; fi
    fi
  fi
  printf '{"event":"browser.process.exited","process":"%s","pid":%s,"exit_code":"%s","reason":"%s"}\n' \
    "$process_name" "${process_pid:-0}" "$exit_code" "$reason"
}

check_browser_children() {
  if ! alive "$XVFB_PID"; then browser_process_exited xvfb "$XVFB_PID" process_exited; return 1; fi
  if ! alive "$VNC_PID"; then browser_process_exited x11vnc "$VNC_PID" process_exited; return 1; fi
  if ! alive "$WEBSOCKIFY_PID"; then browser_process_exited websockify "$WEBSOCKIFY_PID" process_exited; return 1; fi
  # CDP can remain briefly reachable through surviving Chromium children after
  # the supervised browser parent exits. Track the parent PID as well as CDP
  # health so an orphaned browser tree cannot keep the Worker marked healthy.
  if ! alive "$CHROME_PID"; then browser_process_exited chromium "$CHROME_PID" process_exited; return 1; fi
  if ! chrome_cdp_ready; then browser_process_exited chromium "$CHROME_PID" cdp_unavailable; return 1; fi
  return 0
}


mcp_http_ready() {
  python3 -c 'import socket, sys; s = socket.socket(); s.settimeout(1); sys.exit(0 if s.connect_ex((sys.argv[1], int(sys.argv[2]))) == 0 else 1)' 127.0.0.1 "$MCP_HTTP_PORT" 2>/dev/null
}

verifier_ready() {
  python3 -c 'import socket, sys; s = socket.socket(); s.settimeout(1); sys.exit(0 if s.connect_ex((sys.argv[1], int(sys.argv[2]))) == 0 else 1)' 127.0.0.1 3002 2>/dev/null
}

api_http_ready() {
  python3 -c 'import socket, sys; s = socket.socket(); s.settimeout(1); sys.exit(0 if s.connect_ex((sys.argv[1], int(sys.argv[2]))) == 0 else 1)' 127.0.0.1 "$API_PORT" 2>/dev/null
}

browser_user_processes_alive() {
  [ "$BROWSER_ENABLED" = "true" ] || return 1
  python3 - "$BROWSER_UID" <<'PY_BROWSER_ALIVE'
import os
import sys

uid = int(sys.argv[1])
for entry in os.listdir("/proc"):
    if not entry.isdigit():
        continue
    try:
        status = open(f"/proc/{entry}/status", encoding="utf-8").read()
        uid_line = next(line for line in status.splitlines() if line.startswith("Uid:"))
        process_uid = int(uid_line.split()[1])
        state_line = next(line for line in status.splitlines() if line.startswith("State:"))
        if process_uid == uid and state_line.split()[1] != "Z":
            sys.exit(0)
    except (OSError, StopIteration, ValueError):
        continue
sys.exit(1)
PY_BROWSER_ALIVE
}

signal_browser_user_processes() {
  [ "$BROWSER_ENABLED" = "true" ] || return 0
  python3 - "$BROWSER_UID" "$1" <<'PY_BROWSER_SIGNAL'
import os
import signal
import sys

uid = int(sys.argv[1])
signal_number = getattr(signal, sys.argv[2])
for entry in os.listdir("/proc"):
    if not entry.isdigit():
        continue
    try:
        status = open(f"/proc/{entry}/status", encoding="utf-8").read()
        uid_line = next(line for line in status.splitlines() if line.startswith("Uid:"))
        process_uid = int(uid_line.split()[1])
        state_line = next(line for line in status.splitlines() if line.startswith("State:"))
        if process_uid == uid and state_line.split()[1] != "Z":
            os.kill(int(entry), signal_number)
    except (OSError, ProcessLookupError, PermissionError, StopIteration, ValueError):
        continue
PY_BROWSER_SIGNAL
}

chrome_cdp_ready() {
  python3 -c 'import sys, urllib.request; urllib.request.urlopen("http://127.0.0.1:" + sys.argv[1] + "/json/version", timeout=2)' "$CHROME_CDP_PORT" >/dev/null 2>&1
}

stop_children() {
  code="$1"
  trap - TERM INT

  # Chromium owns a dedicated session/process group. Stop every renderer too,
  # not just the top-level browser PID.
  signal_browser_user_processes SIGTERM || true
  for pid in "$NGINX_PID" "$API_PID" "$VERIFIER_PID" "$MCP_PID" "$WEBSOCKIFY_PID" "$VNC_PID" "$XVFB_PID" "$CHROME_PID"; do
    if alive "$pid"; then kill -TERM "$pid" 2>/dev/null || true; fi
  done

  grace=0
  while alive "$NGINX_PID" || alive "$API_PID" || alive "$VERIFIER_PID" || alive "$MCP_PID" || alive "$WEBSOCKIFY_PID" || alive "$VNC_PID" || alive "$XVFB_PID" || alive "$CHROME_PID" || browser_user_processes_alive; do
    grace=$((grace + 1))
    if [ "$grace" -ge 10 ]; then
      signal_browser_user_processes SIGKILL || true
      for pid in "$NGINX_PID" "$API_PID" "$VERIFIER_PID" "$MCP_PID" "$WEBSOCKIFY_PID" "$VNC_PID" "$XVFB_PID" "$CHROME_PID"; do
        if alive "$pid"; then kill -KILL "$pid" 2>/dev/null || true; fi
      done
      break
    fi
    sleep 1
  done

  for pid in "$NGINX_PID" "$API_PID" "$VERIFIER_PID" "$MCP_PID" "$WEBSOCKIFY_PID" "$VNC_PID" "$XVFB_PID" "$CHROME_PID"; do
    if [ -n "$pid" ]; then wait "$pid" 2>/dev/null || true; fi
  done
  exit "$code"
}

on_signal() {
  echo "buywise-backend: termination signal received, stopping children" >&2
  stop_children 0
}
trap on_signal TERM INT

if [ -z "${WEB_ORIGINS:-}" ]; then
  echo "WARN: WEB_ORIGINS is unset - cross-origin browser calls will be blocked by CORS" >&2
fi

if [ "$BROWSER_ENABLED" = "true" ]; then
  XAUTHORITY=/home/buywise-browser/.Xauthority
  BROWSER_PROFILE=/home/buywise-browser/profile
  BROWSER_START_MARKER=/home/buywise-browser/profile/.buywise-browser-started-at
  PREVIOUS_BROWSER_STARTED_AT=""
  if [ -r "$BROWSER_START_MARKER" ]; then
    IFS= read -r PREVIOUS_BROWSER_STARTED_AT < "$BROWSER_START_MARKER" || true
  fi
  BROWSER_LOG=/home/buywise-browser/chromium.log
  XVFB_LOG=/home/buywise-browser/xvfb.log
  VNC_LOG=/home/buywise-browser/x11vnc.log
  WEBSOCKIFY_LOG=/home/buywise-browser/websockify.log
  export CHROME_CDP_PORT

  # Build a private Xauthority cookie, then start Xvfb directly so the
  # supervisor tracks the actual X server PID (not an xvfb-run wrapper).
  install -o "$BROWSER_UID" -g "$BROWSER_GID" -m 0600 /dev/null "$XAUTHORITY"
  install -d -o "$BROWSER_UID" -g "$BROWSER_GID" -m 0700 "$BROWSER_PROFILE"
  install -d -o "$BROWSER_UID" -g "$BROWSER_GID" -m 0700 /home/buywise-browser/.local/share/xorg
  for log_file in "$BROWSER_LOG" "$XVFB_LOG" "$VNC_LOG" "$WEBSOCKIFY_LOG"; do
    install -o "$BROWSER_UID" -g "$BROWSER_GID" -m 0600 /dev/null "$log_file"
  done

  # Render can recreate /tmp for each instance start, so prepare the X11
  # socket directory at runtime while still root. Xvfb itself remains isolated.
  install -d -o root -g root -m 1777 /tmp/.X11-unix
  rm -f "/tmp/.X${DISPLAY#:}-lock" "/tmp/.X11-unix/X${DISPLAY#:}"
  echo "buywise-backend: prepared /tmp/.X11-unix (mode 1777)"
  launch_as_browser_user /usr/bin/id >&2
  launch_as_browser_user /usr/bin/stat -c '%A %a %U:%G %n' /tmp/.X11-unix "$XAUTHORITY" >&2
  COOKIE="$(mcookie)"
  if ! printf 'add %s MIT-MAGIC-COOKIE-1 %s\n' "$DISPLAY" "$COOKIE" | launch_as_browser_user /usr/bin/xauth -q -f "$XAUTHORITY"; then
    echo "ERROR: could not create private Xauthority cookie" >&2
    stop_children 1
  fi
  unset COOKIE
  echo "buywise-backend: starting private authenticated Xvfb display as buywise-browser"
  # Invoke setpriv/env/Xvfb as one direct background command. Avoid a
  # backgrounded shell function here: on Render the function wrapper can stay
  # attached without returning control to the supervisor before port binding.
  setpriv --reuid="$BROWSER_UID" --regid="$BROWSER_GID" --clear-groups --no-new-privs -- \
    /usr/bin/env -i \
      HOME=/home/buywise-browser \
      USER=buywise-browser \
      LOGNAME=buywise-browser \
      PATH=/usr/bin:/bin \
      LANG=C.UTF-8 \
      DISPLAY="$DISPLAY" \
      XAUTHORITY="$XAUTHORITY" \
      /usr/bin/Xvfb "$DISPLAY" \
        -auth "$XAUTHORITY" \
        -screen 0 1280x900x24 \
        -nolisten tcp \
        -noreset >> "$XVFB_LOG" 2>&1 &
  XVFB_PID=$!
  browser_process_started xvfb "$XVFB_PID"
  echo "buywise-backend: Xvfb process PID is $XVFB_PID"
  tries=0
  while [ "$tries" -lt 30 ]; do
    echo "buywise-backend: Xvfb readiness poll (attempt=$((tries + 1))/30 pid=$XVFB_PID)" >&2
    if ! alive "$XVFB_PID"; then
      echo "ERROR: tracked Xvfb PID is no longer alive" >&2
      ps -eo pid,ppid,stat,uid,args >&2 || true
      echo "Xvfb log follows:" >&2
      tail -n 80 "$XVFB_LOG" >&2 || true
      stop_children 1
    fi
    if [ -S "/tmp/.X11-unix/X${DISPLAY#:}" ]; then
      echo "buywise-backend: Xvfb display socket is ready at /tmp/.X11-unix/X${DISPLAY#:}"
      break
    fi
    tries=$((tries + 1))
    if [ "$((tries % 5))" -eq 0 ]; then
      if [ -r "/proc/$XVFB_PID/stat" ]; then
        printf 'Xvfb process state: '
        awk '{print "state=" $3, "ppid=" $4}' "/proc/$XVFB_PID/stat" >&2 || true
      else
        echo "Xvfb process no longer has a /proc entry" >&2
      fi
      ls -ld /tmp/.X11-unix >&2 || true
      ls -l "/tmp/.X11-unix/X${DISPLAY#:}" "/tmp/.X${DISPLAY#:}-lock" >&2 || true
      tail -n 20 "$XVFB_LOG" >&2 || true
      ps -eo pid,ppid,stat,uid,args >&2 || true
    fi
    sleep 1
  done
  if [ "$tries" -ge 30 ]; then
    echo "ERROR: Xvfb did not create its display socket" >&2
    tail -n 60 "$XVFB_LOG" >&2 || true
    ps -eo pid,ppid,stat,uid,args >&2 || true
    stop_children 1
  fi

  echo "buywise-backend: starting loopback-only VNC bridge as buywise-browser"
  launch_browser_session /usr/bin/x11vnc -display "$DISPLAY" -auth "$XAUTHORITY" -forever -shared -localhost -nopw -rfbport 5900 -quiet -noxdamage >> "$VNC_LOG" 2>&1 &
  VNC_PID=$!
  browser_process_started x11vnc "$VNC_PID"
  launch_browser_session /usr/bin/websockify --heartbeat=30 127.0.0.1:6080 127.0.0.1:5900 >> "$WEBSOCKIFY_LOG" 2>&1 &
  WEBSOCKIFY_PID=$!
  browser_process_started websockify "$WEBSOCKIFY_PID"
  sleep 1
  if ! alive "$VNC_PID" || ! alive "$WEBSOCKIFY_PID"; then
    echo "ERROR: private VNC/browser bridge failed to start" >&2
    tail -n 60 "$VNC_LOG" >&2 || true
    tail -n 60 "$WEBSOCKIFY_LOG" >&2 || true
    stop_children 1
  fi
fi

echo "buywise-backend: starting MCP on 127.0.0.1:$MCP_HTTP_PORT as buywise"
# Launch the Python console entrypoint directly: the supervisor tracks the
# actual long-running process and cannot mistake a short-lived shell wrapper
# for a stopped MCP server.
if ! command -v "$MCP_BIN" >/dev/null 2>&1; then
  echo "ERROR: MCP executable not found: $MCP_BIN" >&2
  stop_children 1
fi
echo "buywise-backend: MCP executable resolved to $(command -v "$MCP_BIN")"
start_mcp_as_app "$MCP_BIN" &
MCP_PID=$!
echo "buywise-backend: MCP process PID is $MCP_PID"

# MCP imports the complete connector set before its HTTP listener opens.
# Use the actual socket as the readiness signal; a short-lived launcher PID can
# disappear before FastMCP has completed initialization.
tries=0
while [ "$tries" -lt 45 ]; do
  if mcp_http_ready; then break; fi
  tries=$((tries + 1))
  sleep 2
done
if [ "$tries" -ge 45 ]; then
  echo "ERROR: MCP did not start listening within ~90s" >&2
  if [ -r "/proc/$MCP_PID/status" ]; then
    echo "MCP tracked PID state:" >&2
    sed -n '1,8p' "/proc/$MCP_PID/status" >&2 || true
  fi
  ps -eo pid,ppid,stat,uid,args >&2 || true
  stop_children 1
fi
echo "buywise-backend: MCP HTTP listener is ready on 127.0.0.1:$MCP_HTTP_PORT"

if [ "$BROWSER_ENABLED" = "true" ]; then
  echo "buywise-backend: starting isolated headed Chromium with sandbox disabled by explicit experiment"
  # This is intentionally NOT the API/MCP environment: only browser display,
  # profile and basic runtime variables cross into the separate Linux UID.
  launch_browser_session /usr/bin/chromium \
    --no-sandbox \
    --disable-dev-shm-usage \
    --disable-gpu \
    --disable-extensions \
    --disable-background-networking \
    --disable-component-update \
    --disable-default-apps \
    --disable-sync \
    --no-first-run \
    --no-default-browser-check \
    --renderer-process-limit="$CHROME_RENDERER_PROCESS_LIMIT" \
    --disable-features=Translate,BackForwardCache \
    --remote-debugging-address=127.0.0.1 \
    --remote-debugging-port="$CHROME_CDP_PORT" \
    --user-data-dir="$BROWSER_PROFILE" \
    --window-size=1280,900 \
    about:blank >> "$BROWSER_LOG" 2>&1 &
  CHROME_PID=$!
  browser_process_started chromium "$CHROME_PID"

  tries=0
  while [ "$tries" -lt 45 ]; do
    if chrome_cdp_ready; then break; fi
    tries=$((tries + 1))
    sleep 1
  done
  if [ "$tries" -ge 45 ]; then
    echo "ERROR: isolated Chrome CDP did not become ready on loopback" >&2
    if alive "$CHROME_PID"; then
      browser_process_exited chromium "$CHROME_PID" startup_cdp_timeout
    else
      browser_process_exited chromium "$CHROME_PID" process_exited_before_cdp_ready
    fi
    tail -n 100 "$BROWSER_LOG" >&2 || true
    stop_children 1
  fi

  CURRENT_BROWSER_STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ -n "$PREVIOUS_BROWSER_STARTED_AT" ]; then
    printf '{"event":"browser.process.restarted","process":"chromium","pid":%s,"previous_started_at":"%s","started_at":"%s","headless":false}\n' \
      "$CHROME_PID" "$PREVIOUS_BROWSER_STARTED_AT" "$CURRENT_BROWSER_STARTED_AT"
  fi
  printf '%s\n' "$CURRENT_BROWSER_STARTED_AT" > "$BROWSER_START_MARKER"
  chown "$BROWSER_UID:$BROWSER_GID" "$BROWSER_START_MARKER"
  chmod 0600 "$BROWSER_START_MARKER"

  # This only verifies/attaches to the already-running browser. The connector
  # wrapper refuses to spawn Chromium itself, including after an unexpected exit.
  if ! ( strip_api_only_env; launch_as_app marketplace-mcp browser start ) > "$BROWSER_RUNTIME_DIR/browser-start.log" 2>&1; then
    echo "ERROR: MCP could not attach to the supervised Chromium instance" >&2
    tail -n 40 "$BROWSER_RUNTIME_DIR/browser-start.log" >&2 || true
    stop_children 1
  fi
fi

if [ "$BROWSER_WORKER_ONLY" != "true" ]; then
  echo "buywise-backend: starting API on 127.0.0.1:$API_PORT as buywise"
  # Keep the tracked child PID attached to the Node process, not a shell wrapper.
  start_exec_as_api /bin/sh -c "exec $API_CMD" &
  API_PID=$!
  echo "buywise-backend: API process PID is $API_PID"

  if [ "${BUYWISE_ENTRYPOINT_TEST_MODE:-false}" = "true" ]; then
    echo "buywise-backend: isolated entrypoint test mode; skipping API readiness and Nginx"
    while alive "$API_PID" && alive "$MCP_PID"; do sleep 1; done
    stop_children 1
  fi

  # Wait for the API socket rather than failing on a transient launcher PID.
  tries=0
  while [ "$tries" -lt 45 ]; do
    if api_http_ready; then break; fi
    tries=$((tries + 1))
    sleep 1
  done
  if [ "$tries" -ge 45 ]; then
    echo "ERROR: API did not start listening within 45s" >&2
    if [ -r "/proc/$API_PID/status" ]; then
      echo "API tracked PID state:" >&2
      sed -n '1,8p' "/proc/$API_PID/status" >&2 || true
    fi
    ps -eo pid,ppid,stat,uid,args >&2 || true
    stop_children 1
  fi
  echo "buywise-backend: API HTTP listener is ready on 127.0.0.1:$API_PORT"
else
  echo "buywise-backend: browser-worker mode; Node API is intentionally not started"
fi

# Render may present a fresh writable /tmp at runtime even when these paths
# existed in the image. Nginx's temp paths must be recreated by the supervisor.
mkdir -p /tmp/nginx/body /tmp/nginx/proxy /tmp/nginx/fastcgi /tmp/nginx/uwsgi /tmp/nginx/scgi
chown -R www-data:www-data /tmp/nginx
chmod 0700 /tmp/nginx /tmp/nginx/body /tmp/nginx/proxy /tmp/nginx/fastcgi /tmp/nginx/uwsgi /tmp/nginx/scgi

if [ "$BROWSER_WORKER_ONLY" = "true" ]; then
  : "${BROWSER_TICKET_PUBLIC_KEY_B64:?ERROR: BROWSER_TICKET_PUBLIC_KEY_B64 is required in browser-worker mode}"
  envsubst '${PORT}' < /etc/buywise/nginx-browser-worker.conf.template > "$NGINX_CONFIG"
else
  envsubst '${PORT}' < "$NGINX_TEMPLATE" > "$NGINX_CONFIG"
fi
if [ "$BROWSER_WORKER_ONLY" = "true" ]; then
  # Worker-local ticket verifier (loopback 127.0.0.1:3002). It has the Ed25519
  # PUBLIC key only; it cannot mint tickets and never receives the API secret.
  # Replay state must survive restarts: a single-use ticket stays used after the
  # verifier process is recreated. Store it on a persistent volume (see compose).
  BROWSER_TICKET_REPLAY_DB="${BROWSER_TICKET_REPLAY_DB:-/var/lib/buywise-ticket/replay.sqlite}"
  replay_dir="$(dirname "$BROWSER_TICKET_REPLAY_DB")"
  mkdir -p "$replay_dir"
  if [ "$(id -u)" -eq 0 ]; then
    chown buywise:buywise "$replay_dir"
  fi
  chmod 0700 "$replay_dir"
  echo "buywise-backend: starting loopback browser-ticket verifier as buywise"
  start_exec_as_app /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/home/buywise LANG=C.UTF-8 \
    BROWSER_TICKET_PUBLIC_KEY_B64="$BROWSER_TICKET_PUBLIC_KEY_B64" \
    BROWSER_TICKET_AUDIENCE="$BROWSER_TICKET_AUDIENCE" \
    BROWSER_TICKET_REPLAY_DB="$BROWSER_TICKET_REPLAY_DB" \
    /usr/local/bin/node /app/apps/api/dist/browser-ticket-verifier.js &
  VERIFIER_PID=$!
  tries=0
  while [ "$tries" -lt 20 ]; do
    if verifier_ready; then break; fi
    tries=$((tries + 1))
    sleep 1
  done
  if [ "$tries" -ge 20 ] || ! alive "$VERIFIER_PID"; then
    echo "ERROR: browser-ticket verifier did not start (check BROWSER_TICKET_PUBLIC_KEY_B64, BROWSER_TICKET_AUDIENCE and the replay-state volume)" >&2
    stop_children 1
  fi
fi

echo "buywise-backend: starting public Nginx listener on 0.0.0.0:$PORT"
nginx -c "$NGINX_CONFIG" -g 'daemon off;' &
NGINX_PID=$!
sleep 1
if ! alive "$NGINX_PID"; then
  echo "ERROR: Nginx exited during startup" >&2
  stop_children 1
fi

echo "buywise-backend: ready (MCP app UID; Chrome/Xvfb/VNC isolated browser UID; CDP/VNC loopback-only; Nginx public)"
memory_snapshot
if [ "$BROWSER_WORKER_ONLY" = "true" ]; then
  memory_sample_elapsed=0
  while alive "$NGINX_PID" && mcp_http_ready && alive "$VERIFIER_PID"; do
    if [ "$BROWSER_ENABLED" = "true" ] && ! check_browser_children; then
      echo "ERROR: supervised browser/display/bridge process exited; restarting the service is safer than an in-process browser fallback" >&2
      stop_children 1
    fi
    sleep 2
    memory_sample_elapsed=$((memory_sample_elapsed + 2))
    if [ "$memory_sample_elapsed" -ge 60 ]; then
      memory_snapshot
      memory_sample_elapsed=0
    fi
  done
  if ! alive "$NGINX_PID"; then echo "ERROR: Nginx exited" >&2
  else echo "ERROR: MCP HTTP listener stopped responding" >&2
  fi
  stop_children 1
fi
memory_sample_elapsed=0
while alive "$NGINX_PID" && api_http_ready && mcp_http_ready; do
  if [ "$BROWSER_ENABLED" = "true" ] && ! check_browser_children; then
    echo "ERROR: supervised browser/display/bridge process exited; restarting the service is safer than an in-process browser fallback" >&2
    stop_children 1
  fi
  sleep 2
  memory_sample_elapsed=$((memory_sample_elapsed + 2))
  if [ "$memory_sample_elapsed" -ge 60 ]; then
    memory_snapshot
    memory_sample_elapsed=0
  fi
done

if ! alive "$NGINX_PID"; then echo "ERROR: Nginx exited" >&2
elif ! api_http_ready; then echo "ERROR: API HTTP listener stopped responding" >&2
else echo "ERROR: MCP HTTP listener stopped responding" >&2
fi
stop_children 1
