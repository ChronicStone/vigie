import { ownNames } from "../lib/own-names.ts";
import { cacheCallOf, tableOf } from "../lib/said-calls.ts";
import { isTaken } from "../lib/failed-call.ts";
/** Turns the spans of one trace into the steps a person reads: named, nested, runs of one statement folded, each against what it usually takes. */
type Attributes = Record<string, string>;
export type StepSpan = { id: string; parent: string; name: string; kind: string; service: string; version: string; start: number; duration: number; status: string; message: string; attrs: Attributes; statement: string; hash: string; peer: string; httpStatus: number; taskKind: string };
type StepLog = { id: string; spanId: string; kind: string; attrs: Attributes };
export type StepKind = "code" | "database" | "provider" | "model" | "cache" | "queue";

export type Usual = {
  /** What it takes in the middle of the others, in ms, and in how many calls. */
  ms: number;
  times: number;
  /** Each of the others, for the drawing of where this one stands. */
  spread: number[];
};
/** The same work in the release before, when it was done in far fewer calls. */
export type Before = { version: string; times: number; ms: number; /** What it asked then, when it was one statement on the same table. */ statement: string };

export interface Step {
  id: string;
  parent: string | null;
  depth: number;
  kind: StepKind;
  name: string;
  /** In ms since the trace began. */
  start: number;
  duration: number;
  /** Without what is inside it. */
  own: number;
  /** One statement asked again and again is one step: where each call began and how long it took. */
  calls: [start: number, duration: number][];
  bad: boolean;
  /** Only because something inside it failed. */
  carried: boolean;
  /** Beside its bar: "402 card_declined". */
  why: string;
  /** The others got here, this one did not. */
  missing: boolean;
  /** A job this trace put in a queue: its run is another trace. */
  run?: { id: string; trace: string; state: "waiting" | "done" | "refused" | "failed" };
  service: string;
  version: string;
  file: { path: string; line: number; name: string } | null;
  statement: string;
  hash: string;
  status: number;
  attrs: Attributes;
  logs: string[];
  usual?: Usual;
  before?: Before;
}

/** From this many calls in a row, they are one step. */
const RUN = 4;
/** In ms. Less than this between a call that failed and the next is the code at work, not a pause. */
const PAUSE = 100;
const MODEL = ["gen_ai.request.model", "gen_ai.response.model", "ai.model.id"] as const;
export const failed = (span: Pick<StepSpan, "status" | "httpStatus" | "kind" | "attrs">) => span.status === "Error" || (span.httpStatus >= (span.kind === "Server" ? 500 : 400) && !isTaken(span.attrs));

export function kindOf(span: Pick<StepSpan, "attrs" | "statement" | "peer" | "httpStatus" | "kind">): StepKind {
  if (span.attrs["db.system"] === "redis") return "cache";
  if (span.statement || span.attrs["db.system"]) return "database";
  // An agent carries the name of its model too, but what it cost is in the calls inside it.
  const ai = span.attrs["vigie.ai.kind"];
  if (ai) return ai === "model" ? "model" : "code";
  if (MODEL.some((key) => span.attrs[key])) return "model";
  if (span.peer && span.kind !== "Server") return "provider";
  return "code";
}

/** What a model did, by why it stopped. */
const STOPPED: Readonly<Record<string, string>> = ownNames({ done: "answers", tool: "asks for a tool", "cut short": "is cut short", refused: "refuses to answer" });

const pathOf = (url: string) => { try { return new URL(url).pathname; } catch { return ""; } };
export function nameOf(span: Pick<StepSpan, "name" | "attrs" | "statement" | "peer" | "httpStatus" | "kind">): string {
  const kind = kindOf(span);
  if (kind === "database" && span.statement) {
    const table = tableOf(span.statement);
    return `${span.statement.trim().split(/\s+/, 1)[0]!.toUpperCase()}${table ? ` ${table}` : ""}`;
  }
  if (kind === "cache") return cacheCallOf(span.attrs["redis.command"] || span.statement || span.name);
  if (kind === "model") {
    const { "vigie.ai.model": model, "vigie.ai.calls": tool, "vigie.ai.stop": stop = "" } = span.attrs;
    return [model || MODEL.map((key) => span.attrs[key]).find(Boolean) || span.name, tool ? `asks for ${tool}` : STOPPED[stop]].filter(Boolean).join(" ");
  }
  if (kind === "provider") return `${span.peer.replace(/^(?:api|www)\./, "")} ${span.attrs["url.full"] ? pathOf(span.attrs["url.full"]).replace(/\/$/, "") : ""}`.trim();
  return span.attrs["vigie.ai.tool"] || span.attrs["vigie.ai.agent"] || span.name.replace(/^task /, "");
}

/** Two steps are the same work when they run the same statement, or carry the same name. */
export const sameAs = (span: Pick<StepSpan, "hash" | "statement" | "name">) => (span.statement ? span.hash : span.name);

const reason = (span: Pick<StepSpan, "message" | "httpStatus">) => {
  const said = span.message.replace(/^HTTP\s+/i, "").trim();
  if (!span.httpStatus) return said || "Failed";
  return said.startsWith(String(span.httpStatus)) ? said : `${span.httpStatus}${said ? ` ${said}` : ""}`;
};

const fileOf = (attrs: Attributes) => {
  const path = attrs["code.file.path"] ?? attrs["code.filepath"];
  return path ? { path, line: Number(attrs["code.line.number"] ?? attrs["code.lineno"] ?? 0), name: attrs["code.function.name"] ?? attrs["code.function"] ?? "" } : null;
};

export type Sample = { trace: string; version: string; id: string; parent: string; name: string; hash: string; statement: string; peer: string; kind: string; httpStatus: number; start: number; duration: number; status: string; attrs: Attributes };
export type Queued = { id: string; kind: string; by: string; at: number; trace: string; began: number | null; duration: number; failed: boolean; /** Its own work refused it. */ refused?: boolean };

export function stepsOf(spans: readonly StepSpan[], logs: readonly StepLog[] = [], samples: readonly Sample[] = [], queued: readonly Queued[] = []) {
  const here = new Set(spans.map(({ id }) => id));
  const inside = Map.groupBy(spans, ({ parent }) => (here.has(parent) ? parent : ""));
  const said = Map.groupBy(logs, ({ spanId }) => (here.has(spanId) ? spanId : ""));
  const roots = inside.get("") ?? [];
  const root = roots[0];
  if (!root) return { steps: [] as Step[], from: 0, lasted: 0, waited: 0 };
  const waited = Number(logs.find(({ kind, spanId }) => kind === "task" && spanId === root.id)?.attrs["task.waitMs"] ?? 0) || 0;
  const from = Math.min(...spans.map(({ start }) => start)) - waited;
  const { usual, before, always } = habits(samples);
  const steps: Step[] = [];

  const add = (group: readonly StepSpan[], parent: Step | null, path: string): boolean => {
    const [first] = group as [StepSpan];
    const last = group.at(-1)!;
    const below = group.length === 1 ? (inside.get(first.id) ?? []) : [];
    const key = `${path}>${sameAs(first)}`;
    const duration = group.length > 1 ? last.start + last.duration - first.start : first.duration;
    const wrong = group.find(failed);
    const step: Step = {
      id: first.id, parent: parent?.id ?? null, depth: parent ? parent.depth + 1 : 0, kind: kindOf(first), name: nameOf(first),
      start: first.start - from, duration, own: group.length > 1 ? group.reduce((sum, one) => sum + one.duration, 0) : Math.max(0, duration - below.reduce((sum, one) => sum + one.duration, 0)),
      calls: group.length > 1 ? group.map((one) => [one.start - from, one.duration]) : [],
      bad: wrong !== undefined, carried: false, why: "", missing: false,
      service: first.service, version: first.version, file: fileOf(first.attrs), statement: first.statement, hash: first.hash, status: wrong?.httpStatus ?? first.httpStatus, attrs: first.attrs,
      logs: group.flatMap(({ id }) => said.get(id) ?? []).map(({ id }) => id), usual: usual.get(key),
    };
    steps.push(step);
    let fell = false;
    let tried: StepSpan | undefined;
    for (const run of runsOf(below)) {
      const next = run[0]!;
      const ended = tried && tried.start + tried.duration;
      if (ended !== undefined && sameAs(tried!) === sameAs(next) && next.start - ended >= PAUSE) {
        steps.push({ ...bare(first), id: `${next.id}:pause`, parent: step.id, depth: step.depth + 1, kind: "queue", name: "Pause before trying again", start: ended - from, duration: next.start - ended, own: next.start - ended });
        step.own = Math.max(0, step.own - (next.start - ended));
      }
      fell = add(run, step, sameAs(first)) || fell;
      tried = ["model", "provider"].includes(kindOf(next)) && failed(next) ? next : undefined;
    }
    const change = before.get(key);
    const asked = below.filter((one) => one.statement).length;
    if (change && asked >= RUN && asked > change.times * 3) for (const one of steps) if (one.parent === step.id && one.calls.length) one.before = { ...change, statement: change.statement && tableOf(change.statement) === tableOf(one.statement) ? change.statement : "" };
    for (const one of queued) if (one.by === first.id) steps.push(jobOf(one, step, from));
    step.carried = step.bad && fell;
    if (wrong && !fell) step.why = reason(wrong);
    if (step.bad) for (const lost of always.get(key) ?? []) if (!below.some((one) => sameAs(one) === lost.same)) steps.push({ ...missingOf(lost, step), usual: usual.get(`${sameAs(first)}>${lost.same}`) });
    return step.bad || fell;
  };
  if (waited > 0) steps.push({ ...bare(root), id: "waited", name: "In the queue", kind: "queue", start: 0, duration: waited, own: waited });
  for (const run of runsOf(roots)) add(run, null, "");
  const lasted = Math.max(...spans.map(({ start, duration }) => start + duration)) - from;
  return { steps, from, lasted, waited };
}

const bare = (span: StepSpan): Step => ({ id: span.id, parent: null, depth: 0, kind: "code", name: "", start: 0, duration: 0, own: 0, calls: [], bad: false, carried: false, why: "", missing: false, service: span.service, version: span.version, file: null, statement: "", hash: "", status: 0, attrs: {}, logs: [] });
const jobOf = (one: Queued, parent: Step, from: number): Step => ({
  ...parent, id: one.id, parent: parent.id, depth: parent.depth + 1, kind: "queue", name: one.kind, start: one.at - from, duration: one.duration, own: 0, calls: [], bad: false, carried: false, why: "", missing: false,
  run: { id: one.id, trace: one.trace, state: one.began === null ? "waiting" : one.refused ? "refused" : one.failed ? "failed" : "done" }, file: null, statement: "", hash: "", status: 0, attrs: one.began === null ? {} : { "task.waitMs": String(Math.max(0, one.began - one.at)) }, logs: [], usual: undefined, before: undefined,
});
const missingOf = (lost: Lost, parent: Step): Step => ({ ...parent, id: `${parent.id}:${lost.same}`, parent: parent.id, depth: parent.depth + 1, kind: kindOf(lost.span), name: nameOf(lost.span), start: parent.start + parent.duration, duration: 0, own: 0, calls: [], bad: false, carried: false, why: "", missing: true, file: fileOf(lost.span.attrs), statement: lost.span.statement, hash: lost.span.hash, status: 0, attrs: lost.span.attrs, logs: [], usual: undefined, before: undefined });

/** Neighbours that run the same statement, and only those that did well: a failure is always its own step. */
function runsOf<T extends Pick<StepSpan, "start" | "statement" | "hash" | "status" | "httpStatus" | "kind" | "name" | "attrs">>(siblings: readonly T[]): T[][] {
  const runs: T[][] = [];
  for (const one of siblings.toSorted((a, b) => a.start - b.start)) {
    const last = runs.at(-1);
    if (last && one.statement && last[0]!.hash === one.hash && !failed(one) && !failed(last[0]!)) last.push(one);
    else runs.push([one]);
  }
  return runs.flatMap((run) => (run.length < RUN ? run.map((one) => [one]) : [run]));
}

type Lost = { same: string; span: Sample; at: number };
const middle = (values: readonly number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** What the same work does the other times: how long each step takes, in how many calls, and which steps never fail to come. */
function habits(samples: readonly Sample[]) {
  const usual = new Map<string, Usual>();
  const before = new Map<string, Before>();
  const always = new Map<string, Lost[]>();
  if (!samples.length) return { usual, before, always };
  const byId = new Map(samples.map((one) => [`${one.trace} ${one.id}`, one]));
  const parentOf = (one: Sample) => byId.get(`${one.trace} ${one.parent}`);
  const totals = new Map<string, { ms: number; n: number }[]>();
  // Under one parent of one trace, the calls of one statement count together.
  for (const group of Map.groupBy(samples, (one) => `${one.trace} ${one.parent} ${sameAs(one)}`).values()) {
    const parent = parentOf(group[0]!);
    const key = `${parent ? sameAs(parent) : ""}>${sameAs(group[0]!)}`;
    const list = totals.get(key) ?? [];
    list.push({ ms: group.reduce((sum, { duration }) => sum + duration, 0), n: group.length });
    totals.set(key, list);
  }
  for (const [key, list] of totals) if (list.length >= 5) usual.set(key, { ms: middle(list.map(({ ms }) => ms)), times: middle(list.map(({ n }) => n)), spread: list.map(({ ms }) => ms) });

  const below = Map.groupBy(samples.filter((one) => parentOf(one)), (one) => `${one.trace} ${one.parent}`);
  const parents = Map.groupBy(samples, (one) => `${parentOf(one) ? sameAs(parentOf(one)!) : ""}>${sameAs(one)}`);
  for (const [key, all] of parents) {
    const well = all.filter((one) => !failed(one));
    if (well.length < 5) continue;
    const seen = new Map<string, { n: number; span: Sample; at: number }>();
    for (const one of well) for (const child of new Map((below.get(`${one.trace} ${one.id}`) ?? []).map((child) => [sameAs(child), child])).values()) {
      const known = seen.get(sameAs(child)) ?? { n: 0, span: child, at: child.start - one.start };
      known.n++;
      seen.set(sameAs(child), known);
    }
    // Within one release: another one may do it another way.
    const newest = well.toSorted((a, b) => b.start - a.start)[0]!.version;
    const mine = well.filter(({ version }) => version === newest);
    always.set(key, [...seen].filter(([same, { n }]) => n >= mine.length * 0.9 && mine.every((one) => (below.get(`${one.trace} ${one.id}`) ?? []).some((child) => sameAs(child) === same))).map(([same, { span, at }]) => ({ same, span, at })).toSorted((a, b) => a.at - b.at));
    const others = Map.groupBy(well.filter(({ version }) => version !== newest), ({ version }) => version);
    const last = [...others].filter(([, list]) => list.length >= 3).toSorted((a, b) => Math.max(...b[1].map(({ start }) => start)) - Math.max(...a[1].map(({ start }) => start)))[0];
    if (!last) continue;
    const asked = last[1].map((one) => (below.get(`${one.trace} ${one.id}`) ?? []).filter(({ statement }) => statement));
    const texts = new Set(last[1].flatMap((one) => (below.get(`${one.trace} ${one.id}`) ?? []).map(({ statement }) => statement).filter(Boolean)));
    before.set(key, { version: last[0], statement: texts.size === 1 ? [...texts][0]! : "", times: middle(asked.map((list) => list.length)), ms: middle(asked.map((list) => list.reduce((sum, { duration }) => sum + duration, 0))) });
  }
  return { usual, before, always };
}
