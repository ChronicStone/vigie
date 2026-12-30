import { METHODS } from "node:http";
import { patternOf } from "../api/log-pattern.ts";
import { kindOf } from "../api/log-match.ts";
import { type OfProject } from "../access/types.ts";
import { maskingFor } from "../state/redaction.ts";
import { redactMap } from "../lib/redact.ts";
import { forVigie } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { db } from "../state/db.ts";

/**
 * The requests and the jobs of an app that sends traces and no line of its own for them, as OpenTelemetry does without any
 * code. Pages, counts and alerts read lines, so its spans are given the lines they lack.
 *
 * Nothing is counted twice:
 * - An app that sends its own lines is believed: what it leaves out, such as /health, it leaves out on purpose. That is said
 *   for one environment, and not for a version that was seen to send only spans: lines come to an app with a new version,
 *   in staging first, while the one before still answers.
 * - An app that nobody knows waits a moment, because its spans may come before its first line.
 * - Should that line come later still, it is known by its trace or by what it says, and is kept as a plain line.
 * - A span whose own line came is that request, whatever name, version or environment the two give their app.
 */
type Work = "request" | "task";
type Fields = Record<string, string>;
type Span = { Timestamp: string; TraceId: string; SpanId: string; ParentSpanId: string; SpanName: string; SpanKind: string; ServiceName: string; Project: string; Environment: string; ServiceVersion: string; InstanceId: string; Duration: number; StatusCode: string; StatusMessage: string; SpanAttributes: Fields; ResourceAttributes: Fields; EventsName: string[]; EventsAttributes: Fields[] };
type Line = Pick<Span, "Timestamp" | "TraceId" | "SpanId" | "ServiceName" | "Project" | "Environment" | "ServiceVersion"> & { LogAttributes: Fields };

/** Which app made this line. */
export const FROM = "vigie.from";
/** What a line that came too late had in the field that makes a request or a job of it. */
const LATE = "vigie.late";
/** How the id of a line that was made ends. */
const LINE = "-line";
const FIELD: Record<Work, string> = { request: "method", task: "task.kind" };
/** What a line of the app is about. One that says how someone paid has a method too, and is no request. */
function workSaid(a: Fields): Work | undefined {
  if (a["vigie.is"]) return undefined;
  if (a.method) return METHODS.includes(a.method.toUpperCase()) && (a.status || a.path) ? "request" : undefined;
  return a["task.kind"] ? "task" : undefined;
}
const SAYS_WORK = `(Kind = 'task' OR (Kind = 'request' AND upper(Method) IN (${METHODS.map((method) => `'${method}'`).join(", ")}) AND (Status > 0 OR LogAttributes['path'] != '')))`;

/** Exporters send every five seconds. */
const WAIT = 10_000;
/** Longer than a request takes, and its span to arrive. */
const ANSWERED = 5 * 60_000;
/** An exporter that finds nobody tries again for some minutes. */
const REMEMBERED = 15 * 60_000;
/** Of each thing it remembers. */
const MOST = 20_000;
const MOST_ERRORS = 5_000;
/** Of one trace. */
const MOST_IN_TRACE = 50;
/** Of one app, that sent only spans. */
const MOST_VERSIONS = 100;
/** An app that stopped sending its own lines for this long does not send them any more. */
const BELIEVED = 7 * 86_400_000;
const HOUR = 3_600_000;

/** One span that is a request or a job. */
type Seen = Pick<Span, "Project" | "Environment" | "ServiceName" | "ServiceVersion" | "TraceId"> & { at: number; work: Work; what: string; id: string; parent: string; start: number; end: number; route: string; span?: Span; from?: OfProject };
/** A line of its own that an app sent, by its trace. */
type Said = Pick<Seen, "Project" | "ServiceName" | "at" | "work" | "what" | "id"> & { when: number };
/** What went wrong inside a request or a job. */
type Thrown = { at: number; in: string; when: number; says: Fields };

const appOf = ({ Project, Environment, ServiceName }: Pick<Seen, "Project" | "Environment" | "ServiceName">, work: Work) => `${Project}\n${Environment}\n${ServiceName}\n${work}`;
/** One trace may cross two apps. Neither answers for the other. */
const traceOf = ({ Project, ServiceName, TraceId, SpanId }: Span) => `${Project}\n${ServiceName}\n${TraceId || SpanId}`;

/** Takes away the oldest: more than there may be of them, or older than they stay. A map has them in the order they came. */
function trim<Value>(of: Map<string, Value>, before: number, at: (value: Value) => number, most = MOST) {
  for (const [name, value] of of) {
    if (of.size <= most && at(value) >= before) break;
    of.delete(name);
  }
}
const itself = (at: number) => at;

const startOf = (row: { Timestamp: string }) => Date.parse(`${row.Timestamp.slice(0, 23).replace(" ", "T")}Z`);
const pathOf = (a: Fields) => a["url.path"] ?? (a["http.target"] ?? a["http.url"] ?? a["url.full"] ?? "").replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/[?#].*$/, "");
const methodOf = (a: Fields) => (a["http.request.method"] === "_OTHER" ? a["http.request.method_original"] : undefined) ?? a["http.request.method"] ?? a["http.method"] ?? "";

/** What a router and a middleware know is the part of the address before them, and "/" for most. */
const PARTIAL: readonly (readonly [string, readonly string[]])[] = [["express.type", ["router", "middleware"]], ["router.type", ["router", "middleware"]], ["koa.type", ["middleware"]], ["connect.type", ["middleware"]]];
const isPartial = (a: Fields) => PARTIAL.some(([type, partial]) => partial.includes(a[type] ?? ""));
/** The route a span says. Go writes the method before it, and Django leaves out the first slash. */
const routeOf = (a: Fields) => a["http.route"]?.replace(/^[A-Z]+ (?=\/)/, "").replace(/^(?=[\w<])/, "/") ?? "";
/** What the spans of one app know of the routes in a trace: what answered and, on the way there, the routers. */
type Known = { at: number; service: string; routes: string[]; partial: string[] };
const partsOf = (address: string) => address.split("/").filter(Boolean);
/** ":id", "{id}", "<int:id>", "[id]", "*" or an expression. */
const VARIES = /[:{<[*(\\^$]/;
const TAKES_ALL = /^(\*.*|:\w+[*+]|\{\*.*\}|\{\w+:path\}|<path:.*>|\[\[?\.{3}.*\]|\(\.\*\))$/;
/** The route a request at this address had, of those that answered in its trace. A router knows only the end of the address. */
function routeAt(routes: string[], path: string) {
  const address = partsOf(path);
  const fits = routes.flatMap((route) => {
    const parts = partsOf(route);
    const isWhole = !TAKES_ALL.test(parts.at(-1) ?? "");
    const fixed = isWhole ? parts : parts.slice(0, -1);
    const skipped = isWhole ? address.length - parts.length : 0;
    if (skipped < 0 || fixed.length > address.length || !fixed.every((part, i) => VARIES.test(part) || part === address[i + skipped])) return [];
    return { route, skipped, said: fixed.filter((part) => !VARIES.test(part)).length };
  });
  if (fits.length) return fits.reduce((best, one) => (one.skipped - best.skipped || best.said - one.said || best.route.length - one.route.length) < 0 ? one : best).route;
  // What is in front of the app may cut the address, and some routes are one expression: nobody else can have answered.
  const only = routes.length === 1 ? partsOf(routes[0]!) : [];
  return only.length > address.length || only.some((part) => /[\\^$(]/.test(part)) ? routes[0]! : "";
}

const queueOf = (a: Fields) => a["messaging.destination.name"] || a["messaging.destination"] || a["messaging.rabbitmq.destination.routing_key"] || a["bullmq.queue.name"] || "";
const jobOf = (row: Span) => row.SpanAttributes["task.kind"] ?? row.SpanAttributes["celery.task_name"] ?? row.SpanAttributes["bullmq.job.name"] ?? queueOf(row.SpanAttributes);
/** To fetch a message, or to say it is done, is not the work. */
const WORKS = new Set([undefined, "process", "deliver", "consume"]);
function workOf(row: Span): Work | undefined {
  const a = row.SpanAttributes;
  if (row.SpanKind === "Server") return methodOf(a) ? "request" : undefined;
  if (row.SpanKind === "Consumer") return WORKS.has(a["messaging.operation.type"] ?? a["messaging.operation"]) && jobOf(row) ? "task" : undefined;
  return undefined;
}

/** What people call the request or the job of this span, as its line would. Empty when it is neither. */
export function workNamed(row: Span) {
  const work = workOf(row);
  if (work === "task") return `task ${jobOf(row)}`;
  const route = routeOf(row.SpanAttributes);
  return work && route ? `${methodOf(row.SpanAttributes)} ${route}` : "";
}

/** BullMQ has a span for what it does with a try that failed: now, or after a while. */
const putsBack = (row: Span) => /^(retry|delay)$/.test(row.SpanAttributes["bullmq.queue.operation"] ?? "");

/** A queue counts its messages 1, 2, 3, and so does the next one. */
const messageOf = (a: Fields) => {
  const id = a["messaging.message.id"] ?? a["bullmq.job.id"] ?? "";
  return /^\d+$/.test(id) && queueOf(a) ? `${queueOf(a)}:${id}` : id;
};

const SEVERITY = new Map([["info", 9], ["warn", 13], ["error", 17], ["fatal", 21]]);
function thrownIn(row: Span): Fields {
  const thrown = row.EventsAttributes[row.EventsName.lastIndexOf("exception")] ?? {};
  return { "error.name": thrown["exception.type"] ?? "Error", "error.message": thrown["exception.message"] ?? "", "error.stack": thrown["exception.stacktrace"] ?? "", "vigie.fingerprint": row.SpanAttributes["vigie.fingerprint"] ?? "" };
}

/** `putBack`: another span says that this try failed. `inside`: what was thrown in the calls it made. */
function lineOf({ work, route, span, from, end }: Seen, putBack: boolean, inside: () => Fields | undefined) {
  const row = span!;
  const a = row.SpanAttributes;
  const status = a["http.response.status_code"] ?? a["http.status_code"] ?? "";
  // Celery puts a job back without calling it an error, and BullMQ says that one failed in an event.
  const again = a["celery.state"] === "RETRY" || putBack;
  const failed = work === "request" ? Number(status) >= 500 || (!status && row.StatusCode === "Error") : row.StatusCode === "Error" || row.EventsName.includes("job failed");
  const thrown = row.EventsName.includes("exception") ? thrownIn(row) : failed ? inside() : undefined;
  const path = pathOf(a);
  /** What the app said of its customer, which the SDK names, and how bad it was. */
  const { "vigie.level": said = "", ...says }: Fields = Object.fromEntries((a["vigie.says"] ?? "").split(",").flatMap((name) => (a[name] ? [[name, a[name]]] : [])));
  const about: Fields =
    work === "request"
      ? { method: methodOf(a), path, status, "route.pattern": route, operation: says.operation || `${methodOf(a)} ${route || path}`, outcome: status === "401" || status === "403" ? "denied" : failed || Number(status) >= 400 ? "failed" : "succeeded" }
      : { "task.kind": jobOf(row), "task.id": a["task.id"] ?? messageOf(a), "task.queue": queueOf(a), "task.attempt": a["bullmq.job.attempts.made"] ?? "", operation: says.operation || jobOf(row), outcome: failed || again ? "failed" : "succeeded", "taskOutcome.type": again ? "RETRY" : failed ? "FAIL" : "DONE", ...(again && { reason: a["celery.retry.reason"] ?? "" }), workerId: row.InstanceId };
  const all = { ...says, ...about, "user.id": a["user.id"] ?? a["enduser.id"] ?? "", "workspace.accountId": a["workspace.accountId"] ?? "", ...(failed ? { "error.message": row.StatusMessage, ...thrown } : {}), durationMs: String(Math.round(row.Duration / 1e4) / 100), "vigie.fingerprint": thrown?.["vigie.fingerprint"] || (a["vigie.fingerprint"] ?? ""), [FROM]: "span" };
  const LogAttributes = redactMap(Object.fromEntries(Object.entries(all).filter(([, value]) => value)), maskingFor(from!.id));
  const Body = work === "request" ? [LogAttributes.method, LogAttributes.path, status].filter(Boolean).join(" ") : LogAttributes["task.kind"]!;
  // The app may say itself that one was worse than its answer.
  const SeverityText = SEVERITY.has(said) && !(failed && said === "warn") ? said : failed ? "error" : "info";
  return {
    Timestamp: new Date(end).toISOString().replace("T", " ").replace("Z", "000000"),
    // The same for the same span, so that it is one event however often it is made.
    EventId: `${row.SpanId}${LINE}`,
    TraceId: row.TraceId, SpanId: row.SpanId, SeverityText, SeverityNumber: SEVERITY.get(SeverityText)!,
    ServiceName: row.ServiceName, Project: row.Project, Environment: row.Environment, ServiceVersion: row.ServiceVersion, InstanceId: row.InstanceId,
    Body, BodyTemplate: patternOf({ body: Body, template: "", kind: kindOf(LogAttributes), level: SeverityText }),
    LogAttributes, ResourceAttributes: row.ResourceAttributes,
  };
}
type Made = ReturnType<typeof lineOf>;

/** By name, the one of that name. A set for each of them would be most of the memory, so only those that share theirs have one. */
class Named {
  private readonly those = new Map<string, Seen | Set<Seen>>();
  add(name: string, seen: Seen) {
    const those = this.those.get(name);
    if (those instanceof Set) those.add(seen);
    else this.those.set(name, those ? new Set([those, seen]) : seen);
  }
  delete(name: string, seen: Seen) {
    const those = this.those.get(name);
    if (those instanceof Set && those.size > 1) those.delete(seen);
    else this.those.delete(name);
  }
  /** Oldest first. */
  of(name: string): Iterable<Seen> {
    const those = this.those.get(name);
    return those instanceof Set ? those : those ? [those] : NONE;
  }
}
const NONE: Seen[] = [];

/** Requests and jobs, oldest first. However many there are, one is found, added and taken away in the same time. */
class Kept {
  private readonly all = new Set<Seen>();
  private readonly bySpan = new Named();
  /** By the span around it. */
  private readonly inside = new Named();
  readonly byTrace = new Named();
  private readonly bySaying = new Named();
  constructor(/** Also by its trace and by what it says. */ private readonly forLines: boolean) {}

  get size() {
    return this.all.size;
  }
  [Symbol.iterator]() {
    return this.all.values();
  }

  add(seen: Seen) {
    this.all.add(seen);
    this.bySpan.add(seen.id, seen);
    if (seen.parent) this.inside.add(seen.parent, seen);
    if (!this.forLines) return;
    if (seen.TraceId) this.byTrace.add(seen.TraceId, seen);
    this.bySaying.add(`${appOf(seen, seen.work)}\n${seen.what}`, seen);
  }
  delete(seen: Seen) {
    if (!this.all.delete(seen)) return;
    this.bySpan.delete(seen.id, seen);
    if (seen.parent) this.inside.delete(seen.parent, seen);
    if (!this.forLines) return;
    if (seen.TraceId) this.byTrace.delete(seen.TraceId, seen);
    this.bySaying.delete(`${appOf(seen, seen.work)}\n${seen.what}`, seen);
  }

  /** No two spans have the same id, so the app need not give itself the same name twice. */
  span(project: string, id: string) {
    for (const one of this.bySpan.of(id)) if (one.Project === project) return one;
    return undefined;
  }
  saying(app: Pick<Seen, "Project" | "Environment" | "ServiceName">, work: Work, what: string) {
    return this.bySaying.of(`${appOf(app, work)}\n${what}`);
  }
  /** The same request: this span again or, as a framework opens its own right inside that of the server, the one inside or around it. A call to oneself has a span of its own between them. */
  same(seen: Seen) {
    const isOne = (one: Seen | undefined) => one?.work === seen.work && one.ServiceName === seen.ServiceName && one.Project === seen.Project;
    const known = this.span(seen.Project, seen.id);
    if (known) return known;
    const around = seen.parent ? this.span(seen.Project, seen.parent) : undefined;
    if (isOne(around)) return around;
    for (const one of this.inside.of(seen.id)) if (isOne(one)) return one;
    return undefined;
  }
}

const ask = <Row>(sql: string) => forVigie(() => query<Row>(sql));

const SETTING = "who sends lines";
const read = db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?");
const write = db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
type Senders = { own: Record<string, number>; onlySpans: Record<string, Record<string, number>> };

export class FromSpans {
  /** When each app last sent a line of its own, for each kind of work. */
  private readonly own = new Map<string, number>();
  /** The versions of an app that were seen to send spans and no line, and when they last did. */
  private readonly onlySpans = new Map<string, Map<string, number>>();
  private readonly waiting = new Kept(false);
  /** Lines that were made, for the first lines of their app that come after them. */
  private readonly made = new Kept(true);
  /** Requests and jobs an app sent the line of, for spans that come after it and give their app another name. */
  private readonly said = new Map<string, Said[]>();
  private readonly thrown = new Map<string, Thrown[]>();
  /** The tries that put their job back. */
  private readonly again = new Map<string, number>();
  /** The routes of the requests that are going on, as far as a span of them knows. */
  private readonly routes = new Map<string, Known[]>();
  /** Until Vigie knows who sends lines, it makes none. */
  private ready = false;
  /** When who sends lines is to be written down, if anything of it changed. */
  private writeAt = Infinity;
  private wroteForLines = 0;

  /** Reads who sends lines: written down since the last start or, the first time, seen in the last days. */
  async start(now = Date.now()) {
    const known = read.get(SETTING)?.value;
    if (known) {
      const { own, onlySpans } = JSON.parse(known) as Senders;
      for (const [app, at] of Object.entries(own)) this.own.set(app, Math.max(at, this.own.get(app) ?? 0));
      for (const [app, versions] of Object.entries(onlySpans)) this.onlySpans.set(app, new Map([...Object.entries(versions), ...(this.onlySpans.get(app) ?? [])]));
      this.ready = true;
    } else {
      const senders = await ask<Pick<Seen, "Project" | "Environment" | "ServiceName" | "ServiceVersion"> & { work: Work; made: number; last: number }>(`SELECT Project, Environment, ServiceName, ServiceVersion, Kind AS work, endsWith(EventId, '${LINE}') AS made, toUnixTimestamp(max(Timestamp)) * 1000 AS last FROM logs WHERE ${SAYS_WORK} AND Timestamp > now() - INTERVAL 7 DAY GROUP BY Project, Environment, ServiceName, ServiceVersion, work, made ORDER BY last, made DESC`);
      for (const { work, made, last, ...app } of senders) {
        if (made) this.sentOnlySpans(app, work, last);
        else this.sentLine({ ...app, TraceId: "any" }, work, last);
      }
      this.write(now);
    }
    // Made just before Vigie stopped: the first lines of their app may still be on their way.
    const lately = await ask<Omit<Line, "Timestamp"> & { at: string; DurationMs: number }>(`SELECT toString(Timestamp) AS at, TraceId, SpanId, ServiceName, ServiceVersion, Project, Environment, LogAttributes, DurationMs FROM logs WHERE Timestamp > now() - INTERVAL 15 MINUTE AND Kind IN ('request', 'task') AND LogAttributes['${FROM}'] = 'span' ORDER BY logs.Timestamp DESC LIMIT ${MOST}`);
    for (const { at, SpanId, LogAttributes, DurationMs, ...app } of lately.toReversed()) {
      const work: Work = LogAttributes.method ? "request" : "task";
      const end = startOf({ Timestamp: at });
      const seen: Seen = { ...app, at: now, work, what: whatOf(LogAttributes, work), id: SpanId, parent: "", start: end - DurationMs, end, route: "" };
      if (!this.made.same(seen)) this.made.add(seen);
    }
    this.ready = true;
  }

  /** What it says is written again later when it cannot be now: nothing that arrives is refused for it. */
  private write(now: number) {
    for (const [app, at] of this.own) if (now - at >= BELIEVED) this.own.delete(app);
    for (const [app, versions] of this.onlySpans) {
      trim(versions, now - BELIEVED, itself, MOST_VERSIONS);
      if (!versions.size) this.onlySpans.delete(app);
    }
    trim(this.own, 0, itself);
    trim(this.onlySpans, 0, () => 0);
    try {
      write.run(SETTING, JSON.stringify({ own: Object.fromEntries(this.own), onlySpans: Object.fromEntries([...this.onlySpans].map(([app, versions]) => [app, Object.fromEntries(versions)])) } satisfies Senders));
      this.writeAt = Infinity;
    } catch (error) {
      this.writeAt = now + 60_000;
      console.error(`Could not write down who sends lines, tried again in a minute: ${String(error)}`);
    }
  }

  private sends(seen: Pick<Seen, "Project" | "Environment" | "ServiceName" | "ServiceVersion">, work: Work, now: number) {
    const app = appOf(seen, work);
    const last = this.own.get(app);
    if (last === undefined || now - last >= BELIEVED) return false;
    const onlySpans = this.onlySpans.get(app)?.get(seen.ServiceVersion);
    return onlySpans === undefined || now - onlySpans >= BELIEVED;
  }

  /** This app sent a line of its own. */
  private sentLine(seen: Pick<Seen, "Project" | "Environment" | "ServiceName" | "ServiceVersion" | "TraceId">, work: Work, now: number) {
    const app = appOf(seen, work);
    const last = this.own.get(app);
    if (last === undefined || now - last > HOUR) {
      this.own.delete(app);
      this.own.set(app, now);
      this.writeAt = Math.min(this.writeAt, now);
    }
    const versions = this.onlySpans.get(app);
    if (!versions) return;
    // One that says no version, or no trace by which its span would be found under another version, speaks for all of them.
    if (!seen.ServiceVersion || !seen.TraceId) this.onlySpans.delete(app);
    else if (!versions.delete(seen.ServiceVersion)) return;
    this.writeAt = Math.min(this.writeAt, now);
  }

  /** This version of an app sent a request or a job, and no line for it. */
  private sentOnlySpans(seen: Pick<Seen, "Project" | "Environment" | "ServiceName" | "ServiceVersion">, work: Work, now: number) {
    const app = appOf(seen, work);
    const versions = this.onlySpans.get(app) ?? new Map<string, number>();
    const last = versions.get(seen.ServiceVersion);
    if (last !== undefined && now - last < HOUR) return;
    versions.delete(seen.ServiceVersion);
    versions.set(seen.ServiceVersion, now);
    this.onlySpans.delete(app);
    this.onlySpans.set(app, versions);
    this.writeAt = Math.min(this.writeAt, now);
  }

  /**
   * Gives the span of a request what other spans of it know: many servers open it before a router has looked at the
   * address, and call it "GET". It ends last, so the others are here. What it says in the names of before 2024 is also
   * said in those of today, which is how everything asks for it. A router that found nobody to answer is no route.
   */
  name(rows: Span[], now = Date.now()) {
    for (const row of rows) {
      // The one that began the trace says it itself.
      if (!row.ParentSpanId) continue;
      const a = row.SpanAttributes;
      const route = routeOf(a);
      if (!route) continue;
      let known = this.knownIn(row);
      if (!known) {
        known = { at: now, service: row.ServiceName, routes: [], partial: [] };
        const others = this.routes.get(row.TraceId);
        if (others) others.push(known);
        else this.routes.set(row.TraceId, [known]);
      }
      const those = isPartial(a) ? known.partial : known.routes;
      if (those.length < MOST_IN_TRACE && !those.includes(route)) those.push(route);
    }
    for (const row of rows) {
      const a = row.SpanAttributes;
      const method = row.SpanKind === "Server" && methodOf(a);
      if (!method) continue;
      a["http.request.method"] ??= method;
      const path = pathOf(a);
      if (path) a["url.path"] ??= path;
      const said = routeOf(a);
      if (said && said !== a["http.route"]) {
        if (row.SpanName === `${method} ${a["http.route"]}`) row.SpanName = `${method} ${said}`;
        a["http.route"] = said;
      }
      const known = this.knownIn(row);
      if (!known) continue;
      const route = said ? "" : routeAt(known.routes, path);
      if (route) {
        a["http.route"] = route;
        if (row.SpanName === method) row.SpanName = `${method} ${route}`;
      } else if (said && !known.routes.length && known.partial.includes(said) && (a["http.response.status_code"] ?? a["http.status_code"]) === "404") {
        delete a["http.route"];
        if (row.SpanName === `${method} ${said}`) row.SpanName = method;
      }
    }
  }

  private knownIn = ({ TraceId, ServiceName }: Pick<Span, "TraceId" | "ServiceName">) => this.routes.get(TraceId)?.find(({ service }) => service === ServiceName);

  /** Spans arrived. Those that are a request or a job, of an app that sends no lines, wait here. */
  spans(rows: Span[], from: OfProject, now = Date.now()) {
    for (const row of rows) {
      const work = workOf(row);
      if (!work) {
        const isThrown = row.EventsName.includes("exception");
        if (!isThrown && !putsBack(row)) continue;
        if (this.sends(row, "request", now) && this.sends(row, "task", now)) continue;
        if (isThrown) this.noteThrown(row, now);
        else this.again.set(row.ParentSpanId, now);
        continue;
      }
      if (this.sends(row, work, now)) continue;
      if (row.EventsName.includes("exception")) this.noteThrown(row, now);
      const start = startOf(row);
      const what = work === "request" ? `${methodOf(row.SpanAttributes)} ${pathOf(row.SpanAttributes)}` : jobOf(row);
      const { Project, Environment, ServiceName, ServiceVersion, TraceId } = row;
      this.wait({ Project, Environment, ServiceName, ServiceVersion, TraceId, at: now, work, what, id: row.SpanId, parent: row.ParentSpanId, start, end: start + row.Duration / 1e6, route: routeOf(row.SpanAttributes), span: row, from });
    }
  }

  private wait(seen: Seen) {
    // It was made already, perhaps from the span inside this one.
    if (this.made.same(seen)) return;
    for (let same = this.waiting.same(seen); same; same = this.waiting.same(seen)) {
      if (same.id === seen.id) return;
      this.waiting.delete(same);
      // The one around the other took the whole time.
      seen = { ...(seen.end - seen.start >= same.end - same.start ? seen : same), at: seen.at, route: same.route || seen.route };
    }
    this.waiting.add(seen);
  }

  private noteThrown(row: Span, now: number) {
    const trace = traceOf(row);
    const those = this.thrown.get(trace);
    const one = { at: now, in: row.ParentSpanId, when: startOf(row), says: thrownIn(row) };
    if (!those) this.thrown.set(trace, [one]);
    else if (those.length < MOST_IN_TRACE) those.push(one);
  }
  /** What broke this request or job: thrown right inside it or, further inside, while it ran. */
  private thrownDuring(seen: Seen) {
    const those = this.thrown.get(traceOf(seen.span!));
    return (those?.find((one) => one.in === seen.id) ?? those?.find(({ when }) => isDuring(when, seen)))?.says;
  }

  /** Lines arrived. An app that sends its own is known from the first one, and one that comes late is no second request. */
  lines(rows: Line[], now = Date.now()) {
    for (const row of rows) {
      const work = workSaid(row.LogAttributes);
      if (!work) continue;
      this.sentLine(row, work, now);
      const what = whatOf(row.LogAttributes, work);
      if (row.TraceId) {
        const said: Said = { Project: row.Project, ServiceName: row.ServiceName, at: now, work, what, id: row.SpanId, when: startOf(row) };
        const others = this.said.get(row.TraceId);
        if (!others) this.said.set(row.TraceId, [said]);
        else if (others.length < MOST_IN_TRACE) others.push(said);
      }
      if (!this.made.size) continue;
      const taken = this.lineOfMade(row, work, what);
      if (!taken) continue;
      this.made.delete(taken);
      if (taken.id === row.SpanId) this.sentLine(taken, work, now);
      row.LogAttributes[LATE] = row.LogAttributes[FIELD[work]]!;
      delete row.LogAttributes[FIELD[work]];
    }
    trim(this.said, now - ANSWERED, ([said]) => said!.at);
    // At once, so that it holds should Vigie be killed. Not each time, for names that are new each time.
    if (!this.ready || this.writeAt > now || now - this.wroteForLines < 1_000) return;
    this.wroteForLines = now;
    this.write(now);
  }

  /** The request this line is about, when a line was made for it: by its span or, by when it was, in its trace or, for a line that has none, among those that say the same. */
  private lineOfMade(row: Line, work: Work, what: string) {
    const at = startOf(row);
    if (!row.TraceId) {
      for (const one of this.made.saying(row, work, what)) if (isDuring(at, one)) return one;
      return undefined;
    }
    const own = this.made.span(row.Project, row.SpanId);
    if (own?.work === work) return own;
    let other: Seen | undefined;
    for (const one of this.made.byTrace.of(row.TraceId)) {
      if (one.work !== work || one.ServiceName !== row.ServiceName || one.Project !== row.Project || !isDuring(at, one)) continue;
      if (one.what === what) return one;
      // An old version that calls the new one is not the new one.
      if (one.ServiceVersion === row.ServiceVersion) other ??= one;
    }
    return other;
  }

  /** The lines of what has waited long enough. All of it, when Vigie stops. */
  due(now = Date.now(), all = false): { line: Made; project: OfProject }[] {
    const made: { line: Made; project: OfProject }[] = [];
    for (const seen of this.waiting) {
      // They are in the order they came.
      if (!all && (now - seen.at < WAIT || !this.ready) && this.waiting.size <= MOST) break;
      this.waiting.delete(seen);
      // The store is away as Vigie starts, and they are too many to wait for it.
      if (!this.ready && !all) continue;
      const { Project, ServiceName, TraceId, work, what, id, from } = seen;
      if (this.sends(seen, work, now)) continue;
      const lines = this.said.get(TraceId)?.filter((said) => said.Project === Project && said.work === work);
      if (lines?.some((said) => said.id === id)) {
        this.sentLine(seen, work, now);
        continue;
      }
      // Its line may be of a span inside it. Or it is of another job of this trace, so it says nothing about this app.
      if (lines?.some((said) => said.what === what && said.ServiceName === ServiceName && isDuring(said.when, seen))) continue;
      this.sentOnlySpans(seen, work, now);
      seen.route ||= work === "request" ? routeAt(this.knownIn(seen.span!)?.routes ?? [], pathOf(seen.span!.SpanAttributes)) : "";
      made.push({ line: lineOf(seen, this.again.has(id), () => this.thrownDuring(seen)), project: from! });
      seen.at = now;
      seen.span = seen.from = undefined;
      this.made.add(seen);
    }
    for (const seen of this.made) {
      if (now - seen.at <= REMEMBERED && this.made.size <= MOST) break;
      this.made.delete(seen);
    }
    trim(this.routes, now - ANSWERED, ([known]) => known!.at);
    trim(this.thrown, now - ANSWERED, ([thrown]) => thrown!.at, MOST_ERRORS);
    trim(this.again, now - ANSWERED, itself);
    trim(this.said, now - ANSWERED, ([said]) => said!.at);
    // What is not known yet is not written over what is.
    if (this.ready && (this.writeAt <= now || (all && this.writeAt < Infinity))) this.write(now);
    return made;
  }
}

/** Two clocks of one machine, and the time between the end of the work and its line. */
const SKEW = 2_000;
const isDuring = (at: number, { start, end }: Seen) => at >= start - SKEW && at <= end + SKEW;
const whatOf = (a: Fields, work: Work) => (work === "request" ? `${a.method} ${(a.path ?? "").replace(/[?#].*$/, "")}` : a["task.kind"]!);
