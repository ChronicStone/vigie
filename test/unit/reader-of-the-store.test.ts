import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Glob } from "bun";

const root = join(import.meta.dir, "../..");
const file = (path: string) => Bun.file(join(root, path)).text();

/** Settings are read when a module loads, so each store is asked by a program of its own. It says who asked what. */
async function askedBy(knows: "both" | "one" | "forgets", reader = "vigie_reader") {
  const script = `
    let knows = "${knows}";
    const asked = [];
    const store = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
      const user = request.headers.get("x-clickhouse-user");
      const sql = await request.text();
      if (user !== "vigie" && knows === "one") return new Response("Code: 516. DB::Exception: " + user + ": Authentication failed. (AUTHENTICATION_FAILED)", { status: 403 });
      if (sql.includes("system.tables")) return new Response("41\\n");
      asked.push(user + ": " + sql);
      return Response.json({ data: [{ one: 1 }], meta: [], statistics: {} });
    } });
    Object.assign(process.env, { CLICKHOUSE_URL: store.url.origin, CLICKHOUSE_USER: "vigie", CLICKHOUSE_PASSWORD: "p", CLICKHOUSE_READER: "${reader}" });
    const { chooseReader, exec, query, queryWithStats } = await import("./server/lib/clickhouse.ts");
    const chosen = await chooseReader();
    if (knows === "forgets") knows = "one";
    const rows = await query("SELECT 1");
    await queryWithStats("SELECT 2", { readonly: true });
    await exec("INSERT 3");
    console.log(JSON.stringify({ chosen, rows, asked }));
    process.exit(0);`;
  const child = Bun.spawn(["bun", "-e", script], { cwd: root, env: { ...process.env, VIGIE_DATA_DIR: mkdtempSync(join(tmpdir(), "vigie-reader-")) }, stdout: "pipe", stderr: "ignore" });
  return JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!) as { chosen: boolean; rows: unknown[]; asked: string[] };
}

test("questions go through the account that can only read, and only Vigie's own work writes", async () => {
  expect(await askedBy("both")).toEqual({ chosen: true, rows: [{ one: 1 }], asked: ["vigie_reader: SELECT 1", "vigie_reader: SELECT 2", "vigie: INSERT 3"] });
});

test("a store without that account is read as before, also when it loses it on the way", async () => {
  const before = { rows: [{ one: 1 }], asked: ["vigie: SELECT 1", "vigie: SELECT 2", "vigie: INSERT 3"] };
  expect(await askedBy("one")).toEqual({ chosen: false, ...before });
  expect(await askedBy("both", "")).toEqual({ chosen: false, ...before });
  expect(await askedBy("forgets")).toEqual({ chosen: true, ...before });
});

test("that account may read each table of the store itself that Vigie asks about, and is named the same everywhere", async () => {
  const profile = await file("deploy/clickhouse/reader.xml");
  const granted = new Set([...profile.matchAll(/GRANT SELECT ON (system\.\w+)/g)].map(([, name]) => name));
  const asked = new Set<string>();
  for await (const path of new Glob("server/**/*.ts").scan(root)) for (const [, name] of (await file(path)).matchAll(/\b(?:FROM|JOIN) (system\.\w+)/g)) asked.add(name!);
  expect([...asked].filter((name) => !granted.has(name))).toEqual([]);
  expect(profile.match(/GRANT (?!SELECT )/g)).toBeNull();
  const compose = await file("deploy/compose.yml");
  expect(compose.match(/CLICKHOUSE_READER: vigie_reader/g)).toHaveLength(2);
  expect(await file("deploy/clickhouse/start.sh")).toContain('"${CLICKHOUSE_READER:-}" = vigie_reader');
});
