/** One run of an app of this folder, from its install to all that it said, with each request in a trace that is known here. */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RedisClient } from "bun";
import { differences, plain, type Plain } from "./plain.ts";
import { type Kept, startCarrier, startReceiver } from "./receiver.ts";

export type Ask = { /** Which server of the app. */ of: string; path: string; /** What it is called, when its path is asked twice. */ as?: string; how?: RequestInit; /** `sampled` when left out. */ from?: "nobody" | "sampled" | "unsampled" };
export type Way = { command: string[]; env?: Record<string, string>; asks: readonly Ask[] };

const PG = process.env.VIGIE_TEST_APP_DB ?? "postgres://postgres:ci@127.0.0.1:5432/postgres";
const REDIS = process.env.VIGIE_TEST_REDIS ?? "redis://127.0.0.1:6379";

/** Installed as npm gives it. `packed`: a folder with each package of ours. */
export async function install(name: string, packed: string) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "vigie-leaves-")));
  cpSync(join(import.meta.dir, name), folder, { recursive: true });
  const about = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { dependencies: Record<string, string>; overrides?: object };
  const ours = Object.fromEntries(["sdk", "nestjs", "adonis", "web"].filter((one) => existsSync(join(packed, `${one}.tgz`))).map((one) => [`@vigiejs/${one}`, `file:${join(packed, `${one}.tgz`)}`]));
  for (const one of Object.keys(about.dependencies)) if (ours[one]) about.dependencies[one] = ours[one]!;
  writeFileSync(join(folder, "package.json"), JSON.stringify({ ...about, overrides: ours }, null, 2));
  const { success, stderr } = Bun.spawnSync([process.execPath, "install", "--ignore-scripts"], { cwd: folder, env: { ...process.env, NODE_ENV: "development" } });
  if (!success) throw new Error(`${name} is not installed: ${stderr}`);
  return folder;
}

const idOf = (at: number, length: number) => (at + 0xa0).toString(16).padStart(length, "7");
/** `database`: its own number in the Redis, for runs beside each other. `whole`: takes all that came, as it came, and what the app printed on stderr. */
export async function run(folder: string, { command, env = {}, asks }: Way, database = 8, whole?: (kept: Kept, printed: string) => void): Promise<Plain & { answers: Record<string, unknown> }> {
  const REDIS_URL = `${REDIS}/${database}`;
  // A job that the run before has left would be one more here.
  const redis = new RedisClient(REDIS_URL);
  await redis.send("FLUSHDB", []);
  redis.close();
  const [vigie, carrier] = [startReceiver(), startCarrier()];
  const app = Bun.spawn(command, {
    cwd: folder,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", VIGIE_URL: vigie.url, VIGIE_KEY: "vk_shop", DATABASE_URL: PG, REDIS_URL, CARRIER_URL: carrier.url, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const wrong = new Response(app.stderr).text();
  let out = "";
  const here = Promise.withResolvers<Record<string, number>>();
  void (async () => {
    for await (const part of app.stdout) {
      out += Buffer.from(part);
      const said = /^HERE (.*)$/m.exec(out)?.[1];
      if (said) here.resolve(JSON.parse(said) as Record<string, number>);
    }
    here.reject(new Error(`It ended before it listened:\n${out.slice(-2_000)}\n${(await wrong).slice(-4_000)}`));
  })();
  try {
    const ports = await here.promise;
    const traces: Record<string, string> = {};
    const answers: Record<string, unknown> = {};
    for (const [at, { of, path, as = path, how = {}, from = "sampled" }] of asks.entries()) {
      const name = `${of} ${as}${from === "sampled" ? "" : ` ${from}`}`;
      const trace = idOf(at, 32);
      traces[name] = trace;
      const headers = { ...(how.headers as Record<string, string>), ...(from !== "nobody" && { traceparent: `00-${trace}-${idOf(at, 16)}-0${from === "sampled" ? 1 : 0}` }) };
      const answer = await fetch(`http://127.0.0.1:${ports[of]}${path}`, { ...how, headers, signal: AbortSignal.timeout(12_000) }).catch(() => undefined);
      answers[name] = answer ? `${answer.status} ${await answer.text()}` : "no answer";
    }
    await vigie.quiet();
    app.kill("SIGTERM");
    const late = setTimeout(() => app.kill("SIGKILL"), 10_000);
    await app.exited;
    clearTimeout(late);
    whole?.(vigie.kept, await wrong);
    const words = [[folder, "<app>"], ...Object.entries(ports).map(([name, port]) => [`:${port}`, `:<${name}>`]), [`:${carrier.port}`, ":<carrier>"], [new URL(PG).host, "<postgres>"], [new URL(REDIS).host, "<redis>"]] as [string, string][];
    const said = plain(vigie.kept, { words, traces, vigie: vigie.port });
    const scrub = (text: string) => words.reduce((all, [one, called]) => all.replaceAll(one, called), text);
    const ids = new Map(Object.entries(traces).map(([name, id]) => [id, name]));
    // What the others get of a trace, and what the app was answered, are as much of it as what Vigie gets.
    const asked = carrier.heard.map(({ path, traceparent, baggage }) => ({ path, traceparent: traceparent && `<trace ${ids.get(traceparent.split("-")[1]!) ?? "another"}>-${traceparent.split("-")[3]}`, baggage }));
    return Object.assign(said, { answers, asked: said.asked, carrier: asked, exit: app.signalCode ?? app.exitCode, printed: scrub(await wrong).split("\n").filter((line) => line.includes("[vigie]")) });
  } finally {
    app.kill("SIGKILL");
    await Promise.all([vigie.stop(), carrier.stop()]);
  }
}

const fileOf = (name: string) => join(import.meta.dir, "recorded", `${name}.json`);
export function record(name: string, now: Plain) {
  mkdirSync(join(import.meta.dir, "recorded"), { recursive: true });
  writeFileSync(fileOf(name), `${JSON.stringify(now, null, 1)}\n`);
}
/** What a run says that the recorded one does not, and the reverse. */
export const against = (name: string, now: Plain): string[] => differences(JSON.parse(readFileSync(fileOf(name), "utf8")), JSON.parse(JSON.stringify(now)));
