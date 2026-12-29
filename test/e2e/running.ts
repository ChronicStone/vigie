/** A built Vigie in server mode, with its own data folder and ClickHouse database, filled by the demo, and a browser on it. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { launch } from "./browser.ts";
import { freePort, vigie } from "../integration/command.ts";

const root = join(import.meta.dir, "../..");
export const OWNER = { name: "Ada Moreau", email: "ada@comptoir-lune.example", password: "a-long-password-of-hers" };
/** The environment the demo sends. */
export const ENVIRONMENT = "PRD";

export interface Running {
  base: string;
  browser: Browser;
  setupCode: string;
  /** A command, on this server. */
  run(args: string[], more?: Record<string, string>): Promise<string>;
  /** Events, as an app without an SDK sends them. */
  send(events: object[]): Promise<void>;
  /** Asks its database directly, below Vigie. */
  sql(statement: string): Promise<string>;
  /** A page that fails its test when it throws, or writes an error in its console. */
  open(options?: BrowserContextOptions): Promise<Page>;
  stop(): Promise<void>;
}

const complaints = new WeakMap<Page, string[]>();
/** What this page complained about since the last time somebody asked. */
export const complaintsOf = (page: Page) => complaints.get(page)!.splice(0);

function listen(page: Page) {
  const heard: string[] = [];
  complaints.set(page, heard);
  // A window that changes its width asks for a second look, once: the three browsers say it on the page, and only Safari's is told as an error.
  page.on("pageerror", (error) => { if (!error.message.startsWith("ResizeObserver loop")) heard.push(`threw: ${error.message.slice(0, 300)}`); });
  page.on("console", (message) => { if (message.type() === "error") heard.push(`console: ${message.text().slice(0, 300)}`); });
  return page;
}

async function run(env: Record<string, string | undefined>, ...args: string[]) {
  const child = Bun.spawn(vigie(...args), { cwd: root, env, stdout: "pipe", stderr: "pipe" });
  const [said, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`vigie ${args[0]} stopped with ${code}: ${said}${await new Response(child.stderr).text()}`);
  return said;
}

/** `hours` of the demo. The calls a minute are few, so that filling it takes seconds. `also`: another environment. */
export async function start({ hours, also }: { hours: number; also?: string }): Promise<Running> {
  const dir = mkdtempSync(join(tmpdir(), "vigie-e2e-"));
  const database = `vigie_e2e_${process.pid}_${freePort()}`;
  const [ui, ingest] = [freePort(), freePort()];
  const base = `http://localhost:${ui}`;
  const env = { ...process.env, VIGIE_MODE: "server", VIGIE_DATA_DIR: dir, VIGIE_DEFINITIONS: join(root, "test/fixtures/definitions"), VIGIE_UPTIME: "off", VIGIE_HOST: "127.0.0.1", VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(ingest), VIGIE_PUBLIC_URL: base, VIGIE_ENVS: [ENVIRONMENT, also].filter(Boolean).join(","), CLICKHOUSE_DATABASE: database, BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test" };
  const server = Bun.spawn(vigie("start"), { cwd: root, env, stdout: Bun.file(join(dir, "server.log")), stderr: Bun.file(join(dir, "server.err")) });
  const sql = async (statement: string) => {
    const response = await fetch(`${process.env.CLICKHOUSE_URL}/?database=${database}`, { method: "POST", body: statement, headers: { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" } });
    if (!response.ok) throw new Error((await response.text()).slice(0, 600));
    return (await response.text()).trim();
  };
  const stopServer = async () => {
    // It went away by itself: a page that is refused would never say why.
    if (server.exitCode !== null || server.signalCode !== null) console.error(`Vigie stopped before the test did, ${server.signalCode ?? server.exitCode}:\n${["server.log", "server.err"].flatMap((file) => readFileSync(join(dir, file), "utf8").trimEnd().split("\n").slice(-15)).join("\n")}`);
    server.kill();
    await server.exited;
    // It was never made when Vigie did not start.
    await sql(`DROP DATABASE IF EXISTS ${database} SYNC`).catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    // A machine that builds something else at the same time is slow, not wrong.
    const patience = Date.now() + 90_000;
    while (!(await fetch(`http://127.0.0.1:${ingest}/health`).then(({ ok }) => ok, () => false))) {
      if (server.exitCode !== null || Date.now() > patience) throw new Error(`Vigie did not start: ${readFileSync(join(dir, "server.err"), "utf8")}`);
      await Bun.sleep(100);
    }
    const key = /vk_[\w-]+/.exec(await run(env, "setup"))![0];
    await run(env, "seed", "--history", "--target", `http://127.0.0.1:${ingest}`, "--hours", String(hours), "--env", ENVIRONMENT, "--rate", "12", "--key", key);
    const browser = await launch();
    return {
      base,
      browser,
      run: (args, more) => run({ ...env, VIGIE_URL: base, ...more }, ...args),
      sql,
      send: async (events) => {
        for (let from = 0; from < events.length; from += 1_000) {
          const answer = await fetch(`http://127.0.0.1:${ingest}/v1/events`, { method: "POST", headers: { "content-type": "application/json", authorization: key }, body: JSON.stringify(events.slice(from, from + 1_000)) });
          const { refused = [] } = (await answer.json()) as { refused?: object[] };
          if (!answer.ok || refused.length) throw new Error(`Events were refused: ${answer.status} ${JSON.stringify(refused).slice(0, 300)}`);
        }
      },
      setupCode: readFileSync(join(dir, "setup-code"), "utf8").trim(),
      open: async (options) => listen(await (await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, ...options })).newPage()),
      stop: async () => {
        await browser.close();
        await stopServer();
      },
    };
  } catch (error) {
    await stopServer();
    throw error;
  }
}

/** The first account, made as its owner makes it. */
export async function createOwner(page: Page, setupCode: string) {
  await page.goto("/");
  await page.getByLabel("Setup code").fill(setupCode);
  await page.getByLabel("Name").fill(OWNER.name);
  await page.getByLabel("E-mail").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Create the account" }).click();
  await page.waitForURL((url) => url.pathname === "/");
}

/** Another project, of which nothing was heard yet. */
export async function createProject(page: Page, name: string) {
  await page.goto("/settings/projects");
  await page.getByRole("region", { name: "Projects" }).getByRole("button", { name: "New" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("heading", { name, level: 1 }).waitFor();
}
