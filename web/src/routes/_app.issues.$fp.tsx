import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { IssueMakeup } from "@server/api/grouping.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { issueMakeupFn, issuePageFn } from "@web/fns/issues.ts";
import { sessionsFn } from "@web/fns/triggers.ts";
import { useAddress } from "@web/lib/address.ts";
import { useFn, useScoped } from "@web/lib/api.ts";
import { at, count, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { type Asked, HandOver, MoreActs, NextStep, useIssueActs } from "../issues/act.tsx";
import { Asks, Fix, Session } from "../issues/agent.tsx";
import { Cause, causeOf, Common, Customers, History, type Of, Place, Releases, Where } from "../issues/blocks.tsx";
import { factsOf, stateOf } from "../issues/facts.tsx";
import { Handling } from "../issues/handling.tsx";
import { Before } from "../issues/occurrence.tsx";
import { Occurrences, Record } from "../issues/occurrences.tsx";
import { OverTime } from "../issues/over-time.tsx";
import { FIRST, planOf } from "../issues/plan.ts";
import { Group } from "../issues/group.tsx";
import { PRIORITIES } from "../issues/priority.tsx";
import { Answer, Avatar, Block, ButtonLink, Chart, ChartGroup, Empty, Figures, Hole, Measure, ObjectHeader, Split, Tabs, Tag, toCome, usePlan } from "../kit/index.ts";
import { Team } from "../shell/team.tsx";
import { Screen } from "../kit/slot.tsx";
import { ShareButton } from "../sharing/share.tsx";
import { BarTools, PageName } from "../shell/bar.tsx";

const search = z.object({
  tab: z.enum(["occurrences", "activity", "record"]).optional().catch(undefined),
  /** The occurrence that is read. Left out, the last one. */
  one: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/issues/$fp")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: IssueFile });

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
function File({ issue, makeup, told: { session, asks: questions } = NOBODY }: { issue: IssuePage | undefined; makeup: IssueMakeup | undefined; told: Told | undefined }) {
  const { at: { tab = "overview", one }, step, set } = useAddress(Route);
  const [asks, setAsks] = useState<Asked | null>(null);
  const [isOver, setOver] = useState(false);
  const acts = useIssueActs(issue);
  const figures = issue && factsOf(issue);
  const state = issue && stateOf(issue);
  const plan = usePlan("issue", issue && figures && planOf(issue, { tag: Boolean(state ?? issue.priority), figures: toCome(figures) }), FIRST);
  const of: Of = issue ? { issue } : { plan };
  const mayChange = issue?.mayChange ?? true;
  const pick = (key: string) => { (one ? set : step)({ one: key }); setOver(true); };
  /** Its fix waits for someone, and the issue is still there. */
  const review = issue?.view === "open" && session?.result.url && session.result.pull ? { url: session.result.url, pull: session.result.pull } : null;
  return (
    <>
      {issue && <><PageName kind="issue">{issue.fp}</PageName><BarTools><ShareButton page={{ kind: "issue", fp: issue.fp }} what="this issue" /></BarTools></>}
      <ObjectHeader
        kind={issue?.kind ?? "issue"}
        tone={issue?.state ? "bad" : undefined}
        name={issue?.title}
        tag={issue ? <>{state}{issue.priority && <Tag tone="quiet">{`${PRIORITIES[issue.priority]} priority`}</Tag>}<Team error={issue.name} job={issue.work} route={issue.work.split(" ")} /></> : plan.tag && <Hole w={56} as="tag" />}
        owner={issue ? issue.assignee && <><Avatar name={issue.assignee} />{issue.assignee}</> : plan.owner && <Hole w={96} />}
        menu={issue ? mayChange && <MoreActs issue={issue} acts={acts} makeup={makeup} asks={asks} setAsks={setAsks} /> : "waits"}
        actions={issue ? <>{review ? null : <HandOver issue={issue} acts={acts} />}{mayChange && <NextStep issue={issue} acts={acts} kind={review ? "secondary" : "primary"} />}{review && <ButtonLink kind="primary" render={<a href={review.url} target="_blank" rel="noreferrer" />}>{`Review #${review.pull}`}</ButtonLink>}</> : <><Hole w={146} as="control" /><Hole w={78} as="control" /></>}
        facts={<Figures label="How much" {...(figures ? { figures } : { waiting: true, figures: plan.figures })} />}
        tabs={<Tabs label="Of this issue" waiting={!issue} tabs={[{ value: "overview", label: "Overview" }, { value: "occurrences", label: "Occurrences", count: issue?.errors }, { value: "activity", label: "Activity" }, { value: "record", label: "JSON" }]} value={tab} onChange={(next) => step({ tab: next === "overview" ? undefined : next, one: next === "occurrences" || next === "record" ? one : undefined })} />}
      >
        {issue ? <Where issue={issue} /> : <Hole w={160} />}
      </ObjectHeader>
      {tab === "occurrences" && <Occurrences issue={issue} picked={one} onPick={pick} open={isOver} onClose={() => setOver(false)} />}
      {tab === "record" && <Record issue={issue} picked={one} onPick={pick} />}
      {tab === "activity" && <Split label="Around this issue" rail={<>{issue && session && <Session issue={issue} session={session} />}<Handling issue={issue} acts={acts} onAsk={setAsks} /></>}><History {...of} acts={acts} /></Split>}
      {tab === "overview" && (
        <Screen
          of={{ screen: "issue", id: issue?.fp ?? "", name: issue?.name ?? "" }}
          label="Around this issue"
          links="cause"
          blocks={{ agent: session?.fix && <Fix agent={session.agent} fix={session.fix} />, asks: questions.length > 0 && questions.map((each) => <Asks key={each.id} asked={each} />), proof: issue ? issue.proof && <Proof issue={issue} proof={issue.proof} /> : plan.proof && <Proof />, cause: (issue ? causeOf(issue).length > 0 : plan.cause.length > 0) && <Cause {...of} />, place: <Place {...of} />, occurrence: <Before issue={issue} one={issue?.latest[0]} />, group: <Group makeup={makeup} /> }}
          // What happened to it has a tab of its own. Its name stays, since definitions can say it.
          rail={{ session: issue && session && <Session issue={issue} session={session} />, errors: <OverTime issue={issue} />, releases: <Releases {...of} />, common: <Common {...of} />, customers: <Customers {...of} />, timeline: null }}
        />
      )}
    </>
  );
}
const NOBODY: Told = { session: null, asks: [], agents: [] };

/** That it is fixed is not a word but a count: how often it should have failed since, and how often it did. */
function Proof({ issue, proof }: { issue: IssuePage; proof: NonNullable<IssuePage["proof"]> } | { issue?: undefined; proof?: undefined }) {
  const { from, to } = useScope();
  const drawn = { title: "Errors before and after", kind: "bars", height: 150, names: true } as const;
  if (!issue) return <Block kind="issue" title="Proof"><Measure /><ChartGroup period={[from, to]}><Chart waiting {...drawn} series={[{ id: "errors", label: "Errors", tone: 1 }]} /></ChartGroup></Block>;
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
