import { useInfiniteQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EventFigures, EventTable } from "@server/api/events.ts";
import { eventFiguresFn, eventKindsFn, eventRowsFn, eventStripFn, eventTableFn } from "@web/fns/events.ts";
import { lastOf, useFn } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import { useHeld, useStill, withNewest } from "@web/lib/held.ts";
import { plainWords, termOf, toggled, wordsOf } from "@web/lib/query.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Bar, Button, Crumbs, Figures, IconButton, Menu, MenuCheck, MenuItem, MenuLine, Narrowed, Table, Unmatched, useArriving, usePlan, type Figure, type FigureToCome, type TableHandle } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { BarMenu, BarName, BarTools } from "../shell/bar.tsx";
import { QueryField } from "../shell/query-field.tsx";
import { useTyped } from "../shell/typed.ts";
import { ColumnsButton } from "./columns.tsx";
import css from "./events.module.css";
import { Groups } from "./groups.tsx";
import { OverTime } from "./over-time.tsx";
import { eventColumns, FIRST, type Listed, listedOf, longestIn } from "./rows.tsx";
import { Story } from "./story.tsx";
import { Values, ValuesMenu } from "./values.tsx";
import { amount, isTime, kindName, labelOf } from "./words.ts";

const DAY = 86_400_000;
export interface Asked { kind: string; q: string; /** The one that is open. */ event?: string; /** "cdn.pop,engine" */ by?: string; /** The columns this person chose. */ cols?: string; level?: string }
type Patch = Partial<Record<keyof Asked, string | undefined>> & { from?: number; to?: number; live?: boolean };
/** The address of the page. `step`: Back undoes it. `set`: it stays on the same step. */
type Address = { step: (patch: Patch) => void; set: (patch: Patch) => void };

/** The kind that is looked at, in the search as in the address. */
export const withKind = (kind: string, q: string) => [termOf("kind", kind), q].filter(Boolean).join(" ");
/** `firstByte>300`, off or on: a search has one of them for a field. */
export const withLimit = (q: string, field: string, over: number | null) => [...wordsOf(q).filter((word) => !(word.startsWith(`${field}>`))), ...(over === null ? [] : [`${field}>${over}`])].join(" ");

const idOf = ({ id }: { id: string }) => id;
/** Events of one kind: how many and how long, when, what splits them, then each of them. Pressed, one opens beside the list. */
export function EventList({ kind, q, event, by, cols, level, step, set }: Asked & Address) {
  const go = useGo();
  const scope = useScope();
  const [phone, slim] = [useNarrow(), useSlim()];
  const list = useRef<TableHandle>(null);
  const [text, setText] = useTyped(q);

  const asked = useMemo(() => ({ q: withKind(kind, q), ...(level && { level }) }), [kind, q, level]);
  const { held, seen } = useHeld(asked);
  const [isAway, setAway] = useState(false);
  const still = useStill(seen, isAway);
  const kinds = useFn(eventKindsFn, seen, { refetchInterval: false, staleTime: 60_000 });
  const table = useFn(eventTableFn, { ...seen, ...asked }, { refetchInterval: false, staleTime: 60_000 });
  const of = table.data;
  const figures = useFn(eventFiguresFn, { ...seen, ...asked, rail: of?.rail ?? [], main: of?.main ?? null }, { enabled: of !== undefined, refetchInterval: false, moves: ["rail"] });
  const strip = useFn(eventStripFn, { ...seen, ...asked }, { refetchInterval: false });
  const groups = by?.split(",").filter(Boolean).slice(0, 2) ?? [];
  const chosen = useMemo(() => (cols === undefined ? (of?.columns ?? []) : cols.split(",").filter(Boolean)), [cols, of]);
  const wanted = useMemo(() => ({ ...asked, title: of?.title ?? null, main: of?.main ?? null, spent: of?.spent ?? [], columns: chosen }), [asked, of, chosen]);
  const reading = useMemo(() => ({ ...still, ...wanted }), [still, wanted]);
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, ...rows } = useInfiniteQuery({
    queryKey: ["events", reading],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) => eventRowsFn({ data: { ...reading, before: pageParam, limit: 100 }, signal }),
    getNextPageParam: ({ next }) => next ?? undefined,
    placeholderData: lastOf(["events", reading]),
    enabled: of !== undefined && !groups.length,
  });
  const newest = useFn(eventRowsFn, { ...seen, ...wanted, limit: 100 }, { enabled: scope.live && isAway && of !== undefined, refetchInterval: false }).data?.rows;
  const { rows: all, fresh, waits } = useArriving({ rows: useMemo(() => withNewest(scope.live ? newest : undefined, data?.pages), [scope.live, newest, data]), id: idOf, of: held, isBefore: rows.isPlaceholderData, live: scope.live, isReading: isAway });
  const more = useCallback(() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const first = data?.pages[0]?.rows;
  const listed = usePlan<Listed>(`events ${kind}`, useMemo(() => (of && first ? listedOf(of, chosen, first) : undefined), [of, chosen, first]), FIRST);
  const longest = useMemo(() => longestIn(all), [all]);
  const dated = seen.to - seen.from > DAY;
  const words = useMemo(() => plainWords(q), [q]);
  const columns = useMemo(() => eventColumns(listed, { dated, longest, words }), [listed, dated, longest, words]);

  const isOpen = event !== undefined;
  // From one to the next is no step: Back leads to the list, not through each of them.
  const open = (id: string) => (isOpen ? set : step)({ event: id });
  const next = all && event ? all[all.findIndex(({ id }) => id === event) + 1] : undefined;
  useEffect(() => { if (all && event && !next) more(); }, [all, event, next, more]);
  useEffect(() => {
    if (!isOpen) return;
    const back = (key: globalThis.KeyboardEvent) => { if (key.key === "Escape" && !key.defaultPrevented && !(key.target as HTMLElement).closest("input, textarea, [role=dialog], [role=menu]")) step({ event: undefined }); };
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, [isOpen, step]);
  // The list is drawn again beside the event: the keys go on from the same row.
  const was = useRef(isOpen);
  useEffect(() => {
    if (was.current === isOpen) return;
    was.current = isOpen;
    if (document.activeElement === document.body) list.current?.focus();
  }, [isOpen]);

  const press = (field: string, value: string) => step({ q: toggled(q, field, value) || undefined, event: undefined });
  const others = kinds.data?.map((one) => one.kind) ?? [];
  const name = kindName(kind, others);
  const found = figures.data ?? undefined;
  const narrowed = Boolean(q || level);
  const rail = found?.rail.filter(({ values }) => values.length > 0);
  const lists = usePlan(`event values ${kind}`, rail?.map(({ field }) => field), of?.rail ?? ["level"]);
  const none = narrowed ? <Unmatched text={q || undefined} onClear={() => step({ q: undefined, level: undefined })} /> : "None in this period";
  const compare = () => go("/logs/compare", { kind, q: q || undefined });

  const table_ = (
    <Table ref={list} label={name} of={of ? { ...rows, data } : table} columns={columns} rows={of && all} rowId={idOf} isBad={(one) => listed.title === null && (one.level === "error" || one.level === "fatal")} selected={event ?? null} onSelect={open}
      onEnd={more} fresh={fresh} onAway={setAway} empty={none} />
  );
  const above = (
    <>
      <Summary of={of} found={found} name={name} narrowed={narrowed} onLimit={(over) => step({ q: (of?.main ? withLimit(q, of.main, over) : q) || undefined })} onAll={() => step({ q: undefined, level: undefined })} />
      <OverTime of={strip.data} from={seen.from} to={seen.to} narrowed={narrowed} bad={Boolean(of?.limit) || (level?.includes("error") ?? false) || /(^|\s)level[:=]error/.test(q)} />
      {groups.length ? <Groups by={groups} asked={{ ...seen, ...asked }} empty={none} onOpen={(values) => step({ by: undefined, q: groups.reduce((asks, field, i) => toggled(asks, field, values[i] ?? ""), q) })} /> : table_}
    </>
  );
  return (
    <>
      <BarName name={name}>
        <Crumbs>{name}</Crumbs>
        <Menu trigger={<IconButton kind="quiet" icon="chevron" label="Other kinds" />}>
          {(kinds.data ?? []).map((one) => <MenuItem key={one.kind} aside={say.count(one.lines)} onSelect={() => step({ kind: one.kind === "log" ? undefined : one.kind, q: undefined, event: undefined, by: undefined, cols: undefined, level: undefined })}>{one.kind === "log" ? "Lines" : kindName(one.kind, others)}</MenuItem>)}
          <MenuLine />
          <MenuItem onSelect={() => step({ kind: undefined, q: undefined, event: undefined, by: undefined, cols: undefined })}>All events</MenuItem>
        </Menu>
      </BarName>
      <BarTools>{phone ? <BarMenu><MenuItem onSelect={compare}>Compare</MenuItem></BarMenu> : <Button onClick={compare}>Compare</Button>}</BarTools>
      <Bar end={!of ? <>{lists.length > 0 && <ValuesMenu q={q} onPress={press} />}<Button caret disabled>Group</Button><Button disabled>Columns</Button></> : <>
        {lists.length > 0 && <ValuesMenu of={rail} q={q} onPress={press} />}
        {of.rail.length + of.columns.length > 0 && <Menu align="end" trigger={<Button caret>Group</Button>}>
          {[...new Set([...of.rail, ...of.columns, ...groups])].map((field) => <MenuCheck key={field} on={groups.includes(field)} onChange={(on) => step({ by: (on ? [...groups, field].slice(-2) : groups.filter((one) => one !== field)).join(",") || undefined, event: undefined })}>{labelOf(field)}</MenuCheck>)}
        </Menu>}
        <ColumnsButton of={of} kind={kind} columns={chosen} onChange={(to) => step({ cols: to?.join(",") })} />
      </>}>
        {waits > 0 && <Button onClick={() => list.current?.top()}>{`${say.count(waits)} new`}</Button>}
        <QueryField label="Filter" hint={of?.main ? `${of.main}>300` : "Filter"} end={found && (narrowed ? `${say.count(found.events)} of ${say.count(found.of)}` : say.count(found.of))} value={text} onChange={setText} onLeave={() => list.current?.focus()} />
      </Bar>
      {isOpen ? <div className={css.beside}>{!slim && <div>{table_}</div>}<Story id={event} limit={of?.limit ?? null} rail={of?.rail ?? []} onOnly={press} onNext={next && (() => open(next.id))} onClose={slim ? () => step({ event: undefined }) : undefined} /></div>
        : lists.length ? <Narrowed by={<Values of={rail} names={lists} q={q} onPress={press} />}>{above}</Narrowed>
        : above}
    </>
  );
}

/** Four figures, each a way to look at them: those over the limit, all of them, the slower half, the slowest. Events without a number are counted in the search alone. */
function Summary({ of, found, name, narrowed, onLimit, onAll }: { of: EventTable | undefined; found: EventFigures | undefined; name: string; narrowed: boolean; onLimit: (over: number | null) => void; onAll: () => void }) {
  const shown = of && found && figuresOf(of, found, name, narrowed);
  const plan = usePlan<FigureToCome[]>(`event figures ${name} ${narrowed}`, shown?.map(({ id, label, tone, note }) => ({ id, label, tone, ...(note !== undefined && { note: true as const }) })), [{ id: "all", label: name }, { id: "half", label: "Median" }, { id: "most", label: "Slowest 5%" }]);
  const common = { label: name, value: narrowed ? "asked" : "all" };
  if (!shown) return plan.length > 0 && <Figures {...common} waiting figures={plan} />;
  const near = (value: number) => (value >= 20 ? Math.round(value) : Math.round(value * 100) / 100);
  return shown.length > 0 && <Figures {...common} figures={shown} onChange={(id) => { if (id === "all") onAll(); else if (id !== "asked" && found.all) onLimit(near(id === "half" ? found.all.half : found.all.most)); }} />;
}
function figuresOf({ main, limit }: EventTable, found: EventFigures, name: string, narrowed: boolean): Figure[] {
  if (main === null) return [];
  const { all, before } = found;
  return [
    ...(narrowed ? [{ id: "asked", label: limit ? `Over ${amount(limit.field, limit.over)}` : "Found", value: say.count(found.events), note: found.of && found.events ? say.share(found.events / found.of) : undefined, tone: limit ? ("bad" as const) : undefined }] : []),
    { id: "all", label: name, value: say.count(found.of) },
    ...(all ? [
      { id: "half", label: "Median", ...say.read(amount(main, all.half)) },
      { id: "most", label: isTime(main) ? "Slowest 5%" : "Highest 5%", ...say.read(amount(main, all.most)), note: before && far(all.most, before.most) ? `usually ${amount(main, before.most)}` : undefined },
    ] : []),
  ];
}
/** What is as usual needs no word. */
const far = (now: number, before: number) => Math.abs(now - before) > before * 0.1;
