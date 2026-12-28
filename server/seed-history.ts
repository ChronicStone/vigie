import { seedReleases } from "./seed-releases.ts";
import { releaseSql } from "./seed-versions.ts";
import { seedBoards } from "./seed-boards.ts";
import { seedSending } from "./seed-sending.ts";
import type { AlertRule } from "../sdk/v1.ts";
import { syncCodeAlerts } from "./alerts.ts";
import { firingsOf } from "./api/alerts.ts";
import { syncCodeMonitors } from "./api/uptime.ts";
import { loadExtensions, registry } from "./extensions/index.ts";
import { exec, query, whenFree } from "./lib/clickhouse.ts";
import type { Arrived } from "./seed-delivery.ts";
import { db } from "./state/db.ts";
import { saveProjectSetting } from "./state/project-settings.ts";

/**
 * The four weeks before the day that seed() sent, so that a comparison with last week, a trend and the record of an alert have
 * something behind them. The days are copies of the calm hours of that one day, made inside ClickHouse. Then what went wrong in
 * them is added, and what Vigie and the people of the shop did about it is written in vigie.db. Run by the demo only.
 */
const MINUTE = 60_000;
const DAY = 86_400_000;
const DAYS = 28;
/** Today's trouble starts later than this. */
const CALM = 75 * MINUTE;
const TEAM = { tom: "Tom Vidal", ines: "Inès Roche", salome: "Salomé Kern" };

const sql = (at: number) => `toDateTime('${new Date(at).toISOString().slice(0, 19).replace("T", " ")}', 'UTC')`;

async function copyDays(environment: string, now: number) {
  const env = `Environment = '${environment.replaceAll("'", "")}'`;
  const calmEnd = now - CALM;
  for (const [table, time, also] of [["req_1m", "Minute", "LastSeen"], ["task_1m", "Minute", ""], ["query_1m", "Minute", "LastSeen"], ["metrics_gauge", "TimeUnix", ""], ["metrics_sum", "TimeUnix", ""]] as const) {
    const moved = (by: string) => `* REPLACE (${[time, also].filter(Boolean).map((column) => `${column} - toIntervalDay(back)${by} AS ${column}`).join(", ")})`;
    // A gauge every five minutes says as much as one every minute, four weeks later.
    const thin = table === "metrics_gauge" ? ` AND toMinute(${time}) % 5 = 0` : "";
    const days = `ARRAY JOIN range(1, ${DAYS + 1}) AS back`;
    // A few rows at a time: 28 days in one block take more memory than a small store has left.
    const settings = { settings: { max_partitions_per_insert_block: 100, max_threads: 1, max_block_size: 8192, min_insert_block_size_rows: 20_000, min_insert_block_size_bytes: 20_000_000 } };
    await exec(`INSERT INTO ${table} SELECT ${moved("")} FROM ${table} ${days} WHERE ${env} AND ${time} >= ${sql(now - DAY)} AND ${time} < ${sql(calmEnd)}${thin}`, settings);
    // Its last hour was today's trouble: the calm hour before it stands in.
    await exec(`INSERT INTO ${table} SELECT ${moved(` + toIntervalSecond(${CALM / 1000})`)} FROM ${table} ${days} WHERE ${env} AND ${time} >= ${sql(calmEnd - CALM)} AND ${time} < ${sql(calmEnd)}${thin}`, settings);
  }
}

/** Those that say their name. The door counts them for a page with a key of its own, and the demo has none. */
const robots = (environment: string, now: number) =>
  exec(`INSERT INTO bots (Hour, Environment, Project, ServiceName, Views) SELECT toStartOfHour(${sql(now)} - toIntervalHour(number)), '${environment.replaceAll("'", "")}', '', 'shop-web', 12 + sipHash64(number) % 15 FROM numbers(${14 * 24})`);

/** Minutes since midnight, days ago, how long, and what came of it. */
type Past = { ago: number; at: string; lasted: number; height?: number; who?: string; did?: string };
const momentOf = ({ ago, at }: Past, now: number) => {
  const day = new Date(now - ago * DAY);
  const [hour, minute] = at.split(":").map(Number);
  day.setHours(hour!, minute!, 0, 0);
  return day.getTime();
};

const slow = (at: number, minutes: number, ms: number, method: string, route: string, environment: string) =>
  `INSERT INTO req_1m (Minute, Environment, ServiceName, Method, Route, StatusClass, Outcome, Requests, Duration, Quantiles, LastSeen) SELECT Minute, '${environment}', 'shop-api', '${method}', '${route}', 200, 'success', 60, toFloat64(${ms * 60}), quantilesTDigestState(0.5, 0.95, 0.99)(toFloat32(${ms} * (0.6 + 0.4 * (n % 10) / 9))), max(Minute) FROM (SELECT ${sql(at)} + toIntervalMinute(intDiv(number, 60)) AS Minute, number AS n FROM numbers(${minutes * 60})) GROUP BY Minute`;
/** Requests as they arrive, `times` of 30 a minute refused: an alert of the shop's own code reads what was sent, the pages read its minutes, and Vigie works those out by itself. A quarter of an hour that goes well comes after, for without a request nothing says that it is over. */
const refused = (at: number, minutes: number, times: number, method: string, route: string, environment: string) =>
  `INSERT INTO logs (Timestamp, EventId, TraceId, SeverityText, SeverityNumber, ServiceName, Environment, Body, LogAttributes) WITH number % 30 < ${times} AND number < ${minutes * 30} AS failed
    SELECT toDateTime64(${sql(at)}, 9) + toIntervalSecond(number * 2), lower(hex(sipHash64(${at}, number))), lower(hex(sipHash128(${at}, number))), if(failed, 'error', 'info'), if(failed, 17, 9), 'shop-api', '${environment}', concat('${method} ${route} ', if(failed, '500', '200'), ' in 210ms'),
      map('outcome', if(failed, 'failed', 'success'), 'durationMs', '210', 'status', if(failed, '500', '200'), 'method', '${method}', 'route.pattern', '${route}') FROM numbers(${(minutes + 15) * 30})`;
/** Those that went well on every other day, a few an hour: without them, nothing would say that a month was calm. Each says its release, or an error could not be set against those before it. */
const calm = (now: number, method: string, route: string, environment: string) =>
  `INSERT INTO logs (Timestamp, EventId, TraceId, SeverityText, SeverityNumber, ServiceName, Environment, ServiceVersion, Body, LogAttributes) SELECT toDateTime64(${sql(now - 31 * DAY)}, 9) + toIntervalSecond(number * 450 + sipHash64(number) % 300) AS at, lower(hex(sipHash64('calm', number))), lower(hex(sipHash128('calm', number))), 'info', 9, 'shop-api', '${environment}', ${releaseSql("at", now)}, '${method} ${route} 200 in 210ms',
    map('outcome', 'success', 'durationMs', '210', 'status', '200', 'method', '${method}', 'route.pattern', '${route}') FROM numbers(${30 * 24 * 8})`;
/** A level that rises, or stands, for a while. */
const level = (at: number, minutes: number, value: string, metric: string, unit: string, attributes: Record<string, string>, environment: string, service = "shop-worker") =>
  `INSERT INTO metrics_gauge (TimeUnix, MetricName, MetricUnit, MetricDescription, ServiceName, Environment, Attributes, Value) SELECT ${sql(at)} + toIntervalMinute(number), '${metric}', '${unit}', '', '${service}', '${environment}', map(${Object.entries(attributes).flat().map((part) => `'${part}'`).join(", ") || "'', ''"}), ${value} FROM numbers(${minutes})`;

/** Without a rule here, it is an alert of `demo/shop/vigie`. The others were made on a page, for they read what no code of the shop says. */
type Story = { id: string; name?: string; family?: string; rule?: AlertRule; past: Past[]; went?: (past: Past, at: number, environment: string) => string };
const SEARCH = "/v1/search";
export const STORIES: Story[] = [
  {
    id: "labels-wait", name: "Labels wait too long", family: "Jobs", rule: { when: { source: "oldest-due", kind: "parcelo.ship" }, above: 300, window: "5m", unit: "s", condition: "Oldest parcel to ship waits more than 5 min" },
    went: (past, at, env) => level(at - 5 * MINUTE, past.lasted + 6, "number * 60 + 20", "vigie.tasks.oldest_due_age", "s", { "task.kind": "parcelo.ship" }, env),
    past: [{ ago: 25, at: "11:36", lasted: 30, who: TEAM.salome, did: "Asked Parcelo" }, { ago: 12, at: "10:52", lasted: 24, who: TEAM.tom, did: "Handed over to worker-1" }, { ago: 6, at: "11:28", lasted: 12, who: TEAM.tom, did: "Restarted worker-2" }, { ago: 4, at: "12:08", lasted: 18, who: TEAM.ines, did: "Restarted worker-2" }, { ago: 1, at: "16:48", lasted: 8, who: TEAM.tom, did: "Restarted worker-2" }],
  },
  {
    id: "receipts-pile-up", name: "E-mails pile up", family: "Jobs", rule: { when: { source: "metric", name: "vigie.tasks.backlog", agg: "max", attributes: { "task.kind": "receipts.email", "task.state": "due" } }, above: 100, window: "5m", condition: "More than 100 receipts wait to be sent" },
    went: (past, at, env) => level(at, past.lasted, "104 + number * 3", "vigie.tasks.backlog", "tasks", { "task.kind": "receipts.email", "task.state": "due" }, env),
    past: [{ ago: 17, at: "09:20", lasted: 22, who: TEAM.salome, did: "Slowed to 4 a minute" }, { ago: 8, at: "18:05", lasted: 31, who: TEAM.tom, did: "Asked Postwing to raise the limit" }],
  },
  {
    id: "checkout-fails", went: (past, at, env) => refused(at, past.lasted, 4, "POST", "/v1/orders/:id/checkout", env),
    past: [{ ago: 15, at: "14:10", lasted: 20, who: TEAM.ines, did: "Rolled back b7710e4c" }, { ago: 9, at: "21:30", lasted: 30, who: TEAM.tom, did: "Paynest was down, waited" }],
  },
  {
    id: "search-slow", name: "Search is slow", family: "Endpoint", rule: { when: { source: "route-p95", method: "GET", route: SEARCH, minRequests: 5 }, above: 800, window: "5m", unit: "ms" },
    went: (past, at, env) => slow(at, past.lasted, past.height ?? 900, "GET", SEARCH, env),
    past: [[21, 38, 905], [16, 36, 912], [11, 43, 1004], [10, 31, 891], [8, 35, 936], [6, 31, 840], [5, 35, 920], [3, 43, 957], [2, 39, 875]].map(([ago, minute, height]) => ({ ago: ago!, at: `20:${minute}`, lasted: 5, height: Math.round(height! * 1.04) })),
  },
  {
    id: "worker-busy", name: "A worker is busy", family: "Custom metric", rule: { when: { source: "metric", name: "process.cpu.utilization", agg: "max" }, above: 80, window: "5m", unit: "%" },
    went: (past, at, env) => level(at, past.lasted, "84 + number % 7", "process.cpu.utilization", "%", {}, env),
    past: [{ ago: 23, at: "03:05", lasted: 15 }, { ago: 16, at: "03:05", lasted: 15 }, { ago: 9, at: "03:05", lasted: 20 }, { ago: 2, at: "03:05", lasted: 15 }],
  },
  {
    id: "answers-slow", name: "Answers are slow", family: "Endpoint", rule: { when: { source: "route-p95", minRequests: 20 }, above: 1500, window: "10m", unit: "ms" },
    went: (past, at, env) => slow(at, past.lasted, 2600, "GET", "/v1/cart", env),
    past: [{ ago: 19, at: "12:40", lasted: 10 }, { ago: 13, at: "19:00", lasted: 40, who: TEAM.ines, did: "Added an index on stock" }, { ago: 5, at: "10:30", lasted: 20, who: TEAM.salome, did: "Stopped the export" }],
  },
  {
    id: "connections", name: "Connections run out", family: "Custom metric", rule: { when: { source: "metric", name: "db.client.connection.count", agg: "max", attributes: { state: "used" } }, above: 18, window: "5m" },
    went: (past, at, env) => level(at, past.lasted, "19 + number % 2", "db.client.connection.count", "connections", { state: "used" }, env, "shop-api"),
    past: [{ ago: 14, at: "15:10", lasted: 15, who: TEAM.tom, did: "Raised the pool to 20" }, { ago: 7, at: "11:50", lasted: 10, who: TEAM.tom, did: "Closed a stuck import" }],
  },
  {
    id: "heap", name: "Memory runs out", family: "Runtime", rule: { when: { source: "metric", name: "v8.heap.used", agg: "max" }, above: 410, window: "10m", unit: "MB", condition: "Heap used above 410 MB for 10 min" },
    went: (past, at, env) => level(at, past.lasted, "418 + number % 9", "v8.heap.used", "MB", {}, env, "shop-api"), past: [{ ago: 18, at: "17:20", lasted: 20, who: TEAM.salome, did: "Restarted shop-api" }],
  },
  // What the addresses answered is written by checks().
  { id: "shop", past: [{ ago: 11, at: "04:27", lasted: 6, who: TEAM.tom, did: "Renewed the certificate" }, { ago: 63, at: "13:10", lasted: 18 }] },
  { id: "api", past: [{ ago: 9, at: "21:32", lasted: 24, who: TEAM.ines, did: "Rolled back b7710e4c" }, { ago: 40, at: "10:05", lasted: 6 }] },
  { id: "app", past: [{ ago: 9, at: "21:33", lasted: 22, who: TEAM.ines, did: "Rolled back b7710e4c" }] },
];

/** Who took what fires today. */
const NOW: Record<string, string> = { "labels-wait": TEAM.tom, "checkout-fails": TEAM.ines };

async function alarms(environment: string, now: number) {
  db.exec("DELETE FROM incidents; DELETE FROM incident_activity; DELETE FROM verdicts WHERE kind = 'alert'; UPDATE alerts SET state = 'ok', since = NULL, last_fired = NULL");
  const project = db.query<{ project_id: string }, []>("SELECT project_id FROM alerts LIMIT 1").get()?.project_id ?? "default";
  const addIncident = db.query<{ id: number }, [string, number, number | null, number, string | null, number]>("INSERT INTO incidents (alert_id, started, ended, peak, owner, notified) VALUES (?, ?, ?, ?, ?, ?) RETURNING id");
  /** It fires now. Someone has it, or nobody yet. */
  const fires = (id: string, from: number, top: number) => {
    const who = NOW[id];
    // Vigie looks each second, and may have seen it while this was written.
    db.query("DELETE FROM incidents WHERE alert_id = ? AND ended IS NULL").run(id);
    const { id: incident } = addIncident.get(id, from, null, top, who ?? null, 1)!;
    db.query("UPDATE alerts SET state = 'firing', since = ?, value = ?, last_fired = ? WHERE id = ?").run(from, top, from, id);
    if (who) db.query("INSERT INTO incident_activity (incident_id, at, actor, action) VALUES (?, ?, ?, 'Took it')").run(incident, from + 3 * MINUTE, who);
  };
  await exec(calm(now, "POST", "/v1/orders/:id/checkout", environment));
  for (const { id, name, family, rule, past, went } of STORIES) {
    if (went) for (const one of past) await exec(went(one, momentOf(one, now), environment));
    if (rule) db.query("INSERT OR REPLACE INTO alerts (id, project_id, name, family, rule, managed_in) VALUES (?, ?, ?, ?, ?, 'app')").run(id, project, name!, family!, JSON.stringify(rule));
    const saved = rule ?? (JSON.parse(db.query<{ rule: string }, [string]>("SELECT rule FROM alerts WHERE id = ?").get(id)?.rule ?? "null") as AlertRule | null);
    if (!saved) continue;
    // What fired is asked to the rule itself, so the record and the curve say the same.
    for (const { from, to, top } of await firingsOf(saved, now, id)) {
      if (to === null) {
        fires(id, from, top);
        continue;
      }
      if (from > now - DAY / 4) continue;
      const story = past.find((one) => Math.abs(momentOf(one, now) - from) < 45 * MINUTE);
      const { id: incident } = addIncident.get(id, from, to, top, story?.who ?? null, 1)!;
      if (story?.who) db.query("INSERT INTO incident_activity (incident_id, at, actor, action, note) VALUES (?, ?, ?, 'Took it', NULL), (?, ?, ?, 'Wrote', ?)").run(incident, from + 2 * MINUTE, story.who, incident, to - MINUTE, story.who, story.did ?? null);
    }
  }
  // The others of the shop have no past to tell, but what fires began when the trouble did, not when the demo was filled.
  for (const { id, rule } of db.query<{ id: string; rule: string }, []>("SELECT id, rule FROM alerts WHERE paused = 0").all()) {
    if (STORIES.some((story) => story.id === id)) continue;
    const { from, to, top } = (await firingsOf(JSON.parse(rule), now, id)).at(-1) ?? {};
    if (from && to === null) fires(id, from, top!);
  }
}

/** The addresses people type, asked every two minutes for ninety days. */
function checks(now: number) {
  db.exec("DELETE FROM monitor_checks; DELETE FROM monitor_outages");
  const check = db.query("INSERT OR IGNORE INTO monitor_checks (monitor_id, at, ok, status, ms) VALUES (?, ?, ?, ?, ?)");
  const usual: Record<string, number> = { shop: 212, app: 148, api: 61 };
  db.transaction(() => {
    for (const { id } of db.query<{ id: string }, []>("SELECT id FROM monitors WHERE managed_in = 'code'").all()) {
      const down = (STORIES.find((story) => story.id === id)?.past ?? []).map((one) => ({ from: momentOf(one, now), to: momentOf(one, now) + one.lasted * MINUTE }));
      const took = (at: number) => Math.round((usual[id] ?? 90) * (1 + 0.18 * Math.sin((at / DAY) * Math.PI * 2)) * (0.85 + Math.random() * 0.3));
      for (let at = now - 89 * DAY; at <= now; at += 2 * MINUTE) {
        const out = down.some(({ from, to }) => at >= from && at < to);
        check.run(id, at, out ? 0 : 1, out ? 502 : 200, out ? 30 : took(at));
      }
      for (const { from, to } of down) db.query("INSERT INTO monitor_outages (monitor_id, started, ended, error) VALUES (?, ?, ?, 'Answered 502')").run(id, from, to);
      const found = { at: now, status: 200, ms: took(now), error: null, page: true, certificate: 61 };
      db.query("UPDATE monitors SET state = 'up', since = ?, last_checked = ?, found = ? WHERE id = ?").run(Math.max(now - 89 * DAY, ...down.map(({ to }) => to)), now, JSON.stringify(found), id);
      db.query("UPDATE alerts SET value = 0, last_checked = ? WHERE id = ?").run(now, id);
    }
  })();
}

/** What customers were told: about which alert or address, how long ago it began, and each message minutes after. */
const SAID: { title: string; impact: string; about: string; ago: number; by: string; updates: [minutes: number, state: string, message: (began: string) => string][] }[] = [
  { title: "Parcels: late", impact: "minor", about: "alert:labels-wait", ago: 0, by: TEAM.tom, updates: [[26, "investigating", (began) => `Parcel labels are late since ${began}. Your order is paid and safe.`], [38, "monitoring", () => "Labels print again on one machine. The orders leave today."]] },
  { title: "Parcels: late", impact: "minor", about: "alert:labels-wait", ago: 6, by: TEAM.ines, updates: [[4, "investigating", (began) => `Parcel labels are late since ${began}. Your order is paid and safe.`], [12, "resolved", () => "Labels print again. Every order left the same day."]] },
  { title: "Order e-mails: late", impact: "minor", about: "alert:receipts-pile-up", ago: 8, by: TEAM.tom, updates: [[6, "investigating", (began) => `Order e-mails are late since ${began}. Your order is paid and safe.`], [31, "resolved", () => "Every e-mail is sent."]] },
  { title: "Payment: failing", impact: "major", about: "alert:checkout-fails", ago: 9, by: TEAM.ines, updates: [[4, "investigating", (began) => `Some payments are refused since ${began}. Nothing is charged twice.`], [30, "resolved", () => "Payments go through again."]] },
];
const clock = (at: number) => new Date(at).toTimeString().slice(0, 5);
function statusPage(now: number) {
  const parts = [["monitor:shop", "Shop"], ["alert:checkout-fails", "Payment"], ["alert:receipts-pile-up", "Order e-mails"], ["alert:labels-wait", "Parcels"], ["alert:search-slow", "Search"], ["part:gift-cards", "Gift cards"]].map(([key, name]) => ({ key, name }));
  saveProjectSetting("default", "status_config", JSON.stringify({ title: "Comptoir Lune", description: "", components: parts, show: { active: true, history: true, uptime: false, past: false }, days: 90 }));
  saveProjectSetting("default", "status_page", "public");
  const add = db.query<{ id: number }, [string, string, string, number, number | null]>("INSERT INTO status_incidents (title, impact, monitors, started, resolved) VALUES (?, ?, ?, ?, ?) RETURNING id");
  for (const { title, impact, about, ago, by, updates } of SAID) {
    // It began when the alert fired.
    const fired = db.query<{ started: number }, [string, number]>("SELECT started FROM incidents WHERE alert_id = ? ORDER BY abs(started - ?) LIMIT 1").get(about.replace("alert:", ""), now - ago * DAY);
    if (!fired) continue;
    const { started } = fired;
    const over = updates.at(-1)![1] === "resolved" ? started + updates.at(-1)![0] * MINUTE : null;
    const { id } = add.get(title, impact, JSON.stringify([about]), started, over)!;
    for (const [minutes, state, message] of updates) if (started + minutes * MINUTE < now) db.query("INSERT INTO status_updates (incident_id, state, message, at, author) VALUES (?, ?, ?, ?, ?)").run(id, state, message(clock(started)), started + minutes * MINUTE, by);
  }
}

/** Asked while Vigie writes as fast as it can: a store with no memory left to answer is asked again. */
export const arrived: Arrived = async ({ spans, logs, metrics, from, to }) => {
  const params = { spans, logs, from: Math.floor(from / 1000) - 60, to: Math.ceil(to / 1000) + 120 };
  const within = (time: string) => `${time} >= fromUnixTimestamp({from:Int64}) AND ${time} <= fromUnixTimestamp({to:Int64})`;
  const traces = async (table: "spans" | "logs", ids: string[]) => new Set(ids.length ? (await whenFree(() => query<{ id: string }>(`SELECT DISTINCT TraceId AS id FROM ${table} WHERE ${within("Timestamp")} AND TraceId IN {${table}:Array(String)}`, { params }), 12)).map(({ id }) => id) : []);
  const times = metrics.length ? await whenFree(() => query<{ at: number }>(`SELECT DISTINCT toUnixTimestamp64Milli(toDateTime64(TimeUnix, 3)) AS at FROM metrics_gauge WHERE MetricName = 'process.cpu.utilization' AND ${within("TimeUnix")}`, { params }), 12) : [];
  return { spans: await traces("spans", spans), logs: await traces("logs", logs), metrics: new Set(times.map(({ at }) => at)) };
};

export async function seedHistory({ environment, now = Date.now() }: { environment: string; /** When the day before it was sent from: what went wrong today is counted from there. */ now?: number }) {
  // The store still merges the day it just took, which leaves a small one no memory to read. The first start waits for it.
  // What the visits paid goes back two weeks, and it is all they asked: the day itself has calls of every kind.
  const [{ first } = { first: now }] = await whenFree(() => query<{ first: number }>("SELECT toUnixTimestamp(min(Minute)) * 1000 AS first FROM req_1m WHERE Environment = {env:String} AND Method = 'GET'", { params: { env: environment } }), 12);
  if (!registry.loaded.length) await loadExtensions();
  if (now - first < 3 * DAY) await copyDays(environment, now);
  syncCodeAlerts();
  syncCodeMonitors();
  await robots(environment, now);
  checks(Date.now());
  await alarms(environment, now);
  // What fired was dated again: what was said about it follows.
  db.exec("DELETE FROM status_updates; DELETE FROM status_incidents");
  statusPage(now);
  seedSending(environment, now);
  seedBoards(now);
  seedReleases(environment, now);
  console.log("Added the four weeks before it.");
}
