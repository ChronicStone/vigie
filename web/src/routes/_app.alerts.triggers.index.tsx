import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { Result, SessionRow, TriggerRow, triggersPage } from "@server/api/triggers.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { triggersFn, turnTriggerFn } from "@web/fns/triggers.ts";
import { span } from "@web/lib/format.ts";
import { errorText, useAct, useFn } from "@web/lib/api.ts";
import { Block, Button, ButtonLink, columnsOf, Empty, Failed, Hidden, Hole, PixelIcon, Sheet, Switch, Table, Tag, toast, usePlan, type Columns } from "../kit/index.ts";
import { left, when } from "../settings/words.ts";
import { BarTools } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { Days } from "../triggers/days.tsx";
import css from "../triggers/triggers.module.css";
import { kindOf, thenOf, WHEN, widthFor } from "../triggers/words.ts";

export const Route = createFileRoute("/_app/alerts/triggers/")({ staticData: { tools: [] }, component: TriggersPage });

type Page = ReturnType<typeof triggersPage>;

function TriggersPage() {
  const asked = useFn(triggersFn, undefined as never, { refetchInterval: 5_000 });
  const { data } = asked;
  const may = data && (data.mayChange.people || data.mayChange.agents);
  const hasAgent = data?.triggers.some(({ limits }) => limits) || data?.agents;
  return (
    <>
      <BarTools>{may && <ButtonLink render={<Go to="/alerts/triggers/new" />}>New trigger</ButtonLink>}</BarTools>
      {asked.error && !data ? <Failed title="Vigie does not answer" onRetry={() => void asked.refetch()} working={asked.isFetching} /> : (
        <Sheet>
          {data && data.waiting.length > 0 && <Waiting rows={data.waiting} />}
          <Triggers rows={data?.triggers} may={data?.mayChange} />
          <Sessions rows={data?.sessions} total={data?.total ?? 0} hasAct={!hasAgent && Boolean(data?.mayChange.agents)} empty={hasAgent ? <Empty kind="clock">No session yet</Empty> : <Empty kind="agent" action={data?.mayChange.agents ? <ButtonLink render={<Go to="/alerts/triggers/connect" />}>Connect an agent</ButtonLink> : undefined}>No agent yet</Empty>} />
        </Sheet>
      )}
    </>
  );
}

const quiet = (text: string) => <span className={css.quiet} title={text}>{text}</span>;

type Asks = Page["waiting"][number];
const asks = columnsOf<Asks>();
function Waiting({ rows }: { rows: Asks[] }) {
  const go = useGo();
  const decide = useAct(decideFn);
  const [answering, setAnswering] = useState("");
  const columns = useMemo<Columns<Asks>>(() => {
    const answer = (id: string, yes: boolean) => { setAnswering(`${id} ${yes}`); decide.mutate({ id, yes }, { onError: (error) => toast(errorText(error)) }); };
    return [
      asks.accessor("says", { header: "What", cell: ({ getValue }) => <Name kind="run">{getValue()}</Name>, meta: { width: `minmax(200px, ${widthFor(rows.map(({ says }) => says), 338, 520, 23)}px)`, phone: "minmax(0, 1fr)" } }),
      asks.accessor("after", { header: "After", cell: ({ getValue }) => getValue() && <Tag tone="quiet">{`After ${getValue()}`}</Tag>, meta: { width: "minmax(120px, 300px)", phone: false } }),
      asks.accessor((one) => one.about?.title ?? "", { id: "about", header: "Issue", cell: ({ getValue }) => quiet(getValue()), meta: { width: "minmax(140px, 220px)", phone: false, roomy: false } }),
      asks.accessor("expires", { header: "Left", cell: ({ getValue }) => <span style={{ color: "var(--k-muted)" }}>{`${left(getValue())} left`}</span>, meta: { width: "minmax(92px, 120px)", phone: false } }),
      asks.display({ id: "answer", header: "", cell: ({ row: { original: { id, says } } }) => <span className={css.answers} onClick={(event) => event.stopPropagation()}><Button aria-label={`Refuse: ${says}`} disabled={decide.isPending} working={decide.isPending && answering === `${id} false`} onClick={() => answer(id, false)}>Refuse</Button><Button kind={id === rows[0]!.id ? "primary" : "secondary"} aria-label={`Allow: ${says}`} disabled={decide.isPending} working={decide.isPending && answering === `${id} true`} onClick={() => answer(id, true)}>Allow</Button></span>, meta: { width: "minmax(164px, 1fr)", phone: "168px" } }),
    ];
  }, [rows, decide, answering]);
  return (
    <Block span={12} kind="person" title="Waiting for you" meta={rows.length} first>
      <Table fit bare tall label="Waiting for you" columns={columns} rows={rows} rowId={({ id }) => id} onOpen={(id) => go(`/approvals/${id}`)} empty="" />
    </Block>
  );
}

function Name({ kind, off, children }: { kind: Parameters<typeof PixelIcon>[0]["kind"]; off?: boolean; children: string }) {
  return <span className={css.name} data-off={off || undefined}><PixelIcon kind={kind} size={12.6} plain={off} /><span title={children}>{children}</span></span>;
}

const row = columnsOf<TriggerRow>();
const mayTurn = ({ from, limits }: TriggerRow, may: Page["mayChange"]) => (from === "app" || from === "usual") && (limits ? may.agents : may.people);
const HELD_IN = { alert: "In alert", code: "In code" } as const;

function Triggers({ rows, may }: { rows: TriggerRow[] | undefined; may: Page["mayChange"] | undefined }) {
  const go = useGo();
  const turn = useAct(turnTriggerFn);
  const columns = useMemo<Columns<TriggerRow>>(() => [
    row.accessor("name", { header: "Name", cell: ({ row: { original } }) => <Name kind={kindOf(original.when)} off={!original.on}>{original.name}</Name>, meta: { width: `minmax(170px, ${widthFor((rows ?? []).map(({ name }) => name), 218, 480, 23)}px)`, phone: "minmax(0, 1fr)" } }),
    row.accessor(({ when }) => WHEN[when], { id: "when", header: "When", cell: ({ getValue }) => quiet(getValue()), meta: { width: "minmax(108px, 120px)", phone: false } }),
    row.accessor("says", { header: "Only", cell: ({ getValue }) => quiet(getValue()), meta: { width: `minmax(140px, ${widthFor((rows ?? []).map(({ says }) => says), 200, 340)}px)`, phone: false } }),
    row.accessor((one) => thenOf(one.tells), { id: "then", header: "Then", cell: ({ getValue }) => quiet(getValue()), meta: { width: `minmax(108px, ${widthFor((rows ?? []).map(({ tells }) => thenOf(tells)), 150, 260)}px)`, phone: false } }),
    row.accessor((one) => one.days.filter(Boolean).length, { id: "days", header: "30 days", cell: ({ row: { original } }) => <Days of={original.days} people={!original.limits} />, meta: { width: "minmax(292px, 1fr)", phone: false } }),
    row.accessor((one) => (one.on ? 1 : 0), { id: "on", header: "On", cell: ({ row: { original } }) => {
      if (original.from === "alert" || original.from === "code") return quiet(HELD_IN[original.from]);
      const held = turn.isPending && turn.variables?.id === original.id;
      return <span className={css.switch} onClick={(event) => event.stopPropagation()}><Switch on={held ? turn.variables!.on : original.on} disabled={!may || !mayTurn(original, may)} onChange={(on) => turn.mutate({ id: original.id, on }, { onError: (error) => toast(errorText(error)) })}><Hidden>{original.name}</Hidden></Switch></span>;
    }, meta: { width: "84px", align: "end", phone: "84px" } }),
  ], [rows, turn, may]);
  return (
    <Block span={12} kind="agent" title="Triggers" meta={rows?.length}>
      <Table fit label="Triggers" columns={columns} rows={rows} rowId={({ id }) => id} onOpen={(id) => go(`/alerts/triggers/${encodeURIComponent(id)}`)} empty="" />
    </Block>
  );
}

const session = columnsOf<SessionRow>();
const MOST = 40;
const pageOf = ({ about: { kind, id } }: SessionRow) => (kind === "issue" ? `/issues/${id}` : `/alerts/${encodeURIComponent(id)}`);

function Outcome({ of: { word, bad, pull, url, release } }: { of: Result }) {
  return (
    <span className={css.result} onClick={(event) => (event.target as HTMLElement).closest("a") && event.stopPropagation()}>
      <Tag tone={bad ? "bad" : "quiet"}>{word}</Tag>
      {release ? <Go to={`/services/releases/${encodeURIComponent(release)}`}>{shortRelease(release)}</Go> : pull && <a href={url} target="_blank" rel="noreferrer">{`#${pull}`}</a>}
    </span>
  );
}

function Sessions({ rows, total, empty, hasAct }: { rows: SessionRow[] | undefined; total: number; empty: React.ReactNode; /** There is something to do about it when empty. */ hasAct: boolean }) {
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
  const { some, acts } = usePlan("sessions", rows && { some: rows.length > 0, acts: !rows.length && hasAct }, { some: true, acts: false });
  // None last time: it waits on the room of its few words, not of a list.
  const awaited = !rows && !some;
  const more = Math.min(rows?.length ?? 0, most + MOST) - most;
  return (
    <Block span={12} kind="clock" title="Sessions" meta={rows ? total : undefined} footer={more > 0 ? <Button onClick={() => setMost(most + MOST)}>{`${more} more`}</Button> : undefined} ruled>
      <Table fit label="Sessions" columns={columns} rows={awaited ? [] : rows} most={most} rowId={({ id }) => id} onOpen={rows?.length ? (id) => { const one = rows.find((each) => each.id === id); if (one) go(pageOf(one)); } : undefined} empty={awaited ? <Empty kind="clock" action={acts && <Hole w={128} as="control" />}>{"\u00a0"}</Empty> : empty} />
    </Block>
  );
}
