import type { TracePage } from "@server/api/trace-page.ts";
import type { Step } from "@server/answers/trace-steps.ts";
import * as say from "@web/lib/say.ts";
import { FAMILY, shadeOf } from "@web/lib/steps.ts";

export type Family = Step["kind"];
/** Where the time went, each step without what is inside it. A job that ran elsewhere took none of it. */
export function sharesOf(steps: readonly Step[]) {
  const sums = new Map<Family, number>();
  for (const step of steps) if (!step.run && !step.missing) sums.set(step.kind, (sums.get(step.kind) ?? 0) + step.own);
  return [...sums].map(([kind, ms]) => ({ kind, ms })).toSorted((a, b) => b.ms - a.ms);
}

/** Steps that ran at once add up to more than the trace took: then it says how many ran together, never 830%. */
const partOf = (ms: number, whole: number) => (ms <= whole * 1.005 ? say.share(ms / whole) : `${Math.ceil(ms / whole)} at once`);

/** Where its time went, the longest first. What cannot be seen in the bar is not said. */
export function partsOf(trace: Pick<TracePage, "steps" | "lasted">) {
  return sharesOf(trace.steps).filter(({ kind, ms }) => kind === "queue" || ms > trace.lasted * 0.01).slice(0, 5)
    .map(({ kind, ms }) => ({ id: kind, label: FAMILY[kind], value: ms, as: shadeOf(kind), also: partOf(ms, trace.lasted) }));
}

/** Why it broke and what its own error says to do. */
/** All that tells about it: its lines, and what it was when the app did not keep its line. */
export const toldIn = ({ counted, logs }: Pick<TracePage, "counted" | "logs">) => (counted ? [counted, ...logs] : logs);
/** What broke it, as it was thrown. */
export const stackOf = (trace: Pick<TracePage, "failed" | "counted" | "logs">) => (trace.failed ? toldIn(trace).map(({ attrs }) => attrs["error.stack"]).find(Boolean) : undefined);
export const causeOf = ({ why, fix }: Pick<TracePage, "why" | "fix">) => [["Why", why], ["What to do", fix]].filter((pair): pair is [string, string] => Boolean(pair[1]));

/** The step to open on: what broke it, or where most of the time went. */
export function mainStep(steps: readonly Step[]): Step | undefined {
  return steps.findLast((step) => step.bad && !step.carried) ?? steps.filter((step) => !step.run && !step.missing && step.id !== "waited").toSorted((a, b) => b.own - a.own)[0];
}

/** The steps that explain it: the broken ones or the long ones, and what leads to each. */
export function pathOf(steps: readonly Step[], whole: number) {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const path = new Set<string>();
  const broken = steps.some((step) => step.bad);
  for (const step of steps) {
    if (!(broken ? step.bad || step.missing : step.own > whole * 0.06 && !step.run)) continue;
    for (let at: Step | undefined = step; at && !path.has(at.id); at = byId.get(at.parent ?? "")) path.add(at.id);
  }
  return path;
}

/** The rows on screen. A folded step hides what is inside it, except from a search, which looks everywhere. */
export function shownSteps(steps: readonly Step[], { shut, text, kind, only }: { shut: ReadonlySet<string>; text: string; kind: Family | null; only: ReadonlySet<string> | null }) {
  const hidden = new Set<string>();
  const wanted = text.trim().toLowerCase();
  return steps.filter((step) => {
    if (step.parent && (shut.has(step.parent) || hidden.has(step.parent))) hidden.add(step.id);
    if (hidden.has(step.id) && !wanted) return false;
    return (!only || only.has(step.id)) && (!kind || step.kind === kind) && (!wanted || `${step.name} ${step.file?.name ?? ""} ${step.why}`.toLowerCase().includes(wanted));
  });
}

const [SECOND, MINUTE, HOUR] = [1000, 60_000, 3_600_000];
const LONG = [5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600, 7200, 14_400, 21_600, 43_200, 86_400].map((seconds) => seconds * SECOND);
/** Steps a person counts by, around a length in ms: 20, 25, 30, 40, then in minutes and in hours. */
const roundsNear = (ms: number, rounds = [0.5, 0.6, 0.8, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) => { const power = 10 ** Math.floor(Math.log10(ms)); return ms * 5 > MINUTE ? LONG : rounds.map((one) => one * power); };

/** The scale of the lanes: three to five equal parts that hold the whole trace, or the round moments of the part that is looked at. */
export function scaleOf(whole: number, zoom: readonly [from: number, to: number] | null, room: number) {
  if (!zoom) {
    const fits = [3, 4, 5].flatMap((parts) => roundsNear(whole / parts).map((step) => ({ step, parts, end: step * parts }))).filter(({ end }) => end >= whole * 0.999);
    const { step, parts, end } = fits.toSorted((a, b) => a.end - b.end || a.parts - b.parts)[0] ?? { step: whole / 3, parts: 3, end: whole };
    return { from: 0, to: end, step, ticks: Array.from({ length: parts + 1 }, (_, i) => i * step) };
  }
  const [from, to] = zoom;
  const least = (to - from) / Math.max(2, Math.min(5, room / 92));
  const step = roundsNear(least, [1, 2, 5, 10]).find((one) => one >= least * 0.75) ?? least;
  const ticks: number[] = [];
  for (let at = Math.ceil(from / step) * step; at <= to - (to - from) * 0.12; at += step) ticks.push(at);
  return { from, to, step, ticks };
}
/** What is written on the scale: numbers of one unit, which the last of them says. */
export function saidOn(ticks: readonly number[], step: number): string[] {
  const last = ticks.at(-1) ?? 0;
  const [unit, of] = step >= HOUR ? ["h", HOUR] : step >= MINUTE ? ["min", MINUTE] : last >= SECOND ? ["s", SECOND] : ["ms", 1];
  return ticks.map((at, i) => `${Number((at / Number(of)).toPrecision(6))}${i === ticks.length - 1 ? ` ${unit}` : ""}`);
}

/** About the width of a digit, and the least room between two moments. */
const [DIGIT, APART] = [8.4, 10];
/** Those of the moments that are written: from the last, which says the unit and ends with the scale, each that does not touch the next one. `places` in pixels. */
export function writtenOn(said: readonly string[], places: readonly number[], room: number): string[] {
  let next = Infinity;
  return said.map((words, i) => ({ words, at: places[i]! })).toReversed().map(({ words, at }) => {
    const wide = words.length * DIGIT;
    const start = Math.min(at, room - wide);
    if (start + wide + APART > next) return "";
    next = start;
    return words;
  }).toReversed();
}

/** What half of the others stay under, and all but one in twenty, and the longest of all. */
export function among(spread: readonly number[]) {
  const sorted = spread.toSorted((a, b) => a - b);
  const at = (part: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * part) - 1)] ?? 0;
  return { p50: at(0.5), p95: at(0.95), most: sorted.at(-1) ?? 0 };
}

/** One statement for all of them instead of one for each: only when a single value tells them apart. */
export function atOnce(statement: string): string | null {
  const where = statement.match(/\bwhere\b[\s\S]*$/i)?.[0] ?? "";
  if ((where.match(/\$\d+/g) ?? []).length !== 1 || !/^\s*select\b/i.test(statement)) return null;
  return /=\s*(\$\d+)/.test(where) ? statement.replace(/=\s*(\$\d+)/, "= ANY($1)").replace(/\s+limit\s+1\s*$/i, "") : null;
}
/** The lines that differ, as the diff that <Code diff> reads. */
export function diffOf(before: string, after: string) {
  const [old, now] = [before.split("\n"), after.split("\n")];
  const lines: string[] = [];
  let i = 0;
  let j = 0;
  while (i < old.length || j < now.length) {
    if (old[i] !== undefined && old[i] === now[j]) { lines.push(` ${old[i]}`); i++; j++; continue; }
    const next = old[i] === undefined ? -1 : now.indexOf(old[i]!, j);
    if (next > j) while (j < next) lines.push(`+${now[j++]}`);
    else if (i < old.length) lines.push(`-${old[i++]}`);
    else lines.push(`+${now[j++]}`);
  }
  return lines.join("\n");
}
