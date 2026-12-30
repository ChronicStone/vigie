#!/bin/sh
# Updates the Vigie that deploy/install.sh installed. It needs Docker, and nothing else. Safe to run again, also after a power cut.
#   deploy/update.sh            to the newest version of the same major
#   deploy/update.sh --check    says which one runs and which one is out, and changes nothing
#   deploy/update.sh 2.4.1      to that one. A new major version is only ever reached this way
#   deploy/update.sh back       to the version before
#   deploy/update.sh auto on    every night, the patches. auto on --minor takes minor versions too, auto off ends it, auto says which it is
set -eu
umask 022
PATH=$PATH:/usr/local/bin:/snap/bin
cd "$(dirname "$0")"
unset VIGIE_IMAGE
CHANGES=https://github.com/ChronicStone/vigie/releases/tag/v
DOCS=https://vigie.chronicstone.dev/docs/self-host/update
# How long a version may take to answer, in seconds, before the one before it comes back.
PATIENCE=${VIGIE_UPDATE_PATIENCE:-300}
KEPT=.update
nightly=""
left=""
away=""
stage=""
fallen=""
resumed=""
replacing=""
unfinished=""
# Only what went wrong. What is done is said here.
export COMPOSE_PROGRESS=quiet

say() { echo "$*"; }
stop() { say "$*" >&2; exit 1; }
# One line for each thing that happened, whoever asked for it. At night, everything that is said goes there.
note() { [ -n "$nightly" ] || echo "$(date '+%Y-%m-%d %H:%M') $*" >> update.log; say "$*"; }

# In this folder, so that .env, an override and COMPOSE_FILE count as they do when somebody types it.
dc() { docker compose "$@" < /dev/null; }
setting() { sed -n "s/^[[:space:]]*$1=//p" .env | tail -1 | tr -d "\"'\r"; }
container() { dc ps -aq vigie | head -1; }
of_container() { docker inspect -f "$1" "$(container)" 2>/dev/null; }
runs() { [ "$(of_container '{{.State.Running}}')" = true ]; }
serves() { [ "$(of_container '{{.Config.Image}}')" = "$1" ] && dc exec -T vigie vigie health > /dev/null 2>&1; }
# The one that stopped still has its files: another container opens them. So for one that keeps falling: Docker says that it runs, and
# refuses to enter it, or it falls in the middle. Only one that answers is entered.
inside() { if [ -z "$fallen" ] && dc exec -T vigie vigie health > /dev/null 2>&1; then dc exec -T vigie "$@"; else dc run --rm --no-deps -T vigie "$@"; fi; }
version_of() { docker run --rm --network none "$1" vigie --version 2>/dev/null < /dev/null | grep -E '^[0-9]+\.[0-9]+\.[0-9]+' | head -1; }

# rc.10 comes after rc.2, a word after a number, and rc.1.1 after rc.1.
later() {
  one=$1. two=$2.
  while [ -n "$one" ] && [ -n "$two" ]; do
    a=${one%%.*} b=${two%%.*}; one=${one#*.} two=${two#*.}
    [ "$a" != "$b" ] || continue
    case "$a" in *[!0-9]*) case "$b" in *[!0-9]*) ;; *) return 0 ;; esac ;; *) case "$b" in *[!0-9]*) return 1 ;; *) [ "$a" -gt "$b" ]; return ;; esac ;; esac
    [ "$(printf '%s\n' "$a" "$b" | LC_ALL=C sort | tail -1)" = "$a" ]; return
  done
  [ -n "$one" ]
}
# Whether the first is newer than the second. 2.4.0 comes after 2.4.0-rc.1.
newer() {
  [ "$1" != "$2" ] || return 1
  if [ "${1%%-*}" = "${2%%-*}" ]; then
    case "$1" in *-*) ;; *) return 0 ;; esac
    case "$2" in *-*) later "${1#*-}" "${2#*-}"; return ;; *) return 1 ;; esac
  fi
  [ "$(printf '%s\n' "${1%%-*}" "${2%%-*}" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)" = "${1%%-*}" ]
}

# Which version a tag of the registry is. Its index says so, in a few bytes. A Docker without buildx has to fetch the image.
# The registry is asked and not GitHub: a release is there first, and its image half an hour later.
tagged() { docker buildx imagetools inspect --raw "$from:$1" 2>/dev/null < /dev/null | tr ',{}' '\n\n\n' | sed -n 's/.*"org\.opencontainers\.image\.version"[^"]*"\([^"]*\)".*/\1/p' | head -1; }
newest() {
  out=$(tagged "$1")
  if [ -z "$out" ]; then
    docker pull -q "$from:$1" > /dev/null < /dev/null || return 1
    out=$(version_of "$from:$1")
    [ -n "$out" ] || return 1
    # Under its own name. The moving one would keep it on the disk for ever.
    if [ -z "$check" ] && ! docker image inspect "$from:$out" > /dev/null 2>&1; then docker tag "$from:$1" "$from:$out" && brought "$from:$out"; fi
    docker image rm "$from:$1" > /dev/null
  fi
  echo "$out"
}
# The images that updates brought. One that is not needed goes: what runs, what it goes back to, and the last one tried stay.
brought() { echo "$1" >> $KEPT/images; }
tidy() {
  sort -u $KEPT/images 2>/dev/null | while read -r one; do
    case "$one" in "$1" | "$(setting VIGIE_IMAGE)" | "$(cat $KEPT/before/image 2>/dev/null)") echo "$one"; continue ;; esac
    docker image rm "$one" > /dev/null 2>&1 || ! docker image inspect "$one" > /dev/null 2>&1 || echo "$one"
  done > $KEPT/images.next
  mv $KEPT/images.next $KEPT/images
}
# For Settings, Server, which asks nobody by itself.
tell() { ! runs || dc exec -T vigie sh -c 'cd "${VIGIE_DATA_DIR:-/data}" && printf %s "$1" > newest-version.next && mv newest-version.next newest-version' sh "$1" > /dev/null 2>&1 || true; }

# What an image brings beside Vigie: compose.yml, what it mounts, and these scripts. They always fit the version.
unpack() {
  rm -rf "${2:?}" && mkdir -p "$2"
  made=$(docker create "$1") || return 1
  docker cp "$made:/app/deploy/." "$2" > /dev/null 2>&1 && got=0 || got=1
  # With the empty volume that Docker made for it.
  docker rm -v "$made" > /dev/null
  return "$got"
}
files() { (cd "$1" && find . -type f | sed 's|^\./||' | sort); }
owner() { ls -ldn . | awk '{ print $3 ":" $4 }'; }
# Moved into place, never written over: a shell reads its script as it goes, and this one is among them.
place() {
  files "$1" | while read -r file; do
    mkdir -p "$(dirname "$file")"
    cp -p "$1/$file" "$file.next"
    [ "$(id -u)" != 0 ] || chown "$(owner)" "$file.next"
    mv "$file.next" "$file"
  done
}
name_image() {
  env=$(readlink -f .env)
  # Copied first, for its owner and its mode: it holds the secrets.
  cp -p "$env" "$env.next"
  # 1 is that nothing is left, and 2 that it could not be written: a full disk must not leave half of the secrets.
  grep -v '^[[:space:]]*VIGIE_IMAGE=' "$env" > "$env.next" || [ $? = 1 ] || return 1
  [ -z "$1" ] || echo "VIGIE_IMAGE=$1" >> "$env.next" || return 1
  mv "$env.next" "$env"
}

# Compose with the files and the image that come, and everything else as it is here.
with_next() {
  list=${COMPOSE_FILE:-$(setting COMPOSE_FILE)}
  if [ -z "$list" ]; then
    list=compose.yml
    for file in compose.override.yml compose.override.yaml docker-compose.override.yml docker-compose.override.yaml; do
      [ ! -f "$file" ] || { list=$list:$file; break; }
    done
  fi
  image=$1; shift
  # Turned into options one by one: a path may have a space in it.
  count=$#
  while [ -n "$list" ]; do
    file=${list%%:*}
    case "$list" in *:*) list=${list#*:} ;; *) list="" ;; esac
    [ "${file#./}" != compose.yml ] || file=$KEPT/next/compose.yml
    set -- "$@" -f "$file"
  done
  # What was asked goes after the files.
  while [ "$count" -gt 0 ]; do asked=$1; shift; set -- "$@" "$asked"; count=$((count - 1)); done
  VIGIE_IMAGE=$image docker compose --project-directory "$PWD" "$@" < /dev/null
}

# What a file was when this version brought it. Only for a version whose image has no files: git may hold what somebody changed.
from_git() {
  at=HEAD
  ! git -c safe.directory='*' rev-parse -q --verify "v$now^{commit}" > /dev/null 2>&1 || at=v$now
  git -c safe.directory='*' show "$at:./$1" 2>/dev/null
}
# The files here that the new version changes too, once somebody changed them by hand (mine), or when nothing says whether they did
# (unknown). One that it leaves alone stays as they wrote it.
compare() {
  rm -f $KEPT/mine $KEPT/unknown $KEPT/by-git
  carries=1
  unpack "$id" $KEPT/was || { carries=""; rm -rf $KEPT/was; }
  files $KEPT/next | while read -r file; do
    [ -f "$file" ] || continue
    ! cmp -s "$file" "$KEPT/next/$file" || continue
    original=$KEPT/was/$file
    if [ -z "$carries" ]; then mkdir -p "$(dirname "$original")"; from_git "$file" > "$original" || rm -f "$original"; fi
    # Or as an update that was given up left them.
    for source in "$original" "$KEPT/given-up/$file"; do
      [ -f "$source" ] || continue
      if cmp -s "$file" "$source"; then [ -n "$carries" ] || echo "$file" >> $KEPT/by-git; continue 2; fi
      if cmp -s "$source" "$KEPT/next/$file"; then cp -p "$file" "$KEPT/next/$file"; continue 2; fi
    done
    # This script is often newer than the version that runs: that is how a server from before 2.4 gets it.
    if [ -f "$original" ]; then echo "$file" >> $KEPT/mine; elif [ "$file" != update.sh ]; then echo "$file" >> $KEPT/unknown; fi
  done
  rm -rf $KEPT/was
}
listed() { tr '\n' ' ' < "$KEPT/$1" 2>/dev/null | sed 's/ $//'; }

# True when one of these differs between the version before and the one that comes.
differs() {
  { files $KEPT/next; files $KEPT/before/files; } | sort -u | grep "^$1" | while read -r file; do cmp -s "$KEPT/before/files/$file" "$KEPT/next/$file" || echo "$file"; done | grep -q .
}
again() { if differs "$1"; then echo --force-recreate; fi; }
answers() {
  began=$(date +%s)
  until dc exec -T vigie vigie health > /dev/null 2>&1; do
    [ $(($(date +%s) - began)) -lt "$PATIENCE" ] || return 1
    # Docker starts it again each time it ends. The fifth time will not be another one.
    [ "$(docker inspect -f '{{.RestartCount}}' "$(container)" 2>/dev/null || echo 0)" -lt 4 ] || return 1
    sleep 1
  done
}
# As install.sh: the proxy first, which holds what arrives, then the store, while Vigie still takes what comes. Its own restart is last.
start() {
  # shellcheck disable=SC2046
  if [ -n "$(setting VIGIE_DOMAIN)" ]; then dc --profile public up -d --no-deps $(again Caddyfile) caddy || return 1; fi
  # shellcheck disable=SC2046
  dc up -d --no-deps --wait $(again clickhouse/) clickhouse || return 1
  # Counted from the first time it left, also when it is the version before that comes back.
  left=${left:-$(date +%s)}
  dc up -d --no-deps --no-build vigie || return 1
  answers || return 1
  # The clock has whole seconds: the one that began counts.
  away=$(($(date +%s) - left + 1))
}

# What a container does with the two databases. VIGIE_STATE_DB may name the first one, and the copies of each are beside it.
# When a version upgrades one, it first copies it, as it was at that moment. These are the copies of since then, the oldest first.
# shellcheck disable=SC2016
BOTH='
  touch -d "@$1" /tmp/since
  data=${VIGIE_DATA_DIR:-/data}
  both() { printf "%s\n" "${VIGIE_STATE_DB:-$data/vigie.db}" "$data/auth.db"; }
  copies() { name=${1##*/}; find "${1%/*}/backups/before-upgrade" -name "${name%.*}.step-*" ! -name "*.partial" -newer /tmp/since 2>/dev/null | sed "s/.*\.step-\([0-9]*\).*/\1 &/" | sort -n | cut -d" " -f2-; }
'
copies() { inside sh -c "$BOTH"'both | while read -r file; do copies "$file"; done' sh "$(cat $KEPT/before/at)" || true; }
put_back_data() {
  # The oldest copy of each is of the version before. What is there now is moved aside, and never deleted. Cut in the middle, one that
  # was moved aside and is there again is done.
  # shellcheck disable=SC2016
  dc run --rm --no-deps -T vigie sh -ec "$BOTH"'
    both | while read -r file; do
      copy=$(copies "$file" | head -1)
      [ -n "$copy" ] || continue
      name=${file##*/}; aside=${file%/*}/backups/set-aside-$1
      if [ ! -e "$aside/$name" ]; then
        mkdir -p "$aside" && chmod 700 "$aside"
        for end in -wal -shm ""; do [ ! -e "$file$end" ] || mv "$file$end" "$aside/$name$end"; done
      elif [ -e "$file" ]; then continue; fi
      cp "$copy" "$file.back" && sync && mv "$file.back" "$file"
      echo "$name is the copy made before the upgrade."
      echo "What was there is in $aside."
    done' sh "$(cat $KEPT/before/at)"
}

# Three of the backups that updates make stay. A file in each says that it is one of those: no other is ever touched.
# shellcheck disable=SC2016
mark() {
  folder=$(printf '%s\n' "$1" | sed -n 's|.* \(/.*/backups/[^/]*\)/[^/]*$|\1|p' | head -1)
  [ -z "$folder" ] || inside sh -c 'touch "$1/.update" && ls -d "${1%/*}"/[0-9]*T*Z/.update | sort -r | tail -n +4 | while read -r old; do rm -rf "${old%/.update}"; done' sh "$folder" || true
}

# What is going on, in one line: go or back, which version, its image, and "restored" once the data is that of the version before.
# Once this file is there, whoever runs this again goes on from here.
plan() { sync; echo "$*" > $KEPT/plan.next && mv $KEPT/plan.next $KEPT/plan; }
# The image of the version before. By its number: its name may have gone to another build since.
fetch_before() {
  image=$(cat $KEPT/before/image); image=${image:-vigie:local}
  if docker image inspect "$(cat $KEPT/before/id)" > /dev/null 2>&1; then docker tag "$(cat $KEPT/before/id)" "$image"; return; fi
  docker pull -q "$image" > /dev/null < /dev/null && [ "$(version_of "$image")" = "$(cat $KEPT/before/version)" ]
}
go_back() {
  to=$(cat $KEPT/before/version)
  if [ "$stage" != restored ]; then
    fetch_before || stop "The image of $to is no longer here, and cannot be fetched."
    plan back "$1" "$2"
    left=${left:-$(date +%s)}
    dc stop vigie > /dev/null 2>&1 || true
    name_image "$(cat $KEPT/before/image)"
    place $KEPT/before/files
    while read -r file; do rm -f "$file"; done < $KEPT/before/added
    put_back_data || stop "The data of $to could not be put back. Nothing was deleted: the copies are in backups/before-upgrade, beside vigie.db. See $DOCS#go-back"
    # From here on people work in it again: that data is never put back a second time.
    plan back "$1" "$2" restored
  fi
  # At night, this version is not tried again.
  echo "$1" > $KEPT/skip
  image=$(cat $KEPT/before/image)
  if ! serves "${image:-vigie:local}" && ! start; then
    dc logs --tail 20 vigie || true
    stop "$to does not answer either. Its last lines are above. See $DOCS#go-back"
  fi
  rm -rf $KEPT/plan $KEPT/before $KEPT/next $KEPT/given-up
}

switch() {
  to=$1
  # The name first: while .env has the one before, nothing was changed.
  name_image "$2"
  place $KEPT/next
  rm -f $KEPT/skip
  # Asked again after the doctor: one that answers once and then falls does not count.
  if start && { doctor=$(dc exec -T vigie vigie doctor 2>&1) || true; answers; }; then
    # From here on the update is done, whatever happens to what is left.
    rm -rf $KEPT/plan $KEPT/next $KEPT/given-up
    note "Vigie $to runs. It was away for $away s."
    [ -n "$(setting VIGIE_DOMAIN)" ] && profile="--profile public" || profile=""
    # shellcheck disable=SC2086
    dc $profile up -d --no-build > /dev/null 2>&1 || say "Another container of compose.yml did not start: docker compose -f deploy/compose.yml ps -a"
    printf '%s\n' "$doctor" | grep '^✗' | sed 's/^✗/To fix:/' || true
    tidy "$2"
    [ -f $KEPT/before/no-way-back ] || say "To go back: deploy/update.sh back"
    return
  fi
  dc logs --tail 20 vigie 2>&1 | sed 's/^/  /' || true
  was=$(cat $KEPT/before/version)
  if [ -f $KEPT/before/no-way-back ]; then
    unfinished=said
    note "Vigie $to does not answer. Its last lines are above. ClickHouse may have changed, so $was was not put back. To try again: deploy/update.sh. To go to a newer one: deploy/update.sh and its version. See $DOCS#go-back"
    exit 1
  fi
  if [ -n "$resumed" ] && worked_in; then ask_first "Vigie $to does not answer. Its last lines are above."; fi
  say "Vigie $to does not answer. Its last lines are above. Going back to $was."
  go_back "$1" "$2"
  note "Vigie $was runs again, with its data. $1 did not answer. It was away for $away s. Report it: https://github.com/ChronicStone/vigie/issues"
  exit 1
}

# The new version may have run for some time. Then what people did in it is not for a script to put aside.
worked_in() { [ -z "$older_data" ] && [ $(($(date +%s) - $(cat $KEPT/before/at))) -gt $((PATIENCE * 2)) ] && [ -n "$(copies)" ]; }
ask_first() {
  unfinished=said
  note "$1 It was cut some time ago and may have run since, and going back to $was would put aside what was changed in it. To do it: deploy/update.sh back --older-data"
  exit 1
}

# An update that was cut, by the power or by Ctrl+C, or that fell with no way back. It goes on from its switch: everything before that
# changed nothing. Unless somebody did something else about it since, or names a newer version. Then this returns.
resume() {
  read -r way planned ref stage < $KEPT/plan
  names=$(setting VIGIE_IMAGE)
  image=$(cat $KEPT/before/image)
  was=$(cat $KEPT/before/version)
  if [ "$names" != "$ref" ] && { [ "$way" = go ] || [ "$names" != "$image" ]; }; then
    rm -rf $KEPT/plan $KEPT/before $KEPT/given-up
    mv $KEPT/next $KEPT/given-up
    note "The update to $planned did not finish, and .env names another image. It is given up."
    [ "$(of_container '{{.Config.Image}}')" = "${names:-vigie:local}" ] || stop "What .env names was not started: deploy/install.sh does it."
    return
  fi
  resumed=1
  case "$1" in "" | back) named="" ;; *) named=$1 ;; esac
  if [ "$way" = back ]; then
    # Somebody started it: they work in the data that is there.
    ! serves "${image:-vigie:local}" || stage=restored
    if [ -n "$named" ] && [ "$stage" = restored ] && ! serves "${image:-vigie:local}"; then replacing=1; fallen=1; return; fi
    # Cut before it stopped the one that runs, which people have worked in since.
    if [ "$stage" != restored ] && [ "$names" = "$ref" ] && runs && worked_in; then
      serves "$ref" || ask_first "Vigie $planned does not answer."
      rm -rf $KEPT/plan $KEPT/next $KEPT/given-up
      resumed=""
      note "Going back to $was was cut before it changed anything, and Vigie $planned still runs. It stays. To go back all the same: deploy/update.sh back --older-data"
      return
    fi
    say "Going back was cut. It goes on."
    go_back "$planned" "$ref"
    note "Vigie $was runs again."
    [ -z "$named" ] || return 0
    exit
  fi
  if serves "$ref"; then
    [ -n "$1" ] || { say "The update to $planned was cut. It goes on."; switch "$planned" "$ref"; exit; }
    rm -rf $KEPT/plan $KEPT/next $KEPT/given-up
    note "Vigie $planned runs."
    return
  fi
  if [ -n "$named" ] && [ "$named" != "$planned" ]; then
    newer "$named" "$planned" || stop "The update to $planned did not finish, and $named is older."
    replacing=1; fallen=1; return
  fi
  if [ "$1" = back ]; then
    fallen=1
    may_go_back "$planned"
    go_back "$planned" "$ref"
    note "Vigie $was runs again. It was away for $away s."
    exit
  fi
  if [ -n "$nightly" ] && [ -f $KEPT/before/no-way-back ]; then unfinished=said; stop "The update to $planned did not finish, and has no way back. It waits for somebody: deploy/update.sh"; fi
  say "The update to $planned was cut. It goes on."
  switch "$planned" "$ref"
  exit
}

update() {
  asked_for=$1
  major=${now%%.*}
  within=$major
  if [ -n "$asked_for" ]; then to=$asked_for
  else
    to=$(newest "$major") || stop "$from does not answer, or has no version $major. Nothing was changed."
    tell "$to"
    line=${now%%-*}; line=${line%.*}
    if [ -n "$nightly" ] && [ -z "$minor" ] && [ "${to%.*}" != "$line" ] && newer "$to" "$now"; then
      say "$to is out, a new minor version. To go there: deploy/update.sh"
      # The patches of each minor version have a name of their own. Without one there are none.
      within=$line
      to=$(newest "$line" 2> /dev/null) || to=$now
    fi
  fi
  if [ "$to" = "$now" ]; then
    if [ -n "$asked_for" ]; then say "Vigie $now runs already."; else say "Vigie $now runs. It is the newest $within.x."; [ "$within" != "$major" ] || also tell; fi
    return
  fi
  if ! newer "$to" "$now"; then
    [ -z "$asked_for" ] || stop "$now runs, and $to is older. deploy/update.sh back goes to the version before."
    say "Vigie $now runs. It is newer than $to, the newest that is out."; return
  fi
  say "Vigie $now runs. $to is out: $CHANGES$to"
  if [ -n "$check" ]; then say "To update: deploy/update.sh${asked_for:+ $asked_for}"; [ -n "$asked_for" ] || also; return; fi
  if [ -n "$nightly" ] && [ "$(cat $KEPT/skip 2>/dev/null)" = "$to" ]; then say "It was tried, and Vigie went back. To try again: deploy/update.sh"; return; fi

  # The image, and each database three times: in the backup, in the trial, and in the copy of the upgrade itself.
  room=$(inside sh -c 'data=${VIGIE_DATA_DIR:-/data}; df -Pk "$data" | awk "NR == 2 { print \$4 }"; du -k "${VIGIE_STATE_DB:-$data/vigie.db}"* "$data/auth.db"* | awk "{ n += \$1 } END { print n + 0 }"' | tr '\n' ' ')
  free=${room%% *}; held=${room#* }; held=${held%% *}
  case "$free$held" in "" | *[!0-9]*) stop "The room on the disk could not be read. Nothing was changed." ;; esac
  needs=$((1048576 + held * 3))
  [ "$free" -ge "$needs" ] || stop "The disk has $((free / 1024)) MB free, and the update needs $((needs / 1024)). Nothing was changed."

  say "Image"
  case "$(setting VIGIE_IMAGE)" in "$from:"*) brought "$(setting VIGIE_IMAGE)" ;; esac
  if ! docker image inspect "$from:$to" > /dev/null 2>&1; then
    docker pull -q "$from:$to" < /dev/null || stop "$from:$to could not be fetched. Nothing was changed."
    brought "$from:$to"
  fi
  tidy "$from:$to"
  [ "$(version_of "$from:$to")" = "$to" ] || stop "$from:$to does not start here, or is another version. Nothing was changed."
  unpack "$from:$to" $KEPT/next || stop "$from:$to has no deploy files. Nothing was changed."
  compare
  if [ -z "$new_files" ]; then
    [ ! -f $KEPT/mine ] || stop "Changed by hand here, and also by $to: $(listed mine). Move your changes to deploy/compose.override.yml, put the file back as it was, and run this again. Nothing was changed."
    [ ! -f $KEPT/unknown ] || stop "Nothing says whether these are as $now brought them: $(listed unknown). Move any change of yours to deploy/compose.override.yml, then: deploy/update.sh $to --new-files. It takes those of $to, and keeps yours in deploy/.update/before/files. Nothing was changed."
  fi
  [ ! -f $KEPT/by-git ] || say "Taken as $now brought them, since git has the same: $(listed by-git). They stay in deploy/.update/before/files."
  named=$(with_next "$from:$to" config --images vigie) || stop "compose.yml of $to does not fit your .env or your override. Nothing was changed."
  printf '%s\n' "$named" | grep -qx "$from:$to" || stop "Your Compose override names the image of Vigie. Remove that line: deploy/.env names it. Nothing was changed."

  say "Trial, on a copy"
  dc up -d --no-deps --no-recreate --wait clickhouse > /dev/null 2>&1 || stop "ClickHouse does not answer. Nothing was changed."
  trial=$(with_next "$from:$to" run --rm --no-deps -T vigie vigie migrate --check 2>&1) || { say "$trial"; stop "The upgrade to $to does not work on a copy. Nothing was changed."; }
  printf '%s\n' "$trial" | grep '^✓' || true
  # An older Vigie does not open a ClickHouse that a newer one changed.
  one_way=""
  case "$trial" in *"ClickHouse: "*" to run when Vigie starts"*) one_way="its tables" ;; esac
  [ "$(dc config --images clickhouse)" = "$(with_next "$from:$to" config --images clickhouse)" ] || one_way="its version"
  if [ -n "$one_way" ] && [ -z "$no_way_back" ]; then stop "$to changes ClickHouse, $one_way, and $now cannot read it after that: there is no way back. Copy the volume of ClickHouse, then run deploy/update.sh $to --no-way-back. Nothing was changed."; fi

  say "Backup"
  # By the version that comes. One before 2.4 leaves out a database that is not where it looks, and says nothing.
  saved=$(with_next "$from:$to" run --rm --no-deps -T vigie vigie backup 2>&1) || { say "$saved"; stop "The backup failed. Nothing was changed."; }
  say "$saved"
  mark "$saved"

  # Instead of an update that fell, the way back is still to the version before that one.
  if [ -z "$replacing" ]; then
    rm -rf $KEPT/before && mkdir -p $KEPT/before/files
    setting VIGIE_IMAGE > $KEPT/before/image
    echo "$id" > $KEPT/before/id
    echo "$now" > $KEPT/before/version
  fi
  touch $KEPT/before/added
  files $KEPT/next | while read -r file; do
    if [ -f "$KEPT/before/files/$file" ] || grep -qxF "$file" $KEPT/before/added; then continue; fi
    if [ -f "$file" ]; then mkdir -p "$(dirname "$KEPT/before/files/$file")"; cp -p "$file" "$KEPT/before/files/$file"; else echo "$file" >> $KEPT/before/added; fi
  done
  # The clock of the container: on a Mac, Docker has one of its own. The copies made before this belong to another update.
  if [ -z "$replacing" ] || [ "$stage" = restored ]; then inside date +%s > $KEPT/before/at; fi
  [ -z "$one_way" ] || touch $KEPT/before/no-way-back
  stage=""; resumed=""
  plan go "$to" "$from:$to"
  say "Switch"
  switch "$to" "$from:$to"
}
# A major version is never taken by itself. It is said, when the registry can say it without fetching it.
also() {
  most=$(tagged latest)
  [ -n "$most" ] && [ "${most%%.*}" -gt "${now%%.*}" ] || return 0
  [ -z "${1:-}" ] || tell "$most"
  say "$most is out too, a new major version: $CHANGES$most"
  say "To go there: deploy/update.sh $most"
}

may_go_back() {
  was=$(cat $KEPT/before/version)
  [ ! -f $KEPT/before/no-way-back ] || { unfinished=said; stop "$1 changed ClickHouse, and $was cannot read it. See $DOCS#go-back"; }
  changed=$(copies)
  if [ -n "$changed" ] && [ -z "$older_data" ]; then
    unfinished=said
    stop "$1 changed how accounts, alerts and settings are kept, and $was reads only the copy made before that. What changed since would be put aside, telemetry apart. To do it: deploy/update.sh back --older-data"
  fi
  fetch_before || stop "The image of $was is no longer here, and cannot be fetched. Nothing was changed."
}
back() {
  [ -f $KEPT/before/version ] || stop "There is no version to go back to: it is kept from one update to the next."
  may_go_back "$now"
  unpack "$id" $KEPT/next || mkdir -p $KEPT/next
  go_back "$now" "$(setting VIGIE_IMAGE)"
  note "Vigie $was runs again. It was away for $away s."
}

# systemd where it runs and lets us: many servers of today have it and no cron, it spreads the hour, and it never starts one
# beside another. Otherwise cron, for the person who asks: many people are not root, and some systems have no systemd.
auto() {
  here=$(pwd -P)
  unit=vigie-update-$(printf %s "$here" | cksum | cut -d' ' -f1)
  units=/etc/systemd/system
  line="$(($$ % 60)) 3 * * * '$here/update.sh' --auto${minor:+ --minor} # $unit"
  has_timer() { [ -f "$units/$unit.timer" ]; }
  crons() { crontab -l 2>/dev/null || true; }
  case "$1" in
    on)
      case "$here" in *"'"* | *%* | *'"'*) stop "The path of this folder has a quote or a % in it, which systemd or cron would read as something else." ;; esac
      if [ -d /run/systemd/system ] && [ "$(id -u)" = 0 ]; then
        printf '[Unit]\nDescription=Updates Vigie\nAfter=docker.service network-online.target\nWants=network-online.target\n\n[Service]\nType=oneshot\nEnvironment=HOME=/root\nExecStart="%s/update.sh" --auto%s\n' "$here" "${minor:+ --minor}" > "$units/$unit.service"
        printf '[Unit]\nDescription=Updates Vigie every night\n\n[Timer]\nOnCalendar=*-*-* 03:00\nRandomizedDelaySec=1h\n\n[Install]\nWantedBy=timers.target\n' > "$units/$unit.timer"
        { systemctl daemon-reload && systemctl enable --now "$unit.timer" > /dev/null 2>&1; } || stop "systemd did not take the timer: systemctl status $unit.timer"
        # One of the two is enough.
        if crons | grep -q "# $unit$"; then { crons | grep -v "# $unit$" || true; } | crontab -; fi
      elif command -v crontab > /dev/null; then
        ! has_timer || stop "It is on already, with systemd. sudo deploy/update.sh auto off ends it."
        { crons | grep -v "# $unit$" || true; echo "$line"; } | crontab - || stop "cron did not take the line."
      else stop "Run it with sudo: there is no cron here, and systemd is for root."; fi
      patches=${now%%-*}; patches=${patches%.*}
      [ -n "$minor" ] && takes="within version ${now%%.*}" || takes="to the patches of $patches"
      say "Vigie updates itself between 3 and 4 at night, $takes. What happened: deploy/update.log"
      say "To end it: deploy/update.sh auto off"
      ;;
    off)
      if has_timer; then
        [ "$(id -u)" = 0 ] || stop "It is on with systemd: sudo deploy/update.sh auto off"
        systemctl disable --now "$unit.timer" > /dev/null 2>&1 || true
        rm -f "${units:?}/${unit:?}.timer" "${units:?}/${unit:?}.service"
        systemctl daemon-reload
      fi
      if crons | grep -q "# $unit$"; then { crons | grep -v "# $unit$" || true; } | crontab -; fi
      say "Vigie no longer updates itself."
      ;;
    *)
      if ! has_timer && ! crons | grep -q "# $unit$"; then say "Off. To turn it on: deploy/update.sh auto on"
      elif { cat "$units/$unit.service" 2>/dev/null; crons | grep "# $unit$"; } | grep -q -- --minor; then say "On, minor versions too. What happened: deploy/update.log"
      else say "On, patches only. What happened: deploy/update.log"; fi
      ;;
  esac
}

# Two at once would undo each other. One that was cut left its number, which nobody has any more, or something else has.
lock() {
  mkdir -p $KEPT && chmod 700 $KEPT
  if ! mkdir $KEPT/lock 2>/dev/null; then
    other=$(cat $KEPT/lock/pid 2>/dev/null || true)
    # The ps of a small system takes no number.
    if [ -n "$other" ] && { tr '\0' ' ' < "/proc/$other/cmdline" || ps -o args= -p "$other"; } 2>/dev/null | grep -q 'update\.sh'; then stop "Another update runs."; fi
  fi
  mkdir -p $KEPT/lock && echo $$ > $KEPT/lock/pid
  trap unlock EXIT
  trap 'exit 130' INT TERM HUP
}
unlock() {
  code=$?
  rm -rf $KEPT/lock
  # Run by root, in the folder of somebody who is not.
  [ "$(id -u)" != 0 ] || chown -R "$(owner)" $KEPT update.log 2>/dev/null || true
  [ "$code" = 0 ] || [ -n "$unfinished" ] || [ ! -f $KEPT/plan ] || say "It is not finished. Run deploy/update.sh again."
  exit "$code"
}

main() {
  check="" no_way_back="" older_data="" new_files="" minor="" what="" which=""
  for word in "$@"; do
    case "$word" in
      --check) check=1 ;;
      --auto) nightly=1 ;;
      --no-way-back) no_way_back=1 ;;
      --older-data) older_data=1 ;;
      --new-files) new_files=1 ;;
      --minor) minor=1 ;;
      back | auto) what=$word ;;
      on | off) which=$word ;;
      -h | --help) sed -n '2,/^set/s/^# \{0,1\}//p' "./$(basename "$0")"; exit ;;
      *)
        what=${word#v}
        printf %s "$what" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$' || stop "\"$word\" is not a version, such as 2.4.0. deploy/update.sh --help says what there is."
        ;;
    esac
  done
  [ -z "$which" ] || [ "$what" = auto ] || stop "To turn it $which: deploy/update.sh auto $which"
  [ -z "$minor" ] || [ -n "$nightly" ] || [ "$which" = on ] || stop "To take minor versions at night too: deploy/update.sh auto on --minor"
  if [ -n "$nightly" ]; then
    exec >> update.log 2>&1
    say "$(date '+%Y-%m-%d %H:%M') Looking for a new version"
  fi
  command -v docker > /dev/null || stop "Docker is required: https://docs.docker.com/engine/install/"
  docker info > /dev/null 2>&1 || stop "Docker does not answer. It may be stopped, or need sudo."
  [ -f .env ] || stop "There is no Vigie here: deploy/.env is missing. deploy/install.sh installs one."

  # From a registry of your own when .env says so, or when the image already comes from one.
  from=${VIGIE_UPDATE_FROM:-$(setting VIGIE_UPDATE_FROM)}
  if [ -z "$from" ]; then
    from=ghcr.io/chronicstone/vigie
    case "$(setting VIGIE_IMAGE)" in */*:*) from=$(setting VIGIE_IMAGE); from=${from%:*} ;; esac
  fi
  if [ -z "$check" ] && [ "$what" != auto ]; then
    lock
    [ ! -f $KEPT/plan ] || resume "$what"
  fi
  id=$(docker inspect -f '{{.Image}}' "$(container)" 2>/dev/null) || stop "No Vigie was started from this folder. deploy/install.sh starts it."
  now=$(version_of "$id")
  [ -n "$now" ] || stop "What runs is not a Vigie 2. From version 1: https://vigie.chronicstone.dev/docs/self-host/upgrade"
  [ ! -f $KEPT/plan ] || say "An update was cut. deploy/update.sh finishes it."
  case "$what" in
    back) back ;;
    auto) auto "$which" ;;
    *) update "$what" ;;
  esac
}
# Read to its end before it starts, since it replaces itself.
main "$@"; exit
