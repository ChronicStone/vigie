import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { type Actor } from "../../server/api/http.ts";
import { issueList, judgeIssues, updateIssues } from "../../server/api/issues.ts";
import { updateIssue } from "../../server/api/reliability.ts";
import { HERE, type Origin } from "../../server/ingest/origin.ts";
import { accept, flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** What the Issues list puts first, and what it says of all that is open. Real errors on a real ClickHouse. */
const CH = process.env.CLICKHOUSE_URL;
const HOUR = 3_600_000;
const now = Date.now();
const HOME: Origin = { ...HERE, environment: "PRD" };
const week = { env: "PRD", from: now - 7 * 24 * HOUR, to: now + 60_000 };
const actor: Actor = { ...owner, id: "ada", through: "app" };

const kv = (fields: Record<string, string>) => Object.entries(fields).map(([key, stringValue]) => ({ key, value: { stringValue } }));
let sent = 0;
/** `name` failed once for each of these customers, that many hours ago. */
const failed = (name: string, ago: number, customers: string[]) =>
  accept("logs", { resourceLogs: [{ resource: { attributes: kv({ "service.name": "api", "service.version": "1.4.0" }) }, scopeLogs: [{ logRecords: customers.map((customer) => ({ timeUnixNano: `${now - ago * HOUR + sent++}000000`, severityText: "ERROR", body: { stringValue: name }, attributes: kv({ "error.name": name, "error.message": name, "user.id": customer }) })) }] }] }, HOME);
const list = async (more: Partial<Parameters<typeof issueList>[0]> = {}) => (await flushAll(), forVigie(() => issueList({ ...week, ...more }, actor)));
const fpOf = (name: string) => db.query<{ fp: string }, [string]>("SELECT fingerprint AS fp FROM issues WHERE name = ?").get(name)!.fp;
const agentOn = (name: string, fields: { state: string; pull?: number; ended?: number }) =>
  db.query("INSERT INTO agent_session (id, project_id, environment, kind, about_kind, about, channel_id, agent, acts_for, created_at, sent_at, heard_at, ended_at, state, pull, pull_url) VALUES (?, 'default', 'PRD', 'issue.new', 'issue', ?, 'c', 'Fixer', 'ada', ?, ?, ?, ?, ?, ?, ?)").run(crypto.randomUUID(), fpOf(name), now, now, now, fields.ended ?? null, fields.state, fields.pull ?? null, fields.pull ? `https://github.com/shop/api/pull/${fields.pull}` : null);

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);
beforeEach(async () => {
  for (const table of ["issues", "issue_parts", "issue_splits", "issue_activity", "agent_session"]) db.exec(`DELETE FROM ${table}`);
  if (!CH) return;
  await flushAll();
  for (const table of ["logs", "spans"]) await exec(`TRUNCATE TABLE ${table}`);
  failed("QuietError", 100, ["a", "b", "c", "d"]);
  failed("OldError", 120, ["a"]);
  failed("OldError", 5, ["a", "b", "c"]);
  failed("StillError", 121, ["a"]);
  failed("StillError", 0.2, ["b"]);
  failed("FreshError", 0.1, ["e"]);
});

describe.skipIf(!CH)("the Issues list", () => {
  test("what goes on comes first, then what began today, then the rest; what still happens is over what hit more", async () => {
    const { rows } = await list();
    expect(rows.map(({ title, group }) => [title, group])).toEqual([["StillError", "active"], ["OldError", "active"], ["FreshError", "new"], ["QuietError", "quiet"]]);
  });
  test("a customer that met several of them is one, and a search changes the list but not what is open", async () => {
    const { open, counts, rows } = await list({ q: "quieterror" });
    expect(rows).toHaveLength(1);
    expect(counts).toEqual({ open: 1, mine: 0, expected: 0, fixed: 0 });
    expect(open).toMatchObject({ customers: 5, groups: { new: 1, active: 2, quiet: 1 } });
  });
  test("mine is what of the open ones was given to whoever asks", async () => {
    await flushAll();
    updateIssue({ fp: fpOf("OldError"), assignee: actor.name }, actor);
    updateIssue({ fp: fpOf("QuietError"), assignee: "Grace" }, actor);
    const mine = await list({ view: "mine" });
    expect([mine.counts.mine, mine.rows.map(({ title }) => title)]).toEqual([1, ["OldError"]]);
    expect((await forVigie(() => issueList({ ...week, view: "mine" }))).rows).toEqual([]);
  });
  test("each row has the last agent on it, and a fix that waits is not one at work", async () => {
    await flushAll();
    agentOn("OldError", { state: "fix", pull: 41, ended: now });
    agentOn("StillError", { state: "working" });
    const { rows, open } = await list();
    const on = Object.fromEntries(rows.map(({ title, agent }) => [title, agent && [agent.word, agent.pull]]));
    expect(on).toEqual({ FreshError: null, QuietError: null, OldError: ["Fix ready", 41], StillError: ["Working", undefined] });
    expect(open.fixes).toEqual({ ready: 1, running: 1 });
    expect(open.waits).toEqual({ pull: 41, url: "https://github.com/shop/api/pull/41" });
  });
  test("all that is open is counted by day, and by whether someone has it", async () => {
    await flushAll();
    updateIssue({ fp: fpOf("OldError"), assignee: actor.name }, actor);
    const { open, rows } = await list();
    expect(open.taken).toBe(1);
    expect(open.errors).toHaveLength(rows[0]!.trend.length);
    expect(open.errors.reduce((sum, n) => sum + n, 0)).toBe(rows.reduce((sum, { n }) => sum + n, 0));
  });
  test("a month that ends today has one bar a day", async () => {
    const midnight = new Date().setHours(0, 0, 0, 0);
    const { open, rows } = await list({ from: midnight - 29 * 24 * HOUR });
    expect([open.start, open.step]).toEqual([midnight - 29 * 24 * HOUR, 24 * HOUR]);
    const today = rows.find(({ title }) => title === "FreshError")!.trend;
    expect(today.slice(new Date(now - 0.1 * HOUR).getDate() === new Date().getDate() ? 29 : 28)[0]).toBe(1);
  });
  test("what is said of many goes on past one that is gone, and once more writes no second line of history", async () => {
    await flushAll();
    const [a, b, gone, d] = ["StillError", "OldError", "QuietError", "FreshError"].map(fpOf) as [string, string, string, string];
    db.query("DELETE FROM issues WHERE fingerprint = ?").run(gone);
    const fps = [a, b, gone, d];
    const count = (table: "issue_activity" | "verdicts" | "audit") => db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n;
    const twice = async (press: () => unknown) => {
      expect(await press()).toEqual({ all: 4, gone: 1 });
      const written = [count("issue_activity"), count("verdicts"), count("audit")];
      expect(await press()).toEqual({ all: 4, gone: 1 });
      expect([count("issue_activity"), count("verdicts"), count("audit")]).toEqual(written);
    };
    const said = () => db.query<{ fp: string; action: string }, []>("SELECT fingerprint AS fp, action FROM issue_activity ORDER BY id").all().map(({ fp, action }) => [fp, action]);
    await twice(() => updateIssues({ fps, assignee: "Grace" }, actor));
    await twice(() => forVigie(() => judgeIssues({ fps, verdict: "expected", note: "The supplier is away" }, actor)));
    await twice(() => forVigie(() => judgeIssues({ fps, verdict: "fixed" }, actor)));
    expect(said()).toEqual(["Assigned to Grace", "Said it is expected", "Resolved"].flatMap((action) => [a, b, d].map((fp) => [fp, action])));
    // Another reason is another word on it. Alone, one that is gone is a refusal.
    await forVigie(() => judgeIssues({ fps: [a], verdict: "expected", note: "The bank is closed" }, actor));
    expect(said().at(-1)).toEqual([a, "Said it is expected"]);
    await expect(forVigie(() => judgeIssues({ fps: [gone], verdict: "fixed" }, actor))).rejects.toThrow("This issue does not exist.");
  });
});
