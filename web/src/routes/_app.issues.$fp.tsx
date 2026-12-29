import { shortRelease } from "../../../server/lib/short-release.ts";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import type { IssueMakeup } from "@server/api/grouping.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { homeNeedsFn } from "@web/fns/home.ts";
import { issueMakeupFn, issuePageFn } from "@web/fns/issues.ts";
import { sessionsFn } from "@web/fns/triggers.ts";
import { useAddress } from "@web/lib/address.ts";
import { errorStatus, useFn } from "@web/lib/api.ts";
import { monthTo } from "@web/lib/attempts.ts";
import { useNow } from "@web/lib/clock.ts";
import { at, count, times, upperFirst } from "@web/lib/say.ts";
import { Go } from "@web/lib/go.tsx";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { type Asked, HandOver, MoreActs, NextStep, useIssueActs } from "../issues/act.tsx";
import { Asks, Changes, Session, sessionPlanOf, SessionToCome } from "../issues/agent.tsx";
import { Common, Customers, History, type Of, Place, Releases, releasesOf } from "../issues/blocks.tsx";
import { factsOf, type Held, isActive, stateOf } from "../issues/facts.tsx";
import { Handling } from "../issues/handling.tsx";
import { Before, useTold } from "../issues/occurrence.tsx";
import { Occurrences, Record } from "../issues/occurrences.tsx";
import { ErrorsOver } from "../issues/over-time.tsx";
import { calledInList, FIRST, planOf } from "../issues/plan.ts";
import { Group } from "../issues/group.tsx";
import { PRIORITIES } from "../issues/priority.tsx";
import { Answer, Avatar, Block, ButtonLink, Chart, ChartGroup, Empty, Figures, Hole, Measure, ObjectHeader, Parts, Sheet, Split, Tabs, Tag, toCome, usePlanOf } from "../kit/index.ts";
import { Team } from "../shell/team.tsx";
import { useWide } from "../kit/media.ts";
import { useScreen } from "../kit/slot.tsx";
import { ShareButton } from "../sharing/share.tsx";
import { BarTools, PageName } from "../shell/bar.tsx";
import css from "../issues/issues.module.css";

const search = z.object({
  tab: z.enum(["occurrences", "activity", "record"]).optional().catch(undefined),
  /** The occurrence that is read. Left out, the last one. */
  one: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/issues/$fp")({ validateSearch: search, staticData: { tools: ["live"] }, component: IssueFile });

/** An issue is read over a month: one of last week is no less open today. */
const DAYS = "30 days";
const LATELY = 6 * 3_600_000;

/** All that is known of it is asked at once, so that the page comes in one piece. */
function IssueFile() {
  const { fp } = Route.useParams();
  const { params } = useScope();
  const now = useNow();
  const month = { ...params, ...monthTo(now), fp };
  const asked = useFn(issuePageFn, month);
  const makeup = useFn(issueMakeupFn, month);
  const told = useFn(sessionsFn, { issue: fp }, { refetchInterval: 5_000 });
  const issue = told.data || told.error ? asked.data : undefined;
  const mayHold = issue?.kind === "queue" && issue.view === "open";
  const needs = useFn(homeNeedsFn, { ...params, from: now - LATELY, to: now }, { enabled: mayHold });
  const need = needs.data?.needs.find(({ about, title, value }) => about === "queue" && title === issue?.work && value);
  const held = need && { n: need.value!, says: upperFirst(need.label ?? "waiting"), to: { to: need.to } };
  // It is asked once the issue is here, so it comes after the others: its place waits for it, if there was one the last time.
  const called = usePlanOf<string | null>("issue holds", fp, !issue ? undefined : !mayHold ? null : needs.data && (held?.says ?? null));
  const file = <File key={fp} fp={fp} issue={issue} makeup={makeup.data} told={told.data} held={held ?? (mayHold && needs.isPending && called ? called : undefined)} isCounted={!mayHold || !needs.isPending} isGrouped={!makeup.isPending} />;
  if (asked.error && errorStatus(asked.error) === 404) return <><PageName>{fp}</PageName><Empty action={<ButtonLink render={<Go to="/issues" />}>All issues</ButtonLink>}>This issue does not exist here</Empty></>;
  return <Answer of={{ ...asked, data: issue }} waiting={file}>{() => file}</Answer>;
}

type Told = Awaited<ReturnType<typeof sessionsFn>>;
function File({ fp, issue, makeup, held, isCounted, isGrouped, told: { session, asks: questions } = NOBODY }: { fp: string; issue: IssuePage | undefined; makeup: IssueMakeup | undefined; held: Held | string | undefined; told: Told | undefined; /** Whether something waits behind it is known. */ isCounted: boolean; /** So is what its errors say. */ isGrouped: boolean }) {
  const { at: { tab = "overview", one }, step, set } = useAddress(Route);
  const [asks, setAsks] = useState<Asked | null>(null);
  const [isOver, setOver] = useState(false);
  const acts = useIssueActs(issue);
  const now = useNow();
  const figures = issue && factsOf(issue, held);
  const state = issue && stateOf(issue, now);
  const known = usePlanOf("issue", fp, issue && figures && planOf(issue, { tag: Boolean(state ?? issue.priority), figures: toCome(figures), session: session && sessionPlanOf(session, questions.filter((each) => each.session?.id === session.id).length) }));
  const plan = known ?? FIRST;
  // It never stood here: what is sure is drawn, and what would push something is drawn once it is known.
  const [isNew] = useState(known === undefined);
  const client = useQueryClient();
  const [called] = useState(() => calledInList(client, fp));
  const isWide = useWide();
  const isMeasured = !isNew || Boolean(issue && isCounted);
  const last = issue?.latest[0];
  const occurrence = useTold(fp, isNew && tab === "overview" ? last : undefined).asked;
  // Once drawn it stays: the next error is another occurrence, and asks again.
  const [isWhole, setWhole] = useState(!isNew);
  if (!isWhole && isMeasured && isGrouped && (!last || !occurrence.isPending)) setWhole(true);
  // With no room for two columns, its figures and its tabs stand under a name of one line or of three.
  const isUnder = !isMeasured && !isWide;
  const of: Of = issue ? { issue } : { plan };
  const mayChange = issue?.mayChange ?? true;
  const pick = (key: string) => { (one ? set : step)({ one: key }); setOver(true); };
  /** Its fix waits for someone, and the issue is still there. */
  const review = issue?.view === "open" && session?.result.url && session.result.pull ? { url: session.result.url, pull: session.result.pull } : null;
  const facts = <Figures label="How much" {...(figures && isMeasured ? { figures } : { waiting: true, figures: plan.figures })} />;
  const tabs = <Tabs label="Of this issue" waiting={!issue} tabs={[{ value: "overview", label: "Overview" }, { value: "occurrences", label: "Occurrences", count: issue?.errors }, { value: "activity", label: "Activity" }, { value: "record", label: "JSON" }]} value={tab} onChange={(next) => step({ tab: next === "overview" ? undefined : next, one: next === "occurrences" || next === "record" ? one : undefined })} />;
  return (
    <>
      {issue && <><PageName kind="issue">{issue.fp}</PageName><BarTools><ShareButton page={{ kind: "issue", fp: issue.fp }} what="this issue" /></BarTools></>}
      <ObjectHeader
        kind="issue"
        tone={issue && (issue.state || isActive(issue, now)) ? "bad" : undefined}
        name={issue?.title ?? called}
        tag={issue ? <>{state}{issue.priority && <Tag tone="quiet">{`${PRIORITIES[issue.priority]} priority`}</Tag>}<Team error={issue.name} job={issue.work} route={issue.work.split(" ")} /></> : plan.tag && <Hole w={56} as="tag" />}
        owner={issue ? issue.assignee && <><Avatar name={issue.assignee} />{issue.assignee}</> : plan.owner && <Hole w={96} />}
        menu={issue ? mayChange && <MoreActs issue={issue} acts={acts} makeup={makeup} asks={asks} setAsks={setAsks} /> : "waits"}
        actions={issue ? <>{review ? null : <HandOver issue={issue} acts={acts} />}{mayChange && <NextStep issue={issue} acts={acts} kind={review ? "secondary" : "primary"} />}{review && <ButtonLink kind="primary" render={<a href={review.url} target="_blank" rel="noreferrer" />}>{`Review PR #${review.pull}`}</ButtonLink>}</> : <><Hole w={146} as="control" /><Hole w={78} as="control" /></>}
        facts={isUnder ? <div className={css.guessed}>{facts}{tabs}</div> : facts}
        tabs={!isUnder && tabs}
      />
      {!isUnder && (
        <>
          {tab === "occurrences" && <Occurrences fp={fp} issue={issue} picked={one} onPick={pick} open={isOver} onClose={() => setOver(false)} />}
          {tab === "record" && <Record fp={fp} issue={issue} picked={one} onPick={pick} />}
          {tab === "activity" && <Split label="Around this issue" rail={<>{issue && session && <Session issue={issue} session={session} asks={[]} />}{isMeasured && <Handling issue={issue} acts={acts} onAsk={setAsks} />}</>}><History {...of} acts={acts} /></Split>}
          {tab === "overview" && <Overview fp={fp} isWhole={isWhole} of={of} makeup={makeup} session={session} asks={questions} />}
        </>
      )}
    </>
  );
}
const NOBODY: Told = { session: null, asks: [], agents: [] };

type Pieces = Record<string, ReactNode>;
/** What stands over the fold ends on one line: where it broke and what led there, beside how often, what the errors share and who is on it. The rest is under it. */
function Overview({ fp, of, isWhole, makeup, session, asks }: { fp: string; of: Of; /** All of it is known. Until then what stands first in each column, which nothing pushes. */ isWhole: boolean; makeup: IssueMakeup | undefined; session: Told["session"]; asks: Told["asks"] }) {
  const { issue, plan } = of;
  const { from, to } = monthTo(useNow());
  const isWide = useWide();
  const isProved = issue ? issue.proof !== null : plan.proof;
  const mine = asks.filter((each) => each.session?.id === session?.id);
  const others = asks.filter((each) => !mine.includes(each));
  const on = issue ? session && <Session issue={issue} session={session} asks={mine} /> : plan.session && <SessionToCome {...plan.session} />;
  const errors = <ErrorsOver issue={issue} period={[from, to]} says={DAYS} fills />;
  const releases = (issue ? releasesOf(issue) : plan.releases) && <Releases {...of} />;
  const common = (issue ? issue.common.length > 0 : plan.common > 0) && <Common {...of} />;
  const customers = (issue ? issue.customers.length > 0 : plan.customers) && <Customers {...of} />;
  const left: Pieces = { asks: others.length > 0 && others.map((each) => <Asks key={each.id} asked={each} />), proof: isProved && (issue ? <Proof issue={issue} proof={issue.proof!} /> : <Proof />), place: <Place key={isProved ? "under its proof" : "first"} {...of} />, occurrence: isWhole && <Before fp={fp} issue={issue} one={issue?.latest[0]} /> };
  const right: Pieces = { ...(isProved ? { releases: isWhole && releases } : { errors: (isWhole || isWide) && errors }), common: isWhole && common, session: isWhole && on };
  const under: Pieces = { agent: session?.fix && <Changes agent={session.agent} fix={session.fix} />, group: <Group fp={fp} makeup={makeup} />, ...(!isProved && { releases }) };
  // What happened to it has a tab of its own, and why it broke stands over the stack. Their names stay, since definitions can say them.
  const { main, beside } = useScreen({ screen: "issue", id: issue?.fp ?? "", name: issue?.name ?? "" }, { links: "place", blocks: { ...left, ...under, cause: null }, rail: { ...right, customers, ...(isProved && { errors }), timeline: null } });
  const [over, next] = [Object.keys(left).length, Object.keys(right).length];
  return (
    <>
      {/* As high as what they say, and the window has no part in it. */}
      <div><Sheet fills><Parts span={7}>{main.slice(0, over)}</Parts><Parts span={5}>{beside.slice(0, next)}</Parts></Sheet></div>
      {isWhole && <Sheet><Parts span={7}>{main.slice(over)}</Parts><Parts span={5}>{beside.slice(next)}</Parts></Sheet>}
    </>
  );
}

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
