import { useLocation } from "@tanstack/react-router";
import { useState } from "react";
import type { Permission } from "@server/access/permissions.ts";
import { settingsMenuFn } from "../fns/settings.ts";
import { Button, Hole, Menu, MenuChoice, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { GROUPS, SETTINGS, whereIs, YOU, type Section } from "../shell/places.ts";
import css from "./nav.module.css";
import { NewProject } from "./project-dialogs.tsx";

interface Group { id: string; /** Undefined while it waits. */ title: string | undefined; /** So many whose names are on their way. */ toCome?: number; pages: { label: string; to: string; isOff?: boolean }[]; adds?: boolean }
const PROJECTS = "/settings/projects";

/** The groups in their order, without what this person may not open. Until the server has said, they are those of the last time. */
function useGroups(): Group[] {
  const { data } = useFn(settingsMenuFn, undefined, { staleTime: 60_000 });
  const plan = usePlan("the menu of Settings", data && { may: data.may, projects: data.projects.length, canCreate: data.canCreate }, { may: [], projects: 0, canCreate: false });
  const mine = (pages: readonly Section[]) => pages.filter(({ right }) => !right || plan.may.includes(right as Permission));
  return [
    { id: "company", title: data?.company, pages: mine(GROUPS.organisation) },
    { id: "connections", title: "Connections", pages: mine(GROUPS.connections) },
    { id: "projects", title: "Projects", toCome: data ? 0 : plan.projects, pages: (data?.projects ?? []).map(({ slug, name, archived }) => ({ label: name, to: `${PROJECTS}/${slug}`, isOff: archived })), adds: plan.canCreate },
    { id: "data", title: "Data", pages: mine(GROUPS.data) },
    { id: "you", title: "You", pages: [YOU] },
  ].filter(({ pages, adds, toCome }) => pages.length || adds || toCome);
}

/** The menu inside Settings: a column beside the page, and one list over it where there is no room for two. */
export function SettingsMenu() {
  const groups = useGroups();
  const path = useLocation({ select: ({ pathname }) => pathname });
  const go = useGo();
  const [adds, setAdds] = useState(false);
  const pages = groups.flatMap((group) => group.pages);
  const here = pages.find(({ to }) => path === to || path.startsWith(`${to}/`));
  const add = groups.some((group) => group.adds) && <Button kind="act" onClick={() => setAdds(true)}>New</Button>;
  return (
    <>
      <nav className={css.menu} aria-label={SETTINGS.label}>
        {groups.map(({ id, title, pages: own, adds: mayAdd, toCome }) => (
          <section key={id} aria-label={title}>
            <header><span>{title ?? <Hole w={72} />}</span>{mayAdd && add}</header>
            {own.map((page) => <Go key={page.to} to={page.to} aria-current={page === here ? "page" : undefined} data-off={page.isOff || undefined}><span>{page.label}</span>{page.isOff && <small>Archived</small>}</Go>)}
            {Array.from({ length: toCome ?? 0 }, (_, i) => <span key={i} className={css.toCome} aria-hidden="true"><Hole w={72 + ((i * 23) % 40)} /></span>)}
          </section>
        ))}
      </nav>
      <div className={css.list}>
        <Menu trigger={<Button caret>{here?.label ?? whereIs(path)?.view?.label ?? SETTINGS.label}</Button>}>
          {groups.map(({ id, title = "", pages: own }) => <MenuChoice key={id} label={title} options={own.map(({ label, to }) => ({ label, value: to }))} value={here?.to ?? null} onChange={go} />)}
        </Menu>
        {path.startsWith(PROJECTS) && add}
      </div>
      {adds && <NewProject onClose={() => setAdds(false)} />}
    </>
  );
}
