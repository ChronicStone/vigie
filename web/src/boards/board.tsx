import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearch } from "@tanstack/react-router";
import type { PeriodJson } from "../../../sdk/json/index.ts";
import type { Doc } from "../../../server/boards/steps.ts";
import { deleteDashboardFn } from "@web/fns/admin.ts";
import { boardFn, dropDraftFn, saveBoardFn, useVersionFn } from "@web/fns/boards.ts";
import { markersFn } from "@web/fns/sending.ts";
import { errorStatus, errorText, useAct, useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { projects } from "@web/lib/project.ts";
import { useScope, useSetScope, type RootSearch } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Button, ButtonLink, ChartGroup, Confirm, Empty, MenuItem, type ChartEvent, toast, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { OneShade } from "../question/inks.tsx";
import { ShareButton } from "../sharing/share.tsx";
import { BarMenu, BarTools, PageName } from "../shell/bar.tsx";
import { CopyToEdit, download } from "./elsewhere.tsx";
import { FIRST, type Plan, planOf, Reading, ToCome } from "./sheet.tsx";

// A dashboard is read a hundred times for each time it is changed: what changes it comes when it is opened.
const editor = () => import("./edit.tsx");
const Editing = lazy(async () => ({ default: (await editor()).Editing }));
const Versions = lazy(async () => ({ default: (await import("./versions.tsx")).Versions }));
const Rename = lazy(async () => ({ default: (await import("./dialogs.tsx")).Rename }));
const CopyTo = lazy(async () => ({ default: (await import("./dialogs.tsx")).CopyTo }));

export type BoardSearch = { edit?: true; /** Selected when the builder opens. */ chart?: string; /** The one that is looked at. */ version?: number };
type Move = (next: BoardSearch) => void;
export type Kept = { id: string; title: string; board: string; phone: string[] | null; period: PeriodJson | null; mine: boolean; /** 0: only a draft so far. */ version: number; draft: boolean };

/** A dashboard before anything is known of it, not even whether it is written in code: the places it had. */
export function BoardToCome({ id, title }: { id: string; title?: string }) {
  const plan = usePlan<Plan>(`board ${id}`, undefined, FIRST);
  const page = usePlan<{ title: string } | null>(`board page ${id}`, undefined, null);
  return <><PageName>{title ?? page?.title ?? "Dashboard"}</PageName><InPeriod><ToCome plan={plan} /></InPeriod></>;
}
/** The charts that are to come stand on the hours of the page, before there is a dashboard to hold them. */
function InPeriod({ children }: { children: ReactNode }) {
  const { from, to, custom } = useScope();
  return <ChartGroup period={[from, to]} now={custom ? undefined : to}>{children}</ChartGroup>;
}

/** A dashboard made on screen: read, and changed where it stands. */
export function Dashboard({ id, search, onSearch }: { id: string; search: BoardSearch; onSearch: Move }) {
  const asked = useFn(boardFn, { id }, { refetchInterval: false, staleTime: 30_000 });
  const board = asked.data?.id === id ? (asked.data as Kept) : undefined;
  const kept = useMemo(() => board && (JSON.parse(board.board) as Pick<Doc, "sheet" | "tiles">), [board]);
  const plan = usePlan(`board ${id}`, kept && planOf(kept, board?.phone ?? undefined), FIRST);
  const page = usePlan(`board page ${id}`, board && kept && { title: board.title, mine: board.mine, version: board.version, isEmpty: kept.sheet.length === 0 }, null);
  const scope = useScope();
  const set = useSetScope();
  const root = useSearch({ strict: false }) as RootSearch;
  // It opens on the period its author chose, until the reader or a link says another.
  const opens = board?.period && !root.range && !root.from ? board.period : undefined;
  useEffect(() => { if (opens) set({ range: opens }); }, [opens, set]);
  // The menu hardly moves: it is asked once, not at every tick of the clock.
  const markers = useFn(markersFn, { env: scope.env, from: scope.from, to: scope.to }, { refetchInterval: false });
  const events = useMemo<ChartEvent[]>(() => (markers.data ?? []).map(({ at, title: label }) => ({ at, label })).toSorted((a, b) => a.at - b.at), [markers.data]);
  const change = () => onSearch({ edit: true });
  const waiting = <><PageName>{page?.title ?? "Dashboard"}</PageName>{page && !search.edit && !search.version && <Tools id={id} page={page} onEdit={change} />}<ToCome plan={plan} /></>;
  if (asked.error && errorStatus(asked.error) === 404) return <><PageName>Dashboard</PageName><Empty behind={<InPeriod><ToCome plan={FIRST} /></InPeriod>} action={<ButtonLink render={<Go to="/dashboards" />}>All dashboards</ButtonLink>}>This dashboard is gone</Empty></>;
  return (
    <OneShade key={id}>
      <ChartGroup period={[scope.from, scope.to]} events={events} now={scope.custom ? undefined : scope.to} onZoom={(span) => { if (span) set({ from: Math.round(span[0]), to: Math.round(span[1]) }); }}>
        {board && opens ? waiting
          : board && kept ? <Opened board={board} kept={kept} plan={plan} search={search} onSearch={onSearch} />
          : <Answer of={asked} waiting={waiting}>{/* The answer that is held may be of another dashboard. */ () => waiting}</Answer>}
      </ChartGroup>
    </OneShade>
  );
}

function Opened({ board, kept, plan, search: { edit, chart, version }, onSearch }: { board: Kept; kept: Pick<Doc, "sheet" | "tiles">; plan: Plan; search: BoardSearch; onSearch: Move }) {
  const { id, title, mine } = board;
  const isNew = board.version === 0 && board.draft;
  const isEmpty = kept.sheet.length === 0;
  const change = () => onSearch({ edit: true });
  const narrow = useNarrow();
  const isEditing = mine && (edit === true || isNew);
  // Leave and Save go with the editor: the keys go on in the page.
  const wasEditing = useRef(isEditing);
  useEffect(() => {
    if (wasEditing.current && !isEditing) requestAnimationFrame(() => { if (document.activeElement === document.body) document.getElementById("main")?.focus({ preventScroll: true }); });
    wasEditing.current = isEditing;
  }, [isEditing]);
  const read = isEmpty ? <Empty kind="boards" behind={<ToCome plan={FIRST} />} action={mine && !narrow && !edit && <Button onClick={change}>Add a chart</Button>}>No chart yet</Empty> : <Reading board={kept} phone={board.phone ?? undefined} />;
  if (isEditing) return <Suspense fallback={<><PageName tag={board.draft ? "Draft" : undefined}>{title}</PageName>{read}</>}><Editing board={board} first={chart} onLeave={() => onSearch({})} /></Suspense>;
  if (version) return <><PageName>{title}</PageName><Back board={board} version={version} onLeave={() => onSearch({})} /><Suspense fallback={<ToCome plan={plan} />}><Versions id={id} version={version} onVersion={(next) => onSearch({ version: next })} /></Suspense></>;
  return (
    <>
      <PageName tag={board.draft ? "Draft" : undefined}>{title}</PageName>
      <Tools id={id} page={{ ...board, isEmpty }} board={board} onEdit={change} onVersions={board.version > 0 ? () => onSearch({ version: board.version }) : undefined} />
      {read}
    </>
  );
}

type Page = Pick<Kept, "title" | "mine" | "version"> & { isEmpty: boolean };
/** Its buttons, there before the dashboard is. */
function Tools({ id, page: { mine, version, isEmpty }, board, onEdit, onVersions }: { id: string; page: Page; /** Left out: it is on its way. */ board?: Kept; onEdit: () => void; onVersions?: () => void }) {
  // Placing charts takes room: on a phone, what one chooses is what comes first.
  const narrow = useNarrow();
  return (
    <BarTools>
      {!isEmpty && <ShareButton page={{ kind: "dashboard", id }} what="this dashboard" />}
      {board ? <More board={board} onEdit={mine && narrow && !isEmpty ? onEdit : undefined} onVersions={onVersions} /> : <BarMenu>{null}</BarMenu>}
      {mine ? !narrow && <Button shortcut="E" onClick={onEdit} onPointerEnter={() => void editor()} onFocus={() => void editor()}>Edit</Button> : version === 0 && <CopyToEdit to={toOf({ is: "dashboard", id }).to} />}
    </BarTools>
  );
}

/** What can be done with a version that is looked at. */
function Back({ board: { id, mine, version: now }, version, onLeave }: { board: Kept; version: number; onLeave: () => void }) {
  const back = useAct(useVersionFn);
  const use = () => back.mutate({ id, version }, { onSuccess: onLeave, onError: (error) => toast(errorText(error)) });
  return (
    <BarTools alone>
      <Button onClick={onLeave}>Leave</Button>
      {mine && version !== now && <Button kind="primary" working={back.isPending} onClick={use}>Use this version</Button>}
    </BarTools>
  );
}

function More({ board: { id, title, board, period, mine, draft }, onEdit, onVersions }: { board: Kept; /** Where the bar has no room for it. */ onEdit?: () => void; onVersions?: () => void }) {
  const [asked, setAsked] = useState<"name" | "copy" | "delete" | null>(null);
  const save = useAct(saveBoardFn);
  const drop = useAct(deleteDashboardFn);
  const undraft = useAct(dropDraftFn);
  const go = useGo();
  const close = () => setAsked(null);
  const failed = { onError: (error: Error) => toast(errorText(error)) };
  const copy = () => save.mutate({ title: `${title} copy`, board: JSON.parse(board) as Doc, ...(period && { period }) }, { ...failed, onSuccess: (made) => go(`/dashboards/${made.id}`) });
  return (
    <>
      <BarMenu>
        {onEdit && <MenuItem onSelect={onEdit}>Edit</MenuItem>}
        {onVersions && <MenuItem onSelect={onVersions}>Versions</MenuItem>}
        {mine && (
          <>
            <MenuItem onSelect={() => setAsked("name")}>Rename</MenuItem>
            <MenuItem onSelect={copy}>Duplicate</MenuItem>
            {projects().length > 1 && <MenuItem onSelect={() => setAsked("copy")}>Copy to a project</MenuItem>}
            <MenuItem onSelect={() => void download(id, title)}>Export</MenuItem>
            {draft && <MenuItem onSelect={() => undraft.mutate({ id }, failed)}>Delete draft</MenuItem>}
            <MenuItem onSelect={() => setAsked("delete")}>Delete</MenuItem>
          </>
        )}
      </BarMenu>
      <Suspense>
        {asked === "name" && <Rename id={id} title={title} onClose={close} />}
        {asked === "copy" && <CopyTo id={id} onClose={close} />}
      </Suspense>
      <Confirm open={asked === "delete"} onOpenChange={(open) => !open && close()} title={`Delete ${title}?`} action="Delete dashboard" keep="Keep it" working={drop.isPending} onConfirm={() => drop.mutate({ id }, { ...failed, onSuccess: () => go("/dashboards") })}>Everyone in the project loses it. The data it draws stays.</Confirm>
    </>
  );
}
