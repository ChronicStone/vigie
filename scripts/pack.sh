#!/bin/sh
# Writes the files that npm would get for every Vigie package into a folder, in dependency order: scripts/pack.sh <folder>
# To try them as a user would, install from these files. Bun packs, because npm refuses to run in a folder that asks for Bun.
set -e
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
bun run build
bun run build:packages
for dir in packages/sdk packages/adonis packages/nestjs packages/web packages/cli; do
  (cd "$dir" && bun pm pack --destination "$out")
done
