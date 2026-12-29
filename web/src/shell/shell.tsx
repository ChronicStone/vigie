import { Outlet, useLocation, useMatches, useRouter, useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { errorStatus } from "@web/lib/api.ts";
import { projectHere, strangerIn } from "@web/lib/project.ts";
import { environments, type RootSearch, useScope } from "@web/lib/scope.ts";
import { Button, Empty, Kit, usePlan } from "../kit/index.ts";
import { usePopups } from "../kit/later.ts";
import { Place } from "../kit/place.ts";
import { BarSlots, TopBar } from "./bar.tsx";
import { isSilent, useShellData } from "./data.ts";
import { useGo, useStep } from "./go.tsx";
import { Keys } from "./keys.tsx";
import { Notices } from "./notices.tsx";
import css from "./shell.module.css";
import { Side } from "./side.tsx";
import { useTheme } from "./theme.ts";

/** The same list on every render: the top bar keeps it, and a new one each time would draw for ever. */
const NO_SERVICES: readonly string[] = [];

const AskPanel = lazy(() => import("../ask/panel.tsx"));
/** Neither is on the page when it opens. They come with the menus, right after it. */
const FirstDay = lazy(() => import("./first-day.tsx"));
const Finder = lazy(() => import("./finder.tsx"));
const PhoneMenu = lazy(() => import("./phone-menu.tsx"));

/** Everything around a page. The page itself scrolls inside it, so the bar and the places never move. */
export function Shell() {
  const theme = useTheme();
  useEffect(() => {
    // What the browser draws itself, such as its scrollbars, follows the same choice.
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return <Kit theme={theme}><Frame /></Kit>;
}

function Frame() {
  const [finding, setFinding] = useState(false);
  // Open on the page where it was opened: any other page closes it, the back button too.
  const [menuOn, setMenuOn] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  // What was typed in the search, when there was something. Once opened, what was said stays while the panel is closed.
  const [asked, setAsked] = useState<{ question?: string }>();
  const { env } = useScope();
  const shell = useShellData();
  // Known from the last time: the menu of the bar has its place before they come.
  const services = usePlan(`services ${env}`, shell.data?.services, NO_SERVICES);
  const drawn = usePopups() !== null;
  const path = useLocation({ select: (location) => location.pathname });
  const find = useCallback(() => { setMenuOn(null); setFinding((open) => !open); }, []);
  const isSettings = path.startsWith("/settings");
  const stranger = strangerIn(useSearch({ strict: false }) as RootSearch);
  // No app ever sent here: a page that reads what comes has one thing to say, and all of them the same.
  const readsLive = useMatches({ select: (matches) => matches.at(-1)?.staticData.tools?.includes("live") ?? false });
  const isFirstDay = readsLive && shell.data !== undefined && isSilent(shell.data);
  const content = useRef<HTMLElement>(null);

  useEffect(() => {
    const ask = (event: Event) => { setAsked({ question: (event as CustomEvent<string | undefined>).detail }); setAsking(true); };
    window.addEventListener("vigie:ask", ask);
    window.addEventListener("vigie:palette", find);
    return () => {
      window.removeEventListener("vigie:ask", ask);
      window.removeEventListener("vigie:palette", find);
    };
  }, [find]);
  // Another page: what had the focus is gone. The Tab key goes on in the page, not from the top of the menu. The first page of a visit starts at the top.
  const router = useRouter();
  useEffect(() => router.subscribe("onRendered", ({ fromLocation, pathChanged }) => {
    if (fromLocation && pathChanged && document.activeElement === document.body) content.current?.focus({ preventScroll: true });
  }), [router]);
  useEffect(() => {
    if (shell.error && errorStatus(shell.error) === 401) location.assign(`/login?${new URLSearchParams({ next: location.pathname + location.search })}`);
  }, [shell.error]);

  return (
    <BarSlots>
      {(setTools, alone) => (
        <div className={css.shell} data-tight={alone || undefined}>
          <a className={css.skip} href="#main" onClick={(event) => { event.preventDefault(); content.current?.focus(); }}>Skip to the page</a>
          <aside className={css.side}><Side shell={shell.data} onFind={find} /></aside>
          <div className={css.page}>
            <TopBar services={services} isFirstDay={isFirstDay} setTools={setTools} onMenu={() => setMenuOn(path)} />
            <main id="main" ref={content} tabIndex={-1} className={css.sheet} data-scroll-restoration-id="page">
              {stranger ? <Stranger {...stranger} /> : <Place value={isSettings ? "settings" : "page"}><Suspense fallback={null}>{isFirstDay ? <FirstDay /> : <Outlet />}</Suspense></Place>}
            </main>
            <Notices shell={shell.data} at={shell.dataUpdatedAt} error={shell.error} retry={() => void shell.refetch()} />
          </div>
          {(drawn || menuOn === path || finding) && (
            <Suspense fallback={null}>
              <PhoneMenu open={menuOn === path} onOpenChange={(open) => setMenuOn(open ? path : null)} shell={shell.data} onFind={find} />
              <Finder open={finding} onOpenChange={setFinding} shell={shell.data} />
            </Suspense>
          )}
          <Keys onFind={find} />
          {asked && <Suspense fallback={null}><AskPanel asked={asked} open={asking} onClose={() => setAsking(false)} /></Suspense>}
        </div>
      )}
    </BarSlots>
  );
}

/** A link to an environment or a project that is gone, or that this person may not open. Said, never replaced by another one's numbers. */
function Stranger({ kind, name }: { kind: "project" | "environment"; name: string }) {
  const [step, go] = [useStep(), useGo()];
  const [first] = environments();
  const project = projectHere()!;
  const open = kind === "project" ? () => go("/", { project: project.slug, env: undefined, svc: undefined }) : () => step({ env: first!.key });
  return <Empty kind="find" action={<Button kind="primary" onClick={open}>{`Open ${kind === "project" ? project.name : first!.label}`}</Button>}>{`No ${kind} ${name} here`}</Empty>;
}
