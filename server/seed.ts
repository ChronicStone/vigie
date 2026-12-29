import { customers, type Customer, drawn, visiting } from "../definitions/people/customers.ts";
import { seedBrowser } from "./seed-browser.ts";
import { delivery, type Arrived, type Payload } from "./seed-delivery.ts";
import { mailQueue, oldest, parcelQueue, PARCELS, type Mail, type Sent } from "./seed-jobs.ts";
import { machineAt } from "./seed-machines.ts";
import { serversAt } from "./seed-servers.ts";
import { modelWork } from "./seed-models.ts";
import { releaseAt } from "./seed-versions.ts";
import { Visits } from "./seed-visits.ts";
import { jobWork, WORK, type Route, type Work } from "./seed-work.ts";

/** Realistic telemetry from Comptoir Lune, a made-up shop, sent over real OTLP/HTTP, so a local Vigie shows a full product within seconds. */
const rand = (max = 1) => Math.random() * max;
const pick = <T>(list: readonly T[]) => list[Math.floor(rand(list.length))]!;
const hex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
const ns = (ms: number) => `${BigInt(Math.round(ms * 1000)) * 1000n}`;
const attr = (map: Record<string, unknown>) =>
  Object.entries(map)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([key, value]) => ({ key, value: typeof value === "number" ? (Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value }) : typeof value === "boolean" ? { boolValue: value } : { stringValue: String(value) } }));

const resource = (service: string, instance: string, environment: string, version = "1ed5c2dc") => ({
  attributes: attr({ "service.name": service, "service.version": version, "service.instance.id": instance, "deployment.environment.name": environment }),
});

type Batch = { spans: Map<string, any[]>; logs: Map<string, any[]> };
const add = (map: Map<string, any[]>, key: string, value: any) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

function span(trace: string, parent: string, name: string, kind: number, start: number, duration: number, attributes: Record<string, unknown>, error?: string, events?: any[]) {
  const id = hex(8);
  return {
    traceId: trace,
    spanId: id,
    parentSpanId: parent,
    name,
    kind,
    startTimeUnixNano: ns(start),
    endTimeUnixNano: ns(start + duration),
    attributes: attr(attributes),
    status: error ? { code: 2, message: error } : { code: 1 },
    events: events ?? [],
  };
}

/** What went wrong today, in minutes before the seed started. The newest release did most of it, and one worker stopped by itself. */
const TROUBLE = { release: 53, stockLocked: 51, workerLost: 41, mailRefused: 28 };
const since = (t: number, minutes: number) => t >= began - minutes * 60_000;
const API = ["api-7f9c", "api-2b1e"];
/** Most calls take their usual time, a few take three times it. */
const pace = () => 0.32 + Math.pow(rand(), 2.6) * 1.1;
const codeAt = (at?: string, name?: string) => (at ? { "code.file.path": at.slice(0, at.lastIndexOf(":")), "code.line.number": Number(at.slice(at.lastIndexOf(":") + 1)), "code.function.name": name } : {});

type Task = { id: string; kind: string; key?: string; account?: string; runAt?: number };
/** The function that puts work in a queue, and what it puts there. */
type Recorded = { by: string; tasks: Task[] };
const recorded = (tasks: Task[], t: number) => tasks.map((task) => ({ name: "task.recorded", timeUnixNano: ns(t), attributes: attr({ "task.id": task.id, "task.kind": task.kind, "task.key": task.key, "workspace.accountId": task.account, "task.runAt": task.runAt && new Date(task.runAt).toISOString() }) }));

/** Writes the spans of a list of steps, one after the other, and says when the last one ended. */
function perform(list: Work[], place: { batch: Batch; key: string; trace: string; parent: string; at: number; pace: number; caller?: string; fails?: { host: string; status: number; message: string }; records?: Recorded }) {
  const did = { at: place.at, queries: 0, dbMs: 0, repeated: 0, statement: "" };
  for (const step of list) {
    const took = (by = 1) => Math.max(0.2, step.ms * place.pace * by * (0.85 + rand(0.3)));
    const at = { ...codeAt(step.at, step.does === "code" ? step.name : place.caller) };
    const times = step.times ? step.times[0] + Math.floor(rand(step.times[1] - step.times[0] + 1)) : 1;
    if (step.does === "code") {
      const own = took();
      const from = did.at;
      const id = hex(8);
      const inside = perform(step.inside ?? [], { ...place, parent: id, at: from + own * 0.4, caller: step.name });
      did.at = inside.at + own * 0.6;
      add(place.batch.spans, place.key, { ...span(place.trace, place.parent, step.name, 1, from, did.at - from, at, undefined, place.records?.by === step.name ? recorded(place.records.tasks, did.at - 0.5) : undefined), spanId: id });
      did.queries += inside.queries;
      did.dbMs += inside.dbMs;
      if (inside.repeated > did.repeated) Object.assign(did, { repeated: inside.repeated, statement: inside.statement });
      continue;
    }
    for (let i = 0; i < times; i++) {
      const d = took();
      if (step.does === "sql") {
        const [verb, table] = [step.name.split(" ")[0], step.name.match(/(?:FROM|INTO|UPDATE) "(\w+)"/)?.[1]];
        add(place.batch.spans, place.key, span(place.trace, place.parent, `pg.query:${verb} ${table}`, 3, did.at, d, { "db.system": "postgresql", "db.query.text": step.name, "db.response.returned_rows": step.rows, "server.address": "postgres", ...at }));
        did.queries++;
        did.dbMs += d;
      } else if (step.does === "redis") {
        add(place.batch.spans, place.key, span(place.trace, place.parent, `redis.${step.name.split(" ")[0]!.toLowerCase()}`, 3, did.at, d, { "db.system": "redis", "server.address": "redis", "db.operation.name": step.name.split(" ")[0], "redis.command": step.name, "cache.hit": rand() < 0.94, ...at }));
      } else {
        const [method, host] = step.name.split(" ") as [string, string];
        const failed = place.fails?.host === host ? place.fails : undefined;
        add(place.batch.spans, place.key, span(place.trace, place.parent, step.name, 3, did.at, d, { "http.request.method": method, "url.full": `https://${host}${step.path}`, "server.address": host, "http.response.status_code": failed?.status ?? (method === "POST" ? 201 : 200), "provider.operation": step.operation, ...at }, failed?.message));
      }
      did.at += d + 0.15;
    }
    if (step.does === "sql" && times > 3 && times > did.repeated) Object.assign(did, { repeated: times, statement: step.name });
  }
  return did;
}

/** What someone comes with: two of these each, the first most of the time. */
const DEVICES = [["Chrome", "142", "macOS"], ["Safari", "19", "iOS"], ["Firefox", "145", "Windows"], ["Chrome", "142", "Android"], ["Edge", "142", "Windows"]] as const;
function comesWith(person: string, t: number) {
  const other = drawn("device", person, Math.floor(t / 7_200_000)) > 0.72 ? 1 : 0;
  const [name, version, os] = DEVICES[Math.floor(drawn("device", person, other) * DEVICES.length)]!;
  return { "userAgent.browser.name": name, "userAgent.browser.version": version, "userAgent.os.name": os };
}

type Asked = { route?: Route; customer?: Customer; records?: Recorded; /** The card is taken, and the order leaves with Parcelo. */ parcel?: boolean; /** Pressed on a page: its trace and its call. What follows an order is of the others. */ page?: { trace: string; parent: string; fails?: boolean } };
const CHECKOUT = WORK.find(({ name }) => name === "v1.orders.checkout")!;
const WEBHOOK = WORK.find(({ name }) => name === "v1.payments.webhook")!;

function request(batch: Batch, t: number, environment: string, asked: Asked = {}) {
  const latest = since(t, TROUBLE.release);
  const routes = latest ? WORK.filter(({ dropped }) => !dropped) : WORK;
  let x = rand(routes.reduce((sum, route) => sum + route.weight, 0));
  const route: Route = asked.route ?? routes.find((one) => (x -= one.weight) <= 0) ?? WORK[0]!;
  const { method, pattern, name } = route;
  // Paynest calls the webhook: nobody sits in front of a browser.
  const byHand = route !== WEBHOOK;
  const customer = asked.customer ?? visiting(t);
  const trace = asked.page?.trace ?? hex(16);
  const instance = pick(API);
  const key = `shop-api|${instance}|${environment}|${versionAt(t)}`;
  // One in six, counted rather than drawn: with few orders the release that broke it must still show.
  const declined = asked.page?.fails ?? (route === CHECKOUT && !asked.parcel && latest && ++charged % 6 === 0);
  const denied = !asked.route && !declined && rand() < 0.008;
  const invalid = !asked.route && !declined && !denied && method !== "GET" && rand() < 0.015;
  const status = declined ? 500 : denied ? 401 : invalid ? 422 : method === "POST" ? 201 : 200;
  const rootId = hex(8);
  let steps = denied ? route.work(latest).slice(0, 1) : route.work(latest);
  // One import held the stock of every order for most of a minute.
  const locked = pattern === "/v1/orders" && since(t, TROUBLE.stockLocked) && !since(t, TROUBLE.stockLocked - 1);
  if (locked) steps = JSON.parse(JSON.stringify(steps).replace('"ms":96', `"ms":${Math.round(8000 + rand(52_000))}`)) as Work[];
  const job = name === "v1.exports.store" ? { kind: "exports.process", by: "ExportsController.store" } : name === "v1.contracts.update" ? { kind: "pipedeck.company.sync", by: "ContractsController.update" } : null;
  const made = job && !denied && !invalid ? { id: newTask(), kind: job.kind } : null;
  const records = asked.records ?? (made && job ? { by: job.by, tasks: [made] } : undefined);
  const did = perform(steps, { batch, key, trace, parent: rootId, at: t + 1.5, pace: pace(), fails: declined ? { host: "api.paynest.example", status: 402, message: "402 card_declined" } : undefined, records });
  const duration = did.at + 1 - t;
  const root = { ...span(trace, asked.page?.parent ?? "", `${method} ${pattern}`, 2, t, duration, { "http.request.method": method, "http.route": pattern, "http.response.status_code": status, ...(byHand && { "user.id": customer.person }), "workspace.accountId": customer.account }, status >= 500 ? "Card declined is not handled" : undefined), spanId: rootId };
  add(batch.spans, key, root);
  const attributes: Record<string, unknown> = {
    operation: name.replace("v1.", ""),
    action: name.replace("v1.", "").replace(".", "_"),
    outcome: declined || invalid ? "failed" : denied ? "denied" : "succeeded",
    durationMs: Math.round(duration * 10) / 10,
    status,
    method,
    path: pattern.replace(":id", `01j${hex(4)}`),
    "route.name": name,
    "route.pattern": pattern,
    requestId: `req_${hex(6)}`,
    ...(byHand && { "user.id": customer.person }),
    "workspace.accountId": customer.account,
    "db.queries": did.queries,
    "db.durationMs": Math.round(did.dbMs * 10) / 10,
    "db.repeatedQueries": did.repeated,
    "db.repeatedStatement": did.statement.slice(0, 160) || undefined,
    ...(byHand && comesWith(customer.person, t)),
  };
  if (denied) attributes.reason = "SESSION_ENDED";
  if (invalid) attributes.reason = "E_VALIDATION_ERROR";
  if (declined) {
    Object.assign(attributes, {
      reason: "CARD_DECLINED",
      why: "Paynest declined the card, and nothing in the checkout handles it.",
      fix: "Catch CardDeclined in the checkout and ask for another card.",
      "error.name": "CardDeclined",
      "error.message": "Card declined is not handled",
      "error.stack": "CardDeclined: Card declined is not handled\n    at Payment.charge (app/modules/checkout/payment.ts:51:11)\n    at CheckoutController.store (app/modules/checkout/checkout_controller.ts:44:5)",
      "paynest.remote.lastOperation": "createCharge",
      "paynest.remote.lastStatus": 402,
    });
  }
  const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
  add(batch.logs, key, {
    timeUnixNano: ns(t + duration),
    severityText: level,
    severityNumber: level === "error" ? 17 : level === "warn" ? 13 : 9,
    body: { stringValue: `${method} ${pattern} ${status} in ${Math.round(duration)}ms` },
    attributes: attr(attributes),
    traceId: trace,
    spanId: rootId,
  });
  const ended = t + duration;
  if (made?.kind === "exports.process") taskAttempt(batch, ended + 300, environment, { key: `export:${id26()}`, trace: hex(16), kind: made.kind, taskId: made.id, number: 1, integration: "platform", duration: 3000 + rand(9000), account: customer.account, user: customer.person });
  if (made?.kind === "pipedeck.company.sync") taskAttempt(batch, ended + 300, environment, { key: `company:${customer.account.slice(4)}`, trace: hex(16), kind: made.kind, taskId: made.id, number: 1, integration: "pipedeck", duration: 200 + rand(700), host: "api.pipedeck.example", method: "POST", path: "/crm/v3/objects/companies", account: customer.account });
  if (status < 400 && route === CHECKOUT && !asked.page) orderFlow(batch, ended + 700 + rand(900), environment, customer, asked.parcel);
  return { ms: duration, status };
}

type Attempt = { /** Left out, any of those that answer. */ worker?: string; trace: string; kind: string; key: string; taskId: string; number: number; integration: string; fails?: { type: "retry" | "fail"; code: string; why: string; fix: string; errorName: string; message: string; status?: number; /** Its first frame, when it is not the call to the provider. */ thrownAt?: string }; duration: number; host?: string; method?: string; path?: string; status?: number; extra?: Record<string, unknown>; account?: string; user?: string; causedBy?: string; waitMs?: number; nextTry?: number; records?: Task[] };

/** The only thing a worker says before a run ends: that it took it. */
const started = (a: Pick<Attempt, "kind" | "taskId" | "key" | "number" | "account">, worker: string) => ({ operation: `task.${a.kind}`, action: "task.started", "task.id": a.taskId, "task.key": a.key, "task.attempt": a.number, "workspace.accountId": a.account, workerId: worker, logger: "tasks" });

const hostSpanName = (method: string, host: string) => `${method} ${host}`;

/** When it ended: its work may take longer than what was asked of it. */
function taskAttempt(batch: Batch, t: number, environment: string, a: Attempt): number {
  const worker = a.worker ?? (since(t, TROUBLE.workerLost) ? "worker-1" : `worker-${1 + Math.floor(rand(2))}`);
  const key = `shop-worker|${worker}|${environment}|${versionAt(t)}`;
  const failed = Boolean(a.fails);
  const rootId = hex(8);
  add(batch.logs, key, { timeUnixNano: ns(t + 1), severityText: "info", severityNumber: 9, body: { stringValue: `Starting ${a.kind}, try ${a.number}` }, attributes: attr(started(a, worker)), traceId: a.trace, spanId: rootId });
  const { at: cursor, queries, dbMs } = perform(jobWork(a.kind), { batch, key, trace: a.trace, parent: rootId, at: t + 2, pace: pace(), caller: `${a.kind}.handle` });
  const remote = a.host ? Math.max(5, a.duration * 0.7) : 0;
  a = { ...a, duration: Math.max(a.duration, cursor - t + remote + 3) };
  add(batch.spans, key, { ...span(a.trace, "", `task ${a.kind}`, 5, t, a.duration, { "task.kind": a.kind, "task.id": a.taskId, "task.attempt": a.number, "task.key": a.key }, failed ? "try failed" : undefined, a.records && recorded(a.records, t + a.duration - 1)), spanId: rootId });
  if (a.host) {
    const status = a.fails?.status ?? a.status ?? (a.method === "POST" ? 201 : 200);
    const [integration] = a.kind.split(".") as [string];
    add(batch.spans, key, span(a.trace, rootId, hostSpanName(a.method!, a.host), 3, cursor, remote, { "http.request.method": a.method, "url.full": `https://${a.host}${a.path}`, "server.address": a.host, "http.response.status_code": status, ...codeAt(`app/modules/${integration}/services/${integration}.client.ts:92`, `${integration}.client.request`) }, status >= 400 ? `HTTP ${status} ${a.fails?.code ?? ""}`.trim() : undefined));
  }
  // Real tasks often decide there is nothing to do. A skip is not a failure, and the data must show that.
  const skip = !failed && (a.kind === "parcelo.ship" || a.kind === "tax.declare") && rand(1) < 0.07 ? "NOT_SHIPPABLE" : "";
  const attributes: Record<string, unknown> = {
    operation: `task.${a.kind}`,
    action: "task.attempt",
    outcome: failed ? "failed" : skip ? "skipped" : "succeeded",
    ...(skip ? { "taskOutcome.reason": skip } : {}),
    durationMs: Math.round(a.duration),
    "task.kind": a.kind,
    "task.key": a.key,
    "task.id": a.taskId,
    "task.run": 1,
    "task.attempt": a.number,
    "task.integration": a.integration,
    "task.waitMs": a.waitMs ?? Math.round(120 + rand(1400)),
    "task.causedBy": a.causedBy,
    "task.retryAt": a.nextTry && new Date(a.nextTry).toISOString(),
    "taskOutcome.type": skip ? "SKIP" : (a.fails?.type ?? "done").toUpperCase(),
    workerId: worker,
    "db.queries": queries,
    "db.durationMs": Math.round(dbMs),
    "db.repeatedQueries": 0,
    "user.id": a.user,
    "workspace.accountId": a.account,
    ...a.extra,
  };
  if (a.fails) {
    Object.assign(attributes, { reason: a.fails.code, "taskOutcome.code": a.fails.code, why: a.fails.why, fix: a.fails.fix, "error.name": a.fails.errorName, "error.message": a.fails.message, "error.stack": `${a.fails.errorName}: ${a.fails.message}\n    at ${a.fails.thrownAt ?? `${a.kind.split(".")[0]}Client.request (app/modules/${a.kind.split(".")[0]}/services/${a.kind.split(".")[0]}.client.ts:${a.fails.errorName === "MailboxUnknown" ? "93:11" : "92:13"})`}\n    at ${a.kind.replace(/\W/g, "_")}.handle (app/modules/${a.kind.split(".")[0]}/handlers/${a.kind.split(".")[1] ?? "main"}.handler.ts:41:20)\n    at TaskRunner.run (node_modules/@acme/tasks/runner.js:88:5)` });
  }
  add(batch.logs, key, {
    timeUnixNano: ns(t + a.duration),
    severityText: failed ? "error" : "info",
    severityNumber: failed ? 17 : 9,
    body: { stringValue: `job ${a.kind} ${failed ? (a.fails!.type === "retry" ? "will retry" : "failed") : "ok"} in ${Math.round(a.duration)}ms` },
    attributes: attr(attributes),
    traceId: a.trace,
    spanId: rootId,
  });
  return t + a.duration;
}

const id26 = () => `01j${hex(5)}`;
const newTask = () => `tsk_${hex(6)}`;
/** The first order after worker-2 stops is 7781. */
const STUCK = 7781;
const orderKey = (number: number) => `order:order_${number}`;
let order = 0;
/** The number before the first, for so many orders before the worker stops. With room for a busy day: once the numbers before 7781 are used up, two orders would have the same one. A demo shorter than that trouble has none before it. */
export function firstOrder(expected: number) {
  const before = Math.max(0, expected);
  return Math.max(1000, Math.round(STUCK - before - 4 * Math.sqrt(before)));
}
/** Cards asked since the newest release. */
let charged = 0;
/** Orders paid since the last time the metrics were sent. */
let paid = 0;
const nextOrder = (t: number) => (since(t, TROUBLE.workerLost) ? (order = Math.max(order + 1, STUCK)) : (order = Math.min(order + 1, STUCK - 1)));
/** A template lost in one release and put back in the next: an issue someone can call fixed. */
const LOST_TEMPLATE = { type: "fail" as const, code: "TEMPLATE_MISSING", why: "The receipt template for Belgium is not in this release.", fix: "Put receipts/fr-BE.html back.", errorName: "TemplateMissing", message: "Receipt template fr-BE is missing", thrownAt: "Templates.fill (app/modules/receipts/services/templates.ts:24:13)" };
const RATE_LIMIT = { type: "retry" as const, code: "PROVIDER_RATE_LIMITED", why: "Parcelo answered 429 after 3 calls in 10 s.", fix: "The retry is scheduled in 1 min. Lower parcelo.ship concurrency if this repeats.", errorName: "ProviderRateLimited", message: "429 from Parcelo", status: 429 };
const THROTTLED = { type: "retry" as const, code: "POSTWING_THROTTLED", why: "Postwing takes 4 e-mails a minute, and the shop sends more.", fix: "Send fewer a minute, or raise the Postwing quota.", errorName: "Throttling", message: "Maximum sending rate exceeded", status: 429 };
const NO_MAILBOX = { type: "fail" as const, code: "MAILBOX_UNKNOWN", why: "The mailbox of this customer does not exist.", fix: "Ask the customer for another address.", errorName: "MailboxUnknown", message: "The mailbox does not exist", status: 400 };
const VAT = { type: "fail" as const, code: "TALLIO_UNKNOWN_VAT", why: "Tallio does not know the VAT number of this customer.", fix: "Correct the VAT number of the customer, then run the job again.", errorName: "TallioUnknownVatError", message: "Unknown VAT number", status: 400 };

let mails = mailQueue();
let parcels = parcelQueue();

/** What is due at Postwing: sent, or refused and tried again later. */
function sendMails(batch: Batch, until: number, environment: string) {
  mails.run(until, (at) => since(at, TROUBLE.mailRefused), (mail, at, result) => mailAttempt(batch, at, environment, mail, result));
}
function mailAttempt(batch: Batch, at: number, environment: string, mail: Mail, result: Sent) {
  const refused = result.did !== "sent";
  const gone = !refused && mail.key !== orderKey(STUCK) && rand() < 0.003;
  taskAttempt(batch, at, environment, {
    key: mail.key,
    account: mail.account,
    user: mail.user,
    trace: hex(16),
    kind: "receipts.email",
    taskId: mail.id,
    number: mail.tries,
    integration: "platform",
    duration: 120 + rand(300),
    host: "api.postwing.example",
    method: "POST",
    path: "/v2/email/outbound-emails",
    nextTry: result.did === "refused" ? result.next : undefined,
    fails: refused ? { ...THROTTLED, type: result.did === "refused" ? "retry" : "fail" } : gone ? NO_MAILBOX : undefined,
    extra: { "emails.sent": refused || gone ? 0 : 1, "emails.failed": refused || gone ? 1 : 0, "emails.durationMs": Math.round(60 + rand(220)), "emails.template": mail.template, "emails.error": refused ? "Throttling: Maximum sending rate exceeded" : gone ? "The mailbox does not exist" : undefined },
  });
}

const SHIPS = { kind: "parcelo.ship", integration: "parcelo", host: "api.parcelo.example", method: "POST", path: "/v2/shipments" };
/** The label printer is free again: those behind go one after the other. */
let freed = false;
function shipNext(batch: Batch, at: number, environment: string) {
  const next = freed && parcels.waiting.shift();
  if (next) taskAttempt(batch, at, environment, { ...next, ...SHIPS, taskId: next.id, number: 1, trace: hex(16), worker: "worker-1", duration: 500 + rand(1800), extra: { "parcelo.outcome": "delivered" } });
}

/** Where the live traffic goes, once it does. */
let live: Pick<SeedOptions, "target" | "environment" | "key"> | undefined;
/** What the shop knows of a run that it no longer holds. */
export type Remembered = { kind: string; key: string; account: string; integration: string; tries: number; held: boolean };
export type ShopAction = "requeue" | "run-now" | "cancel" | "ignore";
/** Someone presses a button in Vigie, and the shop does it: the run is tried again and works, or is let go. It says so like any other try. */
export async function shopActs(id: string, action: ShopAction, remembered: (id: string) => Promise<Remembered | undefined>): Promise<"done" | "gone" | "early"> {
  if (!live) return "early";
  const waits = [...mails.waiting, ...parcels.waiting].find((one) => one.id === id);
  const run = await remembered(id);
  if (!run && !waits) return "gone";
  mails.waiting.splice(0, mails.waiting.length, ...mails.waiting.filter((one) => one.id !== id));
  parcels.waiting.splice(0, parcels.waiting.length, ...parcels.waiting.filter((one) => one.id !== id));
  const kind = run?.kind ?? (waits && "template" in waits ? "receipts.email" : SHIPS.kind);
  if (kind === SHIPS.kind && run?.held) freed = true;
  const goes = action === "requeue" || action === "run-now";
  const batch: Batch = { spans: new Map(), logs: new Map() };
  taskAttempt(batch, Date.now() - 900, live.environment, {
    kind, key: run?.key ?? waits!.key, account: run?.account ?? waits!.account, user: waits?.user, integration: run?.integration || (kind === SHIPS.kind ? "parcelo" : "platform"),
    taskId: id, number: (run?.tries ?? 0) + 1, trace: hex(16), worker: "worker-1", duration: goes ? 300 + rand(400) : 4,
    ...(goes && kind === SHIPS.kind && SHIPS),
    extra: goes ? { outcome: "succeeded", "taskOutcome.type": "DONE", "taskOutcome.reason": undefined } : { outcome: "skipped", "taskOutcome.type": action === "cancel" ? "CANCELLED" : "SKIP", "taskOutcome.reason": action === "cancel" ? "CANCELLED_BY_A_PERSON" : "DISMISSED_BY_A_PERSON" },
  });
  await post(live.target, "/v1/traces", tracesOf(batch), live.key);
  await post(live.target, "/v1/logs", logsOf(batch), live.key);
  // Vigie writes what it receives once a second, and reads the page again as soon as we answer: the run has moved by then.
  await Bun.sleep(1300);
  return "done";
}

/** The run that worker-2 took and never gave back: it read the order, asked Parcelo for a label, and stopped. */
function holdParcel(batch: Batch, t: number, environment: string, a: Pick<Attempt, "key" | "taskId" | "account" | "user">) {
  const key = `shop-worker|worker-2|${environment}|${versionAt(t)}`;
  const run = { ...a, kind: "parcelo.ship", number: 1 };
  const [trace, parent] = [hex(16), hex(8)];
  add(batch.logs, key, { timeUnixNano: ns(t + 1), severityText: "info", severityNumber: 9, body: { stringValue: `Starting ${run.kind}, try 1` }, attributes: attr(started(run, "worker-2")), traceId: trace, spanId: parent });
  perform(jobWork("parcelo.ship").slice(0, 2), { batch, key, trace, parent, at: t + 2, pace: 1, caller: "parcelo.ship.handle" });
}

/** One order travelling from payment to parcel, so processes have real instances, some stuck. */
function orderFlow(batch: Batch, t: number, environment: string, buyer: Customer, waits = false) {
  const number = nextOrder(t);
  const customer = number === STUCK ? customers[0]! : buyer;
  const key = orderKey(number);
  const total = number === STUCK ? 412.6 : Math.round(1800 + rand() ** 3 * 90_000) / 100;
  const shared = { key, account: customer.account, user: customer.person };
  const [ingest, render, email, ship, tax, bill] = [newTask(), newTask(), newTask(), newTask(), newTask(), newTask()];
  request(batch, t - 400, environment, { route: WEBHOOK, customer, records: { by: "WebhookController.store", tasks: [{ id: ingest, kind: "paynest.payment.ingest", key, account: customer.account }] } });
  // Since worker-2 stopped, those that wait are asked for one by one, below.
  const parcel = waits || (number % 9 === STUCK % 9 && !since(t, TROUBLE.workerLost));
  const declares = number !== STUCK && rand() < 0.2;
  const bills = rand() < 0.08;
  const ingestDur = 400 + rand(1500);
  const ingestFails = !waits && number !== STUCK && rand() < 0.004;
  const ingested = taskAttempt(batch, t, environment, {
    ...shared,
    trace: hex(16),
    kind: "paynest.payment.ingest",
    taskId: ingest,
    number: 1,
    integration: "paynest",
    duration: ingestDur,
    records: ingestFails ? undefined : [{ id: render, kind: "receipts.render" }, { id: email, kind: "receipts.email" }, ...(parcel ? [{ id: ship, kind: "parcelo.ship" }] : []), ...(declares ? [{ id: tax, kind: "tax.declare" }] : []), ...(bills ? [{ id: bill, kind: "tallio.customer.sync" }] : [])].map((task) => ({ ...task, key, account: customer.account })),
    host: "api.paynest.example",
    method: "GET",
    path: "/v1/payments",
    fails: ingestFails ? { type: "fail", code: "PAYNEST_AMOUNT_MISMATCH", why: "The amount paid does not match the order.", fix: "Check the payment on Paynest, then requeue this job.", errorName: "PaynestAmountMismatch", message: "Amount does not match the order", status: 200 } : undefined,
    extra: { "order.id": `order_${number}`, "order.total": total, "order.currency": "EUR", "paynest.provider": "paynest", "paynest.remote.lastOperation": "getPayment", "paynest.remote.requestCount": 1 + Math.floor(rand(4)), "paynest.remote.durationMs": Math.round(ingestDur * 0.7), "paynest.remote.lastStatus": 200, "paymentIngest.result": ingestFails ? "failed" : "stored", "paymentIngest.resultId": `res_${hex(4)}` },
  });
  if (ingestFails) return;
  paid++;
  // What it asked for starts once it is recorded, or it would look as if it never did.
  let at = ingested + 200;
  taskAttempt(batch, at, environment, { ...shared, trace: hex(16), kind: "receipts.render", taskId: render, number: 1, integration: "platform", duration: 300 + rand(1600), fails: versionAt(at) === "f60fa664" && rand() < 0.02 ? LOST_TEMPLATE : undefined });
  at += 300;
  mails.waiting.push({ id: email, ...shared, template: "order-receipt", recorded: at, tries: 0, next: at });
  at += 300;
  // One order in nine goes with Parcelo, the others are handed over in the shop or at a relay.
  // Parcelo refuses some, and they go a minute later. None is left for after worker-2 stopped: it would wait with the 13, and it is not their story.
  const again = at + 60_000 + rand(4000);
  const limited = !since(again, TROUBLE.workerLost) && rand() < 0.07;
  const proc = (number: number, atTime: number, fails?: typeof RATE_LIMIT) => {
    const d = 500 + rand(1800);
    taskAttempt(batch, atTime, environment, {
      ...shared,
      trace: hex(16),
      kind: "parcelo.ship",
      taskId: ship,
      number,
      integration: "parcelo",
      duration: d,
      host: "api.parcelo.example",
      method: "POST",
      path: "/v2/shipments",
      fails,
      extra: { "parcelo.operation": "createShipment", "parcelo.topic": "shipments", "parcelo.outcome": fails ? "rate_limited" : "delivered", "parcelo.remote.requestCount": 1 + Math.floor(rand(3)), "parcelo.remote.durationMs": Math.round(d * 0.7), "parcelo.remote.lastStatus": fails ? 429 : 201, "parcelo.serviceCode": pick(["EXPRESS48", "EXPRESS48", "RELAY"]) },
    });
  };
  if (parcel && since(t, TROUBLE.workerLost)) {
    if (number === STUCK) holdParcel(batch, at, environment, { ...shared, taskId: ship });
    parcels.waiting.push({ id: ship, ...shared, recorded: at });
  } else if (parcel) proc(1, at, limited ? RATE_LIMIT : undefined);
  if (parcel && limited) proc(2, again);
  if (bills) billingFlow(batch, at + 900, environment, customer, bill);
  if (declares) taskAttempt(batch, at + 200, environment, { ...shared, trace: hex(16), kind: "tax.declare", taskId: tax, number: 1, integration: "taxbox", duration: 300 + rand(900), host: "api.taxbox.example", method: "POST", path: "/v1/declarations" });
}

function billingFlow(batch: Batch, t: number, environment: string, customer: Customer, taskId: string) {
  const key = `invoice:${id26()}`;
  const invoice = newTask();
  const bad = rand() < 0.16;
  taskAttempt(batch, t, environment, { key, account: customer.account, records: bad ? undefined : [{ id: invoice, kind: "tallio.invoices.sync" }], trace: hex(16), kind: "tallio.customer.sync", taskId, number: 1, integration: "tallio", duration: 400 + rand(1500), host: "api.tallio.example", method: "POST", path: "/api/v1/clients", fails: bad ? VAT : undefined, extra: { "tallio.operation": "createClient", "tallio.client": `cli_${hex(3)}` } });
  if (!bad) taskAttempt(batch, t + 1800, environment, { key, account: customer.account, trace: hex(16), kind: "tallio.invoices.sync", taskId: invoice, number: 1, integration: "tallio", duration: 300 + rand(900), host: "api.tallio.example", method: "POST", path: "/api/v1/invoices", extra: { "tallio.operation": "pushInvoice", "emails.sent": rand() < 0.3 ? 1 : 0, "emails.template": "invoice-issued" } });
}

/** Each on its minutes, or once a day at its hour, as definitions/catalog says. */
const CLOCKS: [string, number | string, string, string, string, string, number][] = [
  ["paynest.scan", 5, "paynest", "api.paynest.example", "GET", "/v1/scan", 1800],
  ["parcelo.tracking.read", 5, "parcelo", "api.parcelo.example", "GET", "/v2/shipments", 2600],
  ["emails.delivery-check", 15, "platform", "api.postwing.example", "POST", "/v2/insights", 1100],
  ["carts.sweep", 15, "platform", "", "", "", 280],
  ["webhooks.collect", 5, "platform", "", "", "", 140],
  ["billing.invoices.overdue", "03:00", "platform", "", "", "", 900],
  ["accounts.company-register.refresh", "03:30", "platform", "api.registry.example", "GET", "/v1/companies", 2400],
  ["tasks.reconcile", "04:30", "platform", "", "", "", 420],
  ["tasks.maintenance", "04:00", "platform", "", "", "", 880],
];

/** What went wrong must be there however few orders come: the first one after worker-2 stopped, which it holds, and those that wait behind it. */
function lateParcels(batch: Batch, from: number, to: number, environment: string) {
  for (const minutes of PARCELS) {
    const t = began - (TROUBLE.workerLost - minutes) * 60_000;
    if (t >= from && t < to) request(batch, t, environment, { route: CHECKOUT, customer: minutes === PARCELS[0] ? customers[0] : pick(customers), parcel: true });
  }
}

/** Who hears that a parcel moved. The newest release tells them all at once, where the one before took its time. */
function shippingMails(t: number, minutes: number): Mail[] {
  const some = Array.from({ length: Math.round((since(t, TROUBLE.release) ? 5 : 2) * minutes) }, (): Mail => {
    const customer = pick(customers);
    const next = t + 4000 + rand(minutes * 60_000);
    return { id: newTask(), key: `parcel:PC-${10_000 + Math.floor(rand(90_000))}`, account: customer.account, user: customer.person, template: "order-shipped", recorded: next, tries: 0, next };
  });
  mails.waiting.push(...some);
  return some;
}

function clocks(batch: Batch, t: number, environment: string) {
  const minute = Math.floor(t / 60_000);
  const hour = new Date(t).toTimeString().slice(0, 5);
  for (const [kind, every, integration, host, method, path, base] of CLOCKS) {
    if (typeof every === "string" ? hour !== every : minute % every !== 0) continue;
    // Only worker-2 ever swept the carts, and nobody else does it since.
    if (kind === "carts.sweep" && since(t, TROUBLE.workerLost)) continue;
    const extra: Record<string, unknown> = {};
    if (kind === "parcelo.tracking.read") Object.assign(extra, { "parcelo.operation": "readTracking", "parcelo.topic": "shipments", "parcelo.outcome": "ok", "parcelo.pages": 1 + Math.floor(rand(3)), "parcelo.parcelsTracked": Math.floor(rand(60)), "parcelo.parcelsDelivered": Math.floor(rand(50)), "parcelo.parcelsUnmatched": rand() < 0.2 ? Math.floor(rand(4)) : 0 });
    if (kind === "paynest.scan") Object.assign(extra, { "paynest.provider": "paynest", "paynest.remote.lastOperation": "scanPayments", "paynest.remote.requestCount": 1 + Math.floor(rand(6)), "paynest.remote.durationMs": Math.round(base * 0.7), "paynest.remote.lastStatus": 200 });
    if (kind === "emails.delivery-check") {
      const checked = 10 + Math.floor(rand(40));
      const bounced = rand() < 0.12 ? 1 : 0;
      Object.assign(extra, { "emailDeliveries.checked": checked, "emailDeliveries.delivered": checked - bounced, "emailDeliveries.bounced": bounced, "emailDeliveries.complained": rand() < 0.02 ? 1 : 0 });
    }
    const notices = kind === "parcelo.tracking.read" ? shippingMails(t, Number(every)) : [];
    taskAttempt(batch, t, environment, { records: notices.map((mail) => ({ id: mail.id, kind: "receipts.email", key: mail.key, account: mail.account, runAt: mail.next })), worker: kind === "carts.sweep" ? "worker-2" : undefined, key: `clock:${kind}`, trace: hex(16), kind, taskId: `tsk_${hex(6)}`, number: 1, integration, duration: base * (0.5 + rand(1.2)), host: host || undefined, method, path, extra });
  }
}

/** What someone, or a deploy, ran by hand. Minutes before the seed started. */
const COMMANDS: readonly { ago: number; name: string; args?: string; took: number; sql: string[]; error?: string }[] = [
  { ago: 1110, name: "search:index", args: "--since=yesterday", took: 48_200, sql: ['SELECT * FROM "products" WHERE "updated_at" > $1', 'UPDATE "products" SET "indexed_at" = $1 WHERE "id" = ANY($2)'] },
  { ago: 541, name: "db:migrate", args: "--force", took: 3140, sql: ['ALTER TABLE "deliveries" ADD COLUMN "retry_at" timestamptz'] },
  { ago: 372, name: "orders:export", args: "--month=2026-11 --to=accounting", took: 61_400, sql: ['SELECT * FROM "orders" WHERE "paid_at" >= $1 AND "paid_at" < $2'] },
  { ago: 188, name: "customers:merge", args: "cus_2041 cus_2077", took: 1210, sql: ['SELECT * FROM "customers" WHERE "id" = ANY($1)'], error: "These two customers pay in different currencies: EUR and CHF" },
  { ago: 181, name: "customers:merge", args: "cus_2041 cus_2077 --currency=EUR", took: 2380, sql: ['SELECT * FROM "customers" WHERE "id" = ANY($1)', 'UPDATE "orders" SET "customer_id" = $1 WHERE "customer_id" = $2'] },
  { ago: 54, name: "db:migrate", args: "--force", took: 4260, sql: ['CREATE TABLE "price_lists" ("id" uuid PRIMARY KEY)', 'CREATE INDEX CONCURRENTLY "price_lists_shop" ON "price_lists" ("shop_id")'] },
  { ago: 22, name: "stock:count", args: "--shop=lyon", took: 37_900, sql: ['SELECT * FROM "stock" WHERE "shop_id" = $1 FOR UPDATE'], error: "canceling statement due to lock timeout" },
];
function commands(batch: Batch, from: number, to: number, environment: string) {
  for (const { ago, name, args, took, sql, error } of COMMANDS) {
    const t = began - ago * 60_000;
    if (t < from || t >= to) continue;
    const key = `shop-api|api-7f9c|${environment}|${versionAt(t)}`;
    const trace = hex(16);
    const root = span(trace, "", `command ${name}`, 1, t, took, { "command.name": name }, error);
    add(batch.spans, key, root);
    for (const [i, text] of sql.entries()) add(batch.spans, key, span(trace, root.spanId, `pg.query:${text.split(" ")[0]}`, 3, t + took * (0.05 + (0.9 / sql.length) * i), (took * 0.85) / sql.length, { "db.system": "postgresql", "db.query.text": text, "server.address": "postgres" }, error && i === sql.length - 1 ? error : undefined));
    add(batch.logs, key, { timeUnixNano: ns(t + took), severityText: error ? "warn" : "info", severityNumber: error ? 13 : 9, body: { stringValue: `${name} ${error ? "failed" : "finished"}` }, attributes: attr({ operation: "command.run", outcome: error ? "failed" : "succeeded", "command.name": name, "command.args": args, "command.exitCode": error ? 1 : 0, "command.durationMs": took, "error.message": error }), traceId: trace, spanId: root.spanId });
  }
}

function extras(batch: Batch, t: number, environment: string) {
  const key = `shop-api|api-7f9c|${environment}|${versionAt(t)}`;
  const log = (level: string, body: string, attributes: Record<string, unknown>, trace = hex(16)) =>
    add(batch.logs, key, { timeUnixNano: ns(t), severityText: level, severityNumber: level === "error" ? 17 : level === "warn" ? 13 : 9, body: { stringValue: body }, attributes: attr(attributes), traceId: trace, spanId: hex(8) });
  if (rand() < 0.5) {
    const customer = pick(customers);
    const { spans, route, status, took, failure } = modelWork(t, customer, STUCK - 1 - Math.floor(rand(60)));
    const trace = hex(16);
    for (const one of spans) add(batch.spans, key, { ...span(trace, one.parent, one.name, one.kind, one.at, one.took, one.attributes, one.error), spanId: one.id });
    const [method, path] = route.split(" ") as [string, string];
    add(batch.logs, key, { timeUnixNano: ns(t + took), severityText: failure ? "error" : "info", severityNumber: failure ? 17 : 9, body: { stringValue: `${route} ${status} in ${Math.round(took)}ms` }, attributes: attr({ method, path, "route.pattern": path, status, outcome: failure ? "failed" : "succeeded", durationMs: Math.round(took), "user.id": customer.person, "workspace.accountId": customer.account, ...(failure && { reason: "MODEL_BUSY", "error.name": "ModelBusy", "error.message": "The model never answered", why: "The provider was overloaded three times in a row.", fix: "Try again later, or ask a second model." }) }), traceId: trace, spanId: spans[0]!.id });
  }
  if (rand() < 0.35) {
    const [path, method] = pick([["/wp-login.php", "GET"], ["/.env", "GET"], ["/xmlrpc.php", "POST"], ["/v1/customer", "GET"]] as const);
    log("warn", `${method} ${path} 404`, { method, path, status: 404, outcome: "failed", durationMs: 2 + Math.floor(rand(4)), reason: "E_ROUTE_NOT_FOUND" });
  }
  if (rand() < 0.5) {
    const [apiKey, account] = pick([["key_8f21", customers[0]!.account], ["key_3a90", customers[1]!.account], ["key_77cd", customers[2]!.account]] as const);
    const denied = rand() < 0.03;
    const trace = hex(16);
    const duration = 20 + rand(180);
    const root = span(trace, "", "GET /api/public/v1/orders", 2, t, duration, { "http.request.method": "GET", "http.route": "/api/public/v1/orders", "http.response.status_code": denied ? 403 : 200 });
    add(batch.spans, key, root);
    log(denied ? "warn" : "info", `GET /api/public/v1/orders ${denied ? 403 : 200} in ${Math.round(duration)}ms`, { method: "GET", path: "/api/public/v1/orders", "route.pattern": "/api/public/v1/orders", "route.name": "public.results.index", status: denied ? 403 : 200, outcome: denied ? "denied" : "succeeded", durationMs: Math.round(duration), reason: denied ? pick(["Outside this account", "Missing permission", "Key expired"]) : undefined, "apiKey.id": apiKey, "workspace.accountId": account, "db.queries": 3, "db.durationMs": 11 }, trace);
  }
  if (rand() < 0.1) taskAttempt(batch, t, environment, { key: `customer:${id26()}`, trace: hex(16), kind: "paynest.customer.create", taskId: `tsk_${hex(6)}`, number: 1, integration: "paynest", duration: 300 + rand(900), host: "api.paynest.example", method: "POST", path: "/v1/customers" });
}

let began = Date.now();
const versionAt = (t: number) => releaseAt(t, began).version;
/** A release starts every machine again. */
const startedAt = (t: number) => releaseAt(t, began).since;

/** What each queue holds, counted on the runs themselves. The calm ones have a few on their way. */
function queues(t: number) {
  const calm = (kind: string, most: number) => ({ kind, waiting: Math.floor(rand(most)), oldest: rand(6), running: Math.floor(rand(2.4)) });
  const mail = mails.waiting.filter(({ recorded }) => recorded <= t);
  return [
    { ...calm("parcelo.ship", 1.4), ...(parcels.waiting.length ? { waiting: parcels.waiting.length, oldest: oldest(parcels.waiting, t), running: 1 } : {}) },
    { kind: "receipts.email", waiting: mail.length, oldest: oldest(mail, t), running: Math.floor(rand(3)) },
    calm("receipts.render", 6),
    calm("paynest.payment.ingest", 4),
    calm("tallio.invoices.sync", 3),
  ];
}

/** What a collector reads of the shop's Postgres. The counters run since long before: they are read off the clock, so a seed that starts again goes on from where it was. */
function postgresOf(t: number, environment: string) {
  const day = (t - Date.UTC(2026, 0, 1)) / 86_400_000;
  const asked = 0.8 * day - (0.2 / (2 * Math.PI)) * Math.cos(day * Math.PI * 2 - 1);
  const missed = 9000 * asked + 25 * Math.sin(day * 24 * Math.PI * 2);
  const total = (name: string, unit: string, value: number) => ({ name: `postgresql.${name}`, unit, sum: { aggregationTemporality: 2, isMonotonic: name !== "db_size", dataPoints: [{ timeUnixNano: ns(t), asInt: String(Math.round(value)) }] } });
  return { resource: resource("shop-postgres", "shop-postgres", environment), scopeMetrics: [{ scope: { name: "vigie-seed" }, metrics: [total("db_size", "By", 217_749_183 + (t - began) / 40), total("deadlocks", "{deadlock}", 3), total("blks_hit", "{blks_hit}", 1_900_000 * asked), total("blks_read", "{blks_read}", missed)] }] };
}

/** When the servers were read before. */
let readAt = 0;
function metricsPayload(t: number, environment: string) {
  const shop = (name: string) => ({ started: startedAt(t), ...machineAt(name, t, startedAt(t), busy(t) * (name.startsWith("worker") ? 0.7 : 1)) });
  const servers = serversAt(t, { before: readAt, load: busy(t), lost: since(t, TROUBLE.workerLost), shop });
  readAt = t;
  const resources: any[] = [postgresOf(t, environment), ...servers.map(({ machine, container, metrics }) => {
    const { attributes } = resource("server", machine, environment, "");
    return { resource: { attributes: [...attributes.filter(({ key }) => key !== "service.version"), ...attr({ "container.name": container })] }, scopeMetrics: [{ scope: { name: "vigie-seed" }, metrics: metrics.map(({ name, unit, value, counts, ...about }) => { const points = { dataPoints: [{ timeUnixNano: ns(t), asDouble: value, attributes: attr(about) }] }; return { name, unit, ...(counts ? { sum: { ...points, aggregationTemporality: 2, isMonotonic: true } } : { gauge: points }) }; }) }] };
  })];
  for (const [service, instance] of [["shop-api", API[0]!], ["shop-api", API[1]!], ["shop-worker", "worker-1"], ["shop-worker", "worker-2"]] as const) {
    if (instance === "worker-2" && since(t, TROUBLE.workerLost)) continue;
    const machine = machineAt(instance, t, startedAt(t), busy(t) * (service === "shop-worker" ? 0.7 : 1));
    const gauge = (name: string, unit: string, description: string, value: number, attributes: Record<string, unknown> = {}) => ({ name, unit, description, gauge: { dataPoints: [{ timeUnixNano: ns(t), asDouble: value, attributes: attr(attributes) }] } });
    const metrics = [
      gauge("process.cpu.utilization", "%", "CPU in use", machine.cpu),
      gauge("process.memory.usage", "MB", "Resident memory", machine.memory),
      gauge("v8.heap.used", "MB", "Heap used", machine.heap),
      gauge("nodejs.eventloop.delay.p99", "ms", "Event loop delay, 99th percentile", machine.delay),
      gauge("db.client.connection.count", "connections", "Open Postgres connections", machine.used, { state: "used" }),
      gauge("db.client.connection.count", "connections", "Open Postgres connections", machine.idle, { state: "idle" }),
      {
        name: "http.server.request.duration",
        unit: "s",
        description: "Duration of HTTP requests",
        histogram: { aggregationTemporality: 1, dataPoints: [{ timeUnixNano: ns(t), count: "20", sum: 4.2 + rand(), bucketCounts: ["2", "6", "8", "3", "1", "0"], explicitBounds: [0.01, 0.05, 0.1, 0.5, 1], attributes: attr({ "http.request.method": "GET" }) }] },
      },
    ];
    if (instance === API[0]) {
      metrics.push({ name: "orders.paid", unit: "orders", description: "Orders paid", sum: { aggregationTemporality: 1, isMonotonic: true, dataPoints: [{ startTimeUnixNano: ns(t - 60_000), timeUnixNano: ns(t), asDouble: paid }] } } as never);
      paid = 0;
    }
    if (service === "shop-worker" && instance === "worker-1") {
      for (const { kind, waiting, oldest, running } of queues(t)) {
        metrics.push(gauge("vigie.tasks.backlog", "tasks", "Jobs by state", waiting, { "task.state": "due", "task.kind": kind }));
        metrics.push(gauge("vigie.tasks.backlog", "tasks", "Jobs by state", running, { "task.state": "running", "task.kind": kind }));
        metrics.push(gauge("vigie.tasks.oldest_due_age", "s", "Age of the oldest job waiting for a worker", oldest, { "task.kind": kind }));
      }
      for (const [state, value] of [["scheduled", 170 + rand(30)]] as const) metrics.push(gauge("vigie.tasks.backlog", "tasks", "Jobs by state", Math.round(value), { "task.state": state }));
    }
    resources.push({ resource: resource(service, instance, environment), scopeMetrics: [{ scope: { name: "vigie-seed" }, metrics }] });
  }
  return { resourceMetrics: resources };
}

/** Four times a minute, from the last time on: the history measures at the start of its minutes, and a step of a chart with no measure is a hole. */
export const measuresAfter = (last: number, now: number) => Array.from({ length: Math.floor((now - last) / 15_000) }, (_, i) => last + (i + 1) * 15_000);

/** A server that restarts in the middle must not leave a hole in the history: the same batch goes again until it answers. */
async function post(target: string, path: string, payload: unknown, key?: string, tries = 30) {
  const response = await fetch(`${target}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: key } : {}) }, body: JSON.stringify(payload) }).catch(async (error: unknown) => {
    if (tries <= 1) throw error;
    await Bun.sleep(1000);
    return null;
  });
  if (!response) return post(target, path, payload, key, tries - 1);
  // Vigie is behind: it says how long to wait, as it does to any exporter.
  if (response.status === 429 && tries > 1) {
    await Bun.sleep(1000 * Number(response.headers.get("retry-after") ?? 5));
    return post(target, path, payload, key, tries - 1);
  }
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${await response.text()}`);
}

const partsOf = (id: string) => resource(...(id.split("|") as [string, string, string, string]));
const SCOPE = { name: "vigie-seed" };
const tracesOf = (batch: Batch) => ({ resourceSpans: [...batch.spans].map(([id, spans]) => ({ resource: partsOf(id), scopeSpans: [{ scope: SCOPE, spans }] })) });
const logsOf = (batch: Batch) => ({ resourceLogs: [...batch.logs].map(([id, logRecords]) => ({ resource: partsOf(id), scopeLogs: [{ scope: SCOPE, logRecords }] })) });

export type SeedOptions = { target: string; hours: number; environment: string; rate: number; live: boolean; key?: string; /** Hours of visits to the pages of the shop, when it is more than `hours`: last week too. */ visits?: number; /** Asks the store what it has, to send again what got lost. */ arrived?: Arrived; /** Once the past is sent, before the live traffic. `began`: when the seed started, which is when its trouble is counted from. */ sent?: (began: number) => Promise<void> };

const MINUTE = 60_000;
/** Events of pages in one request. */
const AT_ONCE = 900;
/** A shop is quieter at night. */
const busy = (t: number) => 0.8 + 0.2 * Math.sin((t / 3_600_000 / 24) * Math.PI * 2 - 1);

export async function seed(options: SeedOptions) {
  const { target, hours, environment, rate, key } = options;
  began = Date.now();
  readAt = 0;
  [mails, parcels, charged, paid, freed] = [mailQueue(), parcelQueue(), 0, 0, false];
  const checkouts = CHECKOUT.weight / WORK.reduce((sum, { weight }) => sum + weight, 0);
  order = firstOrder((hours * 60 - TROUBLE.workerLost) * rate * 0.8 * checkouts);
  const deliver = delivery(options.arrived);
  let [produced, measured] = [0, 0];

  /** Everything that happens between two moments, a minute at most. */
  const between = (from: number, to: number, count: number) => {
    const batch: Batch = { spans: new Map(), logs: new Map() };
    lateParcels(batch, from, to, environment);
    for (let i = 0; i < count; i++) request(batch, from + rand(to - from), environment);
    commands(batch, from, to, environment);
    sendMails(batch, to, environment);
    return batch;
  };
  const minute = async (t: number) => {
    const count = Math.round(rate * busy(t) * (0.7 + rand(0.6)));
    const batch = between(t, t + MINUTE, count);
    clocks(batch, t, environment);
    extras(batch, t + rand(MINUTE), environment);
    produced += count * 2;
    const [spans, logs, metrics] = [tracesOf(batch), logsOf(batch), metricsPayload(t, environment)];
    const [span, log] = [batch.spans.values().next().value?.[0].traceId, batch.logs.values().next().value?.[0].traceId];
    await deliver.put([
      ...(span ? [{ table: "spans" as const, at: t, mark: span, send: () => post(target, "/v1/traces", spans, key) }] : []),
      ...(log ? [{ table: "logs" as const, at: t, mark: log, send: () => post(target, "/v1/logs", logs, key) }] : []),
      { table: "metrics", at: t, mark: t, send: () => post(target, "/v1/metrics", metrics, key) },
    ]);
    measured = t;
  };

  // Sending a day takes minutes, and they are part of it: the last ones are sent too, so that nothing is missing before what is live.
  let next = began - hours * 3_600_000;
  const catchUp = async () => { for (; next + MINUTE <= Date.now(); next += MINUTE) await minute(next); };
  await catchUp();
  await deliver.settle();
  console.log(`Sent about ${Math.round(produced)} events covering the last ${hours} h${deliver.again() ? `, ${deliver.again()} parts twice` : ""}.`);
  const visits = new Visits<Batch>({
    environment, now: began, from: began - Math.max(hours, options.visits ?? 0) * 3_600_000, traced: began - hours * 3_600_000,
    paying: (t, { customer, ...page }) => {
      const work: Batch = { spans: new Map(), logs: new Map() };
      return { ...request(work, t, environment, { route: CHECKOUT, customer, page }), work };
    },
  });
  visits.cannotPay(began - 21 * MINUTE);
  const come = async (put: (payloads: Payload[]) => Promise<void>, tries?: number) => {
    const { events, paid } = visits.until(Date.now());
    for (let i = 0; i < events.length; i += AT_ONCE) {
      const some = events.slice(i, i + AT_ONCE);
      const first = some.find(({ span }) => !span) ?? some[0]!;
      await put([{ table: first.span ? "spans" : "logs", at: first.time, mark: String(first.trace_id), send: () => post(target, "/v1/events", some, key, tries) }]);
    }
    for (let i = 0; i < paid.length; i += 50) {
      const batch: Batch = { spans: new Map(), logs: new Map() };
      for (const { work } of paid.slice(i, i + 50)) for (const table of ["spans", "logs"] as const) for (const [id, all] of work[table]) for (const one of all) add(batch[table], id, one);
      const { at, trace: mark } = paid[i]!;
      await put([{ table: "spans", at, mark, send: () => post(target, "/v1/traces", tracesOf(batch), key, tries) }, { table: "logs", at, mark, send: () => post(target, "/v1/logs", logsOf(batch), key, tries) }]);
    }
  };
  await come(deliver.put);
  await deliver.settle();
  await seedBrowser({ target, environment, version: versionAt(began), since: began - TROUBLE.release * 60_000, now: began, key });
  await options.sent?.(began);
  if (!options.live) return;
  live = { target, environment, key };
  console.log("Sending live traffic. Press Ctrl+C to stop.");
  while (true) {
    // Behind by a minute or more, after a stop of either side: the minutes that are missing, as in the history.
    await catchUp();
    await deliver.settle();
    const now = Date.now();
    // As many in a second as the history has in a sixtieth of a minute.
    const count = Math.floor(((rate * busy(now)) / 60) * ((now - next) / 1000) + rand());
    const batch = between(next, now, count);
    if (Math.floor(now / MINUTE) !== Math.floor(next / MINUTE)) clocks(batch, now, environment);
    if (rand() < 0.02) extras(batch, now, environment);
    shipNext(batch, now, environment);
    next = now;
    if (batch.spans.size) await post(target, "/v1/traces", tracesOf(batch), key, Infinity);
    if (batch.logs.size) await post(target, "/v1/logs", logsOf(batch), key, Infinity);
    await come(async (payloads) => { for (const { send } of payloads) await send(); }, Infinity);
    for (const t of measuresAfter(measured, now)) {
      measured = t;
      await post(target, "/v1/metrics", metricsPayload(t, environment), key, Infinity);
    }
    await Bun.sleep(1000);
  }
}
