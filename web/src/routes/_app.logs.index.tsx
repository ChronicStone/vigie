import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { Filter, LogListRow } from "@server/api/logs.ts";
import { eventKindsFn } from "@web/fns/events.ts";
import { logEventFn } from "@web/fns/explore.ts";
import { logBlanksFn, logFacetsFn, logLinesFn, logPatternsFn, logVolumeFn } from "@web/fns/logs.ts";
import { useAddress } from "@web/lib/address.ts";
import { errorText, lastOf, useFn } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import { asText, exactly, hasTerm, narrowed as keptTo, plainWords, saidOf, split, termOf, toggled, without, withWord, wordsOf } from "@web/lib/query.ts";
import { at as sayTime, count, day } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { kindName } from "../events/words.ts";
import { Bar, Block, Button, Chip, Facts, IconButton, keepTime, lastTime, Menu, MenuCheck, MenuLine, Narrowed, Table, type TableHandle, Tabs, Tag, toast, Tooltip, Unmatched, useArriving, usePlan } from "../kit/index.ts";
import { useNarrow, useWide } from "../kit/media.ts";
import { Facets, LEVELS } from "../logs/facets.tsx";
import { joined, pageAfter } from "../logs/follow.ts";
import { EntryDrawer } from "../logs/entry.tsx";
import { idOf, isError, lineColumns, lineOf, markOf, toldBy } from "../logs/lines.tsx";
import css from "../logs/logs.module.css";
import { hasNews, patternColumns, patternId, usualIn } from "../logs/patterns.tsx";
import { QueryField } from "../shell/query-field.tsx";
import { useTail } from "../logs/use-tail.ts";
import { Volume } from "../logs/volume.tsx";
import { useShellData } from "../shell/data.ts";
import { useBefore } from "../shell/before.ts";
import { KeptSearches } from "../shell/kept.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { useTyped } from "../shell/typed.ts";

const search = z
  .object({
    /** What is typed: words, and `field:value`. */
    q: z.coerce.string().optional().catch(undefined),
    /** "error", or several: "error,warn". */
    level: z.string().optional().catch(undefined),
    view: z.literal("patterns").optional().catch(undefined),
    /** Only the lines of one shape. */
    pattern: z.string().optional().catch(undefined),
    /** The line that is open. */
    event: z.string().optional().catch(undefined),
    /** The filters of V1, still in links people kept: they become words of the search. */
    filters: z.array(z.object({ field: z.string(), op: z.string(), values: z.array(z.string()) })).optional().catch(undefined),
    /** Only events of one kind, in a table of their own: `ssr.render`. */
    kind: z.string().optional().catch(undefined),
    /** In groups, by one or two fields. */
    by: z.string().optional().catch(undefined),
    /** The fields this person put in the table. */
    cols: z.string().optional().catch(undefined),
  })
  // V1 said `kind=log` and `kind=all` for the lines.
  .transform(({ filters, kind, level, ...rest }) => ({ ...rest, kind: kind && !["log", "all", "operation"].includes(kind) ? kind : undefined, level: level === "all" ? undefined : level, q: [rest.q, filters && asText(filters as Filter[])].filter(Boolean).join(" ") || undefined }));
/** The events of one kind are a page of their own: the lines never load it, and it is there before it is drawn. */
const events = () => import("../events/list.tsx");
const EventList = lazy(async () => ({ default: (await events()).EventList }));
export const Route = createFileRoute("/_app/logs/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, loaderDeps: ({ search: { kind } }) => ({ kind }), loader: async ({ deps: { kind } }) => { if (kind) await events(); }, component: LogsPage });

function LogsPage() {
  const { at: { kind, q = "", event, by, cols, level }, step, set } = useAddress(Route);
  return kind ? <Suspense><EventList key={kind} {...{ kind, q, event, by, cols, level, step, set }} /></Suspense> : <LinesPage />;
}

const FOLDED = "log filters folded";
const dayOf = ({ t }: LogListRow) => day(t);
const listOf = (text: string | undefined) => (text ? text.split(",").filter(Boolean) : []);
const flip = (list: readonly string[], value: string) => (list.includes(value) ? list.filter((one) => one !== value) : [...list, value]).join(",") || undefined;
/** What a filter says its field is, when there is one. */
const saidIn = (text: string, field: string) => listOf(wordsOf(text).find((word) => word.startsWith(`${field}:`))?.slice(field.length + 1).replaceAll('"', ""));
const shapeSaid = (pattern: string) => pattern.replaceAll("<any>", "*").replace(/<(\w+)>/g, "$1");

function LinesPage() {
  const { at: { q = "", level, view, pattern, event }, step, set } = useAddress(Route);
  const go = useGo();
  const scope = useScope();
  /** Rules of the project leave some lines and requests out: whoever looks for one here is told. */
  const gone = useShellData().data?.leftOut.filter(({ kind }) => kind === "line" || kind === "request") ?? [];
  const list = useRef<TableHandle>(null);
  const [folded, setFolded] = useState(() => lastTime<boolean>(FOLDED) ?? false);
  const [text, setText] = useTyped(q);
  // A filter is a chip, and the field holds what is being typed: `status>=5` stays in it until it is left.
  const [typing, setTyping] = useState<string | null>(null);
  const typed = split(text);
  const chips = typed.filters.filter((term) => typing === null || !hasTerm(typing, term));

  const asked = useMemo(() => ({ ...(q.trim() && { q }), ...(level && { level }), ...(pattern && { pattern }) }), [q, level, pattern]);
  // Under a list that was scrolled nothing moves. The drawer stands over one that goes on.
  const [isReading, setReading] = useState(false);
  const { held, seen, live } = useTail(asked, { isReading, onTooMany: () => set({ live: undefined }) });
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, ...lines } = useInfiniteQuery({
    queryKey: ["log lines", held, asked],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) => logLinesFn({ data: { ...held, ...asked, before: pageParam, limit: 300 }, signal }),
    getNextPageParam: pageAfter,
    placeholderData: lastOf(["log lines", held, asked]),
    enabled: view !== "patterns",
  });
  const all = useMemo(() => data && joined(data.pages.flatMap((page) => page.rows), live), [live, data]);
  const { rows: found, fresh, waits } = useArriving({ rows: all, id: idOf, of: held, isBefore: lines.isPlaceholderData, live: scope.live, isReading });
  // Nothing like it in this period: the page shows all of the period around it, and the last ones of the week before.
  const isEmpty = found?.length === 0 && !lines.isPlaceholderData && view !== "patterns";
  const past = useBefore(logLinesFn, { ...asked, limit: 100 }, { part: "event", isEmpty, days: 7 });
  const before = past?.data.rows.length ? { rows: past.data.rows, says: past.says } : undefined;
  const dated = before !== undefined;
  const rows = before?.rows ?? found;
  const around = isEmpty ? {} : asked;
  // A link to a line that is not among the first ones: the list goes to where it was written.
  const [sought, setSought] = useState(event);
  const isHere = rows?.some(({ id }) => id === sought);
  const lost = useFn(logEventFn, { id: sought ?? "" }, { enabled: sought !== undefined && isHere === false, staleTime: Infinity, refetchInterval: false });
  useEffect(() => {
    if (sought === undefined || (!isHere && !lost.data && !lost.error)) return;
    setSought(undefined);
    if (isHere) return;
    if (lost.data) set({ from: lost.data.t - 600_000, to: lost.data.t + 1, live: undefined });
    else toast(errorText(lost.error));
  }, [sought, isHere, lost.data, lost.error, set]);
  const volume = useFn(logVolumeFn, { ...seen, ...around }, { refetchInterval: false });
  const facets = useFn(logFacetsFn, { ...seen, ...around }, { refetchInterval: false, moves: ["level", "pattern", "services"] });
  const kinds = useFn(eventKindsFn, { ...seen, ...around }, { refetchInterval: false, staleTime: 60_000, moves: ["level", "pattern", "services"] });
  const patterns = useFn(logPatternsFn, { ...seen, ...asked, pattern: undefined }, { refetchInterval: false });
  const blanks = useFn(logBlanksFn, { ...seen, ...(level && { level }), pattern: pattern ?? "" }, { refetchInterval: false, enabled: pattern !== undefined });

  const on = { level: listOf(level), service: listOf(scope.services), version: saidIn(q, "version"), route: saidIn(q, "route") };
  const words = useMemo(() => plainWords(q), [q]);
  const told = usePlan("log columns", rows?.length ? toldBy(rows) : undefined, { service: 12, shared: "", status: true, took: true });
  const narrow = useNarrow();
  // The drawer takes the end of the lines: the filters leave their room to the words while it is open.
  const listed = rows?.find(({ id }) => id === event);
  // It stays open when a filter takes it out of the list, or puts it further than the first ones.
  const [last, setLast] = useState(listed);
  if (listed && listed.id !== last?.id) setLast(listed);
  const drawn = listed ?? (event !== undefined && last?.id === event ? last : undefined);
  const wide = useWide();
  const beside = !wide && drawn !== undefined;
  const columns = useMemo(() => lineColumns({ words, narrow, beside, dated, told }), [words, narrow, beside, dated, told]);
  const shapes = patterns.data?.rows;
  const usual = usualIn(shapes);
  const isNews = usePlan("log patterns", shapes && hasNews(shapes, usual), false);
  const heads = useMemo(() => patternColumns(usual, isNews), [usual, isNews]);
  const more = useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const only = (name: string, value: string) => (name === "service" ? step({ svc: flip(on.service, value) }) : name === "level" ? step({ level: flip(on.level, value) }) : step({ q: toggled(q, name === "route.pattern" ? "route" : name, value) || undefined }));

  // Other lines came around the one that is open: it is still where one looks.
  useEffect(() => { if (!lines.isPlaceholderData) list.current?.here(); }, [asked, lines.isPlaceholderData]);

  // Escape closes the line first, then leaves the shape.
  useEffect(() => {
    const back = (key: globalThis.KeyboardEvent) => {
      if (key.key !== "Escape" || key.defaultPrevented || (key.target as HTMLElement).closest("input, textarea, [role=dialog], [role=menu]")) return;
      if (event) set({ event: undefined });
      else if (pattern) step({ pattern: undefined });
    };
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, [pattern, set, step, event]);

  const deeds = { isOn: (name: string, value: string) => hasTerm(q, exactly(name, value)), onOnly: (name: string, value: string) => step({ q: keptTo(q, name, value) || undefined }), onWithout: (name: string, value: string) => step({ q: without(q, name, value) }), onAround: ({ service, t }: { service: string; t: number }) => step({ q: undefined, level: undefined, pattern: undefined, svc: service, from: t - 60_000, to: t + 60_000, live: undefined }) };
  const narrowed = Boolean(q || level || pattern);
  // Its ticks say it where they can be seen.
  const levels = folded || drawn || !wide ? on.level : [];
  const empty = narrowed ? <Unmatched text={q} last={before && sayTime(before.rows[0]!.t, "full")} onClear={() => step({ q: undefined, level: undefined, pattern: undefined, svc: undefined })} /> : <Nothing one="line" part="event" kind="logs" />;
  const alertOn = (line: LogListRow) => go("/alerts/new", { rule: { when: { source: "log-count", where: {}, search: line.route ? termOf("route", line.route) : line.taskKind ? termOf("task.kind", line.taskKind) : withWord("", lineOf(line)), ...(line.level !== "info" && { level: line.level }) }, window: "10m" } });
  const alert = () => go("/alerts/new", { rule: { when: { source: "log-count", where: {}, ...(q && { search: q }), ...(level && { level }) }, window: "10m" } });
  return (
    <>
      {!(volume.data?.never) && <Volume of={volume} from={seen.from} to={seen.to} now={!scope.custom} tag={gone.length > 0 && <Tooltip content={<Facts title="Left out" facts={gone.map(({ name, n }) => ({ label: name, value: count(n) }))} />}><Tag tone="quiet">Some left out</Tag></Tooltip>} />}
        <Narrowed by={!folded && !drawn && <Facets of={facets.data} kinds={kinds.data && kindsOf(kinds.data)} on={on} onPress={only} onKind={(value) => step({ kind: value, q: undefined, event: undefined, view: undefined, pattern: undefined })} behind={pattern !== undefined && blanks.data ? { pattern, blanks: blanks.data.blanks, on: wordsOf(q).map((one) => one.replaceAll('"', "")), onPress: (value) => step({ q: withWord(q, value) || undefined }) } : undefined} />}>
          <Block list title="Lines" tabs={<Tabs label="Lines or patterns" value={view ?? "lines"} onChange={(next) => step({ view: next === "lines" ? undefined : "patterns", event: undefined })} tabs={[{ value: "lines", label: "Lines" }, { value: "patterns", label: "Patterns", count: shapes?.length }]} />}
            actions={<>
              {waits > 0 && view !== "patterns" && <Button onClick={() => list.current?.top()}>{`${count(waits)} new`}</Button>}
              <QueryField label="Filter lines" value={typing ?? typed.words} onChange={(next) => { setTyping(next); setText([...chips, next].join(" ")); }} onDone={() => setTyping(null)} onLeave={() => list.current?.focus()} />
              {!drawn && <>
              <span className={css.more}><IconButton icon="filter" label={folded ? "Show the filters" : "Hide the filters"} onClick={() => { keepTime(FOLDED, !folded); setFolded(!folded); }} /></span>
              <span className={css.less}>
                <Menu align="end" trigger={<IconButton icon="filter" label="Show only" />}>
                  {LEVELS.map((one) => <MenuCheck key={one} on={on.level.includes(one)} onChange={() => only("level", one)}>{one}</MenuCheck>)}
                  {facets.data && facets.data.services.length > 1 && <><MenuLine />{facets.data.services.map(({ value }) => <MenuCheck key={value} on={on.service.includes(value)} onChange={() => only("service", value)}>{value}</MenuCheck>)}</>}
                </Menu>
              </span>
              <KeptSearches scope="logs" kind="logs" read={searchOf} now={[q, ...on.level.map((one) => termOf("level", one))].filter(Boolean).join(" ")} onPick={(saved) => step({ q: saved || undefined, level: undefined, pattern: undefined })} />
              <Button onClick={alert}>Alert me</Button>
              </>}
            </>}>
            {(pattern || chips.length + levels.length > 0) && <Bar>
              {pattern && <Chip onRemove={() => step({ pattern: undefined })}>{shapeSaid(pattern)}</Chip>}
              {levels.map((one) => <Chip key={one} onRemove={() => only("level", one)}>{one}</Chip>)}
              {chips.map((term) => <Chip key={term} of={saidOf(term).of} onRemove={() => step({ q: wordsOf(q).filter((word) => word !== term).join(" ") || undefined })}>{saidOf(term).value}</Chip>)}
            </Bar>}
            {view === "patterns"
              ? <Table key="patterns" label="Patterns" pair={narrow} of={patterns} columns={heads} rows={shapes} rowId={patternId} isBad={isError} onOpen={(id) => step({ pattern: shapes?.find((one) => patternId(one) === id)?.pattern, view: undefined })} empty={empty} />
              : <Table key="lines" ref={list} label="Lines" dense of={{ ...lines, data }} columns={columns} rows={found} before={before} rowId={idOf} isBad={markOf} fresh={fresh} dayOf={dated ? undefined : dayOf} selected={event ?? null} onSelect={(id) => set({ event: id })} onEnd={more} onAway={setReading} empty={empty} />}
          </Block>
        </Narrowed>
      <EntryDrawer row={drawn} onClose={() => { set({ event: undefined }); list.current?.focus(); }} onStep={(by) => list.current?.step(by)} onAlert={alertOn} {...deeds} />
    </>
  );
}
/** Each kind of event has a table of its own. The lines are here. */
const kindsOf = (all: readonly { kind: string; lines: number }[]) => all.filter(({ kind }) => kind !== "log").map(({ kind, lines }, _, others) => ({ value: kind, label: kindName(kind, others.map((one) => one.kind)), lines }));

/** V1 kept them as JSON. */
function searchOf(filter: string) {
  try {
    const { q = "", level, filters = [] } = JSON.parse(filter) as { q?: string; level?: string; filters?: Filter[] };
    return [q, level && level !== "all" && termOf("level", level), asText(filters)].filter(Boolean).join(" ");
  } catch {
    return filter;
  }
}
