import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { can, personAccess } from "../../server/access/can.ts";
import { APPLIES } from "../../server/access/roles.ts";
import { type Permission } from "../../server/access/permissions.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { type Comer } from "../../server/state/audit.ts";
import { decideLink, keyCalls, pendingLink, remindOfTokens } from "../../server/api/keys.ts";
import { startLink } from "../../server/state/links.ts";
import { keysPage } from "../../server/api/keys-page.ts";
import { saveDashboard } from "../../server/api/dashboards.ts";
import { muteLike } from "../../server/api/reliability.ts";
import { actorOf } from "../../server/auth.ts";
import { config } from "../../server/config.ts";
import { originOf } from "../../server/ingest/key.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { fingerprintOf, noteIssues } from "../../server/state/issues.ts";
import { declareRelease } from "../../server/state/releases.ts";
import { forProject } from "../../server/state/projects.ts";
import { createToken, listTokens, revokeToken, rotateToken, type TokenScope, tokenOf } from "../../server/state/tokens.ts";
import { addProject, owner, startAccounts } from "../support/new-server.ts";

const production = { project: DEFAULT_PROJECT, environment: "PRD" };
const staging = { project: DEFAULT_PROJECT, environment: "STG" };
let warehouse: string;
beforeAll(async () => {
  await startAccounts();
  warehouse = addProject("warehouse");
});
const holderOf = (secret: string): Comer => ({ ...tokenOf(secret)!, through: "api" });

describe("a new token", () => {
  test("has an account of its own, with only what its kind needs", () => {
    const secret = (kind: "ingest" | "deploy" | "mcp", scope?: TokenScope) => holderOf(createToken({ kind, name: `${kind} ${scope}`, scope }, owner).secret).access;
    expect(can(secret("ingest"), "telemetry:send", production)).toBe(true);
    expect(can(secret("ingest"), "telemetry:read", production)).toBe(false);
    expect(can(secret("deploy"), "releases:write", production)).toBe(true);
    expect(can(secret("deploy"), "telemetry:read", production)).toBe(false);
    expect(can(secret("mcp", "read"), "sql:run", production)).toBe(true);
    expect(can(secret("mcp", "read"), "issues:write", production)).toBe(false);
    expect(can(secret("mcp", "write"), "issues:write", production)).toBe(true);
    expect(can(secret("mcp", "write"), "tasks:act", production)).toBe(false);
  });

  test("for the CI that applies definitions, has the rights they take and no more", () => {
    const { id, secret } = createToken({ kind: "api", name: "CI", scope: "apply" }, owner);
    const { access } = holderOf(secret);
    for (const right of APPLIES) expect(can(access, right, production)).toBe(true);
    for (const right of ["keys:manage", "project-access:manage", "app-data:sql"] as const) expect(can(access, right, production)).toBe(false);
    expect(listTokens().find((token) => token.id === id)!.scope).toBe("apply");
    expect(() => createToken({ kind: "api", name: "CI", scope: "all" as TokenScope }, owner)).toThrow("read, write, apply");
  });

  test("keeps to its environment", () => {
    const { access } = holderOf(createToken({ kind: "mcp", name: "Staging", environment: "STG" }, owner).secret);
    expect(can(access, "telemetry:read", staging)).toBe(true);
    expect(can(access, "telemetry:read", production)).toBe(false);
  });

  test("cannot be made by someone who may not make keys there", () => {
    const reader = holderOf(createToken({ kind: "mcp", name: "Reader" }, owner).secret);
    expect(() => createToken({ kind: "ingest", name: "Mine" }, reader)).toThrow("You cannot give access here.");
  });

  test("opens nothing once revoked, and shows in the list without its secret", () => {
    const { id, secret } = createToken({ kind: "api", name: "Reports", scope: "write", environment: "PRD" }, owner);
    expect(listTokens().find((token) => token.id === id)).toMatchObject({ kind: "api", name: "Reports", scope: "write", environment: "PRD", owner: "Ada", revoked_at: null });
    expect(JSON.stringify(listTokens())).not.toContain(secret);
    revokeToken(id, owner);
    expect(tokenOf(secret)).toBeNull();
  });

  test("is seen by whoever manages the keys of its project, and by nobody of another", () => {
    const { id } = createToken({ kind: "api", name: "Of the shop" }, owner);
    const other = createToken({ kind: "api", name: "Of the warehouse", project: warehouse }, owner).id;
    const maintainer = { id: "max", name: "Max", through: "app" as const, access: personAccess({ userId: "max" }, [{ project: warehouse, environments: null, permissions: new Set<Permission>(["telemetry:read", "keys:manage"]) }]) };
    expect(keysPage(maintainer).keys.map((key) => key.id)).toEqual([other]);
    expect(keyCalls(other, maintainer).calls).toBe(0);
    expect(() => keyCalls(id, maintainer)).toThrow("You cannot change this token");
    const link = startLink({ from: "127.0.0.1", service: "shop-api" });
    expect(() => pendingLink(link.code, maintainer)).toThrow("does not exist");
    expect(() => decideLink({ code: link.code, allow: false }, maintainer)).toThrow("does not exist");
    expect(pendingLink(link.code, { ...owner, id: "ada", through: "app" }).request?.service).toBe("shop-api");
  });
});

describe("how long a token works", () => {
  const DAY = 86_400_000;
  const days = (expires: number | null) => expires && Math.round((expires - Date.now()) / DAY);
  const setPolicy = (change: object) => authDb.query("UPDATE org SET policy = json_patch(policy, ?)").run(JSON.stringify(change));
  const expireAt = (id: string, at: number) => authDb.query("UPDATE token SET expires_at = ? WHERE id = ?").run(at, id);
  beforeEach(() => void authDb.exec("DELETE FROM token"));
  afterEach(() => void setPolicy({ tokenMaxDays: 365 }));

  test("three months unless asked, and an ingest key until it is revoked", () => {
    expect(days(createToken({ kind: "api", name: "Reports" }, owner).expires)).toBe(90);
    expect(days(createToken({ kind: "api", name: "Reports", days: 30 }, owner).expires)).toBe(30);
    expect(createToken({ kind: "ingest", name: "Shop" }, owner).expires).toBeNull();
    expect(days(createToken({ kind: "ingest", name: "Shop", days: 30 }, owner).expires)).toBe(30);
  });

  test("never past what the organisation allows", () => {
    expect(() => createToken({ kind: "api", name: "Reports", days: 366 }, owner)).toThrow("365 days at most");
    expect(() => createToken({ kind: "api", name: "Reports", days: null }, owner)).toThrow("365 days at most");
    setPolicy({ tokenMaxDays: 60 });
    expect(days(createToken({ kind: "api", name: "Reports" }, owner).expires)).toBe(60);
    // json_patch reads null as "remove", and a rule that is not there is no limit either.
    setPolicy({ tokenMaxDays: null });
    expect(createToken({ kind: "api", name: "Reports", days: null }, owner).expires).toBeNull();
  });

  test("then it opens nothing", () => {
    const { id, secret } = createToken({ kind: "api", name: "Reports" }, owner);
    expireAt(id, Date.now() - 1);
    expect(tokenOf(secret)).toBeNull();
    expect(() => rotateToken({ id }, owner)).toThrow("no longer works");
  });

  test("a rotated one has the same rights, and the old one goes on for a day", () => {
    const old = createToken({ kind: "mcp", name: "Agent", scope: "write", environment: "STG", days: 30 }, owner);
    const next = rotateToken({ id: old.id, days: 30 }, owner);
    expect(next.secret).toStartWith("vm_");
    expect(days(next.expires)).toBe(30);
    expect(days(next.oldUntil)).toBe(1);
    expect(can(holderOf(next.secret).access, "issues:write", staging)).toBe(true);
    expect(can(holderOf(next.secret).access, "telemetry:read", production)).toBe(false);
    expect(tokenOf(old.secret)).not.toBeNull();
    expect(listTokens().find(({ id }) => id === next.id)).toMatchObject({ name: "Agent", replaces: old.id });
    expect(() => rotateToken({ id: old.id }, owner)).toThrow("already has a newer one");
    revokeToken(next.id, owner);
    rotateToken({ id: old.id, keepHours: 0 }, owner);
    expect(tokenOf(old.secret)).toBeNull();
  });

  test("rotating one with more rights than you have is refused", () => {
    const { id } = createToken({ kind: "mcp", name: "Agent", scope: "write" }, owner);
    const keysOnly: Comer = { name: "Kim", through: "app", access: personAccess({ userId: "kim" }, [{ project: DEFAULT_PROJECT, environments: null, permissions: new Set<Permission>(["keys:manage", "telemetry:read"]) }]) };
    expect(() => rotateToken({ id }, keysOnly)).toThrow("you do not have this right yourself");
    expect(() => revokeToken(id, { ...keysOnly, access: personAccess({ userId: "kim" }, []) })).toThrow("You cannot change this token");
  });

  test("the channels are told two weeks and three days before, once each, unless the next one is there", async () => {
    db.exec("DELETE FROM inbox");
    const now = Date.now();
    const { id } = createToken({ kind: "api", name: "Reports", project: warehouse }, owner);
    const { id: rotated } = createToken({ kind: "api", name: "Other" }, owner);
    expireAt(rotated, now + 2 * DAY);
    rotateToken({ id: rotated }, owner);
    const said = () => db.query<{ project_id: string; title: string }, []>("SELECT project_id, title FROM inbox ORDER BY id").all();
    await remindOfTokens(now);
    expect(said()).toEqual([]);
    expireAt(id, now + 10 * DAY);
    await remindOfTokens(now);
    await remindOfTokens(now + DAY);
    expect(said()).toEqual([{ project_id: "warehouse", title: expect.stringContaining("The key Reports stops working on ") }]);
    await remindOfTokens(now + 8 * DAY);
    await remindOfTokens(now + 11 * DAY);
    expect(said()).toHaveLength(2);
  });
});

describe("telemetry", () => {
  const event = (message: string) => ({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "api" } }, { key: "deployment.environment", value: { stringValue: "production" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: "1793750000000000000", severityText: "ERROR", attributes: [{ key: "error.name", value: { stringValue: "Refused" } }, { key: "error.message", value: { stringValue: message } }] }] }] }] });
  beforeEach(() => void db.exec("DELETE FROM issues; DELETE FROM mute_rules"));

  test("goes to its key's project, and to its environment when the key has one", () => {
    const key = (environment?: string) => createToken({ kind: "ingest", name: "Orders", project: warehouse, environment }, owner).secret;
    expect(originOf(key())).toEqual({ project: { id: "warehouse", dataKey: "warehouse" } });
    expect(originOf(key("STG"))).toEqual({ project: { id: "warehouse", dataKey: "warehouse" }, environment: "STG" });
    expect(originOf(createToken({ kind: "ingest", name: "Shop" }, owner).secret)).toEqual(HERE);
    expect(normalizeLogs(event("x"), originOf(key("STG"))!)[0]).toMatchObject({ Project: "warehouse", Environment: "STG" });
    expect(normalizeLogs(event("x"))[0]).toMatchObject({ Project: "", Environment: config.mainEnvironment });
  });

  test("is refused with a key that does not send, a wrong one, or an archived project's", () => {
    expect(originOf(createToken({ kind: "mcp", name: "Agent" }, owner).secret)).toBeNull();
    expect(originOf("vk_nothing")).toBeNull();
    const old = addProject("old");
    const ingest = createToken({ kind: "ingest", name: "Old", project: old }, owner).secret;
    const api = createToken({ kind: "api", name: "Old api", project: old }, owner).secret;
    const deploy = createToken({ kind: "deploy", name: "Old ci", project: old }, owner).secret;
    authDb.exec("UPDATE project SET archived_at = 1 WHERE id = 'old'");
    expect(originOf(ingest)).toBeNull();
    expect(tokenOf(api)).toBeNull();
    expect(tokenOf(deploy)).toBeNull();
  });

  test("only opens the doors made for its kind, never the app's server functions or session", async () => {
    const tokens = {
      ingest: createToken({ kind: "ingest", name: "Door ingest" }, owner).secret,
      browser: createToken({ kind: "browser", name: "Door web", sites: ["https://shop.example"] }, owner).secret,
      api: createToken({ kind: "api", name: "Door api", scope: "apply" }, owner).secret,
      mcp: createToken({ kind: "mcp", name: "Door mcp", scope: "write" }, owner).secret,
      deploy: createToken({ kind: "deploy", name: "Door ci" }, owner).secret,
    };
    const opens = async (secret: string, path: string) => (await actorOf(new Request(`https://vigie.example${path}`, { headers: { authorization: `Bearer ${secret}` } }))) !== null;
    for (const [kind, secret] of Object.entries(tokens)) {
      expect([kind, "/_serverFn/x", await opens(secret, "/_serverFn/x")]).toEqual([kind, "/_serverFn/x", false]);
      expect([kind, "/api/session", await opens(secret, "/api/session")]).toEqual([kind, "/api/session", false]);
    }
    for (const kind of ["ingest", "browser"] as const) {
      expect(await opens(tokens[kind], "/api/snapshots")).toBe(false);
      expect(await opens(tokens[kind], "/mcp")).toBe(false);
    }
    expect(await opens(tokens.api, "/api/snapshots")).toBe(true);
    expect(await opens(tokens.api, "/mcp")).toBe(true);
    expect(await opens(tokens.deploy, "/api/deployments")).toBe(true);
    expect(await opens(tokens.deploy, "/mcp")).toBe(false);
    expect(await opens(tokens.mcp, "/mcp")).toBe(true);
    expect(await opens(tokens.mcp, "/api/snapshots")).toBe(false);
  });

  test("the same error in two projects is two issues, and muting one leaves the other", () => {
    noteIssues(normalizeLogs(event("Card refused")), "log");
    noteIssues(normalizeLogs(event("Card refused"), { project: { id: warehouse, dataKey: warehouse } }), "log", { id: warehouse });
    const issues = () => db.query<{ fingerprint: string; project_id: string; muted_by: string | null }, []>("SELECT fingerprint, project_id, muted_by FROM issues ORDER BY project_id").all();
    expect(issues().map(({ project_id }) => project_id)).toEqual([DEFAULT_PROJECT, "warehouse"]);

    muteLike({ fp: issues()[1]!.fingerprint, reason: "Known", everywhere: true }, { ...owner, id: "ada", through: "app" });
    expect(issues().map(({ muted_by }) => muted_by !== null)).toEqual([false, true]);
    noteIssues(normalizeLogs(event("Another refusal"), HERE), "log");
    expect(issues().filter(({ project_id }) => project_id === DEFAULT_PROJECT).every(({ muted_by }) => muted_by === null)).toBe(true);
  });

  test("an issue of the first project keeps the key V1 gave it", () => {
    expect(fingerprintOf("Refused", "Card refused", undefined, "PRD")).toBe(Bun.hash("PRD|Refused|Card refused").toString(36));
  });
});

describe("what people write keeps its project", () => {
  test("a dashboard saved again stays where it was", () => {
    const actor = { ...owner, id: "ada", through: "app" } as const;
    const { id } = forProject(warehouse, () => saveDashboard({ title: "Stock", widgets: [] }, actor));
    saveDashboard({ id, title: "Stock levels", widgets: [] }, actor);
    expect(db.query("SELECT project_id, name FROM dashboards WHERE id = ?").get(id)).toEqual({ project_id: "warehouse", name: "Stock levels" });
  });

  test("a release goes to its token's project and environment, and declaring it again moves it", () => {
    const releases = () => db.query<{ project_id: string; environment: string; at: number }, []>("SELECT project_id, environment, at FROM deployments WHERE service = 'stock' ORDER BY project_id, environment").all();
    const ci = holderOf(createToken({ kind: "deploy", name: "CI", project: warehouse, environment: "STG" }, owner).secret);
    declareRelease({ service: "stock", version: "4" }, ci);
    declareRelease({ service: "stock", version: "4" }, owner);
    db.exec("UPDATE deployments SET at = 1 WHERE service = 'stock'");
    declareRelease({ service: "stock", version: "4" }, ci);
    expect(releases()).toEqual([{ project_id: DEFAULT_PROJECT, environment: config.mainEnvironment, at: 1 }, { project_id: "warehouse", environment: "STG", at: expect.any(Number) }]);
    expect(releases()[1]!.at).toBeGreaterThan(1);
    expect(() => declareRelease({ service: "stock", version: "5", environment: "PRD" }, ci)).toThrow("in Prod");
  });
});
