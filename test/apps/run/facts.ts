/** What Vigie knows of one order, read from its API and said in a few words, the same for every app. */
import { NOTE_MS, type Parcelo } from "./parcelo.ts";
import type { Vigie } from "./vigie.ts";

export type Paid = { order: string; customer: string };
type Line = { Operation: string; Body: string; TraceId: string; LogAttributes: Record<string, string> };
type Step = { SpanName: string; SpanKind: string; TraceId: string; ServiceName: string; SpanAttributes: Record<string, string>; Duration: number };
export type Seen = { lines: Line[]; steps: Step[] };

export async function read(vigie: Vigie, service: string): Promise<Seen> {
  const rows = async <T>(sql: string) => (await vigie.ask<{ data: T[] }>("sql", { sql, limit: 500, size: 100_000 })).data;
  const [lines, steps] = await Promise.all([
    rows<Line>(`SELECT Operation, Body, TraceId, LogAttributes FROM logs WHERE ServiceName LIKE '${service}%' AND Operation NOT IN ('page.viewed', 'GET /*') ORDER BY Timestamp`),
    rows<Step>(`SELECT SpanName, SpanKind, TraceId, ServiceName, SpanAttributes, Duration FROM spans WHERE ServiceName LIKE '${service}%' AND SpanName != 'GET /*' ORDER BY Timestamp`),
  ]);
  return { lines, steps };
}

/** What was measured of its processes, whichever kind of figure it is. */
export async function metricsOf(vigie: Vigie, service: string): Promise<string[]> {
  const of = (table: string) => `SELECT MetricName FROM ${table} WHERE ServiceName LIKE '${service}%' AND MetricName LIKE 'process.%' AND Value > 0`;
  const read = async () => (await vigie.ask<{ data: { MetricName: string }[] }>("sql", { sql: `SELECT DISTINCT MetricName FROM (${of("metrics_gauge")} UNION ALL ${of("metrics_sum")}) ORDER BY MetricName`, limit: 50 })).data.map(({ MetricName }) => MetricName);
  // They leave as the app stops, and Vigie writes them a moment later.
  let names = await read();
  for (let tries = 0; tries < 20 && !names.length; tries++) {
    await Bun.sleep(500);
    names = await read();
  }
  return names;
}

/** What a provider answered: its status, or what the app said of it where nothing follows the call. */
const answerOf = ({ SpanAttributes: of }: Step) => of["http.response.status_code"] ?? of["error.type"] ?? of["provider.answer"];

const TRIES: Record<string, string> = { "failed RETRY": "failed, not the last", "failed FAILED": "failed for good", "failed unknown": "failed", succeeded: "done" };
/** `parcelo` says what it was asked, and in which trace: that is not ours to say. */
export function factsOf({ lines, steps }: Seen, { order, customer }: Paid, parcelo: Parcelo) {
  const paid = lines.find((line) => line.Operation === "checkout.paid" && line.LogAttributes.order === order);
  const trace = paid?.TraceId;
  const inTrace = (id?: string) => lines.filter((line) => id && line.TraceId === id);
  const request = inTrace(trace).find((line) => line.LogAttributes.method);
  // All that this request led to, however many came between.
  const led = lines.filter(({ LogAttributes: of }) => trace && of["cause.root_id"] === trace && of["task.kind"] && of.outcome);
  const runs = led.filter(({ LogAttributes: of }) => /ship/i.test(of["task.kind"]!));
  const between = led.filter((run) => !runs.includes(run));
  const asker = between.at(-1)?.TraceId ?? trace;
  const began = lines.filter(({ LogAttributes: of }) => of.action === "task.started" && runs.some((run) => run.LogAttributes["task.id"] === of["task.id"]));
  const calls = runs.map((run) => steps.filter((step) => step.TraceId === run.TraceId && step.SpanKind === "Client" && (step.SpanAttributes["url.full"] ?? step.SpanName).includes("/labels")).map(answerOf).join("+") || "no call");
  const all = [...inTrace(trace), ...led, ...led.flatMap((run) => inTrace(run.TraceId))];
  const known = new Set(all.map((line) => line.LogAttributes.customerId).filter(Boolean));
  const saw = parcelo.tracesOf(order);
  const notes = steps.filter((step) => step.SpanAttributes["peer.service"] === "Wordsmith" && runs.some((run) => run.TraceId === step.TraceId));
  return {
    "the page and its request": steps.some((step) => step.TraceId === trace && step.SpanName.startsWith("click")) && request ? "one trace" : "apart",
    "the request": request ? `answered ${request.LogAttributes.status}` : "missing",
    "whom the request is for": request?.LogAttributes.customerId === customer ? "the customer" : (request?.LogAttributes.customerId ?? "unknown"),
    "the event of the payment": paid ? (paid.LogAttributes.customerId === customer ? "in the request, for the customer" : "for nobody") : "missing",
    "what its logger wrote": lines.filter((line) => (line.Body === "an order is taken" ? line.LogAttributes.order === order : /(?:^|\W)an order is taken\b/.test(line.Body) && line.Body.includes(order))).map((line) => (line.TraceId === trace ? "in the request" : "apart")).join() || "missing",
    "what evlog says of the request": request?.LogAttributes["basket.cups"] === "2" ? "on the request" : "nothing",
    "what asked for the job": !runs.length || runs.some((run) => run.LogAttributes["cause.trace_id"] !== asker) ? "unknown" : between.length ? `the request, through ${between.map(({ LogAttributes: of }) => `${of["task.kind"]} (${TRIES[of.outcome!] ?? of.outcome})`).join(", ")}` : "the request",
    "the tries of the job": runs.map(({ LogAttributes: of }) => TRIES[of.outcome === "failed" ? `failed ${of["taskOutcome.last"] ?? of["taskOutcome.type"]}` : of.outcome!] ?? of.outcome).join(", then ") || "none",
    "their numbers": runs.map((run) => run.LogAttributes["task.attempt"] ?? "unknown").join(", "),
    "one id for all tries": new Set(runs.map((run) => run.LogAttributes["task.id"])).size === 1 ? "yes" : "no",
    "each said that it began": began.length === runs.length ? "yes" : `${began.length} of ${runs.length}`,
    "whom the job is for": runs.length && runs.every((run) => run.LogAttributes.customerId === customer) ? "the customer" : "unknown",
    "how long it waited": runs.map((run) => (run.LogAttributes["task.waitMs"] === undefined ? "unknown" : "known")).join(", "),
    "what the carrier answered": calls.join(", then "),
    "the calls are in their try": saw.length > 0 && saw.join() === runs.map((run) => run.TraceId).join() ? "yes" : "no",
    "the note that a model wrote": notes.map((step) => `${answerOf(step)}, followed to its ${step.Duration / 1e6 >= NOTE_MS ? "last" : "first"} word`).join(", then ") || "none",
    "another customer in it": [...known].filter((one) => one !== customer).join() || "never",
  };
}
export type Facts = ReturnType<typeof factsOf>;

/** What Vigie knows of the first two times that the clock of an app ran one of its tasks. */
export function clockOf({ lines, steps }: Seen, name: string) {
  const runs = lines.filter(({ LogAttributes: of }) => of["task.kind"] === name && of.outcome).slice(0, 2);
  const says = (read: (line: Line) => string | undefined) => runs.map((run) => read(run) ?? "unknown").join(", then ");
  return {
    "how it ended": says(({ LogAttributes: of }) => TRIES[of.outcome === "failed" ? `failed ${of["taskOutcome.last"] ?? of["taskOutcome.type"]}` : of.outcome!]),
    "it said that it began": says(({ LogAttributes: of }) => (lines.some((line) => line.LogAttributes.action === "task.started" && line.LogAttributes["task.id"] === of["task.id"]) ? "yes" : "no")),
    "how long it waited": says(({ LogAttributes: of }) => of["task.waitMs"]),
    "who asked for it": says(({ LogAttributes: of }) => of["cause.trace_id"] ?? "nobody"),
    "how long it took": says(({ LogAttributes: of }) => of.durationMs && "known"),
    "what the carrier answered in it": says(({ TraceId }) => steps.filter((step) => step.TraceId === TraceId && step.SpanKind === "Client").map(answerOf)[0]),
  };
}
