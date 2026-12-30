/** What Nitro, the server of Nuxt, knows of a request: its route, by the name of its file. */
import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { words } from "../src/known.ts";
import { begin, failed, nameOther, tell, within } from "../src/server/request.ts";
import { asWritten } from "../src/server/written.ts";

const folder = realpathSync(mkdtempSync(join(tmpdir(), "vigie-nitro-")));
const sent: Record<string, unknown>[] = [];
const all = globalThis as Record<symbol, unknown>;
const OPEN = Symbol.for("vigie.server");
all[OPEN] = { url: "", send: (fields: Record<string, unknown>) => sent.push(fields), flush: async () => {} };
await mock.module("#vigie-server", () => ({ default: { service: "shop-web", url: "" } }));
const { default: plugin } = await import("../src/nuxt/server.ts");
const hooks: Record<string, (said: never) => unknown> = {};
const order: string[] = [];
plugin({ hooks: { hook: (name: string, run: (said: never) => unknown) => (order.push(name), (hooks[name] = run)) } } as never);
// The plugins of the app come after ours, in the same breath.
order.push("close of the app");
beforeEach(() => void sent.splice(0));
afterAll(() => {
  delete all[OPEN];
  words.clear();
  rmSync(folder, { recursive: true, force: true });
});

function answered(path: string, matchedRoute: object | undefined, status = 200) {
  const one = begin("POST", path);
  const event = { context: {} as Record<string, unknown> };
  within(one, () => hooks.request!(event as never));
  // Nitro finds the route after it said that there is a request.
  event.context.matchedRoute = matchedRoute;
  tell(one, status);
  const { "route.pattern": route, path: said } = sent.at(-1)!;
  return { route, path: said };
}

test("a route is called what its file is called, also when no code writes its address", () => {
  expect(answered("/api/pay", { path: "/api/pay" }, 500)).toEqual({ route: "/api/pay", path: "/api/pay" });
  expect(answered("/api/orders/7781", { path: "/api/orders/:order" })).toEqual({ route: "/api/orders/:order", path: "/api/orders/:id" });
  expect(answered("/api/orders/7782", { route: "/api/orders/:order" }).route).toBe("/api/orders/:order");
  // The one of the pages takes everything, so it says nothing.
  expect(answered("/noor-haddad", { path: "/**" })).toEqual({ route: undefined, path: "/:id" });
  expect(answered("/noor-haddad", undefined).route).toBeUndefined();
});

test("a request that OpenTelemetry follows has its route and what was thrown, and once", () => {
  const API = Symbol.for("opentelemetry.js.api.1");
  const said: unknown[] = [];
  const attributes: Record<string, unknown> = {};
  const span = { kind: 1, attributes, spanContext: () => ({ traceId: "t1", spanId: "s1" }), updateName: (name: string) => said.push(name), setAttribute: (name: string, value: unknown) => void (attributes[name] = value), recordException: ({ message }: Error) => said.push(message) };
  const OURS = Symbol.for("vigie.follows");
  all[OURS] = true;
  const [there, follows] = [all[API], (over: object) => void (all[API] = { trace: {}, context: { active: () => ({ getValue: () => ({ ...span, ...over }) }) } })];
  const ask = (path: string, inner?: string) => {
    said.splice(0);
    const one = begin("GET", "/api/orders/7781");
    within(one, () => hooks.request!({ context: { matchedRoute: { path } } } as never));
    // What it asks of itself comes by the same way.
    if (inner) within(one, () => hooks.request!({ context: { matchedRoute: { path: inner } } } as never));
    return one;
  };
  try {
    follows({});
    const one = ask("/api/orders/:id", "/api/prices/:id");
    failed(one, new Error("No basket"));
    nameOther(one, 500);
    nameOther(one, 500);
    expect([said, attributes, one.trace, one.parent]).toEqual([["GET /api/orders/:id", "No basket"], { "http.route": "/api/orders/:id" }, "t1", "s1"]);
    // It knew its route already, or it is not of a request.
    nameOther(ask("/api/orders/:order"), 200);
    follows({ kind: 0, attributes: {} });
    nameOther(ask("/api/orders/:order"), 200);
    expect(said).toEqual([]);
    // The app caught it, and answered well.
    follows({ attributes: {} });
    const caught = ask("/api/orders/:order");
    failed(caught, new Error("No price"));
    expect([nameOther(caught, 200), said]).toEqual([true, ["GET /api/orders/:order"]]);
    // The one of the app is not ours to write on, and does not tell Vigie what was thrown.
    all[OURS] = false;
    const theirs = ask("/api/orders/:order");
    failed(theirs, new Error("No basket"));
    expect([nameOther(theirs, 500), said]).toEqual([false, []]);
    tell(theirs, 500);
    expect(sent.at(-1)!.error).toMatchObject({ message: "No basket" });
  } finally {
    delete all[OURS];
    all[API] = there;
  }
});

test("while one writes the app, a stack names the file that someone wrote", async () => {
  const [written, made] = [join(folder, "pay.post.ts"), join(folder, "dev", "index.mjs")];
  writeFileSync(written, "type Basket = { total: number };\n\nexport default (basket?: Basket) => {\n  if (!basket) throw new Error(\"No basket\");\n  return basket.total;\n};\n");
  await Bun.build({ entrypoints: [written], outdir: join(folder, "dev"), naming: "index.mjs", sourcemap: "linked" });
  const line = readFileSync(made, "utf8").split("\n").findIndex((each) => each.includes("throw new"));
  const column = readFileSync(made, "utf8").split("\n")[line]!.indexOf("new Error");
  const thrown = new Error("No basket");
  thrown.stack = `Error: No basket\n    at default (${pathToFileURL(made)}:${line + 1}:${column + 1})\n    at run (node:internal/process:9:1)`;
  const one = begin("POST", "/api/pay");
  failed(one, thrown);
  tell(one, 500);
  expect((sent.at(-1)!.error as { stack: string }).stack).toBe(`Error: No basket\n    at default (${pathToFileURL(written)}:4:22)\n    at run (node:internal/process:9:1)`);
  // Next writes a path, and what others wrote is left as it is.
  expect(asWritten(`    at ${made}:${line + 1}:${column + 1}\n    at pay (/shop/node_modules/a/index.js:1:1)`)).toBe(`    at ${written}:4:22\n    at pay (/shop/node_modules/a/index.js:1:1)`);
});

test("what the app said until the end leaves before Nitro ends the process, and an absent Vigie does not hold it", async () => {
  expect(order.slice(-2)).toEqual(["close of the app", "close"]);
  const WAITS = Symbol.for("vigie@1.waits");
  const before = all[WAITS];
  let left = 0;
  all[WAITS] = new Set([async () => void (await Bun.sleep(5), left++), () => Promise.reject(new Error("away"))]);
  await hooks.close!(undefined as never);
  expect(left).toBe(1);
  all[WAITS] = new Set([() => new Promise(() => {})]);
  const from = performance.now();
  await hooks.close!(undefined as never);
  expect(performance.now() - from).toBeWithin(1_900, 2_500);
  all[WAITS] = before;
});
