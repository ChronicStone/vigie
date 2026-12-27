import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { load } from "../../server/definitions/load.ts";

/** An app that does all that makes definitions hard to read: services of a started app, checked settings, decorators, a connection. */
const FILES = {
  "package.json": `{ "type": "module", "imports": { "#jobs/*": "./app/jobs/*.js", "#services/*": "./app/services/*.js" } }`,
  "tsconfig.json": `{ "extends": "@tools/tsconfig/app.json" /* as the framework writes it */ }`,
  "node_modules/@tools/tsconfig/package.json": `{ "name": "@tools/tsconfig", "exports": { "./*": "./*" } }`,
  "node_modules/@tools/tsconfig/app.json": `{ "compilerOptions": { "experimentalDecorators": true } }`,
  "node_modules/@adonisjs/mail/package.json": `{ "name": "@adonisjs/mail", "type": "module", "exports": { "./services/main": "./build/services/main.js" } }`,
  "node_modules/@adonisjs/mail/build/services/main.js": `let mail; const app = undefined; await app.booted(async () => { mail = 1 }); export { mail as default };`,
  "app/services/env.ts": `await Promise.resolve(); throw new Error("PAYNEST_KEY is not set"); export const env = {};`,
  "app/services/db.ts": `import { env } from "./env.js"; import { connect } from "node:net"; connect(1, "127.0.0.1"); export default { url: env.DATABASE_URL.toUpperCase() };`,
  "app/services/queue.ts": `await new Promise(() => {}); export const queue = 1;`,
  "app/models/order.ts": `const column = () => (target: object, name: string) => { (target.constructor as any).columns = [...((target.constructor as any).columns ?? []), name]; };\nexport default class Order { @column() declare id: string; @column() declare total: number }`,
  "app/jobs/send_invoice.ts": `import mail from "@adonisjs/mail/services/main"; import db from "#services/db"; import { queue } from "../services/queue.js";\nconst log = mail.child({ db });\nexport default class SendInvoice { async handle(payload: { orderId: string }) { return [log, queue, payload]; } }`,
  "app/jobs/refund.ts": `if (!process.env.PAYNEST_KEY) throw new Error("PAYNEST_KEY is not set");\nexport default class Refund { async handle() {} }`,
  "app/telemetry/checkout.ts": `import { vigie, event, money } from "@vigiejs/sdk";
import mail from "@adonisjs/mail/services/main";
void mail;
export const checkout = vigie.events("checkout", {
  /** The money is in. */
  paid: event({ /** With tax. */ total: money("EUR") }),
});`,
  "app/telemetry/map.tsx": `export default () => null;`,
  "vigie/shop.ts": `import { vigie } from "@vigiejs/sdk";
import Order from "../app/models/order.js";
import SendInvoice from "#jobs/send_invoice";
import { checkout } from "../app/telemetry/checkout.js";

export const order = vigie.entity("order", { of: Order, columns: ({ total }) => ({ Total: total }) });
vigie.job(SendInvoice, { owner: "billing", title: ({ payload }) => \`Order \${payload.orderId}\`, show: (page, { payload }) => [vigie.component(() => import("../app/telemetry/map.tsx"), { id: payload.orderId }), ...page] });
/** Nobody pays. */
vigie.alert("nobody", { on: checkout.paid, below: 1 });`,
  "wrong/a.ts": `import { vigie } from "@vigiejs/sdk";
import Refund from "#jobs/refund";
vigie.alert("fine", { on: "jobs", above: 1 });

vigie.job(Refund, { owner: "billing" });
vigie.alert("late", { on: Refund, above: 1 });`,
  "wrong/b.ts": `import { vigie } from "@vigiejs/sdk";\nimport Nope from "#jobs/nope";\nvigie.job(Nope, {});`,
  "wrong/c.ts": `import { vigie } from "@vigiejs/sdk";\nvigie.job("a", {\n  owner: "a"`,
};
let app = "";
beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "vigie-load-")));
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(app, path)), { recursive: true });
    writeFileSync(join(app, path), text);
  }
});
afterAll(() => rmSync(app, { recursive: true, force: true }));

test("definitions are read without starting the app they point at", async () => {
  const { app: read, problems, places, components, stoodIn } = await load(join(app, "vigie"));
  expect(problems).toEqual([]);
  expect(read.jobs.SendInvoice).toMatchObject({ owner: "billing", title: ["Order ", { ref: "task.payload.orderId" }] });
  expect(read.entities.order!.columns).toEqual({ Total: { ref: "total" } });
  expect(read.events["checkout.paid"]!.fields).toEqual({ total: { kind: "money", unit: "EUR" } });
  // Events are often written elsewhere than the rest: their comments and their lines are found there.
  expect(read.comments).toEqual({ "events/checkout.paid": { description: "The money is in.", fields: { total: "With tax." } }, "alerts/nobody": { description: "Nobody pays." } });
  expect(Object.entries(places).map(([name, at]) => `${name} ${at.replace(/.*\/((?:vigie|telemetry)\/)/, "$1")}`).toSorted()).toEqual(["alerts/nobody vigie/shop.ts:9", "entities/order vigie/shop.ts:6", "events/checkout.paid telemetry/checkout.ts:6", "jobs/SendInvoice vigie/shop.ts:7"]);
  expect(components).toEqual({ map: join(app, "app/telemetry/map.tsx") });
  expect(Object.keys(stoodIn).map((path) => path.replace(`${app}/`, ""))).toEqual(["app/services/env.ts", "app/services/queue.ts"]);
}, 20_000);

test("a mistake says which line, what is wrong, and what to do", async () => {
  const { problems } = await load(join(app, "wrong"));
  const said = problems.map(({ at, says, fix }) => [at.replace(/.*wrong\//, ""), says, fix].filter(Boolean).join(" | "));
  const refund = "Refund comes from app/jobs/refund.ts, which cannot be read here: PAYNEST_KEY is not set | Move Refund to a file that does not need it, or write its name: \"Refund\".";
  expect(said).toEqual([
    'b.ts:2 | Nothing is found at "#jobs/nope". | Is the path right?',
    'c.ts:3 | Expected "}" but found end of file',
    `a.ts:5 | ${refund}`,
    `a.ts:6 | ${refund}`,
  ]);
}, 20_000);
