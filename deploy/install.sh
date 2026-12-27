#!/bin/sh
# Installs Vigie on a server with Docker. Safe to run again: it keeps secrets and data.
#   deploy/install.sh                     private, on 127.0.0.1 (reach it with Tailscale or an SSH tunnel)
#   deploy/install.sh --domain vigie.example.com   public, with HTTPS from Caddy
set -eu
cd "$(dirname "$0")"
domain=""
[ "${1:-}" = "--domain" ] && domain="${2:?give the domain}"

command -v docker >/dev/null || { echo "Docker is required: https://docs.docker.com/engine/install/"; exit 1; }
docker compose version >/dev/null || { echo "Docker Compose v2 is required."; exit 1; }

secret() { head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40; }

umask 077
if [ ! -f .env ]; then
  {
    echo "CLICKHOUSE_PASSWORD=$(secret)"
    echo "BETTER_AUTH_SECRET=$(secret)"
    echo "VIGIE_DEFINITIONS_DIR=./definitions"
    echo "VIGIE_PUBLIC_URL=http://localhost:4310"
  } > .env
  echo "Wrote deploy/.env with fresh secrets (mode 600)."
fi

# A private install moves to a domain when it runs again with one. Without --domain, it keeps the one it has.
if [ -n "$domain" ]; then
  sed '/^VIGIE_PUBLIC_URL=/d; /^VIGIE_DOMAIN=/d' .env > .env.next
  printf 'VIGIE_PUBLIC_URL=https://%s\nVIGIE_DOMAIN=%s\n' "$domain" "$domain" >> .env.next
  mv .env.next .env
else
  domain=$(sed -n 's/^VIGIE_DOMAIN=//p' .env)
fi

umask 022
mkdir -p definitions

profile=""
[ -n "$domain" ] && profile="--profile public"
# The proxy first: it holds what arrives while Vigie restarts. Compose does not see that its file changed, so it starts again each time.
[ -n "$domain" ] && docker compose --profile public up -d --no-deps --force-recreate caddy
# Building takes 600 MB, which a small machine only has without ClickHouse. Vigie keeps what arrives on its disk until it is back.
if [ "$(awk '/^MemTotal/ { print int($2 / 1024) }' /proc/meminfo 2>/dev/null || echo 9999)" -lt 1800 ]; then
  docker compose stop clickhouse
fi
docker compose build vigie
# The store before Vigie: the one that runs keeps what arrives on its disk meanwhile. Then only its own restart is left, a few seconds.
docker compose up -d --no-deps --wait clickhouse
# shellcheck disable=SC2086
docker compose $profile up -d --wait

code=$(docker compose exec -T vigie sh -c 'cat /data/setup-code 2>/dev/null || true')
key=$(docker compose exec -T vigie vigie setup 2>/dev/null | sed -n 's/^  *\(vk_[A-Za-z0-9_-]*\)$/\1/p' | head -1)
url=$(sed -n 's/^VIGIE_PUBLIC_URL=//p' .env)

echo
echo "Vigie is running at $url"
[ -n "$code" ] && echo "First sign-in: create the owner with setup code $code"
[ -n "$key" ] && echo "Ingest key, shown once: $key"
echo
echo "Point a service at it:"
if [ -n "$domain" ]; then echo "  OTEL_EXPORTER_OTLP_ENDPOINT=$url/otlp"; else echo "  OTEL_EXPORTER_OTLP_ENDPOINT=http://<this-host>:4318"; fi
echo "  OTEL_EXPORTER_OTLP_HEADERS=authorization=<your ingest key>"
