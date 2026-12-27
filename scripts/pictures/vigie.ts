import { mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withAgent } from "./agents.ts";
import { answers } from "./model.ts";

/** A Vigie of its own for the pictures: the demo shop, filled, then stopped at one moment, so that no two pictures disagree on the hour. */
const root = join(import.meta.dir, "../..");
const store = process.env.CLICKHOUSE_URL ?? "";
const freePort = () => {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(true);
  return String(port);
};

const ask = async (statement: string) => {
  const answer = await fetch(store, { method: "POST", body: statement, headers: { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" } });
  if (!answer.ok) throw new Error((await answer.text()).slice(0, 400));
  return (await answer.text()).trim();
};

export interface Still {
  url: string;
  /** The moment of every picture. */
  at: Date;
  stop(): Promise<void>;
}

/** `from`: the hour the demo is filled at. The pictures are of the minute it was full. */
export async function stillVigie(from: Date): Promise<Still> {
  if (!store) throw new Error("Set CLICKHOUSE_URL to a ClickHouse that may be filled. The pictures get a database of their own there, dropped at the end.");
  const folder = mkdtempSync(join(tmpdir(), "vigie-pictures-"));
  const [ui, ingest, shop, model] = [freePort(), freePort(), freePort(), answers()];
  const database = `vigie_pictures_${process.pid}`;
  const app = `http://127.0.0.1:${shop}`;
  const env = {
    PATH: process.env.PATH, CLICKHOUSE_URL: store, CLICKHOUSE_USER: process.env.CLICKHOUSE_USER, CLICKHOUSE_PASSWORD: process.env.CLICKHOUSE_PASSWORD, CLICKHOUSE_DATABASE: database,
    HOME: folder, USER: "Inès Roche", TZ: "Europe/Paris", LANG: "en_GB.UTF-8", BUN_OPTIONS: `--preload=${join(import.meta.dir, "clock.ts")}`,
    VIGIE_DATA_DIR: join(folder, "data"), VIGIE_APP_NAME: "Comptoir Lune", VIGIE_MODE: "local", VIGIE_HOST: "127.0.0.1", VIGIE_UPTIME: "off", VIGIE_UI_PORT: ui, VIGIE_INGEST_PORT: ingest, VIGIE_SHOP_PORT: shop, VIGIE_SOURCE_DIR: join(root, "demo/shop"),
    // Without them no button acts in the app, and the pages say nothing of it.
    VIGIE_APP_API_URL: app, VIGIE_OIDC_ISSUER: app, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "of-the-pictures",
    VIGIE_AI_API_KEY: "of-the-pictures", VIGIE_AI_MODEL: "small", VIGIE_AI_BASE_URL: model.url,
  };

  let vigie: Bun.Subprocess | undefined;
  const leave = async () => { vigie?.kill(); await vigie?.exited; };
  const stop = async () => {
    await leave();
    model.stop();
    await ask(`DROP DATABASE IF EXISTS ${database} SYNC`).catch(() => {});
    rmSync(folder, { recursive: true, force: true });
  };
  for (const asked of ["SIGINT", "SIGTERM"] as const) process.on(asked, () => void stop().then(() => process.exit(1)));
  /** Starts it, and waits until it says that it is ready. */
  const start = async (args: string[], more: Record<string, string>) => {
    // Two processes write in it: at its end, each time.
    const file = join(folder, `said-${args.length}`);
    const heard = openSync(file, "a");
    const said = () => readFileSync(file, "utf8");
    vigie = Bun.spawn(["bun", "cli/vigie.ts", ...args], { cwd: root, env: { ...env, ...more }, stdin: "ignore", stdout: heard, stderr: heard });
    while (!said().includes("Vigie is ready")) {
      if (vigie.exitCode !== null) throw new Error(`Vigie did not start: ${said().slice(-2000)}`);
      await Bun.sleep(300);
    }
  };

  try {
    const began = Date.now();
    await start(["--seed"], { PICTURES_FROM: String(from.getTime()) });
    // What it works out by itself, each minute, has seen the last of it.
    await Bun.sleep(65_000);
    const at = new Date(from.getTime() + Date.now() - began);
    await leave();
    withAgent(join(folder, "data"), at.getTime());
    await start([], { PICTURES_FROM: String(at.getTime()), PICTURES_STILL: "1" });
    return { url: `http://localhost:${ui}`, at, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
