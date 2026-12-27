/**
 * Two days of an invented shop, "Comptoir Lune", as its telemetry tells them. Everything questions.test.ts asks about
 * happened here, so each answer can be checked against what is written below.
 */
import { forVigie } from "../../server/access/reading.ts";
import { processBoard } from "../../server/api/process-board.ts";
import { registry } from "../../server/extensions/index.ts";
import { insert } from "../../server/lib/clickhouse.ts";
import { db } from "../../server/state/db.ts";
import { noteIssues } from "../../server/state/issues.ts";
import { declareRelease } from "../../server/state/releases.ts";
import { startAccounts, owner } from "../support/new-server.ts";
import { migrate } from "../../server/schema.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
type Attributes = Record<string, string | number | undefined>;

export const INES = "usr_ines";
export const TROUBLE = { release: "2.8.1", released: 5 * HOUR, parcelo: 80 * MINUTE, waiting: 14, timeouts: 38 };

const texts = (attributes: Attributes) => Object.fromEntries(Object.entries(attributes).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])));
const hex = (length: number) => crypto.randomUUID().replaceAll("-", "").slice(0, length).padEnd(length, "0");

class World {
  readonly logs: any[] = [];
  readonly spans: any[] = [];
  readonly problems = new Map<string, { first: number; last: number }>();
  constructor(readonly now: number) {}

  ago = (ms: number) => this.now - ms;
  /** The release in service at a moment. */
  release = (at: number) => (at >= this.ago(TROUBLE.released) ? TROUBLE.release : "2.8.0");

  log(at: number, service: string, attributes: Attributes, more: { trace?: string; span?: string; level?: string; body?: string } = {}) {
    const row = {
      Timestamp: new Date(at).toISOString(), EventId: crypto.randomUUID(), TraceId: more.trace ?? "", SpanId: more.span ?? "", SeverityText: more.level ?? "info", SeverityNumber: 9,
      ServiceName: service, Environment: "PRD", ServiceVersion: this.release(at), InstanceId: attributes.workerId ? String(attributes.workerId) : `${service}-1`, Body: more.body ?? "", LogAttributes: texts(attributes), ResourceAttributes: {}, Project: "",
    };
    noteIssues([row], "log");
    const problem = (row.LogAttributes as Record<string, string>)["vigie.fingerprint"];
    if (problem) {
      const seen = this.problems.get(problem) ?? { first: at, last: at };
      this.problems.set(problem, { first: Math.min(seen.first, at), last: Math.max(seen.last, at) });
    }
    this.logs.push(row);
    return row;
  }

  span(at: number, service: string, name: string, ms: number, attributes: Attributes, more: { trace: string; parent?: string; failed?: string; kind?: string }) {
    const id = hex(16);
    this.spans.push({
      Timestamp: new Date(at).toISOString(), TraceId: more.trace, SpanId: id, ParentSpanId: more.parent ?? "", SpanName: name, SpanKind: more.kind ?? "Internal", ServiceName: service, Environment: "PRD", ServiceVersion: this.release(at), InstanceId: `${service}-1`,
      Duration: Math.round(ms * 1e6), StatusCode: more.failed ? "Error" : "Unset", StatusMessage: more.failed ?? "", SpanAttributes: texts(attributes), ResourceAttributes: {}, EventsTimestamp: [], EventsName: [], EventsAttributes: [], Project: "",
    });
    return id;
  }

  request(at: number, method: string, route: string, { status = 200, ms = 60, user, trace = hex(32), ...more }: Attributes & { status?: number; ms?: number; user?: string; trace?: string } = {}) {
    const root = this.span(at, "shop-api", `${method} ${route}`, ms, { "http.route": route, "http.request.method": method, "http.response.status_code": status, "user.id": user }, { trace, kind: "Server", failed: status >= 500 ? "" : undefined });
    this.log(at + ms, "shop-api", { method, "route.pattern": route, status, durationMs: ms, outcome: status >= 500 ? "failed" : status >= 400 ? "refused" : "succeeded", "user.id": user, "workspace.accountId": user ? "acc_atelier" : undefined, ...more }, { trace, span: root, level: status >= 500 ? "error" : "info" });
    return { trace, root };
  }

  job(at: number, kind: string, key: string, { run = `run_${kind}_${key}`, ms = 400, worker = "worker-1", outcome = "succeeded", type = outcome === "succeeded" ? "DONE" : "FAILED", attempt = 1, trace = hex(32), ...more }: Attributes & { run?: string; ms?: number; worker?: string; outcome?: string; type?: string; attempt?: number; trace?: string } = {}) {
    const root = this.span(at, "shop-worker", kind, ms, { "task.kind": kind, "task.id": run }, { trace, kind: "Consumer" });
    this.log(at + ms, "shop-worker", { "task.kind": kind, "task.id": run, "task.key": key, "task.subject.type": "order", "task.subject.id": key, "task.attempt": attempt, workerId: worker, durationMs: ms, outcome, "taskOutcome.type": type, ...more }, { trace, span: root });
    return { trace, root };
  }

  call(at: number, service: string, host: string, method: string, path: string, ms: number, status: number, inside: { trace: string; root: string }, failed?: string) {
    return this.span(at, service, `${method} ${path}`, ms, { "server.address": host, "http.request.method": method, "url.path": path, "http.response.status_code": status || undefined }, { trace: inside.trace, parent: inside.root, kind: "Client", failed });
  }
}

/** Every 7th, and so on: the same shop each time. */
const each = (n: number, run: (i: number) => void) => Array.from({ length: n }, (_, i) => i).forEach(run);

export async function buildWorld() {
  await startAccounts();
  await migrate();
  const now = Date.now();
  const w = new World(now);

  registry.catalog = { ...registry.catalog, providers: { "api.paynest.example": "Paynest", "api.parcelo.example": "Parcelo", "api.postwing.example": "Postwing", "api.taxbox.example": "Taxbox" } };
  registry.identities.push({ kind: "identity", file: "identity.ts", people: async () => [{ id: INES, name: "Inès Roche", accountId: "acc_atelier", accountName: "Atelier Roche" }, { id: "usr_paul", name: "Paul Lenoir", accountId: "acc_atelier", accountName: "Atelier Roche" }] } as never);
  registry.processes.push({
    kind: "process", id: "shipping", title: "Order shipping", subject: "order", file: "shipping.ts", sla: "1d",
    steps: [{ kind: "orders.confirm", label: "Confirmed" }, { kind: "parcels.book", label: "Parcel booked", expectWithin: "15m", provider: "Parcelo" }, { kind: "parcels.collected", label: "Collected", expectWithin: "48h" }],
  } as never);

  // Two days of ordinary traffic: 2,880 requests, 0.1 % of them slow for no reason.
  each(2_880, (i) => {
    const at = w.ago(48 * HOUR) + i * MINUTE;
    w.request(at, "GET", "/catalogue", { ms: 40 + (i % 9) * 5, user: i % 3 ? undefined : i % 2 ? INES : "usr_paul" });
  });
  // GET /orders asks for one customer at a time since 2.8.1.
  each(600, (i) => {
    const at = w.ago(10 * HOUR) + i * MINUTE;
    const slow = at >= w.ago(TROUBLE.released);
    const inside = w.request(at, "GET", "/orders", { ms: slow ? 1_800 + (i % 5) * 20 : 180 + (i % 5) * 10, "db.queries": slow ? 39 : 2, user: "usr_paul" });
    each(slow ? 38 : 1, (q) => void w.span(at + 5 + q * 40, "shop-api", "SELECT customer", 38, { "db.system": "postgresql", "db.query.text": `SELECT * FROM "customer" WHERE "id" = $1` }, { trace: inside.trace, parent: inside.root, kind: "Client" }));
  });
  // Five screens left open: a connection that stays is not a slow request.
  each(5, (i) => void w.request(w.ago(6 * HOUR) + i * HOUR, "GET", "/live", { ms: 1_800_000, "http.response.header.content-type": "text/event-stream" }));
  // Yesterday, one account read the whole catalogue in ten minutes.
  each(400, (i) => void w.request(w.ago(26 * HOUR) + i * 1_500, "GET", "/catalogue", { ms: 45, "workspace.accountId": "acc_crawl" }));

  // Orders that shipped: worker-1 took two out of three.
  each(180, (i) => {
    const at = w.ago(30 * HOUR) + i * 10 * MINUTE;
    const order = `order_${7500 + i}`;
    const troubled = at >= w.ago(TROUBLE.parcelo + 10 * MINUTE);
    w.job(at, "orders.confirm", order);
    const booked = w.job(at + 2 * MINUTE, "parcels.book", order, { worker: troubled || i % 3 ? "worker-1" : "worker-2", ms: 500 });
    w.call(at + 2 * MINUTE + 20, "shop-worker", "api.parcelo.example", "POST", "/v2/parcels", 280 + (i % 7) * 10, 201, booked);
    if (at + 60 * MINUTE < w.now) w.job(at + 60 * MINUTE, "parcels.collected", order);
  });
  // Since 80 minutes, no call to Parcelo answers worker-2: 14 paid orders wait, 38 attempts failed. order_7781 is one of them.
  const attempts = Array.from({ length: TROUBLE.waiting }, (_, i) => (i < 12 ? 3 : 1));
  attempts.forEach((tries, i) => {
    const order = `order_${7776 + i}`;
    const paid = w.ago(TROUBLE.parcelo) + i * 3 * MINUTE;
    w.job(paid, "orders.confirm", order);
    each(tries, (n) => {
      const at = paid + MINUTE + n * 20 * MINUTE;
      const run = w.job(at, "parcels.book", order, { worker: "worker-2", ms: 30_000, "workspace.accountId": i % 2 ? "acc_atelier" : "acc_nord", outcome: "failed", type: "RETRY", attempt: n + 1, "taskOutcome.code": "PARCELO_TIMEOUT", "error.name": "ParceloTimeout", "error.message": "Parcelo did not answer in 30 s", why: "Parcelo did not answer in 30 s" });
      w.call(at + 10, "shop-worker", "api.parcelo.example", "POST", "/v2/parcels", 29_900, 0, run, "The operation timed out");
    });
  });

  // Inès could not pay, at two hours. The cause is written down.
  const pay = w.request(w.ago(2 * HOUR), "POST", "/orders/:id/pay", { status: 500, ms: 900, user: INES, "order.id": "order_7790", "error.name": "PaymentRefused", "error.message": "The payment could not be taken", why: "Paynest answered 502 to the charge", fix: "Try again when Paynest is back" });
  w.span(w.ago(2 * HOUR) + 5, "shop-api", "SELECT order", 4, { "db.system": "postgresql", "db.query.text": 'SELECT * FROM "order" WHERE "id" = $1' }, { trace: pay.trace, parent: pay.root, kind: "Client" });
  w.call(w.ago(2 * HOUR) + 20, "shop-api", "api.paynest.example", "POST", "/charges", 700, 502, pay, "HTTP 502");
  // An invoice that failed too, whose event does not say why. A part inside it does.
  const invoice = w.request(w.ago(90 * MINUTE), "GET", "/invoices/:id", { status: 500, ms: 240, user: "usr_paul" });
  w.call(w.ago(90 * MINUTE) + 20, "shop-api", "api.taxbox.example", "GET", "/rates", 180, 404, invoice, "No tax rate for country XK");
  // Ordinary calls to Paynest, for the usual time.
  each(200, (i) => void w.call(w.ago(40 * HOUR) + i * 11 * MINUTE, "shop-api", "api.paynest.example", "POST", "/charges", 210 + (i % 5) * 10, 200, w.request(w.ago(40 * HOUR) + i * 11 * MINUTE, "POST", "/orders/:id/pay", { ms: 320, user: "usr_paul" })));

  // A problem fixed two days ago, back in 2.8.1. And robots turned away, which everyone knows about.
  each(6, (i) => void w.job(w.ago(4 * HOUR) + i * 30 * MINUTE, "tax.declare", `order_${7700 + i}`, { outcome: "failed", "taskOutcome.code": "TAX_ID_MISSING", "error.name": "TaxIdMissing", "error.message": "The customer has no tax id" }));
  each(120, (i) => void w.log(w.ago(47 * HOUR) + i * 23 * MINUTE, "shop-api", { "error.name": "RobotRefused", "error.message": "A robot was turned away" }, { level: "error" }));

  // AI wrote product texts: 40 a day, then 300 today.
  each(340, (i) => {
    const at = i < 40 ? w.ago(40 * HOUR) + i * 10 * MINUTE : w.ago(8 * HOUR) + (i - 40) * MINUTE;
    w.log(at, "shop-worker", { operation: "ai.generate", outcome: "succeeded", "ai.feature": "product-texts", "ai.model": "small-1", "ai.tokens": 900, "ai.costUsd": 0.02, "ai.durationMs": 1_200 });
  });

  await insert("logs", w.logs.map((row) => JSON.stringify(row)).join("\n"));
  await insert("spans", w.spans.map((row) => JSON.stringify(row)).join("\n"));

  // Vigie stamps a problem when it hears of it. These were heard two days in one go.
  for (const [fingerprint, { first, last }] of w.problems) db.query("UPDATE issues SET first_seen = ?, last_seen = ?, status = 'open', regressed = 0, regressed_in = NULL WHERE fingerprint = ?").run(first, last, fingerprint);
  db.query("UPDATE issues SET first_seen = ?, regressed = 1, regressed_in = ?, resolved_at = ? WHERE name = 'TaxIdMissing'").run(w.ago(9 * 24 * HOUR), TROUBLE.release, w.ago(48 * HOUR));

  declareRelease({ service: "shop-api", version: TROUBLE.release, environment: "PRD" }, owner);
  db.query("UPDATE deployments SET at = ?").run(w.ago(TROUBLE.released));

  const alert = db.query("INSERT INTO alerts (id, name, family, rule, managed_in, state, value, since, last_fired, last_checked) VALUES (?, ?, 'tasks', ?, 'app', ?, ?, ?, ?, ?)");
  alert.run("parcels-failing", "Parcels cannot be booked", JSON.stringify({ when: { source: "task-failure-rate", kind: "parcels.book" }, above: 20, window: "15m", unit: "%" }), "firing", 100, w.ago(70 * MINUTE), w.ago(70 * MINUTE), now);
  alert.run("memory-high", "Memory is high", JSON.stringify({ when: { source: "metric", name: "process.memory.usage", agg: "max" }, above: 900, window: "5m", unit: "MB" }), "ok", 610, null, w.ago(30 * HOUR), now);
  db.query("INSERT INTO incidents (alert_id, started, peak) VALUES ('parcels-failing', ?, 100)").run(w.ago(70 * MINUTE));
  each(8, (i) => void db.query("INSERT INTO incidents (alert_id, started, ended, peak) VALUES ('memory-high', ?, ?, 950)").run(w.ago((30 + i * 60) * HOUR), w.ago((29 + i * 60) * HOUR)));

  const problem = (name: string) => db.query<{ fingerprint: string }, [string]>("SELECT fingerprint FROM issues WHERE name = ?").get(name)!.fingerprint;
  return { now, ago: w.ago, pay: pay.trace, invoice: invoice.trace, problem, robots: problem("RobotRefused"), /** The Processes page, as it opens. */ board: () => forVigie(() => processBoard({ env: "PRD", from: now - HOUR, to: now }, { ...owner, id: "ada", through: "app" })) };
}
