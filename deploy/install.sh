#!/bin/sh
# Installs Vigie on a server with Docker. Safe to run again: it keeps secrets and data.
#   deploy/install.sh                     private, on 127.0.0.1 (reach it with Tailscale or an SSH tunnel)
#   deploy/install.sh --domain vigie.example.com   public, with HTTPS from Caddy
#   deploy/install.sh --build             from this source, instead of the image of the release
# deploy/update.sh brings the next versions.
set -eu
cd "$(dirname "$0")"
domain=""
build=""
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) domain="${2:?give the domain}"; shift ;;
    --build) build=1 ;;
    *) echo "deploy/install.sh takes --domain and --build, not $1."; exit 1 ;;
  esac
  shift
done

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

# Which image. The one in .env stays: only update.sh changes a version, since it knows the way back.
released=ghcr.io/chronicstone/vigie
name_image() {
  { grep -v '^VIGIE_IMAGE=' .env || true; echo "VIGIE_IMAGE=$1"; } > .env.next
  chmod 600 .env.next
  mv .env.next .env
}
image=$(sed -n 's/^VIGIE_IMAGE=//p' .env | tail -1)
here=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' ../package.json 2>/dev/null || true)
if [ -n "$build" ]; then image=vigie:local
elif [ -z "$image" ]; then image=$released:${here:-2}; fi
case "$image" in
  # A name without a registry is an image that is made here.
  */*)
    if ! docker image inspect "$image" >/dev/null 2>&1 && ! docker pull "$image"; then
      [ "$image" = "$released:$here" ] && [ -f ../Dockerfile ] || { echo "$image could not be fetched."; exit 1; }
      echo "$image could not be fetched. Vigie is built from this source instead, which takes some minutes."
      image=vigie:local
      build=1
    fi
    ;;
  *) build=1 ;;
esac
[ "$image" = "$(sed -n 's/^VIGIE_IMAGE=//p' .env | tail -1)" ] || name_image "$image"
# Pulled from git, this folder may be ahead of what runs. After update.sh it is behind, and there is nothing to say.
at=${image##*:}
case "$image" in
  "$released":*)
    if [ -n "$here" ] && [ "$at" != "$here" ] && [ "$(printf '%s\n' "$at" "$here" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)" = "$here" ]; then
      echo "This folder has the files of $here, and Vigie stays at $at. To go to $here: deploy/update.sh $here"
    fi
    ;;
esac

profile=""
[ -n "$domain" ] && profile="--profile public"
# The proxy first: it holds what arrives while Vigie restarts. Compose does not see that its file changed, so it starts again each time.
[ -n "$domain" ] && docker compose --profile public up -d --no-deps --force-recreate caddy
if [ -n "$build" ]; then
  # Building takes 600 MB, which a small machine only has without ClickHouse. Vigie keeps what arrives on its disk until it is back.
  if [ "$(awk '/^MemTotal/ { print int($2 / 1024) }' /proc/meminfo 2>/dev/null || echo 9999)" -lt 1800 ]; then
    docker compose stop clickhouse
  fi
  docker compose build vigie
fi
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
echo
echo "To update it later: deploy/update.sh"
