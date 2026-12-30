#!/bin/sh
# Stops a release that npm would not take as it is: scripts/check-versions.sh <folder of pack.sh>
# npm never changes a version it has. A package that changed under the same number would stay the old one, and break those that need the new one.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
out=$(cd "$1" && pwd)
read_json() { node -p "const j=require('$root/$1/package.json'); $2"; }
wrong=0
sdk=$(read_json packages/sdk j.version)
all=$(read_json . j.version)
for dir in packages/sdk packages/adonis packages/nestjs packages/web packages/cli; do
  name=$(read_json $dir j.name)
  version=$(read_json $dir j.version)
  needs=$(read_json $dir "j.dependencies?.['@vigiejs/sdk'] ?? ''")
  case "$needs" in "" | "$sdk" | workspace:*) ;; *) echo "✗ $name needs @vigiejs/sdk $needs, and this release has $sdk"; wrong=1 ;; esac
  [ "$version" = "$all" ] || { echo "✗ $name is $version, and Vigie is $all. They have one number"; wrong=1; }
  now=$(mktemp -d)
  cd "$now"
  echo '{}' >package.json
  npm view "$name@$version" version >/dev/null 2>&1 || continue
  npm pack "$name@$version" --silent >/dev/null
  mkdir "$now/old" "$now/new"
  tar -xzf "$now"/*.tgz -C "$now/old"
  tar -xzf "$out/$(echo "$name" | tr -d @ | tr / -)-$version.tgz" -C "$now/new"
  diff -rq "$now/old" "$now/new" >/dev/null || { echo "✗ $name $version is on npm with other files. Raise its version"; wrong=1; }
done
exit $wrong
