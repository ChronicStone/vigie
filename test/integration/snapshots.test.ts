import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { identity } from "../../server/access/personal.ts";
import { personAccess } from "../../server/access/can.ts";
import { setPolicy } from "../../server/access/policy.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { asCaller } from "../../server/api/caller.ts";
import { saveDashboard } from "../../server/api/dashboards.ts";
import { type Actor, dispatch } from "../../server/api/http.ts";
import { endShare, type NewShare, openShared, share, sharingHere, snapshots } from "../../server/api/snapshots.ts";
import { config } from "../../server/config.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { dropSnapshot, forgetSnapshots } from "../../server/state/snapshots.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** Pages shared from a shop with two environments, opened by a colleague, by someone else, and by nobody we know. */
const CH = process.env.CLICKHOUSE_URL;
const TRACE = "a".repeat(32);
const STAGING = "b".repeat(32);
const BRIEF = "c".repeat(32);
const DAY = 86_400_000;
const ada: Actor = { ...owner, id: "ada", through: "app" };
const someone = (id: string, permissions: ProjectPermission[], environments: string[] | null = null): Actor => ({ id, name: id, through: "app", access: personAccess({ userId: id }, [{ project: "default", environments: environments && new Set(environments), permissions: new Set(permissions) }]) });
const mina = someone("mina", ["telemetry:read"]);
const tester = someone("tester", ["telemetry:read", "personal-data:read"], ["STG"]);
const support = someone("support", ["telemetry:read", "personal-data:read"]);
const as = <T>(who: Actor, run: () => T) => asCaller(who, "default", run);

const now = Date.now();
const window = { env: "PRD", from: now - 3_600_000, to: now };
const give = (who: Actor, page: NewShare["page"], over: Partial<NewShare> = {}) => as(who, () => share({ page, ...window, ...over }, who));
const trace: NewShare["page"] = { kind: "trace", id: TRACE };
const tokenOf = (address: string) => address.split("/shared/")[1]!;
const open = async (address: string, who: Actor | null = null, at?: number) => openShared(tokenOf(address), who, at);
const files = () => readdirSync(join(config.dataDir, "snapshots"));
const alias = (id: string, kind: "person" | "account" = "person") => identity(kind, id, "PRD", { project: { id: "default", dataKey: "" }, environments: null });

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  const at = (seconds: number) => `fromUnixTimestamp64Milli(${now - seconds * 1000})`;
  const event = (environment: string, id: string, trace: string) =>
    `('', '${environment}', ${at(60)}, '${id}', '${trace}', 's1', 'api', 'error', 'No card for lea@example.com', map('method', 'POST', 'route.pattern', '/pay', 'status', '500', 'durationMs', '1200', 'kind', 'request', 'user.id', 'user_81', 'workspace.accountId', 'acc_1', 'error.name', 'Refused', 'error.message', 'No card', 'vigie.fingerprint', 'f1'))`;
  await exec(`INSERT INTO logs (Project, Environment, Timestamp, EventId, TraceId, SpanId, ServiceName, SeverityText, Body, LogAttributes) VALUES ${event("PRD", "e1", TRACE)}, ${event("STG", "e2", STAGING)}, ${event("PRD", "e3", BRIEF).replace("'f1'", "'f2'")}`);
  const span = (environment: string, trace: string) => `('', '${environment}', ${at(60)}, '${trace}', 's1', '', 'POST /pay', 'api', 'Error', 1200000000, map('user.id', 'user_81', 'workspace.accountId', 'acc_1', 'http.route', '/pay'))`;
  await exec(`INSERT INTO spans (Project, Environment, Timestamp, TraceId, SpanId, ParentSpanId, SpanName, ServiceName, StatusCode, Duration, SpanAttributes) VALUES ${span("PRD", TRACE)}, ${span("STG", STAGING)}, ${span("PRD", BRIEF)}`);
  db.query("INSERT INTO issues (fingerprint, name, message, service, environment, entry, status, first_seen, last_seen, events, assignee, stack) VALUES ('f1', 'Refused', 'No card', 'api', 'PRD', 'POST /pay', 'open', ?, ?, 1, 'Inès Roche', 'Refused: No card')").run(now - 60_000, now - 60_000);
  db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES ('f1', ?, 'Inès Roche', 'Took it', 'Wrote to lea@example.com')").run(now - 30_000);
  // Their names are in the lines too, where nothing says that they are one.
  db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES ('f1', ?, 'Inès Roche', 'Assigned to Tom Vidal', 'Inès Roche looked first, Tom Vidal goes on')").run(now - 20_000);
  db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES ('f1', ?, 'Tom Vidal', 'Assigned to Inès Roche', '')").run(now - 10_000);
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("a shared copy", () => {
  test("outlives the telemetry it shows", async () => {
    const { address } = await give(ada, { kind: "trace", id: BRIEF });
    for (const table of ["logs", "spans"]) await exec(`ALTER TABLE ${table} DELETE WHERE TraceId = '${BRIEF}' SETTINGS mutations_sync = 1`);
    await expect(give(ada, { kind: "trace", id: BRIEF })).rejects.toThrow("gone");
    expect((await open(address, mina)).page).toMatchObject({ content: { route: "/pay", failed: true } });
  });

  test("shows what the page showed, after the page has changed", async () => {
    const board = as(ada, () => saveDashboard({ title: "Sales", widgets: [{ title: "Requests", type: "stat", sql: "SELECT count() AS n FROM logs WHERE $__timeFilter(Timestamp) AND Environment = $__env" }, { title: "Broken", type: "stat", sql: "SELECT nothing FROM logs" }] as never }, ada));
    const given = await Promise.all([give(ada, trace), give(ada, { kind: "issue", fp: "f1" }), give(ada, { kind: "dashboard", id: board.id }), give(ada, { kind: "chart", of: { dashboard: board.id, chart: "w0" } })]);
    db.query("DELETE FROM dashboards WHERE id = ?").run(board.id);
    const [one, issue, sales, chart] = await Promise.all(given.map(({ address }) => open(address, mina)));
    expect(one).toMatchObject({ title: "POST /pay", env: "PRD", people: "hidden", audience: "team", live: { by: "Ada", page: trace }, page: { kind: "trace", content: { failed: true, route: "/pay" } } });
    expect(issue!.page).toMatchObject({ kind: "issue", content: { issue: { errors: 1, name: "Refused" }, occurrence: { total: 1 } } });
    expect(sales).toMatchObject({ title: "Sales", page: { content: { sheet: [{ h: 132 }], charts: [{ tile: { id: "c0", title: "Requests" }, drawn: { drawing: { is: "number", value: 1 } } }, { drawn: { drawing: { is: "wrong", says: "This could not be read." } } }] } } });
    expect(JSON.stringify(sales)).not.toContain("SELECT");
    expect(chart).toMatchObject({ title: "Requests", page: { content: { chart: { drawn: { drawing: { value: 1 } } } } } });
  });

  test("takes the usual name of an environment, and refuses one nobody has", async () => {
    const { address } = await give(ada, trace, { env: "production" });
    expect((await open(address, ada)).env).toBe("PRD");
    await expect(give(ada, trace, { env: "berlin" })).rejects.toThrow('There is no environment "berlin" here. There is PRD (Prod), STG (Test).');
  });

  test("hides who people are, colleagues included, even when who shares it may see them", async () => {
    const [one, issue] = await Promise.all([give(ada, trace), give(ada, { kind: "issue", fp: "f1" })]);
    const shown = JSON.stringify([await open(one.address, ada), await open(issue.address, ada)]);
    expect(shown).toContain(alias("user_81"));
    expect(shown).toContain(alias("acc_1", "account"));
    expect(shown).not.toMatch(/user_81|acc_1|lea@|Inès|Vidal/);
    expect(shown).toContain("Assigned to a colleague");
  });

  test("hides them from the questions of a dashboard too", async () => {
    const { id } = as(ada, () => saveDashboard({ title: "Who", rows: [{ tiles: [{ id: "who", title: "Lines", span: 12, as: "top", ask: { from: "logs", measure: "count", by: ["user"] } }] }] }, ada));
    const shown = async (page: NewShare["page"]) => JSON.stringify(await open((await give(ada, page, { audience: "anyone" })).address));
    for (const page of [{ kind: "dashboard", id }, { kind: "chart", of: { dashboard: id, chart: "who" } }] as const) {
      const text = await shown(page);
      expect(text).toContain(alias("user_81"));
      expect(text).not.toContain("user_81");
    }
  });

  test("shows people only when asked, by someone who may, to someone who may", async () => {
    await expect(give(mina, trace, { people: "shown" })).rejects.toThrow("See who people are");
    const { address } = await give(ada, trace, { people: "shown" });
    expect(JSON.stringify(await open(address, support))).toContain("user_81");
    await expect(open(address, mina)).rejects.toThrow("has ended");
    await expect(give(ada, trace, { people: "shown", audience: "anyone" })).rejects.toThrow("never shows");
  });

  test("never holds another environment, nor opens for someone who only reads another one", async () => {
    await expect(give(ada, { kind: "trace", id: STAGING })).rejects.toThrow("gone");
    await expect(give(tester, trace)).rejects.toThrow("You may not do this in Prod");
    const { address } = await give(ada, trace);
    await expect(open(address, tester)).rejects.toThrow("has ended");
    expect((await give(tester, { kind: "trace", id: STAGING }, { env: "STG" })).address).toContain("/shared/");
    expect(await as(tester, () => snapshots({}, tester))).toHaveLength(1);
  });

  test("for the team, opens after signing in; for anyone, with the link alone and without what is ours", async () => {
    const team = await give(ada, trace);
    await expect(open(team.address)).rejects.toThrow("Sign in");
    await expect(give(mina, trace, { audience: "anyone" })).rejects.toThrow("Share a frozen copy");
    // What the team writes on it: the ticket, the repository, why it can wait.
    db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES ('f1', ?, 'Vigie', 'Created a Linear issue', 'https://tickets.example/SHOP-12')").run(Date.now());
    const { address } = await give(ada, { kind: "issue", fp: "f1" }, { audience: "anyone" });
    const seen = await open(address);
    expect(JSON.stringify(seen)).toContain("Created a Linear issue");
    expect(JSON.stringify(seen)).not.toContain("tickets.example");
    expect(JSON.stringify(await open((await give(ada, { kind: "issue", fp: "f1" })).address, ada))).toContain("tickets.example");
    expect(seen.live).toBeNull();
    expect(seen.page).toMatchObject({ content: { issue: { source: null, ticket: null, assignee: "A colleague" } } });
    expect(JSON.stringify(seen)).not.toMatch(/Ada|Inès/);
  });

  test("opens only with its whole link", async () => {
    const { address } = await give(ada, trace, { audience: "anyone" });
    const token = tokenOf(address);
    for (const wrong of ["", token.slice(0, 12), token.slice(0, -1), `${token}a`, `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, `${"x".repeat(12)}${token.slice(12)}`, "../../auth-secret"]) await expect(openShared(wrong, null)).rejects.toThrow("has ended");
  });

  test("ends on its day, and its file goes with it", async () => {
    const { id, address, ends } = await give(ada, trace, { days: 2 });
    expect(Math.round((ends - Date.now()) / DAY)).toBe(2);
    await expect(open(address, ada, ends)).rejects.toThrow("has ended");
    expect(files()).toContain(`${id}.json.gz`);
    await forgetSnapshots(ends);
    expect(files()).not.toContain(`${id}.json.gz`);
    await expect(give(ada, trace, { days: 400 })).rejects.toThrow("90 days at most");
  });

  test("is taken back by whoever shared it, or by someone who may share, and both are in the audit log", async () => {
    const mine = await give(mina, trace);
    const theirs = await give(ada, trace);
    await expect(as(mina, () => endShare({ id: theirs.id }, mina))).rejects.toThrow("You may not do this");
    await as(mina, () => endShare({ id: mine.id }, mina));
    await as(ada, () => endShare({ id: theirs.id }, ada));
    await expect(open(mine.address, ada)).rejects.toThrow("has ended");
    expect(files().filter((name) => name.startsWith(mine.id) || name.startsWith(theirs.id))).toEqual([]);
    expect(db.query("SELECT action, actor_name AS who FROM audit_event WHERE target_id = ? ORDER BY id").all(mine.id)).toEqual([{ action: "Shared a page", who: "mina" }, { action: "Ended a shared page", who: "mina" }]);
  });

  test("shows a public link only to those who could end it", async () => {
    const { id, address } = await give(ada, trace, { audience: "anyone" });
    const row = async (who: Actor) => (await as(who, () => snapshots({}, who))).find((one) => one.id === id);
    expect(await row(ada)).toMatchObject({ address, mayEnd: true });
    expect(await row(mina)).toMatchObject({ address: null, mayEnd: false });
  });

  test("is found by the person in it, named or not", async () => {
    for (const { id } of await as(ada, () => snapshots({}, ada))) await dropSnapshot(id);
    const [hidden, shown] = await Promise.all([give(ada, trace), give(ada, trace, { people: "shown" })]);
    const about = async (person: string) => (await as(ada, () => snapshots({ person }, ada))).map(({ id }) => id).toSorted();
    expect(await about("user_81")).toEqual([hidden.id, shown.id].toSorted());
    expect(await about("acc_1")).toEqual([hidden.id, shown.id].toSorted());
    expect(await about("user_8")).toEqual([]);
    await expect(as(mina, () => snapshots({ person: "user_81" }, mina))).rejects.toThrow("See who people are");
  });

  test("follows the organisation's rule, for the links already sent too", async () => {
    const [team, anyone] = await Promise.all([give(ada, trace), give(ada, trace, { audience: "anyone" })]);
    const rule = (sharing: "off" | "team" | "anyone") => setPolicy(authDb, ada, { sharing });
    expect(as(mina, () => sharingHere({ env: "PRD" }, mina))).toEqual({ on: true, anyone: false, people: false, days: 7, mostDays: 90 });
    rule("team");
    await expect(give(ada, trace, { audience: "anyone" })).rejects.toThrow("only shared with people who can sign in");
    await expect(open(anyone.address)).rejects.toThrow("Sign in");
    expect((await open(anyone.address, mina)).title).toBe("POST /pay");
    rule("off");
    await expect(give(ada, trace)).rejects.toThrow("turned off");
    await expect(open(team.address, ada)).rejects.toThrow("has ended");
    expect(as(ada, () => sharingHere({ env: "PRD" }, ada)).on).toBe(false);
    rule("anyone");
    expect((await open(team.address, ada)).title).toBe("POST /pay");
  });

  test("can be made and ended by a program", async () => {
    const call = async (path: string, body: object) => (await dispatch(new Request(`https://vigie.example${path}`, { method: "POST", body: JSON.stringify(body) }), new URL(`https://vigie.example${path}`), ada)).json() as Promise<{ id: string; address: string }>;
    const { id, address } = await call("/api/snapshots", { page: trace, ...window });
    expect((await open(address, ada)).title).toBe("POST /pay");
    expect(await call("/api/snapshots/end", { id })).toEqual({ ok: true } as never);
  });
});
