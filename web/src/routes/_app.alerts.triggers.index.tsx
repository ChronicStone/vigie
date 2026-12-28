import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { Result, SessionRow, TriggerRow, triggersPage } from "@server/api/triggers.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { triggersFn, turnTriggerFn } from "@web/fns/triggers.ts";
import { span } from "@web/lib/format.ts";
import { useAct, useFn } from "@web/lib/api.ts";
import { Block, Button, ButtonLink, columnsOf, Empty, Failed, Hidden, Hole, Line, Lines, Measure, Pad, Pairs, PixelIcon, Sheet, Squares, State, Switch, Table, usePlan, type Columns } from "../kit/index.ts";
import { date, left, when } from "../settings/words.ts";
import { BarTools } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { refused } from "../shell/refused.ts";
import css from "../triggers/triggers.module.css";
import { kindOf, thenOf, WHEN, widthFor } from "../triggers/words.ts";

export const Route = createFileRoute("/_app/alerts/triggers/")({ staticData: { tools: [] }, component: TriggersPage });

type Page = ReturnType<typeof triggersPage>;

function TriggersPage() {
  const asked = useFn(triggersFn, undefined as never, { refetchInterval: 5_000 });
  const { data } = asked;
  const may = data && (data.mayChange.people || data.mayChange.agents);
  const asks = data !== undefined && data.waiting.length > 0;
  const hasAgent = data?.triggers.some(({ limits }) => limits) || data?.agents;
  return (
    <>
      <BarTools>{may && <ButtonLink render={<Go to="/alerts/triggers/new" />}>New trigger</ButtonLink>}</BarTools>
      {asked.error && !data ? <Failed title="Vigie does not answer" onRetry={() => void asked.refetch()} working={asked.isFetching} /> : (
        <Sheet>
          <Triggers rows={data?.triggers} may={data?.mayChange} />
          <Sessions span={asks ? 8 : 12} rows={data?.sessions} total={data?.total ?? 0} hasAct={!hasAgent && Boolean(data?.mayChange.agents)} empty={hasAgent ? <Empty kind="clock">No session yet</Empty> : <Empty kind="agent" action={data?.mayChange.agents ? <ButtonLink render={<Go to="/alerts/triggers/connect" />}>Connect an agent</ButtonLink> : undefined}>No agent yet</Empty>} />
          {asks && <Waiting key={data.waiting[0]!.id} rows={data.waiting} />}
        </Sheet>
      )}
    </>
  );
}

const quiet = (text: string) => <span className={css.quiet} title={text}>{text}</span>;

type Asks = Page["waiting"][number];
/** What agents ask, the oldest first: that one is answered here, each of the others on its page. */
function Waiting({ rows: [one, ...others] }: { rows: Asks[] }) {
  const decide = useAct(decideFn);
  const { id, says, by, about, after, expires } = one!;
  const answer = (yes: boolean) => decide.mutate({ id, yes }, { onError: refused });
  const working = (yes: boolean) => decide.isPending && decide.variables.yes === yes;
  return (
    <Block span={4} kind="person" title="Waiting for you" meta={others.length + 1} first>
      <Measure value={says} />
      <Pairs of="what an agent asks" rows={[by !== null && ["Asked by", by], about && ["Issue", <Go key="issue" to={`/issues/${about.id}`}>{about.title}</Go>], after !== null && after !== "" && ["After", after], ["Left", left(expires)]]} />
      <Pad><span className={css.answers}><Button kind="primary" disabled={decide.isPending} working={working(true)} onClick={() => answer(true)}>Allow</Button><Button disabled={decide.isPending} working={working(false)} onClick={() => answer(false)}>Refuse</Button></span></Pad>
      {others.length > 0 && <Lines label="Then" headed={{ count: others.length }}>{others.map((other, nth) => <Line key={other.id} nth={nth} to={{ to: `/approvals/${other.id}` }} name={other.says} figure={left(other.expires)} />)}</Lines>}
    </Block>
  );
}

function Name({ kind, off, children }: { kind: Parameters<typeof PixelIcon>[0]["kind"]; off?: boolean; children: string }) {
  return <span className={css.name} data-off={off || undefined}><PixelIcon kind={kind} size={12.6} plain={off} /><span title={children}>{children}</span></span>;
}

const row = columnsOf<TriggerRow>();
const mayTurn = ({ from, limits }: TriggerRow, may: Page["mayChange"]) => (from === "app" || from === "usual") && (limits ? may.agents : may.people);
const HELD_IN = { alert: "In alert", code: "In code" } as const;
/** Who it tells: an agent that starts, everyone, or the channels it names. */
const GROUPS = ["Agents", "Everyone", "Channels"] as const;
const groupOf = ({ limits, tells }: TriggerRow) => GROUPS[limits ? 0 : tells ? 2 : 1];
/** A square for each day it did something. An agent that starts does not always find a fix. */
const DID = { fix: "good", done: "held", bad: "bad" } as const;
function Days({ of, isAgent }: { of: TriggerRow["days"]; isAgent: boolean }) {
  const on = (what: NonNullable<TriggerRow["days"][number]>) => of.filter((day) => day === what).length;
  return <Squares of={of.map((day) => (day ? DID[day] : "off"))} says={isAgent ? `A fix on ${on("fix")} of 30 days, a session without one on ${on("done")}, refused on ${on("bad")}` : `Told on ${on("fix")} of 30 days`} />;
}
const DAY = 86_400_000;

function Triggers({ rows, may }: { rows: TriggerRow[] | undefined; may: Page["mayChange"] | undefined }) {
  const go = useGo();
  const turn = useAct(turnTriggerFn);
  const inGroups = useMemo(() => rows?.toSorted((a, b) => GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b))), [rows]);
  const columns = useMemo<Columns<TriggerRow>>(() => [
    row.accessor("name", { header: "Name", cell: ({ row: { original } }) => <Name kind={kindOf(original.when)} off={!original.on}>{original.name}</Name>, meta: { width: `minmax(170px, ${widthFor((rows ?? []).map(({ name }) => name), 218, 480, 23)}px)`, phone: "minmax(0, 1fr)" } }),
    row.accessor(({ when }) => WHEN[when], { id: "when", header: "When", cell: ({ getValue }) => quiet(getValue()), meta: { width: "minmax(108px, 120px)", phone: false } }),
    row.accessor("says", { header: "Only", cell: ({ getValue }) => quiet(getValue()), meta: { width: `minmax(140px, ${widthFor((rows ?? []).map(({ says }) => says), 200, 340)}px)`, phone: false } }),
    row.accessor((one) => thenOf(one.tells), { id: "then", header: "Then", cell: ({ getValue }) => quiet(getValue()), meta: { width: `minmax(108px, ${widthFor((rows ?? []).map(({ tells }) => thenOf(tells)), 150, 260)}px)`, phone: false } }),
    row.accessor((one) => one.days.filter(Boolean).length, { id: "days", header: `${date(Date.now() - 30 * DAY)} to today`, cell: ({ row: { original } }) => <Days of={original.days} isAgent={original.limits !== null} />, meta: { width: "minmax(329px, 1fr)", phone: false } }),
    row.accessor((one) => (one.on ? 1 : 0), { id: "on", header: "On", cell: ({ row: { original } }) => {
      if (original.from === "alert" || original.from === "code") return quiet(HELD_IN[original.from]);
      const held = turn.isPending && turn.variables?.id === original.id;
      return <span className={css.switch} onClick={(event) => event.stopPropagation()}><Switch on={held ? turn.variables!.on : original.on} disabled={!may || !mayTurn(original, may)} onChange={(on) => turn.mutate({ id: original.id, on }, { onError: refused })}><Hidden>{original.name}</Hidden></Switch></span>;
    }, meta: { width: "84px", align: "end", phone: "84px" } }),
  ], [rows, turn, may]);
  return (
    <Block span={12} kind="steps" title="Triggers" meta={rows?.length} actions={rows?.some(({ limits }) => limits) && <span className={css.did}><Squares of={["good"]} says="Told, or fixed" isSaid /><Squares of={["held"]} says="No fix" isSaid /></span>}>
      <Table fit first={2} label="Triggers" columns={columns} rows={inGroups} group={groupOf} rowId={({ id }) => id} onOpen={(id) => go(`/alerts/triggers/${encodeURIComponent(id)}`)} empty="" />
    </Block>
  );
}

const session = columnsOf<SessionRow>();
const MOST = 40;
const pageOf = ({ about: { kind, id } }: SessionRow) => (kind === "issue" ? `/issues/${id}` : `/alerts/${encodeURIComponent(id)}`);

/** What is under way is new, and what came out of it stands. */
const toneOf = ({ word, bad }: Result) => (bad ? "bad" : word === "Working" ? "new" : word === "Fix ready" || word === "Fixed" ? "good" : word === "Needs you" ? "warn" : "quiet");
function Outcome({ of }: { of: Result }) {
  const { word, pull, url, release } = of;
  return (
    <span className={css.result} onClick={(event) => (event.target as HTMLElement).closest("a") && event.stopPropagation()}>
      <State tone={toneOf(of)}>{word}</State>
      {release ? <Go to={`/services/releases/${encodeURIComponent(release)}`}>{shortRelease(release)}</Go> : pull && <a href={url} target="_blank" rel="noreferrer">{`#${pull}`}</a>}
    </span>
  );
}

function Sessions({ span: wide, rows, total, empty, hasAct }: { span: 8 | 12; rows: SessionRow[] | undefined; total: number; empty: React.ReactNode; /** There is something to do about it when empty. */ hasAct: boolean }) {
  const go = useGo();
  const [most, setMost] = useState(MOST);
  const columns = useMemo<Columns<SessionRow>>(() => {
    const widest = widthFor((rows ?? []).map(({ about }) => about.title), 338, 560);
    return [
      session.accessor((one) => one.about.title, { id: "issue", header: "Issue", cell: ({ getValue }) => <span title={getValue()}>{getValue()}</span>, meta: { width: `minmax(200px, ${widest}px)`, phone: "minmax(0, 1fr)" } }),
      session.accessor((one) => one.result.word, { id: "result", header: "Result", cell: ({ row: { original } }) => <Outcome of={original.result} />, meta: { width: "minmax(180px, 300px)", phone: "136px" } }),
      session.accessor((one) => one.trigger ?? "By hand", { id: "trigger", header: "Trigger", cell: ({ getValue }) => quiet(getValue()), meta: { width: "minmax(130px, 220px)", phone: false } }),
      session.accessor("took", { header: "Took", cell: ({ getValue }) => quiet(getValue() === null ? "" : span(Math.max(60_000, getValue()))), meta: { width: "minmax(84px, 120px)", phone: false } }),
      session.accessor("at", { header: "Started", cell: ({ getValue }) => quiet(when(getValue())), meta: { width: "minmax(84px, 1fr)", align: "end", phone: false } }),
    ];
  }, [rows]);
  const { some, acts } = usePlan("sessions", rows && { some: rows.length > 0, acts: !rows.length && hasAct }, { some: false, acts: true });
  // None last time: it waits on the room of its few words, not of a list.
  const awaited = !rows && !some;
  const more = Math.min(rows?.length ?? 0, most + MOST) - most;
  return (
    <Block span={wide} kind="agent" title="Sessions" meta={rows ? total : undefined} footer={more > 0 ? <Button onClick={() => setMost(most + MOST)}>{`${more} more`}</Button> : undefined} ruled>
      <Table fit label="Sessions" columns={columns} rows={awaited ? [] : rows} most={most} rowId={({ id }) => id} onOpen={rows?.length ? (id) => { const one = rows.find((each) => each.id === id); if (one) go(pageOf(one)); } : undefined} empty={awaited ? <Empty kind="clock" action={acts && <Hole w={128} as="control" />}>{"\u00a0"}</Empty> : empty} />
    </Block>
  );
}
