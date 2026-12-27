import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { IncidentPage, IncidentRow } from "@server/api/incidents.ts";
import { incidentListFn, incidentPageFn } from "@web/fns/alerts.ts";
import { useAddress } from "@web/lib/address.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import { month } from "@web/lib/say.ts";
import css from "../alerts/alerts.module.css";
import { When } from "../alerts/blocks.tsx";
import { Course, MoreIncident, NoIncident, Timeline, TimelineWait, useIncidentActs, useIncidentPlan } from "../alerts/incident.tsx";
import { useColumns } from "../alerts/room.ts";
import { count, dayOf, lasts, shown } from "../alerts/words.ts";
import { Watches } from "../alerts/watches.tsx";
import { Answer, Avatar, Bar, Block, Button, ButtonLink, Chart, ChartGroup, columnsOf, Empty, Field, Hole, Measure, Named, Note, Segmented, Split, Table, Tag, Unmatched, usePlan, type Columns } from "../kit/index.ts";
import { Go, useGo } from "../shell/go.tsx";
import { useTyped } from "../shell/typed.ts";

const search = z.object({
  q: z.string().optional().catch(undefined),
  view: z.literal("nobody").optional().catch(undefined),
  /** The incident in the rail. */
  at: z.number().int().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/alerts/incidents/")({ validateSearch: search, staticData: { tools: [] }, component: IncidentsPage });

const row = columnsOf<IncidentRow>();
const COLUMNS: Columns<IncidentRow> = [
  row.accessor("name", { header: "Incident", cell: ({ row: { original } }) => <Named kind={original.kind} bad={original.to === null}>{original.name}</Named>, meta: { width: "minmax(190px, 1fr)" } }),
  row.accessor("did", { header: "What was done", cell: (cell) => cell.getValue() || <span className={css.nobody}>Nobody acted</span>, meta: { width: "minmax(150px, 1fr)", phone: false } }),
  row.accessor("who", { header: "Who", cell: (cell) => cell.getValue() && <span title={cell.getValue()} style={{ display: "flex" }}><Avatar name={cell.getValue()} /></span>, meta: { width: "64px", phone: false } }),
  row.accessor("from", { header: "Began", cell: (cell) => <When at={cell.getValue()} />, meta: { width: "132px", phone: "128px" } }),
  row.accessor((one) => (one.to ?? Date.now()) - one.from, { id: "lasted", header: "Lasted", cell: (cell) => lasts(cell.getValue()), meta: { width: "108px", align: "end", phone: false } }),
];

const DAY = 86_400_000;
/** The server gives no more. */
const MOST = 2000;
function groupsAt(now: number) {
  const [today, yesterday] = [dayOf(now), dayOf(now - DAY)];
  return ({ from, to }: IncidentRow) => (to === null ? "Ongoing" : dayOf(from) === today ? "Today" : dayOf(from) === yesterday ? "Yesterday" : now - from < 7 * DAY ? "Last 7 days" : month(from));
}

const SPARED = ["did"];

function IncidentsPage() {
  const { at: { q = "", view, at }, step } = useAddress(Route);
  const columns = useColumns(COLUMNS, SPARED);
  const go = useGo();
  const [text, setText] = useTyped(q);
  const wanted = useDeferredValue(text.trim().toLowerCase());
  const [open, setOpen] = useState(false);
  const asked = useFn(incidentListFn, undefined);
  const rows = useMemo(() => asked.data?.filter(({ name, watches, did, who, right }) => (view !== "nobody" || !right) && `${name} ${watches} ${did} ${who}`.toLowerCase().includes(wanted)), [asked.data, wanted, view]);
  const { some } = usePlan("incidents", asked.data && { some: asked.data.length > 0 }, { some: true });
  // The latest and one that somebody chose wait each by their own plan.
  const of = at === undefined ? "latest incident" : "chosen incident";
  const here = rows?.find(({ id }) => id === at)?.id ?? rows?.[0]?.id;
  const groups = useMemo(() => {
    const named = groupsAt(Date.now());
    const each = Map.groupBy(rows ?? [], named);
    // "December 17" would be a day.
    return (one: IncidentRow) => (named(one) === month(one.from) ? named(one) : `${named(one)} ${count(each.get(named(one))?.length ?? 0)}`);
  }, [rows]);
  return (
    <Split label="This incident" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here !== undefined ? <Rail id={here} of={of} /> : rows || asked.error || !some ? null : <ShortWait of={of} />}>
      <Bar end={<><Watches /><Segmented label="Which incidents" value={view ?? "all"} onChange={(next) => step({ view: next === "nobody" ? next : undefined, at: undefined })} options={[{ value: "all", label: "All" }, { value: "nobody", label: "Nobody acted" }]} /></>}>
        <Field label="Find an incident" hideLabel icon="search" type="search" placeholder="Find an incident" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
      </Bar>
      <Table
          of={asked}
          label="Incidents"
          columns={columns}
          rows={rows}
          rowId={(one) => String(one.id)}
          selected={here === undefined ? undefined : String(here)}
          onSelect={(id) => { step({ at: Number(id) }); setOpen(true); }}
          onOpen={(id) => go(`/alerts/incidents/${id}`)}
          group={groups}
          empty={asked.data?.length ? wanted ? <Unmatched text={text.trim()} onClear={() => { setText(""); step({ view: undefined, q: undefined }); }} /> : <Empty kind="alert" action={<Button onClick={() => step({ view: undefined })}>Show all</Button>}>Someone acted on all of them</Empty> : <NoIncident />}
        />
        {asked.data && asked.data.length >= MOST && <Note>{`The latest ${count(MOST)}`}</Note>}
    </Split>
  );
}

function Rail({ id, of }: { id: number; of: string }) {
  const asked = useFn(incidentPageFn, { id }, { refetchInterval: CHECKED });
  return <Answer of={asked} waiting={<ShortWait of={of} />}>{(incident) => <Short key={incident.id} incident={incident} of={of} />}</Answer>;
}

/** `footed`: who has it, or the button to take it. */
type ShortPlan = { measured: boolean; footed: "owner" | "act" | null; course: boolean };
const shortOf = (of: string) => `${of}, its value`;
function ShortWait({ of }: { of: string }) {
  const { measured, footed, course } = usePlan<ShortPlan>(shortOf(of), undefined, { measured: true, footed: null, course: true });
  const { kind, ...plan } = useIncidentPlan(undefined, of);
  const now = Date.now();
  return (
    <>
      <Block kind={kind} title={<Hole w={150} />} tag={<Hole w={64} as="tag" />} actions={<><Hole w={28} as="control" /><Hole w={48} as="control" /></>} footer={footed === "owner" ? <Hole w={96} as="tag" /> : footed && <Hole w={72} as="control" />}>
        {measured && <Measure />}
        {course && <ChartGroup period={[now - 3_600_000, now]}><Chart waiting title="" quiet kind="line" height={150} /></ChartGroup>}
      </Block>
      <TimelineWait plan={{ ...plan, kind }} of={of} />
    </>
  );
}

function Short({ incident, of }: { incident: IncidentPage; of: string }) {
  const acts = useIncidentActs(incident);
  const ongoing = incident.to === null;
  const { line, under, unit } = incident;
  const value = ongoing ? incident.value : incident.top;
  const footed = incident.owner ? "owner" : ongoing && acts.me ? "act" : null;
  usePlan<ShortPlan>(shortOf(of), { measured: value !== null, footed, course: incident.chart.values.some((one) => one !== null) }, undefined as never);
  useIncidentPlan(incident, of);
  const page = <Go to={`/alerts/incidents/${incident.id}`} />;
  return (
    <>
      <Block
        kind={incident.kind}
        tone={ongoing ? "bad" : undefined}
        title={incident.name}
        link={page}
        tag={<Tag tone={ongoing ? undefined : "quiet"}>{lasts((incident.to ?? incident.now) - incident.from)}</Tag>}
        actions={<><MoreIncident incident={incident} acts={acts} kind="quiet" /><ButtonLink kind="quiet" render={page}>Open</ButtonLink></>}
        footer={incident.owner ? <span className={css.holder}><Avatar name={incident.owner} />{incident.owner}</span> : ongoing && acts.me && <Button kind="primary" working={acts.working} onClick={() => acts.give(acts.me!)}>Take it</Button>}
      >
        {value !== null && <Measure value={shown(value, unit)} label={ongoing ? incident.measure.toLowerCase() : `at its ${under ? "lowest" : "highest"}`} aside={line === null ? undefined : `fires ${under ? "under" : "over"} ${shown(line, unit)}`} />}
        <Course incident={incident} height={150} />
      </Block>
      <Timeline incident={incident} acts={acts} of={of} />
    </>
  );
}
