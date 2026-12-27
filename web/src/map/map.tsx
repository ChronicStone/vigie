import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { TrafficMap } from "@server/api/map.ts";
import type { Way } from "@server/api/map-ways.ts";
import { mapWaysFn, routeWayFn, thingWayFn, trafficMapFn } from "@web/fns/map.ts";
import { useScoped } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Answer, asStep, Button, Ends, IconButton, Menu, MenuItem, MenuLine, nameWidth, PixelIcon, Read, Split, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { BarTools } from "../shell/bar.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { Coming, laidOf, type Laid } from "./coming.tsx";
import { flowOf, pathOf, sheetOf, type Band, type Flow, type Row, type Sheet } from "./flow.ts";
import css from "./map.module.css";
import { Lists } from "./phone.tsx";
import { AboutPlace, AboutWay, NotSeen, PlaceToCome } from "./rail.tsx";
import { type Inks, Ribbons, type Trip } from "./ribbons.ts";
import { lasts, titleOf } from "./words.ts";

/** Where the reader is, all of it in the address. */
export interface Where {
  /** The service that is open, when there are several. */
  in?: string;
  /** What the rail is about: a place of the map. */
  pick?: string;
  /** "shop-api GET /v1/orders" */
  way?: string;
  /** "order:order_7781" */
  thing?: string;
}
type Step = (patch: Where) => void;

export function MapPage({ where, step }: { where: Where; step: Step }) {
  const phone = useNarrow();
  const asked = useScoped(trafficMapFn, {});
  const now = useScope().to;
  const close = () => step(where.pick ? { pick: undefined } : { way: undefined, thing: undefined });
  const followed = where.way ? routeOf(where.way).title : where.thing ? titleOf(where.thing) : null;
  const waits = (
    <Split label={LABEL} rail={where.pick ? <PlaceToCome id={where.pick} onClose={close} /> : followed ? <AboutWay title={followed} isRoute={Boolean(where.way)} now={now} onClose={close} /> : null} open={false} onClose={close}>
      <div className={css.room} data-phone={phone || undefined}>{phone ? <Lists onPick={() => {}} /> : <Coming />}</div>
    </Split>
  );
  return (
    <div className={css.page}>
      <BarTools><Follow followed={followed} now={now} onFollow={(next) => step({ way: undefined, thing: undefined, pick: undefined, ...next })} /></BarTools>
      <Answer of={asked} waiting={waits}>{(map) => (map.places.length ? <Loaded map={map} where={where} step={step} onClose={close} phone={phone} /> : <Nothing one="request" part="request" kind="service" waiting={<Coming still />} />)}</Answer>
    </div>
  );
}
const LABEL = "What is followed";
/** "shop-api GET /v1/orders" */
function routeOf(way: string) {
  const [service = "", method = "", ...rest] = way.split(" ");
  const route = rest.join(" ");
  return { service, method, route, title: `${method} ${route}` };
}

/* ---- The sheet: boxes that React writes, ribbons that a canvas draws. ---- */

/** In the face it is drawn in: a name of code is wider than words. */
const measured = () => {
  const pen = document.createElement("canvas").getContext("2d")!;
  pen.font = "500 14px 'Host Grotesk Variable', system-ui, sans-serif";
  return (text: string) => nameWidth(text) ?? pen.measureText(text).width;
};

/** The room the drawing has: the rail and the window change it. */
function useRoom() {
  const room = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const measure = useCallback(() => {
    const { clientWidth: width = 0, clientHeight: height = 0 } = room.current ?? {};
    setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const seen = new ResizeObserver(measure);
    seen.observe(room.current!);
    void document.fonts.load("500 14px 'Host Grotesk Variable'").then(() => setSize((was) => ({ ...was })));
    return () => seen.disconnect();
  }, [measure]);
  return [room, size] as const;
}

function Drawing({ sheet, held, trip, onPick, onLeave, onClose }: { sheet: Sheet; /** What stays lit. */ held: ReadonlySet<string> | null; trip: Trip | null; onPick: (row: Row | Band) => void; onLeave: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [bands, squares] = [useRef<HTMLCanvasElement>(null), useRef<HTMLCanvasElement>(null)];
  const drawn = useRef<Ribbons | null>(null);
  const pointed = useRef<string | null>(null);
  const look = useCallback(() => {
    const id = pointed.current;
    const lit = id && sheet.rows.has(id) ? pathOf(sheet, id) : id ? pathOfBand(sheet, id) : held;
    drawn.current?.light(lit);
    for (const one of box.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []) one.toggleAttribute("data-dim", lit !== null && !lit.has(one.dataset.row!));
  }, [sheet, held]);

  useEffect(() => {
    const inks = [...box.current!.querySelectorAll<HTMLElement>("[data-paint]")];
    let read: Inks | null = null;
    const inkOf = (paint: keyof Inks) => { const one = inks.find(({ dataset }) => dataset.paint === paint); return one ? getComputedStyle(one).color : ""; };
    const ribbons = new Ribbons(bands.current!, squares.current!, () => (read ??= { blue: inkOf("blue"), red: inkOf("red"), lit: inkOf("lit") }));
    drawn.current = ribbons;
    // The canvas knows no variable: when the theme changes the inks are read again.
    const seen = new MutationObserver(() => { read = null; ribbons.recolour(); });
    seen.observe(document.documentElement, { attributes: true });
    const kit = box.current!.closest("[data-kit]");
    if (kit) seen.observe(kit, { attributes: true });
    return () => { seen.disconnect(); ribbons.destroy(); drawn.current = null; };
  }, [bands, squares]);
  useLayoutEffect(() => drawn.current?.show(sheet), [sheet]);
  useEffect(() => { drawn.current?.show(sheet); look(); }, [sheet, look]);
  useEffect(() => drawn.current?.follow(trip), [trip]);

  const point = (target: EventTarget) => {
    const id = target instanceof Element ? (target.closest<HTMLElement>("[data-row]")?.dataset.row ?? null) : null;
    if (id === pointed.current) return;
    pointed.current = id;
    look();
  };
  /* The arrows: up and down in a column, across along the ribbons. */
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") { (event.target as HTMLElement).blur(); return onLeave(); }
    const way = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!way) return;
    event.preventDefault();
    const here = sheet.rows.get((event.target as HTMLElement).dataset.row ?? "");
    const all = [...sheet.rows.values()];
    const middle = (row: Row) => row.y + row.h / 2;
    const next = !here ? all.find(({ column }) => column === 1)
      : way[1] ? all.filter((row) => row.column === here.column && (middle(row) - middle(here)) * way[1]! > 1).toSorted((a, b) => Math.abs(middle(a) - middle(here)) - Math.abs(middle(b) - middle(here)))[0]
      : (sheet.ribbons.filter((one) => (way[0]! > 0 ? one.from : one.to) === here.id).toSorted((a, b) => Number(b.bad) - Number(a.bad) || b.rate - a.rate).map((one) => sheet.rows.get(way[0]! > 0 ? one.to : one.from)!)[0]
        ?? all.filter(({ column }) => (column - here.column) * way[0]! > 0).toSorted((a, b) => Math.abs(a.column - here.column) - Math.abs(b.column - here.column) || Math.abs(middle(a) - middle(here)) - Math.abs(middle(b) - middle(here)))[0]);
    if (next) box.current!.querySelector<HTMLElement>(`[data-row="${CSS.escape(next.id)}"]`)?.focus();
  };
  return (
    <div ref={box} className={css.sheet} role="group" aria-label="Map" style={{ width: sheet.width }} onPointerMove={(event) => point(event.target)} onPointerLeave={() => point(box.current!)} onFocus={(event) => { if (event.target.matches(":focus-visible")) point(event.target); }} onBlur={() => point(box.current!)} onKeyDown={move} onClick={(event: MouseEvent<HTMLDivElement>) => { if (event.target === event.currentTarget) onLeave(); }}>
      <canvas ref={bands} /><canvas ref={squares} />
      {(["blue", "red", "lit"] as const).map((ink) => <i key={ink} data-paint={ink} hidden />)}
      {sheet.bands.map((band) => (
        <div key={band.id} className={css.band} data-alone={band.title === undefined || undefined} style={{ left: band.x, top: band.y, width: band.w }}>
          {band.title !== undefined && (
            <header>
              <button type="button" data-row={band.id === "queues" || band.id === "code" ? undefined : band.id} onClick={() => onPick(band)}><PixelIcon kind={band.icon} /><b>{band.title}</b><i>{band.aside}</i></button>
              {band.closes && <IconButton kind="quiet" icon="close" label="All services" onClick={onClose} />}
            </header>
          )}
          {band.rows.map((row) => (
            <button key={row.id} type="button" className={css.row} data-row={row.id} data-bad={row.bad || undefined} aria-label={`${row.name} ${row.figure}`} style={{ height: row.h }} onClick={() => onPick(row)}>
              {band.title === undefined && <PixelIcon kind={band.icon} bad={row.bad} />}{row.cut ? <span title={row.name} data-line=""><Ends as={asStep(band.icon)}>{row.name}</Ends></span> : <span><Read as={asStep(band.icon)}>{row.name}</Read></span>}{" "}<i>{row.figure}</i>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
/** All the rows of a store, and all that reads them. */
const pathOfBand = (sheet: Sheet, id: string) => new Set([id, ...(sheet.bands.find((band) => band.id === id)?.rows ?? []).flatMap((row) => [...pathOf(sheet, row.id)])]);

/** What is followed, as ribbons: those between the rows it stopped at, in the order it came to them. */
export function tripOf(way: Way, flow: Flow, sheet: Sheet): { lit: Set<string>; trip: Trip } {
  const seats = new Map<string, number>();
  const seat = (id: string, at: number) => { const row = sheet.rowOf.get(id); if (row && !seats.has(row)) seats.set(row, at); };
  for (const { service, route } of way.asked) { const module = flow.map.routes.find((one) => one.service === service && one.route === route)?.module; if (module) seat(flow.seat(module) ?? module, -1); }
  for (const stop of way.stops) seat(stop.id, stop.at);
  // A worker says which service it is of, not which process: the one that works on the queues of this.
  for (const { from, to } of sheet.ribbons) if (seats.has(from) && sheet.rows.get(from)?.column === 2 && sheet.rows.get(to)?.column === 3) seat(sheet.rows.get(to)!.holds[0]!, (seats.get(from) ?? 0) + 0.5);
  const hops = sheet.ribbons.filter(({ from, to }) => seats.has(from) && seats.has(to)).toSorted((a, b) => seats.get(a.to)! - seats.get(b.to)! || a.x0 - b.x0);
  return { lit: new Set([...seats.keys(), ...hops.map(({ id }) => id)]), trip: { hops: hops.map(({ id }) => id), stuck: Boolean(way.trouble) } };
}

function Loaded({ map, where, step, onClose, phone }: { map: TrafficMap; where: Where; step: Step; onClose: () => void; phone: boolean }) {
  const go = useGo();
  const { to: now, env } = useScope();
  const [room, size] = useRoom();
  const flow = useMemo(() => flowOf(map, where.in), [map, where.in]);
  const measure = useMemo(() => measured(), []);
  const sheet = useMemo(() => (size.width && !phone ? sheetOf(flow, { ...size, measure }) : null), [flow, size, phone, measure]);
  usePlan<Laid | undefined>(`map ${env}`, sheet ? laidOf(sheet, size.width) : undefined, undefined);

  const { service, method, route } = routeOf(where.way ?? "");
  const routeWay = useScoped(routeWayFn, { service, method, route }, { enabled: Boolean(where.way), refetchInterval: false });
  const thingWay = useScoped(thingWayFn, { thing: where.thing ?? "" }, { enabled: Boolean(where.thing), refetchInterval: false });
  const asked = where.way ? routeWay : where.thing ? thingWay : null;
  const way = asked?.data ?? null;

  const pick = where.pick && flow.places.has(where.pick) ? flow.places.get(where.pick)! : null;
  const followed = useMemo(() => (way && sheet ? tripOf(way, flow, sheet) : null), [way, flow, sheet]);
  const held = useMemo(() => {
    if (!sheet) return null;
    if (pick) { const row = sheet.rowOf.get(pick.id); return row ? (sheet.rows.has(row) ? pathOf(sheet, row) : pathOfBand(sheet, row)) : null; }
    return followed?.lit ?? null;
  }, [sheet, pick, followed]);

  // Beside the rail a wide drawing slides: what was picked stays in sight.
  const picked = pick && sheet?.rows.get(sheet.rowOf.get(pick.id) ?? "");
  const [left, right] = picked ? [picked.x, picked.x + picked.w] : [0, 0];
  useEffect(() => {
    const box = room.current;
    if (right && box) box.scrollLeft = Math.min(left - 12, Math.max(box.scrollLeft, right + 12 - box.clientWidth));
  }, [left, right, size.width, room]);

  const select = (id: string) => step({ pick: id === where.pick ? undefined : id });
  const press = (one: Row | Band) => {
    if ("rows" in one) return one.id === "queues" ? go("/jobs") : one.id === "code" ? (flow.service ? select(flow.service.id) : go("/services/list")) : select(one.id);
    if (one.list) return go(...listOf(one.list));
    if (flow.places.get(one.id)?.kind === "service" && flow.several && one.id !== flow.service?.id) return step({ in: one.id, pick: undefined });
    select(one.id);
  };
  const title = where.way ? `${method} ${route}` : titleOf(where.thing ?? "");
  const about = { title, isRoute: Boolean(where.way), now, onClose };
  const rail = pick ? <AboutPlace key={pick.id} flow={flow} place={pick} now={now} onPick={select} onClose={onClose} />
    : asked ? <Answer of={asked} waiting={<AboutWay {...about} />}>{(found) => (found ? <AboutWay way={found} {...about} onPick={(id) => flow.places.has(id) && select(id)} /> : <NotSeen name={title} onClose={onClose} />)}</Answer>
    : null;
  return (
    <Split label={pick?.name ?? LABEL} rail={rail} open={rail !== null} onClose={onClose}>
      <div ref={room} className={css.room} data-phone={phone || undefined}>
        {phone ? <Lists flow={flow} onPick={select} /> : sheet && <Drawing sheet={sheet} held={held} trip={pick ? null : (followed?.trip ?? null)} onPick={press} onLeave={() => { if (where.pick || way) onClose(); }} onClose={() => step({ in: undefined, pick: undefined })} />}
      </div>
    </Split>
  );
}

const listOf = (address: string): [string, Record<string, string>?] => { const [to = "", query] = address.split("?"); return query ? [to, Object.fromEntries(new URLSearchParams(query))] : [to]; };

/** What can be followed: first what waits now, then the routes. */
function Follow({ followed, now, onFollow }: { followed: string | null; now: number; onFollow: (next: Pick<Where, "way" | "thing">) => void }) {
  const ways = useScoped(mapWaysFn, {});
  if (followed) return <Button icon="close" onClick={() => onFollow({})}><Read>{followed}</Read></Button>;
  if (ways.data && !ways.data.things.length && !ways.data.routes.length) return null;
  return (
    <Menu align="end" trigger={<Button caret>Follow a request</Button>}>
      {ways.data?.things.map((one) => <MenuItem key={one.thing} aside={`${one.held ? "blocked" : "waits"} ${lasts(one.at, now)}`} onSelect={() => onFollow({ thing: one.thing })}>{titleOf(one.thing)}</MenuItem>)}
      {Boolean(ways.data?.things.length && ways.data.routes.length) && <MenuLine />}
      {ways.data?.routes.map((one) => <MenuItem key={`${one.service} ${one.method} ${one.route}`} aside={say.length(one.p95)} onSelect={() => onFollow({ way: `${one.service} ${one.method} ${one.route}` })}><Read>{`${one.method} ${one.route}`}</Read></MenuItem>)}
    </Menu>
  );
}
