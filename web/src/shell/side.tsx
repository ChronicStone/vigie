import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { lazy, type ReactNode, type RefObject, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLayouts } from "@web/lib/definitions.ts";
import { menuOf, type MenuPart } from "../definitions/menu.ts";
import { Avatar, Button, glide, Hidden, Hole, type Kind, Menu, MenuChoice, MenuItem, MenuLine, PixelCaret, PixelIcon, useMore, usePlan } from "../kit/index.ts";
import * as say from "@web/lib/say.ts";
import { projectHere, projects } from "@web/lib/project.ts";
import { useScope } from "@web/lib/scope.ts";
import type { ShellData } from "./data.ts";
import { Go, useGo } from "./go.tsx";
import { Mark } from "./mark.tsx";
import { EVERY, type Place, PLACES, SETTINGS, type View, whereIs, YOU } from "./places.ts";
import { sessionQuery } from "./session.ts";
import { useSettingsRows } from "./settings-rows.ts";
import { drawn } from "../kit/shortcut.ts";
import css from "./side.module.css";
import { setTheme, useThemeChoice, type Choice } from "./theme.ts";

const NewProject = lazy(() => import("../settings/project-dialogs.tsx").then((dialogs) => ({ default: dialogs.NewProject })));

/** The menu as it stood the last time, by its places: a name the project gave is not kept, only that there was one. */
type Stood = { title?: string | true; items: (string | null)[] }[];
const OWN = new Set(PLACES.map(({ title }) => title));
type Part = Omit<MenuPart<Place>, "title"> & { title?: string | true; toCome: number };
const standing = (stood: Stood): Part[] => stood.map(({ title, items }) => ({
  title,
  items: items.flatMap((label) => EVERY.find((place) => place.label === label) ?? []).map((place) => ({ place })),
  toCome: items.filter((label) => label === null).length,
}));

const THEMES: { value: Choice; label: string }[] = [{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "Same as the computer" }];

/** The project, the search, the places, and you. In Settings its rows are those of Settings. On a narrow screen only the icons are drawn, on a phone it is the menu. */
export function Side({ shell, phone = false, onFind, onLeave }: { shell: ShellData | undefined; phone?: boolean; onFind: () => void; /** A place was chosen. */ onLeave?: () => void }) {
  const isSettings = useLocation({ select: ({ pathname }) => whereIs(pathname)?.place === SETTINGS });
  // One menu takes the place of the other: it comes from its side. The first one of all is simply there.
  const [first] = useState(isSettings);
  const [slides, setSlides] = useState(false);
  if (first !== isSettings && !slides) setSlides(true);
  useLeft();
  const comes = slides ? (isSettings ? "" : "back") : undefined;
  return (
    <div className={css.side} data-phone={phone || undefined}>
      <Project onLeave={onLeave} />
      <button type="button" className={css.find} onClick={onFind}>
        <PixelIcon kind="find" size={13.5} plain />
        <span className={css.words}>Search</span>
        <span className={css.key} aria-hidden="true">{drawn("mod+K")}</span>
      </button>
      {isSettings ? <Settings comes={comes} onLeave={onLeave} /> : <Places shell={shell} comes={comes} onLeave={onLeave} />}
      <Person name={shell?.me.name} signsOut={shell?.mode === "server"} isSettings={isSettings} onLeave={onLeave} />
    </div>
  );
}

function Places({ shell, comes, onLeave }: { shell: ShellData | undefined; comes: string | undefined; onLeave?: () => void }) {
  const path = useLocation({ select: ({ pathname }) => pathname });
  const at = whereIs(path);
  const { layouts, known, failing } = useLayouts();
  const said = useMemo(() => menuOf(PLACES, layouts), [layouts]);
  const isKnown = known || failing;
  const stood = usePlan<Stood | null>("places", known ? said.map(({ title, items }) => ({ title: title && (OWN.has(title) ? title : true), items: items.map((item) => ("place" in item ? item.place.label : null)) })) : undefined, null);
  const parts: Part[] = isKnown || !stood ? said.map((part) => ({ ...part, toCome: 0 })) : standing(stood);
  // What the project put here is nearer to the page than the place that would hold it.
  const own = parts.flatMap(({ items }) => items).find((item) => "link" in item && (path === item.link.to || path.startsWith(`${item.link.to}/`)));
  // The page of an entity is in its own row or under Flows, and only the definitions say which: until they are here, or while they do not come, no row is lit for another. None is for a kind the project does not have.
  const [, isOne, entity = ""] = path.split("/");
  const isOpen = isOne !== "entities" || (known && !failing && Object.hasOwn(layouts.entities, decodeURIComponent(entity)));
  // The definitions may move every group, and a menu never moves under the pointer: until they are here it stands as it did the last time, and the first time of all it is not drawn.
  const rows = useRows(path, isKnown);
  useUnfolds(rows, at?.place.to);
  return (
    <nav ref={rows} className={css.rows} data-waits={(!isKnown && !stood) || undefined} data-slides={comes} aria-label="Places">
      {parts.map(({ title, items, toCome }, i) => (
        <Group key={i} title={title} toCome={toCome}>
          {items.map((item) => {
            // An entity, a dashboard or a way out that the project's definitions put here.
            if ("link" in item) return <Row key={item.link.to} {...item.link} isHere={item === own} onLeave={onLeave} />;
            const { place } = item;
            const n = place.count ? (shell?.badges[place.count.of] ?? 0) : 0;
            return <Row key={place.label} label={place.label} to={place.to} kind={place.kind} views={place.views} isHere={isOpen && place === at?.place && !own} view={at?.view} count={n > 0 && <b className={css.count} data-wrong={place.count?.wrong}>{say.count(n)}<Hidden>{` ${place.count!.says}`}</Hidden></b>} onLeave={onLeave} />;
          })}
        </Group>
      ))}
    </nav>
  );
}

/** In a low window the last rows are under the edge, which says so. The open one never is, also when the definitions move it. */
function useRows(path: string, isKnown = true) {
  const rows = useRef<HTMLElement>(null);
  useMore(rows);
  useEffect(() => { void rows.current?.querySelector("[aria-current]")?.closest("li")?.scrollIntoView({ block: "nearest" }); }, [path, isKnown]);
  return rows;
}

/** A place that opens shows its pages, and the one that is left puts its own away: what stands under them goes to its new place, and is not suddenly there. */
function useUnfolds(rows: RefObject<HTMLElement | null>, open: string | undefined) {
  const stood = useRef({ open, tops: new Map<Element, number>() });
  useLayoutEffect(() => {
    // A group goes as a whole, a row from where it was in its group.
    const tops = new Map([...rows.current!.querySelectorAll<HTMLElement>("section, section > ul > li")].map((one) => [one, one.offsetTop - (one.closest("li")?.closest("section")?.offsetTop ?? 0)]));
    if (stood.current.open !== open) for (const [one, top] of tops) { const was = stood.current.tops.get(one) ?? top; if (was !== top) glide(one, `translateY(${was - top}px)`); }
    stood.current = { open, tops };
  });
}

/** Where one was before Settings, for the way back. */
let left: { label: string; to: string; search?: Record<string, unknown> } = { label: "Home", to: "/" };
function useLeft() {
  const [path, search] = [useLocation({ select: ({ pathname }) => pathname }), useLocation({ select: (location) => location.search })];
  useEffect(() => {
    const place = whereIs(path)?.place;
    if (place !== SETTINGS) left = { label: place?.label ?? "the page before", to: path, search };
  }, [path, search]);
}

function Settings({ comes, onLeave }: { comes: string | undefined; onLeave?: () => void }) {
  const path = useLocation({ select: ({ pathname }) => pathname });
  const at = whereIs(path)?.view;
  const [adds, setAdds] = useState(false);
  const rows = useRows(path);
  return (
    <nav ref={rows} className={css.rows} data-slides={comes} aria-label={SETTINGS.label}>
      <Go to={left.to} search={left.search} className={css.row} aria-label={`${SETTINGS.label}, back to ${left.label}`} title={`Back to ${left.label}`} onClick={onLeave}><PixelIcon kind="back" size={13.5} plain /><span className={css.words}>{SETTINGS.label}</span></Go>
      {useSettingsRows().map(({ title, rows: its, toCome, adds: mayAdd }, i) => (
        <Group key={i} title={title} toCome={toCome} end={mayAdd && <Button kind="act" onClick={() => setAdds(true)}>New</Button>}>
          {its.map(({ label, to, kind, isOff }) => <Row key={to} label={label} to={to} kind={kind} isHere={to === at?.to || path === to || path.startsWith(`${to}/`)} count={isOff && <small className={css.count}>Archived</small>} onLeave={onLeave} />)}
        </Group>
      ))}
      {adds && <Suspense fallback={null}><NewProject onClose={() => setAdds(false)} /></Suspense>}
    </nav>
  );
}

function Group({ title, toCome, end, children }: { /** True while its name is on its way. */ title?: string | true; toCome: number; end?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title === true ? undefined : title}>
      {title && <header className={css.title}><span aria-hidden="true">{title === true ? <Hole w={64} /> : title}</span>{end}</header>}
      <ul>
        {children}
        {Array.from({ length: toCome }, (_, at) => <li key={`to come ${at}`} aria-hidden="true"><span className={css.row}><Hole w={13} /><span className={css.words}><Hole w={96} /></span></span></li>)}
      </ul>
    </section>
  );
}

/** One place, and under the one that is open its pages, on a rail. */
function Row({ label, to, kind, out, views, view, count, isHere, onLeave }: { label: string; to: string; kind: Kind; /** It leaves Vigie. */ out?: true; views?: readonly View[]; /** The page that is open. */ view?: View; count?: ReactNode; isHere: boolean; onLeave?: () => void }) {
  const inside = <><PixelIcon kind={kind} size={13.5} plain /><span className={css.words}>{label}</span>{count}</>;
  if (out) return <li><a href={to} className={css.row} title={label} target="_blank" rel="noreferrer">{inside}</a></li>;
  return (
    <li data-open={(isHere && views) ? "" : undefined}>
      <Go to={to} className={css.row} aria-current={isHere ? (views ? "true" : "page") : undefined} title={label} onClick={onLeave}>{inside}</Go>
      {isHere && views && <ul className={css.pages} aria-label={label}>{views.map((one) => <li key={one.to}><Go to={one.to} className={css.page} aria-current={one === view ? "page" : undefined} onClick={onLeave}>{one.label}</Go></li>)}</ul>}
    </li>
  );
}

/** Whose Vigie this is: the way home. With several projects, the way to the others. */
function Project({ onLeave }: { onLeave?: () => void }) {
  const session = useQuery(sessionQuery);
  const { env } = useScope();
  const go = useGo();
  // As the server says them now: a project renamed in Settings has its new name here too.
  const several = session.data?.projects ?? projects();
  const project = several.find(({ id }) => id === projectHere()?.id);
  const name = project?.name ?? "Vigie";
  const said = <><Mark size={20} /><span className={css.words}>{name}</span></>;
  if (several.length < 2) return <Go to="/" className={css.project} aria-label={`${name}, home`} onClick={onLeave}>{said}</Go>;
  const open = (id: string) => {
    onLeave?.();
    const next = several.find((one) => one.id === id)!;
    if (next !== project) go("/", { project: next.slug, env: next.environments.some(({ key }) => key === env) ? env : undefined, svc: undefined });
  };
  return (
    <Menu trigger={<button type="button" className={css.project} aria-label={`${name}, change the project`}>{said}<span className={css.end}><PixelCaret /></span></button>}>
      <MenuChoice label="Projects" hideLabel options={several.map((one) => ({ value: one.id, label: one.name }))} value={project?.id ?? null} onChange={open} />
    </Menu>
  );
}

async function signOut() {
  await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  location.assign("/login");
}

function Person({ name, signsOut, isSettings, onLeave }: { /** Undefined until the server has said who this is. */ name: string | undefined; signsOut: boolean; isSettings: boolean; onLeave?: () => void }) {
  const theme = useThemeChoice();
  const go = useGo();
  const open = (to: string, search?: Record<string, unknown>) => () => { go(to, search); onLeave?.(); };
  return (
    <footer className={css.foot}>
      <Menu side="top" trigger={<button type="button" className={css.person}><Hidden>{name ? `${name}, account and theme` : "Account and theme"}</Hidden><Avatar name={name ?? ""} /><span className={css.words} aria-hidden="true">{name ?? <Hole w={88} />}</span></button>}>
        <MenuItem onSelect={open(YOU.to)}>Account</MenuItem>
        <MenuItem onSelect={open(SETTINGS.to)}>Settings</MenuItem>
        <MenuItem onSelect={open("/services/connect")}>Connect an app</MenuItem>
        <MenuItem onSelect={open("/settings/agents", { connect: true })}>Connect an agent</MenuItem>
        <MenuItem onSelect={() => window.dispatchEvent(new Event("vigie:keys"))}>Keyboard</MenuItem>
        <MenuLine />
        <MenuChoice label="Theme" options={THEMES} value={theme} onChange={setTheme} />
        {signsOut && <><MenuLine /><MenuItem onSelect={() => void signOut()}>Sign out</MenuItem></>}
      </Menu>
      <Go to={SETTINGS.to} className={css.settings} aria-label={SETTINGS.label} aria-current={isSettings ? "true" : undefined} title={SETTINGS.label} onClick={onLeave}><PixelIcon kind="settings" size={13.5} plain /></Go>
    </footer>
  );
}
