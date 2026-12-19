# Edgeless Chromium kiosk for the Cubecloud console shell.
#
# The console kernel serves the browser shell on 127.0.0.1:6770. This image
# supplies a dedicated, chrome-free viewer for a kiosk monitor or a noVNC
# browser tab:
#
#   Xvfb (:99)  ->  Chromium --app=<console> --kiosk
#   matchbox    ->  window manager so --kiosk fills the whole Xvfb screen
#                   (a bare Xvfb has no WM and Chromium falls back to a
#                   1050x880 clip on a 1440x900 screen)
#   x11vnc      ->  loopback only (never published)
#   websockify  ->  noVNC on :6080 (published loopback-only by compose)
#   socat       ->  127.0.0.1:6770 inside this container forwards to the
#                   console service on the stack network
#                   (KIOSK_UPSTREAM_HOST:6770; `console-backend` for core,
#                   `pod` for full)
#   socat       ->  127.0.0.1:3900 forwards to the Helix Foundry UI service
#                   (KIOSK_FOUNDRY_UPSTREAM:3000; `site` for full, empty in
#                   core) because the console opens http://localhost:3900
#
# The forwarder is why the kernel's origin gate works unmodified: the page
# loads as http://127.0.0.1:6770, which is the exact origin the kernel
# already allows for its own listening port.
#
# No credentials are baked into this image. The operator signs in through
# the page (over the kiosk display or noVNC) like any other browser; the
# operator token never appears in this container's environment or files.

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium \
      xvfb \
      x11vnc \
      novnc \
      websockify \
      socat \
      matchbox-window-manager \
      fonts-dejavu-core \
      ca-certificates \
      curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /tmp/.X11-unix /home/kiosk \
    && chmod 1777 /tmp/.X11-unix \
    && chown 1000:1000 /home/kiosk

COPY agent-desktop/console-kiosk/entrypoint.sh /usr/local/bin/console-kiosk-entrypoint.sh
RUN chmod 0755 /usr/local/bin/console-kiosk-entrypoint.sh

ENV HOME=/home/kiosk \
    KIOSK_CONSOLE_PORT=6770 \
    KIOSK_UPSTREAM_HOST=console-backend \
    KIOSK_UPSTREAM_PORT=6770 \
    KIOSK_NOVNC_PORT=6080 \
    KIOSK_CDP_PORT=9222 \
    KIOSK_HEALTH_FILE=/tmp/kiosk-ready

USER 1000:1000

# Healthy means Chromium actually loaded the console page: the entrypoint
# writes the marker only after the DevTools endpoint reports a page at the
# forwarded console origin. A running Xvfb with a broken URL is unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD test -f "${KIOSK_HEALTH_FILE}" || exit 1

EXPOSE 6080

ENTRYPOINT ["/usr/local/bin/console-kiosk-entrypoint.sh"]
