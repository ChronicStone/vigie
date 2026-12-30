import { type ReactNode, useMemo } from "react";
import type { MapRoute, Place, TrafficMap } from "@server/api/map.ts";
import type { Way } from "@server/api/map-ways.ts";
import { queueFileFn, workerFileFn } from "@web/fns/jobs.ts";
import { mapAskedFn } from "@web/fns/map.ts";
import { providerPageFn } from "@web/fns/providers.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { type Address, toOf } from "@web/lib/subject.ts";
import { Answer, type Asked, Block, ButtonLink, CodeLine, Empty, type Figure, Hole, IconButton, Ident, Line, Lines, Named, PixelIcon, Read } from "../kit/index.ts";
import { RunButton } from "../shell/act.tsx";
import css from "./map.module.css";
import { lasts, p95Of, shapeOf, titleOf, total } from "./words.ts";

export interface Seen { map: TrafficMap; places: ReadonlyMap<string, Place> }
interface Told { seen: Seen; place: Place; now: number; onPick: (id: string) => void; onClose: () => void }
const nameIn = (id: string) => id.slice(id.indexOf(":") + 1);
const kindIn = (id: string) => id.slice(0, id.indexOf(":")) as Place["kind"];
/** So many lines in a part: the rest is on its page. */
const MOST = 7;
const FAILED = 0.005;

/** The one thing that is read beside the map: what it is, how it does, and what it has to do with the others. As its tabs, its name stays in the header when something of it did not load, and so does Close. */
function Beside({ place, title, actions, figures, onClose, children }: { place: Pick<Place, "id" | "kind" | "trouble">; title: ReactNode; actions?: ReactNode; figures: readonly Figure[] | number; onClose: () => void; children?: ReactNode }) {
  return (
    <Block list kind={shapeOf(place)} tone={place.trouble ? "bad" : undefined} title={<>{title}</>} tabs={<><PixelIcon kind={shapeOf(place)} head bad={Boolean(place.trouble)} /><h2>{title}</h2></>} actions={<>{actions}<IconButton kind="quiet" icon="close" label="Close" onClick={onClose} /></>}>
      <div className={css.read}>
        {(typeof figures === "number" || figures.length > 0) && (
          <dl className={css.figures}>
            {typeof figures === "number" ? Array.from({ length: figures }, (_, i) => <div key={i}><dt><Hole w={48} /></dt><dd><Hole w={64} /></dd></div>)
              : figures.map(({ id, label, value, unit, note, tone }) => <div key={id}><dt>{label}</dt><dd data-bad={tone}><b>{value}</b>{unit && <small>{unit}</small>}{note && <small>{note}</small>}</dd></div>)}
          </dl>
        )}
        {children}
      </div>
    </Block>
  );
}

/** One part of what is read: what it is, and what its figures are. */
const About = ({ title, sum, actions, children }: { title: string; sum?: string; actions?: ReactNode; children: ReactNode }) => <section className={css.about} aria-label={title}><header><h3>{title}</h3>{actions || <span>{sum}</span>}</header>{children}</section>;

/** What is picked in the address, before the map knows it. */
export const PlaceToCome = ({ id, onClose }: { id: string; onClose: () => void }) => (
  <Beside place={{ id, kind: kindIn(id) }} title={<Hole w={104} />} figures={4} onClose={onClose}>{["Called by", "Leans on"].map((title) => <About key={title} title={title}><Lines label={title} waiting={3} /></About>)}</Beside>
);

export function AboutPlace(about: Told) {
  const { place } = about;
  if (place.kind === "queue") return <Queue {...about} />;
  if (place.kind === "worker") return <Worker {...about} />;
  if (place.kind === "provider") return <Provider {...about} />;
  const isStore = place.kind === "database" || place.kind === "table" || place.kind === "cache";
  const page = pageOf(place);
  const failed = total(place.failed) / Math.max(1, total(place.calls));
  const [, used, all] = /^(\d+) of (\d+)/.exec(place.fact ?? "") ?? [];
  const found = /^\d+% found/.test(place.fact ?? "") && place.fact!.split("%")[0];
  return (
    <Beside place={place} title={<Read as={isStore ? "text" : undefined}>{place.name}</Read>} actions={page && <ButtonLink render={<Go to={page.to} search={page.search} />}>Open</ButtonLink>} onClose={about.onClose} figures={[
      callsOf(about),
      ...(!isStore && place.kind !== "caller" || failed >= FAILED ? [{ id: "failed", label: "Failed", ...say.read(say.share(place.trouble?.share ?? failed)), tone: place.trouble ? "bad" as const : undefined }] : []),
      ...(place.kind === "caller" ? [] : [{ id: "p95", label: "p95", ...p95Of(place.p95) }]),
      ...(place.trouble ? [sinceOf(about)] : place.machines ? [{ id: "machines", label: "Machines", value: say.count(place.machines) }] : []),
      ...(used ? [{ id: "used", label: "Connections", value: used, note: `of ${all}` }] : found ? [{ id: "found", label: "Found", value: found, unit: "%" }] : []),
    ]}>
      {(place.kind === "service" || place.kind === "module") && <Routes {...about} />}
      {isStore && <WhatIsAsked place={place} />}
      {place.kind !== "caller" && <Neighbours {...about} title="Called by" side="from" />}
      {!isStore && <Neighbours {...about} title={place.kind === "caller" ? "Calls" : "Leans on"} side="to" />}
    </Beside>
  );
}

const rateIn = ({ seen: { map }, place }: Pick<Told, "seen" | "place">) => total(place.calls) / map.minutes;
const callsOf = (about: Told): Figure => ({ id: "calls", label: "Calls", value: say.rate(rateIn(about)), unit: "/min" });
/** It failed before the period began: when it started is not known from here. */
const sinceOf = ({ place, seen: { map }, now }: Told): Figure => (place.trouble!.at <= map.times[0]! ? { id: "since", label: "Since", value: "Before", note: say.at(map.times[0]!, "short") } : { id: "since", label: "Since", value: say.at(place.trouble!.at, "short", now) });
const pageOf = ({ kind, id, name }: Place): Address | null =>
  kind === "table" || kind === "service" || kind === "provider" ? toOf({ is: kind, name: kind === "provider" ? nameIn(id) : name })
  : kind === "database" ? { to: "/services/database" }
  : kind === "cache" ? { to: "/dashboards/cache" }
  : kind === "module" ? { to: "/services/routes" }
  : null;

/* ---- A provider: what it answers, and what it holds up ---- */

function Provider(about: Told) {
  const { place, onClose } = about;
  const host = nameIn(place.id);
  const asked = useScoped(providerPageFn, { host, calls: "latest" });
  const { data } = asked;
  const { trouble } = place;
  const page = <ButtonLink kind={trouble ? "primary" : undefined} render={<Go {...toOf({ is: "provider", name: host })} />}>Open</ButtonLink>;
  const failed = total(place.failed) / Math.max(1, total(place.calls));
  return (
    <Beside place={place} title={place.name} actions={page} onClose={onClose} figures={[
      { id: "failed", label: trouble?.says === "Refuses" ? "Refused" : "Failed", ...say.read(say.share(trouble?.share ?? failed)), tone: trouble ? "bad" : undefined },
      ...(trouble ? [sinceOf(about)] : []), callsOf(about),
      { id: "p95", label: "p95", ...p95Of(place.p95), ...(data?.previous?.p95 && { note: `was ${say.length(data.previous.p95)}` }) },
    ]}>
      <About title="Answers"><Answer of={asked} waiting={<Lines label="Answers" waiting={2} />}>{({ codes }) => <Lines label="Answers">{codes.slice(0, MOST).map(({ status, n, failed: isBad }) => <Line key={status} name={status ? <Read as="status">{String(status)}</Read> : "None"} figure={say.count(n)} bad={Boolean(isBad)} />)}</Lines>}</Answer></About>
      {data && data.waiting.length > 0 && <About title="Held up by it" sum={`oldest ${lasts(0, Math.max(...data.waiting.map(({ oldest }) => oldest)))}`}><Lines label="Held up by it">{data.waiting.map((one) => <Line key={one.id} name={<Named kind="queue" bad>{one.id}</Named>} figure={`${say.count(one.runs)} ${one.says}`} bad onPress={() => about.onPick(`queue:${one.id}`)} />)}</Lines></About>}
      <Neighbours {...about} title="Called by" side="from" />
      <About title="Last calls" sum="took"><Answer of={asked} waiting={<Lines label="Last calls" waiting={4} />}>{({ list }) => <Lines label="Last calls">{list.slice(0, 5).map((one) => <Line key={`${one.trace} ${one.at}`} name={<span className={css.moment}>{say.clock(one.at, "second")} {one.status ? <Read as="status">{String(one.status)}</Read> : "None"}</span>} figure={say.read(say.length(one.took))} to={{ is: "trace", id: one.trace }} />)}</Lines>}</Answer></About>
    </Beside>
  );
}

/* ---- A queue ---- */

function Queue(about: Told) {
  const { place, seen, onClose, now } = about;
  const asked = useScoped(queueFileFn, { kind: place.name }, { enabled: place.trouble !== undefined });
  const { trouble, waiting = 0, oldest = 0, putOff } = place;
  const by = seen.places.get(trouble?.by ?? "");
  const heldBy = (why = "") => by && <Lines label="Held up by"><Line name={<Named kind={shapeOf(by)} bad>{by.name}</Named>} figure={why} bad onPress={() => about.onPick(by.id)} /></Lines>;
  const run = asked.data?.queue.blocker?.run;
  const isWorked = seen.map.ribbons.some(({ from, to }) => from === place.id && seen.places.get(to)?.kind === "worker");
  return (
    <Beside place={place} title={<Ident>{place.name}</Ident>} onClose={onClose} actions={<ButtonLink render={<Go {...toOf({ is: "job", name: place.name })} />}>Open</ButtonLink>} figures={[
      { id: "waiting", label: putOff ? "Put off" : "Waiting", value: say.count(waiting), tone: trouble ? "bad" : undefined },
      ...(waiting ? [{ id: "oldest", label: "Oldest", value: lasts(0, oldest) }] : []),
      callsOf(about), { id: "p95", label: "p95", ...p95Of(place.p95) },
    ]}>
      {trouble && by && (
        <About title="Held up by" sum={lasts(trouble.at, now)} actions={run && <RunButton id={run} about={place.name} verb="requeue" on={{ job: place.name, stands: "held" }} kind="primary">Hand over</RunButton>}>
          <Answer of={asked} waiting={heldBy()}>{({ queue }) => heldBy(queue.blocker?.why)}</Answer>
        </About>
      )}
      <Neighbours {...about} title="Queued by" side="from" />
      {isWorked ? <Neighbours {...about} title="Worked on by" side="to" /> : <About title="Worked on by"><Empty>Nobody in this period</Empty></About>}
    </Beside>
  );
}

/* ---- A worker ---- */

function Worker(about: Told) {
  const { place, onClose, now } = about;
  const { trouble, processes = [] } = place;
  const single = processes.length > 1 ? null : processes[0] ?? null;
  const asked = useScoped(workerFileFn, { name: single?.name ?? "" }, { enabled: Boolean(trouble && single) });
  const [taken, all] = [processes.reduce((sum, { running }) => sum + running, 0), processes.reduce((sum, { slots }) => sum + slots, 0)];
  return (
    <Beside place={place} title={place.name} onClose={onClose} actions={<ButtonLink render={<Go {...(single ? toOf({ is: "worker", name: single.name }) : { to: "/jobs/workers" })} />}>Open</ButtonLink>} figures={trouble ? [
      { id: "silent", label: "Silent", value: lasts(trouble.at, now), tone: "bad" }, { id: "last", label: "Last seen", value: say.at(trouble.at, "short", now) },
    ] : [callsOf(about), ...(all ? [{ id: "running", label: "Running", value: say.count(taken), note: `of ${say.count(all)}` }] : [])]}>
      {trouble && single && <Answer of={asked} waiting={<About title="In its hands"><Lines label="In its hands" waiting={1} /></About>}>{({ lanes }) => <InHands held={lanes.flatMap((lane) => lane.taken.map(({ id, since }) => ({ id, since, queue: lane.kind })))} now={now} />}</Answer>}
      {processes.length > 1 && <About title="Machines" sum={say.count(processes.length)}><Lines label="Machines">{processes.slice(0, MOST).map(({ name, calls, stopped }) => <Line key={name} name={<Named kind="worker" bad={stopped}>{name}</Named>} figure={stopped ? "Silent" : say.rate(total(calls) / about.seen.map.minutes)} bad={stopped} to={{ is: "worker", name }} />)}</Lines></About>}
      <Neighbours {...about} title="Works on" side="from" />
      {!trouble && <Neighbours {...about} title="Leans on" side="to" />}
    </Beside>
  );
}

/** What a worker that went silent took and never gave back. */
const InHands = ({ held, now }: { held: readonly { id: string; since: number; queue: string }[]; now: number }) => held.length > 0 && <About title="In its hands" actions={<RunButton id={held[0]!.id} about={held[0]!.queue} verb="requeue" on={{ job: held[0]!.queue, stands: "held" }} kind="primary">Hand over</RunButton>}><Lines label="In its hands">{held.slice(0, MOST).map(({ id, queue, since }) => <Line key={id} name={<Named kind="run">{queue}</Named>} figure={lasts(since, now)} to={{ is: "run", id }} />)}</Lines></About>;

/* ---- Who calls it, what it calls ---- */

function Neighbours({ seen: { map, places }, place, onPick, title, side }: Told & { title: string; side: "from" | "to" }) {
  const rows = useMemo(() => {
    const own = (id: string) => id === place.id || places.get(id)?.in === place.id;
    const [here, there] = side === "to" ? (["from", "to"] as const) : (["to", "from"] as const);
    const all = new Map<string, { one: Place; calls: number; failed: number }>();
    for (const { calls, failed, ...ends } of map.ribbons) {
      if (!own(ends[here]) || own(ends[there])) continue;
      const found = places.get(ends[there]);
      // The service, not each of its modules, and the database, not each of its tables.
      const one = found && ((found.kind === "module" && place.kind !== "table") || found.kind === "table" ? places.get(found.in!) : found);
      if (!one) continue;
      const known = all.get(one.id) ?? { one, calls: 0, failed: 0 };
      all.set(one.id, { one, calls: known.calls + calls, failed: known.failed + failed });
    }
    return [...all.values()].toSorted((a, b) => b.calls - a.calls);
  }, [map, places, place, side]);
  if (!rows.length) return null;
  return (
    <About title={title} sum={rows.length > MOST ? say.count(rows.length) : "a minute"}>
      <Lines label={title}>{rows.slice(0, MOST).map(({ one, calls, failed }) => <Line key={one.id} name={<Named kind={shapeOf(one)} bad={Boolean(one.trouble)}>{one.name}</Named>} state={failed >= calls * 0.05 && failed > 0 ? `${say.share(failed / calls)} failed` : undefined} figure={say.rate(calls / map.minutes)} onPress={() => onPick(one.id)} />)}</Lines>
    </About>
  );
}

const isOf = ({ kind, id, name }: Place) => (route: MapRoute) => (kind === "module" ? route.module === id : route.service === name);
function Routes({ seen: { map }, place }: Told) {
  const rows = map.routes.filter(isOf(place));
  if (!rows.length) return null;
  return <About title="Routes" sum={rows.length > MOST ? say.count(rows.length) : undefined}><Lines label="Routes">{rows.slice(0, MOST).map(({ method, route, calls, failed }) => <Line key={`${method} ${route}`} name={<Ident lead={method}>{route || "not found"}</Ident>} figure={failed > calls * 0.05 ? `${say.share(failed / calls)} failed` : say.rate(calls / map.minutes)} bad={failed > calls * 0.05} to={{ is: "route", method, route }} />)}</Lines></About>;
}

function WhatIsAsked({ place }: { place: Place }) {
  const sql = place.kind !== "cache";
  const [callee, table] = place.kind === "table" ? [nameIn(place.id).split("/")[0]!, place.id.slice(place.id.indexOf("/") + 1)] : [nameIn(place.id), undefined];
  const asked = useScoped(mapAskedFn, { callee, ...(table !== undefined && { table }) });
  const title = sql ? "Statements" : "Commands";
  return <Answer of={asked} waiting={<About title={title} sum="p95"><Lines label={title} waiting={4} /></About>}>{(rows) => (rows.length === 0 ? <About title={title}><Empty>Nothing in the last hour</Empty></About> : <About title={title} sum="p95"><Lines label={title}>{rows.slice(0, MOST).map((row) => { const line = { name: sql ? <CodeLine lang="sql">{row.name.replace(/\s+/g, " ").trim()}</CodeLine> : <Ident>{row.name}</Ident>, figure: say.read(say.length(row.p95)) }; return sql && row.hash !== "0" ? <Line key={row.hash} {...line} to={{ is: "query", hash: row.hash }} /> : <Line key={row.name} {...line} />; })}</Lines></About>)}</Answer>;
}

/* ---- What is followed ---- */

/** What is asked for in the address and was not seen in this period. */
const NotSeen = ({ name, onClose }: { name: string; onClose: () => void }) => <Beside place={{ id: "", kind: "service" }} title={name} figures={[]} onClose={onClose}><Empty>Not seen in this period</Empty></Beside>;

/** A route or a thing, from stop to stop. */
export function AboutWay({ asked, title, isRoute, now, onClose, onPick }: { asked: Asked<Way | null>; title: string; isRoute: boolean; now: number; onClose: () => void; onPick: (id: string) => void }) {
  const way = asked.data;
  if (way === null) return <NotSeen name={title} onClose={onClose} />;
  const trouble = way?.trouble;
  return (
    <Beside place={{ id: "", kind: isRoute ? "service" : "queue", trouble: trouble && { at: trouble.at, says: "Blocked" } }} title={isRoute ? <Ident>{title}</Ident> : titleOf(way?.title ?? title)} onClose={onClose}
      actions={way ? way.trace && <ButtonLink render={<Go {...toOf({ is: "trace", id: way.trace })} />}>Open</ButtonLink> : <Hole w={56} as="control" />}
      figures={way ? [{ id: "took", label: isRoute ? "Usual" : "Took", ...say.read(say.took(way.took || null)) }, { id: "runs", label: isRoute ? "Requests read" : "Runs", value: say.count(way.runs) }, ...(trouble ? [{ id: "trouble", label: trouble.says, value: lasts(trouble.at, now), tone: "bad" as const }] : [])] : 2}>
      <About title="Stops" sum={way && say.count(way.stops.length)}>
        <Answer of={asked} waiting={<Lines label="Stops" waiting={5} />}>{(found) => <Lines label="Stops">{found?.stops.map((stop, i) => <Line key={`${stop.id} ${i}`} name={<Named kind={stop.id.startsWith("class:") ? "class" : shapeOf({ id: stop.id, kind: kindIn(stop.id) })} bad={stop.failed}>{stop.name}</Named>} note={stop.waited ? "waited" : undefined} figure={say.read(say.length(stop.took))} bad={stop.failed} onPress={() => onPick(stop.id)} />)}</Lines>}</Answer>
      </About>
    </Beside>
  );
}
