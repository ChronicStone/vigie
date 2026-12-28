import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { personAccess } from "../../server/access/can.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { lookOf } from "../../server/api/agents-page.ts";
import { auditEntry, auditList, differences } from "../../server/api/audit-page.ts";
import { asCaller } from "../../server/api/caller.ts";
import { config } from "../../server/config.ts";
import { commentOf, fixText, verdictOf, worseText } from "../../server/github/words.ts";
import { changeChannel, channelsPage, tellWith } from "../../server/api/channels-page.ts";
import { type Actor } from "../../server/api/http.ts";
import { changeMyName } from "../../server/api/you-page.ts";
import { audit } from "../../server/state/audit.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { partsOf } from "../../web/src/settings/comment.tsx";
import { owner, startAccounts } from "../support/new-server.ts";

const ada: Actor = { ...owner, id: "ada", through: "app" };
const as = <T>(run: () => T) => asCaller(ada, DEFAULT_PROJECT, run);
beforeAll(async () => void (await startAccounts()));

describe("who hears what", () => {
  const told = (name: string) => as(() => channelsPage()).alerts.find((alert) => alert.name === name)!.tells;
  beforeEach(() => {
    for (const [id, name, kind, target] of [["c1", "On call", "slack", "https://hooks.slack.example/services/T0/B0/verysecret"], ["c2", "Shop", "email", "shop@comptoir-lune.example"]]) db.query("INSERT INTO channels (id, project_id, name, kind, target) VALUES (?, 'default', ?, ?, ?)").run(id!, name!, kind!, target!);
    db.query("INSERT INTO alerts (id, project_id, name, family, rule, managed_in) VALUES ('a1', 'default', 'Late', 'Test', ?, 'app')").run(JSON.stringify({ when: { source: "sql", sql: "SELECT 1 AS v" }, above: 5, window: "5m" }));
  });
  afterEach(() => void db.exec("DELETE FROM channels WHERE id IN ('c1', 'c2'); DELETE FROM alerts WHERE id = 'a1'; DELETE FROM audit_event"));

  test("an alert that names nobody tells everybody, those made later too", () => {
    expect(told("Late")).toEqual(["On call", "Shop"]);
    as(() => tellWith({ alert: "a1", channels: ["Shop"] }, ada));
    expect(told("Late")).toEqual(["Shop"]);
    as(() => tellWith({ alert: "a1", channels: ["Shop", "On call"] }, ada));
    expect(JSON.parse(db.query<{ rule: string }, []>("SELECT rule FROM alerts WHERE id = 'a1'").get()!.rule)).not.toHaveProperty("notify");
    expect(() => as(() => tellWith({ alert: "a1", channels: [] }, ada))).toThrow("at least one channel");
  });

  test("the address of a webhook opens the channel, so neither the page nor the audit log says it", () => {
    as(() => changeChannel({ id: "c1", target: "https://hooks.slack.example/services/T0/B0/othersecret" }, ada));
    expect(JSON.stringify([as(() => channelsPage()), auditList({}), auditEntry(auditList({}).rows[0]!.id)])).not.toMatch(/verysecret|othersecret/);
    expect(as(() => channelsPage()).channels[0]).toMatchObject({ name: "On call", to: "hooks.slack.example", sent: 0, refused: null });
  });

  test("the page knows when no e-mail address can work, so it offers none", () => {
    const had = config.smtpUrl;
    try {
      for (const smtpUrl of ["", "smtp://mail.example"]) {
        config.smtpUrl = smtpUrl;
        expect(as(() => channelsPage()).canMail).toBe(smtpUrl !== "");
      }
    } finally {
      config.smtpUrl = had;
    }
  });
});

describe("the audit log, as Settings shows it", () => {
  afterEach(() => void db.exec("DELETE FROM audit_event"));

  test("access, changes and refusals are three lists, and what is refused is counted in all", () => {
    audit(ada, "Changed the access of", { permission: "people:manage", target: { type: "person", name: "Noor" } });
    audit(ada, "Paused an alert", { permission: "alerts:write", at: { project: DEFAULT_PROJECT }, target: { type: "alert", name: "Late" } });
    audit(ada, "Replayed a job", { permission: "tasks:act", result: "refused" });
    const did = (kind?: "access" | "changes" | "refused") => auditList({ kind }).rows.map((line) => line.did);
    expect(did()).toHaveLength(3);
    expect(did("refused")).toEqual(["Replayed a job"]);
    expect(did("access")).toEqual(["Changed the access of"]);
    expect(did("changes")).toContain("Paused an alert");
    expect(auditList({})).toMatchObject({ refused: 1, actors: [{ name: "Ada", type: "person" }] });
  });

  test("a page that stops inside a day says how much that day holds, for who is looking", () => {
    // 23:30 and 00:30 in Paris are the same day in London.
    const [late, early] = [Date.UTC(2026, 11, 27, 22, 30), Date.UTC(2026, 11, 27, 23, 30)];
    for (const at of [late, late, late, early, early]) {
      audit(ada, "Paused an alert", { permission: "alerts:write" });
      db.query("UPDATE audit_event SET at = ? WHERE id = (SELECT max(id) FROM audit_event)").run(at);
    }
    expect(auditList({ limit: 1, zone: "Europe/Paris" }).lastDay).toBe(2);
    expect(auditList({ limit: 1, zone: "Europe/London" }).lastDay).toBe(5);
    expect(auditList({ limit: 1, zone: "Europe/Paris", from: early + 1 }).rows).toEqual([]);
    expect(auditList({ zone: "Europe/Paris" }).lastDay).toBeUndefined();
  });

  test("shows only what differs, inside a thing kept as text too", () => {
    expect(differences("rule", { before: '{"above":5,"window":"5m"}', after: '{"above":8,"window":"5m"}' })).toEqual([{ field: "rule.above", before: "5", after: "8" }]);
    expect(differences("rights", { before: null, after: ["issues:write", "sql:run"] })).toEqual([{ field: "rights", before: null, after: "issues:write, sql:run" }]);
    expect(differences("name", { before: "Late", after: "Late" })).toEqual([]);
    // Cut short when it was kept: no longer JSON, shown as it is.
    expect(differences("rule", { before: null, after: '{"above":5,"wi' })).toEqual([{ field: "rule", before: null, after: '{"above":5,"wi' }]);
  });
});

test("what an agent looked at is said with names, even when its call was cut short", () => {
  expect(lookOf("now", "{}").says).toBe("What is wrong now");
  expect(lookOf("open", '{"id":"provider:Parcelo"}')).toEqual({ says: "Parcelo", asked: "", kind: "provider", to: "/services/providers/Parcelo" });
  expect(lookOf("find", '{"what":"runs","query":"state:failed"}')).toEqual({ says: "Runs", asked: "state:failed", kind: "runs" });
  expect(lookOf("sql", '{"sql":"SELECT 1"}')).toMatchObject({ asked: "SELECT 1" });
  expect(lookOf("find", '{"what":"runs","query":"sta').says).toBe("Telemetry");
});

test("a name is changed by the person who has it, never by an agent or a key", () => {
  authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('noor', 'Noor', 'noor@comptoir-lune.example', 1, '2026-01-01', '2026-01-01')").run();
  const noor: Actor = { id: "noor", name: "Noor", through: "app", access: personAccess({ userId: "noor" }, []) };
  changeMyName("Noor Haddad", noor);
  expect(authDb.query("SELECT name FROM user WHERE id = 'noor'").get()).toEqual({ name: "Noor Haddad" });
  authDb.query("DELETE FROM user WHERE id = 'noor'").run();
  expect(() => changeMyName("Someone", { ...noor, through: "mcp" })).toThrow("Only someone signed in");
});

test("a comment on GitHub is read as Vigie writes it: its changes in rows, its code with its numbers, its release on its title", () => {
  const calls = { calls: 1000, failed: 0, p95: 310, queries: 3 };
  const lines = [81, 82, 83, 84, 85, 86, 87].map((n) => ({ n, text: n === 84 ? "- `````" : `line ${n}` }));
  const broke = [
    { kind: "route", method: "POST", label: "/orders/:id/pay", failing: true, queries: false, before: { ...calls, failed: 1 }, after: { ...calls, failed: 42 }, issue: { fp: "a1", title: "Card refused twice", isNew: true }, source: { path: "app/orders/pay.ts", line: 84, lines } },
    { kind: "route", method: "GET", label: "/sessions/:id", failing: false, queries: false, before: calls, after: { ...calls, p95: 2400 }, issue: null },
    { kind: "provider", method: "", label: "Parcelo /ship", failing: false, queries: true, before: { ...calls, calls: 0 }, after: { ...calls, queries: 14 }, issue: null },
  ];
  const verdict = verdictOf({ version: "b673c1aa0f4d2b9e8c7a6f5e4d3c2b1a0f9e8d7c", broke, brokeInAll: 5, news: [], before: calls, after: calls } as never);
  const [title, changes, code, others, holds, fix] = partsOf(commentOf([worseText(verdict, "b673c1aa0f4d2b9e8c7a6f5e4d3c2b1a0f9e8d7c", [2, 3]), fixText({ issue: "b2", title: "Stock goes below zero", state: "holds", says: "0 errors in 9,140 runs" }, false)]));
  expect(title).toEqual({ title: "b673c1a made 5 things worse", to: expect.stringContaining("/services/releases/b673c1aa0f4d2b9e8c7a6f5e4d3c2b1a0f9e8d7c") });
  expect(changes).toEqual({ changes: [
    { name: "POST /orders/:id/pay", says: "Fails 4.2%", whole: "Of its calls", bad: true, was: "was 0.1%", issue: { title: "Card refused twice", to: expect.stringContaining("/issues/a1"), isNew: true } },
    { name: "GET /sessions/:id", says: "Takes 2.4 s", whole: "The slowest 5%", bad: true, was: "was 310 ms", issue: undefined },
    { name: "Parcelo /ship", says: "14 queries", whole: "A call", bad: true, was: "new", issue: undefined },
    { says: "and 2 more" },
  ] });
  expect(code).toEqual({ source: { path: "app/orders/pay.ts", line: 84, from: 82, lines: ["line 82", "line 83", "- `````", "line 85", "line 86"] } });
  expect([others, holds, fix]).toEqual([{ text: "Released with #2, #3." }, { title: "The fix holds", isNext: true }, { text: expect.stringMatching(/^\[`Stock goes below zero`\]\(.+\/issues\/b2\)\. 0 errors in 9,140 runs\.$/) }]);
  const news = verdictOf({ version: "b673c1aa0f4d2b9e8c7a6f5e4d3c2b1a0f9e8d7c", broke: [], brokeInAll: 0, news: [{ fp: "a1", title: "Late", back: true, n: 1 }, { fp: "a2", title: "Slow", back: false, n: 3 }], before: calls, after: calls } as never);
  expect(partsOf(worseText(news, "b673c1aa0f4d2b9e8c7a6f5e4d3c2b1a0f9e8d7c", []))[1]).toEqual({ changes: [{ issue: { title: "Late", to: expect.any(String), isNew: false }, says: "Came back", bad: true, was: undefined }, { issue: { title: "Slow", to: expect.any(String), isNew: false }, says: "New", bad: false, was: "3 times" }] });
});
