import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { IncidentPage } from "@server/api/incidents.ts";
import { incidentListFn, incidentPageFn } from "@web/fns/alerts.ts";
import { useAddress } from "@web/lib/address.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import css from "../alerts/alerts.module.css";
import { type Fired, firedOf } from "../alerts/fired.ts";
import { FIRED, FIRED_NARROW, Times, When } from "../alerts/fired.tsx";
import { Course, MoreIncident, NoIncident, useIncidentActs } from "../alerts/incident.tsx";
import { useColumns } from "../alerts/room.ts";
import { count, lasts, shown } from "../alerts/words.ts";
import { Watches } from "../alerts/watches.tsx";
import { Answer, Avatar, Bar, Block, Button, ButtonLink, Chart, ChartGroup, Empty, Field, Hole, Measure, Segmented, Split, Table, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Go, useGo } from "../shell/go.tsx";
import { useTyped } from "../shell/typed.ts";

const search = z.object({
  q: z.string().optional().catch(undefined),
  view: z.literal("nobody").optional().catch(undefined),
  /** The alert in the rail. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/alerts/incidents/")({ validateSearch: search, staticData: { tools: [] }, component: IncidentsPage });

const SPARED = ["lasted"];
const words = ({ name, watches, all }: Fired) => `${name} ${watches} ${all.map(({ did, who }) => `${did} ${who}`).join(" ")}`.toLowerCase();

function IncidentsPage() {
  const { at: { q = "", view, at }, step } = useAddress(Route);
  const wide = useColumns(FIRED, SPARED);
  const columns = useNarrow() ? FIRED_NARROW : wide;
  const go = useGo();
  const [text, setText] = useTyped(q);
  const wanted = useDeferredValue(text.trim().toLowerCase());
  const [open, setOpen] = useState(false);
  const asked = useFn(incidentListFn, undefined, { refetchInterval: CHECKED });
  const rows = useMemo(() => asked.data && firedOf(asked.data, Date.now()).filter((one) => (view !== "nobody" || one.acted === 0) && words(one).includes(wanted)), [asked.data, wanted, view]);
  const here = rows?.find(({ alert }) => alert === at) ?? rows?.[0];
  const { some, fires } = usePlan("incidents", asked.data && { some: asked.data.length > 0, fires: here?.open != null }, { some: true, fires: false });
  const group = useMemo(() => {
    const ongoing = rows?.filter((one) => one.open).length ?? 0;
    return (one: Fired) => (one.open ? `Ongoing ${count(ongoing)}` : `Over ${count((rows?.length ?? 0) - ongoing)}`);
  }, [rows]);
  return (
    <Split label="This alert" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here || (!rows && !asked.error && some) ? <>{here ? here.open && <Ongoing key={here.open.id} id={here.open.id} /> : fires && <OngoingWait />}<When of={here} /><Times key={here?.alert} of={here} /></> : null}>
      <Block list title="Incidents">
        <Bar end={<><Watches /><Segmented label="Which alerts" value={view ?? "all"} onChange={(next) => step({ view: next === "nobody" ? next : undefined, at: undefined })} options={[{ value: "all", label: "All" }, { value: "nobody", label: "Nobody acted" }]} /></>}>
          <Field label="Find an alert" hideLabel icon="search" type="search" placeholder="Find an alert" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
        </Bar>
        <Table
          of={asked}
          pair
          label="Incidents"
          columns={columns}
          rows={rows}
          rowId={({ alert }) => alert}
          selected={here?.alert}
          onSelect={(id) => { step({ at: id }); setOpen(true); }}
          onOpen={(id) => go(`/alerts/${id}`)}
          group={group}
          empty={asked.data?.length ? wanted ? <Unmatched text={text.trim()} onClear={() => { setText(""); step({ view: undefined, q: undefined }); }} /> : <Empty kind="alert" action={<Button onClick={() => step({ view: undefined })}>Show all</Button>}>Someone acted on all of them</Empty> : <NoIncident />}
        />
      </Block>
    </Split>
  );
}

/** The time that is not over: its value, and the button to take it. */
function Ongoing({ id }: { id: number }) {
  const asked = useFn(incidentPageFn, { id }, { refetchInterval: CHECKED });
  return <Answer of={asked} waiting={<OngoingWait />}>{(incident) => <Now incident={incident} />}</Answer>;
}

/** `footed`: who has it, or the button to take it. */
type Plan = { measured: boolean; footed: "owner" | "act" | null; course: boolean };
const PLAN = "what fires now";
function OngoingWait() {
  const { measured, footed, course } = usePlan<Plan>(PLAN, undefined, { measured: true, footed: "act", course: true });
  const now = Date.now();
  return (
    <Block kind="alert" title={<Hole w={150} />} tag={<Hole w={64} as="tag" />} actions={<><Hole w={28} as="control" /><Hole w={48} as="control" /></>} footer={footed === "owner" ? <Hole w={96} as="tag" /> : footed && <Hole w={72} as="control" />}>
      {measured && <Measure />}
      {course && <ChartGroup period={[now - 3_600_000, now]}><Chart waiting title="" quiet kind="line" height={150} /></ChartGroup>}
    </Block>
  );
}

function Now({ incident }: { incident: IncidentPage }) {
  const acts = useIncidentActs(incident);
  const { line, under, unit, value, owner, now, from } = incident;
  const footed = owner ? "owner" : acts.me ? "act" : null;
  usePlan<Plan>(PLAN, { measured: value !== null, footed, course: incident.chart.values.some((one) => one !== null) }, undefined as never);
  const page = <Go to={`/alerts/incidents/${incident.id}`} />;
  return (
    <Block
      kind={incident.kind}
      tone="bad"
      title={incident.name}
      link={page}
      tag={<Tag>{lasts(now - from)}</Tag>}
      actions={<><MoreIncident incident={incident} acts={acts} kind="quiet" /><ButtonLink render={page}>Open</ButtonLink></>}
      footer={owner ? <span className={css.holder}><Avatar name={owner} />{owner}</span> : acts.me && <Button kind="primary" working={acts.working} onClick={() => acts.give(acts.me!)}>Take it</Button>}
    >
      {value !== null && <Measure value={shown(value, unit)} label={incident.measure.toLowerCase()} aside={line === null ? undefined : `fires ${under ? "under" : "over"} ${shown(line, unit)}`} />}
      <Course incident={incident} height={150} />
    </Block>
  );
}
