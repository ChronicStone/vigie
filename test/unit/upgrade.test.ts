import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { can, reach } from "../../server/access/can.ts";
import { accessOfPerson, accessOfToken, addGrant, DEFAULT_PROJECT, owners, saveBuiltInRoles } from "../../server/access/store.ts";
import { upgradeAccess } from "../../server/access/upgrade.ts";
import { describeV1 } from "../../server/access/v1.ts";
import { openChannel } from "../../server/lib/seal.ts";
import { upgrade } from "../../server/state/migrations/run.ts";
import { VIGIE_MIGRATIONS } from "../../server/state/migrations/vigie.ts";
import { openDatabase } from "../../server/state/open.ts";
import { PEOPLE } from "../fixtures/v1/about.ts";
import { tokens } from "../fixtures/v1/secrets.json";

/** Files that V1 itself wrote: see test/fixtures/v1/make.ts. */
const fixtures = join(import.meta.dir, "../fixtures/v1");
let folder: string;
let state: Database;
let auth: Database;
beforeEach(() => {
  spyOn(console, "warn").mockImplementation(() => {});
  folder = mkdtempSync(join(tmpdir(), "vigie-upgrade-"));
  for (const file of ["vigie.db", "auth.db"]) copyFileSync(join(fixtures, file), join(folder, file));
  state = openDatabase(join(folder, "vigie.db"));
  auth = openDatabase(join(folder, "auth.db"));
});
afterEach(() => {
  state.close();
  auth.close();
  rmSync(folder, { recursive: true });
});

const shop = { project: DEFAULT_PROJECT, environment: "PRD" };
const upgradeAll = () => {
  upgrade(state, VIGIE_MIGRATIONS);
  return upgradeAccess(auth, { identity: async () => {}, describeV1: async () => describeV1(state, { names: ["PRD", "STG", "QA"], main: "PRD" }) });
};
const person = (name: string) => accessOfPerson(auth, auth.query<{ id: string }, [string]>("SELECT id FROM user WHERE email = ?").get(`${name}@northwind.example`)!.id);
const token = (secret: string) => accessOfToken(auth, new Bun.CryptoHasher("sha256").update(secret).digest("hex"));
const idOf = (name: string) => auth.query<{ id: string }, [string]>("SELECT id FROM user WHERE email = ?").get(`${name}@northwind.example`)!.id;

describe("a server from V1", () => {
  test("everyone keeps what they could do, and gets nothing more", async () => {
    await upgradeAll();
    expect(auth.query("SELECT count(*) AS n FROM member").get()).toEqual({ n: Object.keys(PEOPLE).length });

    expect(can(person("vera"), "sql:run", shop)).toBe(true);
    expect(can(person("vera"), "personal-data:read", shop)).toBe(true);
    expect(can(person("vera"), "issues:write", shop)).toBe(false);
    expect(can(person("vera"), "app-data:read", shop)).toBe(false);

    expect(can(person("omar"), "issues:write", shop)).toBe(true);
    expect(can(person("omar"), "app-data:read", shop)).toBe(true);
    expect(can(person("omar"), "app-data:sql", shop)).toBe(false);
    expect(can(person("omar"), "tasks:act", shop)).toBe(false);

    expect(can(person("mina"), "keys:manage", shop)).toBe(true);
    expect(can(person("mina"), "audit:read")).toBe(true);
    expect(can(person("mina"), "people:manage")).toBe(false);

    expect(can(person("ada"), "tasks:act", shop)).toBe(true);
    expect(can(person("ada"), "owners:manage")).toBe(true);
    expect(owners(auth)).toEqual([idOf("ada")]);
  });

  test("only the owner sees a project created later", async () => {
    await upgradeAll();
    for (const name of ["vera", "omar", "mina"]) expect(reach(person(name), "telemetry:read")).toEqual([{ project: DEFAULT_PROJECT, environments: null }]);
    expect(reach(person("ada"), "telemetry:read")).toEqual([{ project: null, environments: null }]);
  });

  test("tokens keep working as they did, and a revoked one stays revoked", async () => {
    await upgradeAll();
    expect(can(token(tokens.reader)!, "app-data:sql", shop)).toBe(true);
    expect(can(token(tokens.reader)!, "issues:write", shop)).toBe(false);
    // Made for PRD, but V1 never applied that to an MCP token.
    expect(can(token(tokens.writer)!, "issues:write", { ...shop, environment: "STG" })).toBe(true);
    expect(can(token(tokens.writer)!, "tasks:act", shop)).toBe(false);
    expect(can(token(tokens.deploy)!, "releases:write", shop)).toBe(true);
    expect(token(tokens.revoked)).toBeNull();
  });

  test("ingest keys only send, and keep to their environment", async () => {
    await upgradeAll();
    expect(can(token(tokens.ingest)!, "telemetry:send", shop)).toBe(true);
    expect(can(token(tokens.ingest)!, "telemetry:read", shop)).toBe(false);
    expect(can(token(tokens.ingestStaging)!, "telemetry:send", { ...shop, environment: "STG" })).toBe(true);
    expect(can(token(tokens.ingestStaging)!, "telemetry:send", shop)).toBe(false);
  });

  test("its environments become rows, with the main one protected", async () => {
    await upgradeAll();
    expect(auth.query("SELECT key, label, protected FROM environment WHERE project_id = ? ORDER BY position").all(DEFAULT_PROJECT)).toEqual([
      { key: "PRD", label: "Prod", protected: 1 },
      { key: "STG", label: "Test", protected: 0 },
      { key: "QA", label: "QA", protected: 0 },
    ]);
  });

  test("its audit log is kept, and still reads the old way", async () => {
    const before = state.query("SELECT * FROM audit ORDER BY id").all();
    await upgradeAll();
    expect(before.length).toBeGreaterThan(5);
    expect(state.query("SELECT * FROM audit ORDER BY id").all()).toEqual(before);
  });

  test("what it holds belongs to the default project, and a second project can reuse the same names", async () => {
    const tables = ["issues", "alerts", "channels", "dashboards", "saved_views", "inbox", "bulk_actions", "production_rules", "mute_rules", "monitors", "status_incidents", "deployments"];
    const rows = (table: string) => state.query<Record<string, unknown>, []>(`SELECT * FROM ${table} ORDER BY rowid`).all();
    const before = new Map(tables.map((table) => [table, rows(table)]));
    expect(before.get("issues")!.length).toBeGreaterThan(0);
    expect(before.get("deployments")!.length).toBeGreaterThan(0);
    await upgradeAll();
    // Columns added since are not V1's to lose.
    const kept = (table: string) => rows(table).map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => name === "project_id" || name in before.get(table)![0]!)));
    // Sealed since: what V1 wrote in clear is not in the file, and opens as it was.
    const open = (row: Record<string, unknown>) => ({ ...row, target: openChannel(String(row.target)), ...(row.secret !== null && "secret" in row && { secret: openChannel(String(row.secret)) }) });
    expect(rows("channels").every(({ target }) => String(target).startsWith("sealed:"))).toBe(true);
    for (const table of tables.filter((each) => before.get(each)!.length)) expect(table === "channels" ? kept(table).map(open) : kept(table), table).toEqual(before.get(table)!.map((row) => ({ ...row, project_id: DEFAULT_PROJECT })));

    const release = state.query("INSERT INTO deployments (project_id, service, environment, version, at) VALUES (?, 'api', 'PRD', 'v9', 1)");
    release.run(DEFAULT_PROJECT);
    release.run("warehouse");
    expect(() => release.run("warehouse")).toThrow("UNIQUE");
  });

  test("the files from before are kept, and a second start changes nothing", async () => {
    await upgradeAll();
    const copy = new Database(join(folder, "backups/before-upgrade/auth.step-0.db"), { readonly: true });
    expect(copy.query("SELECT 1 FROM sqlite_master WHERE name = 'access_grant'").get()).toBeNull();
    expect(copy.query("SELECT count(*) AS n FROM user").get()).toEqual({ n: 5 });
    copy.close();
    const grants = () => auth.query("SELECT * FROM access_grant ORDER BY id").all();
    const first = grants();
    await upgradeAll();
    expect(grants()).toEqual(first);
  });

  test("an upgrade that would leave nobody in charge does not happen", async () => {
    auth.exec("UPDATE user SET role = 'admin' WHERE role = 'owner'");
    await expect(upgradeAll()).rejects.toThrow("nobody would own the server");
    expect(auth.query("SELECT 1 FROM sqlite_master WHERE name = 'access_grant'").get()).toBeNull();
  });
});

describe("a new server", () => {
  test("starts with one project, nobody in it, and no trace of V1", async () => {
    const fresh = openDatabase(join(folder, "fresh.db"));
    const identity = async () => void fresh.exec("CREATE TABLE user (id TEXT PRIMARY KEY, role TEXT)");
    await upgradeAccess(fresh, { identity, describeV1: async () => ({ environments: [{ key: "PRD", label: "Prod", protected: true }], tokens: [] }) });
    expect(fresh.query("SELECT count(*) AS n FROM access_grant").get()).toEqual({ n: 0 });
    expect(fresh.query("SELECT count(*) AS n FROM role WHERE built_in = 0").get()).toEqual({ n: 0 });
    expect(fresh.query("SELECT agents FROM project").all()).toEqual([{ agents: "read" }]);
    expect(existsSync(join(folder, "backups"))).toBe(false);
    fresh.close();
  });
});

describe("grants", () => {
  beforeEach(upgradeAll);

  test("a person has their teams' rights, until the date set", () => {
    auth.exec(`INSERT INTO team (id, org_id, name) VALUES ('on-call', 'default', 'On-call'); INSERT INTO team_member VALUES ('on-call', '${idOf("vera")}')`);
    addGrant(auth, { to: { team: "on-call" }, role: "maintainer", on: { project: DEFAULT_PROJECT, environments: new Set(["STG"]) }, source: "manual", expires: Date.now() + 60_000 });
    expect(can(person("vera"), "tasks:act", { ...shop, environment: "STG" })).toBe(true);
    expect(can(person("vera"), "tasks:act", shop)).toBe(false);
    expect(can(accessOfPerson(auth, idOf("vera"), Date.now() + 120_000), "tasks:act", { ...shop, environment: "STG" })).toBe(false);
  });

  test("someone disabled has nothing, and does not count as an owner", () => {
    auth.query("UPDATE member SET disabled_at = 1 WHERE user_id = ?").run(idOf("ada"));
    expect(person("ada").allowances).toEqual([]);
    expect(owners(auth)).toEqual([]);
  });

  test("removing a person removes their access", () => {
    auth.query("DELETE FROM user WHERE id = ?").run(idOf("omar"));
    expect(auth.query("SELECT count(*) AS n FROM access_grant g LEFT JOIN user u ON u.id = g.user_id WHERE g.user_id IS NOT NULL AND u.id IS NULL").get()).toEqual({ n: 0 });
  });

  test("a token loses what its account loses, and an unknown right gives nothing", () => {
    auth.query("UPDATE role SET permissions = ? WHERE id = 'v1-token'").run(JSON.stringify(["telemetry:read", "telemetry:write", 3]));
    expect(token(tokens.reader)!.allowances.map(({ permissions }) => [...permissions])).toEqual([["telemetry:read"]]);
  });

  test("a new version refreshes the built-in roles only", () => {
    auth.exec("UPDATE role SET permissions = '[]' WHERE id IN ('viewer', 'v1-viewer')");
    saveBuiltInRoles(auth);
    expect(auth.query("SELECT id, permissions FROM role WHERE id IN ('viewer', 'v1-viewer') ORDER BY id").all()).toEqual([{ id: "v1-viewer", permissions: "[]" }, { id: "viewer", permissions: '["telemetry:read"]' }]);
  });
});
