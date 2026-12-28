import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import type { TrafficMap } from "@server/api/map.ts";
import type { Way } from "@server/api/map-ways.ts";
import { mapWaysFn, routeWayFn, thingWayFn, trafficMapFn } from "@web/fns/map.ts";
import { useScoped } from "@web/lib/api.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Answer, Block, Button, Hole, IconButton, Menu, MenuItem, MenuLine, Read, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Nothing } from "../shell/nothing.tsx";
import { Troubles } from "./block.tsx";
import type { View } from "./camera.ts";
import { type City, cityOf } from "./city.ts";
import { Coming, laidOf, type Laid } from "./coming.tsx";
import { FindPlace } from "./find.tsx";
import css from "./map.module.css";
import { type Plan, planOf } from "./plan.ts";
import { AboutPlace, AboutWay, NotSeen, PlaceToCome, type Seen } from "./sheet.tsx";
import { MapStage, type Stage } from "./stage.tsx";
import { lasts, titleOf } from "./words.ts";

/** Where the reader is, all of it in the address. */
export interface Where {
  /** What is read beside the map: a place of it. */
  pick?: string;
  /** "shop-api GET /v1/orders" */
  way?: string;
  /** "order:order_7781" */
  thing?: string;
  /** Where they left the canvas: "x,y,zoom". */
  at?: string;
}
type Step = (patch: Where, how?: "replace") => void;
const SHEET = 296;

export function MapPage({ where, step }: { where: Where; step: Step }) {
  const asked = useScoped(trafficMapFn, {});
  const close = () => step(where.pick ? { pick: undefined } : { way: undefined, thing: undefined });
  const waits = <Frame sheet={where.pick && <PlaceToCome id={where.pick} onClose={close} />} tag={<Hole w={88} as="tag" />}><Coming /></Frame>;
  return <Answer of={asked} waiting={waits}>{(map) => (map.places.length ? <Loaded map={map} where={where} step={step} onClose={close} /> : <Nothing one="request" part="request" kind="service" waiting={<Coming still />} />)}</Answer>;
}

/** The one block of the page: the unit of all its figures is said in its header, once. */
const Frame = ({ tag, actions, sheet, children }: { tag?: ReactNode; actions?: ReactNode; sheet?: ReactNode; children: ReactNode }) => (
  <Block list kind="steps" title="Calls a minute" tag={tag} actions={actions}><div className={css.page}>{children}{sheet && <aside className={css.sheet} aria-label="Beside the map">{sheet}</aside>}</div></Block>
);

/** "shop-api GET /v1/orders" */
function routeOf(way: string) {
  const [service = "", method = "", ...rest] = way.split(" ");
  const route = rest.join(" ");
  return { service, method, route, title: `${method} ${route}` };
}
const viewIn = (at?: string): View | null => { const [x, y, z] = (at ?? "").split(",").map(Number); return x !== undefined && y !== undefined && z ? { x, y, z } : null; };

/** The road of one block: who calls it, what it leans on, and through a worker only what is about it. */
export function roadOf({ ties, blockOf, shared, called }: City, { wires }: Plan, map: TrafficMap, id: string): Set<string> {
  const block = blockOf.get(id) ?? id;
  const lit = new Set([block]);
  const holds = (one: string) => blockOf.get(one) ?? one;
  const isHand = (one: string) => one.startsWith("worker:");
  const isQueue = (one: string) => one.startsWith("queue");
  /** The queues that ask this of whoever works on them. */
  const asks = new Set(map.through.filter(({ to }) => holds(to) === block).map(({ queue }) => holds(queue)));
  const wanted = new Set(map.through.filter(({ queue }) => (isQueue(id) && id !== block ? queue === id : holds(queue) === block)).map(({ to }) => holds(to)));
  const [before, behind] = [new Set(called.map((one) => one.block.id)), new Set(shared.map((one) => one.block.id))];
  const seen = new Set<string>();
  const take = (from: string, to: string) => { lit.add(from).add(to); seen.add(`${from}>${to}`); };
  for (const { from, to } of ties) {
    if (to === block) { take(from, to); if (isHand(from) && !isQueue(block)) for (const one of ties) if (one.to === from && asks.has(one.from)) take(one.from, from); }
    if (from === block) { take(from, to); if (isHand(to) && isQueue(block)) for (const one of ties) if (one.from === to && wanted.has(one.to)) take(to, one.to); }
  }
  // What went wrong has its own wire beside what still passes: that one tells it.
  const wrong = new Set(wires.filter(({ tone, from, to }) => tone === "bad" && seen.has(`${from}>${to}`)).map(({ from, to }) => `${from}>${to}`));
  for (const { id: wire, from, to, tone } of wires) {
    const ends = (from === "called" || to === "shared") && [...seen].some((one) => { const [a = "", b = ""] = one.split(">"); return from === "called" ? b === to && before.has(a) : a === from && behind.has(b); });
    if (ends || (seen.has(`${from}>${to}`) && (tone !== "blue" || !wrong.has(`${from}>${to}`)))) lit.add(wire);
  }
  return lit;
}

/** What is followed: the blocks it stopped at, and the wires between them. */
export function wayOf(way: Way, { blockOf }: City, { wires }: Plan): Set<string> {
  const lit = new Set([...way.asked.map(({ service }) => `service:${service}`), ...way.stops.map(({ id }) => id)].map((id) => blockOf.get(id.startsWith("class:") ? `service:${id.slice(6).split("/")[0]}` : id)).filter((id) => id !== undefined));
  for (const { id, from, to } of wires) if (lit.has(from) && lit.has(to)) lit.add(id);
  return lit;
}

function Loaded({ map, where, step, onClose }: { map: TrafficMap; where: Where; step: Step; onClose: () => void }) {
  const { to: now, env } = useScope();
  const narrow = useNarrow();
  const stage = useRef<Stage>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const seen = useMemo((): Seen => ({ map, places: new Map(map.places.map((place) => [place.id, place])) }), [map]);
  const city = useMemo(() => cityOf(map, open), [map, open]);
  const plan = useMemo(() => planOf(city), [city]);
  usePlan<Laid | undefined>(`map ${env}`, laidOf(city, plan), undefined);

  const { service, method, route } = routeOf(where.way ?? "");
  const routeWay = useScoped(routeWayFn, { service, method, route }, { enabled: Boolean(where.way), refetchInterval: false });
  const thingWay = useScoped(thingWayFn, { thing: where.thing ?? "" }, { enabled: Boolean(where.thing), refetchInterval: false });
  const asked = where.way ? routeWay : where.thing ? thingWay : null;
  const way = asked?.data ?? null;
  const pick = seen.places.get(where.pick ?? "");
  const lit = useMemo(() => (pick && city.blockOf.has(pick.id) ? roadOf(city, plan, map, pick.id) : way ? wayOf(way, city, plan) : null), [pick, city, plan, map, way]);

  const troubles = useMemo(() => map.places.filter(({ id, trouble }) => trouble && city.blockOf.has(id)).map(({ id }) => id), [map, city]);
  /** The first street where something is wrong, before what they all share. */
  const wrong = [...plan.boxes.keys()].find((id) => { const block = city.blocks.get(id)!; return !plan.shared.some(({ column }) => column.block.id === id) && (block.bad || block.rows.some(({ bad }) => bad)); });
  const busiest = city.streets.find((one) => one.service)?.service?.id ?? [...city.blocks.keys()][0] ?? null;
  // Where it opens is decided once: the same trouble tomorrow is not another beginning.
  const [first] = useState(() => viewIn(where.at) ?? city.blockOf.get(where.pick ?? "") ?? wrong ?? city.blockOf.get(troubles[0] ?? "") ?? busiest);
  const turn = useRef(-1);
  const next = () => { turn.current = (turn.current + 1) % troubles.length; const id = troubles[turn.current]!; stage.current?.to(city.blockOf.get(id)!); step({ pick: id }); };

  const select = useCallback((id: string) => step({ pick: id, way: undefined, thing: undefined }), [step]);
  const press = (id: string) => {
    if (seen.places.has(id)) return id === where.pick ? onClose() : select(id);
    // What is folded has its lines there.
    const block = city.blocks.get(id);
    if (block && id.startsWith("more:")) setOpen(new Set([...open, id]));
  };
  const title = where.way ? `${method} ${route}` : titleOf(where.thing ?? "");
  const about = { title, isRoute: Boolean(where.way), now, onClose };
  const sheet = pick ? <AboutPlace key={pick.id} seen={seen} place={pick} now={now} onPick={(id) => { select(id); stage.current?.to(city.blockOf.get(id) ?? id); }} onClose={onClose} />
    : asked && <Answer of={asked} waiting={<AboutWay {...about} />}>{(found) => (found ? <AboutWay way={found} {...about} onPick={(id) => seen.places.has(id) && select(id)} /> : <NotSeen name={title} onClose={onClose} />)}</Answer>;
  const followed = where.way || where.thing ? title : null;
  return (
    <Frame
      tag={troubles.length > 0 && <Troubles many={troubles.length} onNext={next} />}
      actions={<><FindPlace small={narrow} city={city} onFind={(id) => { select(id); stage.current?.to(city.blockOf.get(id)!); }} /><Follow small={narrow} followed={followed} now={now} onFollow={(to) => step({ way: undefined, thing: undefined, pick: undefined, ...to })} /></>}
      sheet={sheet}
    >
      <MapStage ref={stage} city={city} plan={plan} chosen={pick?.id} lit={lit} roadOf={(id) => roadOf(city, plan, map, id)} first={first} covered={sheet && !narrow ? SHEET : 0} onPick={press} onMore={(id) => setOpen(new Set([...open, id]))} onLeave={() => { if (pick || followed) onClose(); }} onView={({ x, y, z }) => step({ at: `${Math.round(x)},${Math.round(y)},${Math.round(z * 100) / 100}` }, "replace")} />
    </Frame>
  );
}

/** What can be followed: first what waits now, then the routes. */
function Follow({ small, followed, now, onFollow }: { small: boolean; followed: string | null; now: number; onFollow: (next: Pick<Where, "way" | "thing">) => void }) {
  const ways = useScoped(mapWaysFn, {});
  if (followed) return <Button icon="close" onClick={() => onFollow({})}><Read>{followed}</Read></Button>;
  if (ways.data && !ways.data.things.length && !ways.data.routes.length) return null;
  return (
    <Menu align="end" trigger={small ? <IconButton icon="more" label="Follow a request" /> : <Button>Follow a request</Button>}>
      {ways.data?.things.map((one) => <MenuItem key={one.thing} aside={`${one.held ? "blocked" : "waits"} ${lasts(one.at, now)}`} onSelect={() => onFollow({ thing: one.thing })}>{titleOf(one.thing)}</MenuItem>)}
      {Boolean(ways.data?.things.length && ways.data.routes.length) && <MenuLine />}
      {ways.data?.routes.map((one) => <MenuItem key={`${one.service} ${one.method} ${one.route}`} aside={say.length(one.p95)} onSelect={() => onFollow({ way: `${one.service} ${one.method} ${one.route}` })}><Read>{`${one.method} ${one.route}`}</Read></MenuItem>)}
    </Menu>
  );
}
