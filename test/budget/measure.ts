/**
 * What Vigie costs an app: the same one with it and without it, at the same time on the same machine, so that what else
 * runs there weighs on both.
 *
 *     bun test/budget/measure.ts <packs> [hono,bun,nest,adonis] [rounds] [bare,vigie,otel]
 */
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServers } from "./servers.ts";

export type Cost = { /** To where it listens, in ms. */ start: number; /** The time of its processor until it rests. */ startCpu: number; rest: number; /** Milliseconds of processor a second, while nobody asks it anything. */ idle: number; busy: number; /** Of them, what is in use: the rest is what nobody has collected yet. */ alive: number; /** Microseconds of processor for each request. */ cpu: number; /** For one more query of a request. */ query: number; half: number; late: number; sent: number };
type With = { command?: string[]; env?: Record<string, string>; add: Record<string, string> };
export type App = { folder: string; runtime?: "bun"; ways: Record<string, With> };

const MB = 1024 * 1024;
const middle = (all: number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]!;

/** What is said of each app: how Vigie is added to it, as its docs say. `otel`: OpenTelemetry's own, for whoever compares. */
export function appsOf(packed: string): Record<string, App> {
  const pack = (name: string) => `file:${join(packed, `${name}.tgz`)}`;
  const otel = { command: [/* Without it nothing that is imported is followed, and nothing says so. */ "--experimental-loader=@opentelemetry/instrumentation/hook.mjs", "--import", "@opentelemetry/auto-instrumentations-node/register"], env: { OTEL_LOGS_EXPORTER: "otlp", OTEL_SERVICE_NAME: "budget" }, add: { "@opentelemetry/api": "1.10.0", "@opentelemetry/auto-instrumentations-node": "0.83.1", "@opentelemetry/instrumentation": "0.301.2" } };
  const vigie = { WITH: "vigie" };
  return {
    hono: { folder: "hono", ways: { bare: { add: {} }, vigie: { command: ["--import", "@vigiejs/sdk/register"], env: vigie, add: { "@vigiejs/sdk": pack("sdk") } }, otel } },
    bun: { folder: "hono", runtime: "bun", ways: { bare: { add: {} }, vigie: { command: ["--preload", "@vigiejs/sdk/register"], env: vigie, add: { "@vigiejs/sdk": pack("sdk") } } } },
    nest: { folder: "nest", ways: { bare: { add: {} }, vigie: { env: vigie, add: { "@vigiejs/nestjs": pack("nestjs"), "@vigiejs/sdk": pack("sdk") } } } },
    adonis: { folder: "adonis", ways: { bare: { add: {} }, vigie: { env: vigie, add: { "@vigiejs/adonis": pack("adonis"), "@vigiejs/sdk": pack("sdk") } } } },
  };
}

/** Installed as npm gives it, far from this checkout. */
export async function install({ folder: name }: App, { add }: With) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), `vigie-budget-${name}-`)));
  cpSync(join(import.meta.dir, name), folder, { recursive: true });
  cpSync(join(import.meta.dir, "probe.mjs"), join(folder, "probe.mjs"));
  const about = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { dependencies: Record<string, string>; overrides?: object };
  Object.assign(about.dependencies, add);
  about.overrides = Object.fromEntries(Object.entries(add).filter(([, from]) => from.startsWith("file:")));
  writeFileSync(join(folder, "package.json"), JSON.stringify(about));
  const { exited, stderr } = Bun.spawn([process.execPath, "install", "--ignore-scripts", "--production"], { cwd: folder, stdout: "ignore", stderr: "pipe" });
  if (await exited) throw new Error(await new Response(stderr).text());
  const files = [...new Bun.Glob("node_modules/**/*").scanSync({ cwd: folder, dot: true, onlyFiles: true })];
  return { folder, disk: files.reduce((sum, file) => sum + Bun.file(join(folder, file)).size, 0) / MB, remove: () => rmSync(folder, { recursive: true, force: true }) };
}

/** Takes all that comes and answers as Vigie does. */
function startSink() {
  let bytes = 0;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    bytes += (await request.arrayBuffer()).byteLength;
    return Response.json({});
  } });
  return { url: `http://127.0.0.1:${server.port}`, bytes: () => bytes, stop: () => server.stop(true) };
}

/** Requests at a steady pace, whatever the app does of them, as people do. */
async function ask(port: number, count: number, perSecond: number, path = "/orders/7") {
  const { stdout, stderr, exited } = Bun.spawn([process.execPath, join(import.meta.dir, "ask.ts"), String(port), path, String(count), String(perSecond)], { stdout: "pipe", stderr: "pipe" });
  if (await exited) throw new Error(await new Response(stderr).text());
  const said = (await new Response(stdout).json()) as { half: number; late: number; took: number; wrong: string[] };
  if (said.wrong.length) throw new Error(said.wrong[0]);
  // A machine that cannot ask as fast as it is told to measures itself.
  if (said.took > (count / perSecond) * 1_500) console.warn(`${count} requests took ${(said.took / 1_000).toFixed(1)} s instead of ${count / perSecond}: what else runs here is in the way.`);
  return said;
}

/** One life of it: it starts, it rests, it warms up, and it answers a thousand requests a second. */
export async function live(folder: string, { folder: name, runtime }: App, { command = [], env = {} }: With, { warm = 4_000, asked = 8_000, perSecond = 1_000, rest = 5_000 } = {}): Promise<Cost> {
  const [sink, servers] = [startSink(), name === "hono" ? startServers() : undefined];
  const app = Bun.spawn([runtime === "bun" ? process.execPath : "node", ...command, "app.mjs"], {
    cwd: folder,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", ...servers?.env, VIGIE_URL: sink.url, VIGIE_KEY: "vk_budget", OTEL_EXPORTER_OTLP_ENDPOINT: undefined, ...(env.OTEL_SERVICE_NAME && { OTEL_EXPORTER_OTLP_ENDPOINT: sink.url }), ...env },
    stdio: ["ignore", ...(process.env.SAY ? (["inherit", "inherit"] as const) : (["ignore", "ignore"] as const)), "pipe"],
  });
  const heard: ((line: string) => void)[] = [];
  void (async () => {
    let rest = "";
    for await (const part of Bun.file(app.stdio[3]!).stream()) {
      const lines = (rest + Buffer.from(part).toString()).split("\n");
      rest = lines.pop()!;
      for (const line of lines) for (const each of heard) each(line);
    }
  })();
  const next = <Of>(word: string) => new Promise<Of>((resolve, reject) => {
    void app.exited.then((code) => reject(new Error(`It ended with ${code}. SAY=1 shows what it wrote.`)));
    const each = (line: string) => {
      if (!line.startsWith(`${word} `)) return;
      heard.splice(heard.indexOf(each), 1);
      resolve(JSON.parse(line.slice(word.length + 1)) as Of);
    };
    heard.push(each);
  });
  const asks = <Of>(signal: "SIGUSR2" | "SIGHUP", word: string) => {
    const said = next<Of>(word);
    app.kill(signal);
    return said;
  };
  const uses = () => asks<{ rss: number; cpu: number }>("SIGUSR2", "USES");
  try {
    const here = await next<{ port: number; ms: number; cpu: number }>("HERE");
    // The first that leaves loads what sends it, once.
    await Bun.sleep(4_000);
    const began = await uses();
    await Bun.sleep(rest);
    const atRest = await uses();
    await ask(here.port, warm, perSecond * 2);
    await Bun.sleep(500);
    const [before, sent] = [await uses(), sink.bytes()];
    const { half, late } = await ask(here.port, asked, perSecond);
    const held = await uses();
    // What was asked for in its last second is sent after it, and is of its cost too.
    await Bun.sleep(2_500);
    const [after, all] = [await uses(), sink.bytes()];
    const costOf = async (path: string) => {
      const from = await uses();
      await ask(here.port, 1_500, perSecond / 2, path);
      await Bun.sleep(1_500);
      return ((await uses()).cpu - from.cpu) / 1_500;
    };
    const again = ask(here.port, perSecond * 3, perSecond);
    await Bun.sleep(2_500);
    const { alive } = await asks<{ alive: number }>("SIGHUP", "LIVES");
    await again;
    // The first of them is only there to have been asked for once.
    const [, none, ten] = servers ? [await costOf("/lines/10/0"), await costOf("/lines/0/0"), await costOf("/lines/10/0")] : [0, 0, 0];
    return { start: here.ms, startCpu: began.cpu / 1_000, rest: atRest.rss / MB, idle: (atRest.cpu - began.cpu) / rest, busy: held.rss / MB, alive: alive / MB, query: (ten - none) / 10, cpu: (after.cpu - before.cpu) / asked, half, late, sent: (all - sent) / asked };
  } finally {
    app.kill("SIGKILL");
    await sink.stop();
    servers?.stop();
  }
}

/** Each way beside the others, `rounds` times, and the middle of each figure. */
export async function measure(app: App, { rounds = 3, only }: { rounds?: number; only?: string[] } = {}) {
  const ways = await Promise.all(Object.entries(app.ways).filter(([name]) => !only || only.includes(name)).map(async ([name, how]) => ({ name, how, ...(await install(app, how)), costs: [] as Cost[] })));
  try {
    for (let round = 0; round < rounds; round++) await Promise.all(ways.map(async (way) => way.costs.push(await live(way.folder, app, way.how))));
    return Object.fromEntries(ways.map(({ name, disk, costs }) => [name, { disk, ...(Object.fromEntries((Object.keys(costs[0]!) as (keyof Cost)[]).map((key) => [key, middle(costs.map((cost) => cost[key]))])) as Cost), costs }]));
  } finally {
    for (const { remove } of ways) remove();
  }
}

if (import.meta.main) {
  const [packed, names, rounds = "3", only] = process.argv.slice(2) as [string, string?, string?, string?];
  const apps = appsOf(packed);
  for (const name of names?.split(",") ?? Object.keys(apps)) {
    const said = await measure(apps[name]!, { rounds: Number(rounds), only: only?.split(",") });
    const bare = said.bare!;
    for (const [way, cost] of Object.entries(said)) {
      const show = (key: keyof Cost | "disk", digits = 0) => `${cost[key].toFixed(digits)}${way === "bare" ? "" : ` (+${(cost[key] - bare[key]).toFixed(digits)})`}`.padEnd(13);
      const spread = way === "bare" ? "" : `cpu of each round ${cost.costs.map((one, at) => (one.cpu - bare.costs[at]!.cpu).toFixed(0)).join(" ")}`;
      console.log(`${name.padEnd(7)}${way.padEnd(6)} start ${show("start")}cpu ${show("startCpu")}rest ${show("rest")}ms/s at rest ${show("idle", 2)}1000/s ${show("busy")}alive ${show("alive")}us/req ${show("cpu")}us/query ${show("query", 1)}p50 ${show("half", 1)}p99 ${show("late", 1)}disk ${show("disk", 1)}sent ${cost.sent.toFixed(0)} B/req  ${spread}`);
    }
  }
}
