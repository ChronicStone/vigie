import type { LineAbout } from "@server/api/line-about.ts";
import type { logEvent } from "@server/api/logs.ts";
import * as say from "@web/lib/say.ts";
import type { Fact, TimePart } from "../kit/index.ts";

type Event = Awaited<ReturnType<typeof logEvent>>;
const ANSWERS: Record<number, string> = { 400: "Bad request", 401: "Not signed in", 402: "Payment required", 403: "Not allowed", 404: "Not found", 405: "Wrong method", 409: "Conflict", 410: "Gone", 413: "Too large", 422: "Not valid", 429: "Too many", 500: "Server error", 502: "Bad gateway", 503: "Unavailable", 504: "Too long" };
const SAME = { error: "Same error", answer: "Same answer", route: "Same route", job: "Same job" } as const;
/** Far above usual: three times as long, and long enough to be felt. */
const isFar = (took: number, usual: number) => took > usual * 3 && took - usual > 100;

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
    !isJob && who && { label: who.field === "user.id" ? "Person" : "Customer", value: who.name, field: [who.field, who.id] as const },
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
