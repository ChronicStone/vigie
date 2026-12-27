import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cookiesOf, patiently } from "../support/sign-in.ts";
import { freePort, vigie } from "./command.ts";

/** Ada runs a server, and works from the terminal of her own machine: another folder, which knows only the address. */
const CH = process.env.CLICKHOUSE_URL;
const ui = freePort();
const base = `http://127.0.0.1:${ui}`;
const database = `vigie_command_${process.pid}`;
const folder = mkdtempSync(join(tmpdir(), "vigie-command-"));
const [dataDir, laptop, old] = ["server", "laptop", "old"].map((name) => join(folder, name)) as [string, string, string];
const env = { ...process.env, VIGIE_MODE: "server", VIGIE_UPTIME: "off", BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test", CLICKHOUSE_DATABASE: database, VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(freePort()), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: folder };
let server: ReturnType<typeof Bun.spawn>;
let cookie = "";

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify(body) });
async function run(args: string[], given: Record<string, string | undefined> = env) {
  const child = Bun.spawn(vigie(...args), { env: given, stdout: "pipe", stderr: "pipe" });
  const [out, wrong] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code: await child.exited, says: out + wrong };
}
const terminal = { ...process.env, VIGIE_DATA_DIR: laptop, VIGIE_URL: base, VIGIE_TOKEN: undefined, VIGIE_DEPLOY_TOKEN: undefined };
const onLaptop = (...args: string[]) => run(args, terminal);
const logins = () => JSON.parse(readFileSync(join(laptop, "logins.json"), "utf8")) as Record<string, { access: string; until: number; refresh: string }>;

/** What Ada does on the page about agents, beside the server and on its files. */
async function ada<T>(does: string): Promise<T> {
  const code = `
    const { actorOf } = await import("./server/auth.ts");
    const agents = await import("./server/api/agents.ts");
    const headers = new Headers({ cookie: ${JSON.stringify(cookie)} });
    const actor = await actorOf(new Request("${base}", { headers }));
    console.log(JSON.stringify(await ${does})); process.exit(0);`;
  const child = Bun.spawn(["bun", "-e", code], { env, stdout: "pipe", stderr: "pipe" });
  const [answer, wrong] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (!answer.trim()) throw new Error(wrong);
  return JSON.parse(answer.trim().split("\n").at(-1)!) as T;
}

beforeAll(async () => {
  if (!CH) return;
  for (const each of [dataDir, old]) mkdirSync(each);
  server = Bun.spawn(vigie("start"), { env, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 60 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await Bun.sleep(500);
  const code = readFileSync(join(dataDir, "setup-code"), "utf8").trim();
  cookie = cookiesOf(await post("/api/auth/sign-up/email", { name: "Ada", email: "ada@northwind.example", password: "a-long-password" }, { "x-vigie-setup-code": code }));
}, 60_000);
afterAll(async () => {
  if (CH) {
    server.kill();
    await server.exited;
    await fetch(`${CH}/`, { method: "POST", headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, body: `DROP DATABASE IF EXISTS ${database} SYNC` });
  }
  rmSync(folder, { recursive: true, force: true });
});

/** Runs `vigie login`, and answers the page it opens. */
async function login(answer: "yes" | "no", rights = ["telemetry:read", "releases:write"]) {
  const child = Bun.spawn(vigie("login", "--no-browser"), { env: terminal, stdout: "pipe", stderr: "pipe" });
  const reader = child.stdout.getReader();
  let says = "";
  while (!says.includes("oauth2/authorize?")) says += new TextDecoder().decode((await reader.read()).value);
  const address = says.match(/http\S+authorize\S+/)![0];
  const asked = await fetch(address, { redirect: "manual", headers: { cookie } });
  const page = new URL(asked.headers.get("location")!.replace("#?", "?"), base);
  expect(page.pathname).toBe("/connect");
  const request = `{ query: ${JSON.stringify(page.search.slice(1))}, headers }`;
  expect(await ada<unknown>(`agents.connectionRequest(${request}, actor)`)).toMatchObject({ client: { name: "Vigie command line" }, returnsTo: { isThisComputer: true }, asks: expect.arrayContaining(["telemetry:read", "releases:write"]) });
  const { url } = await ada<{ url: string }>(answer === "yes" ? `agents.connectAgent(${request}, { projects: ["default"], environments: null, rights: ${JSON.stringify(rights)}, days: 30 }, actor)` : `agents.refuseAgent(${request}, actor)`);
  // Something else on this machine knocks first, without what Vigie signed.
  expect((await fetch(new URL("/callback?code=stolen&state=guess", url))).status).toBe(404);
  const seen = await (await fetch(url)).text();
  reader.releaseLock();
  return { seen, code: await child.exited, wrong: await new Response(child.stderr).text() };
}

test.skipIf(!CH)("without a sign-in a command says what it needs, and a no in the browser connects nothing", async () => {
  expect((await onLaptop("mark", "Spring sale")).code).toBe(1);
  const { code, wrong } = await login("no");
  expect(code).toBe(1);
  expect(wrong).toContain("You said no in the browser");
  expect((await onLaptop("mark", "Spring sale")).code).toBe(1);
}, 40_000);

test.skipIf(!CH)("after a yes the commands act for her, with the rights she gave and no others", async () => {
  const { seen, code } = await login("yes");
  expect(seen).toContain("You are signed in");
  expect(code).toBe(0);
  expect(statSync(join(laptop, "logins.json")).mode & 0o777).toBe(0o600);

  expect(await onLaptop("mark", "Spring sale", "--kind", "campaign")).toMatchObject({ code: 0, says: expect.stringContaining("Marked Spring sale") });
  const log = (await (await fetch(`${base}/api/audit?format=jsonl`, { headers: { cookie } })).text()).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
  expect(log).toContainEqual(expect.objectContaining({ action: "Added a marker", actor_type: "agent", actor_name: "Vigie command line", on_behalf_of: expect.any(String), door: "api" }));

  const token = logins()[base]!.access;
  expect((await fetch(`${base}/api/audit`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(403);
}, 40_000);

test.skipIf(!CH)("two commands that renew the sign-in at the same moment both work", async () => {
  const [address, now] = Object.entries(logins())[0]!;
  writeFileSync(join(laptop, "logins.json"), JSON.stringify({ [address]: { ...now, access: "old", until: 0 } }));
  const both = await Promise.all([onLaptop("mark", "One"), onLaptop("mark", "Two")]);
  expect(both.map(({ code, says }) => code || says)).toEqual([expect.stringContaining("Marked One"), expect.stringContaining("Marked Two")]);
  expect(logins()[address]!.refresh).not.toBe(now.refresh);
}, 40_000);

test.skipIf(!CH)("signing out ends it on the server too", async () => {
  const { access } = logins()[base]!;
  expect((await onLaptop("logout")).says).toContain("Signed out");
  expect(logins()).toEqual({});
  expect((await fetch(`${base}/api/definitions`, { headers: { authorization: `Bearer ${access}` } })).status).toBe(401);
  expect(await ada<unknown[]>("agents.connectedAgents(actor)")).toEqual([]);
}, 40_000);

const FILE = `
  import { vigie } from "@vigiejs/sdk";
  vigie.project("default", { redact: { attributes: ["customer.iban"] } });
`;
test.skipIf(!CH)("on a new server, vigie apply works with a sign-in, and in CI with a key made for it", async () => {
  const files = join(folder, "shop-vigie");
  mkdirSync(files);
  writeFileSync(join(files, "shop.ts"), FILE);
  // Agents may only read here, and this is not one of them.
  expect(await ada<{ agents: string }>(`(await import("./server/access/store.ts")).policyOf((await import("./server/state/auth-db.ts")).authDb)`)).toMatchObject({ agents: "read" });

  expect((await login("yes")).code).toBe(0);
  const refused = await onLaptop("apply", files);
  expect(refused.says).toContain("You may not do this");
  await onLaptop("logout");
  const { COMMAND_LINE_ASKS } = await import("../../server/auth/command-line-name.ts");
  expect((await login("yes", COMMAND_LINE_ASKS.filter((ask) => ask !== "offline_access"))).code).toBe(0);
  const applied = await onLaptop("apply", files);
  expect(applied).toMatchObject({ code: 0, says: expect.stringContaining("is live") });
  await onLaptop("logout");

  const key = async (scope: string) => (await run(["token", "--kind", "api", "--name", `CI ${scope}`, "--scope", scope])).says.match(/va_\w+/)![0];
  writeFileSync(join(files, "shop.ts"), FILE.replace("customer.iban", "customer.vat"));
  const inCI = async (scope: string) => run(["apply", files], { ...terminal, VIGIE_TOKEN: await key(scope) });
  expect((await inCI("write")).says).toContain("You may not do this");
  const live = (await inCI("apply")).says;
  expect(live).toContain("is live");
  expect(live).not.toContain("Alerts watch");
  // Whoever sends from another environment learns here why it does not fire.
  writeFileSync(join(files, "shop.ts"), `${FILE.replace("customer.iban", "customer.vat")}\n  vigie.alert("errors", { on: "requests", share: { status: { above: 499 } }, above: 5, over: "5m" });`);
  expect((await inCI("apply")).says).toMatch(/Alerts watch .+, and no other environment\. To change it: VIGIE_ALERT_ENV/);
}, 60_000);

test.skipIf(!CH)("two apps of one project apply their own, and neither removes the other's", async () => {
  const token = (await run(["token", "--kind", "api", "--name", "CI of both", "--scope", "apply"])).says.match(/va_\w+/)![0];
  const from = async (app: string, code: string, ...args: string[]) => {
    const files = join(folder, `${app}-vigie`);
    mkdirSync(files, { recursive: true });
    writeFileSync(join(files, "shop.ts"), `import { vigie } from "@vigiejs/sdk";\nvigie.entity("order", { label: "Orders" });\n${code}`);
    return run(["apply", files, ...args], { ...terminal, VIGIE_TOKEN: token });
  };
  const api = 'vigie.alert("quiet", { on: "requests", below: 1, over: "1h" });';
  const web = 'vigie.alert("slow", { on: "requests", p95: "duration", above: "2s", over: "15m" });';
  // Applied before anybody thought of a name, the two would take turns.
  await from("api", api);
  expect((await from("web", web)).says).toContain("One is in use and not in these files: applying removes it. When another app defines it, give each app a name: vigie apply --part api");
  await from("api", api);
  expect((await from("api", api, "--part", "api")).says).toMatch(/already says this[^]+What these files define becomes part of api[^]+is live/);
  expect((await from("web", web, "--part", "web")).code).toBe(0);
  expect((await from("api", "", "--part", "api")).says).toMatch(/- alert quiet[^]+is live/);
  expect((await from("web", web)).says).toContain("The apps of this project define their own: api, web. Say which one this is, such as --part api.");
  const now = (await (await fetch(`${base}/api/definitions`, { headers: { authorization: `Bearer ${token}` } })).json()) as { app: { alerts: object; entities: object }; owners: object };
  expect([Object.keys(now.app.alerts), now.owners]).toEqual([["slow"], { "alerts/slow": ["web"], "entities/order": ["api", "web"] }]);
  const gone = await run(["apply", "--forget", "web"], { ...terminal, VIGIE_TOKEN: token });
  expect(gone.says).toMatch(/- alert slow[^]+without web/);

  // Two repositories say their name in their package.json, and nobody has to think of it.
  for (const [app, code] of [["back", api], ["front", web]] as const) {
    mkdirSync(join(folder, app), { recursive: true });
    writeFileSync(join(folder, app, "package.json"), JSON.stringify({ name: `@shop/${app}` }));
    writeFileSync(join(folder, app, "vigie.ts"), `import { vigie } from "@vigiejs/sdk";\n${code}`);
    expect((await run(["apply", join(folder, app, "vigie.ts")], { ...terminal, VIGIE_TOKEN: token })).says).toContain("is live");
  }
  const both = (await (await fetch(`${base}/api/definitions`, { headers: { authorization: `Bearer ${token}` } })).json()) as { owners: object };
  expect(both.owners).toMatchObject({ "alerts/quiet": ["back"], "alerts/slow": ["front"] });
}, 60_000);

test.skipIf(!CH)("on the server, an owner who cannot get in makes a link that works once", async () => {
  const { code, says } = await run(["access", "recover"]);
  expect(code).toBe(0);
  const token = new URL(says.match(/http\S+/)![0]).searchParams.get("reset")!;
  const choose = () => post("/api/auth/reset-password", { token, newPassword: "another-long-password" });
  expect((await choose()).status).toBe(200);
  expect((await choose()).status).toBe(400);
  expect((await patiently(() => post("/api/auth/sign-in/email", { email: "ada@northwind.example", password: "another-long-password" }))).status).toBe(200);

  const invited = await run(["access", "recover", "--email", "noor@northwind.example"]);
  const link = new URL(invited.says.match(/http\S+/)![0]).searchParams.get("invite")!;
  const noor = cookiesOf(await patiently(() => post("/api/auth/sign-up/email", { name: "Noor", email: "noor@northwind.example", password: "a-long-password" }, { "x-vigie-invite": link })));
  expect((await fetch(`${base}/api/audit?format=jsonl`, { headers: { cookie: noor } })).status).toBe(200);
  const log = await (await fetch(`${base}/api/audit?format=jsonl`, { headers: { cookie: noor } })).text();
  expect(log).toContain("Made a link for an owner");
  expect(log).toContain("Someone on the server");
  // With two owners, it asks which one.
  expect((await run(["access", "recover"])).says).toContain("Say who: --email");
}, 60_000);

test.skipIf(!CH)("on the server, Google Workspace is explained, and a mistake in it is said", async () => {
  const google = await run(["access", "google"]);
  expect(google.code).toBe(0);
  expect(google.says).toContain("Internal");
  expect(google.says).toContain(`${base}/api/auth/sso/callback/google`);
  const wrong = await run(["access", "google", "--domain", "northwind.example", "--client-id", "GOCSPX-a-secret"], { ...env, VIGIE_GOOGLE_CLIENT_SECRET: "a-secret" });
  expect(wrong.code).not.toBe(0);
  expect(wrong.says).toContain("ends in .apps.googleusercontent.com");
  expect((await run(["access", "gogle"])).says).toContain("vigie access google");
}, 60_000);

test.skipIf(!CH)("the upgrade of a server of V1 is tried on a copy, and its files stay as they are", async () => {
  for (const file of ["vigie.db", "auth.db"]) copyFileSync(join(import.meta.dir, "../fixtures/v1", file), join(old, file));
  const content = () => ["vigie.db", "auth.db"].map((file) => new Bun.CryptoHasher("sha256").update(readFileSync(join(old, file))).digest("hex"));
  const before = content();
  const { code, says } = await run(["migrate", "--check"], { ...env, VIGIE_DATA_DIR: old });
  expect(says).toMatch(/auth\.db: \d+ steps? to run, all of them passed/);
  expect(says).toMatch(/vigie\.db: \d+ steps? to run, all of them passed/);
  expect(says).toContain("5 accounts, 1 owner");
  expect(says).toContain("ClickHouse is up to date");
  expect(code).toBe(0);
  expect(content()).toEqual(before);

  // One that cannot work says why, before anybody stopped the old version.
  const auth = new Database(join(old, "auth.db"));
  auth.exec("UPDATE user SET role = 'viewer'");
  auth.close();
  const broken = await run(["migrate", "--check"], { ...env, VIGIE_DATA_DIR: old });
  expect(broken.code).toBe(1);
  expect(broken.says).toContain("Nothing was changed");
}, 60_000);
