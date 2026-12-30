#!/usr/bin/env bun
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { platform, arch, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { localDataFolder } from "../server/data-folder.ts";
import { type TokenScope } from "../server/state/tokens.ts";
import { marksOf } from "../server/definitions/files.ts";
import { client, deploying } from "./client.ts";
import { Misused } from "./ending.ts";
import { type Command, type Given, given } from "./help.ts";
import { main, type Run } from "./main.ts";
import { bad, bold, dim, ok, VIGIE } from "./say.ts";

const root = resolve(import.meta.dir, "..");
/** One file with everything in it, made by scripts/build-binary.ts. There is no checkout around it, and no Bun. */
const compiled = Bun.isStandaloneExecutable;
/** Reads what was typed, then runs. */
const typed = <C extends Command>(command: C, run: (typed: { values: Given<C>; positionals: string[] }) => ReturnType<Run>): Run => (rest) => run(given(command, rest));

const has = (bin: string) => spawnSync("sh", ["-c", `command -v ${bin}`], { stdio: "ignore" }).status === 0;
const dataDir = localDataFolder;

async function waitFor(url: string, seconds = 60) {
  for (let i = 0; i < seconds * 2; i++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return true;
    } catch {}
    await Bun.sleep(500);
  }
  return false;
}

async function google(domain: string | undefined, clientId: string | undefined) {
  const { migrateAuth } = await import("../server/auth.ts");
  const { googleAddress, signInWithGoogle } = await import("../server/api/company.ts");
  const { onTheServer } = await import("../server/api/recover.ts");
  await migrateAuth();
  if (!domain || !clientId) {
    console.log(`In Google's console, as an administrator of your Workspace:

  1. ${bold("Google Auth Platform, Audience")}: choose ${bold("Internal")}
  2. ${bold("Clients")}: create a client of type ${bold("Web application")}
  3. ${bold("Authorised redirect URIs")}: add ${bold(googleAddress())}

Then: ${VIGIE} access google --domain <your domain> --client-id <the client ID>`);
    return;
  }
  const clientSecret = process.env.VIGIE_GOOGLE_CLIENT_SECRET ?? prompt("Client secret:") ?? "";
  const { name, domains, enabled, addresses } = await signInWithGoogle({ domains: domain.split(","), clientId: clientId.trim(), clientSecret: clientSecret.trim() }, onTheServer);
  ok(`${name} is set up for ${domains.join(", ")}`);
  if (!enabled) console.log(`\nGoogle sends people back to ${addresses.callback}.\nIt is closed until an owner has tried it: try it in Settings, Security, then turn it on there.`);
}

/** Local mode uses the same engine as production: an installed clickhouse, else Docker, else a downloaded binary. */
async function ensureClickHouse(): Promise<{ url: string; stop?: () => void; how: string }> {
  if (process.env.CLICKHOUSE_URL) return { url: process.env.CLICKHOUSE_URL, how: "CLICKHOUSE_URL" };
  const port = Number(process.env.VIGIE_CH_PORT ?? 18123);
  const url = `http://127.0.0.1:${port}`;
  if (await waitFor(`${url}/ping`, 0.5)) return { url, how: "already running" };
  const dir = join(dataDir(), "clickhouse");
  mkdirSync(dir, { recursive: true });
  const configPath = join(dir, "config.xml");
  const shipped = (file: string) => readFileSync(join(root, "deploy/clickhouse", file), "utf8");
  writeFileSync(
    configPath,
    // A laptop has room, and the desktop build of ClickHouse resides far above the server's. The server's cap stays in the file.
    shipped("vigie.xml").replace(/<max_server_memory_usage>\d+/, "<max_server_memory_usage>3000000000").replace(/<logger>.*<\/logger>/, "").replace("</clickhouse>", `  <http_port>${port}</http_port>\n  <listen_host>127.0.0.1</listen_host>\n  <path>${dir}/data/</path>\n  <tmp_path>${dir}/tmp/</tmp_path>\n  <user_files_path>${dir}/files/</user_files_path>\n  <format_schema_path>${dir}/schemas/</format_schema_path>\n  <logger><level>warning</level><console>0</console><log>${dir}/clickhouse.log</log><errorlog>${dir}/clickhouse.err.log</errorlog></logger>\n  <users><default><password></password><networks><ip>127.0.0.1</ip><ip>::1</ip></networks><profile>default</profile><quota>default</quota><access_management>1</access_management></default></users>\n  <profiles><default/></profiles>\n  <quotas><default/></quotas>\n</clickhouse>`),
  );
  // What start.sh does in a container.
  const small = join(dir, "config.d", "vigie_small.xml");
  if (totalmem() < 1800 * 1024 * 1024) await Bun.write(small, shipped("small.xml"));
  else rmSync(small, { force: true });
  let binary = has("clickhouse") ? "clickhouse" : "";
  if (!binary && has("docker") && spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0) {
    const name = "vigie-local-ch";
    spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
    // Docker mounts files from the disk, and in the compiled binary the profiles are not on it.
    const profiles = join(dir, "docker");
    for (const file of ["start.sh", "vigie.xml", "small.xml"]) await Bun.write(join(profiles, file), shipped(file));
    const run = spawnSync("docker", ["run", "-d", "--name", name, "-p", `127.0.0.1:${port}:8123`, "-v", `${name}:/var/lib/clickhouse`, "-v", `${profiles}:/vigie:ro`, "-e", "CLICKHOUSE_SKIP_USER_SETUP=1", "--memory", "1g", "--entrypoint", "sh", "clickhouse/clickhouse-server:25.8", "/vigie/start.sh"], { stdio: ["ignore", "ignore", "inherit"] });
    if (run.status === 0 && (await waitFor(`${url}/ping`, 60))) return { url, how: "Docker", stop: () => void spawnSync("docker", ["stop", name], { stdio: "ignore" }) };
  }
  if (!binary) {
    const target = join(dataDir(), "bin", "clickhouse");
    if (!existsSync(target)) {
      mkdirSync(join(dataDir(), "bin"), { recursive: true });
      const os = platform() === "darwin" ? "macos" : "amd64";
      const flavor = platform() === "darwin" ? (arch() === "arm64" ? "macos-aarch64" : "macos") : arch() === "arm64" ? "aarch64" : os;
      // The release of the server's Compose file. What is there under its name is whole: a download that was stopped is not.
      const response = await fetch(`https://builds.clickhouse.com/25.8/${flavor}/clickhouse`);
      if (!response.ok) throw new Error(`Could not download ClickHouse: ${response.status}. Install it or start Docker.`);
      console.log(`Downloading ClickHouse, ${Math.round(Number(response.headers.get("content-length")) / 1e6)} MB, once…`);
      await Bun.write(`${target}.part`, response);
      chmodSync(`${target}.part`, 0o755);
      renameSync(`${target}.part`, target);
    }
    binary = target;
  }
  const child = spawn(binary, ["server", "--config-file", configPath], { stdio: "ignore", detached: false });
  if (!(await waitFor(`${url}/ping`, 40))) throw new Error(`ClickHouse did not start. See ${dir}/clickhouse.err.log`);
  return { url, how: binary === "clickhouse" ? "installed binary" : "downloaded binary", stop: () => child.kill() };
}

/** Whether it took the small profile, which it chooses by itself. A store that is there already may be somebody else's. */
async function readiness({ url, how }: { url: string; how: string }) {
  const limit = Number(await fetch(`${url}/?query=${encodeURIComponent("SELECT value FROM system.server_settings WHERE name = 'max_server_memory_usage'")}`).then((answer) => (answer.ok ? answer.text() : ""), () => ""));
  return `ClickHouse ready (${how}${limit ? `, ${limit < 600e6 ? "small" : "usual"} profile: ${Math.round(limit / 1e6)} MB of memory at most` : ""})`;
}

/** A checkout builds the app once; an installed package ships it built. */
function ensureBuilt() {
  if (compiled) return;
  if (existsSync(join(root, "dist/client")) && existsSync(join(root, "dist/server/server.js"))) return;
  if (!existsSync(join(root, "web/src"))) throw new Error("This copy of Vigie has no built app. Reinstall it.");
  console.log("Building the app once…");
  const built = spawnSync("bun", ["run", "build"], { cwd: root, stdio: "inherit" });
  if (built.status !== 0) throw new Error("The build failed.");
}

/**
 * Two things may be here. Definitions of the first version, which the server reads from their folder: --definitions, else
 * the demo ones with the demo data, else an empty folder. And those of the app, which are applied, again at each save.
 */
async function findDefinitions(given?: string, demo = false): Promise<{ folder: string; applies?: string; says: string }> {
  const [{ filesAt, USUAL }, { usesFirstVersion }] = await Promise.all([import("./commands/definitions.ts"), import("./first-version.ts")]);
  const here = (given ? [given] : USUAL).map((each) => resolve(each)).filter(existsSync);
  if (given && !here.length) throw new Error(`There is nothing at ${given}.`);
  const old = here.find((path) => usesFirstVersion(filesAt(path)));
  const applies = here.find((path) => path !== old && filesAt(path).length);
  if (old || demo) return { folder: old ?? (await (await import("./demo-shop.ts")).demoFiles(dataDir)).server, applies, says: applies ?? old ?? "those of the made-up shop" };
  const empty = join(dataDir(), "definitions");
  mkdirSync(empty, { recursive: true });
  return { folder: empty, applies, says: applies ?? "none yet: write yours in vigie/, in the folder of your app" };
}

/** On a Vigie with nothing of its own, the demo data comes with the definitions of its shop, before it: what went wrong is told from its alerts. */
async function demoShop(url: string, seeding: boolean) {
  const { answerAsShop, applyShop, demoFiles } = await import("./demo-shop.ts");
  try {
    const { shop } = await demoFiles(dataDir);
    const key = await applyShop(shop, url, seeding);
    if (key) answerAsShop(shop, key);
  } catch (error) {
    // The data is all there without it: orders then go by their id.
    console.log(dim(`The demo shop does not answer: ${error instanceof Error ? error.message : String(error)}`));
  }
}
/** `vigie seed --live --app`: whoever sends the shop's traffic is its app too, for the Vigie of the same folder: it says what it is made of, then answers. One that is still there is waited for. */
async function playShop() {
  const [{ answerAsShop, applyShopHere, demoFiles }, { keyForApps }, { shopApi }] = await Promise.all([import("./demo-shop.ts"), import("../server/definitions/calls.ts"), import("../server/seed-acts.ts")]);
  const { shop } = await demoFiles(dataDir);
  await applyShopHere(shop);
  try {
    answerAsShop(shop, keyForApps(), shopApi);
  } catch {
    setTimeout(playShop, 5_000).unref();
  }
}

/** The first free port from here. 4318 is every OpenTelemetry tool's default, so it is often taken. */
function freePort(start: number) {
  for (let port = start; port < start + 50; port++) {
    try {
      void Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response() }).stop(true);
      return port;
    } catch {
      // Taken: try the next one.
    }
  }
  throw new Error(`No free port near ${start}.`);
}

/**
 * The demo's four weeks before today, and the people of the shop. It writes in Vigie's own files, so it runs where they are.
 * On a server the first account is a real person's: made-up owners would keep them out.
 */
const history = async (environment: string, vigie: string, env: NodeJS.ProcessEnv = {}) => {
  Object.assign(process.env, env);
  const { arrived, seedHistory } = await import("../server/seed-history.ts");
  return {
    arrived,
    // Two weeks: this one, and the one that it is compared with.
    visits: 14 * 24,
    sent: async (now: number) => {
      await seedHistory({ environment, now });
      const { config } = await import("../server/config.ts");
      if (config.mode === "local") await (await import("../server/seed-people.ts")).seedPeople({ environment, vigie });
    },
  };
};

const commands: Partial<Record<Command, Run>> = {
  /** Everything on this machine from an installed package: ClickHouse, ingest and the built app. */
  up: typed("up", async ({ values }) => {
    // Refused at once, not after the build of a fresh checkout.
    dataDir();
    ensureBuilt();
    const clickhouse = await ensureClickHouse();
    ok(await readiness(clickhouse));
    const uiPort = values.port ?? process.env.VIGIE_UI_PORT ?? String(freePort(5310));
    const wantedIngest = Number(process.env.VIGIE_INGEST_PORT ?? 4318);
    const ingestPort = freePort(wantedIngest);
    if (ingestPort !== wantedIngest) console.log(`Port ${wantedIngest} is taken, so data goes to ${ingestPort}.`);
    const { folder: definitions, applies, says } = await findDefinitions(values.definitions, values.seed);
    const env = { ...process.env, CLICKHOUSE_URL: clickhouse.url, VIGIE_MODE: process.env.VIGIE_MODE ?? "local", VIGIE_UI_PORT: uiPort, VIGIE_INGEST_PORT: String(ingestPort), VIGIE_PUBLIC_URL: process.env.VIGIE_PUBLIC_URL ?? `http://localhost:${uiPort}`, VIGIE_DEFINITIONS: definitions, VIGIE_STARTED_BY: "up", ...(values.seed && !applies && (await (await import("./demo-shop.ts")).demoCode(dataDir))) };
    const child = compiled ? spawn(process.execPath, ["start"], { stdio: "inherit", env }) : spawn(process.execPath, [join(root, `server/index.${import.meta.path.endsWith(".js") ? "js" : "ts"}`)], { cwd: root, stdio: "inherit", env });
    let stopping = false;
    const stop = () => {
      stopping = true;
      child.kill();
      clickhouse.stop?.();
      process.exit(0);
    };
    child.on("exit", (code) => {
      if (!stopping) {
        clickhouse.stop?.();
        process.exit(code ?? 0);
      }
    });
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    const ready = await waitFor(`http://127.0.0.1:${ingestPort}/health`, 5 * 60);
    if (!ready) return bad("Vigie did not start. The lines above say why.");
    process.env.CLICKHOUSE_URL = clickhouse.url;
    if (!applies) await demoShop(`http://127.0.0.1:${uiPort}`, Boolean(values.seed));
    if (values.seed) {
      console.log("Filling it with a day of a made-up shop…");
      const { seed } = await import("../server/seed.ts");
      await seed({ target: `http://127.0.0.1:${ingestPort}`, hours: 24, environment: "DEV", rate: 14, live: false, ...(await history("DEV", `http://127.0.0.1:${ingestPort}`, env)) });
    }
    console.log(`\n${bold("Vigie is ready")} on http://localhost:${uiPort}`);
    console.log(`  Definitions  ${says}`);
    console.log(`  Your app     ${bold("npx @vigiejs/cli init")}`);
    console.log(`  Anything     OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:${ingestPort}\n`);
    const commands = await import("./commands/definitions.ts");
    // Those of the usual places are found again, all of them. Vigie goes on when they cannot be applied.
    if (applies) void commands.follow(!values.definitions && commands.usualIn(".")[0] === applies ? undefined : applies, { url: `http://localhost:${uiPort}` }).catch((error: unknown) => bad(error instanceof Error ? error.message : String(error)));
    await new Promise(() => {});
  }),
  dev: typed("dev", async ({ values }) => {
    if (compiled) throw new Error("vigie dev is for working on Vigie itself, from a checkout. Run vigie instead.");
    const clickhouse = await ensureClickHouse();
    ok(await readiness(clickhouse));
    process.env.CLICKHOUSE_URL = clickhouse.url;
    process.env.VIGIE_MODE ??= "local";
    const webPort = values.port ?? process.env.VIGIE_WEB_PORT ?? String(freePort(5310));
    const wantedIngest = Number(process.env.VIGIE_INGEST_PORT ?? 4318);
    const ingestPort = freePort(wantedIngest);
    if (ingestPort !== wantedIngest) console.log(`Port ${wantedIngest} is taken, so data goes to ${ingestPort}.`);
    process.env.VIGIE_INGEST_PORT = String(ingestPort);
    process.env.VIGIE_PUBLIC_URL ??= `http://localhost:${webPort}`;
    if (values.seed) Object.assign(process.env, await (await import("./demo-shop.ts")).demoCode(dataDir));
    let child: ChildProcess;
    let stopping = false;
    const boot = () => {
      child = spawn("bun", ["--bun", "x", "vite", "dev", "--port", webPort, "--clearScreen", "false"], { cwd: root, stdio: "inherit", env: { ...process.env, VIGIE_DEV: "1" } });
      // Exit code 75 means a server file changed: start again with the new code.
      child.on("exit", (code) => {
        if (!stopping && code === 75) boot();
        else if (!stopping) process.exit(code ?? 0);
      });
    };
    boot();
    const ready = await waitFor(`http://127.0.0.1:${ingestPort}/health`, 5 * 60);
    if (values.seed && ready) {
      await demoShop(`http://localhost:${webPort}`, true);
      const { seed } = await import("../server/seed.ts");
      await seed({ target: `http://127.0.0.1:${ingestPort}`, hours: 24, environment: "DEV", rate: 14, live: false, ...(await history("DEV", `http://127.0.0.1:${ingestPort}`)) });
    }
    if (ready) {
      ok(`Vigie is on http://localhost:${webPort}`);
      ok(`Send telemetry to http://localhost:${ingestPort}`);
    }
    const stop = () => {
      stopping = true;
      child.kill();
      clickhouse.stop?.();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    await new Promise(() => {});
  }),
  deploy: deploying(marksOf),
  async start() {
    await import("../server/index.ts");
    return new Promise(() => {});
  },
  /** For a container's health check. */
  async health() {
    const response = await fetch(`http://127.0.0.1:${process.env.VIGIE_UI_PORT || 4310}/health`, { signal: AbortSignal.timeout(3000) });
    return response.ok ? 0 : 1;
  },
  seed: typed("seed", async ({ values }) => {
    const { seed } = await import("../server/seed.ts");
    const target = values.target ?? `http://127.0.0.1:${process.env.VIGIE_INGEST_PORT ?? 4318}`;
    // Its server makes the files the shop is written in.
    if (values.app && (await waitFor(`${target}/health`, 60))) await playShop();
    await seed({ target, hours: Number(values.hours ?? 24), environment: values.env ?? "PRD", rate: Number(values.rate ?? 14), live: Boolean(values.live), key: values.key, ...(values.history && (await history(values.env ?? "PRD", target))) });
  }),
  /** First run on a server: secrets, first ingest key, first admin. Safe to run again. */
  setup: typed("setup", async ({ values }) => {
    const { auth, migrateAuth, setupCode, hasOwner } = await import("../server/auth.ts");
    await migrateAuth();
    const { createToken, listTokens } = await import("../server/state/tokens.ts");
    if (!listTokens().some((t: any) => t.kind === "ingest" && !t.revoked_at)) {
      const key = createToken({ kind: "ingest", name: "First service", owner: "setup" });
      console.log(`\n${bold("Ingest key")} (shown once):\n  ${key.secret}\n`);
    } else ok("An ingest key already exists");
    if (hasOwner()) ok("An owner already exists");
    else if (values.email && values.password) {
      await auth.api.signUpEmail({ body: { email: values.email, password: values.password, name: values.name ?? values.email.split("@")[0]! }, headers: new Headers({ "x-vigie-setup-code": setupCode() }) });
      ok(`Owner created: ${values.email}`);
    } else console.log(`Open the app to create the first owner, or run: ${bold("vigie setup --email you@example.com --password …")}`);
  }),
  /** Answers `replay()` of the SDK, in the tests of an app. It reads lines and writes lines, and nobody types it. */
  async replay() {
    // Nothing of the Vigie on this machine is opened: its rules on what to mask would change what a test says.
    const own = mkdtempSync(join(tmpdir(), "vigie-replay-"));
    process.on("exit", () => rmSync(own, { recursive: true, force: true }));
    process.env.CLICKHOUSE_URL ??= `http://127.0.0.1:${process.env.VIGIE_CH_PORT ?? 18123}`;
    const { replayStore } = await import("../server/replay/store.ts");
    Object.assign(process.env, { VIGIE_DATA_DIR: own, CLICKHOUSE_DATABASE: await replayStore(process.env.CLICKHOUSE_URL) });
    await (await import("../server/replay/index.ts")).serveReplay();
  },
  /** What is of before, written as it is today, and the packages that no longer serve. The definitions of Vigie 1 are not touched. */
  upgrade: typed("upgrade", async ({ values, positionals }) => {
    process.env.VIGIE_DATA_DIR ??= join(dataDir(), "check");
    return (await import("./commands/upgrade.ts")).upgrade(positionals[0], values);
  }),
  /** Whether this server has what it needs: definitions that load, ClickHouse, a secret. */
  async doctor() {
    process.env.VIGIE_DATA_DIR ??= join(dataDir(), "check");
    const { config } = await import("../server/config.ts");
    const { chooseReader, ping } = await import("../server/lib/clickhouse.ts");
    const { redactSecrets } = await import("../server/lib/secrets.ts");
    const { loadExtensions } = await import("../server/extensions/index.ts");
    const registry = await loadExtensions();
    let failed = 0;
    for (const item of registry.loaded) {
      if (item.ok) ok(`${item.file} ${dim(item.label)}`);
      else {
        bad(`${item.file}: ${item.error}`);
        failed++;
      }
    }
    if (await ping()) {
      ok(`ClickHouse answers at ${redactSecrets(config.clickhouse.url)}`);
      // Nothing is broken without it, so it does not count.
      if (await chooseReader()) ok("Vigie reads it with an account that can do nothing else");
      else if (config.mode === "server") console.log(dim("- Vigie reads it with an account that can also write. The Compose file of this version makes one that cannot."));
    }
    else {
      bad(`ClickHouse does not answer at ${redactSecrets(config.clickhouse.url)}`);
      failed++;
    }
    const { saysOf, unreadableSecrets } = await import("../server/api/kept-secrets.ts");
    for (const lost of await unreadableSecrets()) {
      bad(`${saysOf(lost)}${lost.of ? ` Of ${lost.of.join(", ")}.` : ""}`);
      failed++;
    }
    for (const warning of await (await import("../server/lib/app-role.ts")).roleWarnings()) {
      bad(warning);
      failed++;
    }
    if (config.mode === "server" && !config.auth.secret) {
      bad("BETTER_AUTH_SECRET is not set");
      failed++;
    }
    console.log(failed ? `\n${failed} to fix.` : "\nEverything is fine.");
    return failed ? 1 : 0;
  },
  /** A consistent copy of the state: issues, alerts, dashboards, tokens, members. Telemetry itself ages out on its own. */
  async backup() {
    const { config } = await import("../server/config.ts");
    const { onlyOurs } = await import("../server/state/open.ts");
    const { Database } = await import("bun:sqlite");
    const files = { "vigie.db": config.stateFile, "auth.db": join(config.dataDir, "auth.db") };
    // A copy without one of them would pass for a whole one until the day it is needed.
    const missing = Object.values(files).filter((file) => !existsSync(file));
    if (missing.length) {
      for (const file of missing) bad(`There is no ${file}. VIGIE_DATA_DIR and VIGIE_STATE_DB say where Vigie keeps its files`);
      process.exit(1);
    }
    const dir = join(config.dataDir, "backups", new Date().toISOString().replace(/[:.]/g, "-"));
    // They hold what the two files hold, so they are read by the same one.
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [name, file] of Object.entries(files)) {
      const source = new Database(file, { readonly: true });
      source.exec(`VACUUM INTO '${join(dir, name)}'`);
      source.close();
      onlyOurs(join(dir, name));
      ok(join(dir, name));
    }
  },
  /** Compares with HyperDX during dual-write. The password comes from HYPERDX_CLICKHOUSE_PASSWORD, never a flag. */
  parity: typed("parity", async ({ values }) => {
    const hyperdxUrl = values.url ?? process.env.HYPERDX_CLICKHOUSE_URL;
    if (!hyperdxUrl) throw new Misused("Give the HyperDX ClickHouse with --url or HYPERDX_CLICKHOUSE_URL.");
    const { parity, PARITY_CHECKS, tileChecks } = await import("../server/parity.ts");
    // The app keeps its HyperDX dashboards as code: pass that file to compare every tile too.
    const spec = values.dashboards ? await import(resolve(values.dashboards)) : null;
    const checks = [...PARITY_CHECKS, ...(spec ? spec.DASHBOARDS.flatMap(tileChecks) : [])];
    const { config } = await import("../server/config.ts");
    const result = await parity(
      { url: hyperdxUrl, user: values.user ?? process.env.HYPERDX_CLICKHOUSE_USER ?? "default", password: process.env.HYPERDX_CLICKHOUSE_PASSWORD ?? "", database: values.database ?? "default" },
      { url: config.clickhouse.url, user: config.clickhouse.user, password: config.clickhouse.password, database: config.clickhouse.database },
      Number(values.hours ?? 24),
      checks,
    );
    for (const row of result.rows) console.log(`${row.ok ? "ok  " : "DIFF"}  ${row.name.padEnd(26)} ${row.key.padEnd(38).slice(0, 38)} ${String(row.hyperdx).padStart(9)} ${String(row.vigie).padStart(9)}  ${row.diff.toFixed(2)}%`);
    for (const failure of result.failed) console.log(`FAIL  ${failure.name}: ${failure.error}`);
    console.log(result.ok ? `\nWithin limits: ${result.rows.length} rows.` : `\nNot within limits: ${result.rows.filter((r) => !r.ok).length} of ${result.rows.length} rows, ${result.failed.length} checks could not run.`);
    return result.ok ? 0 : 1;
  }),
  token: typed("token", async ({ values }) => {
    await (await import("../server/auth.ts")).upgradeAuth();
    const { createToken } = await import("../server/state/tokens.ts");
    const token = createToken({ kind: (values.kind ?? "api") as any, name: values.name ?? "CLI", scope: values.scope as TokenScope | undefined, environment: values.env, owner: "cli", sites: values.sites?.split(","), services: values.services?.split(",").map((each) => each.trim()), perMinute: values["per-minute"] ? Number(values["per-minute"]) : undefined });
    console.log(token.secret);
  }),
  /** On the server itself: for the day no owner gets in, and to set up a company's sign-in without its screen. */
  access: typed("access", async ({ values, positionals }) => {
    if (positionals[0] === "google") {
      return google(values.domain, values["client-id"]);
    }
    if (positionals[0] !== "recover") throw new Misused("Say which: vigie access recover, or vigie access google. vigie help access lists what they take.");
    const { migrateAuth } = await import("../server/auth.ts");
    const { recoverOwner } = await import("../server/api/recover.ts");
    await migrateAuth();
    const { email, url, did } = await recoverOwner({ email: values.email, allowPasswords: values["allow-passwords"], dropTwoFactor: values["drop-two-factor"] });
    for (const each of did) ok(each);
    console.log(`\n${bold(`For ${email}, once`)}:\n  ${url}\n`);
  }),
  /** Vigie upgrades itself when it starts. This says before that whether it will work. */
  migrate: typed("migrate", async ({ values }) => {
    if (!values.check) throw new Misused("Vigie upgrades its files by itself when it starts. To try it on a copy first: vigie migrate --check");
    const { rehearse } = await import("./commands/migrate.ts");
    // The folder `vigie start` would use.
    const steps = await rehearse(process.env.VIGIE_MODE === "server" ? (process.env.VIGIE_DATA_DIR ?? "/data") : dataDir(), process.env.VIGIE_STATE_DB);
    for (const { good, says } of steps) (good ? ok : bad)(says);
    const works = steps.every(({ good }) => good);
    console.log(works ? "\nThe upgrade works. Nothing was changed." : "\nNothing was changed.");
    return works ? 0 : 1;
  }),
};

// Not for people: `server/definitions/load.ts` starts it to read definitions in a process of their own.
if (process.argv[2] === "read-definitions") await (await import("../server/definitions/child.ts")).child();
// On the server, a key is made and a doctor looks at what is there, and not over the network.
else await main({ ...client, ...commands }, process.argv.slice(2), (Object.keys({ ...client, ...commands }) as Command[]).filter((name) => name !== "replay"));
