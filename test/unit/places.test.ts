import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { personAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { projectsFor } from "../../server/access/projects.ts";
import { reading } from "../../server/access/reading.ts";
import { RESPONDER } from "../../server/access/roles.ts";
import { type Allowance } from "../../server/access/types.ts";
import { asCaller, whatTheyRead } from "../../server/api/caller.ts";
import { dashboards, deleteDashboard, saveDashboard } from "../../server/api/dashboards.ts";
import { dispatch, type Actor } from "../../server/api/http.ts";
import "../../server/api/catalog.ts";
import "../../server/api/source-maps.ts";
import "../../server/definitions/drift.ts";
import { alerts, createAlert, givenPriorities, pauseAlert, updateIssue } from "../../server/api/reliability.ts";
import { addSavedView, dropSavedView, savedViews } from "../../server/api/saved-views.ts";
import { addChannel, channelNames, removeChannel } from "../../server/api/settings.ts";
import { linkOf, openShared, sharingHere } from "../../server/api/snapshots.ts";
import { declareIncident, saveStatusConfig, setStatusPage, statusPage } from "../../server/api/status.ts";
import { saveSnapshot } from "../../server/state/snapshots.ts";
import { createMonitor, deleteMonitor } from "../../server/api/uptime.ts";
import { forgetOldAudit } from "../../server/background.ts";
import { auditPage, auditVigie } from "../../server/state/audit.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { LIMITED_TABLES, readable } from "../../server/state/readable.ts";
import { addProject, startAccounts } from "../support/new-server.ts";

/** Vigie's own tables, seen and changed by people whose rights stop somewhere. Alerts watch DEV here, the only environment of a laptop. */
const SHOP = "default";
const WAREHOUSE = "warehouse";
beforeAll(async () => {
  await startAccounts();
  addProject(WAREHOUSE, ["PRD", "EU"]);
});

const person = (...allowances: { project: string | null; environments?: string[]; permissions?: readonly ProjectPermission[] }[]): Actor => ({
  id: "u",
  name: "Ada",
  through: "app",
  access: personAccess({ userId: "u" }, allowances.map(({ project, environments, permissions = RESPONDER }): Allowance => ({ project, environments: environments ? new Set(environments) : null, permissions: new Set(permissions) }))),
});
const inShop = person({ project: SHOP });
const inWarehouse = person({ project: WAREHOUSE });
const inShopStaging = person({ project: SHOP, environments: ["STG"] });
const runsShop = person({ project: SHOP, permissions: [...RESPONDER, "channels:manage", "status-page:manage"] });
/** As a request from this person. */
const as = <T>(actor: Actor, run: () => T, project?: string) => asCaller(actor, project, run);

beforeEach(() => {
  for (const table of LIMITED_TABLES) db.exec(`DELETE FROM ${table}`);
  for (const [project, environment] of [[SHOP, "DEV"], [SHOP, "STG"], [WAREHOUSE, "DEV"]] as const) {
    const id = `${project}-${environment}`;
    db.query("INSERT INTO issues (fingerprint, project_id, name, message, service, environment, first_seen, last_seen) VALUES (?, ?, 'Refused', '', 'api', ?, 1, 1)").run(id, project, environment);
    db.query("INSERT INTO issue_activity (fingerprint, at, action) VALUES (?, 1, 'Resolved')").run(id);
  }
  for (const project of [SHOP, WAREHOUSE]) {
    db.query("INSERT INTO alerts (id, project_id, name, family, rule) VALUES (?, ?, ?, 'x', '{}')").run(`${project}-alert`, project, project);
    db.query("INSERT INTO incidents (alert_id, started) VALUES (?, 1)").run(`${project}-alert`);
  }
});
const seen = (table: string, column: string) => readable().query<{ value: string }, []>(`SELECT ${column} AS value FROM ${table} ORDER BY 1`).all().map(({ value }) => value);

describe("what someone sees of Vigie's own tables", () => {
  test("is their project's", () => {
    expect(as(inWarehouse, () => [seen("issues", "fingerprint"), seen("issue_activity", "fingerprint"), seen("incidents", "alert_id"), seen("alerts", "id")])).toEqual([["warehouse-DEV"], ["warehouse-DEV"], ["warehouse-alert"], ["warehouse-alert"]]);
    expect(as(inShop, () => seen("issues", "fingerprint"))).toEqual(["default-DEV", "default-STG"]);
  });

  test("is their environments', and alerts belong to the environment they watch", () => {
    expect(as(inShopStaging, () => [seen("issues", "fingerprint"), seen("alerts", "id"), seen("incidents", "alert_id")])).toEqual([["default-STG"], [], []]);
    const alsoDev = person({ project: SHOP, environments: ["STG", "DEV"] });
    expect(as(alsoDev, () => [seen("issues", "fingerprint"), seen("alerts", "id")])).toEqual([["default-DEV", "default-STG"], ["default-alert"]]);
  });

  test("covers every table that belongs to a project, so a new one cannot be forgotten", () => {
    const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name);
    const owned = tables.filter((table) => db.query<{ name: string }, []>(`SELECT name FROM pragma_table_info('${table}')`).all().some(({ name }) => name === "project_id"));
    // These have no screen or tool yet. The one that reads them first adds its rule.
    const notShown = ["approval", "agent_call", "audit_event", "inbox"];
    expect(owned.filter((table) => !LIMITED_TABLES.includes(table)).sort()).toEqual(notShown.sort());
    for (const table of LIMITED_TABLES) expect(reading("nothing", () => readable().query(`SELECT * FROM ${table}`).all()), table).toEqual([]);
  });

  test("includes the searches they keep", () => {
    as(inWarehouse, () => addSavedView({ name: "Slow lorries", scope: "logs", filter: "lorry" }, inWarehouse));
    expect(as(inWarehouse, () => savedViews("logs").map(({ name }) => name))).toEqual(["Slow lorries"]);
    expect(as(inShop, () => savedViews("logs"))).toEqual([]);

    const id = as(inWarehouse, () => savedViews("logs")[0]!.id);
    expect(() => as(inShop, () => dropSavedView({ id }, inShop))).toThrow("does not exist");
    as(inWarehouse, () => dropSavedView({ id }, inWarehouse));
    expect(as(inWarehouse, () => savedViews("logs"))).toEqual([]);
  });

  test("a search kept for one list is not offered on another", () => {
    for (const scope of ["logs", "issues", "traces"]) as(inShop, () => addSavedView({ name: `My ${scope}`, scope, filter: "card" }, inShop));
    expect(as(inShop, () => savedViews("issues").map(({ name }) => name))).toEqual(["My issues"]);
    expect(as(inShop, () => savedViews("traces").map(({ name }) => name))).toEqual(["My traces"]);
  });

  test("a stream left open sees that their rights changed", () => {
    expect(whatTheyRead(inShop, SHOP)).toBe(whatTheyRead(person({ project: SHOP }), SHOP));
    const others = [inShopStaging, inWarehouse, person(), person({ project: SHOP, permissions: ["telemetry:read"] }), { ...inShop, twoFactorBy: 1 }];
    for (const other of others) expect(whatTheyRead(other, SHOP)).not.toBe(whatTheyRead(inShop, SHOP));
  });

  test("cannot be changed through the same connection", () => {
    expect(() => as(inShop, () => readable().exec("DELETE FROM main.issues"))).toThrow(/readonly/);
  });
});

describe("changing something", () => {
  test("takes the right at the place it belongs to", () => {
    expect(as(inShop, () => updateIssue({ fp: "default-DEV", status: "resolved" }, inShop))).toEqual({ ok: true });
    expect(as(inShopStaging, () => updateIssue({ fp: "default-STG", status: "resolved" }, inShopStaging))).toEqual({ ok: true });
    expect(() => as(inShopStaging, () => updateIssue({ fp: "default-DEV", status: "resolved" }, inShopStaging))).toThrow("This issue does not exist.");
    expect(() => as(inShop, () => updateIssue({ fp: "warehouse-DEV", status: "resolved" }, inShop))).toThrow("This issue does not exist.");
    const readsAll = person({ project: SHOP, permissions: ["telemetry:read"] }, { project: SHOP, environments: ["STG"] });
    expect(() => as(readsAll, () => updateIssue({ fp: "default-DEV", status: "resolved" }, readsAll))).toThrow("You may not do this in Local.");
  });

  test("something new goes to the project on screen", () => {
    const both = person({ project: SHOP }, { project: WAREHOUSE });
    const rule = { when: { source: "backlog" }, window: "5m", above: 1 } as never;
    as(both, () => createAlert({ name: "Stock", family: "x", rule }, both), WAREHOUSE);
    as(both, () => createMonitor({ name: "Site", url: "https://example.com" }, both), WAREHOUSE);
    as(both, () => declareIncident({ title: "Late", impact: "minor", monitors: [], state: "investigating", message: "Looking." }, both), WAREHOUSE);
    expect(as(inWarehouse, () => alerts().map(({ name }) => name))).toEqual(["Site does not answer", "Stock", "warehouse"]);
    expect(as(inShop, () => alerts().map(({ name }) => name))).toEqual(["default"]);
    expect(as(inWarehouse, () => seen("status_incidents", "title"))).toEqual(["Late"]);
    const [monitor] = as(inWarehouse, () => seen("monitors", "id"));
    expect(() => as(inShop, () => deleteMonitor(monitor!, inShop))).toThrow("This address does not exist.");
  });

  test("what serves a whole project takes a right on the whole project", async () => {
    expect(() => as(inShopStaging, () => createMonitor({ name: "Site", url: "https://example.com" }, inShopStaging))).toThrow("You may not do this.");
    expect(() => as(inShopStaging, () => pauseAlert({ id: "default-alert", paused: true }, inShopStaging))).toThrow("This alert does not exist.");
    expect(() => as(inShop, () => addChannel({ kind: "slack", name: "Ops", target: "https://example.com" }, inShop))).toThrow("Choose where alerts are sent");
    const { id } = as(runsShop, () => addChannel({ kind: "slack", name: "Ops", target: "https://example.com" }, runsShop));
    expect(as(inShop, channelNames)).toEqual(["Ops"]);
    expect(as(inWarehouse, channelNames)).toEqual([]);
    expect(() => as(inShop, () => removeChannel(id, inShop))).toThrow("Choose where alerts are sent");

    const stgManager = person({ project: SHOP, environments: ["STG"], permissions: [...RESPONDER, "releases:write", "project:manage"] });
    const post = (path: string, body: object) => {
      const url = new URL(`https://vigie.example${path}`);
      return dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), url, stgManager);
    };
    expect((await post("/api/metrics/words?env=STG", { key: "route:GET /x", label: "Renamed" })).status).toBe(403);

    const both = person({ project: SHOP, permissions: ["telemetry:read"] }, { project: WAREHOUSE, permissions: RESPONDER });
    expect(as(both, () => sharingHere({ env: "PRD" }, both), WAREHOUSE)).toMatchObject({ on: true, anyone: true, people: true });
  });

  test("a dashboard is for anyone who works in a part of the project, and new SQL in it takes the right to write SQL", () => {
    const widget = { type: "stat", title: "Orders", sql: "SELECT count() AS n FROM logs" } as never;
    const { id } = as(inShopStaging, () => saveDashboard({ title: "Orders", widgets: [widget] }, inShopStaging));
    const noSql = person({ project: SHOP, permissions: ["telemetry:read", "dashboards:write"] });
    as(noSql, () => saveDashboard({ id, title: "All orders", widgets: [widget] }, noSql));
    expect(() => as(noSql, () => saveDashboard({ id, title: "Mine", widgets: [{ ...(widget as object), sql: "SELECT 1 FROM logs" } as never] }, noSql))).toThrow("Write SQL on telemetry");
    // The same inside a question. One that was there already may stay.
    const asking = (text: string) => [{ tiles: [{ id: "x", title: "Slow", span: 12, as: "number" as const, ask: { from: "requests", where: [{ $sql: { texts: [text], holes: [] } }], measure: "count" as const } }] }];
    expect(() => as(noSql, () => saveDashboard({ id, title: "Mine", rows: asking("DurationMs > 1") }, noSql))).toThrow("Write SQL on telemetry");
    as(inShopStaging, () => saveDashboard({ id, title: "All orders", rows: asking("DurationMs > 1") }, inShopStaging));
    as(noSql, () => saveDashboard({ id, title: "All orders", rows: [...asking("DurationMs > 1"), { height: 200, tiles: [{ id: "y", title: "All", span: 12, as: "number", ask: { from: "requests", measure: "count" } }] }] }, noSql));
    expect(() => as(noSql, () => saveDashboard({ id, title: "Mine", rows: asking("DurationMs > 2") }, noSql))).toThrow("Write SQL on telemetry");
    expect(as(inShop, () => dashboards().map(({ title }) => title))).toContain("All orders");
    expect(() => as(inWarehouse, () => deleteDashboard(id, inWarehouse))).toThrow("This dashboard does not exist.");
  });
});

test("each project has its own status page, private until its people publish it", () => {
  expect(() => statusPage(null)).toThrow("private");
  expect(statusPage(inShop).components).toEqual([]);
  expect(() => statusPage({ ...inShop, twoFactorBy: 1 })).toThrow("private");
  expect(() => statusPage(inWarehouse)).toThrow("private");
  as(runsShop, () => setStatusPage({ public: true }, runsShop));
  expect(statusPage(null).isPublic).toBe(true);
  expect(() => statusPage(null, WAREHOUSE)).toThrow("private");
  expect(() => statusPage(null, "nowhere")).toThrow("private");
  expect(() => as(inShop, () => setStatusPage({ public: false }, inShop))).toThrow("Set up and publish the status page");
  const runsWarehouse = person({ project: WAREHOUSE, permissions: [...RESPONDER, "status-page:manage"] });
  as(runsWarehouse, () => setStatusPage({ public: true }, runsWarehouse), WAREHOUSE);
  expect(statusPage(null, WAREHOUSE).isPublic).toBe(true);
  authDb.query("UPDATE project SET archived_at = 1 WHERE id = ?").run(WAREHOUSE);
  try {
    expect(() => statusPage(null, WAREHOUSE)).toThrow("private");
    expect(() => statusPage(inWarehouse, WAREHOUSE)).toThrow("private");
  } finally {
    authDb.query("UPDATE project SET archived_at = NULL WHERE id = ?").run(WAREHOUSE);
  }
});

test("a visitor of the status page reads names, and no id of an alert or an address", () => {
  db.query("INSERT INTO alerts (id, project_id, name, family, rule, state, paused) VALUES ('payments-stripe-webhook-secret', ?, 'Stripe down for ACME', 'x', ?, 'firing', 0)").run(SHOP, JSON.stringify({ when: { source: "new-error" } }));
  db.query("INSERT INTO incidents (id, alert_id, started) VALUES (4711, 'payments-stripe-webhook-secret', ?)").run(Date.now() - 60_000);
  as(runsShop, () => { saveStatusConfig({ title: "Shop", description: "", components: [{ key: "alert:payments-stripe-webhook-secret", name: "Payments" }], show: { active: true, history: true, uptime: true, past: true }, days: 30 }, runsShop); setStatusPage({ public: true }, runsShop); });
  const page = statusPage(null);
  expect([page.components.map(({ key, name }) => [key, name]), page.active.map(({ id, title }) => [id, title])]).toEqual([[["part1", "Payments"]], [["now1", "Payments degraded"]]]);
  const read = JSON.stringify(page);
  for (const inner of ["ACME", "stripe"]) expect(read).not.toContain(inner);
  // The incident, whatever word it is in. A time or a share may have the same digits by chance.
  expect(read).not.toMatch(/(?<![\d.])4711(?![\d.])/);
});

test("someone late for two-factor is treated as signed out on shared copies too", async () => {
  const late: Actor = { ...inShop, twoFactorBy: 1 };
  const now = Date.now();
  await saveSnapshot({ id: "lateanyone12", project_id: SHOP, environment: "DEV", kind: "trace", title: "Order", query: JSON.stringify({ kind: "trace", id: "t1" }), from_at: now - 1000, to_at: now, audience: "anyone", shows_people: 0, owner: "u", created_by: "Ada", created_at: now, expires_at: now + 86_400_000 }, JSON.stringify({ spans: [] }));
  await saveSnapshot({ id: "lateteam1234", project_id: SHOP, environment: "DEV", kind: "trace", title: "Team", query: JSON.stringify({ kind: "trace", id: "t1" }), from_at: now - 1000, to_at: now, audience: "team", shows_people: 0, owner: "u", created_by: "Ada", created_at: now, expires_at: now + 86_400_000 }, JSON.stringify({ spans: [] }));
  const tokenOf = (id: string) => linkOf(id).split("/shared/")[1]!;
  expect((await openShared(tokenOf("lateanyone12"), inShop, now)).live).toEqual({ by: "Ada", page: { kind: "trace", id: "t1" } });
  expect((await openShared(tokenOf("lateanyone12"), late, now)).live).toBeNull();
  await expect(openShared(tokenOf("lateteam1234"), late, now)).rejects.toThrow("Sign in to open this.");
});

test("someone's projects come with the environments they may read", () => {
  const names = (actor: Actor) => projectsFor(authDb, actor.access).map(({ id, environments }) => [id, environments.map(({ label }) => label)]);
  expect(names(inShopStaging)).toEqual([[SHOP, ["Test"]]]);
  expect(names(person({ project: null }))).toEqual([[SHOP, ["Prod", "Test"]], [WAREHOUSE, ["Prod", "EU"]]]);
  expect(names(person())).toEqual([]);
});

describe("the priority of an issue", () => {
  const given = (actor: Actor) => Object.fromEntries(as(actor, givenPriorities));
  const set = (priority: "high" | "medium" | "low" | null, fp = "default-STG", actor = inShop) => as(actor, () => updateIssue({ fp, priority }, actor));

  test("is there once someone gave one, not from what Vigie supposed", () => {
    db.exec("UPDATE issues SET priority = 'high'");
    expect(given(inShop)).toEqual({});
    set("medium");
    expect(given(inShop)).toEqual({ "default-STG": "medium" });
    set("high");
    set("low");
    expect(given(inShop)).toEqual({ "default-STG": "low" });
  });

  test("can be taken back, and both are in its history and in the audit log", () => {
    db.exec("DELETE FROM audit_event");
    set("high");
    set(null);
    expect(given(inShop)).toEqual({});
    expect(db.query("SELECT action FROM issue_activity WHERE fingerprint = 'default-STG' ORDER BY at, rowid").values().flat()).toEqual(["Resolved", "Priority set to high", "Priority removed"]);
    expect(auditPage({ limit: 10 }).rows).toMatchObject([{ action: "Changed an issue's priority", changes: '{"priority":{"before":"high","after":null}}' }, { action: "Changed an issue's priority" }]);
  });

  test("follows the rights on the issue", () => {
    set("high");
    expect(given(inWarehouse)).toEqual({});
    expect(() => set("low", "default-STG", inWarehouse)).toThrow("does not exist");
    expect(() => set("low", "default-DEV", inShopStaging)).toThrow();
  });
});

describe("what goes in the audit log", () => {
  const logged = () => auditPage({ limit: 10 }).rows;
  beforeEach(() => void db.exec("DELETE FROM audit_event"));

  test("a change, with the place it happened and what it was before", () => {
    as(inShop, () => updateIssue({ fp: "default-STG", priority: "high" }, inShop));
    as(inWarehouse, () => pauseAlert({ id: "warehouse-alert", paused: true }, inWarehouse));
    expect(logged()).toMatchObject([
      { action: "Paused an alert", permission: "alerts:write", project_id: WAREHOUSE, target_type: "alert", target_id: "warehouse-alert", result: "done" },
      { action: "Changed an issue's priority", project_id: SHOP, environment: "STG", target_name: "Refused", changes: '{"priority":{"before":"medium","after":"high"}}' },
    ]);
  });

  test("a refusal, once a minute however often a screen asks", async () => {
    const reader = { ...inShop, access: personAccess({ userId: "once" }, [{ project: SHOP, environments: null, permissions: new Set<ProjectPermission>(["telemetry:read"]) }]) };
    const pause = () => pauseAlert({ id: "default-alert", paused: true }, reader);
    expect(() => as(reader, pause)).toThrow("You may not do this");
    await expect(as(reader, async () => pause())).rejects.toThrow("You may not do this");
    expect(logged()).toMatchObject([{ action: "Was refused", actor_id: "once", permission: "alerts:write", project_id: SHOP, result: "refused", reason: expect.stringContaining("You may not do this") }]);
    expect(() => as(reader, () => pauseAlert({ id: "nowhere", paused: true }, reader))).toThrow("does not exist");
    expect(logged()).toHaveLength(1);
  });

  test("goes when the organisation no longer keeps it", () => {
    auditVigie("Old");
    db.query("UPDATE audit_event SET at = ?").run(Date.now() - 401 * 86_400_000);
    auditVigie("Recent");
    expect(forgetOldAudit()).toBe(1);
    expect(logged().map(({ action }) => action)).toEqual(["Recent"]);
  });
});
