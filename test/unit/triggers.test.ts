import { Database } from "bun:sqlite";
import { beforeEach, expect, spyOn, test } from "bun:test";
import { copyFileSync, mkdtempSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { db } from "../../server/state/db.ts";
import { upgrade } from "../../server/state/migrations/run.ts";
import { VIGIE_MIGRATIONS } from "../../server/state/migrations/vigie.ts";
import { heldBy, heldInPast, MOST_IN_ALL } from "../../server/triggers/limits.ts";
import { toldBy, triggersOf } from "../../server/triggers/model.ts";
import { inTurn, isAbout } from "../../server/triggers/react.ts";
import { busyWith, type Session, TOO_LATE } from "../../server/triggers/sessions.ts";

const DAY = 86_400_000;
const MINUTE = 60_000;
const now = Date.now();
beforeEach(() => {
  for (const table of ["channels", "triggers", "alerts", "agent_session"]) db.exec(`DELETE FROM ${table}`);
});
const channel = (name: string, kind = "webhook") => db.query("INSERT INTO channels (id, project_id, name, kind, target) VALUES (?1, 'default', ?1, ?2, 'https://x.test')").run(name, kind);
const alert = (id: string, rule: object) => db.query("INSERT INTO alerts (id, project_id, name, family, rule) VALUES (?1, 'default', ?1, 'x', ?2)").run(id, JSON.stringify(rule));
const keep = (id: string, tells: string[] | null, { on = true, only = {}, when = "alert.fired" } = {}) =>
  db.query("INSERT INTO triggers (project_id, id, name, at_moment, only_if, tells, is_on, since, created_by, created_at) VALUES ('default', ?1, ?1, ?2, ?3, ?4, ?5, 0, 'ada', 0)").run(id, when, JSON.stringify(only), tells && JSON.stringify(tells), on ? 1 : 0);
const told = (id: string, notify?: string | string[]) => toldBy({ id, project_id: "default" }, { notify });

const event = { about: "a", kind: "issue.new", at: now };
test("one issue starts one agent a week, and again when it came back", () => {
  const before = (ago: number, kind = "issue.new") => heldBy(event, { mine: [{ about: "a", kind, at: now - ago }], all: [] }, { aDay: 3 });
  expect([before(6 * DAY), before(8 * DAY), before(6 * DAY, "issue.came_back")]).toEqual(["same", null, null]);
});
test("a day has its limit, for one trigger and for all of them", () => {
  const some = (n: number, ago = MINUTE) => Array.from({ length: n }, (_, i) => ({ about: `${i}`, kind: "issue.new", at: now - ago }));
  expect([2, 3].map((n) => heldBy(event, { mine: some(n), all: some(n) }, { aDay: 3 }))).toEqual([null, "enough today"]);
  expect(heldBy(event, { mine: some(3, DAY), all: some(MOST_IN_ALL, DAY) }, { aDay: 3 })).toBeNull();
  expect(heldBy(event, { mine: [], all: some(MOST_IN_ALL) }, { aDay: 3 })).toBe("enough in all");
});
test("an agent never starts over what its own fix broke", () => {
  expect(heldBy({ ...event, ownFix: true }, { mine: [], all: [] }, { aDay: 3 })).toBe("own fix");
});
test("the past is held by the same rule, whatever its order", () => {
  const past = [3, 1, 2, 0].map((hours) => ({ about: `${hours}`, kind: "issue.new", at: now + hours * 60 * MINUTE, size: hours + 1 }));
  expect(heldInPast(past, { limits: { aDay: 2 } }).map(({ about, held }) => [about, held])).toEqual([["0", null], ["1", null], ["2", "enough today"], ["3", "enough today"]]);
  // What is too small counts for nothing.
  expect(heldInPast(past, { over: 1, limits: { aDay: 2 } }).map(({ held }) => held)).toEqual(["small", null, null, "enough today"]);
  expect(heldInPast(past, { limits: null }).every(({ held }) => held === null)).toBe(true);
});

test("what waits for a number is counted in its turn, however many wait", () => {
  const waiting = Array.from({ length: 5 }, (_, i) => ({ id: i + 1 }));
  const seen: number[][] = [];
  for (let after = 0, i = 0; i < 3; i++) { const now = inTurn(waiting, after, 2).map(({ id }) => id); seen.push(now); after = now.at(-1)!; }
  expect(seen).toEqual([[1, 2], [3, 4], [5, 1]]);
  expect(inTurn(waiting, 3, 5)).toHaveLength(5);
});

test("a trigger is about what it names, and nothing else", () => {
  const issue = { name: "WrongTotal", service: "checkout" };
  const about = (only: object, when = "issue.new" as const) => isAbout({ when, only }, { kind: "issue.new", about: "a" }, issue);
  expect([about({}), about({ service: "checkout" }), about({ error: "WrongTotal", service: "checkout" })]).toEqual([true, true, true]);
  expect([about({ service: "search" }), about({ error: "Other" }), about({ alert: "slow" }), about({}, "alert.fired" as never)]).toEqual([false, false, false, false]);
});

test("what an alert told before, it tells still, and its trigger shows it", () => {
  for (const name of ["ops", "pager"]) channel(name);
  alert("slow", { notify: "ops" });
  alert("down", { notify: ["ops", "pager"] });
  alert("quiet", {});
  expect([told("slow", "ops"), told("down", ["ops", "pager"]), told("quiet")]).toEqual([["ops"], ["ops", "pager"], []]);
  expect(triggersOf("default").filter(({ from }) => from === "alert").map(({ id, tells }) => [id, tells])).toEqual([["alert:down", ["ops", "pager"]], ["alert:slow", ["ops"]]]);
});
test("a trigger adds to what an alert tells, and turning off everyone leaves only who was named", () => {
  for (const name of ["ops", "pager"]) channel(name);
  keep("t", ["pager"], { only: { alert: "slow" } });
  expect([told("slow", "ops"), told("other", "ops")]).toEqual([["ops", "pager"], ["ops"]]);
  keep("usual-alerts", null, { on: false });
  expect([told("slow"), told("other"), told("other", "ops")]).toEqual([["pager"], null, ["ops"]]);
});
test("an alert that names an agent by mistake still tells people", () => {
  channel("T3 Code", "t3");
  channel("ops");
  expect([told("slow", "T3 Code"), told("slow", ["T3 Code", "ops"])]).toEqual([[], ["ops"]]);
});

const started = (over: Partial<Session> = {}) => {
  const row = { id: "ses_1", project_id: "default", environment: "PRD", kind: "issue.new", about_kind: "issue", about: "a", channel_id: "t3", agent: "T3 Code", acts_for: "ada", created_at: now, sent_at: null, heard_at: null, last_at: null, ended_at: null, state: null, refused: null, next_try: null, ...over };
  db.exec("DELETE FROM agent_session");
  db.query(`INSERT INTO agent_session (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...(Object.values(row) as string[]));
};
test("an agent does one thing at a time, and one that never answered does not block it for ever", () => {
  const busy = (later: number) => busyWith("t3", now + later) !== null;
  started({ sent_at: now });
  expect([busy(MINUTE), busy(TOO_LATE + MINUTE)]).toEqual([true, false]);
  started({ sent_at: now, heard_at: now, state: "working" });
  expect([busy(110 * MINUTE), busy(130 * MINUTE)]).toEqual([true, false]);
  started({ sent_at: now, heard_at: now, state: "fix", ended_at: now + MINUTE });
  expect(busy(2 * MINUTE)).toBe(false);
});

test("a store that exists keeps its channels, and starts nothing over its past", () => {
  spyOn(console, "warn").mockImplementation(() => {});
  const file = join(mkdtempSync(join(homedir(), "vigie-triggers-")), "vigie.db");
  copyFileSync(join(import.meta.dir, "../fixtures/v1/vigie.db"), file);
  const old = new Database(file);
  const step = VIGIE_MIGRATIONS.findIndex(({ name }) => name.startsWith("triggers, agents"));
  upgrade(old, VIGIE_MIGRATIONS.slice(0, step));
  old.exec("DELETE FROM channels; INSERT INTO channels (id, name, kind, target) VALUES ('c', 'ops', 'slack', 'https://x.test'); INSERT INTO happening (project_id, environment, kind, about, at, readable_at) VALUES ('default', 'PRD', 'issue.new', 'a', 1, 2)");
  upgrade(old, VIGIE_MIGRATIONS);
  expect(old.query("SELECT name, kind, key_hash FROM channels").all()).toEqual([{ name: "ops", kind: "slack", key_hash: null }]);
  expect(old.query("SELECT count(*) AS n FROM happening WHERE settled_at IS NULL").get()).toEqual({ n: 0 });
  old.close();
});
