/** What a CI tells Vigie, on a day when Vigie answers, when it is away, and when it says no. */
import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deploy } from "../../cli/commands/deploy.ts";
import { mark, markAround } from "../../cli/commands/mark.ts";
import { RECEIPT, sendAgain, senderTo } from "../../cli/commands/receipt.ts";
import { sendSourceMaps } from "../../cli/commands/sourcemaps.ts";

const home = process.cwd();
const folder = realpathSync(mkdtempSync(join(tmpdir(), "vigie-deploy-")));
process.chdir(folder);
mkdirSync("shop");
writeFileSync("shop/vigie.ts", `import { vigie } from ${JSON.stringify(join(import.meta.dir, "../../sdk/index.ts"))};\nvigie.job("bills.send", { at: "08:00" });\n`);

type Heard = { path: string; body: Record<string, unknown> };
let heard: Heard[] = [];
/** The status for a path, or nothing when it is well. */
let says: (path: string) => { status: number; body?: object } | "hangs" | undefined = () => undefined;
const server = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const no = says(pathname);
    if (no === "hangs") return new Promise<Response>(() => {});
    if (no) return Response.json(no.body ?? {}, { status: no.status });
    heard.push({ path: pathname, body: request.headers.get("content-encoding") ? {} : ((await request.json()) as Record<string, unknown>) });
    return Response.json(pathname.endsWith("/plan") ? { problems: [], findings: [], differs: [], version: 1, changes: [{ at: "jobs/bills.send", does: "add" }] } : { id: "m1", version: 2, key: "k", changes: [] });
  },
});
const vigie = { url: `http://127.0.0.1:${server.port}`, token: "vd_1" };
const away = () => ({ status: 502 });
const quiet = [spyOn(console, "log"), spyOn(console, "error")].map((each) => each.mockImplementation(() => {}));
beforeEach(() => {
  heard = [];
  says = () => undefined;
  rmSync(RECEIPT, { force: true });
});
afterAll(() => {
  for (const each of quiet) each.mockRestore();
  process.chdir(home);
  void server.stop(true);
  rmSync(folder, { recursive: true, force: true });
});
const paths = () => heard.map(({ path }) => path);
/** The command as a CI types it. */
async function typed(args: readonly string[], more: Record<string, string> = {}) {
  const { VIGIE_TOKEN: _, CI: _ci, GITHUB_ACTIONS: _actions, ...env } = process.env;
  const cut = args.includes("--") ? args.indexOf("--") : args.length;
  const child = Bun.spawn(["bun", join(import.meta.dir, "../../cli/vigie.ts"), ...args.slice(0, cut), "--json", ...args.slice(cut)], { cwd: folder, env: { ...env, VIGIE_URL: vigie.url, VIGIE_DEPLOY_TOKEN: vigie.token, VIGIE_DATA_DIR: join(folder, "own"), ...more }, stdout: "pipe", stderr: "ignore" });
  const said = await new Response(child.stdout).text();
  return { code: await child.exited, said: JSON.parse(said) as { left?: string[]; warning?: string } };
}
const release = { service: "shop-api", version: "1.4.2" };

describe("a release", () => {
  test("is declared, then its definitions are applied", async () => {
    expect(await deploy(vigie, "shop", release)).toBe(0);
    expect(paths()).toEqual(["/api/deployments", "/api/definitions/plan", "/api/definitions/apply"]);
    expect(existsSync(RECEIPT)).toBe(false);
  });

  test("goes on without Vigie, and what it had to say is said later, with the time that it was", async () => {
    says = away;
    const before = Date.now();
    expect(await deploy(vigie, "shop", release)).toBe(0);
    expect(readFileSync(RECEIPT, "utf8")).not.toContain("vd_1");
    says = () => undefined;
    expect(await sendAgain(vigie, RECEIPT)).toBe(0);
    expect(paths()).toEqual(["/api/deployments", "/api/definitions/apply"]);
    const [declared, applied] = heard.map(({ body }) => body);
    expect(declared).toMatchObject({ ...release, at: expect.any(Number) });
    expect(declared!.at as number).toBeWithin(before, Date.now() + 1);
    // Vigie leaves them out when somebody applied newer ones since.
    expect(applied).toMatchObject({ made: declared!.at });
    expect(existsSync(RECEIPT)).toBe(false);
  });

  test("ends with 3 when the CI asked for that", async () => {
    says = away;
    expect(await deploy(vigie, "shop", { ...release, strict: true })).toBe(3);
    expect(existsSync(RECEIPT)).toBe(true);
  });

  test("that Vigie refuses is no warning", async () => {
    says = () => ({ status: 403, body: { error: "This key cannot declare a release." } });
    await expect(deploy(vigie, "shop", release)).rejects.toMatchObject({ code: 4, message: "This key cannot declare a release." });
    expect(existsSync(RECEIPT)).toBe(false);
  });

  test("with a definition that is wrong ends with 1, with or without Vigie", async () => {
    mkdirSync("wrong", { recursive: true });
    writeFileSync("wrong/vigie.ts", readFileSync("shop/vigie.ts", "utf8").replace("08:00", "28:00"));
    expect(await deploy(vigie, "wrong", release)).toBe(1);
    says = away;
    expect(await deploy(vigie, "wrong", release)).toBe(1);
    expect(existsSync(RECEIPT)).toBe(true);
  });
});

describe("a receipt", () => {
  test("of several commands is one, and keeps what did not arrive", async () => {
    says = away;
    await deploy(vigie, "shop", { ...release, "no-apply": true });
    await mark(vigie, { title: "Spring sale" });
    says = (path) => (path === "/api/markers" ? away() : undefined);
    await expect(sendAgain(vigie, RECEIPT)).rejects.toMatchObject({ code: 3 });
    expect(paths()).toEqual(["/api/deployments"]);
    says = () => undefined;
    await sendAgain(vigie, RECEIPT);
    expect(paths()).toEqual(["/api/deployments", "/api/markers"]);
  });

  test("sets aside what Vigie refuses, says why, and sends the others", async () => {
    says = away;
    await deploy(vigie, "shop", { ...release, "no-apply": true });
    for (const title of ["Spring sale", "Backfill"]) await mark(vigie, { title });
    says = (path) => (path === "/api/deployments" ? { status: 403, body: { error: "This key cannot declare a release." } } : undefined);
    expect(await sendAgain(vigie, RECEIPT)).toBe(4);
    expect(paths()).toEqual(["/api/markers", "/api/markers"]);
    expect(existsSync(RECEIPT)).toBe(false);
    const aside = "vigie-receipt.refused.json";
    expect(JSON.parse(readFileSync(aside, "utf8")).calls).toEqual([expect.objectContaining({ path: "/api/deployments", refused: "This key cannot declare a release." })]);
    // Refused again it stays, and it goes once the key may.
    expect(await sendAgain(vigie, aside)).toBe(4);
    expect(JSON.parse(readFileSync(aside, "utf8")).calls).toHaveLength(1);
    says = () => undefined;
    expect(await sendAgain(vigie, aside)).toBe(0);
    expect(existsSync(aside)).toBe(false);
  });

  test("stays whole when Vigie does not know the token", async () => {
    says = away;
    await mark(vigie, { title: "Spring sale" });
    says = () => ({ status: 401 });
    await expect(sendAgain(vigie, RECEIPT)).rejects.toMatchObject({ code: 4 });
    expect(JSON.parse(readFileSync(RECEIPT, "utf8")).calls).toHaveLength(1);
  });

  test("is for the Vigie that was away, and is not any file", async () => {
    says = away;
    await mark(vigie, { title: "Spring sale" });
    await expect(sendAgain({ ...vigie, url: "http://127.0.0.1:9" }, RECEIPT)).rejects.toMatchObject({ code: 2 });
    writeFileSync("other.json", "{}");
    await expect(sendAgain(vigie, "other.json")).rejects.toMatchObject({ code: 2, message: "other.json is not a receipt of Vigie." });
  });
});

describe("a marker around a command", () => {
  const writes = (code: number) => ["node", "-e", `require("fs").appendFileSync("ran", "x"); process.exit(${code})`];
  const ran = () => (existsSync("ran") ? readFileSync("ran", "utf8").length : 0);
  const around = (code: number) => markAround(vigie.url, async () => vigie, { title: "Backfill" }, writes(code), 300);
  beforeEach(() => rmSync("ran", { force: true }));

  test("lasts as long as it runs", async () => {
    expect(await around(0)).toEqual({ id: "m1", code: 0 });
    expect(paths()).toEqual(["/api/markers", "/api/markers/end"]);
    expect(ran()).toBe(1);
  });

  test("runs it once and gives its code, whatever Vigie says", async () => {
    for (const status of [502, 403]) for (const code of [0, 7]) {
      rmSync("ran", { force: true });
      says = () => ({ status });
      expect(await around(code)).toEqual({ id: null, code });
      expect([ran(), existsSync(RECEIPT)]).toEqual([1, status === 502]);
      rmSync(RECEIPT, { force: true });
    }
    // Only the end of it is refused.
    says = (path) => (path.endsWith("/end") ? { status: 403 } : undefined);
    expect(await around(0)).toEqual({ id: "m1", code: 0 });
  });

  test("does not wait for a Vigie that hangs, before or after", async () => {
    says = () => "hangs";
    const from = Date.now();
    expect(await around(0)).toEqual({ id: null, code: 0 });
    expect(Date.now() - from).toBeLessThan(3_000);
    expect(ran()).toBe(1);
    expect(readFileSync(RECEIPT, "utf8")).toContain("Backfill");
  });

  test("sent later, it has both ends, and runs nothing", async () => {
    says = away;
    await around(0);
    says = () => undefined;
    await sendAgain(vigie, RECEIPT);
    expect(heard).toEqual([{ path: "/api/markers", body: expect.objectContaining({ title: "Backfill", at: expect.any(Number), until: expect.any(Number) }) }]);
    expect(ran()).toBe(1);
  });

  test("of whoever signed in on this machine, when the sign-in is to be renewed", async () => {
    const signedIn = () => { mkdirSync("own", { recursive: true }); writeFileSync("own/logins.json", JSON.stringify({ [vigie.url]: { access: "old", until: 0, refresh: "r" } })); };
    const command = ["mark", "Backfill", "--", ...writes(0)];
    // It is away: nothing of it stops a command, nor a release.
    signedIn();
    says = away;
    expect((await typed(command, { VIGIE_DEPLOY_TOKEN: "" })).code).toBe(0);
    expect([ran(), readFileSync(RECEIPT, "utf8").includes("Backfill")]).toEqual([1, true]);
    expect((await typed(["deploy", "--service", "shop-api", "--version", "1.4.2"], { VIGIE_DEPLOY_TOKEN: "" })).code).toBe(0);
    expect(readFileSync(RECEIPT, "utf8")).toContain("shop-api 1.4.2");
    expect((await typed(["deploy", "--service", "shop-api", "--version", "1.4.2", "--strict"], { VIGIE_DEPLOY_TOKEN: "" })).code).toBe(3);
    // It says no: one has to sign in again, and the command ran all the same.
    says = (path) => (path === "/api/session" ? { status: 200, body: { mode: "server" } } : path.endsWith("/mcp") ? { status: 200, body: { resource: "x", authorization_servers: [vigie.url] } } : path.includes("well-known") ? { status: 200, body: { authorization_endpoint: vigie.url, token_endpoint: `${vigie.url}/token` } } : { status: 400 });
    expect(await typed(command, { VIGIE_DEPLOY_TOKEN: "" })).toMatchObject({ code: 0, said: { warning: expect.stringContaining("has ended. Run") } });
    expect(ran()).toBe(2);
    signedIn();
    expect((await typed(["deploy", "--service", "shop-api", "--version", "1.4.2"], { VIGIE_DEPLOY_TOKEN: "" })).code).toBe(4);
  });
});

describe("source maps, of which none may be published", () => {
  const build = (more: Record<string, string> = {}) => {
    rmSync("dist", { recursive: true, force: true });
    mkdirSync("dist");
    for (const name of ["a", "b"]) {
      writeFileSync(`dist/${name}.js`, `run("${name}")\n//# sourceMappingURL=${name}.js.map`);
      writeFileSync(`dist/${name}.js.map`, JSON.stringify({ version: 3, sources: [`${name}.ts`], names: [], mappings: "AAAA" }));
    }
    for (const [file, text] of Object.entries(more)) writeFileSync(`dist/${file}`, text);
  };
  const maps = () => readdirSync("dist").filter((name) => name.endsWith(".map"));

  test("are out of the folder once the receipt has them", async () => {
    build();
    says = away;
    expect(await typed(["sourcemaps", "dist", "--delete-maps"])).toMatchObject({ code: 0, said: { left: [] } });
    expect(maps()).toEqual([]);
    says = () => undefined;
    expect(await sendAgain(vigie, RECEIPT)).toBe(0);
    expect(paths()).toEqual(["/api/source-maps", "/api/source-maps"]);
  });

  test("end with 3 and their names when one stays, whatever the reason", async () => {
    build({ "a.css.map": "{}" });
    expect(await typed(["sourcemaps", "dist", "--delete-maps"])).toMatchObject({ code: 3, said: { left: ["a.css.map"] } });
    expect(maps()).toEqual(["a.css.map"]);
    // A receipt in the folder would publish them too.
    build();
    says = away;
    process.chdir("dist");
    const { left } = await sendSourceMaps(senderTo(vigie), ".", { deleteMaps: true }).finally(() => process.chdir(folder));
    expect(left).toEqual([RECEIPT]);
  });

  test("stay when Vigie refuses them, which is no success", async () => {
    build();
    says = () => ({ status: 403, body: { error: "This key cannot." } });
    expect((await typed(["sourcemaps", "dist", "--delete-maps"])).code).toBe(4);
    expect(maps()).toHaveLength(2);
  });

  test("stay without --delete-maps", async () => {
    build();
    expect(await typed(["sourcemaps", "dist"])).toMatchObject({ code: 0, said: { left: [] } });
    expect(maps()).toHaveLength(2);
  });
});
