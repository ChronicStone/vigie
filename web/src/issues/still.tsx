import type { Shared } from "@server/api/snapshot-pages.ts";
import { useNow } from "@web/lib/clock.ts";
import { Block, Feed, Figures, Hole, ObjectHeader, Parts, Sheet, toCome, usePlan } from "../kit/index.ts";
import { Common, Moments, type Of as IssueOf, Place } from "./blocks.tsx";
import { factsOf, stateOf } from "./facts.tsx";
import { metaOf, Told, toldOf } from "./occurrence.tsx";
import { ErrorsOver } from "./over-time.tsx";
import { FIRST, planOf } from "./plan.ts";

/** The page of an issue as it was: what it says, without what can be done. Without its content it waits. */
export function StillIssue({ content: { issue, occurrence } = {}, period }: { content?: Partial<Extract<Shared, { kind: "issue" }>["content"]>; period: readonly [from: number, to: number] }) {
  // Since when and until when are on its timeline.
  const now = useNow();
  const figures = issue && factsOf({ ...issue, seen: undefined });
  const moments = issue && [...(issue.seen && issue.seen.last > issue.seen.first ? [{ at: issue.seen.last, kind: "error" as const, says: "Last error" }] : []), ...issue.timeline].toSorted((a, b) => b.at - a.at);
  const state = issue && stateOf(issue, now);
  const plan = usePlan("shared issue page", issue && figures && { ...planOf(issue, { tag: Boolean(state), figures: toCome(figures), session: null }), told: occurrence ? toldOf(occurrence) : null, kind: issue.kind }, AT_FIRST);
  const of: IssueOf = issue ? { issue } : { plan };
  const kind = issue?.kind ?? plan.kind;
  return (
    <>
      <ObjectHeader kind={kind} tone={issue?.state ? "bad" : undefined} name={issue?.title} tag={issue ? state : plan.tag && <Hole w={56} as="tag" />} facts={<Figures label="How much" {...(figures ? { figures } : { waiting: true, figures: plan.figures })} />} />
      <Sheet>
        <Parts span={8}>
          {/* A copy made before its hours were kept has what was drawn. */}
          <ErrorsOver issue={issue && { ...issue, hours: issue.hours ?? issue.series.errors.map((n, i) => ({ t: issue.start + i * issue.step, n })) }} period={period} height={200} />
          <Place {...of} />
          {(issue ? occurrence && (occurrence.steps.length > 0 || occurrence.before?.length) : plan.told) && <Block kind="run" title={kind === "queue" ? "One run" : "One time"} meta={issue ? issue.latest[0] && metaOf(issue.latest[0]) : <Hole w={148} />}>{issue ? <Told of={occurrence!} at={issue.latest[0]?.at} /> : <Told plan={plan.told!} />}</Block>}
        </Parts>
        <Parts span={4}>
          <Common {...of} />
          {issue ? moments!.length > 0 && <Block kind="clock" title="Timeline"><Moments of={moments!.slice(0, 20)} hot={issue.state !== null} /></Block> : plan.moments > 0 && <Block kind="clock" title="Timeline"><Feed waiting={plan.moments} /></Block>}
        </Parts>
      </Sheet>
    </>
  );
}
/** Most open one copy, once: only what every copy has waits, and the rest comes after it without moving it. */
const AT_FIRST = { ...FIRST, figures: FIRST.figures.filter(({ id }) => id !== "first" && id !== "last"), cause: [], place: { source: false, lines: 0, frames: 0 }, common: 0, moments: 0, told: null as ReturnType<typeof toldOf> | null, kind: "queue" as const };
