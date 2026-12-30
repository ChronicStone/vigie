import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { Filter, LogListRow } from "@server/api/logs.ts";
import { eventKindsFn } from "@web/fns/events.ts";
import { logEventFn } from "@web/fns/explore.ts";
import { logBlanksFn, logFacetsFn, logLinesFn, logPatternsFn, logVolumeFn } from "@web/fns/logs.ts";
import { useAddress } from "@web/lib/address.ts";
import { errorText, keyOf, lastOf, useFn } from "@web/lib/api.ts";
import { useRedrawn } from "@web/lib/definitions.ts";
import { useGo } from "@web/lib/go.tsx";
import { toOf } from "@web/lib/subject.ts";
import { useHeld } from "@web/lib/held.ts";
import { asText, besideKind, exactly, hasTerm, kindIn, narrowed as keptTo, plainWords, saidOf, split, termOf, toggled, without, withWord, wordsOf } from "@web/lib/query.ts";
import { count, day } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { plain } from "../../../server/lib/search-words.ts";
import { Views } from "../definitions/view.tsx";
import { ColumnsButton } from "../logs/columns.tsx";
import { Groups } from "../logs/groups.tsx";
import { kindName, labelOf, noneOf, withLimit } from "../logs/words.ts";
import { Bar, Block, Button, Chip, Empty, Facts, IconButton, keepTime, lastTime, Menu, MenuCheck, MenuItem, MenuLine, Narrowed, Table, type TableHandle, Tabs, Tag, toast, Tooltip, UNKEPT, Unmatched, useArriving, usePlan } from "../kit/index.ts";
import { useNarrow, useWide } from "../kit/media.ts";
import { Facets, LEVELS } from "../logs/facets.tsx";
import { joined, pageAfter } from "../logs/follow.ts";
import { EntryDrawer } from "../logs/entry.tsx";
import { type Also, alsoOf, idOf, isError, lineColumns, lineOf, markOf, toldBy } from "../logs/lines.tsx";
import css from "../logs/logs.module.css";
import { hasNews, patternColumns, patternId, usualIn } from "../logs/patterns.tsx";
import { useOneKind } from "../logs/one-kind.ts";
import { Spread } from "../logs/spread.tsx";
import { BarMenu, BarTools } from "../shell/bar.tsx";
import { QueryField } from "../shell/query-field.tsx";
import { useTail } from "../logs/use-tail.ts";
import { Volume } from "../logs/volume.tsx";
import { useShellData } from "../shell/data.ts";
import { useBefore } from "../shell/before.ts";
import { KeptSearches } from "../shell/kept.tsx";
import { Nothing, since } from "../shell/nothing.tsx";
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
    /** Only events of one kind. In links people kept: it becomes a word of the search. */
    kind: z.string().optional().catch(undefined),
    /** In groups, by one or two fields. */
    by: z.string().optional().catch(undefined),
    /** The fields this person put beside each line. */
    cols: z.string().optional().catch(undefined),
  })
  // V1 said `kind=log` and `kind=all` for the lines.
  .transform(({ filters, kind, level, ...rest }) => ({ ...rest, filters: undefined, kind: undefined, level: level === "all" ? undefined : level, q: [kind && !["log", "all", "operation"].includes(kind) && !kindIn(rest.q ?? "") && termOf("kind", kind), rest.q, filters && asText(filters as Filter[])].filter(Boolean).join(" ") || undefined }));
export const Route = createFileRoute("/_app/logs/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: LogsPage });

const HALF = 30 * 60_000;
const FOLDED = "log filters folded";
const OPENED = "log line opened";
const dayOf = ({ t }: LogListRow) => day(t);
const listOf = (text: string | undefined) => (text ? text.split(",").filter(Boolean) : []);
const flip = (list: readonly string[], value: string) => (list.includes(value) ? list.filter((one) => one !== value) : [...list, value]).join(",") || undefined;
/** What a filter says its field is, when there is one. */
const saidIn = (text: string, field: string) => listOf(wordsOf(text).find((word) => word.startsWith(`${field}:`))?.slice(field.length + 1).replaceAll('"', ""));
const shapeSaid = (pattern: string) => pattern.replaceAll("<any>", "*").replace(/<(\w+)>/g, "$1");

function LogsPage() {
  const { at: { q = "", level, view: way, pattern, event, by, cols }, step, set } = useAddress(Route);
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
  const time = useHeld(asked);
  const { held, seen } = time;
  const kind = kindIn(q);
  useRedrawn("log lines", keyOf(logEventFn));
  const its = useOneKind(kind, seen, asked, cols);
  const cells = useMemo(() => its.fields.map(({ field }) => field), [its.fields]);
  const groups = kind ? listOf(by).slice(0, 2) : [];
  const view = groups.length ? "groups" : (way ?? "lines");
  const live = useTail(asked, cells, time, { isReading, onTooMany: () => set({ live: undefined }) });
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, ...lines } = useInfiniteQuery({
    queryKey: ["log lines", held, asked, cells],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) => logLinesFn({ data: { ...held, ...asked, ...(cells.length && { cells }), before: pageParam, limit: 300 }, signal }),
    getNextPageParam: pageAfter,
    placeholderData: lastOf(["log lines", held, asked, cells]),
    enabled: view === "lines",
  });
  const all = useMemo(() => data && joined(data.pages.flatMap((page) => page.rows), live), [live, data]);
  const { rows: found, fresh, waits } = useArriving({ rows: all, id: idOf, of: held, isBefore: lines.isPlaceholderData, live: scope.live, isReading });
  // Nothing like it in this period: the page shows all of the period around it, and the last ones of the week before.
  const isEmpty = found?.length === 0 && !lines.isPlaceholderData && view === "lines";
  const past = useBefore(logLinesFn, { ...asked, ...(cells.length && { cells }), limit: 100 }, { part: "event", isEmpty, days: 7 });
  const before = past?.data.rows.length ? { rows: past.data.rows, says: past.says } : undefined;
  const dated = before !== undefined;
  const rows = before?.rows ?? found;
  const on = { kind: kind ? [kind] : [], level: listOf(level), service: listOf(scope.services), version: saidIn(q, "version"), route: saidIn(q, "route") };
  // Around a search of one kind stand the others of that kind. When it has none, the lists have all the lines, to choose another.
  const isBare = kind !== undefined && !besideKind(q) && !level && !pattern && !on.service.length;
  const around = !isEmpty ? asked : kind ? { q: termOf("kind", kind) } : {};
  const beyond = isEmpty && isBare ? {} : around;
  // The line that is open. It stays open when a filter takes it out of the list or puts it further than the first ones, and Back finds it again: the address already says its period.
  const client = useQueryClient();
  const listed = rows?.find(({ id }) => id === event);
  useEffect(() => { if (listed) void client.prefetchQuery({ queryKey: [OPENED, listed.id], queryFn: () => listed, staleTime: Infinity, gcTime: Infinity }); }, [client, listed]);
  const drawn = listed ?? (event === undefined ? undefined : client.getQueryData<LogListRow>([OPENED, event]));
  // A link to a line that is not among the first ones: the list goes to where it was written. The list of before says nothing about it.
  const [sought, setSought] = useState(event);
  const [was, setWas] = useState(event);
  if (event !== was) { setWas(event); setSought(event); }
  const isHere = drawn ? true : rows && !lines.isPlaceholderData ? false : undefined;
  const lost = useFn(logEventFn, { id: sought ?? "" }, { enabled: sought !== undefined && isHere === false, staleTime: Infinity, refetchInterval: false });
  useEffect(() => {
    if (sought === undefined || isHere === undefined || (!isHere && !lost.data && !lost.error)) return;
    setSought(undefined);
    if (isHere) return;
    // Counted without its line: it is in no list, and its trace says what is known of it.
    if (lost.data?.counted) { if (lost.data.traceId) go(toOf({ is: "trace", id: lost.data.traceId }).to); else { set({ event: undefined }); toast(UNKEPT); } }
    else if (lost.data) set({ from: lost.data.t - 600_000, to: lost.data.t + 1, live: undefined });
    else toast(errorText(lost.error));
  }, [sought, isHere, lost.data, lost.error, set, go]);
  const volume = useFn(logVolumeFn, { ...seen, ...around }, { refetchInterval: false });
  const facets = useFn(logFacetsFn, { ...seen, ...beyond }, { refetchInterval: false, moves: ["level", "pattern", "services"] });
  const kinds = useFn(eventKindsFn, { ...seen, ...beyond }, { refetchInterval: false, staleTime: 60_000, moves: ["level", "pattern", "services"] });
  const patterns = useFn(logPatternsFn, { ...seen, ...asked, pattern: undefined }, { refetchInterval: false });
  const blanks = useFn(logBlanksFn, { ...seen, ...(level && { level }), pattern: pattern ?? "" }, { refetchInterval: false, enabled: pattern !== undefined });

  const words = useMemo(() => plainWords(q), [q]);
  // The lines of before stay until the others come, and their columns do not: an event with a number of its own has seldom an answer or a time beside it.
  const told = usePlan(`log columns ${kind ?? ""}`, rows?.length && !lines.isPlaceholderData ? toldBy(rows) : undefined, its.fields.length ? { service: 0, shared: "", status: false, took: false } : { service: 12, shared: "", status: true, took: true });
  const [first] = data?.pages ?? [];
  const also = usePlan(`log fields ${kind ?? ""}`, useMemo(() => alsoOf(its.fields, before?.rows ?? first?.rows), [its.fields, before?.rows, first]), NO_FIELDS);
  const narrow = useNarrow();
  // The drawer takes the end of the lines: the filters leave their room to the words while it is open.
  const wide = useWide();
  const beside = !wide && drawn !== undefined;
  const columns = useMemo(() => lineColumns({ words, narrow, beside, dated, told, also }), [words, narrow, beside, dated, told, also]);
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
  const lastAt = before?.rows[0]!.t;
  const last = lastAt !== undefined ? since(lastAt) : undefined;
  const showAll = () => step({ q: undefined, level: undefined, pattern: undefined, svc: undefined });
  const empty = isBare ? <Empty note={last && `Last one ${last}`} action={lastAt === undefined ? <Button onClick={showAll}>Show all</Button> : <Button onClick={() => step({ range: undefined, from: lastAt - HALF, to: lastAt + HALF })}>{`Go to ${last}`}</Button>}>{noneOf(kind)}</Empty>
    : narrowed ? <Unmatched text={q} last={last} onClear={showAll} /> : <Nothing one="line" part="event" kind="logs" />;
  const alertOn = (line: LogListRow) => go("/alerts/new", { rule: { when: { source: "log-count", where: {}, search: line.route ? termOf("route", line.route) : line.taskKind ? termOf("task.kind", line.taskKind) : withWord("", lineOf(line)), ...(line.level !== "info" && { level: line.level }) }, window: "10m" } });
  const name = kind && kindName(kind, kinds.data?.map((one) => one.kind));
  const compare = () => go("/logs/compare", { kind, q: besideKind(q) || undefined });
  const splits = kind && its.of ? [...new Set([...groups, ...its.of.rail, ...its.of.columns])].filter((field) => field !== "level") : [];
  const alert = () => go("/alerts/new", { rule: { when: { source: "log-count", where: {}, ...(q && { search: q }), ...(level && { level }) }, window: "10m" } });
  return (
    <>
      {kind && <BarTools>{narrow ? <BarMenu><MenuItem onSelect={compare}>Compare</MenuItem></BarMenu> : <Button onClick={compare}>Compare</Button>}</BarTools>}
      {!(volume.data?.never) && <Volume of={volume} what={name} facts={kind && its.of?.main !== null && <Spread of={its.figures} field={its.of?.main ?? undefined} onOver={(field, over) => step({ q: withLimit(q, field, over) })} />} from={seen.from} to={seen.to} now={!scope.custom} tag={gone.length > 0 && <Tooltip content={<Facts title="Left out" facts={gone.map(({ name, n }) => ({ label: name, value: count(n) }))} />}><Tag tone="quiet">Some left out</Tag></Tooltip>} />}
        <Narrowed by={!folded && !drawn && <Facets of={facets.data} kinds={kinds.data && kindsOf(kinds.data)} partings={its.partings} on={on} isOn={deeds.isOn} onPress={only} behind={pattern !== undefined && blanks.data ? { pattern, blanks: blanks.data.blanks, on: wordsOf(q).map(plain), onPress: (value) => step({ q: withWord(q, value) || undefined }) } : undefined} />}>
          <Block list title="Lines" tabs={<Tabs label="What is listed" value={view} onChange={(next) => step({ view: next === "patterns" ? next : undefined, by: next === "groups" ? (splits[0] ?? "service") : undefined, event: undefined })} tabs={[{ value: "lines", label: "Lines" }, { value: "patterns", label: "Patterns", count: shapes?.length }, ...(kind ? [{ value: "groups" as const, label: "Groups" }] : [])]} />}
            actions={<>
              {waits > 0 && view === "lines" && <Button onClick={() => list.current?.top()}>{`${count(waits)} new`}</Button>}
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
              {view === "groups" && <Menu align="end" trigger={<Button caret>{`By ${groups.map((field) => labelOf(field).toLowerCase()).join(" and ")}`}</Button>}>
                {splits.map((field) => <MenuCheck key={field} on={groups.includes(field)} onChange={(isOn) => step({ by: (isOn ? [...groups, field].slice(-2) : groups.filter((one) => one !== field)).join(",") || undefined })}>{labelOf(field)}</MenuCheck>)}
              </Menu>}
              {kind && its.of && view === "lines" && !narrow && <ColumnsButton of={its.of} kind={kind} columns={cells} onChange={(to) => step({ cols: to?.join(",") })} />}
              <Button onClick={alert}>Alert me</Button>
              </>}
            </>}>
            {(pattern || chips.length + levels.length > 0) && <Bar>
              {pattern && <Chip onRemove={() => step({ pattern: undefined })}>{shapeSaid(pattern)}</Chip>}
              {levels.map((one) => <Chip key={one} onRemove={() => only("level", one)}>{one}</Chip>)}
              {chips.map((term) => <Chip key={term} of={saidOf(term).of} onRemove={() => step({ q: wordsOf(q).filter((word) => word !== term).join(" ") || undefined })}>{saidOf(term).value}</Chip>)}
            </Bar>}
            {view === "groups" ? <Groups by={groups} asked={{ ...seen, ...asked, q }} empty={empty} onOpen={(values) => step({ by: undefined, q: groups.reduce((asks, field, i) => toggled(asks, field, values[i] ?? ""), q) })} />
              : view === "patterns"
              ? <Table key="patterns" label="Patterns" pair={narrow} of={patterns} columns={heads} rows={shapes} rowId={patternId} isBad={isError} onOpen={(id) => step({ pattern: shapes?.find((one) => patternId(one) === id)?.pattern, view: undefined })} empty={empty} />
              : <Table key="lines" ref={list} label="Lines" dense of={{ ...lines, data }} columns={columns} rows={found} before={before} rowId={idOf} isBad={markOf} fresh={fresh} dayOf={dated ? undefined : dayOf} selected={event ?? null} onSelect={(id) => set({ event: id })} onEnd={more} onAway={setReading} empty={empty} />}
          </Block>
        </Narrowed>
      <EntryDrawer row={drawn} isOfKind={kind !== undefined} onClose={() => { set({ event: undefined }); list.current?.focus(); }} onStep={(by) => list.current?.step(by)} onAlert={alertOn} draw={(views) => <Views views={views} />} {...deeds} />
    </>
  );
}
const NO_FIELDS: Also[] = [];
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
