# Shared build context: repository root.

FROM node:25-slim AS build
RUN npm install -g pnpm@12 --no-fund --no-audit
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @voicenotes/web build

FROM node:25-slim AS runtime
RUN npm install -g pnpm@12 --no-fund --no-audit
WORKDIR /repo
COPY --from=build --chown=node:node /repo ./
ENV NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "--filter", "@voicenotes/web", "start"]
