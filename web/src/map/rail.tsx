import { useMemo } from "react";
import type { Place } from "@server/api/map.ts";
import type { Asked, Way } from "@server/api/map-ways.ts";
import type { QueueFile } from "@server/api/queue-file.ts";
import { queueFileFn, workerFileFn } from "@web/fns/jobs.ts";
import { mapAskedFn } from "@web/fns/map.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { type Address, toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, CodeLine, columnsOf, Empty, Hole, IconButton, Ident, Measure, MiniBars, Named, Pairs, StepArea, Table, Tag, Timeline, type Columns, type Kind, type TimelineStep } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { RunButton } from "../shell/act.tsx";
import type { Flow } from "./flow.ts";
import { lasts, shapeOf, titleOf, total } from "./words.ts";

interface About { flow: Flow; place: Place; now: number; onPick: (id: string) => void; onClose: () => void }
/** On a phone the drawer has its own. */
const Close = ({ onClose }: { onClose: () => void }) => !useSlim() && <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />;
const nameIn = (id: string) => id.slice(id.indexOf(":") + 1);
const kindIn = (id: string) => id.slice(0, id.indexOf(":")) as Place["kind"];
/** What stands under the figure of each kind of place, in its order. */
const PARTS: Record<Place["kind"], readonly string[]> = {
  caller: ["Calls"], service: ["Routes", "Who calls it", "Leans on"], module: ["Routes", "Who calls it", "Leans on"], queue: ["Who queues it", "Who works on it"], worker: ["Works on", "Leans on"],
  database: ["Statements", "Who reads it"], table: ["Statements", "Who reads it"], cache: ["Commands", "Who calls it"], provider: ["Operations", "Who calls it"],
};

/** What is picked in the address, before the map knows it. */
export function PlaceToCome({ id, onClose }: { id: string; onClose: () => void }) {
  const kind = kindIn(id);
  return (
    <>
      <Block kind={shapeOf({ id, kind })} title={<Hole w={104} />} actions={<><Hole w={56} as="control" /><Close onClose={onClose} /></>}><Measure /><StepArea waiting height={TALL} /></Block>
      {(PARTS[kind] ?? []).map((title) => <Block key={title} title={title}><Table label={title} fit bare={!["Routes", "Statements", "Commands", "Operations"].includes(title)} columns={NEIGHBOURS} rows={undefined} rowId={({ id }) => id} empty="" /></Block>)}
    </>
  );
}
const TALL = 72;

/** What the map shows of a place, and what it is made of: a queue its blocker, a table its statements, a module its routes. */
export function AboutPlace(about: About) {
  const { place, flow } = about;
  if (place.kind === "queue") return <Queue {...about} />;
  if (place.kind === "worker") return <Worker {...about} />;
  const code = place.kind === "module" || place.kind === "service";
  const store = ["database", "table", "cache", "provider"].includes(place.kind);
  const [first, second] = [PARTS[place.kind].at(-2) ?? "", PARTS[place.kind].at(-1)!];
  return (
    <>
      <Head {...about} />
      {code && <Routes flow={flow} place={place} />}
      {store && <WhatIsAsked place={place} />}
      {place.kind !== "caller" && <Neighbours {...about} title={store ? second : first} side="from" />}
      {!store && <Neighbours {...about} title={second} side="to" />}
    </>
  );
}

const pageOf = ({ kind, id, name }: Place): Address | null =>
  kind === "table" || kind === "service" || kind === "provider" ? toOf({ is: kind, name: kind === "provider" ? nameIn(id) : name })
  : kind === "database" ? { to: "/services/database" }
  : kind === "cache" ? { to: "/dashboards/cache" }
  : kind === "module" ? { to: "/services/routes" }
  : null;

/** Its figure, its curve over the period, and its page. */
function Head({ place, flow, now, onClose }: About) {
  const { trouble } = place;
  const page = pageOf(place);
  const failing = trouble?.share !== undefined;
  // It failed before the period began: when it started is not known from here.
  const always = failing && trouble.at <= flow.map.times[0]!;
  const rate = say.rate(flow.rate(place));
  return (
    <Block kind={shapeOf(place)} tone={trouble ? "bad" : undefined} title={place.name} actions={<>{page && <ButtonLink render={<Go to={page.to} search={page.search} />}>Open</ButtonLink>}<Close onClose={onClose} /></>}>
      {failing ? <Measure value={say.share(trouble.share!)} label={trouble.says === "Refuses" ? "refused" : "fail"} aside={always ? `${rate} a minute` : `for ${lasts(trouble.at, now)}`} />
        : <Measure value={rate} label={place.kind === "database" ? "a minute" : place.kind === "table" ? "statements a minute" : place.kind === "service" || place.kind === "module" ? "requests a minute" : "calls a minute"} aside={place.fact ?? (place.p95 ? `p95 ${say.length(place.p95)}` : undefined)} />}
      <StepArea values={(failing ? place.failed : place.calls).slice(0, -1)} behind={failing ? place.calls.slice(0, -1) : undefined} height={TALL} />
    </Block>
  );
}

/* ---- A queue ---- */

function Queue(about: About) {
  const { place, flow, onClose, now } = about;
  const asked = useScoped(queueFileFn, { kind: place.name });
  const { trouble, waiting = 0, oldest = 0, noun } = place;
  const by = flow.places.get(trouble?.by ?? "");
  const [who, works] = PARTS.queue as [string, string];
  return (
    <>
      <Block kind="queue" tone={trouble ? "bad" : undefined} title={place.name} tag={trouble && <Tag>{lasts(trouble.at, now)}</Tag>} actions={<><ButtonLink render={<Go {...toOf({ is: "job", name: place.name })} />}>Open</ButtonLink><Close onClose={onClose} /></>}>
        <Measure value={say.count(waiting)} label={noun && waiting ? `${noun} wait` : "waiting"} aside={waiting ? `oldest ${lasts(0, oldest)}` : undefined} />
        <StepArea waiting={asked.isPending} values={asked.data?.queue.trend.waiting ?? place.calls.map(() => null)} height={TALL} max={waiting < 10 ? 12 : undefined} />
      </Block>
      {trouble && (asked.data ? <Blocker file={asked.data} /> : by && asked.isPending && <Block kind={shapeOf(by)} tone="bad" title={by.name}><Pairs waiting={by.kind === "worker" ? ["Last sign"] : ["It says", "We send", "It takes"]} /></Block>)}
      <Neighbours {...about} title={who} side="from" />
      <Neighbours {...about} title={works} side="to" />
    </>
  );
}

function Blocker({ file: { queue, provider, now } }: { file: QueueFile }) {
  const { blocker } = queue;
  if (!blocker) return null;
  if (blocker.kind === "worker")
    return (
      <Block kind="worker" tone="bad" title={blocker.name} tag={<Tag>{`Silent ${lasts(blocker.since, now)}`}</Tag>} footer={blocker.run && <><RunButton id={blocker.run} about={queue.id} verb="requeue" on={{ job: queue.id, stands: "held" }} kind="primary">Hand over</RunButton><ButtonLink render={<Go {...toOf({ is: "run", id: blocker.run })} />}>Open the run it holds</ButtonLink></>}>
        <Pairs rows={[["Last sign", say.clock(blocker.since)], queue.slots !== undefined && ["Holds", `${Math.min(queue.running || 1, queue.slots)} of ${say.times(queue.slots, "slot")}`]]} />
      </Block>
    );
  if (!provider) return null;
  const share = provider.now ? (provider.now - provider.allowed) / provider.now : 0;
  // What comes in keeps coming: only what is taken above it empties the queue.
  return (
    <Block kind="provider" tone="bad" title={blocker.name} tag={share > 0 && <Tag>{`Refuses ${say.share(share)}`}</Tag>} footer={<ButtonLink render={<Go {...toOf({ is: "provider", name: provider.host })} />}>Open provider</ButtonLink>}>
      <Pairs rows={[["It says", blocker.why], ["We send", `${say.rate(provider.now)} a minute`], ["It takes", `${say.rate(provider.allowed)} a minute`]]} />
    </Block>
  );
}

/* ---- A worker ---- */

type Held = { id: string; queue: string; since: number };
const taken = columnsOf<Held>();
const HELD: Columns<Held> = [
  taken.accessor("queue", { header: "Queue", enableSorting: false, cell: (cell) => <Named kind="queue">{cell.getValue()}</Named>, meta: { width: "minmax(140px, 1fr)" } }),
  taken.accessor("id", { header: "Run", enableSorting: false, cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(120px, auto)" } }),
];
type Process = NonNullable<Place["processes"]>[number];
const one = columnsOf<Process>();
const PROCESSES = (minutes: number): Columns<Process> => [
  one.accessor("name", { header: "Worker", enableSorting: false, cell: (cell) => <Named kind="worker">{cell.getValue()}</Named>, meta: { width: "minmax(120px, 1fr)" } }),
  one.accessor("calls", { header: "", enableSorting: false, cell: (cell) => <MiniBars values={cell.getValue()} />, meta: { width: "120px" } }),
  one.accessor((row) => total(row.calls) / minutes, { id: "rate", header: "A minute", enableSorting: false, cell: (cell) => say.rate(cell.getValue()), meta: { width: "84px", align: "end" } }),
];

function Worker(about: About) {
  const { place, flow, onClose, now } = about;
  const [go, open] = [useGo(), useOpen()];
  const { trouble, processes = [] } = place;
  const single = processes.length > 1 ? null : processes[0] ?? null;
  const asked = useScoped(workerFileFn, { name: single?.name ?? "" }, { enabled: Boolean(trouble && single) });
  const held = useMemo(() => asked.data?.lanes.flatMap((lane) => lane.taken.map(({ id, since }) => ({ id, since, queue: lane.kind }))) ?? [], [asked.data]);
  const columns = useMemo(() => PROCESSES(flow.minutes), [flow.minutes]);
  return (
    <>
      <Block kind="worker" tone={trouble ? "bad" : undefined} title={place.name} actions={<><ButtonLink render={<Go {...(single ? toOf({ is: "worker", name: single.name }) : { to: "/jobs/workers" })} />}>Open</ButtonLink><Close onClose={onClose} /></>}>
        {trouble ? <Measure {...say.read(lasts(trouble.at, now))} label="without a sign" aside={`last at ${say.clock(trouble.at)}`} /> : <Measure value={say.rate(flow.rate(place))} label="jobs a minute" aside={place.p95 ? `p95 ${say.length(place.p95)}` : undefined} />}
        {total(place.calls) > 0 && <StepArea values={place.calls.slice(0, -1)} height={TALL} />}
      </Block>
      {trouble && held.length > 0 && <Block kind="run" tone="bad" title="In its hands" meta={held.length} footer={<RunButton id={held[0]!.id} about={held[0]!.queue} verb="requeue" on={{ job: held[0]!.queue, stands: "held" }} kind="primary">Hand over</RunButton>}><Table label="What it holds" fit bare columns={HELD} rows={held} rowId={({ id }) => id} onOpen={(id) => open({ is: "run", id })} empty="" /></Block>}
      {processes.length > 1 && <Block title="Workers" meta={processes.length}><Table label="Workers" fit most={12} columns={columns} rows={processes} rowId={({ name }) => name} onOpen={(name) => { const { to, search } = toOf({ is: "worker", name }); go(to, search); }} empty="" /></Block>}
      <Neighbours {...about} title="Works on" side="from" />
      {!trouble && <Neighbours {...about} title="Leans on" side="to" />}
    </>
  );
}

/* ---- Who calls it, what it calls ---- */

type Neighbour = { id: string; name: string; kind: Kind; bad: boolean; rate: number; failed: number };
const neighbour = columnsOf<Neighbour>();
const FAILED = 0.005;
const NEIGHBOURS: Columns<Neighbour> = [
  neighbour.accessor("name", { header: "Name", enableSorting: false, cell: ({ row }) => <Named kind={row.original.kind} bad={row.original.bad}>{row.original.name}</Named>, meta: { width: "minmax(140px, 1fr)" } }),
  neighbour.accessor("rate", { header: "A minute", enableSorting: false, cell: (cell) => say.rate(cell.getValue()), meta: { width: "72px", align: "end" } }),
];
/** Only where some of them fail: the names keep the room otherwise. */
const FAILING: Columns<Neighbour> = [NEIGHBOURS[0]!, neighbour.accessor("failed", { header: "Failed", enableSorting: false, cell: (cell) => cell.getValue() >= FAILED && `${say.share(cell.getValue(), "short")} fail`, meta: { width: "96px", align: "end" } }), NEIGHBOURS[1]!];

function Neighbours({ flow, place, onPick, title, side }: About & { title: string; side: "from" | "to" }) {
  const rows = useMemo(() => {
    const mine = (id: string) => id === place.id || (place.kind === "database" && flow.places.get(id)?.in === place.id);
    const [here, there] = side === "to" ? (["from", "to"] as const) : (["to", "from"] as const);
    const all = new Map<string, Neighbour>();
    // The whole of the map, not only what had room on it. A worker that queues more work is told here too.
    for (const { calls, failed, ...ends } of flow.map.ribbons) {
      const [a, b] = [flow.places.get(ends[here]), flow.places.get(ends[there])];
      if (!a || !b || !(mine(a.id) || (place.kind === "service" && a.in === place.id))) continue;
      const other = side === "from" && b.kind === "module" && !flow.service ? flow.places.get(b.in!)! : b;
      const known = all.get(other.id) ?? { id: other.id, name: other.name, kind: shapeOf(other), bad: Boolean(other.trouble), rate: 0, failed: 0 };
      all.set(other.id, { ...known, rate: known.rate + calls / flow.minutes, failed: known.failed + failed / flow.minutes });
    }
    return [...all.values()].filter(({ id }) => id !== place.id).map((row) => ({ ...row, failed: row.rate ? row.failed / row.rate : 0 })).toSorted((a, b) => b.rate - a.rate);
  }, [flow, place, side]);
  if (!rows.length) return null;
  return <Block title={title} meta={rows.length > 1 ? rows.length : undefined} actions={<span>a minute</span>}><Table label={title} fit bare most={12} columns={rows.some(({ failed }) => failed >= FAILED) ? FAILING : NEIGHBOURS} rows={rows} rowId={({ id }) => id} onOpen={onPick} empty="" /></Block>;
}

type Route = Flow["map"]["routes"][number] & { id: string; rate: number };
const route = columnsOf<Route>();
const ROUTES: Columns<Route> = [
  route.accessor("id", { header: "Route", enableSorting: false, cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(170px, 1fr)" } }),
  // One figure, as on the map: what fails when it does.
  route.accessor("rate", { header: "A minute", enableSorting: false, cell: ({ row: { original: { calls, failed, rate } } }) => (failed > calls * 0.05 ? `${say.share(failed / calls)} fail` : say.rate(rate)), meta: { width: "104px", align: "end" } }),
];
function Routes({ flow, place }: { flow: Flow; place: Place }) {
  const open = useOpen();
  const rows = flow.map.routes.filter((one) => one.module === place.id || idOfService(one.service) === place.id).map((one): Route => ({ ...one, id: `${one.method} ${one.route || "not found"}`, rate: one.calls / flow.minutes }));
  if (!rows.length) return null;
  return <Block title="Routes" meta={rows.length}><Table label="Routes" fit most={10} columns={ROUTES} rows={rows} rowId={({ id }) => id} onOpen={(id) => { const found = rows.find((row) => row.id === id)!; open({ is: "route", method: found.method, route: found.route }); }} empty="" /></Block>;
}
const idOfService = (name: string) => `service:${name}`;

/* ---- What a store or a provider is asked ---- */

type Line = Asked & { share: number };
const line = columnsOf<Line>();
const LINES = (sql: boolean): Columns<Line> => [
  line.accessor("name", { header: "By time spent", enableSorting: false, cell: (cell) => (sql ? <CodeLine lang="sql">{cell.getValue().replace(/\s+/g, " ").trim()}</CodeLine> : <Ident>{cell.getValue()}</Ident>), meta: { width: "minmax(140px, 1fr)" } }),
  line.accessor("share", { header: "Time", enableSorting: false, cell: (cell) => say.share(cell.getValue(), "short"), meta: { width: "68px", align: "end" } }),
  line.accessor("p95", { header: "p95", enableSorting: false, cell: (cell) => say.length(cell.getValue()), meta: { width: "88px", align: "end" } }),
];
const [SQL, OTHER] = [LINES(true), LINES(false)];

function WhatIsAsked({ place }: { place: Place }) {
  const open = useOpen();
  const sql = place.kind === "table" || place.kind === "database";
  const [callee, table] = place.kind === "table" ? [nameIn(place.id).split("/")[0]!, place.id.slice(place.id.indexOf("/") + 1)] : [nameIn(place.id), undefined];
  const asked = useScoped(mapAskedFn, { callee, ...(table !== undefined && { table }) });
  const all = total(asked.data?.map(({ took }) => took) ?? []) || 1;
  const title = PARTS[place.kind][0]!;
  return (
    <Block title={title}>
      <Table label={title} of={asked} fit most={7} columns={sql ? SQL : OTHER} rows={asked.data?.map((row) => ({ ...row, share: row.took / all }))} rowId={(row) => (sql ? row.hash : row.name)} share={(row) => row.share} onOpen={sql ? (hash) => open({ is: "query", hash }) : undefined} empty={<Empty>Nothing in the last hour</Empty>} />
    </Block>
  );
}

/* ---- What is followed ---- */

/** What is asked for in the address and was not seen in this period. */
export function NotSeen({ name, onClose }: { name: string; onClose: () => void }) {
  return <Block title={name} actions={<Close onClose={onClose} />}><Empty>Not seen in this period</Empty></Block>;
}

/** What each stop was, for the ink of its lane. */
const MADE: Partial<Record<Place["kind"], TimelineStep["as"]>> = { table: "database", database: "database", cache: "cache", provider: "provider" };
/** A route or a thing, from stop to stop. Without `way` it waits. */
export function AboutWay({ way, title, isRoute, now, onClose, onPick }: { way?: Way; title: string; isRoute: boolean; now: number; onClose: () => void; onPick?: (id: string) => void }) {
  const trouble = way?.trouble;
  return (
    <>
      <Block kind={isRoute ? "service" : "run"} tone={trouble ? "bad" : undefined} title={isRoute ? <Ident>{title}</Ident> : titleOf(way?.title ?? title)} tag={trouble && <Tag>{`${trouble.says} ${lasts(trouble.at, now)}`}</Tag>} actions={<>{way ? way.trace && <ButtonLink render={<Go {...toOf({ is: "trace", id: way.trace })} />}>Open</ButtonLink> : <Hole w={56} as="control" />}<Close onClose={onClose} /></>}>
        {way ? <Measure {...say.read(say.length(way.took))} label={isRoute ? `usual, last ${say.count(way.runs)}` : `in ${say.times(way.runs, "run")}`} aside={isRoute ? undefined : `since ${say.at(way.from, "full", now)}`} /> : <Measure />}
      </Block>
      <Block title="Stops" meta={way?.stops.length}>{way ? <Timeline label="Stops" {...lanesOf(way, now)} format={say.length} onPick={onPick} /> : <Timeline label="Stops" waiting />}</Block>
    </>
  );
}
/** One hour of waiting would leave a hair to everything else: past the work, the time is cut. */
function lanesOf({ took, stops, trouble }: Way, now: number): { whole: number; steps: TimelineStep[] } {
  const work = Math.max(1, ...stops.filter(({ id }) => id !== trouble?.in).map((stop) => stop.at + stop.took));
  const whole = Math.min(Math.max(took, ...stops.map((stop) => stop.at + stop.took)) || 1, work * 1.4);
  const steps = stops.map((stop): TimelineStep => {
    const kind = kindIn(stop.id);
    const start = Math.min(stop.at, whole * 0.99);
    const stuck = trouble !== undefined && stop.id === trouble.in && stop.failed;
    return { id: stop.id, name: stop.name, kind: stop.id.startsWith("class:") ? "class" : shapeOf({ id: stop.id, kind }), start, took: Math.min(stop.took, whole - start), as: stop.waited ? "queue" : (MADE[kind] ?? "code"), bad: stop.failed, figure: say.read(stuck ? lasts(trouble.at, now) : say.length(stop.took)) };
  });
  return { whole, steps };
}
