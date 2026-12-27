#!/bin/sh
# Publishes an empty version of Vigie packages under the tag `setup`: scripts/npm-placeholder.sh <version> <package>...
# npm wants a package to exist before it trusts a workflow with it, and drops that trust when nothing is published within 2 days.
# Nobody gets these by accident: `latest` stays where it is, except for a package that has no other version yet.
set -e
version=$1
shift
for name in "$@"; do
  # Stopped half way, the same command goes on.
  if npm view "$name@$version" version >/dev/null 2>&1; then
    echo "✓ $name@$version is already on npm"
    continue
  fi
  dir=$(mktemp -d)
  cd "$dir"
  cat >package.json <<JSON
{
  "name": "$name",
  "version": "$version",
  "description": "An empty version that sets up the releases of Vigie. There is nothing to install here.",
  "license": "MIT",
  "repository": { "type": "git", "url": "git+https://github.com/ChronicStone/vigie.git" }
}
JSON
  printf '# %s\n\nAn empty version that sets up the releases of [Vigie](https://github.com/ChronicStone/vigie).\n' "$name" >README.md
  npm publish --access public --tag setup
done
