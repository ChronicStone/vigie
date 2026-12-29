import { lengthsIn, narrowed } from "./bars.ts";
import { clock as page } from "./clock.ts";
import * as say from "./say.ts";
import type { VisitFlow } from "@server/api/visits.ts";
import type { Kind, ReachedStep } from "../kit/index.ts";

const [DAY, PARTS] = [86_400_000, 12];
type Clock = { start: number; step: number };
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** The moments that are drawn: each day over two days or more, about twelve parts of a shorter period. */
export function daysOf(passed: readonly number[], { start, step }: Clock): number[] {
  if (passed.length * step < 2 * DAY) {
    // What is not whole is the first part, not the one that ends now.
    const size = lengthsIn(passed.length, PARTS);
    return narrowed([...Array.from({ length: (size - (passed.length % size)) % size }, () => 0), ...passed], PARTS);
  }
  const days = new Map<number, number>();
  passed.forEach((n, i) => { const day = midnight(start + i * step); days.set(day, (days.get(day) ?? 0) + n); });
  return narrowed([...days.values()], 31);
}
/** "Now" by the clock of the page, which the period was asked with. */
export const endsOf = ({ passed }: { passed: readonly number[] }, { start, step }: Clock): readonly [string, string] => {
  const end = start + passed.length * step;
  if (end - start >= 2 * DAY) return [say.day(start), say.day(end - step)];
  return [say.clock(start), page.now() - end < step ? "Now" : say.clock(end)];
};

const KINDS: Record<string, Kind> = { page: "browser", click: "module", route: "service", job: "queue", event: "message", span: "traces", call: "provider", all: "logs" };
export const kindOfKey = (key: string): Kind => KINDS[key.slice(0, key.indexOf(":"))] ?? "steps";
/** What is under the name of a step: the job or the route it is on, when it says more than the name. */
export const codeOf = (on: string, label: string) => { const code = on.slice(on.indexOf(":") + 1); return code === label ? undefined : code; };

export const came = (n: number, follow: VisitFlow["follow"]) => (follow === "user" ? say.times(n, "person", "people") : say.times(n, "visit"));
/** What came to each step of a flow of visits, as it is drawn. */
export function stepsOf(steps: readonly { name: string; label: string; key: string; reached: number; passed: readonly number[]; share: number | null; drop: boolean }[], clock: VisitFlow["clock"], follow: VisitFlow["follow"]): ReachedStep[] {
  const [, who] = came(steps[0]!.reached, follow).split(" ");
  return steps.map(({ name, label, key, reached, passed, share, drop }, i) => ({ id: name, label, kind: kindOfKey(key), code: codeOf(key, label), passed: daysOf(passed, clock), reached, unit: i ? undefined : who, share, drop }));
}
