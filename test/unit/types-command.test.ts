/** `vigie types`, beside the definitions of an app: what it writes, when it writes nothing, and what is only added while somebody edits. */
import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kept, knowsLogs, older, sdkOf, types } from "../../cli/commands/types.ts";
import { filesAt } from "../../cli/commands/definitions.ts";

let shape: object | null;
const asked: string[] = [];
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: ({ url }) => (asked.push(new URL(url).search), shape ? Response.json({ environment: "PRD", days: 7, shape }) : Response.json({ error: "Nothing here" }, { status: 404 })) });
const folder = mkdtempSync(join(tmpdir(), "vigie-types-"));
const file = join(folder, "vigie-logs.d.ts");
const where = { url: `http://127.0.0.1:${server.port}`, token: "va_x" };
const said: string[] = [];
const spy = spyOn(console, "log").mockImplementation((text: string) => void said.push(Bun.stripANSI(text)));
afterAll(() => { spy.mockRestore(); void server.stop(true); rmSync(folder, { recursive: true, force: true }); });
beforeEach(() => { said.length = 0; asked.length = 0; });

test("nothing is written of an environment without logs, or by a Vigie that cannot tell", async () => {
  shape = {};
  expect(await types(folder, { ...where, env: "staging" })).toBe(0);
  expect(asked).toEqual(["?environment=staging"]);
  shape = null;
  expect(await types(folder, where).catch(({ message, code }) => [message, code])).toEqual(["That Vigie does not know what logs carry yet. Update it to 2.4 first.", 4]);
  expect(existsSync(file)).toBe(false);
  // Without a file, nothing is said of it, and none is made while editing.
  shape = { cart: "number" };
  expect(await older(folder, where)).toBeUndefined();
  await kept(folder, where);
  expect(existsSync(file)).toBe(false);
});
test("it is written, left alone when it says the same, and written again when it does not", async () => {
  shape = { cart: { items: "number" }, note: "string" };
  await types(folder, where);
  expect(readFileSync(file, "utf8")).toContain("    cart: {\n      items: number;\n    };\n    note: string;");
  // As a formatter of the app leaves it.
  const own = readFileSync(file, "utf8").replaceAll(";", "").replaceAll("  ", "\t");
  writeFileSync(file, own);
  await types(folder, where);
  expect(readFileSync(file, "utf8")).toBe(own);
  shape = { cart: { items: "number", total: "number" } };
  said.length = 0;
  expect(await older(folder, where)).toContain("it has no cart.total. vigie types writes it again.");
  await types(folder, where);
  expect(said.slice(1)).toEqual(["+ cart.total", "- note  not sent any more"]);
  // It is no definition.
  expect(filesAt(folder)).toEqual([]);
});
test("while somebody edits, what their machine sent is added, and nothing is taken away", async () => {
  shape = { parcel: { id: "string" } };
  await kept(folder, where);
  const text = readFileSync(file, "utf8");
  expect(text).toContain("total: number;");
  expect(text).toContain("parcel: {\n      id: string;");
});
test("it is said to the package that the app has, and without it a wrong name passes", () => {
  const app = mkdtempSync(join(tmpdir(), "vigie-sdk-"));
  mkdirSync(join(app, "src/vigie"), { recursive: true });
  const has = (dependencies: object) => { writeFileSync(join(app, "package.json"), JSON.stringify({ dependencies })); return sdkOf(join(app, "src/vigie")); };
  expect([has({ "@vigiejs/adonis": "2" }), has({ "@vigiejs/nestjs": "2", "@vigiejs/sdk": "2" }), has({})]).toEqual(["@vigiejs/adonis", "@vigiejs/sdk", "@vigiejs/sdk"]);
  expect(knowsLogs(join(app, "src/vigie"))).toBe(false);
  writeFileSync(join(app, "src/logger.ts"), 'declare module "@vigiejs/sdk" { interface LogFields extends AppLog {} }');
  expect(knowsLogs(join(app, "src/vigie"))).toBe(true);
  rmSync(app, { recursive: true });
});
