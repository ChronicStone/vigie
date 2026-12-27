/** `vigie seed --app` plays the shop beside a Vigie: its pages of flows, orders and parcels exist only if it also says what it is made of. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "vigie-demo-"));
const run = (port?: string) => {
  const code = `
    await (await import("./server/auth.ts")).migrateAuth();
    const { demoAppliedHere } = await import("./cli/commands/definitions.ts");
    const { definitionsOf } = await import("./server/definitions/store.ts");
    await demoAppliedHere("demo/shop/vigie");
    await demoAppliedHere("demo/shop/vigie");
    const { version, app, manifest } = definitionsOf("default");
    console.log(JSON.stringify({ version, flows: Object.keys(app.flows), entities: Object.keys(app.entities), at: manifest.project?.app }));
    process.exit(0);`;
  const { stdout, stderr } = Bun.spawnSync(["bun", "-e", code], { cwd: join(import.meta.dir, "../.."), env: { ...process.env, VIGIE_DATA_DIR: dir, VIGIE_MODE: "local", ...(port && { VIGIE_SHOP_PORT: port }) } });
  return JSON.parse(stdout.toString().trim().split("\n").at(-1) || JSON.stringify(stderr.toString())) as { version: number; flows: string[]; entities: string[]; at: unknown };
};
let first: ReturnType<typeof run>;
beforeAll(() => { first = run("5409"); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the shop's flows and things are there, once, and Vigie calls it where it answers", () => {
  expect(first.version).toBe(1);
  expect(first.flows).toContain("order-fulfilment");
  expect(first.flows).toContain("buying");
  expect(first.entities).toEqual(expect.arrayContaining(["order", "parcel"]));
  expect(first.at).toEqual({ development: "http://127.0.0.1:5409" });
});

test("definitions somebody applied since are left as they are", () => {
  expect(run()).toEqual(first);
});
