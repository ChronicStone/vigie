import { oneLine } from "../lib/as-name.ts";
import { type AlertRule, type AlertWhen, type GoodAnswer, type Process, type RuleDefinition, type SloDefinition } from "../../sdk/v1.ts";
import { type AskJson, type ClockJson, type Duration, type FilterJson } from "../../sdk/json/index.ts";

/**
 * Writes what Vigie holds as the code that would make it, with the functions of today. For `vigie upgrade`, for
 * `vigie export`, and for the pages that show the code of what they made. It asks the server for nothing.
 */

/** One definition in a file. `uses` is what it imports from the SDK besides `vigie`, `asks` what it needs of the project's own files: "events:checkout", "flow:order". */
export type Written = { id: string; code: string; uses: readonly string[]; asks?: readonly string[] };
export type Stays = { id: string; why: string };
export const isWritten = (one: Written | Stays): one is Written => "code" in one;

const WIDE = 80;
/** Code, among values. */
class Raw {
  constructor(readonly code: string) {}
}

export const text = (value: unknown): string =>
  value instanceof Raw ? value.code
  : Array.isArray(value) ? `[${value.map(text).join(", ")}]`
  : value instanceof RegExp ? String(value)
  : typeof value === "object" && value !== null ? `{ ${Object.entries(value).filter(([, held]) => held !== undefined).map(([name, held]) => `${/^[A-Za-z_]\w*$/.test(name) ? name : JSON.stringify(name)}: ${text(held)}`).join(", ")} }`
  : JSON.stringify(value);

/** What an alert says of itself can hold anything, and a comment ends with its line: after that it would be code. */
const comment = (says: string) => `// ${oneLine(says)}\n`;

const RESERVED = new Set(["new", "delete", "default", "class", "function", "return", "in", "if", "for", "switch", "case", "import", "export", "var", "let", "const", "do", "while", "this", "null", "true", "false", "with", "try", "throw", "typeof", "void", "enum", "super", "yield", "await"]);
/** "payments-fail" is `paymentsFail`. */
export function camel(name: string): string {
  const said = name.split("/").at(-1)!.replace(/[^A-Za-z0-9]+(.)?/g, (_, letter: string | undefined) => (letter ?? "").toUpperCase()).replace(/^[A-Z]/, (letter) => letter.toLowerCase()).replace(/^(\d)/, "_$1") || "_";
  return RESERVED.has(said) ? `${said}It` : said;
}

/** An object on one line when it fits, else one property a line. */
export function object(value: Readonly<Record<string, unknown>>, indent: string, room = WIDE - indent.length): string {
  const one = text(value);
  if (one.length <= room) return one;
  return `{\n${Object.entries(value).filter(([, held]) => held !== undefined).map(([name, held]) => `${indent}  ${/^[A-Za-z_]\w*$/.test(name) ? name : JSON.stringify(name)}: ${typeof held === "object" && held !== null && !Array.isArray(held) && !(held instanceof RegExp || held instanceof Raw) ? object(held as Record<string, unknown>, `${indent}  `, room - name.length - 5) : text(held)},`).join("\n")}\n${indent}}`;
}

// ── What it is about ─────────────────────────────────────────────────────────────────────────────────────────────────

/** All of a kind, by the name an alert has for it. The engine has names of its own. */
const ALL: Readonly<Record<string, string>> = { requests: "requests", tasks: "jobs", calls: "calls", statements: "queries", logs: "logs", modelCalls: "models" };
/** What the engine calls otherwise. */
const FIELDS: Readonly<Record<string, string>> = { kind: "job", routeName: "route" };
type Said = { on: string; uses: string[]; asks: string[] };
const member = (name: string) => (/^[A-Za-z_]\w*$/.test(name) ? `.${name}` : `[${text(name)}]`);

/** What an alert is on, and what is left to say in `where`. A sentence when code has no word for it. */
function subject(from: string, where: FilterJson): (Said & { where: FilterJson }) | string {
  const all = ALL[from] ?? (from.startsWith("all:") ? from.slice(4) : undefined);
  if (all) {
    const { kind, route, routeName, method, ...rest } = where;
    if (all === "jobs" && typeof kind === "string") return { on: `job(${text(kind)})`, uses: ["job"], asks: [], where: rest };
    const named = typeof routeName === "string" ? routeName : typeof route === "string" ? (typeof method === "string" ? `${method} ${route}` : route) : undefined;
    if (all === "requests" && named) return { on: `route(${text(named)})`, uses: ["route"], asks: [], where: { ...rest, ...(typeof routeName === "string" && { ...(route !== undefined && { route }), ...(method !== undefined && { method }) }) } };
    return { on: text(all), uses: [], asks: [], where };
  }
  const [, is, id] = /^(\w+):([^]+)$/.exec(from) ?? [];
  switch (is) {
    case "job": case "route": case "page": case "call": case "click": case "address":
      return { on: `${is}(${text(id)})`, uses: [is], asks: [], where };
    case "event": case "span": case "gauge": case "counter": case "histogram": {
      const cut = id!.lastIndexOf(".");
      if (cut < 1) return "Its event belongs to no group of events in code.";
      return { on: `${camel(id!.slice(0, cut))}${member(id!.slice(cut + 1))}`, uses: [], asks: [`events:${id!.slice(0, cut)}`], where };
    }
    case "flow":
      return { on: camel(id!), uses: [], asks: [`flow:${id}`], where };
    case "metric":
      return `It reads "${id}", a metric that something else than your code sends. Its alert is made on its page.`;
    default:
      return `Code has no word for "${from}".`;
  }
}

/** The same conditions, in the words of an alert. A sentence when one has none. */
function conditions(all: readonly FilterJson[]): Record<string, unknown> | string {
  const said: Record<string, unknown> = {};
  for (const [name, match] of all.flatMap((one) => Object.entries(one))) {
    if (name.startsWith("@")) return `It asks for "${name.slice(1)}", which your code has not named. Give it to the job or the event with \`fields\`.`;
    const field = FIELDS[name] ?? name;
    if (field in said) return `It asks for "${field}" twice, in two ways.`;
    if (typeof match !== "object" || match === null || Array.isArray(match) || "not" in match || "contains" in match || "startsWith" in match) said[field] = match;
    else {
      const { above, below, atLeast, atMost, ...other } = match as Record<string, unknown>;
      const whole = [atLeast, atMost].every((one) => one === undefined || Number.isInteger(one));
      if (Object.keys(other).length || !whole) return `It asks for "${field}" in a way that code has no word for.`;
      said[field] = { ...(above !== undefined && { above }), ...(below !== undefined && { below }), ...(atLeast !== undefined && { above: Number(atLeast) - 1 }), ...(atMost !== undefined && { below: Number(atMost) + 1 }) };
    }
  }
  return said;
}

type Notes = readonly string[];
type Telling = { label?: string; notify?: string | readonly string[] };
/** One alert, as the sentence that makes it. */
function alert(id: string, { by = [], per, dividedBy, minus, ...ask }: AskJson, limit: Readonly<Record<string, unknown>>, telling: Telling, notes: Notes = []): Written | Stays {
  const about = half(ask);
  if (typeof about === "string") return { id, why: about };
  const second = dividedBy ?? minus;
  const other = second && half(second);
  if (typeof other === "string") return { id, why: other };
  const groups = by.map((name) => FIELDS[name] ?? name);
  const lost = by.find((name) => name.startsWith("@"));
  if (lost) return { id, why: `It asks for each "${lost.slice(1)}", which your code has not named. Give it to the job or the event with \`fields\`.` };
  const { label, ...told } = telling;
  const options = {
    label,
    ...about.said,
    ...(other && { [dividedBy ? "dividedBy" : "minus"]: other.said }),
    ...(per && { per: per === "task" ? "job" : per }),
    ...(groups.length && { by: groups.length === 1 ? groups[0] : groups }),
    ...limit,
    ...told,
  };
  const both = other ? [about, other] : [about];
  return { id, uses: both.flatMap(({ uses }) => uses), asks: both.flatMap(({ asks }) => asks), code: `${notes.map(comment).join("")}vigie.alert(${text(id)}, ${object(options, "")});` };
}
/** What a metric is on and what it measures there, in the words of an alert. A sentence when code has none for it. */
function half({ from, where = [], measure }: Pick<AskJson, "from" | "where" | "measure">): { said: Record<string, unknown>; uses: string[]; asks: string[] } | string {
  const read = conditions(where as readonly FilterJson[]);
  if (typeof read === "string") return read;
  // Named as the engine does, so that a job or a route can be told from them.
  const one = Object.assign({}, ...(where as readonly FilterJson[])) as FilterJson;
  const about = subject(from, one);
  if (typeof about === "string") return about;
  const left = conditions([about.where]) as Record<string, unknown>;
  const [how, what] = measure === "count" ? [undefined, undefined] : (Object.entries(measure)[0] as [string, string | FilterJson]);
  const measured = typeof what === "object" ? conditions([what]) : what && (FIELDS[what] ?? what);
  if (typeof what === "object" && typeof measured === "string") return measured;
  return { said: { on: new Raw(about.on), ...(Object.keys(left).length && { where: left }), ...(how && { [how === "uniq" ? "unique" : how]: measured }) }, uses: about.uses, asks: about.asks };
}

// ── An alert ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "1800s" is "30m". */
function short(length: string): Duration {
  const [, count, unit] = length.match(/^(\d+)(s|m|h|d)$/) ?? [];
  const seconds = Number(count) * ({ s: 1, m: 60, h: 3600, d: 86_400 }[unit ?? ""] ?? NaN);
  const best = ([["d", 86_400], ["h", 3600], ["m", 60]] as const).find(([, each]) => seconds >= each && seconds % each === 0);
  return (best ? `${seconds / best[1]}${best[0]}` : length) as Duration;
}
type Asked = { ask: AskJson; atLeast?: number; below?: number; notes?: Notes };

/** An alert of the first version, or one made on a page, as a sentence that says the same. */
export function alertAsCode({ id, name, rule }: { id: string; name: string; rule: AlertRule }): Written | Stays {
  const { when, above, below, sigma, for: hold, notify, quiet } = rule;
  const over = short(rule.window);
  const telling: Telling = { label: name, ...(notify && { notify }) };
  // What is said on the page of an alert, and not in code.
  const page = [...(hold ? [`waits ${short(hold)} before it speaks`] : []), ...(quiet ? [`is quiet from ${quiet.from} to ${quiet.to}`] : [])];
  const aside = page.length ? [`It ${page.join(" and ")}: say it again on its page.`] : [];
  if (when.source === "late") return late(id, when.clock, when.runs.where as readonly FilterJson[] | undefined, telling);
  if (when.source === "budget") return alert(id, when.ask, { keep: when.keep, over }, telling, aside);
  if (when.source === "address") return addressAsCode(when.monitor ?? id, name, when, above ?? 0, telling, aside);
  const asked = askOf(when);
  if (typeof asked === "string") return { id, why: asked };
  const { ask, atLeast, notes = [] } = asked;
  const limit = asked.below ?? below;
  const isTime = rule.unit === "ms" && typeof ask.measure === "object" && !("share" in ask.measure) && !("uniq" in ask.measure);
  const isShare = typeof ask.measure === "object" && "share" in ask.measure;
  const typed = (value: number) => (isShare || ask.percent ? `${value}%` : isTime ? (value >= 1000 && value % 1000 === 0 ? short(`${value / 1000}s`) : `${value}ms`) : value);
  const line = sigma !== undefined ? { above: "usual" } : limit !== undefined ? { below: typed(limit) } : { above: typed(above ?? 0) };
  return alert(id, ask, { ...line, over, ...(atLeast && atLeast > 1 && { atLeast }) }, telling, [...notes, ...aside]);
}

/** An alert of the first version as the question that says the same, for a page that changes questions. Null when no question does. */
export function inQuestion(rule: AlertRule): AlertRule | null {
  const { when } = rule;
  if (when.source === "question") return rule;
  if (when.source === "late" || when.source === "budget" || when.source === "address") return null;
  const asked = when.source === "metric" ? levelOf(when) : askOf(when);
  if (typeof asked === "string") return null;
  const { ask, atLeast } = asked;
  const under = rule.below !== undefined || (rule.sigma ?? 0) < 0;
  return { ...rule, when: { source: "question", ask, ...(atLeast && atLeast > 1 && { atLeast }), ...(under && { below: true as const }) } };
}
/** A level by its highest or its average. Its last value is no question: it is what it says now. */
function levelOf({ name, agg = "avg", attributes = {} }: Extract<AlertWhen, { source: "metric" }>): Asked | string {
  if (agg === "latest" || name === "vigie.heartbeat.down") return "It is read now.";
  const where = Object.fromEntries(Object.entries(attributes).map(([attribute, value]) => [attribute === "service.name" ? "service" : `@${attribute}`, value])) as FilterJson;
  return { ask: { from: `metric:${name}`, ...(Object.keys(where).length && { where: [where] }), measure: { [agg]: "value" } as AskJson["measure"] } };
}

/** What it looks at, as a question. A sentence when no question says it. */
function askOf(when: Exclude<AlertWhen, { source: "late" | "budget" | "address" }>): Asked | string {
  const filter = (all: Readonly<Record<string, string | undefined>>) => {
    const kept = Object.fromEntries(Object.entries(all).filter(([, value]) => value)) as FilterJson;
    return Object.keys(kept).length ? { where: [kept] } : {};
  };
  // It waited for failures. This waits for events, so it can only speak sooner, never later.
  const sooner = (failures: number | undefined, what: string) => (failures && failures > 1 ? { atLeast: failures, notes: [`Waits for ${failures} ${what}, where the alert waited for ${failures} failures.`] } : {});
  switch (when.source) {
    case "question":
      return { ask: when.ask, atLeast: when.atLeast };
    case "task-failure-rate":
      return { ask: { from: "tasks", ...filter({ kind: when.kind }), measure: { share: { outcome: "failed" } } }, ...sooner(when.minFailures, "runs") };
    case "request-error-rate":
      return { ask: { from: "requests", ...filter({ method: when.method, route: when.route }), measure: { share: { status: { atLeast: 500 } } } }, ...sooner(when.minFailures, "requests") };
    case "route-p95":
      return { ask: { from: "requests", ...filter({ method: when.method, route: when.route }), measure: { p95: "duration" } }, atLeast: when.minRequests };
    case "absence":
      return { ask: { from: "tasks", ...filter({ kind: when.taskKind }), measure: "count" }, below: 1 };
    case "metric":
      if (when.name === "vigie.heartbeat.down") return "It waits for a sign of life sent from outside. For a job that Vigie sees: vigie.job(YourJob, { every: \"5m\" }).";
      return `It reads "${when.name}", a metric that something else than your code sends.`;
    case "oldest-due":
      return "It looks at the job that waits longest, which is on the page of its queue.";
    case "log-count": {
      if (when.search?.trim()) return "It searches the logs with words. An alert in code asks for fields.";
      if (Object.keys(when.where ?? {}).length) return "It asks for fields that your code has not named. Send an event, and put the alert on it.";
      const levels = (when.level ?? "").split(",").filter((level) => level && level !== "all").flatMap((level) => (level === "error" ? ["error", "fatal"] : [level]));
      return { ask: { from: "logs", ...(levels.length && { where: [{ level: levels.length === 1 ? levels[0]! : levels }] }), measure: "count" } };
    }
    case "new-error":
      return "Issues tell people about a new error by themselves now. Delete this one if they do for you.";
    case "slo-burn":
      return `The alert that keeps "${when.slo}" warns by itself when its budget goes too fast. Delete this one after it is live.`;
    case "rule-violation":
      return `The limit "${when.rule}" is an alert by itself. Delete this one after it is live.`;
    case "sql":
      return "Its SQL reads Vigie's own tables. An alert in code is on something your app does.";
  }
}

function late(id: string, clock: ClockJson, runs: readonly FilterJson[] = [], { label: _, ...telling }: Telling): Written | Stays {
  const kind = runs.length === 1 ? runs[0]!.kind : undefined;
  if (typeof kind !== "string") return { id, why: "It follows more than one kind of job." };
  const when = "every" in clock ? { every: clock.every } : { at: clock.at, timezone: clock.timezone, days: clock.on };
  return { id, uses: [], code: `vigie.job(${text(kind)}, ${object({ ...when, ...telling }, "")});` };
}

// ── An address ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** An address that is checked, and the alert that says when it does not answer. */
function checked(id: string, label: string, url: string, check: Readonly<Record<string, unknown>>, telling: Telling = {}, notes: Notes = []): Written {
  const on = Object.keys(check).length ? `address(${text(url)}, ${text(check)})` : `address(${text(url)})`;
  return { id, uses: ["address"], code: `${notes.map(comment).join("")}vigie.alert(${text(id)}, ${object({ label, on: new Raw(on), ...telling }, "")});` };
}
const expected = ({ status, within, contains, certificate }: GoodAnswer = {}) => ({ ...(status && { status }), ...(contains && { body: contains }), ...(within && { within: within % 1000 ? `${within}ms` : short(`${within / 1000}s`) }), ...(certificate && { certificate }) });
export const probeAsCode = ({ id, name, url, expect, good }: { id: string; name: string; url: string; expect?: number; good?: GoodAnswer }): Written => checked(id, `${name} does not answer`, url, expected({ status: expect, ...good }));
/** It speaks once two of its last three checks failed. One that waited longer says so, for whoever wants that back. */
const addressAsCode = (id: string, name: string, { url, every, good }: Extract<AlertWhen, { source: "address" }>, minutes: number, { notify }: Telling, notes: Notes): Written =>
  checked(id, name, url, { ...(every && every > 1 && { every: `${every}m` }), ...expected(good) }, notify ? { notify } : {}, [...(minutes > 2 ? [`It waited ${minutes} minutes. This one speaks once two of its last three checks failed.`] : []), ...notes]);

// ── Objectives and limits ────────────────────────────────────────────────────────────────────────────────────────────

const FIELD: Readonly<Record<string, string>> = { TaskKind: "kind", Route: "route", Method: "method", ServiceName: "service" };
const GOOD: Readonly<Record<string, FilterJson>> = { "Outcome = 'succeeded'": { outcome: "succeeded" }, "StatusClass < 500": { status: { below: 500 } } };
/** Bounds that every objective repeats, and that a question does not need. */
const ALWAYS = new Set(["Minute >= toDateTime($__from)", "Minute < toDateTime($__to)", "Environment = $__env"]);

/** An objective in SQL as a share to keep. Only the ones that count requests or tasks in the usual way can be told for sure. */
export function sloAsCode(slo: SloDefinition): Written | Stays {
  const { id, name } = slo;
  const kept = keptOf(slo);
  return kept ? alert(id, kept.ask, { keep: kept.keep, over: "30d" }, { label: name }) : { id, why: "Its SQL counts something of its own. Write what is good as a share: share: { outcome: \"succeeded\" }, keep: 99.5." };
}
export function keptOf({ objective, good, total }: Pick<SloDefinition, "objective" | "good" | "total">): { ask: AskJson; keep: number } | null {
  const flat = (sql: string) => sql.replace(/\s+/g, " ").trim();
  const all = flat(total).match(/^SELECT sum\((Requests|Attempts)\) AS v FROM (req_1m|task_1m) WHERE (.+)$/i);
  const some = flat(good).match(/^SELECT sumIf\((Requests|Attempts), (.+?)\) AS v FROM (req_1m|task_1m) WHERE (.+)$/i);
  const share = some && GOOD[some[2]!];
  const where = all && filterOf(all[3]!);
  if (!all || !share || !where || some[4] !== all[3] || some[3] !== all[2]) return null;
  return { ask: { from: all[2] === "req_1m" ? "requests" : "tasks", ...(Object.keys(where).length && { where: [where] }), measure: { share } }, keep: objective };
}
function filterOf(all: string): FilterJson | null {
  const filter: Record<string, unknown> = {};
  for (const one of all.split(" AND ").filter((each) => !ALWAYS.has(each))) {
    const [, column, sign, value] = one.match(/^(\w+) (=|LIKE) '([^']*)'$/) ?? [];
    const field = column && FIELD[column];
    if (!field || value === undefined || field in filter || (sign === "LIKE" && !/^[^%_]+%$/.test(value))) return null;
    filter[field] = sign === "LIKE" ? { startsWith: value.slice(0, -1) } : value;
  }
  return filter as FilterJson;
}

/** A limit inside each request, or inside each run of a job. */
export function ruleAsCode(rule: RuleDefinition): Written | Stays {
  const { id, name, entry: { method, taskKind: kind }, exactly } = rule;
  const inside = insideOf(rule);
  if (!inside) return { id, why: "A call to a model does not say which route or job made it. Count those of one agent: on: \"models\", where: { agent }." };
  const notes = [...(method && !kind ? [`Of every method of this route. It was only ${method}.`] : []), ...(exactly ? [`It also spoke when there were fewer than ${exactly}. Only more can be seen.`] : [])];
  return alert(id, inside.ask, { above: inside.above, over: "1h" }, { label: name }, notes);
}
/** What it counts inside each of them, and how many there may be. */
export function insideOf({ entry: { route, taskKind: kind }, statement, host, aiCalls, atMost, exactly }: Omit<RuleDefinition, "id" | "name">): { ask: AskJson; above: number } | null {
  if (aiCalls) return null;
  const what = { ...(kind ? { kind } : route && { route }), ...(statement ? { text: { contains: statement } } : host && { host }) } as FilterJson;
  return { ask: { from: host && !statement ? "calls" : "statements", ...(Object.keys(what).length && { where: [what] }), measure: "count", per: kind ? "task" : "request" }, above: exactly ?? atMost ?? 0 };
}

// ── A process ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Names of the SDK that a team may also have for a thing of its own. */
const SDK = new Set(["address", "call", "click", "event", "job", "page", "route", "span", "vigie"]);
const thingName = (subject: string) => (SDK.has(camel(subject)) ? `the${camel(subject).charAt(0).toUpperCase()}${camel(subject).slice(1)}` : camel(subject));

/** What processes follow, one entity for each. A key such as "order:order_7781" says which one it is. */
export function thingsAsCode(processes: readonly Process[]): Written[] {
  const followed = new Map(processes.filter((one) => !cannotFlow(one)).toReversed().map(({ subject, keyPrefix }) => [subject, keyPrefix!]));
  return [...followed].toReversed().map(([subject, prefix]) => ({ id: subject, uses: [], code: `export const ${thingName(subject)} = vigie.entity(${text(subject)}, ${prefix === `${subject}:` ? "{}" : object({ ids: [{ in: "task.key", as: `${prefix}*` }] }, "")});` }));
}
const jobsOf = ({ steps }: Process) => steps.flatMap((step) => step.parallel ?? [step]);
function cannotFlow(process: Process): string | undefined {
  if (process.standing) return "It has nothing to follow. For a job on a clock: vigie.job(YourJob, { every: \"5m\" }).";
  if (process.aliases?.length) return "It reads your database to know that two ids are the same one. In a flow, each step says its own: id: ({ payload }) => payload.orderId.";
  if (!process.keyPrefix) return "Nothing in the keys of its jobs says what it follows. Write a flow with the entity you mean.";
  if (jobsOf(process).length < 2) return "It has one step, which is a job: vigie.job(YourJob, { within: \"5m\" }) says how long it may take.";
  return undefined;
}

/** A process as a flow of the same jobs. `all`: the others, since those of one thing must agree on its keys. */
export function processAsCode(process: Process, all: readonly Process[] = [process]): Written | Stays {
  const { id, title, subject, keyPrefix, steps, sla } = process;
  const same = all.find((one) => one.subject === subject && !cannotFlow(one));
  const why = cannotFlow(process) ?? (same!.keyPrefix === keyPrefix ? undefined : `Its keys start with "${keyPrefix}", those of "${same!.id}" with "${same!.keyPrefix}", and both follow the ${subject}. Name two entities.`);
  if (why) return { id, why };
  const taken = new Set<string>();
  const lines = steps.flatMap((stage) => (stage.parallel ?? [stage]).map(({ kind, label, expectWithin, optional }, i) => {
    const said = camel(label.replaceAll("-", ""));
    let name = said;
    for (let n = 2; taken.has(name); n++) name = `${said}${n}`;
    taken.add(name);
    const spoken = name.charAt(0).toUpperCase() + name.slice(1);
    const more = { ...(spoken !== label && { label }), ...(expectWithin && { within: expectWithin }), ...(optional && { optional }), ...(i > 0 && { beside: true }) };
    const on = `job(${text(kind)})`;
    return `    ${name}: ${Object.keys(more).length ? text({ on: new Raw(on), ...more }) : on},`;
  }));
  return { id, uses: ["job"], code: `export const ${camel(id)} = vigie.flow(${text(id)}, {\n  label: ${text(title)},\n  follow: ${thingName(subject)},\n${sla ? `  within: ${text(sla)},\n` : ""}  steps: {\n${lines.join("\n")}\n  },\n});` };
}

// ── A file ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where an event or a flow of the project comes from. Only its repository knows the file, so `vigie export` puts it there. */
export const OWN = "definitions:";
/** Definitions in one file, under what they import. Two that would have one name are told apart. */
export function fileOf(groups: readonly { title?: string; all: readonly Written[] }[], head = ""): string {
  const written = groups.flatMap(({ all }) => all);
  const uses = ["vigie", ...[...new Set(written.flatMap((one) => one.uses))].toSorted((a, b) => a.localeCompare(b))];
  const asks = [...new Set(written.flatMap((one) => one.asks ?? []))].toSorted((a, b) => a.localeCompare(b));
  const own = asks.map((id) => `import { ${camel(id.slice(id.indexOf(":") + 1))} } from "${OWN}${id}";`).join("\n");
  // A definition must not take the name of what it uses.
  const taken = new Set([...uses, ...asks.map((id) => camel(id.slice(id.indexOf(":") + 1)))]);
  const apart = ({ code }: Written) =>
    [...code.matchAll(/^export const (\w+) =/gm)].reduce((said, [, name]) => {
      let free = name!;
      for (let n = 2; taken.has(free); n++) free = `${name}${n}`;
      taken.add(free);
      return free === name ? said : said.replace(new RegExp(`(^export const )${name}\\b`, "m"), `$1${free}`);
    }, code);
  const parts = groups.filter(({ all }) => all.length).map(({ title, all }) => [...(title ? [comment(title).trimEnd()] : []), ...all.map(apart)].join("\n\n"));
  const imports = `import { ${uses.join(", ")} } from "@vigiejs/sdk";${own && `\n${own}`}`;
  return `${[...(head ? [head] : []), imports, ...parts].join("\n\n")}\n`;
}

/** One alert as a file of its own, for the page and the agents that show it. An event of the project is read from the file next to it. */
export function alertFile(alert: { id: string; name: string; rule: AlertRule }): { code: string } | { why: string } {
  const written = alertAsCode(alert);
  return isWritten(written) ? { code: fileOf([{ all: [written] }]).trimEnd().replaceAll(new RegExp(`"${OWN}events:[^"]+"`, "g"), '"./events.ts"').replaceAll(new RegExp(`"${OWN}[^"]+"`, "g"), '"./vigie.ts"') } : { why: written.why };
}
