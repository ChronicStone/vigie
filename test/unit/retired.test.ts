import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { retired, retiredIn } from "../../cli/retired.ts";

const shop = mkdtempSync(join(tmpdir(), "vigie-retired-"));
afterAll(() => rmSync(shop, { recursive: true }));

test("each use of what goes in version 3 is counted under its name, and what the app has of its own is not", () => {
  expect(retiredIn(`import { useLogger as wide, runWithEvent, runJob } from "@vigiejs/adonis";\nwide().set({}); wide().info("x"); void runWithEvent({}, work);`)).toEqual({ useLogger: 2, runWithEvent: 1 });
  expect(retiredIn(`import { useLogger } from "#lib/log";\nimport { runJob } from "@vigiejs/adonis";\nuseLogger().set({});`)).toEqual({});
  expect(retiredIn(`import { log } from '@vigiejs/adonis/services/main'\nlog().set({}); console.log(1); Math.log(2)`)).toEqual({ log: 1 });
});

test("an app is read from its package.json on, without what is installed or built", () => {
  const write = (path: string, text: string) => (mkdirSync(join(shop, path, ".."), { recursive: true }), writeFileSync(join(shop, path), text));
  write("package.json", JSON.stringify({ dependencies: { "@vigiejs/adonis": "2.4.0" } }));
  write("app/orders.ts", `import { useLogger } from "@vigiejs/adonis";\nexport const show = (ctx) => { ctx.log.set({}); useLogger().set({}); };`);
  write("app/mails.ts", `import { useLogger } from "@vigiejs/adonis";\nuseLogger().set({});`);
  write("node_modules/other/index.js", `import { useLogger } from "@vigiejs/adonis"; useLogger();`);
  write("build/app/orders.js", `import { useLogger } from "@vigiejs/adonis"; useLogger();`);
  expect(retired(shop)).toMatchObject([{ name: "useLogger", times: 2, files: ["app/mails.ts", "app/orders.ts"] }, { name: "ctx.log", times: 1, files: ["app/orders.ts"] }]);
  write("package.json", JSON.stringify({ dependencies: { evlog: "2.41.0" } }));
  expect(retired(shop)).toEqual([]);
});

test("the log that an app takes out of what we hand it is counted where it writes on it", () => {
  const write = (path: string, text: string) => (mkdirSync(join(shop, path, ".."), { recursive: true }), writeFileSync(join(shop, path), text));
  for (const old of ["app", "build"]) rmSync(join(shop, old), { recursive: true, force: true });
  write("package.json", JSON.stringify({ dependencies: { "@vigiejs/adonis": "2.4.0" } }));
  write("app/orders.ts", `export default class Orders {\n  async store({ request, log }: HttpContext) { log.set({ order: 7 }); log.info("paid"); console.log(1); }\n  show({ log: own }: HttpContext) { own.set({}); }\n}`);
  write("app/ship.ts", `import { runJob } from "@vigiejs/adonis";\nawait runJob({ kind: "parcels.ship", id }, async ({ skip, log }) => { log.set({ order: 7 }); });`);
  write("app/mine.ts", `import { log } from "./logger";\nexport const list = ({ logger }: HttpContext) => { log.info("listed"); logger.info("listed"); };`);
  expect(retired(shop)).toMatchObject([{ name: "ctx.log", times: 3, files: ["app/orders.ts"] }, { name: "log of runJob", times: 1, files: ["app/ship.ts"] }]);
});
