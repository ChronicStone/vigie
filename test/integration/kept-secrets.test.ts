import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patiently } from "../support/sign-in.ts";
import { freePort, vigie } from "./command.ts";

/** A server starts again with another secret of its own: nothing it kept can be opened, and it runs all the same. */
const CH = process.env.CLICKHOUSE_URL;
const [ui, database, dataDir] = [freePort(), `vigie_ks_${process.pid}`, mkdtempSync(join(tmpdir(), "vigie-ks-"))];
const base = `http://localhost:${ui}`;
const envWith = (secret: string) => ({ ...process.env, VIGIE_MODE: "server", VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(freePort()), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_UPTIME: "off", VIGIE_DEFINITIONS: join(dataDir, "definitions"), CLICKHOUSE_DATABASE: database, BETTER_AUTH_SECRET: secret });
const [before, after] = [envWith("the-secret-of-before-the-secret-of-before"), envWith("another-secret-altogether-another-secret")];
let server: Bun.Subprocess<"ignore", "pipe", "pipe"> | undefined;

afterAll(async () => {
  server?.kill();
  await server?.exited;
  if (CH) await fetch(`${CH}/`, { method: "POST", body: `DROP DATABASE IF EXISTS ${database} SYNC`, headers: { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" } });
  rmSync(dataDir, { recursive: true, force: true });
});

/** One secret of each kind, sealed as the server does. The company asks everyone to come through it. */
const KEEP = `
  const { auth, authDb, migrateAuth } = await import("./server/auth.ts");
  const { migrate } = await import("./server/schema.ts");
  const { sealed } = await import("./server/auth/company.ts");
  const { sealChannel } = await import("./server/lib/seal.ts");
  const { saveApp } = await import("./server/state/github.ts");
  const { db } = await import("./server/state/db.ts");
  const { setRole } = await import("./server/access/grants.ts");
  const { localAccess } = await import("./server/access/can.ts");
  const { hashPassword } = await import("better-auth/crypto");
  await migrate();
  await migrateAuth();
  const by = { name: "Ada", access: localAccess() };
  for (const [id, role] of [["ada", "owner"], ["pia", "viewer"]]) {
    authDb.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES (?1, ?1, ?2, 1, 0, 0, 0)").run(id, id + "@northwind.example");
    authDb.query("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?1, ?1, 'credential', ?1, ?2, 0, 0)").run(id, await hashPassword("a-long-password"));
    setRole(authDb, by, id, { role, on: { project: null, environments: null } });
  }
  authDb.query("INSERT INTO company_sign_in (id, org_id, name, kind, domains, settings, secret, newcomers, enabled, created_at) SELECT 'northwind', id, 'Northwind', 'oidc', '[\\"northwind.example\\"]', ?, ?, '{\\"let\\":\\"none\\"}', 1, 0 FROM org").run(JSON.stringify({ kind: "oidc", issuer: "https://login.northwind.example", clientId: "vigie", endpoints: { authorizationEndpoint: "https://login.northwind.example/authorize", tokenEndpoint: "https://login.northwind.example/token", jwksEndpoint: "https://login.northwind.example/jwks" } }), await sealed("the client secret"));
  authDb.exec("UPDATE org SET policy = json_set(policy, '$.signIn', 'company-only')");
  const add = db.query("INSERT INTO channels (allow_private, id, project_id, kind, name, target, secret, is_default) VALUES (1, ?1, 'default', ?2, ?1, ?3, ?4, 0)");
  add.run("On call", "webhook", sealChannel("https://pager.example/vigie"), sealChannel("what signs it"));
  add.run("T3 Code", "t3", sealChannel("https://t3.example/hook"), sealChannel("whsec_x"));
  saveApp({ app: 1, name: "Vigie Northwind", address: "https://github.example/apps/x", key: "the key" }, "Ada");
  await auth.api.signJWT({ body: { payload: { sub: "ada" } } });
  console.log(authDb.query("SELECT count(*) AS n FROM jwks").get().n);
  process.exit(0);`;

test.skipIf(!CH)("it starts, says once what is off, opens no other door, and lets the owner in from the server", async () => {
  const child = Bun.spawn(["bun", "-e", KEEP], { cwd: join(import.meta.dir, "../.."), env: before, stdout: "pipe", stderr: "inherit" });
  expect((await new Response(child.stdout).text()).trim()).toEndWith("1");
  const doctor = async (env: typeof before) => {
    const ran = Bun.spawn(vigie("doctor"), { env, stdout: "pipe", stderr: "pipe" });
    const said = (await new Response(ran.stdout).text()) + (await new Response(ran.stderr).text());
    return { code: await ran.exited, off: said.split("\n").flatMap((line) => /(The .*|GitHub.*) is off: its secret cannot be read/.exec(line)?.[1] ?? []) };
  };
  const OFF = ["The sign-in with Northwind", "The channel On call", "The agent T3 Code", "GitHub, through Vigie Northwind"];
  expect((await doctor(before)).off).toEqual([]);
  expect(await doctor(after)).toEqual({ code: 1, off: OFF });

  server = Bun.spawn(vigie("start"), { env: after, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const said = [new Response(server.stdout).text(), new Response(server.stderr).text()];
  const up = async () => (await fetch(`http://127.0.0.1:${ui}/health`).catch(() => null))?.ok ?? false;
  for (let i = 0; i < 100 && !(await up()); i++) await Bun.sleep(250);
  expect(await up()).toBe(true);

  const post = (path: string, body: unknown) => patiently(() => fetch(`http://127.0.0.1:${ui}/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) }));
  const passwordIn = async (name: string) => (await post("/sign-in/email", { email: `${name}@northwind.example`, password: "a-long-password" })).status;
  expect(await (await fetch(`http://127.0.0.1:${ui}/api/session`)).json()).toMatchObject({ companies: [], signIn: "company-only" });
  for (const name of ["pia", "ada"]) expect(await passwordIn(name)).toBe(403);
  // What agents sign in with is made again: the key of before signs nothing any more.
  expect(await (await fetch(`http://127.0.0.1:${ui}/api/auth/jwks`)).json()).toMatchObject({ keys: expect.any(Array) });
  using accounts = new Database(join(dataDir, "auth.db"), { readonly: true });
  expect(accounts.query("SELECT 1 FROM company_sign_in WHERE enabled = 1").all()).toHaveLength(1);

  const recovered = Bun.spawn(vigie("access", "recover", "--email", "ada@northwind.example", "--allow-passwords"), { env: after, stdout: "pipe", stderr: "inherit" });
  const token = /reset=([\w-]+)/.exec(await new Response(recovered.stdout).text())![1];
  expect((await post("/reset-password", { token, newPassword: "her-new-long-password" })).status).toBe(200);
  expect((await post("/sign-in/email", { email: "ada@northwind.example", password: "her-new-long-password" })).status).toBe(200);

  server.kill();
  await server.exited;
  const logs = (await Promise.all(said)).join("\n");
  for (const what of OFF) expect(logs.split(`${what} is off: its secret cannot be read`)).toHaveLength(2);
}, 90_000);
