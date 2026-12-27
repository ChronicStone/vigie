/** While one writes an app with Vite, a stack of the browser names the line that someone wrote, and not the one Vite made of it. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { vigie } from "../build/vite/index.js";

const root = mkdtempSync(join(import.meta.dir, ".app-"));
const VIGIE = "http://127.0.0.1:1";
let server: ViteDevServer;
let site = "";

beforeAll(async () => {
  writeFileSync(join(root, "package.json"), '{ "name": "shop", "type": "module" }');
  writeFileSync(join(root, "index.html"), '<!doctype html><script type="module" src="/pay.ts"></script>');
  writeFileSync(join(root, "pay.ts"), 'type Card = { number: string };\ninterface Basket {\n  card?: Card;\n}\n\nexport function pay(basket: Basket) {\n  return basket.card!.number;\n}\n');
  server = await createServer({ root, base: "/shop/", configFile: false, logLevel: "silent", server: { port: 0, host: "127.0.0.1" }, plugins: [vigie({ url: VIGIE })] });
  await server.listen();
  site = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}`;
});
afterAll(async () => {
  await server.close();
  await Bun.$`rm -rf ${root}`;
});

test("the page is told where to ask, and gets the line and the column back", async () => {
  const html = await (await fetch(`${site}/shop/`)).text();
  const { written } = JSON.parse(/data-options="([^"]+)"/.exec(html)![1]!.replaceAll("&quot;", '"')) as { written: string };
  const code = (await (await fetch(`${site}/shop/pay.ts`)).text()).split("\n");
  const at = code.findIndex((line) => line.includes(".number"));
  expect(at + 1).not.toBe(7);
  const frame = (file: string, line: number, column: number) => `TypeError: no\n    at pay (${site}/shop/${file}:${line}:${column})\n    at ${site}/shop/node_modules/.vite/deps/react.js:9:9`;
  const answer = await fetch(site + written, { method: "POST", body: frame("pay.ts?t=1798298413566", at + 1, code[at]!.indexOf("basket.") + 1) });
  expect(await answer.text()).toBe(frame("pay.ts?t=1798298413566", 7, 10));
  // What nobody wrote stays as it is.
  expect(await (await fetch(site + written, { method: "POST", body: frame("gone.ts", 3, 4) })).text()).toBe(frame("gone.ts", 3, 4));
});

test("askVite never posts stacks to a URL from an error message or an unrelated host", async () => {
  const { askVite } = await import("../src/page/written.ts");
  let hits = 0;
  const canary = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => { hits++; return new Response("INJECTED"); } });
  const prevLocation = (globalThis as { location?: unknown }).location;
  Object.defineProperty(globalThis, "location", { value: new URL("https://app.example/checkout"), configurable: true });
  try {
    for (const stack of [
      `Error: failed calling http://127.0.0.1:${canary.port}/secret\n    at pay (https://cdn.example/app.js:1:1)`,
      `Error: boom\n    at pay (http://127.0.0.1:${canary.port}/app.js:1:1)`,
    ]) {
      const resolved = await askVite("/@vigie/written")(stack);
      expect(resolved).toBe(stack);
    }
    expect(hits).toBe(0);
  } finally {
    void canary.stop(true);
    if (prevLocation === undefined) Reflect.deleteProperty(globalThis, "location");
    else Object.defineProperty(globalThis, "location", { value: prevLocation, configurable: true });
  }
});
