import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { TraceBox, TraceField, TraceIs } from "@server/api/trace-list.ts";
import { traceApartFn, traceFieldFn, traceLinesFn, traceNearFn } from "@web/fns/traces.ts";
import { useAddress } from "@web/lib/address.ts";
import { lastOf, useFn } from "@web/lib/api.ts";
import { useGo, useStep } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useHeld, useStill, withNewest } from "@web/lib/held.ts";
import { toggled } from "@web/lib/query.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, Button, Legend, Segmented, Split, Table, type TableHandle, Tabs, Unmatched, useArriving, usePlan } from "../kit/index.ts";
import { FAMILY, shadeOf } from "@web/lib/steps.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { useBefore } from "../shell/before.ts";
import { readKept, writeKept } from "../shell/keep.ts";
import { KeptSearches } from "../shell/kept.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { QueryField } from "../shell/query-field.tsx";
import { useTyped } from "../shell/typed.ts";
import { ApartRail } from "../traces/apart-rail.tsx";
import { type Listed, listedOf, traceColumns } from "../traces/columns.tsx";
import { Field, FieldFacts } from "../traces/field.tsx";
import { TraceRail } from "../traces/trace-rail.tsx";
import { firstOf } from "../traces/ways.ts";

const search = z
  .object({
    /** What is typed: `route:/checkout took:>1s failed`. */
    q: z.coerce.string().optional().catch(undefined),
    /** Only what began so. Left out: the requests, or all of them where there is no request. */
    is: z.enum(["request", "job", "all"]).optional().catch(undefined),
    /** Left out: the slowest, or the newest while it follows what arrives. */
    sort: z.enum(["new", "slow", "failed"]).optional().catch(undefined),
    /** Drawn on the picture: two moments, two lengths in ms. */
    box: z.string().regex(/^\d+,\d+,[\d.]+,[\d.]+$/).optional().catch(undefined),
    /** In the rail. */
    trace: z.string().optional().catch(undefined),
    /** From links of V1. */
    f: z.string().optional().catch(undefined),
    sel: z.string().optional().catch(undefined),
  })
  .transform(({ f, sel, sort, trace, ...rest }) => ({ ...rest, sort: sort ?? (f === "error" ? ("failed" as const) : undefined), trace: trace ?? sel }));
export const Route = createFileRoute("/_app/traces/")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: TracesPage });

const [MINUTE, DAY] = [60_000, 86_400_000];
/** What is kept of this list under a name. A part drawn on the picture belongs to its moment. */
const KEPT = ["q", "sort", "is"] as const;
const LOUD = ["failed"];
const ORDERS = [{ value: "new", label: "Newest" }, { value: "slow", label: "Slowest" }, { value: "failed", label: "Failed" }] as const;
const KINDS = [["request", "Requests"], ["job", "Jobs"], ["all", "All"]] as const;
/** What each is counted by, to know when the last one was. */
const PART = { request: "request", job: "run", all: "trace" } as const;
const kindOf = (one: string | undefined): TraceIs | "all" => (one === "request" || one === "job" ? one : "all");
const orderOf = (one: string | undefined): "new" | "slow" | "failed" => (one === "slow" || one === "failed" ? one : "new");
/** One kept before the two had a name is of all of them, the newest first. */
const keptOf = (filter: string) => { const { q, sort, is } = readKept(filter, KEPT); return { q, sort: orderOf(sort), is: kindOf(is) }; };
const boxOf = (text: string | undefined): TraceBox | null => { if (!text) return null; const [from, to, least, most] = text.split(",").map(Number) as [number, number, number, number]; return { from, to, least, most }; };
const writeBox = ({ from, to, least, most }: TraceBox) => [Math.round(from), Math.round(to), Number(least.toPrecision(4)), Number(most.toPrecision(4))].join(",");
const idOf = ({ id }: { id: string }) => id;

function TracesPage() {
  const { at: { q = "", is: only, sort, box: drawn, trace }, step, set } = useAddress(Route);
  const go = useGo();
  const zoom = useStep();
  const scope = useScope();
  const [narrow, slim] = [useNarrow(), useSlim()];
  const list = useRef<TableHandle>(null);
  const [open, setOpen] = useState(trace !== undefined);
  const box = useMemo(() => boxOf(drawn), [drawn]);
  const { by } = firstOf({ q, is: only, sort, sums: undefined, isLive: scope.live });
  const words = useMemo(() => ({ ...(q.trim() && { q }), ...(by === "failed" && { failed: true }) }), [q, by]);
  const { held, seen } = useHeld(words);
  // The picture has every kind, so another tab asks nothing more of it.
  const field = useFn(traceFieldFn, { ...seen, ...words }, { refetchInterval: false });
  const sums = field.data?.sums;
  const { shown } = firstOf({ q, is: only, sort, sums, isLive: scope.live });
  // Words that come here say what was shown: the list stays the one that is searched.
  const same = { is: sums ? shown : only, sort: by };
  const [text, setText] = useTyped(q, "trace", same);
  const is: TraceIs | undefined = shown === "all" ? undefined : shown;
  const asked = useMemo(() => ({ ...words, ...(is && { is }) }), [words, is]);
  const [isAway, setAway] = useState(false);
  const still = useStill(seen, isAway);
  const wanted = useMemo(() => ({ ...asked, ...(box && { box }), ...(by === "slow" && { slowest: true }) }), [asked, box, by]);
  const what = useMemo(() => ({ ...still, ...wanted }), [still, wanted]);
  const apart = useFn(traceApartFn, { ...seen, ...asked, box: box ?? { from: 0, to: 0, least: 0, most: 0 } }, { enabled: box !== null, refetchInterval: false });
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, ...lines } = useInfiniteQuery({
    queryKey: ["traces", what],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => traceLinesFn({ data: { ...what, offset: pageParam, limit: 100 }, signal }),
    getNextPageParam: ({ next }) => next ?? undefined,
    placeholderData: lastOf(["traces", what]),
  });
  // Only where the newest stand first does one arrive.
  const follows = scope.live && !box && by !== "slow";
  const newest = useFn(traceLinesFn, { ...seen, ...wanted, offset: 0, limit: 100 }, { enabled: follows && isAway, refetchInterval: false }).data?.rows;
  const all = useMemo(() => withNewest(follows ? newest : undefined, data?.pages), [follows, newest, data]);
  const { rows: found, fresh, waits } = useArriving({ rows: all, id: idOf, of: held, isBefore: lines.isPlaceholderData, live: follows, isReading: isAway });

  // Nothing like it in this period: the page shows all of the period around it, and those of the week before.
  const isEmpty = data?.pages[0]?.rows.length === 0 && !lines.isPlaceholderData && !box;
  const past = useBefore(traceLinesFn, { ...asked, limit: 100 }, { part: PART[shown], isEmpty, days: 7 });
  const latest = past?.data.rows[0];
  const before = useMemo(() => past && { rows: by === "slow" ? past.data.rows.toSorted((a, b) => b.duration - a.duration) : past.data.rows, says: past.says }, [past?.data, past?.says, by]);
  const rows = before?.rows ?? found;
  const isNarrowed = Boolean(q || by === "failed");
  const whole = useFn(traceFieldFn, seen, { enabled: isEmpty && isNarrowed, refetchInterval: false });
  // There is none at all, whatever is looked for: the picture is of the day that ends with the period, or of the day of the last one.
  const isQuiet = isEmpty && (!isNarrowed || whole.data?.sums[shown].traces === 0);
  const end = latest && latest.t < seen.to - DAY ? latest.t + MINUTE : seen.to;
  // A minute less: the last good answer of a page is looked for by its length, and this is never one of a period.
  const day = { from: end - DAY + MINUTE, to: end };
  const quiet = useFn(traceFieldFn, { ...seen, ...day }, { enabled: isQuiet && (isNarrowed || latest !== undefined) && seen.to - seen.from < DAY, refetchInterval: false, staleTime: Infinity });
  const isPast = isQuiet && (quiet.data?.sums[shown].traces ?? 0) > 0;
  const pictured = isPast ? quiet : isEmpty && isNarrowed && whole.data ? whole : field;
  const span = isPast ? day : { from: seen.from, to: seen.to };

  // The dot that was pressed: its row may be far down the list.
  const [dot, setDot] = useState<{ id: string; t: number; duration: number } | null>(null);
  const here = dot?.id === trace ? dot : (rows?.find(({ id }) => id === trace) ?? null);

  const dated = seen.to - seen.from > DAY || before !== undefined;
  const { customers, says, kinds } = usePlan<Listed>(`traces ${is ?? ""}`, rows?.length ? listedOf(rows) : undefined, { customers: true, says: false, kinds: ["database", "code"] });
  const columns = useMemo(() => traceColumns({ is, dated, customers, says }), [is, dated, customers, says]);

  const select = (id: string) => { set({ trace: id, box: undefined }); setOpen(true); };
  const filter = (name: string, value: string) => { step({ ...same, q: toggled(q, name, value), box: undefined, trace: undefined }); setOpen(false); };
  const near = (part: TraceBox) => void traceNearFn({ data: { ...seen, ...asked, ...span, box: part } }).then((found) => { if (!found) return; setDot(found); select(found.id); });
  const surround = (next: TraceBox | null) => { if (next && isPast) return zoom({ range: undefined, from: next.from, to: next.to }); step({ box: next ? writeBox(next) : undefined, trace: undefined, ...(next && { live: undefined }) }); setOpen(next !== null); };
  const close = () => { set({ box: undefined, trace: undefined }); setOpen(false); };
  useEffect(() => {
    const back = (key: globalThis.KeyboardEvent) => {
      if (key.key !== "Escape" || key.defaultPrevented || slim || !(drawn || trace) || (key.target as HTMLElement).closest("input, textarea, [role=dialog], [role=menu]")) return;
      set({ box: undefined, trace: undefined });
      setOpen(false);
    };
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, [drawn, trace, slim, set]);

  if (field.data?.never) return <Nothing one="trace" part="trace" kind="traces" />;
  const none = (isNarrowed && !isQuiet) || box ? <Unmatched text={q} last={latest && say.at(latest.t, "full")} onClear={() => step({ q: undefined, is: "all", sort: undefined, box: undefined })} /> : <Nothing one={is ?? "trace"} part={PART[shown]} kind="traces" />;
  const picture = (of?: TraceField) => <><FieldFacts of={of?.sums[shown]} over={isPast ? `${scope.custom ? "" : "Last "}24 h` : undefined} /><Field of={of} is={is} {...span} framed={isPast ? [seen.from, seen.to] : undefined} now={!scope.custom && span.to === seen.to} box={box} here={here} onBox={surround} onDot={near} /></>;
  const rail = box ? <ApartRail of={apart} box={box} onOnly={filter} onClose={slim ? undefined : close} /> : trace !== undefined ? <TraceRail id={trace} onOnly={filter} onClose={slim ? undefined : close} /> : null;
  const orderBy = (next: string) => step({ sort: orderOf(next), trace: undefined });
  return (
    <Split label={box ? "What sets them apart" : "This trace"} open={open && rail !== null} onClose={() => setOpen(false)} rail={rail}>
      <Block
        title="Traces"
        tabs={<Tabs label="Traces" waiting={!pictured.data} tabs={KINDS.map(([value, label]) => ({ value, label, count: (isPast ? field : pictured).data?.sums[value].traces }))} value={shown} onChange={(next) => step({ is: kindOf(next), box: undefined, trace: undefined })} />}
        actions={<>
          <QueryField label="Find traces" hint="Search traces" loud={LOUD} value={text} onChange={setText} onLeave={() => list.current?.focus()} />
          <Segmented label="Which first" options={ORDERS} value={by} onChange={orderBy} />
          <KeptSearches scope="traces" kind="traces" now={q || only || sort ? writeKept({ q, sort: by, is: shown }) : ""} read={(kept) => writeKept(keptOf(kept))} onPick={(kept) => step({ ...keptOf(kept), box: undefined, trace: undefined })} />
        </>}
      >
        <Answer of={pictured} waiting={picture()}>{picture}</Answer>
      </Block>
      <Block list title={ORDERS.find(({ value }) => value === by)!.label} actions={<>{waits > 0 && <Button onClick={() => list.current?.top()}>{`${say.count(waits)} new`}</Button>}{!narrow && rows?.length !== 0 && <Legend of={kinds.map((kind) => ({ id: kind, label: FAMILY[kind], as: shadeOf(kind) }))} />}</>}>
        <Table low ref={list} of={{ ...lines, data: rows }} label="Traces" columns={columns} rows={found} before={before} rowId={idOf} selected={trace ?? null} onSelect={select} onOpen={(id) => go(toOf({ is: "trace", id }).to)} sort={{ column: by === "slow" ? "duration" : "t", desc: true }} onSort={(next) => { if (next) orderBy(next.column === "duration" ? "slow" : "new"); }} onEnd={() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }} fresh={fresh} onAway={setAway} empty={none} />
      </Block>
    </Split>
  );
}
