/** What the editor says of `defineLogRenderer`: each case is a small app of its own, for what is known of logs is said once for a whole program. */
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { shapeOf } from "../../server/definitions/log-types.ts";

const root = join(import.meta.dir, "../..");
const seen = { "vigie-logs.d.ts": `import "@vigiejs/sdk";
declare module "@vigiejs/sdk" {
  interface SeenLogFields {
    cart: { items: number };
    note: string;
    parcel: { positions: { lat: number; town: string }[] };
    payment: { amount: number; attempts: number; provider: string; refund: { by: string; id: string }; status: string };
    raw: unknown;
    stock: { [id: string]: { left: number } };
  }
}
` };
const own = { "own.ts": `interface Money { amount: number; currency: string }
interface Person { id: string; company?: Company; boss?: Person }
interface Company { name: string; owner: Person }
export interface AppLog {
  payment: { provider: "stripe" | "paypal"; amount: number; status: "paid" | "declined" | null; attempts: number; ok: boolean; tookMs?: number; total?: Money; paidAt: Date | null; refund?: { id: string; by?: { name: string } }; tries: { name: string; ms: number }[]; tags: string[] };
  method: { kind: "card"; last4: string } | { kind: "transfer"; iban: string };
  user: Person;
  host: { region: string };
  a: { b: { c: { d: { e: { f: { g: { h: number } } } } } } };
}
declare module "@vigiejs/sdk" { interface LogFields extends AppLog {} }
` };
/** What the compiler says of `code`, each with its line. */
async function said(code: string, files: Record<string, string> = {}, options: object = {}): Promise<string[]> {
  const out = realpathSync(mkdtempSync(join(tmpdir(), "vigie-log-types-")));
  try {
    for (const [name, text] of Object.entries({ "app.ts": `import { count, defineLogRenderer, flag, money, ms, text } from "@vigiejs/sdk";\n${code}`, ...files })) { mkdirSync(dirname(join(out, name)), { recursive: true }); writeFileSync(join(out, name), text); }
    writeFileSync(join(out, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "preserve", moduleResolution: "bundler", target: "esnext", types: ["bun"], skipLibCheck: true, allowImportingTsExtensions: true, paths: { "@vigiejs/sdk": [join(root, "sdk/index.ts")], "#following": [join(root, "sdk/following.ts")] }, typeRoots: [join(root, "node_modules/@types")], ...options }, include: ["*.ts"] }));
    const compiler = Bun.spawn([join(root, "node_modules/.bin/tsrs"), "-p", out], { stdout: "pipe", cwd: out });
    const text = await new Response(compiler.stdout).text();
    return text.split("\n").flatMap((line) => { const [, file, at, says] = /^(\S+?)\((\d+),\d+\): error (.*)$/.exec(line) ?? []; return file && !file.startsWith("..") ? [`${file === "app.ts" ? Number(at) - 1 : `${file}:${at}`}: ${says}`] : []; });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
const EVERY = [{}, { exactOptionalPropertyTypes: true, noUncheckedIndexedAccess: true, skipLibCheck: false }];
/** Each of these is one line, and one mistake. */
async function each(lines: Record<string, string>, files: Record<string, string>) {
  const all = await said(Object.keys(lines).join("\n"), files);
  expect(all.map((one) => Number(one.split(":")[0]))).toEqual(Object.keys(lines).map((_, i) => i + 1));
  for (const [i, says] of Object.values(lines).entries()) expect(all[i]).toContain(says);
}

test("what an app types is all there, in any shape that a person writes", async () => {
  const code = `defineLogRenderer("payment", {
  title: ({ payment }) => \`\${payment.provider} \${payment.refund.by.name}\`,
  columns: ({ payment, user, method, service, message, a, host }) => ({ Amount: payment.amount, Paid: payment.paidAt, Total: payment.total.amount, By: user.boss.boss.company.name, Card: method.last4, Iban: method.iban, S: service, M: message, Deep: a.b.c.d.e.f.g.h, Region: host.region }),
  fields: {
    payment: { amount: money("EUR"), status: { bad: ["declined"] }, attempts: { bad: { above: 2 } }, ok: { bad: false }, tookMs: { as: ms(), bad: { above: 2000 } }, total: money(), refund: { by: { name: { bad: ["nobody"] } } }, tries: [{ ms: ms() }], tags: [{ bad: ["late"] }] },
    method: { iban: { bad: ["none"] } },
    a: { b: { c: { d: { e: { f: { g: { h: count() } } } } } } },
  },
});
defineLogRenderer("payment.refund.by.name", { fields: { payment: { ok: flag(), total: { amount: money("EUR") } } } });
defineLogRenderer("a.b.c.d.e.f.g.h", {});
defineLogRenderer("user.boss.company.owner", {});
defineLogRenderer("method.iban", { show: (page, { method }) => [...page] });`;
  for (const options of EVERY) expect(await said(code, own, options)).toEqual([]);
});

test("what an app does not have is red, wherever it is written", async () => {
  await each({
    'defineLogRenderer("paymnt", {});': "is not assignable to parameter of type",
    'defineLogRenderer("payment.refnd", {});': "is not assignable to parameter of type",
    'defineLogRenderer("payment", { title: ({ payment }) => `${payment.provder}` });': "Did you mean 'provider'?",
    'defineLogRenderer("payment", { title: ({ refund }) => `${refund}` });': "Property 'refund' does not exist",
    'defineLogRenderer("payment", { columns: ({ payment }) => ({ A: payment.amont }) });': "Did you mean 'amount'?",
    'defineLogRenderer("payment", { fields: { payment: { amont: money("EUR") } } });': "'amont' does not exist in type",
    'defineLogRenderer("payment", { fields: { paymnt: { amount: money("EUR") } } });': "'paymnt' does not exist in type",
    'defineLogRenderer("payment", { fields: { payment: { status: money("EUR") } } });': "has no properties in common",
    'defineLogRenderer("payment", { fields: { payment: { status: text() } } });': "has no properties in common",
    'defineLogRenderer("payment", { fields: { payment: { status: { bad: ["refused"] } } } });': `Type '"refused"' is not assignable to type '"`,
    'defineLogRenderer("payment", { fields: { payment: { status: { bad: { above: 2 } } } } });': "'above' does not exist in type",
    'defineLogRenderer("payment", { fields: { payment: { attempts: { bad: ["2"] } } } });': "Type 'string' is not assignable to type 'number'",
    'defineLogRenderer("payment", { fields: { payment: { attempts: { bad: { over: 2 } } } } });': "'over' does not exist in type",
    'defineLogRenderer("payment", { fields: { payment: { attempts: { bad: { above: 2, below: 1 } } } } });': "is not assignable to type",
    'defineLogRenderer("payment", { fields: { payment: { ok: count() } } });': "is not assignable to type",
    'defineLogRenderer("payment", { fields: { payment: { ok: { bad: ["no"] } } } });': "is not assignable to type",
    'defineLogRenderer("payment", { fields: { payment: { tries: [{ took: ms() }] } } });': "'took' does not exist in type",
    'defineLogRenderer("payment", { fields: { payment: { tries: { ms: ms() } } } });': "'ms' does not exist in type",
    'defineLogRenderer("payment", { fields: { payment: { total: { amount: money() } } } });': "is not assignable to type",
  }, own);
});

test("what Vigie saw is as strict, and a person adds to it", async () => {
  const code = 'defineLogRenderer("payment", { title: ({ payment, stock }) => `${payment.provider} ${payment.refund.id} ${stock["lamp-7"]!.left}`, columns: ({ cart, note, raw }) => ({ B: cart.items, N: note, R: raw.any.thing }), fields: { payment: { status: { bad: ["declined"] } }, parcel: { positions: [{ lat: count() }] } } });';
  for (const options of EVERY) expect(await said(code, seen, options)).toEqual([]);
  await each({
    'defineLogRenderer("refund", {});': "is not assignable to parameter of type",
    'defineLogRenderer("payment", { title: ({ payment }) => `${payment.provder}` });': "Did you mean 'provider'?",
    'defineLogRenderer("payment", { fields: { payment: { risk: count() } } });': "'risk' does not exist in type",
  }, seen);
  // What a person wrote wins, of the same name.
  expect(await said('defineLogRenderer("payment", { title: ({ payment, cart }) => `${payment.total.amount} ${cart.items}` });', { ...seen, ...own })).toEqual([]);
  expect((await said('defineLogRenderer("payment", { title: ({ payment }) => `${payment.refund.at}` });', { ...seen, ...own })).length).toBe(1);
});

test("one log is typed by itself too, and nothing else is known in it", async () => {
  const log = "interface RefundLog { refund: { reason: string; amount: number } }\n";
  expect(await said(`${log}defineLogRenderer<RefundLog>("refund", { title: ({ refund, message }) => \`\${refund.reason} \${message}\`, fields: { refund: { amount: money("EUR") } } });`, own)).toEqual([]);
  const wrong = await said(`${log}defineLogRenderer<RefundLog>("refnd", {});\ndefineLogRenderer<RefundLog>("refund", { title: ({ refund }) => \`\${refund.reson}\` });\ndefineLogRenderer<RefundLog>("refund", { title: ({ payment }) => \`\${payment}\` });`, own);
  expect(wrong.map((one) => one[0])).toEqual(["2", "3", "4"]);
});

test("an app that has the SDK by an adapter says it to the adapter", async () => {
  const adapter = { "adapter/index.ts": 'export * from "@vigiejs/sdk";\nexport const task = 1;\n' };
  const code = 'import { route as named } from "@vigiejs/nestjs";\nnamed("orders.pay");\nnamed("orders.pya");\ndefineLogRenderer("payment", { title: ({ payment, cart }) => `${payment.provider} ${cart.items}` });\ndefineLogRenderer("payment", { title: ({ payment }) => `${payment.provder}` });';
  const said_ = await said(code, { ...adapter, "seen.d.ts": seen["vigie-logs.d.ts"].replaceAll("@vigiejs/sdk", "@vigiejs/nestjs"), "own.ts": 'export {};\ndeclare module "@vigiejs/nestjs" { interface Routes { "orders.pay": { id: string } } }\n' }, { paths: { "@vigiejs/sdk": [join(root, "sdk/index.ts")], "@vigiejs/nestjs": ["./adapter/index.ts"], "#following": [join(root, "sdk/following.ts")] } });
  expect(said_.map((one) => Number(one.split(":")[0]))).toEqual([3, 5]);
});

test("only when nothing at all is known is it open", async () => {
  expect(await said('defineLogRenderer("payment", { title: ({ payment, order, service }) => `${payment.any.thing} ${order.id} ${service}`, fields: { payment: { amount: money("EUR"), status: { bad: ["declined"] }, tries: [{ took: { as: ms(), bad: { above: 3 } } }] } } });')).toEqual([]);
  // A unit is one all the same.
  expect((await said('defineLogRenderer("payment", { fields: { payment: { status: text() } } });')).length).toBe(1);
});

test("the fields of an app are said once: in pieces, from a schema, or as the logger of the app has them", async () => {
  const from = { paths: { "@vigiejs/sdk": [join(root, "sdk/index.ts")], "#following": [join(root, "sdk/following.ts")], zod: [join(root, "node_modules/zod")], "evlog/express": [join(root, "node_modules/evlog/dist/express/index.d.mts")] } };
  // Two parts of an app each say theirs.
  const pieces = {
    "orders.ts": 'export interface OrderLog { order: { id: string; total: number } }\ndeclare module "@vigiejs/sdk" { interface LogFields extends OrderLog {} }\n',
    "mail.ts": 'export interface MailLog { mail: { to: string; tries: number } }\ndeclare module "@vigiejs/sdk" { interface LogFields extends MailLog {} }\n',
  };
  const both = 'defineLogRenderer("order", { title: ({ order, mail }) => `${order.id} ${mail.to}`, fields: { mail: { tries: { bad: { above: 2 } } } } });';
  expect(await said(`${both}\ndefineLogRenderer("order.totl", {});`, pieces)).toEqual([expect.stringMatching(/^2: .*not assignable to parameter/)]);

  // A schema of Zod is a type too.
  const schema = { "log.ts": 'import { z } from "zod";\nexport const log = z.object({ payment: z.object({ status: z.enum(["paid", "declined"]), amount: z.number(), refund: z.object({ by: z.string() }).optional() }) });\ndeclare module "@vigiejs/sdk" { interface LogFields extends z.infer<typeof log> {} }\n' };
  const paid = 'defineLogRenderer("payment.refund.by", { title: ({ payment }) => `${payment.refund.by}`, fields: { payment: { amount: money("EUR"), status: { bad: ["declined"] } } } });';
  expect(await said(`${paid}\ndefineLogRenderer("payment", { fields: { payment: { status: { bad: ["refused"] } } } });`, schema, from)).toEqual([expect.stringMatching(/^2: .*'"refused"' is not assignable/)]);

  // evlog takes the same type, and each checks its own side.
  const evlog = { "log.ts": 'import { useLogger } from "evlog/express";\nexport interface AppLog { payment: { status: "paid" | "declined"; amount: number } }\ndeclare module "@vigiejs/sdk" { interface LogFields extends AppLog {} }\nuseLogger<AppLog>().set({ payment: { status: "paid" } });\nuseLogger<AppLog>().set({ payment: { status: "refused" } });\n' };
  const wrong = await said('defineLogRenderer("payment", { fields: { payment: { status: { bad: ["declined"] } } } });\ndefineLogRenderer("payment", { title: ({ payment }) => `${payment.stats}` });', evlog, from);
  expect(wrong.toSorted()).toEqual([expect.stringMatching(/^2: .*Did you mean 'status'/), expect.stringMatching(/^log\.ts:5: .*"refused"/)]);
});

test("a field called as something that every object has is a field, and thousands of names take no time", () => {
  expect(shapeOf([{ attrs: { "a.constructor": "x", toString: "1" }, kinds: {} }])).toEqual({ a: { constructor: "string" }, toString: "number" } as never);
  const attrs = Object.fromEntries(Array.from({ length: 20_000 }, (_, at) => [`shelf${String.fromCharCode(97 + (at % 26))}.${at}x.${at % 7}`, "1"]));
  const from = performance.now();
  shapeOf([{ attrs }]);
  expect(performance.now() - from).toBeLessThan(5_000);
});
