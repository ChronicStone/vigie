import { useLocation, useMatches, useParams, useSearch } from "@tanstack/react-router";
import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, ButtonLink, type ButtonKind, copyText, Crumbs, Hidden, Icon, IconButton, type Kind, Live, Menu, MenuCheck, MenuEnd, MenuItem, MenuLine, Page, Range, Tag, useCopied, useMore } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { clock, day, days, times } from "@web/lib/say.ts";
import { rememberRange, RANGES, useScope, useSetScope, type Range as Length } from "@web/lib/scope.ts";
import css from "./bar.module.css";
import { EnvironmentHere } from "./env.tsx";
import { Go, useStep } from "./go.tsx";
import { nameOf, SETTINGS, whereIs, type Place, type View } from "./places.ts";

/** What the top bar offers on a page. */
type Tool = "services" | "period" | "live";
declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    tools?: readonly Tool[];
  }
}
const NONE: readonly Tool[] = [];
/** Under this the bar keeps the search and the period, and the rest goes to its More menu. Its own room, not the window: the menu has a part of it. */
const SHORT = 950;
/** On a phone some pages have no room for the name of the environment: then none says it, and the bar has one shape. */
const PHONE = 600;
/** With less than this the name of a phone's page says nothing: "Req…". */
const NAME = 96;
/** More than --k-bar, less than two. */
const ONE_LINE = 72;

/** Where a page stands when it is not in the list its place opens with. */
interface Up { label: string; to: string }
interface Slots { /** After every tool: the white button of a list, and the one More menu when the bar folds. */ end: HTMLElement | null; setEnd: (element: HTMLElement | null) => void; /** The page says its name itself, and it is on the screen. */ named: boolean; name: string | null; setName: (name: string | null) => void; /** What it is, for how its name is read. */ kind: Kind | undefined; setKind: (kind: Kind | undefined) => void; /** Its state, in one word. */ tag: string; setTag: (tag: string) => void; up: Up | null | undefined; setUp: (up: Up | null | undefined) => void; /** The page draws its own name there. */ here: HTMLElement | null; setHere: (element: HTMLElement | null) => void; drawn: boolean; setDrawn: (drawn: boolean) => void; tools: HTMLElement | null; /** How many pieces the page itself put in the bar. */ own: number; setOwn: (change: (own: number) => number) => void; /** The page is being changed: only its own buttons are there. */ alone: boolean; setAlone: (alone: boolean) => void; /** The page has a More menu of its own, which takes what does not fit in the bar. */ menus: number; setMenus: (change: (menus: number) => number) => void; /** What the bar offers here. */ rest: Rest | null; setRest: (rest: Rest | null) => void; /** No room for the lists beside the name. */ short: boolean; setShort: (short: boolean) => void; /** No room for everything it offers: the rest is in its More menu. */ folds: boolean; setFolds: (folds: boolean) => void; /** The page has a "Copy link" of its own, which can also freeze it. */ /** How the page itself copies its link. */ copies: (() => void) | null; setCopies: (copies: (() => void) | null) => void; /** The page answers only for some of the services. */ only: readonly string[] | null; setOnly: (only: readonly string[] | null) => void }
interface Rest { tools: readonly Tool[]; services: readonly string[] }
const Bar = createContext<Slots | null>(null);

export function BarSlots({ children }: { children: (setTools: (element: HTMLElement | null) => void, /** The page is being changed. */ alone: boolean) => ReactNode }) {
  const [name, setName] = useState<string | null>("");
  const [kind, setKind] = useState<Kind>();
  const [tag, setTag] = useState("");
  const [up, setUp] = useState<Up | null>();
  const [here, setHere] = useState<HTMLElement | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [own, setOwn] = useState(0);
  const [alone, setAlone] = useState(false);
  const [menus, setMenus] = useState(0);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const [named, setNamed] = useState(false);
  const page = useMemo(() => ({ Menu: HeadMenu, setNamed }), []);
  const [rest, setRest] = useState<Rest | null>(null);
  const [short, setShort] = useState(false);
  const [folds, setFolds] = useState(false);
  const [copies, setCopies] = useState<(() => void) | null>(null);
  const [only, setOnly] = useState<readonly string[] | null>(null);
  return <Bar value={{ name, setName, kind, setKind, tag, setTag, up, setUp, here, setHere, drawn, setDrawn, tools, own, setOwn, alone, setAlone, menus, setMenus, end, setEnd, named, rest, setRest, short, setShort, folds, setFolds, copies, setCopies, only, setOnly }}><Page value={page}>{children(setTools, alone)}</Page></Bar>;
}

/** The page is about one thing: this is its name, in the top bar and in the browser's tab. Undefined while it is not known: the bar says already what it is one of. */
export function PageName({ children, kind, tag = "", up }: { children: string | undefined; /** The icon of its header says how its name is read: `kind="database"` for a query. */ kind?: Kind; /** Its state, in one word: "Draft". */ tag?: string; /** The list it is one of, when no tab leads there: "Orders", before "Order 7781". null when nothing is above it. */ up?: Up | null }) {
  const bar = use(Bar);
  const [setName, setKind, setTag, setUp] = [bar?.setName, bar?.setKind, bar?.setTag, bar?.setUp];
  const { label, to } = up ?? {};
  const alone = up === null;
  // Before the first image of the page: the bar never says the name of its list for one image, then its own.
  useLayoutEffect(() => {
    setName?.(children ?? null);
    return () => setName?.("");
  }, [setName, children]);
  useLayoutEffect(() => {
    setKind?.(kind);
    return () => setKind?.(undefined);
  }, [setKind, kind]);
  useLayoutEffect(() => {
    setTag?.(tag);
    return () => setTag?.("");
  }, [setTag, tag]);
  useLayoutEffect(() => {
    if (alone) setUp?.(null);
    else if (label && to) setUp?.({ label, to });
    return () => setUp?.(undefined);
  }, [setUp, alone, label, to]);
  return null;
}

/** Under a place, a list of one kind whose name is pressed to go to another kind. `children` are drawn after the place, `name` is what the browser's tab says. */
export function BarName({ name, children }: { name: string; children: ReactNode }) {
  const { here, setDrawn, setName } = use(Bar) ?? {};
  useLayoutEffect(() => {
    setDrawn?.(true);
    return () => setDrawn?.(false);
  }, [setDrawn]);
  useLayoutEffect(() => {
    setName?.(name);
    return () => setName?.("");
  }, [setName, name]);
  return here ? createPortal(children, here) : null;
}

/** A page that can be frozen copies its link itself: with its own button, and from the More menu where the bar has no room for one. */
export function OwnLink({ onPress, children }: { onPress: () => void; children: string }) {
  const setCopies = use(Bar)?.setCopies;
  const press = useRef(onPress);
  useLayoutEffect(() => { press.current = onPress; });
  useLayoutEffect(() => {
    setCopies?.(() => () => press.current());
    return () => setCopies?.(null);
  }, [setCopies]);
  return <span className={css.wide}><Button onClick={onPress}>{children}</Button></span>;
}

/** The services a page has something to say of, when they are not all of them: the menu of the bar offers no other. */
export function BarServices({ of }: { /** Undefined while they are not known: then no service is offered. */ of: readonly string[] | undefined }) {
  const setOnly = use(Bar)?.setOnly;
  const said = of?.join("\n") ?? "";
  useLayoutEffect(() => {
    setOnly?.(said ? said.split("\n") : NO_SERVICE);
    return () => setOnly?.(null);
  }, [setOnly, said]);
  return null;
}
const NO_SERVICE: readonly string[] = [];

/** False for the image or two in which another place was pressed and its code comes: the bar has its name already, and what this page put there leaves first. */
function useIsHere() {
  const at = useLocation({ select: (location) => whereIs(location.pathname)?.place.to });
  const [mine] = useState(at);
  return at === mine;
}

/** Buttons of this page only, before the ones every page has. */
export function BarTools({ alone = false, last = false, children }: { /** Instead of them: the page is being changed. */ alone?: boolean; /** After them, on the edge: the one white button of a list. */ last?: boolean; children: ReactNode }) {
  const isHere = useIsHere();
  const { tools, end, setOwn, setAlone } = use(Bar) ?? {};
  useLayoutEffect(() => {
    if (!alone) return;
    setAlone?.(true);
    return () => setAlone?.(false);
  }, [alone, setAlone]);
  useLayoutEffect(() => {
    setOwn?.((own) => own + 1);
    return () => setOwn?.((own) => own - 1);
  }, [setOwn]);
  const place = last ? end : tools;
  return place && isHere ? createPortal(children, place) : null;
}

/** What a phone does without when the name of the page has no room. */
export function BarSpare({ children }: { children: ReactNode }) {
  const setOwn = use(Bar)?.setOwn;
  // It can come after the page did: the bar measures its room again.
  useLayoutEffect(() => {
    setOwn?.((own) => own + 1);
    return () => setOwn?.((own) => own - 1);
  }, [setOwn]);
  return <span className={css.spare}>{children}</span>;
}

/** The way out of what is being changed, right before the white button. The arrow of a phone leaves too. */
export function BarLeave({ to, onPress, children = "Cancel" }: { /** Its page, or what it does here. */ to?: string; onPress?: () => void; children?: string }) {
  return <BarSpare>{to ? <ButtonLink render={<Go to={to} />}>{children}</ButtonLink> : <Button onClick={onPress}>{children}</Button>}</BarSpare>;
}

/** What one makes on this page: the last thing of the bar. On a phone it is a plus, so the name of the page and the others keep their room. */
export function BarNew({ kind = "primary", whole = false, to, onPress, children }: { kind?: ButtonKind; /** The bar holds so little that its words have room on a phone. */ whole?: boolean; /** Its page, or what it does here. */ to?: string; onPress?: () => void; /** "New alert" */ children: string }) {
  const said = useNarrow() && !whole ? <><Icon name="plus" size={16} /><Hidden>{children}</Hidden></> : children;
  return <BarTools last><span className={css.new} data-whole={whole || undefined}>{to ? <ButtonLink kind={kind} render={<Go to={to} />}>{said}</ButtonLink> : <Button kind={kind} onClick={onPress}>{said}</Button>}</span></BarTools>;
}

/** The one More menu of a page. Where the bar folds it is the last thing in it, and what no longer fits there is at its end: a page never has two. */
function OnlyMenu({ children }: { children: ReactNode }) {
  const { setMenus, end, rest, folds } = use(Bar) ?? {};
  const isHere = useIsHere();
  const hasLink = useHasLink();
  const { custom } = useScope();
  useLayoutEffect(() => {
    setMenus?.((menus) => menus + 1);
    return () => setMenus?.((menus) => menus - 1);
  }, [setMenus]);
  if (!folds || !end) return children;
  return isHere && createPortal(<MenuEnd value={rest && (hasLink || hasRest(rest, custom)) ? <RestItems {...rest} /> : null}>{children}</MenuEnd>, end);
}

/** The menu of the thing a page is about, from its header. */
function HeadMenu({ waits, children }: { waits: boolean; children: ReactNode }) {
  const { folds } = use(Bar) ?? {};
  // What the bar gave up is known before the thing is.
  return folds ? <OnlyMenu>{waits ? <Known>{children}</Known> : children}</OnlyMenu> : children;
}
const Known = ({ children }: { children: ReactNode }) => (use(MenuEnd) ? <Menu align="end" trigger={<IconButton icon="more" label="More" />}>{null}</Menu> : children);

/** The More menu of a page, inside its BarTools. */
export const BarMenu = ({ children }: { children: ReactNode }) => <OnlyMenu><Menu align="end" trigger={<IconButton icon="more" label="More" />}>{children}</Menu></OnlyMenu>;

export function TopBar({ services: all, isFirstDay, setTools, onMenu }: { services: readonly string[]; /** Nothing ever came: there is no period to choose, nor anything to follow. */ isFirstDay?: boolean; setTools: (element: HTMLElement | null) => void; onMenu: () => void }) {
  const { name, tag, setEnd, own = 0, alone = false, menus = 0, setRest, short, setShort, folds, setFolds, only, copies, here, drawn } = use(Bar) ?? {};
  const services = only ?? all;
  const bar = useRef<HTMLElement>(null);
  /** A long period or many buttons take the room of the others. Nothing in the bar is cut: tools go to the More menu, then the tabs of a page to a line of their own, then a chosen period is its days, then the name of the environment goes, whose square stays. On a phone a chosen period is its clock, and what the page can spare goes too, for its name. */
  const fold = useCallback(() => {
    const row = bar.current;
    if (!row) return;
    const is = (name: "short" | "folds" | "bare" | "terse" | "tight", on: boolean) => { row.toggleAttribute(`data-${name}`, on); return on; };
    const { paddingLeft, paddingRight } = getComputedStyle(row);
    // Where the pages of a place have a line of their own the row can break: then they stand lower than one bar.
    const isPast = () => [...row.querySelectorAll(`:scope > :not(.${css.tabs}) :is(a, button)`)].some((one) => one.getBoundingClientRect().right > row.getBoundingClientRect().right - parseFloat(paddingRight) + 0.5);
    const isOver = () => row.scrollWidth > row.clientWidth || isPast() || [...row.querySelectorAll<HTMLElement>(`:scope > .${css.tabs}`)].some((line) => line.offsetTop > ONE_LINE);
    is("bare", false);
    const small = is("short", row.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) <= SHORT);
    is("folds", small);
    const over = is("folds", small || isOver());
    setFolds?.(over);
    setShort?.(is("short", small || isOver()));
    const isPhone = row.clientWidth <= PHONE;
    is("bare", isPhone);
    is("terse", false);
    is("tight", false);
    const title = [...row.querySelectorAll("h1")].find((one) => getComputedStyle(one).position !== "absolute");
    // By their boxes: a letter that lacks half a pixel is cut too, and a whole number does not say it.
    const isNameless = () => title !== undefined && title.clientWidth < NAME && (title.firstElementChild ?? title).getBoundingClientRect().width > title.getBoundingClientRect().width;
    // The way back is a word, and a word has no end to give: it would run under what follows it.
    const way = row.querySelector(":scope > nav");
    const isCramped = () => isOver() || isNameless() || (way !== null && way.scrollWidth > way.clientWidth);
    if (is("terse", isCramped()) && !isPhone) is("bare", isCramped());
    is("tight", isPhone && isNameless());
  }, [setFolds, setShort]);
  useLayoutEffect(() => {
    if (!bar.current) return;
    const room = new ResizeObserver(fold);
    room.observe(bar.current);
    return () => room.disconnect();
  }, [fold]);
  const path = useLocation({ select: (location) => location.pathname });
  const hasLink = useHasLink();
  const page = useMatches({ select: (matches) => matches.at(-1)?.staticData });
  const at = whereIs(path);
  const tools = (isFirstDay ? undefined : page?.tools) ?? NONE;
  const tabs = at && !at.one && at.place.views ? at.place : null;
  useEffect(() => setRest?.({ tools, services }), [setRest, tools, services]);
  const { env, custom, from, to, services: chosen } = useScope();
  useLayoutEffect(fold, [fold, short, path, tools, services, own, hasLink, alone, menus, name, here, drawn, tag, env, custom, from, to, chosen]);
  // What the figures are read in ends the bar, at the same place on every page. Without a period the buttons of the page do, where there is room for them.
  const ends = [
    <span key="own" className={css.own}>{hasLink && !copies && <span className={css.wide}><CopyLink /></span>}<span className={`${css.own} ${css.tools}`} ref={setTools} /></span>,
    <span key="read in" className={css.own}><EnvironmentHere /><Tools tools={alone ? NONE : tools} services={services} merged={menus > 0} /></span>,
  ];
  return (
    <header ref={bar} className={css.bar} data-short={short ? "" : undefined} data-folds={folds ? "" : undefined} data-tabs={tabs ? "" : undefined} data-list={at && !at.one && !(at.place === SETTINGS && name !== "") ? "" : undefined}>
      <span className={css.menu}><IconButton kind="quiet" icon="menu" label="Menu" onClick={onMenu} /></span>
      <Title at={at} />
      {tabs && <Pages key={tabs.to} place={tabs} view={at?.view} />}
      {at?.one && tag && <Tag tone="quiet">{tag}</Tag>}
      <span className={css.space} />
      {folds || tools.includes("period") ? ends : ends.toReversed()}
      <span className={css.own} ref={setEnd} />
    </header>
  );
}

function Title({ at }: { at: ReturnType<typeof whereIs> }) {
  const { name: said, kind, up, drawn, named, setHere } = use(Bar) ?? {};
  const params = useParams({ strict: false }) as Record<string, string | undefined>;
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const place = at?.place.label ?? (said || "Vigie");
  const isSettings = at?.place === SETTINGS && !at.one;
  const name = drawn || isSettings ? said : at?.one ? said || nameOf(params, search) : "";
  useEffect(() => {
    const words = [name || (at?.view && at.view.label !== "List" ? at.view.label : ""), up === null ? "" : (up?.label ?? place)].filter(Boolean);
    document.title = `${words.join(" · ")} · Vigie`;
  }, [name, place, up, at?.view]);
  if (!at) return <Crumbs>{place}</Crumbs>;
  const to = ({ label, to: address }: Up) => ({ label, render: <Go to={address} /> });
  if (drawn) return <><Crumbs up={[to(at.place)]} /><span ref={setHere} className={css.here} /></>;
  if (isSettings) return at.view && (name || name === null) ? <Crumbs up={up === null ? [] : [to(at.view)]} named={named} coming>{name ?? undefined}</Crumbs> : <Crumbs>{at.view?.label ?? place}</Crumbs>;
  if (!name) return at.view ? <Crumbs within={to(at.place)}>{at.view.label}</Crumbs> : <Crumbs>{place}</Crumbs>;
  if (up === null) return <Crumbs kind={kind}>{name}</Crumbs>;
  if (up) return <Crumbs up={[to(up)]} kind={kind} named={named}>{name}</Crumbs>;
  // The list it is one of, unless that is what the place opens on.
  const list = at.view && at.view.to !== at.place.to ? [to(at.view)] : [];
  return <Crumbs up={[to(at.place), ...list]} kind={kind} named={named}>{name}</Crumbs>;
}

/** The pages of the open place, where the sidebar has no room for them. Each has its own address, so these are links. */
function Pages({ place, view }: { place: Place; view: View | undefined }) {
  const row = useRef<HTMLElement>(null);
  useMore(row);
  // The row slides: the page you are on is never past its edge.
  useLayoutEffect(() => {
    const here = row.current?.querySelector<HTMLElement>("[aria-current]");
    if (here) row.current!.scrollLeft = here.offsetLeft - (row.current!.clientWidth - here.offsetWidth) / 2;
  }, [view]);
  return (
    <nav ref={row} className={css.tabs} aria-label={place.label}>
      {place.views!.map((one) => <Go key={one.to} to={one.to} className={css.tab} aria-current={one === view ? "page" : undefined}>{one.label}</Go>)}
    </nav>
  );
}

/** The shortest first. Three of them are on the bar, the others in its menu. */
const PERIODS = [{ value: "15m", label: "15 min", name: "Last 15 minutes" }, { value: "1h", label: "1 h", name: "Last hour", usual: true }, { value: "6h", label: "6 h", name: "Last 6 hours", usual: true }, { value: "24h", label: "24 h", name: "Last 24 hours", usual: true }, { value: "7d", label: "7 days", name: "Last 7 days" }, { value: "30d", label: "30 days", name: "Last 30 days" }] as const satisfies readonly { value: Length; label: string; name: string; usual?: true }[];

const axisLabel = (at: number, span: number) => (span > 2 * 86_400_000 ? day(at) : clock(at));
/** An hour alone is one of today. */
const dayBefore = (at: number, span: number) => (axisLabel(at, span) === day(at) || new Date(at).toDateString() === new Date().toDateString() ? "" : `${day(at)} `);
const isOneDay = (from: number, to: number) => new Date(from).toDateString() === new Date(to).toDateString();
/** Across a midnight both days are said, or a whole day reads "19:02 to 19:02". */
function spanSaid(from: number, to: number) {
  const span = to - from;
  const sameDay = isOneDay(from, to);
  const end = `${sameDay || axisLabel(to, span) === day(to) ? "" : `${day(to)} `}${axisLabel(to, span)}`;
  const start = `${sameDay || axisLabel(from, span) === day(from) ? dayBefore(from, span) : `${day(from)} `}${axisLabel(from, span)}`;
  return `${start} to ${end}`;
}
const chosenOf = (services: string) => (services ? services.split(",") : []);
const hasRest = ({ tools, services }: Rest, custom: boolean) => tools.some((tool) => tool === "live" || (tool === "period" && custom) || (tool === "services" && services.length > 1));

/** Every page about one thing can be sent to someone. A new one is not there yet. */
function useHasLink() {
  const path = useLocation({ select: (location) => location.pathname });
  const { copies, alone = false, name, drawn } = use(Bar) ?? {};
  // It comes with the page, which says its name, and not with the press: for an image it would stand among the tools of the page before, then slide.
  return !alone && (Boolean(copies) || Boolean(name) && !drawn && Boolean(whereIs(path)?.one) && !/\/(new|connect)$/.test(path));
}
function CopyLink() {
  const [said, copy] = useCopied();
  return <Button onClick={() => copy(location.href)}>{said || "Copy link"}</Button>;
}

/** What the bar has no room for, in a menu. */
function RestItems({ tools, services }: Rest) {
  const hasLink = useHasLink();
  const copies = use(Bar)?.copies;
  const scope = useScope();
  const set = useSetScope();
  const step = useStep();
  const chosen = chosenOf(scope.services);
  const has = (tool: Tool) => tools.includes(tool);
  const some = chosen.length > 0 || (has("services") && services.length > 1);
  return (
    <>
      {hasLink && <MenuItem onSelect={() => (copies ? copies() : copyText(location.href))}>Copy link</MenuItem>}
      {has("period") && scope.custom && <MenuItem onSelect={() => step({ from: undefined, to: undefined })}>Reset zoom</MenuItem>}
      {has("live") && <MenuCheck on={scope.live} onChange={(on) => set({ live: on || undefined })}>Live</MenuCheck>}
      {some && <>{has("live") && <MenuLine />}<ServiceItems services={services} /></>}
    </>
  );
}

function ServiceItems({ services }: { services: readonly string[] }) {
  const scope = useScope();
  const step = useStep();
  const chosen = chosenOf(scope.services);
  const pick = (service: string, on: boolean) => step({ svc: (on ? [...chosen, service] : chosen.filter((one) => one !== service)).join(",") || undefined });
  return (
    <>
      {services.map((service) => <MenuCheck key={service} on={chosen.includes(service)} onChange={(on) => pick(service, on)}>{service}</MenuCheck>)}
      {chosen.length > 0 && <><MenuLine /><MenuItem onSelect={() => step({ svc: undefined })}>All services</MenuItem></>}
    </>
  );
}

function Tools({ tools, services, merged }: Rest & { /** The page's own menu has the rest. */ merged: boolean }) {
  const scope = useScope();
  const step = useStep();
  const set = useSetScope();
  const chosen = chosenOf(scope.services);
  const hasLink = useHasLink();
  const has = (tool: Tool) => tools.includes(tool);
  // A page that does not offer the choice still says when one is on: it came with the link.
  const some = chosen.length > 0 || (has("services") && services.length > 1);
  // Another set of tools is another bar: nothing slides to the place of what is not there.
  const beside = has("period") ? "period" : "alone";
  return (
    <>
      {some && <span key={`services ${beside}`} className={css.wide}><Menu trigger={<Button caret>{chosen.length === 0 ? "All services" : chosen.length > 1 ? times(chosen.length, "service") : chosen[0]}</Button>}><ServiceItems services={services} /></Menu></span>}
      {/* Before the period, which stays where it is from a page to the next, live or not. */}
      <Live key={`live ${beside}`} on={has("live") ? scope.live : undefined} className={css.wide} onChange={(on) => set({ live: on || undefined })} />
      {has("period") && scope.custom && <span className={css.wide}><Button kind="quiet" onClick={() => step({ from: undefined, to: undefined })}>Reset zoom</Button></span>}
      {has("period") && (
        <Range
          options={PERIODS}
          value={scope.custom ? null : (scope.range as Length)}
          custom={scope.custom ? spanSaid(scope.from, scope.to) : undefined}
          days={scope.custom && !isOneDay(scope.from, scope.to) ? days(scope.from, scope.to) : undefined}
          onChange={(range) => { if (range in RANGES) rememberRange(range); step({ range, from: undefined, to: undefined }); }}
        />
      )}
      {!merged && (hasLink || chosen.length > 0 || hasRest({ tools, services }, scope.custom)) && <span className={css.narrow}><Menu align="end" trigger={<IconButton icon="more" label="More" />}><RestItems {...{ tools, services }} /></Menu></span>}
    </>
  );
}
