import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { evaluateAlerts, notifyChannels } from "../../server/alerts.ts";
import { config } from "../../server/config.ts";
import { unreached } from "../../server/sending.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { db } from "../../server/state/db.ts";

/** An alert reaches people, whatever its channel does. Real rules on a real ClickHouse, and webhooks that fail when asked to. */
const CH = process.env.CLICKHOUSE_URL;
type Message = { to: string; tone: string; title: string; summary: string };
let got: Message[] = [];
let down = new Set<string>();
let hooks: ReturnType<typeof Bun.serve>;
const START = new Date("2026-03-02T03:00:00Z").getTime();
let now = START;

const says = (value: string) => JSON.stringify({ when: { source: "sql", sql: `SELECT ${value} AS v` }, above: 5, window: "5m" });
const addAlert = (id: string, value: string) => db.query("INSERT INTO alerts (id, project_id, name, family, rule, managed_in) VALUES (?, 'default', ?, 'Test', ?, 'app')").run(id, id, says(value));
const set = (id: string, value: string) => db.query("UPDATE alerts SET rule = ? WHERE id = ?").run(says(value), id);
const addChannel = (name: string) => db.query("INSERT INTO channels (allow_private, id, project_id, name, kind, target) VALUES (1, ?, 'default', ?, 'webhook', ?)").run(name, name, `http://127.0.0.1:${hooks.port}/${name}`);
const told = (alert: string) => db.query<{ notified: number }, [string]>("SELECT notified FROM incidents WHERE alert_id = ? ORDER BY id DESC").get(alert)?.notified;
const heard = (to: string) => got.filter((one) => one.to === to).map(({ title }) => title);
/** One turn of the clock, as the server makes one every 30 seconds. */
async function turns(n: number) {
  for (let i = 0; i < n; i++) {
    setSystemTime((now += 31_000));
    await forVigie(evaluateAlerts);
  }
}

beforeAll(async () => {
  if (!CH) return;
  await exec(`CREATE DATABASE IF NOT EXISTS ${config.clickhouse.database}`, { withDatabase: false });
  hooks = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(request) {
      const to = new URL(request.url).pathname.slice(1);
      if (down.has(to)) return new Response("no", { status: 500 });
      got.push({ to, ...((await request.json()) as Omit<Message, "to">) });
      return new Response("ok");
    },
  });
});
beforeEach(() => {
  for (const table of ["alerts", "incidents", "channels"]) db.exec(`DELETE FROM ${table}`);
  try {
    db.exec("DELETE FROM outbox");
  } catch {}
  got = [];
  down = new Set();
  setSystemTime((now = START));
});
afterEach(() => void setSystemTime());
afterAll(async () => {
  if (!CH) return;
  await hooks.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("an alert reaches people", () => {
  test("a channel that has a bad minute gets the message once it is back, and only once", async () => {
    addChannel("slack");
    addChannel("pager");
    addAlert("checkout", "9");
    down.add("slack");
    await turns(3);
    expect(heard("pager")).toEqual(["checkout is firing"]);
    expect(heard("slack")).toEqual([]);
    expect(unreached("checkout")).toEqual([expect.objectContaining({ channel: "slack", title: "checkout is firing" })]);
    down.clear();
    await turns(6);
    expect([heard("pager"), heard("slack")]).toEqual([["checkout is firing"], ["checkout is firing"]]);
  }, 30_000);

  test("nobody was told until a channel answered", async () => {
    addChannel("slack");
    addAlert("checkout", "9");
    down.add("slack");
    await turns(3);
    expect(told("checkout")).toBe(0);
    down.clear();
    await turns(6);
    expect(told("checkout")).toBe(1);
    expect(heard("slack")).toEqual(["checkout is firing"]);
  }, 30_000);

  test("a recovery is sent again too, and the message it makes useless is not", async () => {
    addChannel("slack");
    addAlert("checkout", "9");
    down.add("slack");
    await turns(3);
    set("checkout", "1");
    await turns(3);
    down.clear();
    await turns(8);
    expect(heard("slack")).toEqual(["checkout recovered"]);
    expect(got[0]!.summary).toContain("after");
  }, 30_000);

  test("without a channel nobody is told, and the first one added hears of what still fires", async () => {
    addAlert("checkout", "9");
    await turns(4);
    expect(told("checkout")).toBe(0);
    addChannel("slack");
    await turns(3);
    expect(heard("slack")).toEqual(["checkout is firing"]);
    expect(told("checkout")).toBe(1);
  }, 30_000);

  test("alerts that cannot be checked are said once, together, and so is their return", async () => {
    addChannel("slack");
    for (const id of ["checkout", "labels"]) addAlert(id, "nothing_like_this");
    await turns(5);
    expect(heard("slack")).toEqual([]);
    await turns(12);
    expect(heard("slack")).toEqual(["Vigie cannot check 2 alerts"]);
    expect(got[0]!.summary).toContain("nothing_like_this");
    for (const id of ["checkout", "labels"]) set(id, "1");
    await turns(3);
    expect(heard("slack")).toEqual(["Vigie cannot check 2 alerts", "Vigie checks 2 alerts again"]);
  }, 30_000);

  test("a test message is never kept: whoever sent it sees that it failed", async () => {
    addChannel("slack");
    down.add("slack");
    expect(await notifyChannels({ tone: "info", title: "Test", summary: "Nothing is wrong." })).toMatchObject({ sent: 0, results: [{ name: "slack", ok: false }] });
    down.clear();
    await turns(3);
    expect(heard("slack")).toEqual([]);
  }, 30_000);
});
