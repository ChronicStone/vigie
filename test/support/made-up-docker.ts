import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Enough of Docker for deploy/update.sh, in folders: an image is one, a volume is one, and what a container is asked runs right here.
 * Its Vigie keeps text files for databases. So a version that falls, or that changes how data is kept, costs nothing to make.
 * test/update runs the same script on a real Docker and a real Vigie.
 */
const VIGIE = `#!/bin/sh
state=\${VIGIE_STATE_DB:-$DATA/vigie.db}; auth=$DATA/auth.db
. "$IMAGE/is"
store=$(cat "$DATA/store" 2>/dev/null || echo 1)
case "$1" in
  --version) echo "$VERSION" ;;
  health) [ -f "$BOX/answers" ] ;;
  backup)
    for one in "$state" "$auth"; do [ -f "$one" ] || { echo "✗ There is no $one"; exit 1; }; done
    n=$(($(cat "$BOX/n" 2>/dev/null || echo 10) + 1)); echo $n > "$BOX/n"
    at=$DATA/backups/2026-01-01T00-00-$n-000Z
    mkdir -p "$at" && cp "$state" "$at/vigie.db" && cp "$auth" "$at/auth.db" && echo "✓ $at/vigie.db" && echo "✓ $at/auth.db" ;;
  migrate)
    [ "$DOES" != untried ] || { echo "✗ It does not work"; exit 1; }
    echo "✓ vigie.db is up to date"
    [ "$store" -ge "$STORE" ] || echo "✓ ClickHouse: 1 step to run when Vigie starts (one). Not tried here" ;;
  start)
    [ -f "$state" ] || { mkdir -p "\${state%/*}"; echo "step $STEP" > "$state"; }
    [ -f "$auth" ] || echo "step 1" > "$auth"
    step=$(sed -n '1s/step //p' "$state")
    [ "$step" -le "$STEP" ] && [ "$store" -le "$STORE" ] || { echo "Written by a newer Vigie"; exit 1; }
    if [ "$step" -lt "$STEP" ]; then
      name=\${state##*/}; kept=\${state%/*}/backups/before-upgrade
      mkdir -p "$kept" && cp "$state" "$kept/\${name%.*}.step-$step.\${name##*.}"
      { echo "step $STEP"; sed 1d "$state"; } > "$state.new" && mv "$state.new" "$state"
    fi
    echo "$STORE" > "$DATA/store"
    [ "$DOES" != falls ] || { echo "It fell"; exit 1; } ;;
esac
`;
const DOCKER = `#!/bin/sh
echo "$*" >> "$BOX/asked"
image() { case "$1" in id-*) echo "$IMAGES/\${1#id-}" ;; *) cat "$BOX/tags/$(printf %s "$1" | tr /: __)" 2>/dev/null || echo /nowhere ;; esac; }
tag() { echo "$1" > "$BOX/tags/$(printf %s "$2" | tr /: __)"; }
registry() { cat "$REGISTRY/\${1##*:}" 2>/dev/null; }
# In a container: /data is a folder here, and is said to be /data.
within() {
  IMAGE=$1; export IMAGE; shift
  [ -d "$IMAGE" ] || { echo "No such image" >&2; exit 1; }
  of=$(sed -n 's/^VIGIE_STATE_DB=//p' "$DEPLOY/.env"); [ -z "$of" ] || { VIGIE_STATE_DB=$DATA\${of#/data}; export VIGIE_STATE_DB; }
  count=$#
  while [ "$count" -gt 0 ]; do one=$(printf '%s\\n' "$1" | sed "s|/data|$DATA|g"); shift; set -- "$@" "$one"; count=$((count - 1)); done
  said=$("$@" 2>&1); code=$?
  [ -z "$said" ] || printf '%s\\n' "$said" | sed "s|$DATA|/data|g"
  exit $code
}
case "$1 $2" in
  "info "*) ;;
  "inspect -f") [ -n "$4" ] && [ -f "$BOX/runs" ] || exit 1; . "$BOX/runs"; case "$3" in *Running*) echo "$RUNNING" ;; *RestartCount*) echo "$RESTARTS" ;; *Config.Image*) echo "$NAME" ;; *) echo "$ID" ;; esac ;;
  "image inspect") [ -d "$(image "$3")" ] ;;
  "image rm") rm "$BOX/tags/$(printf %s "$3" | tr /: __)" ;;
  "tag "*) at=$(image "$2"); [ -d "$at" ] || exit 1; tag "$at" "$3" ;;
  "pull -q") version=$(registry "$3") || exit 1; tag "$IMAGES/$version" "$3" ;;
  "buildx imagetools") version=$(registry "$5") || exit 1; echo "{\\"annotations\\":{\\"org.opencontainers.image.version\\":\\"$version\\"}}" ;;
  "run --rm") within "$(image "$5")" vigie --version ;;
  "create "*) at=$(image "$2"); [ -d "$at" ] || exit 1; echo "\${at##*/}" ;;
  "cp "*) cp -R "$IMAGES/\${2%%:*}/deploy/." "$3" ;;
  "rm -v") ;;
  "compose "*)
    shift
    while :; do case "$1" in --project-directory | -f | --profile) shift 2 ;; *) break ;; esac; done
    name=\${VIGIE_IMAGE:-$(sed -n 's/^VIGIE_IMAGE=//p' "$DEPLOY/.env")}
    does=$1; shift
    for last in "$@"; do :; done
    case "$does" in
      ps) [ ! -f "$BOX/runs" ] || echo box ;;
      config) [ "$last" = vigie ] && echo "$name" || echo clickhouse ;;
      stop)
        if [ "$(cat "$BOX/hold" 2>/dev/null)" = stop ]; then touch "$BOX/held"; exec sleep 30; fi
        rm -f "$BOX/answers"; sed 's/^RUNNING=.*/RUNNING=false/' "$BOX/runs" > "$BOX/runs.new" && mv "$BOX/runs.new" "$BOX/runs" ;;
      up)
        [ "$last" = vigie ] || exit 0
        at=$(image "$name")
        if [ ! -d "$at" ]; then version=$(registry "$name") || exit 1; at=$IMAGES/$version; tag "$at" "$name"; fi
        ! { [ -f "$BOX/answers" ] && grep -qx "NAME=$name" "$BOX/runs"; } || exit 0
        rm -f "$BOX/answers"
        restarts=9; ! (within "$at" vigie start) > "$BOX/log" || { restarts=0; touch "$BOX/answers"; }
        printf 'NAME=%s\\nID=id-%s\\nRUNNING=true\\nRESTARTS=%s\\n' "$name" "\${at##*/}" "$restarts" > "$BOX/runs" ;;
      logs) cat "$BOX/log" ;;
      exec)
        shift 2
        # The file "hold" says when the question whether Vigie answers never ends: once it goes, or once it goes back.
        if [ "$*" = "vigie health" ] && [ -f "$BOX/hold" ] && grep -q "^$(cat "$BOX/hold")" "$DEPLOY/.update/plan" 2>/dev/null; then touch "$BOX/held"; exec sleep 30; fi
        [ -f "$BOX/answers" ] || exit 1
        . "$BOX/runs"; within "$IMAGES/\${ID#id-}" "$@" ;;
      run) shift 4; within "$(image "$name")" "$@" ;;
    esac ;;
  *) echo "Not made up: $*" >&2; exit 1 ;;
esac
`;

const root = realpathSync(mkdtempSync(join(tmpdir(), "vigie-made-up-")));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));
const [images, registry] = [join(root, "images"), join(root, "registry")];
for (const folder of [images, registry]) mkdirSync(folder);
export const from = "registry.example.com/vigie";
const deployed = join(import.meta.dir, "../../deploy");

type Made = { step?: number; store?: number; does?: "falls" | "untried"; /** What it brings in deploy/. null: nothing at all, as before 2.4. */ files?: Record<string, string> | null; /** The names that move, as "2" and "2.90". */ names?: string[] };
export function release(version: string, { step = 1, store = 1, does, files = {}, names = [] }: Made = {}) {
  const at = join(images, version);
  rmSync(at, { recursive: true, force: true });
  mkdirSync(files ? join(at, "deploy") : at, { recursive: true });
  writeFileSync(join(at, "is"), `VERSION=${version}\nSTEP=${step}\nSTORE=${store}\nDOES=${does ?? ""}\n`);
  if (files) {
    for (const file of ["compose.yml", "Caddyfile", "update.sh"]) copyFileSync(join(deployed, file), join(at, "deploy", file));
    for (const [file, content] of Object.entries(files)) writeFileSync(join(at, "deploy", file), content);
  }
  for (const name of [version, ...names]) writeFileSync(join(registry, name), version);
}
export const unpublish = (...names: string[]) => names.forEach((name) => rmSync(join(registry, name), { force: true }));

let count = 0;
/** A server that runs this version, with nothing in common with the others. */
export function server(version: string, { env = "" } = {}) {
  const box = join(root, String(count++));
  const [bin, deploy, data] = [join(box, "bin"), join(box, "deploy"), join(box, "data")];
  for (const folder of [bin, deploy, data, join(box, "tags")]) mkdirSync(folder, { recursive: true });
  for (const file of ["compose.yml", "Caddyfile", "update.sh"]) copyFileSync(join(deployed, file), join(deploy, file));
  if (existsSync(join(images, version, "deploy"))) cpSync(join(images, version, "deploy"), deploy, { recursive: true });
  const command = (name: string, does: string) => writeFileSync(join(bin, name), does, { mode: 0o755 });
  command("docker", DOCKER);
  command("vigie", VIGIE);
  command("sync", "#!/bin/sh\n");
  command("crontab", `#!/bin/sh\nif [ "$1" = -l ]; then cat "${box}/cron" 2>/dev/null; else cat > "${box}/cron"; fi\n`);
  // The one of a Mac takes no number of seconds.
  if (process.platform === "darwin") command("touch", `#!/bin/sh\ncase "$2" in @*) exec /usr/bin/touch -t "$(date -r "\${2#@}" +%Y%m%d%H%M.%S)" "$3" ;; esac\nexec /usr/bin/touch "$@"\n`);
  writeFileSync(join(deploy, ".env"), `CLICKHOUSE_PASSWORD=x\n${env}VIGIE_IMAGE=${from}:${version}\n`);
  writeFileSync(join(box, "tags", `${from}:${version}`.replace(/[/:]/g, "_")), join(images, version));
  const environment = { ...process.env, PATH: `${bin}:${process.env.PATH}`, BOX: box, DATA: data, DEPLOY: deploy, IMAGES: images, REGISTRY: registry, VIGIE_UPDATE_PATIENCE: "5", VIGIE_DATA_DIR: undefined, VIGIE_STATE_DB: undefined };
  const sh = (line: string) => {
    const { exitCode, stdout } = Bun.spawnSync(["sh", "-c", `${line} 2>&1`], { cwd: deploy, env: environment });
    return { code: exitCode, said: stdout.toString().trim() };
  };
  const state = join(box, env.match(/VIGIE_STATE_DB=(.*)/)?.[1] ?? "/data/vigie.db");
  const read = (file: string) => readFileSync(join(deploy, file), "utf8");
  const install = () => sh("docker compose up -d vigie");
  install();
  return {
    data, sh, read, install,
    update: (args = "") => sh(`./update.sh ${args}`),
    /** What Docker was asked since the last time. */
    asked() {
      const all = readFileSync(join(box, "asked"), "utf8");
      writeFileSync(join(box, "asked"), "");
      return all;
    },
    /** Which version answers. */
    runs: () => (existsSync(join(box, "answers")) ? /^ID=id-(.*)$/m.exec(readFileSync(join(box, "runs"), "utf8"))![1] : null),
    write: (file: string, content: string) => writeFileSync(join(deploy, file), content),
    has: (file: string) => existsSync(join(deploy, file)),
    /** One more line in vigie.db, as somebody who works in Vigie makes. */
    add: (row: string) => writeFileSync(state, `${readFileSync(state, "utf8")}${row}\n`),
    rows: () => readFileSync(state, "utf8").trim().split("\n").slice(1),
    backups: () => (existsSync(join(data, "backups")) ? readdirSync(join(data, "backups")).filter((name) => /^\d{4}-/.test(name)).sort() : []),
    images: () => readdirSync(join(box, "tags")).map((name) => name.split("_").at(-1)!).sort(),
    forgetImage: (one: string) => { rmSync(join(box, "tags", `${from}:${one}`.replace(/[/:]/g, "_"))); rmSync(join(images, one), { recursive: true }); },
    names: (one: string) => writeFileSync(join(deploy, ".env"), read(".env").replace(/^VIGIE_IMAGE=.*$/m, `VIGIE_IMAGE=${from}:${one}`)),
    /** Stops update.sh, as a power cut does, once the new version was started, once the one before is up again, or just before Vigie stops. */
    async cut(once: "go" | "back" | "stop", args = "") {
      writeFileSync(join(box, "hold"), once);
      const running = Bun.spawn(["sh", "-c", `exec ./update.sh ${args}`], { cwd: deploy, env: environment, stdout: "ignore", stderr: "ignore" });
      for (let i = 0; i < 400 && !existsSync(join(box, "held")); i++) await Bun.sleep(50);
      running.kill(9);
      await running.exited;
      rmSync(join(box, "hold"));
      if (!existsSync(join(box, "held"))) throw new Error(`It never came to ${once}`);
    },
  };
}
