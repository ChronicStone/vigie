import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import type { IssueMakeup } from "@server/api/grouping.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { issueMakeupFn, issuePageFn } from "@web/fns/issues.ts";
import { sessionsFn } from "@web/fns/triggers.ts";
import { useFn, useScoped } from "@web/lib/api.ts";
import { at, count, times } from "@web/lib/say.ts";
import { HandOver, MoreActs, NextStep, useIssueActs } from "../issues/act.tsx";
import { Asks, Fix, Session } from "../issues/agent.tsx";
import { Cause, causeOf, Common, Customers, History, type Of, Place, Releases, Where } from "../issues/blocks.tsx";
import { figuresOf, stateOf } from "../issues/facts.tsx";
import { Occurrence } from "../issues/occurrence.tsx";
import { FIRST, planOf } from "../issues/plan.ts";
import { Group } from "../issues/group.tsx";
import { PRIORITIES } from "../issues/priority.tsx";
import { Answer, Avatar, Block, ButtonLink, Chart, ChartGroup, Empty, Figures, Hole, Measure, ObjectHeader, Tag, toCome, usePlan } from "../kit/index.ts";
import { Team } from "../shell/team.tsx";
import { Screen } from "../kit/slot.tsx";
import { ShareButton } from "../sharing/share.tsx";
import { BarTools, PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/issues/$fp")({ staticData: { tools: ["period", "live"] }, component: IssueFile });

/** All that is known of it is asked at once, so that the page comes in one piece. */
function IssueFile() {
  const { fp } = Route.useParams();
  const asked = useScoped(issuePageFn, { fp });
  const makeup = useScoped(issueMakeupFn, { fp }).data;
  const told = useFn(sessionsFn, { issue: fp }, { refetchInterval: 5_000 });
  const issue = told.data || told.error ? asked.data : undefined;
  const file = <File key={fp} issue={issue} makeup={makeup} told={told.data} />;
  return <Answer of={{ ...asked, data: issue }} waiting={file}>{() => file}</Answer>;
}

type Told = Awaited<ReturnType<typeof sessionsFn>>;
function File({ issue, makeup, told: { session, asks } = NOBODY }: { issue: IssuePage | undefined; makeup: IssueMakeup | undefined; told: Told | undefined }) {
  const acts = useIssueActs(issue);
  const figures = issue && figuresOf(issue);
  const state = issue && stateOf(issue);
  const plan = usePlan("issue", issue && figures && planOf(issue, { tag: Boolean(state ?? issue.priority), figures: toCome(figures) }), FIRST);
  const of: Of = issue ? { issue } : { plan };
  /** Its fix waits for someone, and the issue is still there. */
  const review = issue?.view === "open" && session?.result.url && session.result.pull ? { url: session.result.url, pull: session.result.pull } : null;
  return (
    <>
      {issue && <><PageName kind="issue">{issue.title}</PageName><BarTools><ShareButton page={{ kind: "issue", fp: issue.fp }} what="this issue" /></BarTools></>}
      <ObjectHeader
        kind={issue?.kind ?? "issue"}
        tone={issue?.state ? "bad" : undefined}
        name={issue?.title}
        tag={issue ? <>{state}{issue.priority && <Tag tone="quiet">{`${PRIORITIES[issue.priority]} priority`}</Tag>}<Team error={issue.name} job={issue.work} route={issue.work.split(" ")} /></> : plan.tag && <Hole w={56} as="tag" />}
        owner={issue ? issue.assignee && <><Avatar name={issue.assignee} />{issue.assignee}</> : plan.owner && <Hole w={96} />}
        menu={issue ? <MoreActs issue={issue} acts={acts} makeup={makeup} /> : "waits"}
        actions={issue ? <>{review ? null : <HandOver issue={issue} acts={acts} />}<NextStep issue={issue} acts={acts} kind={review ? "secondary" : "primary"} />{review && <ButtonLink kind="primary" render={<a href={review.url} target="_blank" rel="noreferrer" />}>{`Review #${review.pull}`}</ButtonLink>}</> : <><Hole w={146} as="control" /><Hole w={78} as="control" /></>}
        facts={<Figures label="How much" {...(figures ? { figures } : { waiting: true, figures: plan.figures })} />}
      >
        {issue ? <Where issue={issue} /> : <Hole w={160} />}
      </ObjectHeader>
      <Screen
        of={{ screen: "issue", id: issue?.fp ?? "", name: issue?.name ?? "" }}
        label="Around this issue"
        links="cause"
        blocks={{ agent: session?.fix && <Fix agent={session.agent} fix={session.fix} />, asks: asks.length > 0 && asks.map((one) => <Asks key={one.id} asked={one} />), proof: issue ? issue.proof && <Proof issue={issue} proof={issue.proof} /> : plan.proof && <Proof />, cause: (issue ? causeOf(issue).length > 0 : plan.cause.length > 0) && <Cause {...of} />, place: <Place {...of} />, occurrence: <Occurrence issue={issue} />, group: <Group makeup={makeup} /> }}
        rail={{ session: issue && session && <Session issue={issue} session={session} />, releases: <Releases {...of} />, common: <Common {...of} />, customers: <Customers {...of} />, timeline: <History {...of} acts={acts} /> }}
      />
    </>
  );
}
const NOBODY: Told = { session: null, asks: [], agents: [] };

/** That it is fixed is not a word but a count: how often it should have failed since, and how often it did. */
function Proof({ issue, proof }: { issue: IssuePage; proof: NonNullable<IssuePage["proof"]> } | { issue?: undefined; proof?: undefined }) {
  const drawn = { title: "Errors before and after", kind: "bars", height: 150, names: true } as const;
  if (!issue) return <Block kind="issue" title="Proof"><Measure /><Chart waiting {...drawn} series={[{ id: "errors", label: "Errors", tone: 1 }]} /></Block>;
  const job = issue.kind === "queue";
  const end = proof.start + proof.step * proof.errorsOverTime.length;
  return (
    <Block kind="issue" tone={proof.state === "came-back" ? "bad" : undefined} title="Proof" meta={proof.release ? `since release ${shortRelease(proof.release)}, ${at(proof.releasedAt!, "full")}` : "no release since"}>
      {proof.runs === 0 ? <Empty>{job ? "No run since" : "No request since"}</Empty> : <>
      <Measure value={count(proof.errors)} label={`${times(proof.errors, "error").replace(/^\S+ /, "")} in ${times(proof.runs, job ? "run" : "request")}`} aside={`${count(proof.expected)} expected at the old rate`} />
      <ChartGroup period={[proof.start, end]} events={[{ at: proof.fixed, label: "Fixed" }, ...(proof.releasedAt ? [{ at: proof.releasedAt, label: shortRelease(proof.release!) }] : [])]}>
        <Chart {...drawn} start={proof.start} step={proof.step} series={[{ id: "errors", label: "Errors", tone: 1, values: proof.errorsOverTime }]} />
      </ChartGroup>
      </>}
    </Block>
  );
}
