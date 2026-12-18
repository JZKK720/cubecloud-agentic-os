# console-backend kernel image — C2 (doctrine §3).
#
# Two stages:
#
#   renderer-builder — installs agent-desktop from its OWN lockfile
#                      (agent-desktop is a STANDALONE npm project, not a
#                      root workspace: root `workspaces` only covers
#                      packages/*), builds the browser shell with the
#                      repo's electron-vite, and prunes the packages
#                      that only exist to package an Electron app.
#   runtime          — node:24-alpine + the kernel sources + the built
#                      renderer + agent-desktop's node_modules, pruned of
#                      the build-only toolchain. No Electron, no build
#                      tooling in the final image.
#
# Build (from the monorepo root — the context must contain packages/ and
# agent-desktop/):
#
#   docker build -t cubecloud-console-backend:latest \
#                -f agent-desktop/console-backend/Dockerfile .
#
# The kernel boots with node --experimental-strip-types (no TS build
# step, C0 finding); register-loader.mjs rewrites the repo's
# extensionless TS imports to .ts siblings at import time (and redirects
# a bare `electron` import to the local stub).

# ── renderer-builder ────────────────────────────────────────────────
# agent-desktop is a STANDALONE npm project, not a root workspace, so it
# installs from its OWN lockfile here. `npm ci --ignore-scripts` skips
# electron's and electron-builder's postinstall (no display / no wine in
# a plain node container); better-sqlite3 is then rebuilt against musl.
#
# @rollup/rollup-linux-x64-musl + @esbuild/linux-x64 are installed
# explicitly: npm's optional-dependencies bug means a lockfile resolved
# on Windows omits the linux/musl native binaries (vite needs both).
#
# The electron family is pruned for space — but **@electron-toolkit is
# KEPT**: tsconfig.node.json extends
# @electron-toolkit/tsconfig/tsconfig.node.json, which vite resolves
# while transforming src/main/*.
FROM node:24-alpine AS renderer-builder
WORKDIR /build
# better-sqlite3 is a native module. Its prebuilt binary is fetched from GitHub,
# and when that fetch times out npm falls back to `node-gyp rebuild`, which needs
# a toolchain the alpine image does not ship. Without these three packages a
# flaky network fails the whole image build at `npm rebuild better-sqlite3`
# (measured twice on 2026-11-03). With them the fallback compiles and the build
# stops depending on that download succeeding.
RUN apk add --no-cache python3 make g++
# Root workspace install FIRST: it creates the
# node_modules/@cubecloud/platform-core workspace symlink that
# src/main/* imports. electron-vite build compiles main+preload too, so
# rollup must be able to resolve that bare specifier. tsconfig.base.json
# is also needed: packages/platform-core/tsconfig.json extends it, and
# vite reads the extends chain while transforming platform-core/src.
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/platform-core/ packages/platform-core/
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY agent-desktop/ agent-desktop/
RUN cd agent-desktop \
 && npm ci --ignore-scripts --no-audit --no-fund \
 && npm rebuild better-sqlite3 \
 && npm install --no-save --no-audit --no-fund \
      @rollup/rollup-linux-x64-musl @esbuild/linux-x64 \
 && rm -rf node_modules/electron-builder node_modules/electron-updater
# NOTE: node_modules/electron and node_modules/@electron-toolkit are
# deliberately KEPT through the build — electron-vite calls
# `require.resolve("electron")` (getElectronMajorVer) and reads
# `@electron-toolkit/tsconfig/tsconfig.node.json` via tsconfig `extends`.
# Pruning either before the build fails it. With `--ignore-scripts` the
# electron package is just its JS wrapper (no downloaded binary). Both
# are pruned in the runtime stage, which never builds anything.
# electron-vite build only needs vite + the react/tailwind plugins, all
# still present after the electron-family prune. electron itself is only
# needed for runtime packaging, which this image never does.
RUN cd agent-desktop && npm exec electron-vite build \
 && test -f out/renderer/index.html \
 || (echo "ERROR: renderer bundle missing after electron-vite build" && exit 1)

# ── runtime ─────────────────────────────────────────────────────────
FROM node:24-alpine AS runtime
WORKDIR /app

# openssh-client: the kernel drives SSH through the `ssh` binary (`ssh-remote.ts`
# spawns it; there is no ssh2 npm dependency), so without this the entire
# remote-mode branch of Settings has nothing to call. The handlers that
# delegate straight to a local function then read and write the LOCAL profile
# while the operator's connection mode says ssh — which reads as "Settings is
# broken". Measured 2026-11-03: the image had no `ssh`, so `conn.mode === "ssh"`
# was honoured only by the Electron shell.
RUN apk add --no-cache openssh-client

# The profile directory must exist in the image and be owned by the runtime uid.
# Docker initialises a NAMED VOLUME from the image path, ownership included, so
# this single line is what makes `console-data` writable. Without it Docker
# creates the volume empty and root-owned (0755); Compose defaults the runtime
# to 1000:1000 and an opted-in bind mount can override CONSOLE_UID/GID. A
# mismatched runtime cannot write /data/hermes, which surfaces as Settings
# silently refusing to save and `setLocale` returning 500 at boot. Measured
# 2026-11-03 on a fresh stack.
RUN mkdir -p /data/hermes && chown -R 1000:1000 /data/hermes

# Sources the kernel imports (Electron-free families + shared contracts),
# the kernel itself, and the built browser shell.
COPY agent-desktop/console-backend/ ./console-backend/
COPY agent-desktop/src/main/ ./src/main/
COPY agent-desktop/src/shared/ ./src/shared/
# platform-core must NOT live under node_modules: node 24 refuses to
# --experimental-strip-types a .ts file whose realpath is inside
# node_modules (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING). Land the
# source at /app/packages and expose it to the bare specifier through a
# SYMLINK — node resolves the symlink to its realpath (/app/packages/…,
# outside node_modules), so stripping is allowed and the import works.
COPY packages/platform-core/ /app/packages/platform-core/
COPY --from=renderer-builder /build/agent-desktop/out/renderer/ ./out/renderer/
# agent-desktop's runtime deps (better-sqlite3 for the kernel's memory /
# sessions modules + the electron-free families the kernel imports).
COPY --from=renderer-builder /build/agent-desktop/node_modules/ ./node_modules/
COPY agent-desktop/package.json ./package.json
# The workspace symlink MUST be created AFTER the node_modules copy above.
#
# It used to be created before, and the builder's own node_modules carries
# `@cubecloud/platform-core -> ../../../packages/platform-core`, a RELATIVE
# link that meant /app/packages/… in the builder but resolved to /packages/…
# here. Copying overwrote the absolute link with the broken relative one, so
# the kernel died on boot with ERR_MODULE_NOT_FOUND for @cubecloud/platform-core
# while the image built cleanly. The container had never actually started.
RUN mkdir -p /app/node_modules/@cubecloud \
 && rm -rf /app/node_modules/@cubecloud/platform-core \
 && ln -s /app/packages/platform-core /app/node_modules/@cubecloud/platform-core
# Prune the build-only toolchain the kernel never uses at run time.
RUN rm -rf node_modules/electron node_modules/electron-builder \
           node_modules/electron-updater node_modules/@electron-toolkit \
           node_modules/electron-vite node_modules/vite node_modules/rollup \
           node_modules/esbuild

# Bind 0.0.0.0 inside the container by default: a port mapping forwards to the
# container's eth0, not to its loopback, so a 127.0.0.1 bind makes the image
# unreachable from the host while the in-container healthcheck still passes.
# The compose file sets this explicitly already; put it here so a bare
# `docker run -p 6770:6770 cubecloud-console-backend` works too. The operator
# can still narrow it to 127.0.0.1 when fronting the container with a socket proxy.
ENV CONSOLE_KERNEL_HOST=0.0.0.0 \
    CONSOLE_KERNEL_PORT=6770 \
    HERMES_HOME=/data/hermes \
    FOUNDRY_MCP_HOST=0.0.0.0 \
    FOUNDRY_MCP_PORT=6785 \
    FOUNDRY_MCP_HOST_PORT=6786 \
    OPENVIKING_MCP_HOST=0.0.0.0 \
    OPENVIKING_MCP_PORT=6787 \
    OPENVIKING_MCP_HOST_PORT=6787 \
    NODE_ENV=production
EXPOSE 6770 6785 6787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.CONSOLE_KERNEL_PORT||6770)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Node strips types natively at import; no build step needed (C0 finding).
CMD ["node", "--experimental-strip-types", "--import", "file:///app/console-backend/register-loader.mjs", "console-backend/server.ts"]