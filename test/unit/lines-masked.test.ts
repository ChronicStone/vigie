/** What a line holds that nobody may read is masked before it leaves the app, by its name and by its form, as in the events of its requests. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { maskLine } from "../../sdk/masks.ts";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const app = join(root, "test/fixtures/hiding.mjs");
test.concurrent.each([["Node.js", ["node", "--import", "@vigiejs/sdk/register", app]], ["Bun", [process.execPath, "--preload", "@vigiejs/sdk/register", app]]] as const)("under %s", async (runtime, command) => {
  const vigie = standIn();
  const run = Bun.spawn([...command], { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_SERVICE: "shop", VIGIE_RELEASE: "10.20.30.40", VIGIE_URL: vigie.url }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [, wrong] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
  if (await run.exited) throw new Error(wrong);
  await vigie.stop();
  const lines = vigie.events as Record<string, any>[];
  const all = JSON.stringify(lines);
  expect(all.match(/.{0,60}raw-\d+.{0,20}/g) ?? []).toEqual([]);
  expect(all).not.toMatch(/4242.?4242.?4242|sk_live_a|dBjftJeZ|ada@/);
  // The rest is there, whole.
  const of = (words: string) => lines.find(({ message }) => message.startsWith(words))!;
  for (const words of ["pino with", "winston with", "bunyan with", "by hand", "given with"]) expect(of(words)).toMatchObject({ order: 7, hasPassword: true, password: "[REDACTED]", buyer: { name: "Ann", newPassword: "[REDACTED]" }, apiKey: "[REDACTED]", list: [{ token: "[REDACTED]" }], paidWith: "****4242", store: "postgres://shop:***@db:5432/shop", mail: "a***@***.example", release: "10.20.30.40" });
  expect(of("pino with").message).toBe('pino with ****4242 from postgres://shop:***@db/shop, Bearer ***, "password":"[REDACTED]", token=[REDACTED]');
  expect(of("pino refused")).toMatchObject({ level: "error", "exception.message": 'Refused: password="[REDACTED]" for a***@***.example', "exception.stacktrace": expect.stringContaining("hiding.mjs") });
  expect(of("list").message).toContain("hasPassword: true,");
  expect(of("list").message).toMatch(/client_secret: (?:\[Object\]|'?\[REDACTED\]'?|\{\s+of: "\[REDACTED\]").*[,\n]/);
  const tables = lines.filter(({ message }) => message.includes("│"));
  // Bun prints a table by itself, where nobody hears it.
  if (runtime === "Bun") return expect(tables).toEqual([]);
  expect(tables).toHaveLength(2);
  expect(tables[0]!.message).toMatch(/Ann[^]*Bob/);
  expect(tables[0]!.message).toContain("password");
}, 60_000);

test.each([
  ["Invalid token: expired", "Invalid token: expired"], ["forgot the password? ask", "forgot the password? ask"], ["hasPassword: true, secret: undefined", "hasPassword: true, secret: undefined"], ["key: 5, tokens: 512", "key: 5, tokens: 512"], ["password=", "password="],
  ["Password: hunter2, retry", "Password: [REDACTED], retry"], ["password: it's-short!", "password: [REDACTED]"], ["DB_PASSWORD=x)y next", "DB_PASSWORD=[REDACTED] next"], ["password: `it's \"x\"`, a: 1", "password: `[REDACTED]`, a: 1"],
  ["body {\\\"password\\\":\\\"a\\\\\\\"b\\\",\\\"order\\\":7}", "body {\\\"password\\\":\\\"[REDACTED]\\\",\\\"order\\\":7}"], ['{"said":"password=x","order":7}', '{"said":"password=[REDACTED]","order":7}'],
  ["client_secret: { of: 'a}b', to: { x: 1 } }, name: 'Ann'", "client_secret: [REDACTED], name: 'Ann'"], ["apiKey: { id: 'k_1', secret: 'x' }", "apiKey: { id: 'k_1', secret: '[REDACTED]' }"], ["'password' => 'x', 'order' => 7", "'password' => '[REDACTED]', 'order' => 7"],
  ["GET /in?token=abc&order=7 ok", "GET /in?token=[REDACTED]&order=7 ok"], ["GET /\nCookie: sid=a; b=c\nAuthorization: Basic YWRh\nHost: shop", "GET /\nCookie: [REDACTED]\nAuthorization: [REDACTED]\nHost: shop"], ["otp: 123456.", "otp: [REDACTED]"],
])("in words: %s", (message, is) => {
  expect(maskLine({ message }).message).toBe(is);
});
test("a long text is read once", () => {
  for (const unit of ["password:'", "secret={", '\\"token\\":\\"', "password=,,,,", "pwd= ", "│ password ", "a_", "cookie: a="]) {
    const from = performance.now();
    maskLine({ message: unit.repeat(200_000 / unit.length) });
    expect({ unit, isLong: performance.now() - from > 2_000 }).toEqual({ unit, isLong: false });
  }
});
