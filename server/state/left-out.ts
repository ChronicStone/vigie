import { type Arrived, type LeaveOut, leavingWith } from "../lib/left-out.ts";
import { projectSetting, saveProjectSetting } from "./project-settings.ts";

/**
 * The rules of each project about what it does not keep, and how much they left out. The count outlives a restart and a
 * rule that was removed: whoever misses an event can always see that it was let go, and how many were.
 */
const RULES = "leave-out";
const COUNTS = "leave-out.counts";
export type LeftOut = { n: number; since: number; last: number };

const ready = new Map<string, ReturnType<typeof leavingWith> | null>();
const counted = new Map<string, Map<string, LeftOut>>();
const changed = new Set<string>();

const read = <T>(project: string, name: string, nothing: T): T => {
  try {
    return JSON.parse(projectSetting(project, name) ?? "") as T;
  } catch {
    // Unlike masking, a rule that cannot be read costs nothing but room: everything is kept.
    return nothing;
  }
};
export const leaveOutRules = (project: string) => read<LeaveOut[]>(project, RULES, []);
export function saveLeaveOut(project: string, rules: readonly LeaveOut[]) {
  saveProjectSetting(project, RULES, JSON.stringify(rules));
  ready.delete(project);
}

/** Whether a rule thins out the calls of a route: with fewer of them stored, it did not go quiet. */
export function thinsRoute(project: string, method: string, route: string) {
  const leaves = leavingWith(leaveOutRules(project).map((rule) => ({ ...rule, keep: 0 })));
  return leaves({ LogAttributes: { method, "route.pattern": route } }) !== null;
}

function countsOf(project: string) {
  let counts = counted.get(project);
  if (!counts) counted.set(project, (counts = new Map(Object.entries(read<Record<string, LeftOut>>(project, COUNTS, {})))));
  return counts;
}
export const leftOutCounts = (project: string): Record<string, LeftOut> => Object.fromEntries(countsOf(project));

/** Those that stay. The others are counted, each under its rule. */
export function staying<T extends Arrived>(project: string, rows: T[], now = Date.now()): T[] {
  if (!ready.has(project)) {
    const rules = leaveOutRules(project);
    ready.set(project, rules.length ? leavingWith(rules) : null);
  }
  const leaves = ready.get(project);
  if (!leaves || !rows.length) return rows;
  const counts = countsOf(project);
  return rows.filter((row) => {
    const rule = leaves(row);
    if (!rule) return true;
    const count = counts.get(rule) ?? { n: 0, since: now, last: now };
    counts.set(rule, { n: count.n + 1, since: count.since, last: now });
    changed.add(project);
    return false;
  });
}

/** Written now and then, and when Vigie stops: a write for every event would be slower than keeping it. */
export function writeLeftOut() {
  for (const project of changed) {
    saveProjectSetting(project, COUNTS, JSON.stringify(leftOutCounts(project)));
    changed.delete(project);
  }
}
/** As after a restart. */
export function forgetLeftOut() {
  ready.clear();
  counted.clear();
  changed.clear();
}
