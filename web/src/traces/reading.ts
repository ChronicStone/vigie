import type { TracePage } from "@server/api/trace-page.ts";
import type { Step } from "@server/answers/trace-steps.ts";
import * as say from "@web/lib/say.ts";
import { FAMILY, shadeOf } from "@web/lib/steps.ts";
import type { Figure } from "../kit/index.ts";

export type Family = Step["kind"];
/** Where the time went, each step without what is inside it. A job that ran elsewhere took none of it. */
export function sharesOf(steps: readonly Step[]) {
  const sums = new Map<Family, number>();
  for (const step of steps) if (!step.run && !step.missing) sums.set(step.kind, (sums.get(step.kind) ?? 0) + step.own);
  return [...sums].map(([kind, ms]) => ({ kind, ms })).toSorted((a, b) => b.ms - a.ms);
}

/** Steps that ran at once add up to more than the trace took: then it says how many ran together, never 830%. */
const partOf = (ms: number, whole: number) => (ms <= whole * 1.005 ? say.share(ms / whole) : `${Math.ceil(ms / whole)} at once`);

/** How long it took, then where the time went. Of one kind alone there is nothing to tell apart. */
export function figuresOf(trace: Pick<TracePage, "steps" | "lasted" | "took" | "usual">): Figure[] {
  const whole = trace.took || trace.lasted;
  const parts = sharesOf(trace.steps).filter(({ kind, ms }) => kind === "queue" || ms > trace.lasted * 0.004).slice(0, 5);
  if (parts.length < 2) return [];
  return [
    { id: "all", label: "Took", ...say.read(say.length(whole)), note: trace.usual ? `usually ${say.length(trace.usual.ms)}` : undefined },
    ...parts.map(({ kind, ms }) => ({ id: kind, label: FAMILY[kind], ...say.read(say.length(ms)), note: kind === "queue" ? undefined : partOf(ms, whole), mark: `var(--k-step-${shadeOf(kind)})` })),
  ];
}

/** Why it broke and what its own error says to do. */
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

/** Round moments people can read, between two times in ms: 0, 20, 40 ms, or 0, 1, 2 min. */
export function ticksOf([from, to]: readonly [number, number], room: number) {
  const least = (to - from) / Math.max(1.6, Math.min(6, room / 92));
  const power = 10 ** Math.floor(Math.log10(least));
  const step = least > 40_000 ? ([1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1440].map((minutes) => minutes * 60_000).find((one) => one >= least * 0.75) ?? least) : ([1, 2, 5, 10].map((one) => one * power).find((one) => one >= least * 0.75) ?? power * 10);
  const ticks: number[] = [];
  for (let at = Math.ceil(from / step) * step; at <= to - (to - from) * 0.06; at += step) ticks.push(at);
  return { step, ticks };
}
/** A moment on the axis: no more digits than its step needs. */
export function tickLabel(at: number, step: number) {
  if (at === 0) return "0";
  if (at >= 60_000) return at % 60_000 ? `${Math.floor(at / 60_000)} min ${Math.round((at % 60_000) / 1000)} s` : `${at / 60_000} min`;
  const [least, unit, ms] = at >= 1000 ? [step >= 1000 ? 1 : step >= 100 ? 10 : step >= 10 ? 100 : 1000, "s", 1000] : [step >= 1 ? 1 : 100, "ms", 1];
  return `${Math.round((at / ms) * least) / least} ${unit}`;
}

/** Where this one stands among the others: how many took how long, and in which column it falls itself. */
export function standing(spread: readonly number[], mine: number, columns = 48) {
  const most = Math.max(mine, ...spread) * 1.06 || 1;
  const bars = Array<number>(columns).fill(0);
  const at = (ms: number) => Math.min(columns - 1, Math.floor((ms / most) * columns));
  for (const ms of spread) bars[at(ms)]!++;
  return { bars, mine: at(mine) };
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
