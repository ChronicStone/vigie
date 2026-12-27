import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useMemo } from "react";
import { useLayouts } from "@web/lib/definitions.ts";
import { menuOf, type MenuLink, type MenuPart } from "../definitions/menu.ts";
import { Avatar, Hidden, Hole, Icon, Kbd, Menu, MenuChoice, MenuItem, MenuLine, PixelIcon, usePlan } from "../kit/index.ts";
import * as say from "@web/lib/say.ts";
import { projectHere, projects } from "@web/lib/project.ts";
import { environments, envLabel, useScope } from "@web/lib/scope.ts";
import type { ShellData } from "./data.ts";
import { Go, useGo, useStep } from "./go.tsx";
import { Mark } from "./mark.tsx";
import { type Place, PLACES, SETTINGS, whereIs, YOU } from "./places.ts";
import { sessionQuery } from "./session.ts";
import css from "./side.module.css";
import { setTheme, useThemeChoice, type Choice } from "./theme.ts";

/** The menu as it stood the last time, by its places: a name the project gave is not kept, only that there was one. */
type Stood = { titled: boolean; items: (string | null)[] }[];
const FLAT = PLACES.flat();
const standing = (stood: Stood): (Omit<MenuPart<Place>, "title"> & { title?: string | true; toCome: number })[] => stood.map(({ titled, items }) => ({
  ...(titled && { title: true as const }),
  items: items.flatMap((label) => FLAT.find((place) => place.label === label) ?? []).map((place) => ({ place })),
  toCome: items.filter((label) => label === null).length,
}));

const THEMES: { value: Choice; label: string }[] = [{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "Same as the computer" }];

/** The project, find, the eleven places, and you. On a narrow screen only the icons are drawn, on a phone it is the menu. */
export function Side({ shell, phone = false, onFind, onLeave }: { shell: ShellData | undefined; phone?: boolean; onFind: () => void; /** A place was chosen. */ onLeave?: () => void }) {
  const path = useLocation({ select: (location) => location.pathname });
  const here = whereIs(path)?.place;
  const { layouts, known, failing } = useLayouts();
  const said = useMemo(() => menuOf(PLACES, layouts), [layouts]);
  const isKnown = known || failing;
  const stood = usePlan<Stood | null>("places", known ? said.map(({ title, items }) => ({ titled: Boolean(title), items: items.map((item) => ("place" in item ? item.place.label : null)) })) : undefined, null);
  const parts = isKnown || !stood ? said.map((part) => ({ ...part, toCome: 0 })) : standing(stood);
  // What the project put here is nearer to the page than the place that would hold it.
  const own = parts.flatMap(({ items }) => items).find((item) => "link" in item && (path === item.link.to || path.startsWith(`${item.link.to}/`)));
  return (
    <div className={css.side} data-phone={phone || undefined}>
      <Project onLeave={onLeave} />
      <div className={css.finding}>
        <button type="button" className={css.find} onClick={onFind}>
          <Icon name="search" />
          <span className={css.words}>Find anything</span>
          <span className={css.key} aria-hidden="true"><Kbd keys="mod+K" /></span>
        </button>
      </div>
      {/* The definitions may move every group, and a menu never moves under the pointer: until they are here it stands as it did the last time, and the first time of all it is not drawn. */}
      <nav className={css.places} data-waits={(!isKnown && !stood) || undefined} aria-label="Places">
        {parts.map(({ title, items, toCome }, i) => (
          <ul key={i} aria-label={title === true ? undefined : title}>
            {title && <li className={css.title} aria-hidden="true">{title === true ? <Hole w={64} /> : title}</li>}
            {items.map((item) => {
              if ("link" in item) return (
                <li key={item.link.to}>
                  <OwnLink link={item.link} here={item === own} onLeave={onLeave} />
                </li>
              );
              const { place } = item;
              const count = place.count ? (shell?.badges[place.count.of] ?? 0) : 0;
              return (
                <li key={place.label}>
                  <Go to={place.to} className={css.place} aria-current={place === here && !own ? "page" : undefined} title={place.label} onClick={onLeave}>
                    <PixelIcon kind={place.kind} size={13.5} plain />
                    <span className={css.words}>{place.label}</span>
                    {count > 0 && <b className={css.count} data-wrong={place.count?.wrong}>{say.count(count)}<Hidden>{` ${place.count!.says}`}</Hidden></b>}
                  </Go>
                </li>
              );
            })}
            {Array.from({ length: toCome }, (_, at) => <li key={`to come ${at}`} aria-hidden="true"><span className={css.place}><Hole w={13} /><span className={css.words}><Hole w={96} /></span></span></li>)}
          </ul>
        ))}
      </nav>
      <Person name={shell?.me.name} signsOut={shell?.mode === "server"} onLeave={onLeave} />
    </div>
  );
}

/** An entity, a dashboard or a way out that the project's definitions put here. */
function OwnLink({ link: { label, to, kind, out }, here, onLeave }: { link: MenuLink; here: boolean; onLeave?: () => void }) {
  const inside = <><PixelIcon kind={kind} size={13.5} plain /><span className={css.words}>{label}</span></>;
  if (out) return <a href={to} className={css.place} title={label} target="_blank" rel="noreferrer">{inside}</a>;
  return <Go to={to} className={css.place} aria-current={here ? "page" : undefined} title={label} onClick={onLeave}>{inside}</Go>;
}

function Project({ onLeave }: { onLeave?: () => void }) {
  const session = useQuery(sessionQuery);
  const scope = useScope();
  const step = useStep();
  const go = useGo();
  // As the server says them now: a project renamed in Settings has its new name here too.
  const several = session.data?.projects ?? projects();
  const project = several.find(({ id }) => id === projectHere()?.id);
  const name = project?.name ?? "Vigie";
  return (
    <Menu trigger={<button type="button" className={css.project} aria-label={`${name} ${envLabel(scope.env)}, change the environment`}><Mark /><span className={`${css.words} ${css.names}`}><span>{name}</span>{" "}<small>{envLabel(scope.env)}</small></span><span className={css.end}><Icon name="updown" /></span></button>}>
      {several.length > 1
        ? several.map((one) => <MenuChoice key={one.id} label={one.name} options={one.environments.map(({ key, label }) => ({ value: key, label }))} value={one === project ? scope.env : null} onChange={(env) => { if (one === project) step({ env }); else go("/", { project: one.slug, env, svc: undefined }); onLeave?.(); }} />)
        : <MenuChoice label="Environment" options={environments().map(({ key, label }) => ({ value: key, label }))} value={scope.env} onChange={(env) => { step({ env }); onLeave?.(); }} />}
      <MenuLine />
      <MenuItem onSelect={() => { go("/services/connect"); onLeave?.(); }}>Connect an app</MenuItem>
    </Menu>
  );
}

async function signOut() {
  await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  location.assign("/login");
}

function Person({ name, signsOut, onLeave }: { /** Undefined until the server has said who this is. */ name: string | undefined; signsOut: boolean; onLeave?: () => void }) {
  const theme = useThemeChoice();
  const go = useGo();
  const open = (to: string, search?: Record<string, unknown>) => () => { go(to, search); onLeave?.(); };
  return (
    <Menu side="top" trigger={<button type="button" className={css.person}><Hidden>{name ? `${name}, settings and theme` : "Settings and theme"}</Hidden><Avatar name={name ?? ""} /><span className={css.words} aria-hidden="true">{name ?? <Hole w={88} />}</span><span className={css.end}><Icon name="settings" /></span></button>}>
      <MenuItem onSelect={open(YOU.to)}>Account</MenuItem>
      <MenuItem onSelect={open(SETTINGS.to)}>Settings</MenuItem>
      <MenuItem onSelect={open("/settings/agents", { connect: true })}>Connect an agent</MenuItem>
      <MenuItem onSelect={() => window.dispatchEvent(new Event("vigie:keys"))}>Keyboard</MenuItem>
      <MenuLine />
      <MenuChoice label="Theme" options={THEMES} value={theme} onChange={setTheme} />
      {signsOut && <><MenuLine /><MenuItem onSelect={() => void signOut()}>Sign out</MenuItem></>}
    </Menu>
  );
}
