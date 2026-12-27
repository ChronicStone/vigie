/**
 * Writes the V1 databases next to this file, with V1's own code: sign-up, invitations, two-factor, the app's
 * OIDC sign-in, tokens and settings all go through the server or the functions its screens call.
 *
 *   git archive faf85ad | tar -x -C /tmp/v1 && ln -s "$PWD/node_modules" /tmp/v1/node_modules
 *   CLICKHOUSE_URL=… CLICKHOUSE_DATABASE=v1_made bun test/fixtures/v1/make.ts /tmp/v1
 *
 * The ClickHouse database is left in place, for the upgrade test.
 */
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cookiesOf, signInWithApp, startIdp, totp } from "../../support/sign-in.ts";
import { PASSWORD, V1_ENV } from "./about.ts";

const v1 = process.argv[2];
if (!v1) throw new Error("Give the folder of a V1 checkout.");
const dataDir = mkdtempSync(join(tmpdir(), "vigie-v1-"));
const base = "http://127.0.0.1:25310";

const idp = startIdp({ sub: "person-1", email: "olive@northwind.example", name: "Olive App" });
const env = { ...process.env, ...V1_ENV, VIGIE_DATA_DIR: dataDir, VIGIE_UI_PORT: "25310", VIGIE_INGEST_PORT: "25318", VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: join(v1, "definitions"), VIGIE_OIDC_ISSUER: idp.issuer, VIGIE_OIDC_CLIENT_ID: "vigie", VIGIE_OIDC_CLIENT_SECRET: "client-secret" };

/** Runs in V1's process, on V1's modules. The last line it prints is its answer. */
async function inV1<T>(body: string): Promise<T> {
  const child = Bun.spawn(["bun", "-e", `const answer = await (async () => { ${body} })(); console.log(JSON.stringify(answer ?? null)); process.exit(0);`], { cwd: v1, env, stdout: "pipe", stderr: "inherit" });
  return JSON.parse((await new Response(child.stdout).text()).trim().split("\n").at(-1)!);
}

async function post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const response = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base, ...headers }, body: JSON.stringify(body) });
  if (response.status !== 429) return response;
  await Bun.sleep(3_000);
  return post(path, body, headers);
}
async function must(label: string, response: Response) {
  if (!response.ok) throw new Error(`${label}: ${response.status} ${await response.text()}`);
  return response;
}

const server = Bun.spawn(["bun", "cli/vigie.ts", "start"], { cwd: v1, env, stdout: "ignore", stderr: "inherit" });
try {
  for (let i = 0; i < 60 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await Bun.sleep(500);

  const setup = (await Bun.file(join(dataDir, "setup-code")).text()).trim();
  const owner = await must("owner", await post("/api/auth/sign-up/email", { name: "Ada Owner", email: "ada@northwind.example", password: PASSWORD }, { "x-vigie-setup-code": setup }));
  const signedUp = cookiesOf(owner);

  const invites = await inV1<Record<string, string>>(`
    const { inviteMember } = await import("./server/api/settings.ts");
    const actor = { id: "x", name: "Ada Owner", role: "owner", through: "app" };
    const link = (email, role) => new URL(inviteMember({ email, role }, actor).url).searchParams.get("invite");
    return { admin: link("mina@northwind.example", "admin"), operator: link("omar@northwind.example", "operator"), viewer: link("vera@northwind.example", "viewer"), pending: link("later@northwind.example", "operator") };`);
  for (const [name, email, role] of [["Mina Admin", "mina@northwind.example", "admin"], ["Omar Operator", "omar@northwind.example", "operator"], ["Vera Viewer", "vera@northwind.example", "viewer"]] as const)
    await must(role, await post("/api/auth/sign-up/email", { name, email, password: PASSWORD }, { "x-vigie-invite": invites[role]! }));

  const enabled = (await (await must("two-factor", await post("/api/auth/two-factor/enable", { password: PASSWORD }, { cookie: signedUp }))).json()) as { totpURI: string };
  // Turning it on replaces the session.
  const session = cookiesOf(await must("code", await post("/api/auth/two-factor/verify-totp", { code: totp(new URL(enabled.totpURI).searchParams.get("secret")!) }, { cookie: signedUp })));

  await signInWithApp(base);

  const tokens = await inV1<Record<string, string>>(`
    const { addToken, dropToken, addChannel } = await import("./server/api/settings.ts");
    const { saveDashboard } = await import("./server/api/dashboards.ts");
    const actor = { id: "x", name: "Mina Admin", role: "admin", through: "app" };
    const make = (kind, name, scope, environment) => addToken({ kind, name, scope, environment }, actor);
    const old = make("api", "Old script", "write");
    dropToken(old.id, actor);
    addChannel({ kind: "slack", name: "on-call", target: "https://hooks.example/one" }, actor);
    saveDashboard({ title: "Checkout", widgets: [] }, actor);
    return { ingest: make("ingest", "shop-api", "read").secret, ingestStaging: make("ingest", "shop-api staging", "read", "STG").secret, reader: make("mcp", "Assistant", "read").secret, writer: make("mcp", "Triage bot", "write", "PRD").secret, deploy: make("deploy", "CI", "read").secret, revoked: old.secret };`);
  await must("release", await post("/api/deployments", { service: "acme-api", version: "2.4.0", environment: "PRD" }, { authorization: `Bearer ${tokens.deploy}` }));

  for (const [environment, key, hours] of [["PRD", tokens.ingest!, "6"], ["QA", tokens.ingest!, "1"], ["STG", tokens.ingestStaging!, "1"]] as const) {
    const seeded = Bun.spawnSync(["bun", "cli/vigie.ts", "seed", "--target", "http://127.0.0.1:25318", "--key", key, "--env", environment, "--hours", hours, "--rate", "6"], { cwd: v1, env });
    if (seeded.exitCode !== 0) throw new Error(`seed ${environment}: ${seeded.stderr}`);
  }
  await Bun.sleep(3_000);
  await Bun.write(join(import.meta.dir, "secrets.json"), `${JSON.stringify({ session, twoFactor: new URL(enabled.totpURI).searchParams.get("secret"), tokens }, null, 2)}\n`);
} finally {
  server.kill("SIGTERM");
  await server.exited;
  idp.stop();
}

for (const name of ["vigie.db", "auth.db"]) {
  const target = join(import.meta.dir, name);
  rmSync(target, { force: true });
  const source = new Database(join(dataDir, name));
  source.exec(`VACUUM INTO '${target}'`);
  source.close();
}
rmSync(dataDir, { recursive: true });
