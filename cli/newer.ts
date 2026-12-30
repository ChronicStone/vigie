/** The words that a Vigie knows since a version. One that is older refuses them, and is told by its name which one it lacks. */
import { type AppJson, type Problem } from "../sdk/json/index.ts";
import { inOrder } from "./versions.ts";

type New = { at: string; word: string; since: string };
function* newIn({ alerts, flows, jobs, entities, logs = {} }: AppJson): Generator<New> {
  const since = "2.4";
  for (const id of Object.keys(logs)) yield { at: `logs/${id}`, word: "defineLogRenderer", since };
  for (const [id, { on, measure, where, ...alert }] of Object.entries(alerts)) {
    const at = `alerts/${id}`;
    for (const word of ["for", "quiet"] as const) if (alert[word]) yield { at, word, since };
    if (on.key.startsWith("metric:")) yield { at, word: "metric()", since };
    if (on.key.startsWith("job:") && typeof measure === "object" && "max" in measure && /^(?:oldest|waiting)$/.test(measure.max)) yield { at, word: "waiting", since };
    if (where && "transition" in where) yield { at, word: "transition", since };
  }
  for (const [id, { steps, ends }] of Object.entries(flows)) {
    if (ends) yield { at: `flows/${id}`, word: "ends", since };
    if (steps.some(({ or }) => or)) yield { at: `flows/${id}`, word: "several events in `on`", since };
  }
  for (const [id, { clock }] of Object.entries(jobs)) if (clock && "monthDay" in clock) yield { at: `jobs/${id}`, word: "monthDay", since };
  for (const [id, { ids }] of Object.entries(entities)) if (ids?.some((one) => typeof one === "object" && one.when)) yield { at: `entities/${id}`, word: "`when` of an id", since };
}

const quoted = (word: string) => (word.includes("`") ? word : `\`${word}\``);
/** What of these definitions that Vigie does not know yet. Before 2.4, one did not say its version with its answers. */
export function needsNewer(app: AppJson, server: string | undefined): Problem[] {
  return [...newIn(app)].filter(({ since }) => (server ? inOrder(server, `${since}.0`) < 0 : true)).map(({ at, word, since }) => ({ at, says: `${quoted(word)} needs Vigie ${since}. This one is ${server ?? "older"}.` }));
}
