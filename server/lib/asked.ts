import type { AskJson, FilterJson, MatchJson, MeasureJson } from "../../sdk/json/index.ts";
import { inKeys } from "../boards/names.ts";
import { otherOf } from "./two.ts";

/** What a question written in code is about, in words. Read by the server and by the browser: nothing here knows where it runs. */
type Asked = Pick<AskJson, "from" | "where" | "by" | "dividedBy" | "minus" | "percent"> & { measure?: MeasureJson };
/** What a flow, an event or a metric is called, by its name in the question. */
type Titles = (from: string) => string | undefined;
export type Drawn = "queue" | "service" | "logs" | "database" | "chart" | "provider" | "steps" | "browser";
/** `mono`: it is named in code. */
export type About = { kind: Drawn; watches: string; mono?: true };

/** What Vigie records, and what it is called when nothing narrows it. */
const ALL: Record<string, readonly [Drawn, string]> = {
  "all:jobs": ["queue", "Every job"], "all:requests": ["service", "Every route"], "all:logs": ["logs", "Every log"], "all:calls": ["provider", "Every provider"],
  "all:queries": ["database", "Every query"], "all:models": ["provider", "Every model"], "all:pages": ["browser", "Every page"], "all:clicks": ["browser", "Every click"], "all:visits": ["browser", "Every visit"], "all:queues": ["queue", "Every queue"],
};
const ONE: Record<string, Drawn> = { route: "service", job: "queue", host: "provider", provider: "provider", service: "service", table: "database", page: "browser", click: "browser", address: "browser", call: "provider" };
const DRAWN: Record<string, Drawn> = { ...ONE, flow: "steps" };
/** What tells one from the others best, first. */
const FIRST = ["route", "job", "kind", "host", "provider", "table", "page", "service"];
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replace(/[-_]/g, " ");
/** "No route": the part of a split that has none, such as the queries of a job. */
export const without = (part: string) => `No ${/^\p{Lu}\p{Ll}/u.test(part) ? part.charAt(0).toLowerCase() + part.slice(1) : part}`;

/** "/v1/orders", "tallio.*", "499": what a condition keeps, in one word. Undefined for one that has no short name. */
function kept(value: MatchJson): string | undefined {
  if (Array.isArray(value)) return value.map(kept).filter(Boolean).join(", ") || undefined;
  if (typeof value !== "object" || value === null) return value === null ? undefined : String(value);
  return "startsWith" in value ? `${String(value.startsWith)}*` : undefined;
}

/** The one job or route it names, else those it keeps, else all of them. */
export function aboutAsked(asked: Asked, titles: Titles = () => undefined): About {
  const other = otherOf(asked);
  const first = aboutOne(asked, titles);
  if (!other) return first;
  const second = aboutOne(other, titles);
  if (first.watches === second.watches) return first;
  const { mono: _, ...rest } = first;
  return { ...rest, watches: [first.watches, second.watches].join(asked.minus ? " − " : " / "), ...(first.mono && second.mono && { mono: true }) };
}
function aboutOne(asked: Omit<Asked, "dividedBy" | "minus" | "percent">, titles: Titles): About {
  const { from, where = [] } = inKeys({ ...asked, from: asked.from });
  const only = Object.assign({}, ...where.filter((each) => !("$sql" in each))) as FilterJson;
  const [field, value] = FIRST.flatMap((each) => { const one = only[each] === undefined ? undefined : kept(only[each]); return one ? [[each, one] as const] : []; })[0] ?? [];
  if (field && value) return { kind: ONE[field === "kind" ? "job" : field]!, watches: field === "route" && typeof only.method === "string" ? `${only.method} ${value}` : value, mono: true };
  const [sort, name] = from.includes(":") ? [from.slice(0, from.indexOf(":")), from.slice(from.indexOf(":") + 1)] : ["", from];
  if (Object.hasOwn(ONE, sort)) return { kind: ONE[sort]!, watches: name, mono: true };
  const others = Object.values(only).map(kept).filter(Boolean).join(", ");
  const [kind, all] = ALL[from] ?? [DRAWN[sort] ?? "chart", titles(asked.from) ?? (sort === "metric" ? "Every service" : capital(name))];
  return { kind, watches: !others ? all : sort === "metric" || Object.hasOwn(ALL, from) ? others : `${all}, ${others}` };
}

/** What is counted in each request, each job or each visit: "20 queries", not "20". */
export const countedIn = ({ from, measure = "count", ...two }: Asked): string | undefined => (measure === "count" && !otherOf(two) ? { "all:queries": "query", "all:calls": "call", "all:models": "call", "all:logs": "line" }[inKeys({ from }).from] : undefined);

const HOW = { sum: "total", avg: "average", min: "lowest", max: "highest", p50: "median", p75: "p75", p95: "p95", p99: "p99" } as const;
/** "Failed", "Duration, p95", "Amount, total": what stands under the figure. */
/** "task" is read "tasks". */
export const several = (noun: string) => (noun.endsWith("s") ? noun : /[^aeiou]y$/.test(noun) ? `${noun.slice(0, -1)}ies` : /(x|ch|sh)$/.test(noun) ? `${noun}es` : `${noun}s`);
export function measuredBy({ measure, ...two }: Asked): string {
  const other = otherOf(two);
  const [first, second] = [measuredOne(measure), other && measuredOne(other.measure)];
  if (!second) return first;
  // "Count / Count" says nothing: what the two are about stands beside it.
  return first === second ? (two.minus ? "Difference" : two.percent ? "Percentage" : "Ratio") : [first, second].join(two.minus ? " − " : " / ");
}
function measuredOne(measure: MeasureJson = "count"): string {
  if (measure === "count") return "Count";
  if ("uniq" in measure) return `Different ${several(capital(measure.uniq).toLowerCase())}`;
  if ("share" in measure) {
    const value = Object.values(measure.share)[0];
    return typeof value === "string" ? capital(value) : "status" in measure.share ? (typeof value === "object" && value !== null && "below" in value ? "Went well" : "Fail") : "Share";
  }
  const [how, field] = Object.entries(measure)[0] as [keyof typeof HOW, string];
  return `${capital(field)}, ${HOW[how] ?? how}`;
}
