import { afterAll, beforeAll, expect, test } from "bun:test";
import { isBuiltin } from "node:module";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import pkg from "../../package.json";
import { freePort } from "../integration/command.ts";

/**
 * Packs @vigiejs/cli as npm gets it, installs that file in a clean container, far from this checkout, and opens screens.
 * Needs Docker, Chrome, and CLICKHOUSE_URL on a port of this machine.
 */
const root = join(import.meta.dir, "../..");
const folder = mkdtempSync(join(tmpdir(), "vigie-package-"));
const clickhouse = new URL(process.env.CLICKHOUSE_URL ?? "http://127.0.0.1:8123");
const credentials = { CLICKHOUSE_USER: process.env.CLICKHOUSE_USER ?? "default", CLICKHOUSE_PASSWORD: process.env.CLICKHOUSE_PASSWORD ?? "" };
const started: { name: string; database: string }[] = [];

function run(...command: string[]) {
  const result = Bun.spawnSync(command, { cwd: root, stderr: "pipe" });
  if (!result.success) throw new Error(`${command.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout.toString();
}

/** `vigie [args]` in an empty folder of a machine that has only Bun. */
async function install(...args: string[]) {
  const port = freePort();
  const name = `vigie-package-${process.pid}-${port}`;
  const database = name.replaceAll("-", "_");
  const env = { ...credentials, CLICKHOUSE_URL: `http://host.docker.internal:${clickhouse.port}`, CLICKHOUSE_DATABASE: database, VIGIE_HOST: "0.0.0.0", VIGIE_UPTIME: "off", VIGIE_PUBLIC_URL: `http://127.0.0.1:${port}` };
  started.push({ name, database });
  run("docker", "run", "-d", "--name", name, "--add-host", "host.docker.internal:host-gateway", "-p", `127.0.0.1:${port}:5310`, "-v", `${folder}:/pack:ro`, ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]), `oven/bun:${pkg.devEngines.packageManager.version}-alpine`, "sh", "-c", `mkdir /shop && cd /shop && bun init -y >/dev/null && bun add /pack/*.tgz && exec bun x vigie ${args.join(" ")}`);
  for (let i = 0; i < 240; i++) {
    if (run("docker", "logs", name).includes("Vigie is ready")) return `http://127.0.0.1:${port}`;
    if (run("docker", "inspect", "-f", "{{.State.Running}}", name).trim() !== "true") break;
    await Bun.sleep(500);
  }
  throw new Error(`Vigie did not start:\n${Bun.spawnSync(["docker", "logs", name]).stderr}`);
}

async function definitions(base: string) {
  const response = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name: "definitions.list" } } }) });
  const body = (await response.json()) as { result: { content: { text: string }[] } };
  return (JSON.parse(body.result.content[0]!.text) as { data: { file: string; state: string }[] }).data;
}

beforeAll(() => {
  mkdirSync(folder, { recursive: true });
  run("sh", "-c", `cd packages/cli && ${process.execPath} pm pack --destination ${folder}`);
}, 120_000);

afterAll(async () => {
  for (const { name, database } of started) {
    Bun.spawnSync(["docker", "rm", "-f", name]);
    await fetch(clickhouse, { method: "POST", headers: { "X-ClickHouse-User": credentials.CLICKHOUSE_USER, "X-ClickHouse-Key": credentials.CLICKHOUSE_PASSWORD }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  }
  rmSync(folder, { recursive: true, force: true });
}, 60_000);

test("the package names no path of the machine that built it, and needs no other package", async () => {
  run("tar", "xzf", join(folder, readdirSync(folder).find((file) => file.endsWith(".tgz"))!), "-C", folder);
  const leaks: string[] = [];
  const wanted = new Set<string>();
  for await (const path of new Bun.Glob("**/*.{js,ts,json,html,css}").scan({ cwd: join(folder, "package"), absolute: true })) {
    const text = await Bun.file(path).text();
    if (text.includes(root)) leaks.push(path);
    if (!/\/(build|server|sdk)\/.*\.js$/.test(path) || path.includes("/dist/client/")) continue;
    // The three ask for each other, and are given each other as a component is built.
    if (path.includes("/build/react/")) continue;
    for (const { path: name } of new Bun.Transpiler({ loader: "js" }).scanImports(text.replace(/^#!.*/, ""))) if (!/^(\.|\/|#|node:|bun(:|$))/.test(name) && !isBuiltin(name)) wanted.add(name);
  }
  expect(leaks).toEqual([]);
  expect([...wanted]).toEqual([]);
  const packed = (await Bun.file(join(folder, "package/package.json")).json()) as { dependencies?: object };
  expect(packed.dependencies ?? {}).toEqual({});
  for (const notices of ["THIRD_PARTY_NOTICES.md", "server/dist/client/third-party-notices.txt"]) expect(await Bun.file(join(folder, "package", notices)).text()).toContain("- **react** ");
});

test("it builds the component of an app that has no React", () => {
  const app = join(folder, "app/vigie");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "drawing.tsx"), 'import { useState } from "react";\nexport default ({ id }: { id: string }) => <b>{useState(id)[0]}</b>;');
  writeFileSync(join(app, "logs.ts"), 'import { component, defineLogRenderer } from "@vigiejs/sdk";\ndefineLogRenderer("parcel", { show: (page, { parcel }) => [component(() => import("./drawing.tsx"), { id: parcel.id }), ...page] });');
  expect(run(process.execPath, join(folder, "package/build/small.js"), "check", app)).toContain("nothing wrong");
}, 60_000);

test("a new install answers on every screen, and watches nothing the person did not write", async () => {
  const base = await install();
  expect(await definitions(base)).toEqual([]);
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    const failed: string[] = [];
    page.on("response", (response) => void (response.status() >= 400 && failed.push(`${response.status()} ${response.url()}`)));
    page.on("pageerror", (error) => void failed.push(error.message));
    for (const path of ["/", "/logs", "/requests", "/alerts"]) {
      const answered = page.waitForResponse((response) => response.url().includes("/_serverFn/"));
      await page.goto(`${base}${path}`);
      expect((await answered).status()).toBe(200);
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    }
    expect(failed).toEqual([]);
  } finally {
    await browser.close();
  }
}, 180_000);

test("--seed brings the demo definitions with the demo data", async () => {
  const base = await install("--seed");
  const loaded = await definitions(base);
  expect(loaded.length).toBeGreaterThan(5);
  expect(loaded.filter(({ state }) => state !== "running")).toEqual([]);

  // The shop's own screens, and its app, which gives an order its name and its customer.
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/things/order`);
    for (const name of ["Orders", "Parcels"]) await page.getByRole("link", { name }).first().waitFor({ timeout: 15_000 });
    // The column says Order, and each line only its number.
    await page.getByRole("gridcell", { name: /^\d{4}$/ }).first().waitFor({ timeout: 15_000 });
    await page.getByRole("gridcell", { name: /^€/ }).first().waitFor({ timeout: 15_000 });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  } finally {
    await browser.close();
  }
}, 240_000);
