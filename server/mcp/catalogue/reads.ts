import { asName, asNames } from "../../lib/as-name.ts";
import { z } from "zod";
import { count, lasting } from "../../answers/answer.ts";
import { scopeOf } from "../../api/http.ts";
import { emails, hostPressure, queries, runtime, serviceMap, services, whatRanHere } from "../../api/backend.ts";
import { dashboard, dashboards } from "../../api/dashboards.ts";
import { draftOf } from "../../api/drafts.ts";
import { tilesOf } from "../../boards/board.ts";
import { type Doc, play } from "../../boards/steps.ts";
import { metricAttributes, metricList, metricSeries } from "../../api/metrics.ts";
import { queueBoard } from "../../api/queues.ts";
import { alertPreview, rules, slos } from "../../api/reliability.ts";
import { statusModel } from "../../api/status.ts";
import { markers } from "../../api/markers.ts";
import { modelUse } from "../../api/model-calls.ts";
import { schedules, taskHealth, workers } from "../../api/tasks.ts";
import { switchHistory } from "../../api/switches.ts";
import { uptime } from "../../api/uptime.ts";
import { withoutPassword } from "../../state/addresses.ts";
import { heldIn } from "../../access/can.ts";
import { config } from "../../config.ts";
import { type AlertRule } from "../../../sdk/v1.ts";
import { alertFile } from "../../definitions/as-code.ts";
import { rulesNow } from "../../definitions/drift.ts";
import { registry } from "../../extensions/index.ts";
import { readable } from "../../state/readable.ts";
import { GROUPS } from "./groups.ts";
import { ALERTS_ELSEWHERE, alertsHere } from "../alerts-here.ts";
import { chartAsRows } from "../charts.ts";
import { filled } from "../envelope.ts";
import { lastHeard, nothing } from "../heard.ts";
import { ref } from "../ids.ts";
import { iso, momentOf } from "../period.ts";
import { environmentSaid, noSuch } from "../place.ts";
import { scopeIn } from "../search.ts";
import { shortSql } from "../slow.ts";
import { type Call, type Result, tool } from "../tool.ts";

const nothingAsked = z.strictObject({});
const charts = async (of: Pick<Doc, "title" | "sheet" | "tiles">, call: Call): Promise<Result> => ({ data: { says: of.title, charts: await Promise.all(tilesOf(of).map(async (tile) => ({ id: tile.id, ...(await chartAsRows(tile, scopeIn(call), call.actor)) }))) }, notes: ["12 rows of each chart at most."] });
const none = (says: string): Result => ({ data: [], nothing: { because: "none", says } });
const rows = <T>(all: readonly T[], { limit }: Call, empty = "There is none."): Result => (all.length ? { data: all.slice(0, limit), more: Math.max(0, all.length - limit) } : none(empty));
const notCollected = (says: string): Result => ({ data: [], nothing: { because: "not collected", says } });
export const watchShape = z
  .looseObject({ when: z.looseObject({ source: z.string() }), window: z.string() })
  .describe('What it watches, and its limit. A question as in query: {"when": {"source": "question", "ask": {"from": "job:parcels.book", "measure": {"share": {"outcome": "failed"}}}}, "above": 20, "window": "15m"}. Inside each request: the same with "per": "request" in ask, such as {"from": "statements", "where": [{"route": "/orders"}], "measure": "count", "per": "request"}. A / B or A - B: dividedBy or minus in ask, as in query. An address: {"when": {"source": "address", "url": "https://shop.example"}, "above": 2, "window": "1m"}. Also log-count, new-error, absence, sql.');

const ALERT_KINDS = ["limit", "kept", "request", "address"] as const;
type Standing = { /** It is not as it should be now. */ wrong: boolean; row: Record<string, unknown> };
/** One list for every kind of alert. Each says how it stands in its own figures. */
const ALERTS_OF: Record<(typeof ALERT_KINDS)[number], (call: Call) => Promise<Standing[]> | Standing[]> = {
  limit: (call) => alertsHere(call).filter(({ rule: { when } }) => when.source !== "address" && when.source !== "budget").map((alert) => ({ wrong: alert.state === "firing" && !alert.paused, row: filled({ ...ref("alert", alert.id), kind: "limit", says: alert.name, state: alert.paused ? "paused" : alert.error ? "cannot be checked" : alert.state === "firing" ? "firing" : "quiet", since: alert.since ? iso(alert.since) : undefined, now: alert.value ?? undefined, limit: alert.rule.above ?? alert.rule.below, firedIn30Days: alert.fired30d }) })),
  async kept(call) {
    const all = await slos({ env: call.environment });
    return all.map(({ id, name, state, objective, attained, left, burn, daysLeft, total }) => ({ wrong: left <= 0, row: filled({ id, kind: "kept", says: name, state, keep: `${objective}%`, reached: total ? `${Math.round(attained * 1000) / 1000}%` : "nothing measured", mayStillFail: `${Math.round(left)}%`, usedUp: `${Math.round(burn * 10) / 10} times too fast`, lasts: daysLeft === null ? undefined : `${Math.round(daysLeft)} days` }) }));
  },
  async request(call) {
    return (await rules(scopeIn(call))).map((one) => ({ wrong: one.state === "violated", row: filled({ id: one.id, kind: "request", says: one.name, state: { holding: "held", violated: "broken", unchecked: "not checked" }[one.state], checked: one.checked, broken: one.violated || undefined, last: one.last ? iso(one.last) : undefined, example: one.traceId && `trace:${one.traceId}` }) }));
  },
  address() {
    const { rows: all, outages } = uptime();
    return all.map((row) => ({ wrong: row.state === "down" && !row.paused, row: filled({ id: row.id, kind: "address", says: row.name, address: withoutPassword(row.url), state: row.paused ? "paused" : row.running ? row.state : "not checked from here", since: row.since ? iso(row.since) : undefined, why: row.last_error, up: row.uptime30d === null ? undefined : `${Math.round(row.uptime30d * 100) / 100}%`, average: row.avgMs ? lasting(row.avgMs) : undefined, outages: outages.filter(({ monitor_id: of }) => of === row.id).slice(0, 3).map(({ started, ended, error }) => filled({ at: iso(started), lasted: ended ? lasting(ended - started) : "not over", why: error })) }) }));
  },
};

/** What the eight tools do not cover. An agent finds them with search_tools and runs them with run_tool. */
export const READS = [
  ...GROUPS,
  tool({
    name: "metrics.list",
    about: "The metrics that were sent, with type, unit and when last seen.",
    rows: 60,
    input: z.strictObject({ words: z.string().optional().describe("Part of the name.") }),
    async run({ words = "" }, call) {
      const all = (await metricList(scopeIn(call))).filter(({ name }) => name.toLowerCase().includes(words.toLowerCase()));
      if (!all.length) return notCollected(words ? `No metric with "${words}" in its name was sent in this period.` : "The app sent no metric in this period.");
      return rows(all.map(({ name, unit, type, lastSeen }) => filled({ name, type, unit, last: iso(lastSeen) })), call);
    },
  }),
  tool({
    name: "metrics.read",
    about: "One metric summed up by series. A level, such as memory or connections: latest, average, lowest and highest. A counter, such as orders paid: how much was added, and when most.",
    input: z.strictObject({ name: z.string(), by: z.string().optional().describe("Split by this attribute. Default: the service.") }),
    async run({ name, by = "service.name" }, call) {
      const known = (await metricList(scopeIn(call))).find((metric) => metric.name === name);
      if (!known) return noSuch("metric", name, (await metricList(scopeIn(call))).map((metric) => metric.name));
      const [points, attributes] = await Promise.all([metricSeries({ ...scopeIn(call), name, type: known.type, agg: known.counts ? "sum" : known.type === "Histogram" ? "p95" : "avg", groupBy: by }), metricAttributes({ ...scopeIn(call), name })]);
      const series = [...Map.groupBy(points, (point) => point.series)].map(([label, its]) => {
        const values = its.map(({ v }) => v);
        const most = its.toSorted((a, b) => b.v - a.v)[0]!;
        if (known.counts) return { series: label, added: values.reduce((sum, value) => sum + value, 0), mostAtOnce: most.v, mostAt: iso(most.t) };
        return { series: label, latest: values.at(-1), average: values.reduce((sum, value) => sum + value, 0) / values.length, lowest: Math.min(...values), highest: Math.max(...values), highestAt: iso(most.t) };
        // The largest first: the store gives the series of a moment in any order.
      }).toSorted((a, b) => (b.added ?? b.highest ?? 0) - (a.added ?? a.highest ?? 0) || a.series.localeCompare(b.series));
      return { ...rows(series, call), understood: `${asName(name)}${known.unit ? ` in ${asName(known.unit)}` : ""}, by ${asName(by)}${known.type === "Histogram" ? ", its slowest 5%" : ""}${known.counts ? `, how much was added, and the most in ${lasting(scopeOf(scopeIn(call)).bucket * 1000)}` : ""}`, notes: attributes.length ? [`It can be split by: ${asNames(attributes.map(({ key }) => key).slice(0, 12))}.`] : undefined };
    },
  }),
  tool({
    name: "services.list",
    about: "Services with their release, machines, errors and when last heard.",
    rows: 50,
    input: nothingAsked,
    async run(_, call) {
      const all = await services(scopeIn(call));
      if (!all.length) return { data: [], nothing: await nothing("logs", call, "services") };
      return rows(all.map(({ name, version, events, errors, p95, lastSeen, instanceRows }) => filled({ says: name, release: version, events, errors: errors || undefined, slowest5pc: lasting(p95), last: iso(lastSeen), machines: instanceRows.map(({ id, version: runs, lastSeen: seen }) => filled({ id, release: runs, last: iso(seen) })) })), call);
    },
  }),
  tool({
    name: "services.map",
    about: "Who calls whom: services, databases, queues and providers, with calls and failures.",
    rows: 60,
    input: nothingAsked,
    async run(_, call) {
      const { edges } = await serviceMap(scopeIn(call));
      if (!edges.length) return { data: [], nothing: await nothing("traces", call, "calls between services") };
      return rows(edges.map(({ caller, callee, kind, name, calls, errors }) => filled({ from: caller, to: name || callee, kind, calls, failed: errors || undefined })), call);
    },
  }),
  tool({
    name: "machines.health",
    about: "Memory, event loop and database connections of the running machines, and what is wrong with them.",
    input: z.strictObject({ machine: z.string().optional().describe("One of them, by id.") }),
    async run({ machine }, call) {
      const all = await runtime({ ...scopeIn(call), instance: machine });
      if (!all.instances.length) return notCollected("No machine sent its memory or event loop in this period. The Vigie package for Node sends them.");
      const peaks = [...Map.groupBy(all.series, ({ name, state }) => [name, state].filter(Boolean).join(" "))].map(([name, points]) => ({ name, latest: points.at(-1)!.v, highest: Math.max(...points.map(({ v }) => v)) }));
      return { data: { says: all.notices.length ? all.notices.map(({ title, text }) => `${title}. ${text}`) : "Nothing wrong with it", machine: all.instance, release: all.version, numbers: peaks, machines: all.instances.map(({ instance, service, seen }) => ({ id: instance, service, last: iso(seen) })) } };
    },
  }),
  tool({
    name: "workers.list",
    about: "Workers: jobs done, failed and lost, how busy, and when last seen.",
    rows: 50,
    input: nothingAsked,
    async run(_, call) {
      const all = await workers(scopeIn(call));
      if (!all.rows.length) return { data: [], nothing: await nothing("job runs", call, "workers") };
      return rows(all.rows.map((row) => filled({ says: row.worker, tries: row.attempts, failed: row.failed || undefined, lost: row.lost || undefined, busy: `${Math.round((row.busyMs / all.windowMs) * 100)}%`, first: iso(row.first), last: iso(row.last), lastJob: row.lastId && `run:${row.lastId}` })), call);
    },
  }),
  tool({
    name: "schedules.list",
    about: "Jobs that run on a clock: last run, next one, failures in a row.",
    rows: 60,
    input: nothingAsked,
    async run(_, call) {
      const all = await schedules(scopeIn(call));
      if (!all.length) return none("No job is on a clock.");
      return rows(all.map((row) => filled({ ...(row.heartbeat ? { from: "outside: it only calls its address when it ran" } : ref("job", row.kind)), says: row.kind, every: row.clock, last: row.last ? iso(row.last) : "never", lastEnded: row.lastOutcome, next: row.next ? iso(row.next) : undefined, failedInARow: row.inRow || undefined, switchedOff: row.switchOn === false ? row.switch : undefined })), call);
    },
  }),
  tool({
    name: "markers.list",
    about: "What happened around a change: migrations, campaigns, notes, releases, features turned on or off.",
    rows: 60,
    input: nothingAsked,
    async run(_, call) {
      const { env, from, to } = scopeIn(call);
      const all = await markers({ env, from, to });
      if (!all.length) return none("Nobody marked anything in this time, nothing was released and no feature was switched.");
      return rows(all.toReversed().map((each) => filled({ says: each.title, kind: each.kind, at: iso(each.at), until: each.until ? iso(each.until) : undefined, by: each.by, detail: each.detail, service: each.service, link: each.url })), call);
    },
  }),
  tool({
    name: "jobs.health",
    about: "Every kind of job: runs, failures, how long they wait before they start, and the work that is due, blocked or running.",
    rows: 40,
    input: nothingAsked,
    async run(_, call) {
      const [{ verdict, backlog, rows: kinds }, levels] = await Promise.all([taskHealth(scopeIn(call)), lastHeard("queue levels", call)]);
      const ran = kinds.filter(({ attempts }) => attempts);
      if (!ran.length && !levels) return { data: null, nothing: await nothing("job runs", call) };
      const { flow, execution, liveness } = verdict;
      const measured = levels !== undefined && call.now - levels < 5 * 60_000;
      return {
        data: {
          waiting: measured ? filled({ due: backlog.due, scheduled: backlog.scheduled, blocked: backlog.held, running: backlog.running, oldestWaits: flow.oldestDue ? lasting(flow.oldestDue * 1000) : undefined }) : "unknown: the workers did not send how much is waiting in the last 5 minutes",
          ran: filled({ tries: execution.attempts, failed: execution.failed, mostFailed: execution.worst }),
          workers: filled({ workedInTheLast5Minutes: liveness.workers.length, workedInThePeriod: liveness.known, lost: liveness.lost, last: liveness.lastSeen ? iso(liveness.lastSeen) : undefined }),
          kinds: ran.toSorted((a, b) => b.failed - a.failed || b.attempts - a.attempts).slice(0, call.limit).map((kind) => filled({ ...ref("job", kind.kind), runs: kind.runs, failed: kind.failed || undefined, slowest5pc: lasting(kind.p95), waits: kind.wait ? lasting(kind.wait) : undefined, why: kind.failCode, last: iso(kind.last) })),
        },
      };
    },
  }),
  tool({
    name: "emails.summary",
    about: "E-mails by template: sent, refused, delivered and bounced.",
    input: nothingAsked,
    async run(_, call) {
      const { stats, templates, refused, delivery } = await emails(scopeIn(call));
      if (!stats.sent && !stats.failed) return notCollected("No e-mail was recorded in this period. Either none was sent, or the app does not record them.");
      return { data: filled({ sent: stats.sent, refused: stats.failed || undefined, delivery: delivery.checked ? delivery : "not checked", templates: templates.slice(0, call.limit), lastRefused: refused.slice(0, 5).map(({ id, t, template, error }) => ({ ...ref("log", id), at: iso(t), says: template, why: error })) }) };
    },
  }),
  tool({
    name: "ai.usage",
    about: "What AI cost: calls, tokens, cost and failures, by feature and model, against the period before.",
    input: nothingAsked,
    async run(_, call) {
      const { stats, features, failures, previous } = await modelUse(scopeIn(call));
      if (!stats.calls) return { data: null, nothing: await nothing("AI calls", call) };
      // Zero is a price some models have, and also what an app of V1 sends when it knows none.
      const money = (usd: number | null) => (usd ? `$${usd.toFixed(2)}` : undefined);
      return {
        data: filled({ calls: stats.calls, cost: money(stats.cost), tokens: stats.tokens, failed: stats.failed || undefined, before: { calls: previous.calls, cost: money(previous.cost) }, features: features.slice(0, call.limit).map((row) => filled({ says: row.feature, model: row.model, calls: row.calls, cost: money(row.cost), tokens: row.tokens, failed: row.failed || undefined })), lastFailures: failures.slice(0, 5).map(({ id, trace, t, feature, error }) => ({ ...(id ? ref("log", id) : ref("trace", trace)), at: iso(t), says: feature, why: error })) }),
        notes: !stats.cost ? ["Nobody knows the price of these calls, so their cost is unknown, not zero."] : stats.unpriced ? [`The cost leaves out ${count(stats.unpriced, "call")} to a model with no known price.`] : undefined,
      };
    },
  }),
  tool({
    name: "statements.list",
    about: "SQL statements by the time they take in all: how often, how long, how many failed.",
    input: z.strictObject({ sort: z.enum(["total", "slowest", "most"]).default("total") }),
    async run({ sort }, call) {
      const { result, stats } = await queries(scopeIn(call));
      const all = result.tab === "patterns" ? result.rows : [];
      if (!all.length) return { data: [], nothing: await nothing("traces", call, "SQL statements") };
      const by = { total: "total", slowest: "p95", most: "calls" }[sort] as "total" | "p95" | "calls";
      return { ...rows(all.toSorted((a, b) => b[by] - a[by]).map((row) => filled({ ...ref("statement", row.hash), says: shortSql(row.statement), times: row.calls, failed: row.errors || undefined, average: lasting(row.avg), slowest5pc: lasting(row.p95), total: lasting(row.total), share: stats.total ? `${Math.round((row.total / stats.total) * 100)}%` : undefined })), call), understood: `sorted by ${sort}` };
    },
  }),
  tool({
    name: "dashboards.list",
    about: "Dashboards, with their id.",
    rows: 50,
    input: nothingAsked,
    run: (_, call) => rows(dashboards().map(({ id, title, source, tiles }) => ({ id, says: title, madeIn: source, charts: Object.keys(tiles).length })), call, "There is no dashboard."),
  }),
  tool({
    name: "dashboards.read",
    about: "A dashboard as numbers: each chart with its id and its rows. With draft, as it is in the draft of the person, which nobody saved yet.",
    input: z.strictObject({ id: z.string(), draft: z.boolean().optional() }),
    async run({ id, draft }, call) {
      const begun = draft ? draftOf(id, call.actor) : null;
      if (begun) return charts(play(JSON.parse(begun.doc) as Doc, begun.steps).doc, call);
      if (!dashboards().some((each) => each.id === id)) return noSuch("dashboard", id, dashboards().map((each) => each.id));
      return charts(dashboard(id), call);
    },
  }),
  tool({
    name: "status_page.read",
    about: "The public status page as visitors read it, with open incidents.",
    input: nothingAsked,
    run() {
      const { title, isPublic, overall, components, active, past } = statusModel();
      return { data: { says: title, state: overall, public: isPublic, components: components.map(({ key, name, trouble, checked, uptime: up }) => filled({ key, says: name, state: trouble ?? (checked ? "works" : "not checked"), up: up === null ? undefined : `${Math.round(up * 100) / 100}%` })), open: active, past: past.slice(0, 5) } };
    },
  }),
  tool({
    name: "moment.read",
    about: "What was running at one moment, and whether the machine was struggling. For a slow request with no reason of its own.",
    input: z.strictObject({ at: z.string().describe("A time, such as 2026-12-24T14:02Z."), service: z.string().optional() }),
    async run({ at, service }, call) {
      const moment = momentOf(at, call.now, "at");
      const [ran, pressure] = await Promise.all([whatRanHere({ env: call.environment, at: moment }), service ? hostPressure({ env: call.environment, at: moment, service }) : []]);
      if (!ran.rows.length) return none(`Nothing ran in the minute around ${iso(moment)}.`);
      return { data: filled({ ran: ran.rows.slice(0, call.limit).map((row) => filled({ ...(row.taskId ? ref("run", row.taskId) : ref("trace", row.traceId)), at: iso(row.t), says: row.name, took: lasting(row.duration), state: row.outcome })), machine: pressure.map(({ label, near, base }) => ({ says: label, atThatMoment: near, hourBefore: base })) }), understood: `${iso(ran.from)} to ${iso(ran.to)}` };
    },
  }),
  tool({
    name: "switches.list",
    about: "The switches of the app that hold jobs while they are off: on or off, since when and until when, who did it and why, and how many jobs wait behind each.",
    input: nothingAsked,
    async run(_, call) {
      const { switches } = await queueBoard(scopeIn(call));
      if (!switches.length) return notCollected("Vigie knows no switch that holds jobs.");
      return rows(switches.map((one) => filled({ says: one.key, is: one.unavailable ? "not readable, so off" : one.on ? "on" : "off", about: one.about, since: one.since ? iso(one.since) : undefined, until: one.until ? iso(one.until) : undefined, by: one.who, why: one.reason, queues: one.queues, waiting: one.runs || undefined, oldestWaits: one.runs ? lasting(one.oldest) : undefined, revision: one.revision ?? undefined, turns: one.turns ? "with switches.turn" : undefined })), call);
    },
  }),
  tool({
    name: "switches.history",
    about: "Who turned a feature switch on or off, when, and why.",
    input: z.strictObject({ key: z.string() }),
    async run({ key }, call) {
      const all = await switchHistory({ key, env: call.environment });
      if (!all.length) return notCollected(`Vigie knows no change of "${key}". It knows those of an outbox that says them, and those of the application's database.`);
      return rows(all.map(({ enabled, reason, who, at }) => filled({ at: iso(at), says: enabled ? "on" : "off", by: who, why: reason })), call);
    },
  }),
  tool({
    name: "alerts.list",
    about: "Every alert, whatever it watches, with where it stands. kind keeps one sort: limit (a value past a limit), kept (a share to keep over 30 days, and how much may still fail), request (a limit inside each request or job, with an example of one that broke it), address (an address that is checked, up or down).",
    rows: 60,
    input: z.strictObject({ kind: z.enum(ALERT_KINDS).optional(), broken: z.boolean().optional().describe("Only those that are not as they should be now.") }),
    async run({ kind, broken }, call) {
      const all = (await Promise.all(ALERT_KINDS.filter((one) => !kind || one === kind).map(async (one) => ALERTS_OF[one](call)))).flat();
      const found = all.filter(({ wrong }) => !broken || wrong).toSorted((a, b) => Number(b.wrong) - Number(a.wrong));
      return { ...rows(found.map(({ row }) => row), call, ALERTS_ELSEWHERE(call) ?? (all.length ? "Every one is as it should be." : "No alert is set up here.")) };
    },
  }),
  tool({
    name: "alerts.preview",
    about: "How often an alert would have fired in the last 7 days, before it is made.",
    input: z.strictObject({ watch: watchShape }),
    async run({ watch }, call) {
      const { fired, enoughHistory, threshold, value, history } = await alertPreview({ ...scopeIn(call), rule: watch as never }, call.actor);
      return { data: { says: `It would have fired ${fired} times in 7 days`, limit: threshold, now: value, highest: history.reduce((most: number, point: { v: number }) => Math.max(most, Number(point.v)), 0) }, notes: enoughHistory ? undefined : ["There are fewer than 7 days of data, so this says little."] };
    },
  }),
  tool({
    name: "alerts.code",
    about: "The code of an alert made on screen, to keep it with the app's own definitions.",
    input: z.strictObject({ id: z.string() }),
    run({ id }) {
      const alerts = readable().query<{ id: string; name: string; rule: string }, []>("SELECT id, name, rule FROM alerts").all();
      const alert = alerts.find((each) => each.id === id.replace(/^alert:/, "")) ?? noSuch("alert", id, alerts.map((each) => each.id));
      return { data: alertFile({ ...alert, rule: JSON.parse(alert.rule) as AlertRule }) };
    },
  }),
  tool({
    name: "channels.list",
    about: "Where alerts are sent. Addresses and secrets are never shown.",
    input: nothingAsked,
    run: (_, call) => rows([...readable().query<{ id: string; kind: string; name: string }, []>("SELECT id, kind, name FROM channels").all().map(({ id, kind, name }) => ({ id, says: name, kind })), ...registry.channels.map(({ name, file }) => ({ id: name, says: name, kind: `code, ${file}` }))], call, "Alerts are sent nowhere: no channel is set up."),
  }),
  tool({
    name: "definitions.list",
    about: "The files of definitions that Vigie runs from its own folder, those that failed to load, and whether they are the ones last pushed.",
    rows: 200,
    input: nothingAsked,
    run: (_, call) => ({ ...rows(registry.loaded.map(({ file, kind, label, ok, error }) => filled({ file, kind, says: label, state: ok ? "running" : "did not load", why: error })), call, "No definition file is there."), notes: rulesNow(call.project) }),
  }),
  tool({
    name: "services.connect",
    about: "The settings that make a service send its telemetry here. Keys are made in Settings and never shown.",
    input: z.strictObject({ service: z.string().min(1) }),
    run: ({ service }) => ({ data: { OTEL_SERVICE_NAME: service, OTEL_EXPORTER_OTLP_ENDPOINT: config.mode === "local" ? `http://localhost:${config.ingestPort}` : `${config.publicUrl}/otlp`, OTEL_EXPORTER_OTLP_PROTOCOL: "http/protobuf", OTEL_EXPORTER_OTLP_HEADERS: "authorization=<an ingest key from Settings>" } }),
  }),
  tool({
    name: "whoami",
    about: "Who you are here and what you may do.",
    rows: 1,
    input: nothingAsked,
    run: (_, call) => ({ data: { name: call.actor.name, project: call.project, environment: environmentSaid(call), may: heldIn(call.actor.access, call.project) } }),
  }),
];
