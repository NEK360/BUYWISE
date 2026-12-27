#!/bin/sh
# BUYWISE free backend: loopback-only MCP/API/browser, public Nginx only.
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
export BROWSER_ENABLED
NGINX_CONFIG=/tmp/buywise-nginx.conf
NGINX_TEMPLATE=/etc/buywise/nginx.conf.template
BROWSER_RUNTIME_DIR="${BROWSER_RUNTIME_DIR:-/run/buywise}"

mkdir -p "$BROWSER_RUNTIME_DIR"
if [ "$BROWSER_ENABLED" = "true" ]; then
  : "${BROWSER_ACCESS_PASSWORD:?ERROR: BROWSER_ACCESS_PASSWORD is required when BROWSER_ENABLED=true}"
  export CHROME_HEADLESS=0
  export CHROME_STEALTH=0
  export CHROME_CDP_HOST=127.0.0.1
  export CHROME_CDP_PORT="${CHROME_CDP_PORT:-9222}"
  export CHROME_SCRAPING_PROFILE="${CHROME_SCRAPING_PROFILE:-/tmp/buywise-chrome-profile}"
  export CHROME_BINARY="${CHROME_BINARY:-/usr/local/bin/buywise-chromium}"

  umask 077
  mkdir -p "$CHROME_SCRAPING_PROFILE"
  # htpasswd reads the secret on stdin; it is never passed in process argv.
  printf '%s\n' "$BROWSER_ACCESS_PASSWORD" | htpasswd -ni -B buywise > /run/buywise/browser.htpasswd
  chmod 0600 /run/buywise/browser.htpasswd
  unset BROWSER_ACCESS_PASSWORD
  cat > "$BROWSER_RUNTIME_DIR/browser-locations.conf" <<'NGINX_BROWSER'
    location = /browser { return 301 /browser/; }
    location = /browser/websockify {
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
      auth_basic "BUYWISE private browser";
      auth_basic_user_file /run/buywise/browser.htpasswd;
      alias /usr/share/novnc/;
      index vnc.html;
      try_files $request_filename $request_filename/ =404;
    }
NGINX_BROWSER
else
  export WB_DOM_FALLBACK=0
  cat > "$BROWSER_RUNTIME_DIR/browser-locations.conf" <<'NGINX_DISABLED'
    location ^~ /browser/ { return 404; }
    location = /browser { return 404; }
NGINX_DISABLED
fi
if [ "$BROWSER_ENABLED" = "true" ]; then
  export WB_DOM_FALLBACK=1
  echo "Wildberries forced to public API; Chrome/CDP fallback enabled" >&2
else
  echo "Wildberries forced to public API; Chrome/CDP fallback disabled" >&2
fi

MCP_BIN="${COMPARE_MCP_BIN:-compare-mcp}"
API_CMD="${BUYWISE_API_CMD:-node apps/api/dist/index.js}"
MCP_PID=""
API_PID=""
NGINX_PID=""
XVFB_PID=""
VNC_PID=""
WEBSOCKIFY_PID=""

if [ -z "${WEB_ORIGINS:-}" ]; then
  echo "WARN: WEB_ORIGINS is unset - cross-origin browser calls will be blocked by CORS" >&2
fi

alive() {
  [ -n "$1" ] && kill -0 "$1" 2>/dev/null
}

stop_children() {
  code="$1"
  trap - TERM INT
  for pid in "$NGINX_PID" "$API_PID" "$MCP_PID" "$WEBSOCKIFY_PID" "$VNC_PID" "$XVFB_PID"; do
    if alive "$pid"; then kill -TERM "$pid" 2>/dev/null || true; fi
  done
  grace=0
  while alive "$NGINX_PID" || alive "$API_PID" || alive "$MCP_PID" || alive "$WEBSOCKIFY_PID" || alive "$VNC_PID" || alive "$XVFB_PID"; do
    grace=$((grace + 1))
    if [ "$grace" -ge 10 ]; then
      for pid in "$NGINX_PID" "$API_PID" "$MCP_PID" "$WEBSOCKIFY_PID" "$VNC_PID" "$XVFB_PID"; do
        if alive "$pid"; then kill -KILL "$pid" 2>/dev/null || true; fi
      done
      break
    fi
    sleep 1
  done
  for pid in "$NGINX_PID" "$API_PID" "$MCP_PID" "$WEBSOCKIFY_PID" "$VNC_PID" "$XVFB_PID"; do
    if [ -n "$pid" ]; then wait "$pid" 2>/dev/null || true; fi
  done
  exit "$code"
}

on_signal() {
  echo "buywise-backend: termination signal received, stopping children" >&2
  stop_children 0
}
trap on_signal TERM INT

if [ "$BROWSER_ENABLED" = "true" ]; then
  echo "buywise-backend: starting private Xvfb display"
  Xvfb "$DISPLAY" -screen 0 1280x900x24 -nolisten tcp -noreset -ac &
  XVFB_PID=$!
  tries=0
  while [ "$tries" -lt 30 ]; do
    if ! alive "$XVFB_PID"; then
      echo "ERROR: Xvfb exited during startup" >&2
      stop_children 1
    fi
    if [ -S "/tmp/.X11-unix/X${DISPLAY#:}" ]; then break; fi
    tries=$((tries + 1))
    sleep 1
  done
  if [ "$tries" -ge 30 ]; then
    echo "ERROR: Xvfb did not create its display socket" >&2
    stop_children 1
  fi

  echo "buywise-backend: starting loopback-only VNC bridge"
  x11vnc -display "$DISPLAY" -forever -shared -localhost -nopw -rfbport 5900 -quiet -noxdamage &
  VNC_PID=$!
  websockify --heartbeat=30 127.0.0.1:6080 127.0.0.1:5900 &
  WEBSOCKIFY_PID=$!
  sleep 1
  if ! alive "$VNC_PID" || ! alive "$WEBSOCKIFY_PID"; then
    echo "ERROR: private VNC/browser bridge failed to start" >&2
    stop_children 1
  fi
fi

echo "buywise-backend: starting MCP on 127.0.0.1:$MCP_HTTP_PORT"
# shellcheck disable=SC2086: intentional word splitting for test override
$MCP_BIN &
MCP_PID=$!

tries=0
while [ "$tries" -lt 45 ]; do
  if ! alive "$MCP_PID"; then
    echo "ERROR: MCP process exited during startup" >&2
    stop_children 1
  fi
  if python3 -c 'import socket, sys; s = socket.socket(); s.settimeout(1); sys.exit(0 if s.connect_ex((sys.argv[1], int(sys.argv[2]))) == 0 else 1)' 127.0.0.1 "$MCP_HTTP_PORT" 2>/dev/null; then break; fi
  tries=$((tries + 1))
  sleep 2
done
if [ "$tries" -ge 45 ]; then
  echo "ERROR: MCP did not start listening within ~90s" >&2
  stop_children 1
fi

if [ "$BROWSER_ENABLED" = "true" ]; then
  echo "buywise-backend: starting headed Chrome; user login/challenges stay manual"
  umask 077
  : > /tmp/buywise-chromium.log
  chmod 0600 /tmp/buywise-chromium.log
  if ! marketplace-mcp browser start > /tmp/buywise-browser-start.log 2>&1; then
    echo "ERROR: browser start failed" >&2
    tail -n 25 /tmp/buywise-browser-start.log >&2 || true
    if [ -s /tmp/buywise-chromium.log ]; then
      echo "Chromium startup diagnostics (ephemeral, private):" >&2
      tail -n 100 /tmp/buywise-chromium.log >&2 || true
    else
      echo "Chromium did not write diagnostics; check executable and profile permissions." >&2
    fi
    stop_children 1
  fi
  tries=0
  while [ "$tries" -lt 30 ]; do
    if python3 -c 'import urllib.request; urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=2)' >/dev/null 2>&1; then break; fi
    tries=$((tries + 1))
    sleep 1
  done
  if [ "$tries" -ge 30 ]; then
    echo "ERROR: Chrome CDP did not become ready on loopback" >&2
    stop_children 1
  fi
fi

echo "buywise-backend: starting API on 127.0.0.1:$API_PORT"
# shellcheck disable=SC2086: intentional word splitting for test override
$API_CMD &
API_PID=$!

if [ "${BUYWISE_ENTRYPOINT_TEST_MODE:-false}" = "true" ]; then
  echo "buywise-backend: isolated entrypoint test mode; skipping API readiness and Nginx"
  while alive "$API_PID" && alive "$MCP_PID"; do sleep 1; done
  stop_children 1
fi

tries=0
while [ "$tries" -lt 45 ]; do
  if ! alive "$API_PID"; then
    echo "ERROR: API process exited during startup" >&2
    stop_children 1
  fi
  if python3 -c 'import socket, sys; s = socket.socket(); s.settimeout(1); sys.exit(0 if s.connect_ex((sys.argv[1], int(sys.argv[2]))) == 0 else 1)' 127.0.0.1 "$API_PORT" 2>/dev/null; then break; fi
  tries=$((tries + 1))
  sleep 1
done
if [ "$tries" -ge 45 ]; then
  echo "ERROR: API did not start listening within 45s" >&2
  stop_children 1
fi

envsubst '${PORT}' < "$NGINX_TEMPLATE" > "$NGINX_CONFIG"
echo "buywise-backend: starting public Nginx listener on 0.0.0.0:$PORT"
nginx -c "$NGINX_CONFIG" -g 'daemon off;' &
NGINX_PID=$!
sleep 1
if ! alive "$NGINX_PID"; then
  echo "ERROR: Nginx exited during startup" >&2
  stop_children 1
fi

echo "buywise-backend: ready (API/MCP/CDP/VNC loopback-only; Nginx is the only public listener)"
while alive "$NGINX_PID" && alive "$API_PID" && alive "$MCP_PID"; do
  if [ "$BROWSER_ENABLED" = "true" ] && { ! alive "$XVFB_PID" || ! alive "$VNC_PID" || ! alive "$WEBSOCKIFY_PID"; }; then
    echo "ERROR: browser display or private bridge exited" >&2
    stop_children 1
  fi
  sleep 2
done

if ! alive "$NGINX_PID"; then echo "ERROR: Nginx exited" >&2
elif ! alive "$API_PID"; then echo "ERROR: API exited" >&2
else echo "ERROR: MCP exited" >&2
fi
stop_children 1
