#!/bin/sh
# Start the edgeless console kiosk: Xvfb + loopback forwarder + Chromium
# (--app, --kiosk) + x11vnc + noVNC. See console-kiosk/Dockerfile.

set -eu

KIOSK_PORT="${KIOSK_CONSOLE_PORT:-6770}"
UPSTREAM_HOST="${KIOSK_UPSTREAM_HOST:-console-backend}"
UPSTREAM_PORT="${KIOSK_UPSTREAM_PORT:-6770}"
# Helix Foundry's UI is opened by the console at http://localhost:3900 inside
# this browser. The page's own origin is 127.0.0.1:6770, so without a
# forwarder that popup loads chromewebdata (ERR_CONNECTION_REFUSED). Set
# KIOSK_FOUNDRY_UPSTREAM to the Foundry site service on the stack network;
# leave it empty on a lane with no Foundry (core mode) to skip the forwarder.
FOUNDRY_PORT="${KIOSK_FOUNDRY_PORT:-3900}"
FOUNDRY_UPSTREAM_HOST="${KIOSK_FOUNDRY_UPSTREAM:-}"
FOUNDRY_UPSTREAM_PORT="${KIOSK_FOUNDRY_UPSTREAM_PORT:-3000}"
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

# The console's Foundry screen opens http://localhost:3900/... (Foundry's own
# site origin). Forward that loopback port to the site service so the popup
# loads instead of showing ERR_CONNECTION_REFUSED.
if [ -n "${FOUNDRY_UPSTREAM_HOST}" ]; then
  socat "TCP-LISTEN:${FOUNDRY_PORT},fork,reuseaddr,bind=127.0.0.1" \
    "TCP:${FOUNDRY_UPSTREAM_HOST}:${FOUNDRY_UPSTREAM_PORT}" &
  pids="${pids} $!"
fi

sleep 1

# A bare Xvfb has no window manager, and Chromium's --kiosk window sizing
# depends on the WM's _NET_WORKAREA hints: without one the window falls back
# to a default 1050x880 clip instead of the full 1440x900 screen, which hid
# the lower half of the Runtime Hub (Foundry / Tools cards) below the fold.
# matchbox-window-manager -use_titlebar no is a titlebar-free WM: it makes
# --kiosk fill the screen and puts no chrome around the two windows (the
# console app window and the Foundry popup).
matchbox-window-manager -use_titlebar no &
pids="${pids} $!"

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
