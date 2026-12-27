import { useState } from "react";
import type { AlertRule } from "@sdk";
import type { AlertPage } from "@server/api/alerts.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { useScope } from "@web/lib/scope.ts";
import { useWatched } from "./watches.tsx";
import { useMetrics } from "../question/use.ts";
import { aboutOf, askIn, choiceIn, conditionOf, settled } from "./limit.ts";
import { hostOf } from "./rule.ts";
import { useThen } from "./then.tsx";
import { useTrial } from "./trial.ts";

const NONE: readonly string[] = [];
/** Everything the page of an alert is made of, saved or not: what can be asked, what it would have done, and whom it tells. `tell`: another list of names, or none for everyone. */
export function useEditing({ rule, saved, tell }: { rule: AlertRule | undefined; saved?: AlertPage; tell: (notify: string[] | undefined) => void }) {
  const { from, to } = useScope();
  const env = useWatched();
  const around = { env, from, to };
  // One that was found by typing stays, though the list does not have it.
  const [met, setMet] = useState<readonly Metric[]>([]);
  const ask = rule && askIn(rule);
  const { metrics: listed, more } = useMetrics(around, ask ? [ask.from] : NONE);
  const metrics = listed && met.length ? [...new Map([...listed, ...met].map((one) => [one.key, one])).values()] : listed;
  const trial = useTrial(rule, saved);
  const [agents, setAgents] = useState(NONE);
  const tells = useThen({ rule, saved, agents, setAgents, change: tell });
  const choice = rule && metrics ? choiceIn(rule, metrics) : null;
  return { around, metrics, more, trial, tells, agents, choice, onMeet: (metric: Metric) => setMet((now) => [...now, metric]) };
}

/** As it is kept: with the limit the page drew when nobody touched it, and what people read in its message. */
export function finished(rule: AlertRule, line: number | null, choice: ReturnType<typeof choiceIn>, name: string): AlertRule {
  const { condition: _was, ...whole } = settled(rule, line);
  return { ...whole, condition: conditionOf(whole, choice ? aboutOf(choice) : rule.when.source === "address" ? hostOf(rule.when.url) : name) };
}
/** What is missing before it can watch, in a few words. */
export function missing(rule: AlertRule): string | null {
  const { when } = rule;
  if (when.source === "address" && !hostOf(when.url)) return "Write the address, with https://";
  if (when.source === "log-count" && !when.search && !when.level && !Object.keys(when.where).length) return "Write what the lines say";
  if (when.source !== "budget" && when.source !== "late" && !rule.sigma && rule.above === undefined && rule.below === undefined) return "Give it a limit";
  return null;
}
