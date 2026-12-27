import type { AlertRule, AlertWhen } from "@sdk";
import type { AskJson } from "../../../sdk/json/index.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { askOf, calledBy, type Choice, choiceOnAll, FAIL, firstWay, showing, unitOf, WELL, waysOf, wholeNameOf } from "../question/ask.ts";
import { figure, money } from "../lib/say.ts";
import { round, secondsOf } from "./rule.ts";

/** The four kinds of limit a question can have. One alert has one of them, and going from one to another keeps the question. */
export type Limit = "value" | "kept" | "each" | "usual";
export const LIMITS = ["value", "kept", "each", "usual"] as const satisfies readonly Limit[];

type Asked = Extract<AlertWhen, { source: "question" | "budget" }>;
export const isAsked = (when: AlertWhen): when is Asked => when.source === "question" || when.source === "budget";
export const limitOf = ({ when, sigma }: AlertRule): Limit => (when.source === "budget" ? "kept" : sigma ? "usual" : when.source === "question" && when.ask.per ? "each" : "value");
export const isUnder = ({ below, sigma = 0 }: AlertRule) => below !== undefined || sigma < 0;
/** Its question as it is chosen. Null: it asks none, or nothing here has words for it. */
export const choiceIn = ({ when }: AlertRule, metrics: readonly Metric[]): Choice | null => (isAsked(when) ? choiceOnAll(when.ask, metrics) : null);

// ── Another question ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A share of two is chance: it waits for some of them before it judges. */
const FEWEST: Record<string, number> = { [FAIL]: 5, [WELL]: 5 };
const fewestOf = (how: string) => FEWEST[how] ?? (/^p\d/.test(how) ? 20 : undefined);
const telling = ({ notify, quiet }: AlertRule) => ({ ...(notify !== undefined && { notify }), ...(quiet && { quiet }) });
const USUAL = "5m";

/** The same alert on another question. Only narrowed or split, its limit stays. When what is counted is another thing, its limit starts again: the old one was about something else. */
export function asking(rule: AlertRule, next: Choice, was: Choice | null): AlertRule {
  const { when } = rule;
  const isSame = was?.metric.key === next.metric.key && was.how === next.how && was.other?.metric.key === next.other?.metric.key && was.other?.how === next.other?.how && was.other?.as === next.other?.as;
  const kept = isAsked(when) ? when : null;
  const { per, ...whole } = next;
  const choice = per && next.how === "count" ? next : whole;
  if (kept?.source === "budget" && choice.how === WELL && !choice.other) return { ...rule, when: { ...kept, ask: askOf({ ...choice, by: null }) } };
  if (kept && isSame) return { ...rule, when: { ...kept, ask: askOf(choice, kept.ask) } };
  return { ...fresh(rule, choice), ...(rule.sigma && { sigma: rule.sigma }) };
}
/** A question that has no limit yet: the page takes the one that lets the usual pass. */
function fresh(rule: AlertRule, choice: Choice): AlertRule {
  const [unit, atLeast] = [unitOf(choice), fewestOf(choice.how)];
  const wasAsked = rule.when.source === "question" && !rule.when.ask.per;
  return { ...telling(rule), when: { source: "question", ask: askOf(choice), ...(atLeast && { atLeast }) }, window: choice.per ? "1h" : wasAsked ? rule.window : USUAL, ...(unit && { unit }) };
}

// ── Another kind of limit ────────────────────────────────────────────────────────────────────────────────────────────

const QUERIES = "all:queries";
/** In each request, or in each run of a job. Null: what is asked happens in neither. */
export function insideOf({ metric: { key }, only }: Choice): "request" | "task" | null {
  if (key === "all:jobs" || key.startsWith("job:")) return "task";
  if (key === "all:requests" || key.startsWith("route:")) return "request";
  return key === QUERIES || key === "all:calls" || key.startsWith("call:") ? (only.some(({ field }) => field.id === "job") ? "task" : "request") : null;
}
const isCounted = (key: string) => key === QUERIES || key === "all:calls" || key.startsWith("call:");
/** Which kinds make sense for what is asked. */
export function fits(limit: Limit, rule: AlertRule, choice: Choice | null): boolean {
  if (limit === limitOf(rule)) return true;
  const { source } = rule.when;
  if (source === "address" || source === "late" || source === "slo-burn" || source === "rule-violation") return false;
  if (limit === "value") return true;
  if (limit === "usual") return source !== "new-error";
  if (!choice) return false;
  return limit === "kept" ? waysOf(choice.metric).some(({ value }) => value === WELL) : insideOf(choice) !== null;
}

/** So much of a month must go well. */
const KEEP = 99.9;
const SPENT = "% of its budget";
/** The same alert with another kind of limit. `line`: where it is now, when the page chose it. */
export function limited(rule: AlertRule, to: Limit, choice: Choice | null, { metrics, line }: { metrics: readonly Metric[]; line: number | null }): AlertRule {
  const now = limitOf(rule);
  const { above: _above, below: _below, sigma: _sigma, ...rest } = rule;
  if (now === to) return rule;
  if (to === "usual") {
    if (now === "value") return { ...rest, sigma: isUnder(rule) ? -3 : 3 };
    return choice ? { ...fresh(rule, plain(choice)), sigma: 3 } : { ...rest, sigma: 3 };
  }
  if (to === "value") {
    if (now === "usual") return line === null ? rest : { ...rest, [isUnder(rule) ? "below" : "above"]: round(line) };
    return choice ? fresh(rule, plain(choice)) : rest;
  }
  if (!choice) return rule;
  if (to === "kept") return { ...telling(rule), when: { source: "budget", ask: askOf({ ...choice, how: WELL, by: null, per: undefined }), keep: KEEP }, above: 100, unit: SPENT, window: "30d" };
  const queries = isCounted(choice.metric.key) ? choice.metric : metrics.find(({ key }) => key === QUERIES);
  const per = insideOf(choice);
  return queries && per ? fresh(rule, { ...showing(choice, queries), how: "count", by: null, per }) : rule;
}
/** Of what must go well, what is watched is what fails. */
const plain = ({ per: _per, ...choice }: Choice): Choice => ({ ...choice, how: choice.how === WELL ? FAIL : waysOf(choice.metric).some(({ value }) => value === choice.how) ? choice.how : firstWay(choice.metric) });

/** Over it, or under it. */
export function facing(rule: AlertRule, under: boolean, line: number | null): AlertRule {
  const { above, below, sigma, when, ...rest } = rule;
  const asked: AlertWhen = when.source === "question" ? (({ below: _was, ...kept }) => ({ ...kept, ...(under && { below: true as const }) }))(when) : when;
  if (sigma) return { ...rest, when: asked, sigma: under ? -Math.abs(sigma) : Math.abs(sigma) };
  const at = above ?? below ?? (line === null ? undefined : round(line));
  return { ...rest, when: asked, ...(under ? { below: at ?? 0 } : at !== undefined && { above: at }) };
}
/** The limit itself, on the side it is on. */
export const at = (rule: AlertRule, value: number): AlertRule => (rule.when.source === "budget" ? { ...rule, when: { ...rule.when, keep: value } } : isUnder(rule) ? { ...rule, below: value } : { ...rule, above: value });
/** A limit nobody touched is the one the page drew. */
export const settled = (rule: AlertRule, line: number | null): AlertRule => (line !== null && !rule.sigma && rule.below === undefined ? { ...rule, above: rule.above ?? line } : rule);

export type Than = NonNullable<Extract<AlertWhen, { source: "question" }>["than"]>;
export const THAN: Record<Extract<Than, string>, string> = { "last hour": "The hour before", yesterday: "Yesterday", "last week": "Last week", "last release": "The last release" };
/** Held against another time, its limit is how many percent more: 5% of failures and 5% more of them are two limits. */
export function against(rule: AlertRule, than: Extract<Than, string> | undefined, choice: Choice | null): AlertRule {
  if (rule.when.source !== "question") return rule;
  const { than: was, ...when } = rule.when;
  if (was === than) return rule;
  const { above: _above, below, unit: _unit, ...rest } = rule;
  const unit = than ? "%" : choice && unitOf(choice);
  return { ...rest, when: { ...when, ...(than && { than }) }, ...(unit && { unit }), ...(than && was ? { above: rule.above, below } : than ? (below === undefined ? { above: 50 } : { below: -50 }) : below !== undefined && { below: 0 }) };
}

// ── How it is said ───────────────────────────────────────────────────────────────────────────────────────────────────

const MONEY = /^[A-Z]{3}$/;
/** A value of what an alert measures. */
export const sayer = (unit = "") => (value: number) => (value === 0 && unit !== "%" ? "0" : MONEY.test(unit) ? money(value, unit) : figure(value, unit === SPENT ? "%" : unit));
/** How far from usual, in the word that is chosen. */
export const SPREADS = [{ value: "2", label: "A little" }, { value: "3", label: "Clearly" }, { value: "5", label: "Very" }] as const;
export const spreadOf = (sigma: number) => SPREADS.findLast(({ value }) => Number(value) <= Math.abs(sigma)) ?? SPREADS[0];

/** In its cell: "Over 5%", "Keep 99.9%", "50% more", "Clearly over". */
export function limitSaid(rule: AlertRule, line: number | null): string {
  const { when, sigma, unit } = rule;
  const [under, say] = [isUnder(rule), sayer(unit)];
  if (when.source === "budget") return `Keep ${when.keep}%`;
  if (when.source === "address") return "No good answer";
  if (when.source === "late") return "Late";
  if (when.source === "new-error" && !rule.above) return "Any";
  if (sigma) return `${spreadOf(sigma).label} ${under ? "under" : "over"}`;
  const value = rule.below ?? rule.above ?? line;
  if (value === null) return under ? "Under" : "Over";
  if (when.source === "question" && when.than) return `${say(Math.abs(value))} ${under ? "less" : "more"}`;
  return `${under ? "Under" : "Over"} ${say(value)}`;
}
const AGO: Record<Extract<Than, string>, string> = { "last hour": "the hour before", yesterday: "yesterday", "last week": "last week", "last release": "the last release" };
/** In the message people get: "Requests that fail of POST /cart over 5% for 5 min". `about`: what is asked, in words. */
export function conditionOf(rule: AlertRule, about: string): string {
  const { when } = rule;
  const minutes = secondsOf(rule.for ?? rule.window) / 60;
  if (when.source === "address") return `No good answer from ${about} for ${rule.above ?? 0} min`;
  if (when.source === "budget") return `${about}: keep ${when.keep}% over ${figure(minutes, "min")}`;
  const side = sideOf(rule, about, rule.below ?? rule.above ?? 0);
  return when.source === "question" && when.ask.per && !rule.sigma && !when.than ? `${side} in one ${when.ask.per === "task" ? "job" : "request"}` : `${side} for ${figure(minutes, "min")}`;
}
/** "Requests over 200 ms": where it stands, without how long. */
function sideOf(rule: AlertRule, about: string, limit: number): string {
  const { when, sigma } = rule;
  const side = isUnder(rule) ? "under" : "over";
  if (sigma) return `${about} far ${side} usual`;
  const value = sayer(rule.unit)(limit);
  return when.source === "question" && when.than ? `${about} ${value.replace("−", "")} ${side} ${typeof when.than === "string" ? AGO[when.than] : "the others"}` : `${about} ${side} ${value}`;
}

const isMany = ({ key }: Metric) => key.startsWith("all:");
const onlyOf = ({ only }: Choice) => only.map(({ value }) => value).join(", ");
/** "Requests that fail, POST /cart": what is asked, in one line. */
export const aboutOf = (choice: Choice) => [calledBy(choice), onlyOf(choice)].filter(Boolean).join(", ");
/** What people call it before they give it a name: "POST /cart fails", "Requests are slow". Of two metrics, no word says it: "Jobs, slowest 5% / Requests over 200 ms". `line`: where its limit is while nobody chose it. */
export function nameOf(rule: AlertRule, choice: Choice, line: number | null = null): string {
  if (choice.other) {
    const [about, limit] = [wholeNameOf({ ...choice, by: null }), rule.below ?? rule.above ?? (line === null ? undefined : round(line))];
    return rule.sigma || limit !== undefined ? sideOf(rule, about, limit ?? 0) : about;
  }
  const only = onlyOf(choice);
  const { metric, how } = choice;
  const [one, many] = [only || metric.label, !only && isMany(metric)];
  const are = many ? "are" : "is";
  if (rule.when.source === "budget") return `${one} ${many ? "go" : "goes"} well`;
  if (choice.per) return `${only ? `${only}, ` : ""}${metric.label} in one ${choice.per === "task" ? "job" : "request"}`;
  if (how === FAIL) return `${one} ${many ? "fail" : "fails"}`;
  if (/\bduration$/.test(how) && !isUnder(rule)) return `${one} ${are} slow`;
  return `${metric.label} ${isMany(metric) ? "are" : "is"} ${rule.sigma ? "unlike usual" : isUnder(rule) ? "low" : "high"}${only ? `, ${only}` : ""}`;
}
/** Its question, as it is kept. */
export const askIn = ({ when }: AlertRule): AskJson | null => (isAsked(when) ? when.ask : null);
/** Its number, in the unit of what is asked. */
export function united({ unit: _unit, ...rule }: AlertRule, choice: Choice): AlertRule {
  const unit = unitOf(choice);
  return { ...rule, ...(unit && { unit }) };
}
const TIMES = new Set<unknown>(["duration", "waited", "took"]);
/** What a measure says by itself: a share, or a time. */
const saidIn = (measure: AskJson["measure"]) => (typeof measure === "string" ? undefined : "share" in measure ? "%" : TIMES.has(Object.values(measure)[0]) ? "ms" : undefined);
/** An alert on a question that was asked elsewhere, with everything still to choose. */
export function ruleOn(ask: AskJson): AlertRule {
  const [own, other] = [ask, ask.dividedBy].map((half) => half && saidIn(half.measure));
  const atLeast = own === "%" ? FEWEST[FAIL] : own ? 20 : undefined;
  // So much for each of them keeps its unit. Of the same unit, or of two, a ratio has none.
  const unit = ask.percent ? "%" : other ? undefined : own;
  return { when: { source: "question", ask, ...(atLeast && { atLeast }) }, window: USUAL, ...(unit && { unit }) };
}
