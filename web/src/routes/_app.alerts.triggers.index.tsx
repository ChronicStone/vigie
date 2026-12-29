import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { SessionRow, TriggerRow, triggersPage } from "@server/api/triggers.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { triggersFn, turnTriggerFn } from "@web/fns/triggers.ts";
import { useAct, useFn } from "@web/lib/api.ts";
import { useNow } from "@web/lib/clock.ts";
import { Answer, Block, Button, ButtonLink, Cells, columnsOf, Empty, Hidden, Hole, Icon, Ident, Legend, Line, Lines, Measure, MonthDates, Pairs, Parts, PixelIcon, Sheet, State, Switch, Table, usePlan, type Columns } from "../kit/index.ts";
import { left } from "../settings/words.ts";
import { BarNew } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { useNarrow } from "../kit/media.ts";
import { refused } from "../shell/refused.ts";
import { pageOf, quiet, sessionColumns } from "../triggers/sessions.tsx";
import css from "../triggers/triggers.module.css";
import { kindOf, thenOf, WHEN, widthFor } from "../triggers/words.ts";

export const Route = createFileRoute("/_app/alerts/triggers/")({ staticData: { tools: [] }, component: TriggersPage });

type Page = ReturnType<typeof triggersPage>;

function TriggersPage() {
  const asked = useFn(triggersFn, undefined as never, { refetchInterval: 5_000 });
  const narrow = useNarrow();
  const { isAsked } = usePlan("what agents ask", asked.data && { isAsked: asked.data.waiting.length > 0 }, { isAsked: false });
  // How many triggers there are is only known once: until then nothing stands under them, to be pushed down.
  const { isKnown } = usePlan("the triggers", asked.data && { isKnown: true }, { isKnown: false });
  const page = (data?: Page) => {
    const [first, ...others] = data?.waiting ?? [];
    const asks = data ? first && <Waiting key={first.id} one={first} others={others} /> : isAsked && <Waiting others={[]} />;
    return (
      <Sheet fills>
        <Parts span={12}>
          {narrow && asks}
          <Triggers rows={data?.triggers} may={data?.mayChange} />
          {(data || isKnown) && <Sheet>
            <Sessions span={isAsked ? 8 : 12} rows={data?.sessions} total={data?.total ?? 0} hasAgent={Boolean(data && (data.agents || data.triggers.some(({ limits }) => limits)))} mayConnect={Boolean(data?.mayChange.agents)} />
            {!narrow && asks}
          </Sheet>}
        </Parts>
      </Sheet>
    );
  };
  return (
    <>
      {asked.data && (asked.data.mayChange.people || asked.data.mayChange.agents) && <BarNew kind="secondary" to="/alerts/triggers/new">New trigger</BarNew>}
      <Answer of={asked} waiting={page()}>{page}</Answer>
    </>
  );
}

type Asks = Page["waiting"][number];
/** What agents ask, the oldest first: that one is answered here, each of the others on its page. */
function Waiting({ one, others }: { one?: Asks; others: Asks[] }) {
  const decide = useAct(decideFn);
  if (!one) return <Block span={4} kind="person" title="Waiting for you" first ruled footer={<><Hole w={84} as="control" /><Hole w={72} as="control" /></>}><Measure /><Pairs waiting={["Asked by", "After", "Left"]} /></Block>;
  const { id, says, kind, why, by, about, after, expires } = one;
  const answer = (yes: boolean) => decide.mutate({ id, yes }, { onError: refused });
  const working = (yes: boolean) => decide.isPending && decide.variables.yes === yes;
  return (
    <Block span={4} kind="person" title="Waiting for you" actions={<span className={css.did}><b>{others.length + 1}</b></span>} first ruled footer={<><Button kind="primary" disabled={decide.isPending} working={working(true)} onClick={() => answer(true)}>Approve</Button><Button disabled={decide.isPending} working={working(false)} onClick={() => answer(false)}>Refuse</Button></>}>
      <Measure value={says} label={kind ? <Ident>{kind}</Ident> : why} />
      <Pairs of="what an agent asks" rows={[by !== null && ["Asked by", by], about && [after ? "After" : "Issue", <Go key="issue" to={`/issues/${about.id}`}>{after || about.title}</Go>], ["Left", left(expires)]]} />
      {others.length > 0 && <Lines label="Then" headed={{ count: others.length }}>{others.map((other, nth) => <Line key={other.id} nth={nth} to={{ to: `/approvals/${other.id}` }} name={other.kind ? `${other.says}, ${other.kind}` : other.says} figure={left(other.expires)} />)}</Lines>}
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
/** A cell for each day it did something. An agent that starts does not always find a fix. */
const DID = { fix: "on", done: "dim", bad: "bad" } as const;
const SAID = [{ id: "fix", label: "Told, or fixed", as: "database" }, { id: "done", label: "No fix", as: "queue" }] as const;
const DAY = 86_400_000;
function Days({ of, isAgent }: { of: TriggerRow["days"]; isAgent: boolean }) {
  const now = useNow();
  const on = (what: NonNullable<TriggerRow["days"][number]>) => of.filter((day) => day === what).length;
  return <Cells month cells={of.map((day, nth) => ({ at: now - (of.length - 1 - nth) * DAY, is: day ? DID[day] : "off" }))} says={isAgent ? `A fix on ${on("fix")} of 30 days, a session without one on ${on("done")}, refused on ${on("bad")}` : `Told on ${on("fix")} of 30 days`} />;
}

/** Whom it tells, and how many others. In the red, the one it did not reach. */
function Then({ of: { tells, lost, on, agent } }: { of: TriggerRow }) {
  const names = lost ? [lost, ...tells!.filter((name) => name !== lost)] : tells;
  const [first = "Nobody", ...others] = names ?? [agent?.name ?? "Everyone"];
  return <span className={css.then} data-off={!on || undefined} title={lost ? `${lost} was not reached` : thenOf(tells)}>{lost ? <State tone="bad">{first}</State> : <b>{first}</b>}{others.length > 0 && <small>{`+${others.length}`}</small>}</span>;
}

function Triggers({ rows, may }: { rows: TriggerRow[] | undefined; may: Page["mayChange"] | undefined }) {
  const go = useGo();
  const turn = useAct(turnTriggerFn);
  const inGroups = useMemo(() => rows?.toSorted((a, b) => GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b))), [rows]);
  const columns = useMemo<Columns<TriggerRow>>(() => [
    row.accessor("name", { header: "Name", cell: ({ row: { original } }) => <Name kind={kindOf(original.when)} off={!original.on}>{original.name}</Name>, meta: { width: `minmax(170px, ${widthFor((rows ?? []).map(({ name }) => name), 218, 480, 23)}px)`, phone: "minmax(0, 1fr)" } }),
    row.accessor(({ when }) => WHEN[when], { id: "when", header: "When", cell: ({ getValue }) => quiet(getValue()), meta: { width: "minmax(108px, 120px)", phone: false } }),
    row.accessor("says", { header: "Only", cell: ({ row: { original: { says, mono } } }) => (mono ? <Ident>{says}</Ident> : quiet(says)), meta: { width: `minmax(140px, ${widthFor((rows ?? []).map(({ says }) => says), 200, 340)}px)`, phone: false } }),
    row.accessor((one) => thenOf(one.tells), { id: "then", header: "Then", cell: ({ row: { original } }) => <Then of={original} />, meta: { width: `minmax(108px, ${widthFor((rows ?? []).map(({ tells }) => thenOf(tells?.slice(0, 1) ?? null)), 180, 260, 28)}px)`, phone: false } }),
    row.accessor((one) => one.days.filter(Boolean).length, { id: "days", header: () => <MonthDates />, enableSorting: false, cell: ({ row: { original } }) => <Days of={original.days} isAgent={original.limits !== null} />, meta: { width: "minmax(220px, 1fr)", phone: false } }),
    row.accessor((one) => (one.on ? 1 : 0), { id: "on", header: "", enableSorting: false, cell: ({ row: { original } }) => {
      if (original.from === "alert" || original.from === "code") return <span className={css.away} title={HELD_IN[original.from]}><Icon name="chevron" size={12} /></span>;
      const held = turn.isPending && turn.variables?.id === original.id;
      return <span className={css.switch} onClick={(event) => event.stopPropagation()}><Switch on={held ? turn.variables!.on : original.on} disabled={!may || !mayTurn(original, may)} onChange={(on) => turn.mutate({ id: original.id, on }, { onError: refused })}><Hidden>{original.name}</Hidden></Switch></span>;
    }, meta: { width: "84px", align: "end", phone: "84px" } }),
  ], [rows, turn, may]);
  return (
    <Block span={12} kind="steps" title="Triggers" actions={rows && <span className={css.did}>{rows.some(({ limits }) => limits) && <Legend of={SAID} />}<b>{rows.length}</b></span>}>
      <Table fit snug first={2} label="Triggers" columns={columns} rows={inGroups} group={groupOf} rowId={({ id }) => id} onOpen={(id) => go(`/alerts/triggers/${encodeURIComponent(id)}`)} empty="No trigger" />
    </Block>
  );
}

const MOST = 40;
const SESSION = sessionColumns("all");
function Sessions({ span: wide, rows, total, hasAgent, mayConnect }: { span: 8 | 12; rows: SessionRow[] | undefined; total: number; hasAgent: boolean; mayConnect: boolean }) {
  const go = useGo();
  const [most, setMost] = useState(MOST);
  const plan = usePlan("sessions", rows && { none: rows.length === 0, connects: !hasAgent && mayConnect }, { none: false, connects: false });
  const more = Math.min(rows?.length ?? 0, most + MOST) - most;
  const table = (some?: SessionRow[]) => <Table fit label="Sessions" columns={SESSION} rows={some} most={most} rowId={({ id }) => id} onOpen={some && ((id) => go(pageOf(some.find((each) => each.id === id)!)))} empty="" />;
  const connect = plan.connects && (rows ? <ButtonLink render={<Go to="/alerts/triggers/connect" />}>Connect an agent</ButtonLink> : <Hole w={128} as="control" />);
  return (
    <Block span={wide} kind="agent" title="Sessions" actions={rows && <span className={css.did}><b>{total}</b></span>} footer={more > 0 ? <Button onClick={() => setMost(most + MOST)}>{`${more} more`}</Button> : undefined} ruled>
      {plan.none ? <Empty kind={hasAgent ? "clock" : "agent"} action={connect}>{!rows ? "\u00a0" : hasAgent ? "No session yet" : "No agent yet"}</Empty> : table(rows)}
    </Block>
  );
}
