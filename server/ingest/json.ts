import { ownNames } from "../lib/own-names.ts";
import { nowAsked } from "../access/asking.ts";
import { config } from "../config.ts";
import { BodyRefused } from "./body.ts";
import { type Sender } from "./door.ts";
import { accept, countBots, ingestStats, keepSignedIn, mustHaveRoomFor } from "./pipeline.ts";
import { asService, nameFor, type Names } from "./resource.ts";
import { countryOf } from "./country.ts";
import { browserOf, isBot, siteOf, systemOf } from "./agent.ts";
import { DAY, idOf, normalizeEnvironment } from "./normalize.ts";
import { type Origin } from "./origin.ts";
import { askedIn, type SignedIn } from "./signed-in.ts";
import { arrived, cameBy, left, type Open, type Place, visitor } from "./visit.ts";

/**
 * Plain events, for whatever has no SDK: one JSON object, a list of them, or one a line. Every field is kept. The few
 * below also say when, where and how bad.
 */
type Event = Record<string, unknown>;
type Value = Record<never, never> | { stringValue: string } | { boolValue: boolean } | { doubleValue: number } | { arrayValue: { values: Value[] } } | { kvlistValue: { values: Field[] } };
type Field = { key: string; value: Value };

const TIME = ["time", "timestamp", "@timestamp", "ts"];
const LEVEL = ["level", "severity"];
const SAYS = ["message", "msg", "body"];
const SERVICE = ["service", "service.name"];
const ENVIRONMENT = ["environment", "env", "deployment.environment.name"];
const VERSION = ["version", "release", "service.version"];
const TRACE = ["trace_id", "traceId"];
const SPAN = ["span_id", "spanId"];
/** The process, for what sends the lines of one. */
const INSTANCE = ["service.instance.id"];
const USED = new Set([...TIME, ...LEVEL, ...SAYS, ...SERVICE, ...ENVIRONMENT, ...VERSION, ...TRACE, ...SPAN, ...INSTANCE]);

/** What an event that is a span says of itself. The rest are its attributes. */
const OF_A_SPAN = new Set([...USED, "span", "kind", "parent_id", "durationMs", "failed"]);
const KINDS: Record<string, number> = ownNames({ internal: 1, server: 2, client: 3, producer: 4, consumer: 5 });
/** A clock that is wrong by less is as good as the road. */
const CLOCK = 2_000;

const NUMBERS: Record<string, number> = ownNames({ trace: 1, debug: 5, info: 9, notice: 9, warn: 13, warning: 13, error: 17, err: 17, fatal: 21, critical: 21, crit: 21, alert: 21, emergency: 21 });
/** pino counts from 10 to 60. */
const PINO: Record<number, string> = { 10: "trace", 20: "debug", 30: "info", 40: "warn", 50: "error", 60: "fatal" };

const MOST_EVENTS = 10_000;
const DEEPEST = 6;

const first = (event: Event, names: readonly string[]) => names.map((name) => event[name]).find((value) => value !== undefined && value !== null && value !== "");
const textOf = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : "");

/** Nothing at all is how OTLP writes a null. */
function valueOf(value: unknown, depth = 0): Value {
  if (value === null || value === undefined) return {};
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") return { doubleValue: value };
  if (depth >= DEEPEST) return { stringValue: JSON.stringify(value) };
  if (Array.isArray(value)) return { arrayValue: { values: value.map((each) => valueOf(each, depth + 1)) } };
  return { kvlistValue: { values: fieldsOf(value as Event, depth + 1) } };
}
const fieldsOf = (event: Event, depth = 0, used = USED): Field[] =>
  Object.entries(event).flatMap(([key, value]) => (depth === 0 && used.has(key) ? [] : [{ key, value: valueOf(value, depth) }]));

/** Seconds, ms, µs or ns since 1970, or a date. Null when it is none of them. */
export function nanoOf(value: unknown): string | null {
  if (value === undefined) return `${Date.now()}000000`;
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
  if (number !== null) {
    if (typeof value === "string" && /^\d{19}$/.test(value)) return value;
    const ms = number < 1e11 ? number * 1_000 : number < 1e14 ? number : number < 1e17 ? number / 1_000 : number / 1_000_000;
    return ms > 0 && ms < 1e14 ? `${Math.round(ms * 1_000)}000` : null;
  }
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return ms > 0 ? `${ms}000000` : null;
}

function severityOf(event: Event) {
  const said = first(event, LEVEL);
  const level = typeof said === "number" ? PINO[said] : textOf(said).toLowerCase();
  const known = level && NUMBERS[level] ? level : "info";
  const number = NUMBERS[known]!;
  return { severityText: number >= 21 ? "fatal" : number >= 17 ? "error" : number >= 13 ? "warn" : number >= 9 ? "info" : known, severityNumber: number };
}

type Refused = { event: number; says: string };

/** `event` counts from 1, as lines do. */
export function eventsOf(text: string): { events: { event: number; value: Event }[]; refused: Refused[] } {
  const refused: Refused[] = [];
  const isEvent = (value: unknown): value is Event => typeof value === "object" && value !== null && !Array.isArray(value);
  const checked = (values: unknown[]) =>
    values.flatMap((value, index) => {
      if (isEvent(value)) return [{ event: index + 1, value }];
      refused.push({ event: index + 1, says: "An event is an object, such as {\"message\": \"Paid\"}." });
      return [];
    });
  let whole: unknown;
  try {
    whole = JSON.parse(text);
  } catch {
    const lines = text.split("\n");
    const events = lines.flatMap((line, index) => {
      if (!line.trim()) return [];
      try {
        const value: unknown = JSON.parse(line);
        if (isEvent(value)) return [{ event: index + 1, value }];
        refused.push({ event: index + 1, says: "An event is an object." });
      } catch (error) {
        refused.push({ event: index + 1, says: `This is not JSON: ${error instanceof Error ? error.message : error}` });
      }
      return [];
    });
    return { events, refused };
  }
  return { events: checked(Array.isArray(whole) ? whole : [whole]), refused };
}

type Kept = { value: Event; nano: string };
const idsOf = (value: Event) => ({ traceId: idOf(textOf(first(value, TRACE))), spanId: idOf(textOf(first(value, SPAN))) });

function spanOf({ value, nano }: Kept) {
  const took = Math.max(0, Number(value.durationMs) || 0);
  return {
    ...idsOf(value),
    parentSpanId: textOf(value.parent_id),
    name: textOf(value.span),
    kind: KINDS[textOf(value.kind)] ?? KINDS.internal,
    startTimeUnixNano: nano,
    endTimeUnixNano: String(BigInt(nano) + BigInt(Math.round(took * 1_000)) * 1_000n),
    status: value.failed ? { code: 2, message: textOf(first(value, SAYS)) } : {},
    attributes: fieldsOf(value, 0, OF_A_SPAN),
  };
}
const recordOf = ({ value, nano }: Kept) => ({ timeUnixNano: nano, ...severityOf(value), body: { stringValue: textOf(first(value, SAYS)) }, ...idsOf(value), attributes: fieldsOf(value) });

/** One group for each app that these are of. */
function byResource<Item>(kept: Kept[], as: (one: Kept) => Item) {
  const resources = Map.groupBy(kept, ({ value }) => JSON.stringify([first(value, SERVICE), first(value, ENVIRONMENT), first(value, VERSION), first(value, INSTANCE)].map(textOf)));
  return [...resources].map(([key, all]) => {
    const [name, environment, version, instance] = JSON.parse(key) as [string, string, string, string];
    const attributes = Object.entries({ "service.name": name, "deployment.environment.name": environment, "service.version": version, "service.instance.id": instance }).filter(([, value]) => value).map(([key, stringValue]) => ({ key, value: { stringValue } }));
    return { resource: { attributes }, items: all.map(as) };
  });
}

/** What a page did when nobody asked: it is no sign of anybody. */
const isByItself = ({ value }: Kept) => textOf(value.span) ? textOf(value.kind) === "client" : value.operation !== "page.viewed";
const OPENED = /^(?:load|navigation|back) (?=\/)/;
const msOf = (nano: string) => Number(BigInt(nano) / 1_000_000n);
const tracesOf = ({ value }: Kept) => [idsOf(value).traceId, ...(Array.isArray(value["page.clicks"]) ? (value["page.clicks"] as Event[]).map((click) => idOf(textOf(click?.trace))) : [])];

/**
 * What only Vigie can say of a view: its visit, the browser, and the country of its clock. Whatever a page says of these is
 * replaced. A server that speaks for its pages may know better, and is believed.
 */
function asVisits(kept: readonly Kept[], { project, environment, page }: Origin, names: Names) {
  const asked = nowAsked();
  const agent = page ? (asked?.userAgent ?? "") : "";
  // Of the request, so it is read once, not for each of its events.
  const seenIn = { "page.browser": browserOf(agent), "page.system": systemOf(agent) };
  const signedIn: SignedIn[] = [];
  const placeOf = ({ value }: Kept): Place => ({ project: project.dataKey, environment: environment ?? normalizeEnvironment(textOf(first(value, ENVIRONMENT)) || undefined), service: nameFor(textOf(first(value, SERVICE)), names) });
  const known = new Map<string, ReturnType<typeof visitor>>();
  const whose = (is = "") => known.get(is) ?? known.set(is, visitor(project, asked, Date.now(), is || undefined)).get(is)!;
  for (const one of kept.toSorted((a, b) => (BigInt(a.nano) < BigInt(b.nano) ? -1 : 1))) {
    const { value, nano } = one;
    const isView = Boolean(value["page.view"]);
    const isSpan = Boolean(textOf(value.span));
    const said = page ? "" : textOf(value["page.visit"]);
    if (!isView && !(isSpan && (page || said))) continue;
    const now = Date.now();
    // A page tells of its last two days, as in `normalize.ts`.
    const [time, place] = [page && msOf(nano) < now - 2 * DAY ? now : Math.min(msOf(nano), now), placeOf(one)];
    const lasted = Number(value["page.stayedMs"] ?? value.durationMs) || 0;
    const visit: Open = isByItself(one) ? whose(said).of(time) : whose(said).did(time, time + lasted);
    for (const trace of tracesOf(one)) signedIn.push(...askedIn(trace, { ...place, of: visit }));
    if (isSpan) {
      const name = textOf(value.span);
      if (OPENED.test(name)) arrived(visit, place, name.replace(OPENED, ""), time);
      if (!said) continue;
      // It is said once, on the view.
      delete value["page.visit"];
      continue;
    }
    if (value.operation === "page.viewed") left(visit, place, time);
    const from = textOf(value["page.referrer"]);
    const { "page.zone": zone, ...rest } = value;
    delete value["page.zone"];
    Object.assign(value, { "page.visit": visit.visit, "page.began": visit.began, ...(from && { "page.referrer": siteOf(from) }) }, page ? { ...seenIn, "page.country": countryOf(zone) } : { "page.country": rest["page.country"] ?? countryOf(zone) });
    if (page) cameBy(place, asked);
  }
  if (signedIn.length) keepSignedIn(signedIn);
}

/** `sent`: when the sender says it sent this, by its own clock, which may be wrong by hours on a phone. */
export async function takeEvents({ origin, names: own, body }: Sender, sent = 0): Promise<Response> {
  let other: string | undefined;
  const names: Names = { ...own, other(said, given) { other ??= `The key of this page has no service "${said.slice(0, 100)}", so what it says is under "${given}". Give it a key that names it, in Settings, Keys.`; own.other?.(said, given); } };
  const text = new TextDecoder().decode(await body());
  if (!text.trim()) throw new BodyRefused(400, "There is nothing in this request.");
  const { events, refused } = eventsOf(text);
  if (events.length > MOST_EVENTS) throw new BodyRefused(413, `This is over ${MOST_EVENTS.toLocaleString("en-GB")} events. Send them in smaller parts.`);
  const late = sent > 0 ? Math.round(Date.now() - sent) : 0;
  const shift = Math.abs(late) > CLOCK ? BigInt(late) * 1_000_000n : 0n;
  const kept = events.flatMap(({ event, value }) => {
    const said = nanoOf(first(value, TIME));
    if (said) return [{ value, nano: shift ? String(BigInt(said) + shift) : said }];
    refused.push({ event, says: "Its time is neither a date nor a number since 1970." });
    return [];
  });
  const [spans, lines] = [kept.filter(({ value }) => textOf(value.span)), kept.filter(({ value }) => !textOf(value.span))];
  // On somebody's own machine it is their own test that comes without a window.
  if (origin.page && config.ingest.requireKey && isBot(nowAsked()?.userAgent ?? "")) {
    for (const { value } of lines) if (value.operation === "page.viewed") countBots({ project: origin.project.dataKey, environment: origin.environment ?? normalizeEnvironment(textOf(first(value, ENVIRONMENT)) || undefined), service: nameFor(textOf(first(value, SERVICE)), names) });
    return Response.json({ accepted: 0, bots: kept.length });
  }
  if (spans.length && lines.length) mustHaveRoomFor("logs", 0, origin.page);
  asVisits(kept, origin, names);
  if (spans.length) accept("traces", asService({ resourceSpans: byResource(spans, spanOf).map(({ resource, items }) => ({ resource, scopeSpans: [{ spans: items }] })) }, names), origin);
  if (lines.length) accept("logs", asService({ resourceLogs: byResource(lines, recordOf).map(({ resource, items }) => ({ resource, scopeLogs: [{ logRecords: items }] })) }, names), origin);
  ingestStats.rejected += refused.length;
  const answer = { accepted: kept.length, ...(refused.length && { refused: refused.toSorted((a, b) => a.event - b.event).slice(0, 20) }), ...(other && { says: other }) };
  return Response.json(answer, { status: kept.length ? 200 : 400 });
}
