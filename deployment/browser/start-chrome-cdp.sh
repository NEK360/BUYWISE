#!/bin/sh
set -eu

PORT_VALUE="${PORT:-9222}"
case "$PORT_VALUE" in
  ''|*[!0-9]*) echo "PORT must be a numeric TCP port" >&2; exit 2 ;;
esac
if [ "$PORT_VALUE" -lt 1 ] || [ "$PORT_VALUE" -gt 65535 ]; then
  echo "PORT must be between 1 and 65535" >&2
  exit 2
fi

PROFILE="${CHROME_SCRAPING_PROFILE:-/tmp/buywise-chrome-profile}"
mkdir -p "$PROFILE"

# Use a headed browser on a virtual display. Do not switch to headless mode:
# some sources handle that differently. The CDP listener binds to the service
# interface so the API can reach it over Render's private network. The service
# itself must remain a Render Private Service (never a public Web Service).
exec xvfb-run --auto-servernum \
  --server-args="-screen 0 1280x900x24 -nolisten tcp -noreset" \
  chromium \
    --remote-debugging-address=0.0.0.0 \
    --remote-debugging-port="$PORT_VALUE" \
    --user-data-dir="$PROFILE" \
    --no-first-run \
    --no-default-browser-check \
    --disable-dev-shm-usage \
    --disable-gpu \
    --window-size=1280,900 \
    about:blank
