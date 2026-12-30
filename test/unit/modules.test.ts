import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { load } from "../../server/definitions/load.ts";
import { resolved } from "../../server/definitions/resolving.ts";

/** A repository with two workspaces, and each way that an import can be written. */
const FILES = {
  "tsconfig.base.json": `{ "compilerOptions": { "paths": { "@base/*": ["./packages/*/src/index.ts"], }, }, }`,
  "app/package.json": `{ "name": "app", "type": "module", "imports": { "#jobs/*": "./src/jobs/*.js", "#jobs/special/*": { "types": "./no.ts", "default": "./src/special/*.ts" } } }`,
  "app/tsconfig.json": `// written by a tool\n{ "extends": "../tsconfig.base.json" }`,
  "app/web/tsconfig.json": `{ "compilerOptions": { "baseUrl": ".", "paths": { "~/*": ["./src/*"] } } }`,
  "app/web/src/page.tsx": `export const page = 1;`,
  "app/web/lib/words.ts": `export const words = 1;`,
  "app/src/jobs/send.ts": `export default class Send {}`,
  "app/src/special/refund.ts": `export default class Refund {}`,
  "app/src/index.ts": `export const top = 1;`,
  "app/src/data.json": `{ "late": 15 }`,
  "packages/shared/package.json": `{ "name": "@shop/shared", "exports": { ".": { "types": "./dist/index.d.ts", "require": "./dist/index.cjs", "import": "./src/index.ts" }, "./*": "./src/*.ts" } }`,
  "packages/shared/src/index.ts": `export * from "./late.js"; export { default as plain } from "plain"; export { name } from "only-esm";`,
  "packages/shared/src/late.ts": `export enum Late { After = 15 }\nexport let changed = 1; changed = 2;`,
  "packages/shared/node_modules/plain/package.json": `{ "name": "plain", "main": "./lib/main" }`,
  "packages/shared/node_modules/plain/lib/main.js": `module.exports = function plain() { return "plain"; };`,
  "packages/shared/node_modules/only-esm/package.json": `{ "name": "only-esm", "type": "module", "exports": { "import": "./esm.js" } }`,
  "packages/shared/node_modules/only-esm/esm.js": `export const name = "esm";`,
  "app/vigie/all.ts": `import { vigie, event, count } from "@vigiejs/sdk";
import { Late, changed, name, plain } from "@shop/shared";
import data from "../src/data.json" with { type: "json" };
import type { Nowhere } from "./nowhere.js";
import Send from "#jobs/send";

export type Used = Nowhere;
if (Late.After !== 15 || changed !== 2 || name !== "esm" || plain() !== "plain") throw new Error("Not as it was written.");
export const mail = vigie.events("mail", { late: event({ minutes: count() }) });
vigie.job(Send, { owner: import.meta.filename.endsWith("all.ts") ? \`after \${data.late}\` : "nobody" });
const { alerts } = await import("./more.ts");
void alerts;`,
  "app/vigie/more.ts": `import { vigie } from "@vigiejs/sdk";
import { mail } from "./all.js";
export const alerts = [vigie.alert("late", { on: mail.late, above: 1 })];`,
  "round/a.ts": `import { vigie, event } from "@vigiejs/sdk";\nimport { b } from "./b.ts";\nexport const a = vigie.events("a", { one: event({}) });\nvoid b;`,
  "round/b.ts": `import { vigie } from "@vigiejs/sdk";\nimport { a } from "./a.ts";\nexport const b = vigie.alert("b", { on: a.one, above: 1 });`,
  "wrong/name.ts": `import { vigie } from "@vigiejs/sdk";\nimport { Refund } from "../app/src/jobs/send.ts";\nvigie.job(Refund, {});`,
  "wrong/package.ts": `import { vigie } from "@vigiejs/sdk";\nimport not from "not-installed";\nvigie.job(not, {});`,
};
let top = "";
beforeAll(() => {
  top = realpathSync(mkdtempSync(join(tmpdir(), "vigie-modules-")));
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(top, path)), { recursive: true });
    writeFileSync(join(top, path), text);
  }
  mkdirSync(join(top, "app/node_modules/@shop"), { recursive: true });
  symlinkSync(join(top, "packages/shared"), join(top, "app/node_modules/@shop/shared"));
});
afterAll(() => rmSync(top, { recursive: true, force: true }));

test("an import means the file that TypeScript and Node say it means", () => {
  const from = (file: string, asked: string) => resolved(asked, join(top, file))?.replace(`${top}/`, "");
  expect(from("app/src/index.ts", "./jobs/send.js")).toBe("app/src/jobs/send.ts");
  expect(from("app/src/jobs/send.ts", "..")).toBe("app/src/index.ts");
  expect(from("app/src/index.ts", "#jobs/send")).toBe("app/src/jobs/send.ts");
  expect(from("app/src/index.ts", "#jobs/special/refund")).toBe("app/src/special/refund.ts");
  expect(from("app/src/index.ts", "@base/shared")).toBe("packages/shared/src/index.ts");
  expect(from("app/web/src/page.tsx", "~/page")).toBe("app/web/src/page.tsx");
  expect(from("app/web/src/page.tsx", "lib/words")).toBe("app/web/lib/words.ts");
  expect(from("app/src/index.ts", "@shop/shared")).toBe("packages/shared/src/index.ts");
  expect(from("app/src/index.ts", "@shop/shared/late")).toBe("packages/shared/src/late.ts");
  expect(from("packages/shared/src/index.ts", "plain")).toBe("packages/shared/node_modules/plain/lib/main.js");
  expect(from("app/src/index.ts", "fs/promises")).toBe("node:fs/promises");
  expect(from("app/src/index.ts", "plain")).toBeUndefined();
  expect(from("app/src/index.ts", "./nowhere")).toBeUndefined();
});

test("what an app writes in TypeScript is read as it runs", async () => {
  const { app, problems, stoodIn } = await load(join(top, "app/vigie/all.ts"));
  expect(stoodIn).toEqual({});
  expect(problems).toEqual([]);
  expect(app.jobs.Send?.owner).toBe("after 15");
  expect(Object.keys(app.events)).toEqual(["mail.late"]);
});

const said = async (path: string) => (await load(join(top, path))).problems.map(({ at, says, fix }) => [at.replace(/.*\/(?=\w+\/\w+\.ts)/, ""), says, fix].filter(Boolean).join(" | "));
test("two files that import each other are told apart from a mistake", async () => {
  expect(await said("round")).toEqual(['round/b.ts:3 | "a" is used before its file has run: two files import each other. | Move a to a file that imports nothing of your app, such as events.ts.']);
}, 20_000);
test("what is not there is said, with the line that asks for it", async () => {
  expect(await said("wrong")).toEqual(['wrong/name.ts:3 | "Refund" is not something that "../app/src/jobs/send.ts" exports.', `wrong/package.ts:2 | Nothing is found at "not-installed". | Is it installed? Run your package manager's install first.`]);
}, 20_000);
