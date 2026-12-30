import { environmentSaid } from "../place.ts";
import { certain, lasting, unexplained } from "../../answers/answer.ts";
import { HttpError } from "../../api/http.ts";
import { readerOf, readEvent } from "../../api/logs.ts";
import { UNKEPT } from "../../lib/counted.ts";
import { linesIn, readTrace, type SpanRow } from "../../api/traces.ts";
import { explainError } from "../../extensions/index.ts";
import { filled } from "../envelope.ts";
import { idFor, ref } from "../ids.ts";
import { iso } from "../period.ts";
import { refuse } from "../refuse.ts";
import { isOutside, providerName, type Story, storyOf, whereOf } from "../trace-story.ts";
import { type Call, type Result } from "../tool.ts";
import { people } from "../who.ts";
import { link, type Opened } from "./shape.ts";
import { isBadCall } from "../../lib/failed-call.ts";

/** Spans that say the most: what failed, then what took longest. */
const heaviest = (spans: readonly SpanRow[], root: SpanRow | undefined) =>
  spans
    .filter((span) => span !== root)
    .toSorted((a, b) => Number(b.status === "Error") - Number(a.status === "Error") || b.duration - a.duration)
    .slice(0, 6);

const spanRow = (span: SpanRow, start: number) =>
  filled({ id: idFor("call", `${span.traceId}/${span.id}`), after: lasting(Math.max(0, span.start - start)), says: isOutside(span) ? `${providerName(span.peer)}: ${span.name}` : span.statement ? span.statement.slice(0, 200) : span.name, took: lasting(span.duration), state: isBadCall(span) ? "failed" : undefined, status: span.httpStatus || undefined, why: span.message, service: span.service });

const some = (notes: readonly (string | false)[]) => { const said = notes.filter((note) => note !== false); return said.length ? said : undefined; };
/** Everything about one trace: a request, a job's attempt, or anything else that was timed. */
export async function openTrace(id: string, call: Call): Promise<Opened> {
  const { spans, logs, truncated } = await readTrace(id);
  if (!spans.length && !logs.length) return refuse(`There is no trace "${id}" here.`, "It may be older than what Vigie keeps, or from another environment: name that one.");
  const story = await storyOf(spans, logs, call.environment);
  const { event, root } = story;
  const who = await people(call);
  const attributes = event?.attrs ?? root?.attrs ?? {};
  const fingerprint = attributes["vigie.fingerprint"] || spans.map(({ attrs }) => attrs["vigie.fingerprint"]).find(Boolean);
  const run = attributes["task.id"];
  const failedCall = story.errors.find(({ span }) => isOutside(span))?.span;
  const refused = story.errors.find(({ span }) => span.statement)?.span;
  return {
    title: story.title,
    state: story.failed ? "failed" : story.errors.length ? "went on after an error" : "done",
    answers: story.answers,
    fix: (event && explainError(event.attrs)?.fix) || event?.fix,
    when: { at: iso(story.start), took: lasting(story.duration) },
    who: filled({ person: who.person(attributes["user.id"] ?? ""), account: who.account(attributes["workspace.accountId"] ?? "") }),
    facts: filled({ status: story.status || undefined, release: root?.version, service: root?.service ?? event?.service, handler: attributes["route.name"], steps: heaviest(spans, root).map((span) => spanRow(span, story.start)) }),
    connected: [
      link("issue", "issue", fingerprint),
      link("job", "run", run, attributes["task.kind"]),
      link("what caused it", "run", attributes["task.causedBy"]),
      link("provider", "provider", failedCall?.peer, failedCall && providerName(failedCall.peer)),
      link("query that failed", "statement", refused?.hash),
      link("route", "route", attributes["route.pattern"] && `${attributes.method} ${attributes["route.pattern"]}`),
    ],
    notes: some([truncated && "This trace has more than 5,000 steps. The first 5,000 were read.", !spans.length && "Only its events were kept: steps are kept 30 days, events 90.", logs.some(({ counted }) => counted) && UNKEPT]),
    parts: {
      steps: () => ({ data: spans.map((span) => spanRow(span, story.start)) }),
      logs: () => ({ data: linesIn(logs).map((log) => filled({ ...ref("log", log.id), at: iso(log.t), level: log.level, says: log.body || log.attrs.operation || log.kind, why: log.why || log.attrs["error.message"] })), nothing: linesIn(logs).length ? undefined : { because: "none", says: logs.length ? UNKEPT : "No log line carries this trace." } }),
      fields: () => fieldsPart(attributes),
      statements: () => statementsPart(spans, story),
    },
  };
}

/** What Vigie wrote beside what the app sent. The answer says it already. */
const OURS = new Set(["vigie.why", "vigie.fingerprint", "vigie.from", "vigie.late"]);
export const fieldsPart = (attributes: Record<string, string>): Result => ({ data: Object.entries(attributes).filter(([field]) => !OURS.has(field) && !(field === "why" && attributes["vigie.why"])).map(([field, value]) => ({ field, value })) });

function statementsPart(spans: readonly SpanRow[], { start }: Story): Result {
  const groups = Map.groupBy(spans.filter(({ statement }) => statement), ({ hash }) => hash);
  const rows = [...groups].map(([hash, group]) => ({ ...ref("statement", hash), says: group[0]!.statement, times: group.length, took: group.reduce((sum, { duration }) => sum + duration, 0), after: lasting(Math.max(0, group[0]!.start - start)) }));
  if (!rows.length) return { data: [], nothing: { because: "none", says: "No SQL statement was timed in this trace." } };
  return { data: rows.toSorted((a, b) => b.took - a.took).map((row) => ({ ...row, took: lasting(row.took) })) };
}

export async function openCall(id: string, call: Call): Promise<Opened> {
  const [trace, span] = id.split("/");
  const { spans, logs } = await readTrace(trace!);
  const found = spans.find((each) => each.id === span);
  if (!found) return refuse(`There is no step "${span ?? id}" in trace "${trace}".`, "Its id is call:<trace>/<step>, as find and open give it.");
  const story = await storyOf(spans, logs, call.environment);
  const failed = isBadCall(found);
  const why = found.message || found.attrs["exception.message"] || (found.httpStatus >= 400 ? `HTTP ${found.httpStatus}` : "");
  // Its own answer when it is the call the trace's answer is about, never a sentence about another one.
  const about = story.answers.filter(({ says }) => found.peer && says.includes(providerName(found.peer)));
  return {
    title: found.name,
    state: failed ? "failed" : "done",
    answers: [failed ? (why ? certain(`Failed: ${why}`) : unexplained("Failed with no cause recorded")) : certain(`Finished in ${lasting(found.duration)}`), ...about],
    when: { at: iso(found.start), took: lasting(found.duration) },
    facts: filled({ in: whereOf(found), status: found.httpStatus || undefined, statement: found.statement, service: found.service, release: found.version }),
    connected: [link("in", "trace", trace, story.title), isOutside(found) ? link("provider", "provider", found.peer, providerName(found.peer)) : undefined, found.statement ? link("statement", "statement", found.hash) : undefined],
    parts: { fields: () => fieldsPart(found.attrs) },
  };
}

export async function openLog(id: string, call: Call): Promise<Opened> {
  const event = await readEvent(id).catch((error: unknown) => (error instanceof HttpError && error.status === 404 ? refuse(`There is no event "${id}" here.`, "Vigie keeps events for 90 days.") : Promise.reject(error as Error)));
  if (event.environment !== call.environment) refuse(`This event is from ${environmentSaid(call, event.environment)}.`, `Ask with environment "${environmentSaid(call, event.environment)}".`);
  const who = await people(call);
  const read = readerOf(event.environment).of(event.attrs, { ...event, message: event.body, host: event.instance });
  const { title } = read.drawn();
  const error = explainError(event.attrs);
  const why = error?.why || event.attrs.why || error?.message || event.attrs["error.message"];
  const failed = event.outcome === "failed" || event.status >= 500 || ["error", "fatal"].includes(event.level);
  const story = !why && failed && event.traceId ? await readTrace(event.traceId).then(({ spans, logs }) => storyOf(spans, logs, call.environment)) : undefined;
  return {
    title: event.kind === "request" ? `${event.method} ${event.route}` : (title ?? (event.taskKind || event.attrs.operation || event.body)),
    state: failed ? "failed" : event.outcome || event.level,
    answers: why ? [certain(why)] : (story?.answers ?? [failed ? unexplained("No cause recorded") : certain(event.body || eventSays(event))]),
    fix: error?.fix || event.attrs.fix,
    when: { at: iso(event.t), took: event.duration ? lasting(event.duration) : undefined },
    who: filled({ person: who.person(event.attrs["user.id"] ?? ""), account: who.account(event.attrs["workspace.accountId"] ?? "") }),
    facts: filled({ shows: [event.kind === "request" && title, read.figures()].filter(Boolean).join(", ") || undefined, level: event.level, status: event.status || undefined, service: event.service, release: event.version }),
    connected: [link("trace", "trace", event.traceId), link("issue", "issue", event.fingerprint), link("job", "run", event.taskId, event.taskKind)],
    parts: { fields: () => fieldsPart(event.attrs) },
  };
}
const eventSays = ({ duration, outcome }: { duration: number; outcome: string }) => `${outcome || "Done"}${duration ? ` in ${lasting(duration)}` : ""}`;
