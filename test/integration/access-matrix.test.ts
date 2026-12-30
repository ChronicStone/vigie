import { afterAll, beforeAll, expect, test } from "bun:test";
import { Glob } from "bun";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { can } from "../../server/access/can.ts";
import { isProjectPermission, type Permission } from "../../server/access/permissions.ts";
import { type Access } from "../../server/access/types.ts";
import { RELEASED } from "../../sdk/paths.ts";
import { callServerFunction, keys as builtServerFnKeys } from "../support/server-functions.ts";
import { cookiesOf, patiently } from "../support/sign-in.ts";
import { freePort, vigie } from "./command.ts";

/**
 * Every server function and raw HTTP route checked against every kind of caller on one seeded server.
 * Adding a new server function without `may(...)` or a new raw `route(...)` fails this test.
 */
const CH = process.env.CLICKHOUSE_URL;
const PUBLIC_SERVER_FNS = new Set(["statusPageFn", "sharedPageFn"]);

type DeclaredFn = { name: string; method: "GET" | "POST"; permission: Permission | null };
type RawRoute = { method: "GET" | "POST"; path: string; query?: string; body?: unknown; permission: Permission | "deploy-or-read" | "github-new" };

const RAW_ROUTES: readonly RawRoute[] = [
  { method: "POST", path: "/api/ai/chat", body: { threadId: "t", messages: [] }, permission: "ask:use" },
  { method: "GET", path: "/api/arrived", permission: "telemetry:read" },
  { method: "GET", path: "/api/github/new", permission: "github-new" },
  { method: "GET", path: "/api/github/created", permission: "telemetry:read" },
  { method: "GET", path: "/api/github/installed", permission: "telemetry:read" },
  { method: "POST", path: "/api/markers", body: { title: "Release", kind: "migration" }, permission: "releases:write" },
  { method: "POST", path: "/api/markers/end", body: { id: "none" }, permission: "releases:write" },
  { method: "GET", path: "/api/heard", query: "?service=api", permission: "telemetry:read" },
  { method: "GET", path: "/api/live", query: "?env=PRD", permission: "telemetry:read" },
  { method: "POST", path: "/api/disconnect", body: {}, permission: "telemetry:read" },
  { method: "POST", path: "/api/source-maps", query: "?id=11111111-1111-4111-8111-111111111111", body: { version: 3, sources: ["a.ts"], names: [], mappings: "" }, permission: "releases:write" },
  { method: "POST", path: "/api/deployments", body: { service: "api", version: "1.0.0", environment: "PRD" }, permission: "releases:write" },
  { method: "GET", path: "/api/audit", query: "?format=jsonl", permission: "audit:read" },
  { method: "GET", path: "/api/snapshots", permission: "telemetry:read" },
  { method: "POST", path: "/api/snapshots", body: {}, permission: "telemetry:read" },
  { method: "POST", path: "/api/snapshots/end", body: { id: "none" }, permission: "telemetry:read" },
  { method: "GET", path: "/api/metrics/catalog", query: "?env=PRD", permission: "telemetry:read" },
  { method: "POST", path: "/api/metrics/words", query: "?env=STG", body: { key: "route:GET /x", label: "Renamed" }, permission: "project:manage" },
  { method: "GET", path: "/api/definitions", permission: "telemetry:read" },
  { method: "GET", path: "/api/definitions/export", permission: "telemetry:read" },
  { method: "GET", path: "/api/definitions/seen", permission: "telemetry:read" },
  { method: "GET", path: "/api/definitions/component", query: "?name=none", permission: "telemetry:read" },
  { method: "POST", path: "/api/definitions/plan", body: { app: {}, places: {} }, permission: "deploy-or-read" },
  { method: "POST", path: "/api/definitions/apply", body: { app: {}, places: {} }, permission: "deploy-or-read" },
  { method: "POST", path: "/api/definitions/forget", body: { part: "none" }, permission: "telemetry:read" },
  { method: "POST", path: "/api/definitions/restore", body: { version: 999 }, permission: "telemetry:read" },
  { method: "POST", path: "/api/definitions/pushed", body: { files: { "a.ts": "1" }, commit: "abc" }, permission: "releases:write" },
];

async function scanServerFns(): Promise<DeclaredFn[]> {
  const found: DeclaredFn[] = [];
  for await (const file of new Glob("web/src/fns/*.ts").scan()) {
    const text = await Bun.file(file).text();
    const parts = text.split(/(?=export const \w+ = createServerFn\()/);
    for (const part of parts.slice(1)) {
      const name = /^export const (\w+) = createServerFn\(/.exec(part)?.[1];
      if (!name) continue;
      const method = /createServerFn\(\{\s*method:\s*"POST"/.test(part) ? "POST" : "GET";
      const permission = (/\.middleware\(\[may\("([^"]+)"\)\]\)/.exec(part)?.[1] ?? null) as Permission | null;
      found.push({ name, method, permission });
    }
  }
  return found.toSorted((a, b) => a.name.localeCompare(b.name));
}

async function scanRawRoutes(): Promise<string[]> {
  const found: string[] = [];
  for await (const file of new Glob("server/**/*.ts").scan()) {
    const text = await Bun.file(file).text();
    // Those that a relay passes on have their address in one place, which both read.
    for (const [, method, path, shared] of text.matchAll(/^route\("(GET|POST)",\s*(?:"([^"]+)"|RELEASED\.(\w+))/gm)) found.push(`${method} ${path ?? RELEASED[shared as keyof typeof RELEASED]}`);
  }
  return found.toSorted();
}

test("every server function names a right (except the two public pages) and every raw route is in the table", async () => {
  const declared = await scanServerFns();
  expect(declared.length).toBeGreaterThan(200);
  const unguarded = declared.filter(({ permission }) => permission === null).map(({ name }) => name).toSorted();
  expect(unguarded).toEqual([...PUBLIC_SERVER_FNS].toSorted());

  if (existsSync("dist/server/assets")) {
    const built = await builtServerFnKeys();
    expect([...built.keys()].toSorted()).toEqual(declared.map(({ name }) => name).toSorted());
  }

  const raw = await scanRawRoutes();
  expect(raw).toEqual(RAW_ROUTES.map(({ method, path }) => `${method} ${path}`).toSorted());
});

// ── Live access matrix against one seeded server ─────────────────────────────────────────────────────────────────────

const ui = freePort();
const base = `http://127.0.0.1:${ui}`;
const database = `vigie_access_matrix_${process.pid}`;
const dataDir = mkdtempSync(join(tmpdir(), "vigie-access-matrix-"));
const env = {
  ...process.env,
  VIGIE_MODE: "server",
  VIGIE_UPTIME: "off",
  VIGIE_APP_NAME: "Northwind",
  BETTER_AUTH_SECRET: "a-test-secret-a-test-secret-a-test",
  CLICKHOUSE_DATABASE: database,
  VIGIE_DATA_DIR: dataDir,
  VIGIE_UI_PORT: String(ui),
  VIGIE_INGEST_PORT: String(freePort()),
  VIGIE_HOST: "127.0.0.1",
  VIGIE_TRUSTED_PROXIES: "127.0.0.1",
  VIGIE_PUBLIC_URL: base,
  VIGIE_DEFINITIONS: join(process.cwd(), "test/fixtures/definitions"),
};
let server: ReturnType<typeof Bun.spawn> | undefined;

type Caller = {
  name: string;
  headers: Record<string, string>;
  kind: "nobody" | "person" | "turnedOff" | "past2FA" | "ingest" | "browser" | "api" | "mcp" | "deploy" | "archivedApi";
  access?: Access;
  /** Default project targeted by the matrix sweep (`default`), unless this caller belongs only elsewhere. */
  projectHeader?: string;
};

const callers: Record<string, Caller> = {};
let archivedShareToken = "";
let anyoneShareToken = "";
let teamShareToken = "";

const PASSWORD = "a-long-password";
let signUpSeq = 1;
const signUp = async (name: string, headers: Record<string, string>) =>
  cookiesOf(await patiently(() => fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { "content-type": "application/json", origin: base, "x-forwarded-for": `10.0.0.${signUpSeq++}`, ...headers }, body: JSON.stringify({ name, email: `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}@northwind.example`, password: PASSWORD }) })));

const isAuthRefusal = (refused: string) => /^(401|403|404)\|/.test(refused) || /Sign in first|Turn on two-factor|You may not|Only an owner|Nobody has given|does not exist|cannot /i.test(refused);

async function runBatched<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(work))));
  return out;
}

beforeAll(async () => {
  if (!CH || !existsSync("dist/server/assets")) return;
  server = Bun.spawn(vigie("start"), { env, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 60 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await Bun.sleep(500);

  const ownerCookie = await signUp("Ada Owner", { "x-vigie-setup-code": readFileSync(join(dataDir, "setup-code"), "utf8").trim() });
  const asOwner = (name: string, data?: unknown, method: "GET" | "POST" = "POST", headers: Record<string, string> = {}) =>
    callServerFunction(base, name, { data, method, headers: { cookie: ownerCookie, ...headers } });

  // Two active projects (default + proj2) and one archived project (gamma), each with PRD and STG.
  await asOwner("addEnvironmentFn", { project: "default", key: "STG", label: "Staging", protected: false });
  const proj2Made = await asOwner("addProjectFn", { name: "Second App", slug: "proj2" });
  expect("answer" in proj2Made).toBe(true);
  const proj2Id = (proj2Made as { answer: { id: string } }).answer.id;
  const gammaMade = await asOwner("addProjectFn", { name: "Gamma Old", slug: "gamma" });
  expect("answer" in gammaMade).toBe(true);
  const gammaId = (gammaMade as { answer: { id: string } }).answer.id;
  await asOwner("setStatusPageFn", { public: true }, "POST", { "x-vigie-project": gammaId });

  // Single-right custom roles.
  const roleIds: Record<string, string> = {};
  for (const [key, level, name, permissions] of [
    ["people", "org", "Only People", ["people:manage"]],
    ["alerts", "project", "Only Alerts", ["alerts:write"]],
    ["projManage", "project", "Only ProjManage", ["project:manage"]],
    ["keys", "project", "Only Keys", ["keys:manage"]],
  ] as const) {
    const made = await asOwner("createRoleFn", { level, name, says: "", permissions });
    expect("answer" in made).toBe(true);
    roleIds[key] = (made as { answer: { id: string } }).answer.id;
  }

  const invite = async (name: string, reach: { role: string; project: string | null; environments: string[] | null }) => {
    const email = `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}@northwind.example`;
    const res = await asOwner("invitePersonFn", { email, reach });
    expect("answer" in res).toBe(true);
    const token = new URL((res as { answer: { url: string } }).answer.url).searchParams.get("invite")!;
    return signUp(name, { "x-vigie-invite": token });
  };

  callers.nobody = { name: "nobody", headers: {}, kind: "nobody" };
  callers.owner = { name: "owner", headers: { cookie: ownerCookie }, kind: "person" };

  for (const role of ["admin", "auditor", "maintainer", "responder", "support", "viewer"] as const) {
    const cookie = await invite(`Role ${role}`, { role, project: role === "admin" || role === "auditor" ? null : "default", environments: null });
    callers[role] = { name: role, headers: { cookie }, kind: "person" };
  }
  for (const [key, level] of [["people", "org"], ["alerts", "project"], ["projManage", "project"], ["keys", "project"]] as const) {
    const cookie = await invite(`One ${key}`, { role: roleIds[key]!, project: level === "org" ? null : "default", environments: null });
    callers[`oneRight:${key}`] = { name: `oneRight:${key}`, headers: { cookie }, kind: "person" };
  }

  callers.otherProject = { name: "otherProject", headers: { cookie: await invite("Other Proj", { role: "maintainer", project: proj2Id, environments: null }) }, kind: "person" };
  callers.stgResponder = { name: "stgResponder", headers: { cookie: await invite("Stg Rsp", { role: "responder", project: "default", environments: ["STG"] }) }, kind: "person" };
  callers.stgViewer = { name: "stgViewer", headers: { cookie: await invite("Stg Vwr", { role: "viewer", project: "default", environments: ["STG"] }) }, kind: "person" };
  callers.stgMaintainer = { name: "stgMaintainer", headers: { cookie: await invite("Stg Mnt", { role: "maintainer", project: "default", environments: ["STG"] }) }, kind: "person" };

  const dualCookie = await invite("Dual User", { role: "viewer", project: "default", environments: null });
  callers.dualProject = { name: "dualProject", headers: { cookie: dualCookie }, kind: "person" };

  const turnedOffCookie = await invite("Off Viewer", { role: "viewer", project: "default", environments: null });
  const past2FACookie = await invite("Late TwoFA", { role: "viewer", project: "default", environments: null });
  callers.turnedOff = { name: "turnedOff", headers: { cookie: turnedOffCookie }, kind: "turnedOff" };
  callers.past2FA = { name: "past2FA", headers: { cookie: past2FACookie }, kind: "past2FA" };

  // Tokens of every kind + one for gamma before archiving gamma.
  const makeToken = async (input: object) => {
    const res = await asOwner("addTokenFn", input);
    expect("answer" in res).toBe(true);
    return (res as { answer: { secret: string } }).answer.secret;
  };
  const auth = (secret: string) => ({ authorization: `Bearer ${secret}` });
  callers.ingest = { name: "tok:ingest(vk_)", headers: auth(await makeToken({ kind: "ingest", name: "ing", scope: "read", project: "default" })), kind: "ingest" };
  callers.browser = { name: "tok:browser(vb_)", headers: auth(await makeToken({ kind: "browser", name: "brw", scope: "read", project: "default", sites: ["https://shop.example"] })), kind: "browser" };
  callers.apiRead = { name: "tok:api-read(va_)", headers: auth(await makeToken({ kind: "api", name: "ar", scope: "read", project: "default" })), kind: "api" };
  callers.apiWrite = { name: "tok:api-write(va_)", headers: auth(await makeToken({ kind: "api", name: "aw", scope: "write", project: "default" })), kind: "api" };
  callers.apiApply = { name: "tok:api-apply(va_)", headers: auth(await makeToken({ kind: "api", name: "aa", scope: "apply", project: "default" })), kind: "api" };
  callers.mcpRead = { name: "tok:mcp-read(vm_)", headers: auth(await makeToken({ kind: "mcp", name: "mr", scope: "read", project: "default" })), kind: "mcp" };
  callers.mcpWrite = { name: "tok:mcp-write(vm_)", headers: auth(await makeToken({ kind: "mcp", name: "mw", scope: "write", project: "default" })), kind: "mcp" };
  callers.deploy = { name: "tok:deploy(vd_)", headers: auth(await makeToken({ kind: "deploy", name: "dep", scope: "apply", project: "default" })), kind: "deploy" };
  callers.archivedApi = { name: "tok:archived(va_)", headers: auth(await makeToken({ kind: "api", name: "gam", scope: "read", project: gammaId })), kind: "archivedApi" };

  // Seed dualProject's second grant, disable turnedOff, put past2FA past deadline, and save shared copies (on default & gamma) before archiving gamma.
  const seed = `
    import { authDb } from "./server/state/auth-db.ts";
    import { db } from "./server/state/db.ts";
    import { addGrant, accessOfPerson } from "./server/access/store.ts";
    import { saveSnapshot } from "./server/state/snapshots.ts";
    import { linkOf } from "./server/api/snapshots.ts";
    const idOf = (name: string) => authDb.query<{ id: string }, [string]>('SELECT id FROM "user" WHERE name = ?').get(name)!.id;
    addGrant(authDb, { to: { user: idOf("Dual User") }, role: "responder", on: { project: ${JSON.stringify(proj2Id)}, environments: null }, source: "manual" });
    authDb.query("UPDATE member SET disabled_at = ? WHERE user_id = ?").run(Date.now() - 1000, idOf("Off Viewer"));
    // Put Late TwoFA past their 2FA deadline via policy + old createdAt on member.
    authDb.query("UPDATE org SET policy = json_patch(policy, ?)").run(JSON.stringify({ twoFactor: "everyone", twoFactorGraceDays: 0 }));
    // Keep every other test user unaffected by marking their twoFactorEnabled = 1 in SQLite.
    authDb.query('UPDATE "user" SET twoFactorEnabled = 1 WHERE id != ?').run(idOf("Late TwoFA"));
    const now = Date.now();
    const ownerId = idOf("Ada Owner");
    await saveSnapshot({ id: "mxanyone1234", project_id: "default", environment: "PRD", kind: "trace", title: "Public trace", query: JSON.stringify({ kind: "trace", id: "t1" }), from_at: now - 1000, to_at: now, audience: "anyone", shows_people: 0, owner: ownerId, created_by: "Ada Owner", created_at: now, expires_at: now + 86_400_000 }, JSON.stringify({ spans: [] }));
    await saveSnapshot({ id: "mxteam123456", project_id: "default", environment: "PRD", kind: "trace", title: "Team trace", query: JSON.stringify({ kind: "trace", id: "t1" }), from_at: now - 1000, to_at: now, audience: "team", shows_people: 0, owner: ownerId, created_by: "Ada Owner", created_at: now, expires_at: now + 86_400_000 }, JSON.stringify({ spans: [] }));
    await saveSnapshot({ id: "mxgamma12345", project_id: ${JSON.stringify(gammaId)}, environment: "PRD", kind: "trace", title: "Gamma trace", query: JSON.stringify({ kind: "trace", id: "t1" }), from_at: now - 1000, to_at: now, audience: "anyone", shows_people: 0, owner: ownerId, created_by: "Ada Owner", created_at: now, expires_at: now + 86_400_000 }, JSON.stringify({ spans: [] }));
    const accessMap: Record<string, unknown> = {};
    for (const name of ["Ada Owner", "Role admin", "Role auditor", "Role maintainer", "Role responder", "Role support", "Role viewer", "One people", "One alerts", "One projManage", "One keys", "Other Proj", "Stg Rsp", "Stg Vwr", "Stg Mnt"]) {
      const a = accessOfPerson(authDb, idOf(name));
      accessMap[name] = { principal: a.principal, allowances: a.allowances.map((x) => ({ project: x.project, environments: x.environments && [...x.environments], permissions: [...x.permissions] })) };
    }
    console.log(JSON.stringify({
      anyone: linkOf("mxanyone1234").split("/shared/")[1],
      team: linkOf("mxteam123456").split("/shared/")[1],
      gamma: linkOf("mxgamma12345").split("/shared/")[1],
      accessMap,
    }));
  `;
  const seeded = Bun.spawnSync(["bun", "-e", seed], { env, stderr: "pipe" });
  if (seeded.exitCode !== 0) throw new Error(seeded.stderr.toString());
  const parsed = JSON.parse(seeded.stdout.toString().trim().split("\n").at(-1)!) as {
    anyone: string;
    team: string;
    gamma: string;
    accessMap: Record<string, { principal: Access["principal"]; allowances: { project: string | null; environments: string[] | null; permissions: Permission[] }[] }>;
  };
  anyoneShareToken = parsed.anyone;
  teamShareToken = parsed.team;
  archivedShareToken = parsed.gamma;

  const revive = (name: string): Access => {
    const raw = parsed.accessMap[name]!;
    return { principal: raw.principal, allowances: raw.allowances.map((a) => ({ project: a.project, environments: a.environments ? new Set(a.environments) : null, permissions: new Set(a.permissions) })) };
  };
  const mapNames: Record<string, string> = {
    owner: "Ada Owner", admin: "Role admin", auditor: "Role auditor", maintainer: "Role maintainer", responder: "Role responder",
    support: "Role support", viewer: "Role viewer", "oneRight:people": "One people", "oneRight:alerts": "One alerts",
    "oneRight:projManage": "One projManage", "oneRight:keys": "One keys", otherProject: "Other Proj",
    stgResponder: "Stg Rsp", stgViewer: "Stg Vwr", stgMaintainer: "Stg Mnt",
  };
  for (const [key, personName] of Object.entries(mapNames)) callers[key]!.access = revive(personName);

  // Archive gamma after creating its public status page, shared link, and API token.
  await asOwner("setProjectArchivedFn", { id: gammaId, archived: true });
}, 90_000);

afterAll(async () => {
  if (server) {
    server.kill();
    await server.exited;
  }
  if (CH) {
    await fetch(`${CH}/`, {
      method: "POST",
      headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" },
      body: `DROP DATABASE IF EXISTS ${database} SYNC`,
    }).catch(() => {});
  }
  rmSync(dataDir, { recursive: true, force: true });
});

test.skipIf(!CH || !existsSync("dist/server/assets"))("all 276 built server functions enforce rights for every caller and refuse all tokens", async () => {
  const fns = await scanServerFns();
  const gated = fns.filter(({ permission }) => permission !== null);
  const anomalies: string[] = [];

  // Callers that must be refused on EVERY gated server function (nobody, turnedOff, past2FA, and every token kind).
  const blockedCallers = [
    callers.nobody!, callers.turnedOff!, callers.past2FA!,
    callers.ingest!, callers.browser!, callers.apiRead!, callers.apiWrite!, callers.apiApply!,
    callers.mcpRead!, callers.mcpWrite!, callers.deploy!, callers.archivedApi!,
  ];
  for (const caller of blockedCallers) {
    await runBatched(gated, 24, async (fn) => {
      const res = await callServerFunction(base, fn.name, { method: fn.method, data: fn.method === "POST" ? {} : undefined, headers: caller.headers });
      const expected = caller.kind === "past2FA" ? /Turn on two-factor/ : caller.kind === "turnedOff" ? /Sign in first|Nobody has given you access/ : /Sign in first/;
      if (!("refused" in res) || !expected.test(res.refused)) anomalies.push(`${caller.name} -> ${fn.name}: ${JSON.stringify(res).slice(0, 120)}`);
    });
  }

  // Signed-in role callers against `default` project: any function requiring a permission they lack MUST be refused.
  const roleCallers = [
    callers.admin!, callers.auditor!, callers.maintainer!, callers.responder!, callers.support!, callers.viewer!,
    callers["oneRight:people"]!, callers["oneRight:alerts"]!, callers["oneRight:projManage"]!, callers["oneRight:keys"]!,
    callers.otherProject!, callers.stgViewer!, callers.stgResponder!,
  ];
  for (const caller of roleCallers) {
    const access = caller.access!;
    const forbidden = gated.filter(({ permission }) => {
      const perm = permission!;
      if (!isProjectPermission(perm)) return !can(access, perm);
      // Caller lacks the permission on `default` (in every environment of `default`).
      return !can(access, perm, { project: "default", environment: "PRD" }) && !can(access, perm, { project: "default", environment: "STG" });
    });
    await runBatched(forbidden, 24, async (fn) => {
      const res = await callServerFunction(base, fn.name, {
        method: fn.method,
        data: fn.method === "POST" ? {} : undefined,
        headers: { ...caller.headers, "x-vigie-project": "default" },
      });
      if (!("refused" in res) || !isAuthRefusal(res.refused)) anomalies.push(`${caller.name} (lacks ${fn.permission}) -> ${fn.name}: ${JSON.stringify(res).slice(0, 120)}`);
    });
  }

  expect(anomalies).toEqual([]);
}, 120_000);

test.skipIf(!CH || !existsSync("dist/server/assets"))("all raw HTTP routes, /api/session, and /mcp enforce token doors and rights", async () => {
  const hit = async (route: RawRoute, caller: Caller, { withProject = true }: { withProject?: boolean } = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetch(`${base}${route.path}${route.query ?? ""}`, {
        method: route.method,
        redirect: "manual",
        signal: controller.signal,
        headers: { origin: base, ...(withProject && { "x-vigie-project": "default" }), ...(route.body !== undefined && { "content-type": "application/json" }), ...caller.headers },
        ...(route.body !== undefined && { body: JSON.stringify(route.body) }),
      });
      return response.status;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };

  // Callers refused on EVERY raw /api/* route (401 or 403 or 404).
  for (const caller of [callers.nobody!, callers.turnedOff!, callers.past2FA!, callers.ingest!, callers.browser!, callers.mcpRead!, callers.mcpWrite!, callers.archivedApi!, callers.otherProject!]) {
    const statuses = await runBatched(RAW_ROUTES, 10, async (r) => ({ route: `${r.method} ${r.path}`, status: await hit(r, caller) }));
    const bad = statuses.filter(({ status }) => ![401, 403, 404].includes(status));
    expect([caller.name, bad]).toEqual([caller.name, []]);
  }

  // Deploy token (vd_) reaches its CI routes, never telemetry reads or /mcp or /api/session.
  expect(await hit({ method: "POST", path: "/api/deployments", body: { service: "api", version: "1.0.0", environment: "PRD" }, permission: "releases:write" }, callers.deploy!, { withProject: false })).toBe(200);
  expect(await hit({ method: "POST", path: "/api/markers", body: { title: "Deploy", kind: "migration" }, permission: "releases:write" }, callers.deploy!, { withProject: false })).toBe(200);
  expect(await hit({ method: "GET", path: "/api/definitions", permission: "telemetry:read" }, callers.deploy!, { withProject: false })).toBe(403);
  expect(await hit({ method: "GET", path: "/api/snapshots", permission: "telemetry:read" }, callers.deploy!, { withProject: false })).toBe(403);

  // API read token (va_) reaches /api/* and /mcp.
  expect(await hit({ method: "GET", path: "/api/snapshots", permission: "telemetry:read" }, callers.apiRead!)).toBe(200);

  // Someone of one environment cannot change what the whole project reads. A CI limited to one still stores its maps and says what it pushed: neither names an environment.
  expect(await hit({ method: "POST", path: "/api/definitions/pushed", body: { files: { "a.ts": "1" }, commit: "abc" }, permission: "releases:write" }, callers.stgMaintainer!)).toBe(200);
  expect(await hit({ method: "POST", path: "/api/source-maps", query: "?id=11111111-1111-4111-8111-111111111111", body: { version: 3, sources: ["a.ts"], names: [], mappings: "" }, permission: "releases:write" }, callers.stgMaintainer!)).toBe(200);
  expect(await hit({ method: "POST", path: "/api/metrics/words", query: "?env=STG", body: { key: "route:GET /x", label: "Renamed" }, permission: "project:manage" }, callers.stgMaintainer!)).toBe(403);

  // /api/session: no token ever appears as an actor, and past2FA receives no projects.
  for (const caller of [callers.ingest!, callers.browser!, callers.apiRead!, callers.mcpRead!, callers.deploy!, callers.archivedApi!]) {
    const body = (await (await fetch(`${base}/api/session`, { headers: caller.headers })).json()) as { actor: unknown };
    expect([caller.name, body.actor]).toEqual([caller.name, null]);
  }
  const lateSession = (await (await fetch(`${base}/api/session`, { headers: callers.past2FA!.headers })).json()) as { actor: unknown; twoFactorBy: number | null; projects: unknown[] };
  expect(lateSession.twoFactorBy).toBeNumber();
  expect(lateSession.projects).toEqual([]);

  // /mcp: accepts vm_ and va_, refuses vk_, vb_, vd_, archived va_, and past2FA.
  const mcp = (caller: Caller) =>
    fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, ...caller.headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }).then((r) => r.status);
  expect(await mcp(callers.mcpRead!)).toBe(200);
  expect(await mcp(callers.apiRead!)).toBe(200);
  for (const caller of [callers.nobody!, callers.ingest!, callers.browser!, callers.deploy!, callers.archivedApi!, callers.past2FA!]) expect([caller.name, await mcp(caller)]).toEqual([caller.name, 401]);
}, 60_000);

test.skipIf(!CH || !existsSync("dist/server/assets"))("archived projects, shared caches, two-factor deadline, installer links, and active-project sharing", async () => {
  // 1. Archived project: status page and shared link answer as gone.
  expect(await callServerFunction(base, "statusPageFn", { data: { project: "gamma" } })).toEqual({ refused: expect.stringContaining("private") });
  expect(await callServerFunction(base, "statusPageFn", { data: { project: "gamma" }, headers: callers.owner!.headers })).toEqual({ refused: expect.stringContaining("private") });
  expect(await callServerFunction(base, "sharedPageFn", { data: { token: archivedShareToken } })).toEqual({ refused: expect.stringContaining("has ended") });

  // 2. Late two-factor treated as signed out on statusPageFn and sharedPageFn.
  expect(await callServerFunction(base, "statusPageFn", { data: { project: "default" }, headers: callers.past2FA!.headers })).toEqual({ refused: expect.stringContaining("private") });
  expect(await callServerFunction(base, "sharedPageFn", { data: { token: teamShareToken }, headers: callers.past2FA!.headers })).toEqual({ refused: expect.stringContaining("Sign in to open this") });
  const anyoneRes = await callServerFunction(base, "sharedPageFn", { data: { token: anyoneShareToken }, headers: callers.past2FA!.headers });
  expect(anyoneRes).toMatchObject({ answer: { live: null } });

  // 3. Shared caches (sloCache / objectives.kept): warming PRD as owner leaks nothing to STG-only viewer.
  const isObjective = ({ id }: { id: string }) => id.startsWith("budget:") || id.startsWith("rule:");
  const ownerAlerts = await callServerFunction(base, "alertListFn", { headers: callers.owner!.headers });
  expect("answer" in ownerAlerts).toBe(true);
  expect((ownerAlerts as { answer: { id: string }[] }).answer.filter(isObjective).length).toBeGreaterThan(0);
  const stgAlerts = await callServerFunction(base, "alertListFn", { headers: callers.stgViewer!.headers });
  expect("answer" in stgAlerts).toBe(true);
  expect((stgAlerts as { answer: { id: string }[] }).answer.filter(isObjective)).toEqual([]);

  // 4. Cross-project installer link approval refused; link stays pending for default owner.
  const started = (await (await fetch(`${base}/api/link`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ service: "shop-api" }) })).json()) as { code: string };
  expect(await callServerFunction(base, "pendingLinkFn", { data: { code: started.code }, headers: callers.otherProject!.headers })).toEqual({ refused: expect.stringContaining("does not exist") });
  expect(await callServerFunction(base, "decideLinkFn", { method: "POST", data: { code: started.code, allow: false }, headers: callers.otherProject!.headers })).toEqual({ refused: expect.stringContaining("does not exist") });
  expect(await callServerFunction(base, "pendingLinkFn", { data: { code: started.code }, headers: callers.owner!.headers })).toMatchObject({ answer: { request: { service: "shop-api" } } });

  // 5. Multi-project user calling sharingFn gets the active project's sharing rights.
  expect(await callServerFunction(base, "sharingFn", { data: { env: "PRD" }, headers: { ...callers.dualProject!.headers, "x-vigie-project": "proj2" } })).toMatchObject({ answer: { on: true, anyone: true, people: true } });
}, 60_000);
