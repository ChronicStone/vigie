import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freePort } from "../integration/command.ts";

/**
 * deploy/update.sh on a whole Vigie, with a registry of its own: `VIGIE_TEST_IMAGE=vigie:ci bun run test:update`.
 * The next versions are that same image with another number, so that nothing is built twice. Needs Docker with buildx.
 */
const base = process.env.VIGIE_TEST_IMAGE ?? "vigie:ci";
const folder = realpathSync(mkdtempSync(join(tmpdir(), "vigie-update-")));
const deploy = join(folder, "deploy");
const bin = join(folder, "bin");
const project = `vigie-update-${process.pid}`;
const [app, otlp, port] = [freePort(), freePort(), freePort()];
const from = `localhost:${port}/vigie`;

const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, VIGIE_UPDATE_PATIENCE: "60" };
function sh(command: string, { cwd = folder, may = false, more = {} as Record<string, string> } = {}) {
  const { exitCode, stdout } = Bun.spawnSync(["sh", "-c", `${command} 2>&1`], { cwd, env: { ...env, ...more } });
  const said = Bun.stripANSI(stdout.toString());
  if (exitCode !== 0 && !may) throw new Error(`${command}\n${said}`);
  return { code: exitCode, said };
}
const update = (args = "", more = {}) => sh(`deploy/update.sh ${args}`, { may: true, more });
const compose = (args: string) => sh(`docker compose ${args}`, { cwd: deploy }).said.trim();
const runs = () => compose("exec -T vigie vigie --version");
const read = (file: string) => readFileSync(join(deploy, file), "utf8");

let key = "";
const send = async (message: string) => {
  const answer = await fetch(`http://127.0.0.1:${otlp}/v1/events`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ service: "shop-api", env: "production", message }) });
  return answer.json();
};
/** What was sent, once the store has it. */
async function kept(count: number) {
  let found = "";
  for (let i = 0; i < 60; i++) {
    found = compose(`exec -T clickhouse clickhouse-client --user vigie --password proof --query "SELECT groupArray(Body) FROM (SELECT Body FROM vigie.logs WHERE ServiceName = 'shop-api' ORDER BY Timestamp)"`);
    if (found.split(",").length >= count) break;
    await Bun.sleep(250);
  }
  return found;
}

/** All that a run made in Docker, found by its name: also when it fell before there was a Compose file. */
const docker = (...args: string[]) => Bun.spawnSync(["docker", ...args], { stderr: "ignore" }).stdout.toString().split("\n").filter(Boolean);
function sweep(name: string) {
  const mine = ["--filter", `label=com.docker.compose.project=${name}`];
  const registry = `${name}-registry`;
  const [at] = docker("inspect", "-f", '{{index .Config.Labels "vigie.images"}}', registry);
  docker("rm", "-fv", registry, ...docker("ps", "-aq", ...mine));
  const volumes = docker("volume", "ls", "-q", ...mine);
  if (volumes.length) docker("volume", "rm", "-f", ...volumes);
  const networks = docker("network", "ls", "-q", ...mine);
  if (networks.length) docker("network", "rm", ...networks);
  const images = at ? docker("image", "ls", "--format", "{{.Repository}}:{{.Tag}}", at) : [];
  if (images.length) docker("image", "rm", "-f", ...images);
}
const hadRegistry = docker("image", "ls", "-q", "registry:2").length > 0;
/** Those that Docker names itself. update.sh opens each image to take its files, and leaves none. */
const unnamed = () => docker("volume", "ls", "-q").filter((name) => /^[0-9a-f]{64}$/.test(name)).length;
let isClean = false;
function clean() {
  if (isClean) return;
  isClean = true;
  sweep(project);
  if (!hadRegistry) docker("image", "rm", "registry:2");
  rmSync(folder, { recursive: true, force: true });
}
// Stopped by somebody, or fallen before its first test.
process.on("exit", clean);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(1));

/** The image under another number. `start` is what it does instead of starting. */
function next(version: string, { start = "", files = "" } = {}) {
  const at = join(folder, version);
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "vigie"), `#!/bin/sh\ncase "$1" in\n  --version) echo ${version}; exit ;;\n  ${start ? `start) ${start} ;;` : ""}\nesac\nexec vigie-itself "$@"\n`, { mode: 0o755 });
  writeFileSync(join(at, "Dockerfile"), `FROM ${base}\nUSER root\nRUN apk add --no-cache sqlite >/dev/null && mv /usr/local/bin/vigie /usr/local/bin/vigie-itself\nCOPY vigie /usr/local/bin/vigie\nRUN ${files || "true"}\nUSER vigie\n`);
  sh(`docker build -q -t ${from}:${version} ${at} && docker push -q ${from}:${version}`);
}
/** The names that move, as the release writes them. */
const out = (version: string, ...names: string[]) => sh(`docker buildx imagetools create --annotation index:org.opencontainers.image.version=${version} ${names.map((name) => `--tag ${from}:${name}`).join(" ")} ${from}:${version}`);

beforeAll(() => {
  // One that was killed outright could not tidy up.
  for (const name of docker("ps", "-a", "--format", "{{.Names}}", "--filter", "name=^vigie-update-[0-9]+-registry$")) {
    const pid = Number(name.split("-")[2]);
    if (Bun.spawnSync(["ps", "-p", String(pid)]).exitCode !== 0) sweep(`vigie-update-${pid}`);
  }
  mkdirSync(bin);
  // Not the one of whoever runs this.
  writeFileSync(join(bin, "crontab"), `#!/bin/sh\nif [ "$1" = -l ]; then cat "${folder}/cron" 2>/dev/null; else cat > "${folder}/cron"; fi\n`);
  chmodSync(join(bin, "crontab"), 0o755);
  sh(`docker run -d --name ${project}-registry --label vigie.images=${from} -p 127.0.0.1:${port}:5000 registry:2`);
  sh(`docker create --label com.docker.compose.project=${project} --name ${project}-files ${base} && docker cp ${project}-files:/app/deploy . && docker rm -v ${project}-files`);
  next("2.90.0");
  writeFileSync(join(deploy, ".env"), `COMPOSE_PROJECT_NAME=${project}\nCLICKHOUSE_PASSWORD=proof\nBETTER_AUTH_SECRET=${"proof".repeat(8)}\nVIGIE_DEFINITIONS_DIR=./definitions\nVIGIE_PUBLIC_URL=http://localhost:${app}\nVIGIE_APP_PORT=${app}\nVIGIE_OTLP_PORT=${otlp}\nVIGIE_IMAGE=${from}:2.90.0`, { mode: 0o600 });
  sh("deploy/install.sh");
  key = compose("exec -T vigie vigie token --kind ingest --name kept-key").split("\n").at(-1)!;
}, 240_000);

afterAll(clean, 60_000);

test("--check says what is out, and changes nothing", async () => {
  expect(await send("before")).toEqual({ accepted: 1 });
  sh(`docker tag ${from}:2.90.0 ${from}:2 && docker push -q ${from}:2`);
  // Without a word in the index, the version is read from the image.
  expect(update("--check").said).toBe("Vigie 2.90.0 runs. It is the newest 2.x.\n");

  next("2.90.1", { files: "echo '# of 2.90.1' >> deploy/Caddyfile && echo new > deploy/new.txt" });
  next("3.0.0");
  out("2.90.1", "2");
  out("3.0.0", "latest");
  const { said, code } = update("--check");
  expect(code).toBe(0);
  expect(said).toContain("Vigie 2.90.0 runs. 2.90.1 is out: https://github.com/ChronicStone/vigie/releases/tag/v2.90.1\nTo update: deploy/update.sh\n3.0.0 is out too, a new major version: ");
  expect(runs()).toBe("2.90.0");
  expect(existsSync(join(deploy, ".update"))).toBe(false);
}, 120_000);

test("a file changed by hand, or an image named elsewhere, stops it before anything", () => {
  writeFileSync(join(deploy, "Caddyfile"), `${read("Caddyfile")}# mine\n`);
  expect(update().said).toContain("Changed by hand here, and also by 2.90.1: Caddyfile.");
  writeFileSync(join(deploy, "Caddyfile"), read("Caddyfile").replace("# mine\n", ""));

  writeFileSync(join(deploy, "compose.override.yml"), "services:\n  vigie:\n    image: vigie:mine\n");
  expect(update().said).toContain("Your Compose override names the image of Vigie.");
  // One that changes something else counts in the trial, and after. So does what somebody wrote in a file that the release leaves alone.
  writeFileSync(join(deploy, "compose.override.yml"), "services:\n  vigie:\n    environment:\n      MINE: kept\n");
  writeFileSync(join(deploy, "clickhouse/small.xml"), `${read("clickhouse/small.xml")}<!-- mine -->\n`);
  expect(runs()).toBe("2.90.0");
}, 120_000);

test("without a network, or without room, it says so and changes nothing", () => {
  const { said, code } = update("", { VIGIE_UPDATE_FROM: "nowhere.invalid/vigie" });
  expect([code, said.split("\n").at(-2)]).toEqual([1, "nowhere.invalid/vigie does not answer, or has no version 2. Nothing was changed."]);
  // df of a disk that is almost full.
  writeFileSync(join(bin, "docker"), `#!/bin/sh\ncase "$*" in *"df -Pk"*) echo 300000; echo 4000 ;; *) exec "${Bun.which("docker")}" "$@" ;; esac\n`, { mode: 0o755 });
  expect(update().said).toContain("The disk has 292 MB free, and the update needs 1035. Nothing was changed.");
  rmSync(join(bin, "docker"));
  expect(runs()).toBe("2.90.0");
}, 60_000);

test("it updates, with its data and its new files, and a second time has nothing to do", async () => {
  const volumes = unnamed();
  const secrets = read(".env").split("\n").filter((line) => !line.startsWith("VIGIE_IMAGE"));
  const { said, code } = update();
  expect(said).toMatch(/Image\n(.*\n)*Trial, on a copy\n(✓ .*\n)+Backup\n✓ .*vigie\.db\n✓ .*auth\.db\nSwitch\n(.*\n)*Vigie 2\.90\.1 runs\. It was away for \d+ s\.\nTo go back: deploy\/update\.sh back\n$/);
  expect([code, runs(), unnamed()]).toEqual([0, "2.90.1", volumes]);
  expect(await send("after")).toEqual({ accepted: 1 });
  expect(await kept(2)).toBe("['before','after']");
  expect([read("Caddyfile").endsWith("# of 2.90.1\n"), read("new.txt"), read("clickhouse/small.xml").endsWith("<!-- mine -->\n")]).toEqual([true, "new\n", true]);
  expect(compose("exec -T vigie printenv MINE")).toBe("kept");
  // The rest of .env is as it was, for nobody else to read.
  expect(read(".env").split("\n").filter((line) => line && !line.startsWith("VIGIE_IMAGE"))).toEqual(secrets);
  expect(sh("ls -l deploy/.env").said).toStartWith("-rw-------");
  expect(update().said).toStartWith("Vigie 2.90.1 runs. It is the newest 2.x.\n");
}, 180_000);

test("one that never answers is taken back, with the data as it was before it touched it", async () => {
  // It upgrades vigie.db as a version does, copy first. An older one refuses such a file, so only the copy can bring it back.
  next("2.90.2", { start: `cd /data && mkdir -p backups/before-upgrade && step=$(sqlite3 vigie.db "SELECT max(id) FROM migration") && rm -f backups/before-upgrade/vigie.step-$step.db && sqlite3 vigie.db "VACUUM INTO 'backups/before-upgrade/vigie.step-$step.db'" && sqlite3 vigie.db "INSERT INTO migration (id, name, at) VALUES ($step + 1, 'of the next', 0)"; echo "It fell"; exit 1` });
  out("2.90.2", "2");
  const { said, code } = update();
  expect(code).toBe(1);
  expect(said).toContain("It fell");
  expect(said).toContain("Going back to 2.90.1.\n");
  expect(said).toContain("vigie.db is the copy made before the upgrade.\n");
  expect(said).toContain("Vigie 2.90.1 runs again, with its data. 2.90.2 did not answer.");
  expect([runs(), read(".env").includes(`VIGIE_IMAGE=${from}:2.90.1`), existsSync(join(deploy, ".update/plan"))]).toEqual(["2.90.1", true, false]);
  expect(await send("again")).toEqual({ accepted: 1 });
  expect(await kept(3)).toBe("['before','after','again']");
}, 180_000);

test("every night: on, off, and never again the version that fell", () => {
  expect(update("auto").said).toBe("Off. To turn it on: deploy/update.sh auto on\n");
  update("auto on");
  update("auto on");
  const lines = readFileSync(join(folder, "cron"), "utf8").trim().split("\n");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^\d+ 3 \* \* \* '.+\/deploy\/update\.sh' --auto # vigie-update-\d+$/);
  // What cron would run, from where it would.
  sh(lines[0]!.replace(/^\S+ 3 \* \* \* /, "").replace(/ #.*/, ""), { cwd: "/" });
  expect(read("update.log")).toMatch(/Looking for a new version\nVigie 2\.90\.1 runs\. 2\.90\.2 is out: .+\nIt was tried, and Vigie went back\. To try again: deploy\/update\.sh\n$/);
  update("auto off");
  expect([readFileSync(join(folder, "cron"), "utf8"), update("auto").said.split(".")[0]]).toEqual(["", "Off"]);
}, 60_000);

test("cut in the middle, it goes on where it was", async () => {
  next("2.90.3");
  out("2.90.3", "2");
  const running = Bun.spawn(["deploy/update.sh"], { cwd: folder, env, stdout: "pipe", stderr: "ignore" });
  while (!read(".env").includes(":2.90.3")) await Bun.sleep(20);
  // As the power does: nothing of it runs any more, and nothing was tidied.
  running.kill(9);
  await running.exited;
  expect(update("--check").said).toContain("An update was cut. deploy/update.sh finishes it.");
  const { said, code } = update();
  expect([code, said.split("\n")[0], runs()]).toEqual([0, "The update to 2.90.3 was cut. It goes on.", "2.90.3"]);
  expect(existsSync(join(deploy, ".update/plan"))).toBe(false);
}, 180_000);

test("back goes to the version before, once, and an older version is not an update", async () => {
  expect(update("2.90.1").said).toContain("2.90.3 runs, and 2.90.1 is older. deploy/update.sh back goes to the version before.");
  expect(update("back").said).toMatch(/Vigie 2\.90\.1 runs again\. It was away for \d+ s\.\n$/);
  expect([runs(), await kept(3)]).toEqual(["2.90.1", "['before','after','again']"]);
  expect(update("back").said).toContain("There is no version to go back to");
  expect(update("nonsense").said).toContain('"nonsense" is not a version, such as 2.4.0.');
}, 180_000);

test("a new major version is taken when it is asked for", () => {
  const { said, code } = update("3.0.0");
  expect([code, runs(), said.includes("Vigie 3.0.0 runs.")]).toEqual([0, "3.0.0", true]);
}, 180_000);
