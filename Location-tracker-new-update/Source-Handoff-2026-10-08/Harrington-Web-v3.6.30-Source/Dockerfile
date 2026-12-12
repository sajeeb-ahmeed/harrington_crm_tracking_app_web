# Harrington CRM (tracker web) — Coolify / Docker image
# Source: Harrington-Web-v3.6.30-Source (Next.js 16, Node >= 22, MySQL, Socket.io)
#
# HOW TO USE (see coolify-notes.md):
#   This file must live at the ROOT of the web source folder that Coolify
#   builds from, i.e. next to package.json in
#   Location-tracker-new-update/Source-Handoff-2026-10-08/Harrington-Web-v3.6.30-Source/
#   It is NOT in the repo yet — commit it there (with .dockerignore) before
#   pointing Coolify at the repo. Do not put any password/key/secret in it.
#
# Build:  npm ci -> npm run build  ("next build && npm run build:server")
# Run:    node app.js  (imports ./dist/server.mjs, custom Express + Socket.io
#         server, single process only — never scale this to more than 1 replica)
# Port:   3000, bound to 0.0.0.0 (Coolify's proxy reaches the container on its
#         own network; 127.0.0.1 would refuse the proxy's connections).

# ---------- Stage 1: dependencies (full toolchain, for the build) ----------
FROM node:22-bookworm AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Full install (devDependencies included): the build needs typescript/esbuild.
# --include=dev forces devDeps even if NODE_ENV=production leaks into the
# build environment (Coolify warns it skips devDeps otherwise).
RUN npm ci --no-audit --no-fund --include=dev

# ---------- Stage 2: build ----------
FROM node:22-bookworm AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_* values are inlined into the client bundle at BUILD time.
# They must be passed as Coolify Build Arguments; changing them later
# requires a rebuild/redeploy — a runtime env change alone will NOT work.
ARG NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=""
ARG NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=""
ENV NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=$NEXT_PUBLIC_GOOGLE_MAPS_API_KEY \
    NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=$NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID \
    NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build
# Drop devDependencies for the runtime image.
RUN npm prune --omit=dev --no-audit --no-fund

# ---------- Stage 3: production runtime ----------
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    BIND_HOST=0.0.0.0 \
    UPLOAD_ROOT=/app/storage/uploads
# Coolify's own health probe runs curl inside the container.
RUN apt-get update  && apt-get install -y --no-install-recommends curl ca-certificates tzdata  && rm -rf /var/lib/apt/lists/*
COPY --from=builder --chown=node:node /app/package.json ./package.json
# next.config.ts is read at runtime: it sets the versioned asset prefix that the
# built pages link to (/__harrington-assets/v<version>/) and the security headers.
COPY --from=builder --chown=node:node /app/next.config.ts ./next.config.ts
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/.next ./.next
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/app.js ./app.js
# Persistent storage for profile photos + chat attachments (db/gridfs.ts
# writes files under UPLOAD_ROOT). Mount a Coolify persistent volume at
# /app/storage — without it every redeploy wipes all uploaded files.
RUN mkdir -p /app/storage/uploads && chown -R node:node /app/storage /app/.next
USER node
EXPOSE 3000
# /api/health returns 503 until MySQL is reachable (it calls ensureDatabase),
# so give the container a long start period: first boot also creates DB
# indexes, which the guide says can take minutes on a large database.
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "app.js"]
