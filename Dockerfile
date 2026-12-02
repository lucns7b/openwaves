FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
WORKDIR /app
ENV WRANGLER_SEND_METRICS=false CI=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --no-fund --no-audit
COPY index.html vite.config.ts wrangler.jsonc ./
COPY web ./web
COPY studio/static/player-shared.* ./studio/static/
COPY public ./public
COPY worker ./worker
COPY migrations ./migrations
COPY scripts/dev.mjs ./scripts/dev.mjs
COPY scripts/tunnel-proxy.mjs ./scripts/tunnel-proxy.mjs
RUN npm run build
ENV OPENWAVES_PREBUILT=1 OPENWAVES_CONTAINER=1 OPENWAVES_WORKER_HOME=/state OPENWAVES_ADMIN_TOKEN_FILE=/bridge/admin-token
CMD ["node","scripts/dev.mjs"]
