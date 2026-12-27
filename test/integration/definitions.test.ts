import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { freePort, vigie } from "./command.ts";

/** Definitions are TypeScript files on the user's disk, far from Vigie's own code. They load the same from source and from the compiled binary. */
const CH = process.env.CLICKHOUSE_URL;
const ui = freePort();
const ingest = freePort();
const base = `http://127.0.0.1:${ui}`;
const folder = mkdtempSync(join(tmpdir(), "vigie-defs-"));
const definitions = join(folder, "definitions");
const database = `vigie_defs_${process.pid}`;
let server: ReturnType<typeof Bun.spawn>;

const files: Record<string, string> = {
  // The app's own packages resolve from the app's folder, never from Vigie's.
  "node_modules/acme-rates/package.json": JSON.stringify({ name: "acme-rates", main: "index.js" }),
  "node_modules/acme-rates/index.js": "module.exports.vat = 20;",
  // An SDK installed beside the definitions gives them their types. At run time the server's own SDK answers.
  "node_modules/@vigiejs/sdk/package.json": JSON.stringify({ name: "@vigiejs/sdk", main: "index.js" }),
  "node_modules/@vigiejs/sdk/index.js": "throw new Error('the installed copy must not run')",
  "definitions/shared/format.ts": "export const euros = (cents: number): string => `${(cents / 100).toFixed(2)} EUR`;",
  "definitions/tools.ts": `
    import { defineTool, type Tool } from "@vigiejs/sdk";
    import { vat } from "acme-rates";
    import { euros } from "./shared/format";
    export const price: Tool = defineTool({ name: "acme_price", description: "A price", scope: "read", run: async ({ sql }) => ({ text: euros(1250), vat, one: (await sql("SELECT 1 AS one"))[0].one }) });
  `,
  "definitions/ingest.ts": `
    import { defineEnricher, defineRedactor } from "vigie/sdk";
    export const team = defineEnricher({ name: "Team", signal: "logs", enrich: (a) => (a["order.id"] ? { "acme.team": "orders" } : undefined) });
    export const card = defineRedactor({ name: "Cards", keys: /card_number/i, mask: "[CARD]" });
  `,
  "definitions/view.tsx": `
    import * as sdk from "vigie";
    export default sdk.defineLogRenderer({ title: "Order", match: "order.*", render: (e) => [sdk.ui.fields(e, "order")] });
  `,
  "definitions/plain.js": `import { defineView } from "@sdk"; export const late = defineView({ id: "late", name: "Late", scope: "tasks", filter: "x" });`,
  "definitions/broken.ts": "export const = 3;",
};

async function write(name: string, text: string) {
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  await Bun.write(join(folder, name), text);
}

async function tool(name: string) {
  const response = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name } } }) });
  const body = (await response.json()) as { result: { content: { text: string }[] } };
  return JSON.parse(body.result.content[0]!.text) as { data?: any; error?: { says: string } };
}
const clickhouse = async (sql: string) => (await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: sql })).text();

beforeAll(async () => {
  if (!CH) return;
  for (const [name, text] of Object.entries(files)) await write(name, text);
  server = Bun.spawn(vigie("start"), {
    env: { ...process.env, VIGIE_MODE: "local", VIGIE_ENVS: "DEV", VIGIE_UPTIME: "off", VIGIE_HOST: "127.0.0.1", VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(ingest), VIGIE_DATA_DIR: join(folder, "data"), VIGIE_DEFINITIONS: definitions, CLICKHOUSE_DATABASE: database },
    stdout: "ignore",
    stderr: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)) break;
    await Bun.sleep(250);
  }
}, 60_000);

afterAll(async () => {
  if (!CH) return;
  server.kill();
  await server.exited;
  await clickhouse(`DROP DATABASE IF EXISTS ${database} SYNC`);
  rmSync(folder, { recursive: true, force: true });
});

test.skipIf(!CH)("definitions: every file loads under every SDK name, and a broken one fails alone", async () => {
  const loaded = (await tool("definitions.list")).data as { file: string; kind: string; state: string; why?: string }[];
  expect(loaded.map(({ file, kind, state }) => ({ file, kind, ok: state === "running" }))).toEqual([
    { file: "broken.ts", kind: "error", ok: false },
    { file: "ingest.ts", kind: "redactor", ok: true },
    { file: "plain.js", kind: "view", ok: true },
    { file: "shared/format.ts", kind: "helper", ok: true },
    { file: "tools.ts", kind: "tool", ok: true },
    { file: "view.tsx", kind: "renderer", ok: true },
  ]);
});

test.skipIf(!CH)("definitions: a tool runs with its helper, the app's own package and the database", async () => {
  expect((await tool("acme_price")).data).toEqual({ text: "12.50 EUR", vat: 20, one: 1 });
});

test.skipIf(!CH)("definitions: an enricher and a redactor act before anything is stored", async () => {
  const attributes = Object.entries({ "order.id": "42", card_number: "4242424242424242" }).map(([key, value]) => ({ key, value: { stringValue: value } }));
  const sent = await fetch(`http://127.0.0.1:${ingest}/v1/logs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "shop" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${Date.now()}000000`, body: { stringValue: "order placed" }, attributes }] }] }] }) });
  expect(sent.status).toBe(200);
  let row = "";
  for (let i = 0; i < 40 && !row; i++) {
    await Bun.sleep(250);
    row = (await clickhouse(`SELECT LogAttributes['acme.team'], LogAttributes['card_number'] FROM ${database}.logs`)).trim();
  }
  expect(row).toBe("orders\t[CARD]");
}, 15_000);

test.skipIf(!CH)("definitions: saving a file reloads it, and fixing a broken one clears its error", async () => {
  await write("definitions/broken.ts", files["definitions/tools.ts"]!.replace("acme_price", "acme_fixed").replace("euros(1250)", '"fixed"').replace("export const price", "export const fixed"));
  let answer: Awaited<ReturnType<typeof tool>> = {};
  for (let i = 0; i < 40 && !answer.data; i++) {
    await Bun.sleep(100);
    answer = await tool("acme_fixed");
  }
  expect(answer.data.text).toBe("fixed");
  expect((await tool("definitions.list")).data.filter(({ state }: { state: string }) => state !== "running")).toEqual([]);
}, 15_000);
