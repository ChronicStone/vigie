import type { Shared } from "@server/api/snapshot-pages.ts";
import { Block, Chart, Feed, Figures, Hole, ObjectHeader, Split, toCome, usePlan } from "../kit/index.ts";
import { Cause, Common, Customers, Moments, type Of as IssueOf, Place } from "./blocks.tsx";
import { factsOf, stateOf } from "./facts.tsx";
import { metaOf, TOLD, Told, toldOf } from "./occurrence.tsx";
import { FIRST, planOf } from "./plan.ts";

const ERRORS = { title: "Errors", kind: "bars", height: 170 } as const;
/** The page of an issue as it was: what it says, without what can be done. Without its content it waits. */
export function StillIssue({ content: { issue, occurrence } = {} }: { content?: Partial<Extract<Shared, { kind: "issue" }>["content"]> }) {
  const figures = issue && factsOf(issue);
  const state = issue && stateOf(issue);
  const plan = usePlan("shared issue page", issue && figures && { ...planOf(issue, { tag: Boolean(state), figures: toCome(figures) }), told: occurrence ? toldOf(occurrence) : null, kind: issue.kind }, { ...FIRST, told: TOLD, kind: "queue" as const });
  const of: IssueOf = issue ? { issue } : { plan };
  const kind = issue?.kind ?? plan.kind;
  return (
    <>
      <ObjectHeader kind={kind} tone={issue?.state ? "bad" : undefined} name={issue?.title} tag={issue ? state : plan.tag && <Hole w={56} as="tag" />} facts={<Figures label="How much" {...(figures ? { figures } : { waiting: true, figures: plan.figures })} />}>{issue ? issue.work : <Hole w={160} />}</ObjectHeader>
      <Split label="Around this issue" rail={<><Common {...of} /><Customers {...of} />{issue ? issue.timeline.length > 0 && <Block kind="clock" title="Timeline"><Moments of={issue.timeline.slice(0, 20)} hot={issue.state !== null} /></Block> : <Block kind="clock" title="Timeline"><Feed waiting={plan.moments} /></Block>}</>}>
        <Block kind="issue" title="Errors">{issue ? <Chart {...ERRORS} start={issue.start} step={issue.step} series={[{ id: "errors", label: "Errors", tone: issue.state ? "bad" : 1, values: issue.series.errors }]} /> : <Chart {...ERRORS} waiting series={[{ id: "errors", label: "Errors", tone: 1 }]} />}</Block>
        <Cause {...of} />
        <Place {...of} />
        {(issue ? occurrence && (occurrence.steps.length > 0 || occurrence.before?.length) : plan.told) && <Block kind="run" title={kind === "queue" ? "One run" : "One time"} meta={issue ? issue.latest[0] && metaOf(issue.latest[0]) : <Hole w={148} />}>{issue ? <Told of={occurrence!} at={issue.latest[0]?.at} /> : <Told plan={plan.told!} />}</Block>}
      </Split>
    </>
  );
}
