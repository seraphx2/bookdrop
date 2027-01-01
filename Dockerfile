# syntax=docker/dockerfile:1

FROM node:24-slim AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN npm install

COPY packages/shared ./packages/shared
COPY apps/server ./apps/server
COPY apps/web ./apps/web

RUN npm run build

# ------------------------------------------------------------------
# Runtime image with headless Calibre CLI (ebook-convert, ebook-meta)
# ------------------------------------------------------------------
FROM node:24-slim AS runtime

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    PORT=8585 \
    OPDS_PORT=8586 \
    HOST=0.0.0.0 \
    CONFIG_DIR=/config \
    EBOOKS_DIR=/media/ebooks \
    AUDIOBOOKS_DIR=/media/audiobooks \
    QT_QPA_PLATFORM=offscreen

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      tini \
      curl \
      calibre \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN npm install --omit=dev --workspace=@bookdrop/shared --workspace=@bookdrop/server

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /config /media/ebooks /media/audiobooks

EXPOSE 8585 8586

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8585/api/health || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/server/dist/index.js"]
