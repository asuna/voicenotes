# Shared build context: repository root.
# API + Worker share one image (same runtime deps, ffmpeg included).

FROM node:25-slim AS build
RUN npm install -g pnpm@12 --no-fund --no-audit
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile

FROM node:25-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12 --no-fund --no-audit
# Non-root runtime (spec: API/Worker/FFmpeg never run as root). The media root
# is pre-created with node ownership so named volumes inherit it.
RUN mkdir -p /data/media && chown -R node:node /data
WORKDIR /repo
COPY --from=build --chown=node:node /repo ./
USER node
ENV NODE_ENV=production
ENV MEDIA_ROOT=/data/media

