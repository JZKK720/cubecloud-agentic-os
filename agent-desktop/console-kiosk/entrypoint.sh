#!/bin/sh
# Start the edgeless console kiosk: Xvfb + loopback forwarder + Chromium
# (--app, --kiosk) + x11vnc + noVNC. See console-kiosk/Dockerfile.

set -eu

KIOSK_PORT="${KIOSK_CONSOLE_PORT:-6770}"
UPSTREAM_HOST="${KIOSK_UPSTREAM_HOST:-console-backend}"
UPSTREAM_PORT="${KIOSK_UPSTREAM_PORT:-6770}"
DISPLAY_NUM="${KIOSK_DISPLAY:-99}"
SCREEN="${KIOSK_SCREEN:-1440x900x24}"
NOVNC_PORT="${KIOSK_NOVNC_PORT:-6080}"
VNC_PORT="${KIOSK_VNC_PORT:-5900}"
CDP_PORT="${KIOSK_CDP_PORT:-9222}"
HEALTH_FILE="${KIOSK_HEALTH_FILE:-/tmp/kiosk-ready}"
KIOSK_URL="http://127.0.0.1:${KIOSK_PORT}"

export DISPLAY=":${DISPLAY_NUM}"
rm -f "${HEALTH_FILE}"

pids=""
cleanup() {
  for pid in ${pids}; do
    kill "${pid}" 2>/dev/null || true
  done
}
trap cleanup INT TERM

Xvfb "${DISPLAY}" -screen 0 "${SCREEN}" -nolisten tcp &
pids="${pids} $!"

# Make the console reachable as http://127.0.0.1:6770 inside this container.
# The kernel only accepts its own loopback origin, so the page must load from
# this exact origin; anything else is refused with 403.
socat "TCP-LISTEN:${KIOSK_PORT},fork,reuseaddr,bind=127.0.0.1" \
  "TCP:${UPSTREAM_HOST}:${UPSTREAM_PORT}" &
pids="${pids} $!"

sleep 1

# Loopback-only VNC, bridged to noVNC for a normal browser tab.
x11vnc -display "${DISPLAY}" -forever -shared -localhost \
  -rfbport "${VNC_PORT}" -nopw -quiet &
pids="${pids} $!"
websockify --web /usr/share/novnc "${NOVNC_PORT}" "127.0.0.1:${VNC_PORT}" &
pids="${pids} $!"

# Wait briefly for the forwarder to reach a running console before opening
# the page; if it never comes up Chromium still starts (and reports the error
# page) rather than leaving the screen blank.
attempts=0
while [ "${attempts}" -lt 30 ]; do
  if curl -fsS "http://127.0.0.1:${KIOSK_PORT}/health" >/dev/null 2>&1; then
    break
  fi
  attempts=$((attempts + 1))
  sleep 1
done

# Edgeless window: --kiosk removes every toolbar and --app points at the
# console shell itself, so there is no tab strip, address bar, or menu.
# --no-sandbox is required inside a container: user namespaces are not
# available, so Chromium's setuid sandbox cannot start.
chromium \
  --no-sandbox \
  --disable-gpu \
  --disable-dev-shm-usage \
  --no-first-run \
  --no-default-browser-check \
  --user-data-dir=/tmp/chrome-profile \
  --remote-debugging-port="${CDP_PORT}" \
  --remote-debugging-address=127.0.0.1 \
  --kiosk \
  --app="${KIOSK_URL}" \
  >/tmp/chromium.log 2>&1 &
pids="${pids} $!"

# Mark ready only once Chromium has a page at the console origin. A running
# Xvfb with a failed load stays unhealthy so the operator sees it.
attempts=0
while [ "${attempts}" -lt 60 ]; do
  if curl -fsS "http://127.0.0.1:${CDP_PORT}/json/list" 2>/dev/null \
    | grep -q "127.0.0.1:${KIOSK_PORT}"; then
    touch "${HEALTH_FILE}"
    break
  fi
  attempts=$((attempts + 1))
  sleep 1
done

wait
