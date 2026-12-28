import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import { alertListFn, incidentListFn } from "@web/fns/alerts.ts";
import { useAddress } from "@web/lib/address.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import { NothingWatched } from "../alerts/first.tsx";
import { type Fired, firedOf, heldOf } from "../alerts/fired.ts";
import { FIRED } from "../alerts/fired.tsx";
import { NoIncident } from "../alerts/incident.tsx";
import { Reading } from "../alerts/reading.tsx";
import { Watches } from "../alerts/watches.tsx";
import { Bar, Block, Button, Chip, Empty, Field, IconButton, Menu, MenuCheck, Split, Table, Tabs, Unmatched, type GroupHead } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { BarNew } from "../shell/bar.tsx";
import { useGo } from "../shell/go.tsx";
import { useTyped } from "../shell/typed.ts";

const search = z.object({
  q: z.string().optional().catch(undefined),
  view: z.enum(["firing", "resolved", "nobody"]).optional().catch(undefined),
  /** The alert that is read. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/alerts/incidents/")({ validateSearch: search, staticData: { tools: [] }, component: IncidentsPage });

const words = ({ name, watches, all }: Fired) => `${name} ${watches} ${all.map(({ did, who }) => `${did} ${who}`).join(" ")}`.toLowerCase();
const VIEWS = { all: ["All", () => true], firing: ["Firing", ({ open }) => open !== null], resolved: ["Resolved", ({ open, all }) => open === null && all.length > 0] } as const satisfies Record<string, readonly [string, (one: Fired) => boolean]>;
const isAlone = ({ acted, all }: Fired) => acted === 0 && all.length > 0;
type View = keyof typeof VIEWS;

const groupOf = ({ open, all }: Fired) => (open ? "Firing" : all.length ? "Resolved" : "Healthy");
const HEADS: Record<string, GroupHead> = { Firing: { tone: "bad" }, Resolved: { tone: "new", note: "30 days" }, Healthy: { tone: "good", note: "Limit" } };

/** Every alert on the left, those that fire now first and those that held last, and one that fired read on the right. */
function IncidentsPage() {
  const { at: { q = "", view = "all", at }, step } = useAddress(Route);
  const [go, slim] = [useGo(), useSlim()];
  const [text, setText] = useTyped(q);
  const wanted = useDeferredValue(text.trim().toLowerCase());
  const asked = useFn(incidentListFn, undefined, { refetchInterval: CHECKED });
  // Those that held come after all the others: the list does not wait for them.
  const alerts = useFn(alertListFn, undefined, { refetchInterval: CHECKED }).data;
  const all = useMemo(() => { const fired = asked.data && firedOf(asked.data, asked.dataUpdatedAt); return fired && [...fired, ...heldOf(alerts ?? [], fired)]; }, [asked.data, asked.dataUpdatedAt, alerts]);
  const rows = useMemo(() => all?.filter((one) => (view === "nobody" ? isAlone : VIEWS[view][1])(one) && words(one).includes(wanted)), [all, wanted, view]);
  // One is read whatever the list is narrowed to.
  const isRead = ({ all }: Fired) => all.length > 0;
  const here = all?.find((one) => one.alert === at && isRead(one)) ?? rows?.find(isRead) ?? all?.find(isRead);
  const read = (id: string) => { const last = all!.find(({ alert }) => alert === id)!.all[0]; if (!last) go(`/alerts/${id}`); else if (slim) go(`/alerts/incidents/${last.id}`); else step({ at: id }); };
  const [first, stay] = useState(false);
  const clear = () => { setText(""); step({ view: undefined, q: undefined }); };
  const tabs = (Object.keys(VIEWS) as View[]).map((value) => ({ value, label: VIEWS[value][0], count: all?.filter(VIEWS[value][1]).length }));
  const list = (
    <Block list title="Incidents" tabs={<Tabs label="Incidents" waiting={!all} tabs={tabs} value={view === "nobody" ? "all" : view} onChange={(next) => step({ view: next === "all" ? undefined : next, at: undefined })} />}>
      <Bar end={<><Watches />{view === "nobody" ? <Chip onRemove={() => step({ view: undefined })}>Nobody acted</Chip> : <Menu align="end" trigger={<IconButton icon="filter" label="Filter" />}><MenuCheck on={false} onChange={() => step({ view: "nobody", at: undefined })}>Nobody acted</MenuCheck></Menu>}</>}><Field label="Find an alert" hideLabel icon="search" type="search" placeholder="Find an alert" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} /></Bar>
      <Table
        of={asked}
        bare
        pair
        label="Incidents"
        columns={FIRED}
        rows={rows}
        rowId={({ alert }) => alert}
        selected={slim ? undefined : here?.alert}
        onSelect={read}
        group={groupOf}
        heads={HEADS}
        empty={!all?.length ? <NoIncident /> : wanted ? <Unmatched text={text.trim()} onClear={clear} /> : <Empty kind="alert" action={<Button onClick={clear}>Show all</Button>}>{view === "firing" ? "Nothing fires" : view === "nobody" ? "Someone acted on all of them" : "Nothing is over"}</Empty>}
      />
    </Block>
  );
  const isFirst = first || (alerts?.length === 0 && all?.length === 0);
  return <><BarNew kind="secondary" to="/alerts/new">New alert</BarNew>{isFirst ? <NothingWatched stay={stay} /> : <Split label="Incidents" lead={list} open={at !== undefined}>{(here || !all) && <Reading of={here} />}</Split>}</>;
}
