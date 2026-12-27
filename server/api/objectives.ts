import type { AlertRule } from "../../sdk/v1.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { forEveryone } from "../access/asking.ts";
import { nowReading } from "../access/reading.ts";
import { registry } from "../extensions/index.ts";
import { HttpError } from "../lib/http-error.ts";
import { readable } from "../state/readable.ts";
import { projectHere } from "./place.ts";
import { rules, slos } from "./reliability.ts";

const DAY = 86_400_000;

type Common = { /** `budget:api-available` or `rule:deliver-once`. */ id: string; name: string; /** The share that went well, in percent. null: nothing to measure. */ now: number | null };
/** A share to keep over a month. What may still fail is its budget. */
export type Budget = Common & { sort: "budget"; goal: number; /** What is left of what may fail, in percent of it. Under 0, it is over. */ left: number; /** At the speed of the last hour, in days. */ out: number | null; /** How many times too fast it goes. */ speed: number; counted: number; /** The share that failed on each of the last days. */ days: (number | null)[] };
/** What must never happen in a request or a run: more than 20 queries, two calls to a carrier. */
export type Rule = Common & { sort: "rule"; checked: number; broken: number; /** How many the one that has the most made, and how many it may. */ most: number; atMost: number; noun: string; of: "request" | "run"; watches: { route: string; method: string } | { kind: string } | null; /** Written in the app or by an agent, not in code. */ added: boolean; last: { trace: string; at: number; n: number }[] };
export type Objective = Budget | Rule;

const kept = new Map<string, { at: number; value: ReturnType<typeof rules> }>();
/** A day of rules is read from every span: once a minute at most, as the objectives are. */
function rulesOfDay(env: string, now: number) {
  const what = nowReading();
  if (what === "nothing" || (typeof what === "object" && what.environments && !what.environments.has(env))) return Promise.resolve([]);
  // Written or deleted a moment ago, it is another list.
  const written = readable().query<{ ids: string | null }, []>("SELECT group_concat(id) AS ids FROM production_rules").get()?.ids;
  const key = `${typeof what === "string" ? what : what.project.id}:${env}:${written}`;
  const known = kept.get(key);
  if (known && now - known.at < 60_000 && now >= known.at) return known.value;
  const value = forEveryone(() => rules({ env: env as "PRD", from: now - DAY, to: now }));
  kept.set(key, { at: now, value });
  value.catch(() => kept.delete(key));
  return value;
}
/** What the first way of writing definitions keeps, and that no alert watches: shares over a month, and rules. Nobody is told when one breaks. */
export async function unwatched({ env }: { env: string }, now = Date.now()): Promise<Objective[]> {
  const watching = readable().query<{ rule: string }, []>("SELECT rule FROM alerts").all().map(({ rule }) => (JSON.parse(rule) as AlertRule).when);
  const has = (what: (when: AlertRule["when"]) => boolean) => watching.some((when) => when && what(when));
  const [budgets, held] = await Promise.all([slos({ env }), rulesOfDay(env, now)]);
  // What the code declares is of the first project. Another one that never did any of it has nothing to keep.
  const first = (projectHere() ?? DEFAULT_PROJECT) === DEFAULT_PROJECT;
  const declared = new Set([...(registry.catalog.slos ?? []).map(({ id }) => `budget:${id}`), ...(registry.catalog.rules ?? []).map(({ id }) => `rule:${id}`)]);
  const all: Objective[] = [
    ...budgets.filter(({ id }) => !has((when) => when.source === "slo-burn" && when.slo === id)).map((one): Budget => ({
      sort: "budget", id: `budget:${one.id}`, name: one.name, goal: one.objective, left: one.left, speed: one.burn, out: one.daysLeft, counted: one.total,
      now: one.total ? one.attained : null, days: one.daily.map((good) => (good === null ? null : Math.max(0, 100 - good))),
    })),
    ...held.filter(({ id }) => !has((when) => when.source === "rule-violation" && when.rule === id)).map((one): Rule => ({
      sort: "rule", id: `rule:${one.id}`, name: one.name, checked: one.checked, broken: one.violated, most: one.most, atMost: one.atMost, noun: one.noun, last: one.recent, of: one.entry.taskKind ? "run" : "request",
      now: one.checked ? (1 - one.violated / one.checked) * 100 : null,
      watches: one.entry.taskKind ? { kind: one.entry.taskKind } : one.entry.route ? { route: one.entry.route, method: one.entry.method ?? "" } : null,
      added: !declared.has(`rule:${one.id}`),
    })),
  ];
  return all.filter(({ id, now: measured }) => first || measured !== null || !declared.has(id));
}
export async function objectivePage({ env, id }: { env: string; id: string }): Promise<Objective> {
  const one = (await unwatched({ env })).find((each) => each.id === id);
  if (!one) throw new HttpError(404, "It is gone, or an alert watches it now.");
  return one;
}
