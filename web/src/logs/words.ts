import { shortRelease } from "../../../server/lib/short-release.ts";
import { ownNames } from "../../../server/lib/own-names.ts";
import { SENT_BY } from "../../../server/lib/sent-by.ts";
import type { Difference } from "@server/answers/compare-events.ts";
import { termOf, wordsOf } from "@web/lib/query.ts";
import * as say from "@web/lib/say.ts";

/** The kind that is looked at, in the search as in the address. */
export const withKind = (kind: string, q: string) => [termOf("kind", kind), q].filter(Boolean).join(" ");

/** The search with only what is over a figure, in the place of an earlier limit. */
export function withLimit(q: string, field: string, over: number) {
  const name = termOf(field, "").slice(0, -1);
  return [...wordsOf(q).filter((word) => !word.startsWith(`${name}>`)), `${name}>${over >= 20 ? Math.round(over) : Math.round(over * 100) / 100}`].join(" ");
}

/** On an event that came with the key of a page: its names and amounts are to be checked on the server. The guide of Logs has the same words. */
export const FROM_BROWSER = "From a browser";
export const isFromBrowser = (attrs: Readonly<Record<string, string>>) => attrs[SENT_BY] === "browser";

/** What Vigie calls a field that has a name of its own in every app. */
const KNOWN: Record<string, string> = ownNames({ version: "Release", "service.name": "Service", "cdn.pop": "Edge", "route.pattern": "Route", "task.kind": "Job", durationMs: "Took", duration: "Took", ttfb: "First byte", first_byte: "First byte" });
/** Words that name nothing alone: `stock.region` is "Stock region". */
const BARE = new Set(["id", "name", "type", "key", "kind", "code", "status", "region", "host", "count", "total", "tries", "state", "country", "city", "provider", "mode", "method", "instance", "slowest", "took", "category", "version", "brand", "plan", "segment"]);
const spaced = (name: string) => name.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** `firstByte` is "First byte", `cdn.pop` is "Edge", `stock.region` is "Stock region". Its full name is what a search asks for. */
export function labelOf(field: string): string {
  const parts = field.split(".");
  const last = parts.at(-1)!;
  const known = KNOWN[field] ?? KNOWN[last];
  if (known && (KNOWN[field] || !BARE.has(last))) return known;
  return capital(spaced(BARE.has(last) && parts.length > 1 ? `${parts.at(-2)} ${last}` : last));
}

/** Said alone they name nothing: `orders.create` keeps its whole name. */
const DOING = new Set(["create", "update", "delete", "remove", "read", "write", "get", "set", "show", "list", "index", "store", "sync", "send", "run", "process", "scan", "collect", "ingest", "declare", "sweep", "ship", "start", "stop", "end", "handle", "check", "call", "fetch", "load", "save", "add", "open", "close"]);
/** The kinds Vigie itself records, in the words of Jobs and of Web. */
const OURS = new Map([["task", "Runs"], ["page.viewed", "Page views"], ["page.failed", "Page errors"]]);
/** `ssr.render` is "Renders", `ssr.hydrated` is "Hydrated". Two kinds that end alike keep their whole name, and so does one of three words or more. */
export function kindName(kind: string, all: readonly string[] = []): string {
  const ours = OURS.get(kind);
  if (ours) return ours;
  // What a job wrote besides its runs is said by the name of the job, as everywhere.
  if (kind.startsWith("task.")) return kind.slice(5);
  const parts = kind.split(".");
  const last = parts.at(-1)!;
  if (parts.length > 2 || (parts.length > 1 && DOING.has(last.toLowerCase()))) return kind;
  if (all.some((one) => one !== kind && one.split(".").length <= 2 && one.split(".").at(-1) === last)) return kind;
  const words = capital(spaced(last));
  // Two words have their plural in the first or in the last, and only a person knows.
  if (words.includes(" ")) return words;
  return /(ed|s|ing)$/.test(words) ? words : /[^aeiou]y$/.test(words) ? `${words.slice(0, -1)}ies` : `${words}s`;
}
/** "render", for the fields an event has beside its groups. */
const oneOf = (kind: string) => spaced(kind.split(".").at(-1)!);
const ONE = new Map([["task", "run"], ["page.viewed", "page view"], ["page.failed", "page error"]]);
/** "No request in this period". What keeps its whole name, and what is said by what was done, has no word for one of them. */
export const noneOf = (kind: string) => `${ONE.has(kind) ? `No ${ONE.get(kind)!}` : kindName(kind) === kind || /(ed|ing)$/.test(kind) ? "None" : `No ${oneOf(kind)}`} in this period`;


const RELEASE = /(^|[._])(version|release)$/i;
const TIME = /(^|[._])(duration|took|latency|elapsed|ms|firstbyte|first_byte|ttfb|rtt|waited|timeout)$|(ms|took|duration|latency)$|(^|\.)(stages?|phases?|timings?)\./i;
const BYTES = /(bytes|bytesin|bytesout|size|(^|\.)html)$/i;

export const isTime = (field: string) => TIME.test(field);
/** A number in what its field counts: ms, KB, or nothing. */
export const amount = (field: string, value: number) => (!Number.isFinite(value) ? "" : isTime(field) ? say.length(value) : BYTES.test(field) ? say.size(value) : say.figure(value));
/** What a field says, as it is read: "105 KB", "eu-central". */
export const valueSaid = (field: string, value: string) => (value !== "" && Number.isFinite(Number(value)) && (isTime(field) || BYTES.test(field)) ? amount(field, Number(value)) : RELEASE.test(field) ? shortRelease(value) : value);

/** Words that stand before what they are said of. */
const BEFORE = new Set(["new", "old"]);
/** "New engine", "Cache miss", "Release 2.4.0", "Holiday sale". */
export function saysOf(field: string, value: string): string {
  if (field === "level" && (value === "error" || value === "fatal")) return "Failed";
  const label = labelOf(field);
  if (value === "true") return label;
  if (value === "false") return `No ${label.toLowerCase()}`;
  return BEFORE.has(value) ? `${capital(value)} ${label.toLowerCase()}` : `${label} ${valueSaid(field, value)}`;
}

/** "eu-central", "40 or more", "null", "none" when it was not sent. */
export const traitSaid = ({ field, op, value }: Pick<Difference, "field" | "op" | "value">) => (op === "missing" ? "none" : op === "is" ? valueSaid(field, value) : `${amount(field, Number(value))} or ${op === "gte" ? "more" : "less"}`);

/** The parts of an event have no family that a name would tell: they take the shades of the steps in their order, the same in a row and in its page. */
const SHADES = ["code", "database", "provider", "queue", "cache"] as const;
export const shadeAt = (nth: number) => SHADES[nth % SHADES.length]!;
