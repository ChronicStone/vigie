# The build compiles Vigie to one executable. The image that runs holds that file and no Bun.
# Your definitions are mounted on /app/definitions. The demo ones inside the executable load only with `vigie --seed`.
# The executable only runs on the platform that built it: build each architecture on its own machine (or under emulation).
FROM oven/bun:1.5.0-alpine AS build
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
# bun install checks every workspace against the lockfile, even the ones it does not install.
COPY packages/sdk/package.json packages/sdk/
COPY packages/adonis/package.json packages/adonis/
COPY packages/nestjs/package.json packages/nestjs/
COPY packages/web/package.json packages/web/
COPY packages/cli/package.json packages/cli/
RUN bun install --frozen-lockfile --ignore-scripts --filter ./
COPY tsconfig.json vite.config.ts THIRD_PARTY_NOTICES.md ./
COPY scripts scripts
COPY deploy/clickhouse deploy/clickhouse
COPY sdk sdk
COPY server server
COPY cli cli
COPY web web
COPY definitions definitions
COPY demo/shop demo/shop
RUN bun run build && bun run build:binary

FROM alpine:3.23
RUN apk add --no-cache libstdc++ && addgroup -S -g 1000 vigie && adduser -S -u 1000 -G vigie vigie && mkdir -p /data /app/definitions && chown vigie:vigie /data
WORKDIR /app
ENV NODE_ENV=production VIGIE_MODE=server VIGIE_DATA_DIR=/data VIGIE_HOST=0.0.0.0 VIGIE_DEFINITIONS=/app/definitions
COPY --from=build /app/dist/vigie /usr/local/bin/vigie
COPY LICENSE THIRD_PARTY_NOTICES.md ./
# What runs around it on a server. deploy/update.sh takes them from here, so they always fit this version.
COPY deploy/compose.yml deploy/Caddyfile deploy/install.sh deploy/update.sh deploy/app-readonly.sql deploy/
COPY deploy/clickhouse deploy/clickhouse
COPY deploy/server deploy/server
USER vigie
EXPOSE 4310 4318
VOLUME /data
HEALTHCHECK --interval=20s --timeout=4s --start-period=5m --retries=3 CMD ["vigie", "health"]
CMD ["vigie", "start"]
