import type { LineAbout } from "@server/api/line-about.ts";
import type { logEvent } from "@server/api/logs.ts";
import type { EventStory } from "@server/api/events.ts";
import * as say from "@web/lib/say.ts";
import { labelOf, shadeAt, valueSaid } from "./words.ts";
import type { Fact, FieldGroup, TimePart } from "../kit/index.ts";

type Event = Awaited<ReturnType<typeof logEvent>>;
const ANSWERS: Record<number, string> = { 400: "Bad request", 401: "Not signed in", 402: "Payment required", 403: "Not allowed", 404: "Not found", 405: "Wrong method", 409: "Conflict", 410: "Gone", 413: "Too large", 422: "Not valid", 429: "Too many", 500: "Server error", 502: "Bad gateway", 503: "Unavailable", 504: "Too long" };
const SAME = { error: "Same error", answer: "Same answer", route: "Same route", job: "Same job" } as const;
/** Far above usual: three times as long, and long enough to be felt. */
const isFar = (took: number, usual: number) => took > usual * 3 && took - usual > 100;

/** What the app chose to say of it. */
export const chosenOf = ({ columns, attrs }: Pick<Event, "columns" | "attrs">): Fact[] => columns.map(({ label, says, bad, good, field }) => ({ label, value: says, ...((bad || good) && { tone: bad ? "bad" as const : "good" as const }), ...(field && attrs[field] !== undefined && { field: [field, attrs[field]] as const }) }));
/** The few things to know of a line, four at most, and only those that are known. `field`: what a press on it filters by. */
export function factsOf({ kind, taskKind, status, duration, t, method, route, attrs }: Event, { usual, same, who }: Pick<LineAbout, "usual" | "same" | "who">): Fact[] {
  const isJob = kind === "task" && taskKind !== "";
  const [tried, next] = [attrs["task.attempt"], Date.parse(attrs["task.retryAt"] ?? "")];
  // The words of an error do not say where it happened.
  const from = !isJob && attrs["error.message"] && route ? { label: method ? "Route" : "Page", value: method ? `${method} ${route}` : route, as: "name" as const, field: ["route", route] as const } : null;
  return [
    isJob && { label: "Job", value: taskKind, as: "name" as const, field: ["task.kind", taskKind] as const },
    from,
    status > 0 && { label: "Status", value: String(status), as: "status" as const, note: ANSWERS[status], field: ["status", String(status)] as const },
    duration > 0 && { label: "Took", value: say.length(duration), note: usual === null ? undefined : `usually ${say.length(usual)}`, tone: usual !== null && isFar(duration, usual) ? ("warn" as const) : undefined },
    isJob && tried && { label: "Try", value: tried, note: next > t ? `next ${say.clock(next)}` : undefined, field: ["task.attempt", tried] as const },
    !isJob && who && { label: who.field === "user.id" ? "Person" : "Customer", value: who.name, as: who.name === who.id ? ("name" as const) : undefined, field: [who.field, who.id] as const },
    same && { label: SAME[same.as], value: say.count(same.n), note: same.as === "error" ? `since ${say.day(same.since)}` : `in ${same.hours < 24 ? say.times(same.hours, "hour") : say.times(same.hours / 24, "day")}` },
  ].filter((fact) => Boolean(fact)).slice(0, 4) as Fact[];
}

const NAMES = { database: "Database", cache: "Cache", model: "Models", provider: "Another app" } as const;
/** Where the time of a trace went, by what was called, and what is left is the app's own code. */
export function partsOf({ kinds, own, repeated }: NonNullable<LineAbout["time"]>): TimePart[] {
  const said = kinds.map(({ kind, name, calls, bad, ms }): TimePart => {
    const same = repeated?.kind === kind && kind === "database" && repeated.times > 2 ? `, ${say.count(repeated.times)} the same` : "";
    const failed = bad === 0 ? "" : bad === calls ? ", failed" : `, ${say.count(bad)} failed`;
    return { name: name || NAMES[kind], kind, ms, bad: bad > 0 && bad === calls, what: `${say.times(calls, kind === "database" ? "query" : "call")}${same}${failed}` };
  });
  return [...said, { name: "Own code", kind: "code", ms: own }];
}

/** Where the time of an event went when it says so itself: `stages.data`, with what ran inside it. */
export const ownPartsOf = ({ parts }: NonNullable<EventStory["spent"]>): TimePart[] => parts.flatMap(({ name, took, inside }, nth) => (took ? [{
  name: labelOf(name), kind: shadeAt(nth), ms: took,
  what: inside.filter((one) => inside.length > 1 || one.tries > 1 || one.name !== name).slice(0, 2).map((one) => (one.tries > 1 ? `${one.name} ${say.count(one.tries)} ×` : one.name)).join(", "),
}] : []));

const MOST = 8;
/** The fields that are not as on the others of its kind stand before the rest, with what they usually are. */
export function unusualFirst(groups: FieldGroup[], { odd }: Pick<EventStory, "odd">): FieldGroup[] {
  const known = new Set(groups.flatMap(({ of }) => of.map(([name]) => name)));
  const its = odd.filter(({ field, value }) => value !== "" && known.has(field)).slice(0, MOST);
  const names = new Set(its.map(({ field }) => field));
  return its.length === 0 ? groups : [
    { name: "Unusual", of: its.map(({ field, value, usual }) => [field, value, usual === null ? "none" : valueSaid(field, usual)] as const) },
    ...groups.map((group) => ({ ...group, of: group.of.filter(([name]) => !names.has(name)) })).filter(({ of }) => of.length > 0),
  ];
}
