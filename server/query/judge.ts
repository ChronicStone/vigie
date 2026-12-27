import { type AskJson, type ConditionJson, type Cost, type Data, type Failed, type Groups, type Labels, type NoData, type One, type Value } from "../../sdk/json/index.ts";
import { answer } from "./answer.ts";
import { type Bounds } from "./bounds.ts";
import { milliseconds } from "./time.ts";

/** A limit that needs nothing but the answer. "unusual" also needs the past weeks. */
type Limit = Exclude<ConditionJson, { unusual: unknown }>;
export type Verdict = { by: Labels; value: Value; is: "firing" | "fine" | /** Not enough to say. It is neither good nor bad news. */ "unmeasured" };
/** A question that failed, or that heard nothing, has no verdict: whoever watches must say what they do then. */
export type Judged = { state: "judged"; verdicts: Verdict[]; cost: Cost } | NoData | Failed;

/** What a monitor says at one moment, group by group. */
export async function watch(monitor: { watch: AskJson; when: Limit }, bounds: Omit<Bounds, "time">, now: number): Promise<Judged> {
  const { when } = monitor;
  const from = now - milliseconds("over" in when ? when.over : when.within);
  const { over: _, last: __, ...ask } = monitor.watch;
  const answered = await answer(ask, { ...bounds, time: { from, to: now, now } });
  if (answered.state !== "measured") return answered;
  return { state: "judged", verdicts: measuredGroups(answered.data).map((group) => ({ by: group.by, value: group.value, is: judge(group, when) })), cost: answered.cost };
}

function judge({ value, of }: { value: Value; of: number }, when: Limit): Verdict["is"] {
  if (value === null || ("atLeast" in when && when.atLeast !== undefined && of < when.atLeast)) return "unmeasured";
  const beyond = "above" in when ? value > when.above : value < ("below" in when ? when.below : when.keep);
  return beyond ? "firing" : "fine";
}

/** Without `over`, a measure answers with one number or with groups. */
const measuredGroups = (data: Data): Groups["groups"] => (data.shape === "groups" ? data.groups : [{ by: {}, value: (data as One).value, of: (data as One).of }]);
