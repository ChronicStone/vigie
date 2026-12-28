import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { TraceBox, TraceIs } from "@server/api/trace-list.ts";
import { traceApartFn, traceFieldFn, traceLinesFn, traceNearFn } from "@web/fns/traces.ts";
import { useAddress } from "@web/lib/address.ts";
import { lastOf, useFn } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useHeld, useStill, withNewest } from "@web/lib/held.ts";
import { toggled } from "@web/lib/query.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Block, Button, Legend, Segmented, Split, Table, type TableHandle, Tabs, Unmatched, useArriving, usePlan } from "../kit/index.ts";
import { FAMILY, shadeOf } from "@web/lib/steps.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { readKept, writeKept } from "../shell/keep.ts";
import { KeptSearches } from "../shell/kept.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { QueryField } from "../shell/query-field.tsx";
import { useTyped } from "../shell/typed.ts";
import { ApartRail } from "../traces/apart-rail.tsx";
import { type Listed, listedOf, traceColumns } from "../traces/columns.tsx";
import { Field, FieldFacts } from "../traces/field.tsx";
import { TraceRail } from "../traces/trace-rail.tsx";

const search = z
  .object({
    /** What is typed: `route:/checkout took:>1s failed`. */
    q: z.coerce.string().optional().catch(undefined),
    /** Only what began so. Left out: all of them. */
    is: z.enum(["request", "job"]).optional().catch(undefined),
    sort: z.enum(["slow", "failed"]).optional().catch(undefined),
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

const DAY = 86_400_000;
/** What is kept of this list under a name. A part drawn on the picture belongs to its moment. */
const KEPT = ["q", "sort", "is"] as const;
const LOUD = ["failed"];
const ORDERS = [{ value: "new", label: "Newest" }, { value: "slow", label: "Slowest" }, { value: "failed", label: "Failed" }] as const;
const KINDS = [["all", "All"], ["request", "Requests"], ["job", "Jobs"]] as const;
const isOf = (one: string | undefined): TraceIs | undefined => (one === "request" || one === "job" ? one : undefined);
const boxOf = (text: string | undefined): TraceBox | null => { if (!text) return null; const [from, to, least, most] = text.split(",").map(Number) as [number, number, number, number]; return { from, to, least, most }; };
const writeBox = ({ from, to, least, most }: TraceBox) => [Math.round(from), Math.round(to), Number(least.toPrecision(4)), Number(most.toPrecision(4))].join(",");
const idOf = ({ id }: { id: string }) => id;

function TracesPage() {
  const { at: { q = "", is, sort, box: drawn, trace }, step, set } = useAddress(Route);
  const go = useGo();
  const scope = useScope();
  const [narrow, slim] = [useNarrow(), useSlim()];
  const list = useRef<TableHandle>(null);
  const [open, setOpen] = useState(trace !== undefined);
  const [text, setText] = useTyped(q, "trace");

  const box = useMemo(() => boxOf(drawn), [drawn]);
  const words = useMemo(() => ({ ...(q.trim() && { q }), ...(sort === "failed" && { failed: true }) }), [q, sort]);
  const asked = useMemo(() => ({ ...words, ...(is && { is }) }), [words, is]);
  const { held, seen } = useHeld(asked);
  const [isAway, setAway] = useState(false);
  const still = useStill(seen, isAway);
  const wanted = useMemo(() => ({ ...asked, ...(box && { box }), ...(sort === "slow" && { slowest: true }) }), [asked, box, sort]);
  const what = useMemo(() => ({ ...still, ...wanted }), [still, wanted]);
  // The picture has every kind, so another tab asks nothing more of it.
  const field = useFn(traceFieldFn, { ...seen, ...words }, { refetchInterval: false });
  const apart = useFn(traceApartFn, { ...seen, ...asked, box: box ?? { from: 0, to: 0, least: 0, most: 0 } }, { enabled: box !== null, refetchInterval: false });
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage, ...lines } = useInfiniteQuery({
    queryKey: ["traces", what],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => traceLinesFn({ data: { ...what, offset: pageParam, limit: 100 }, signal }),
    getNextPageParam: ({ next }) => next ?? undefined,
    placeholderData: lastOf(["traces", what]),
  });
  // Only where the newest stand first does one arrive.
  const follows = scope.live && !box && sort !== "slow";
  const newest = useFn(traceLinesFn, { ...seen, ...wanted, offset: 0, limit: 100 }, { enabled: follows && isAway, refetchInterval: false }).data?.rows;
  const all = useMemo(() => withNewest(follows ? newest : undefined, data?.pages), [follows, newest, data]);
  const { rows, fresh, waits } = useArriving({ rows: all, id: idOf, of: held, isBefore: lines.isPlaceholderData, live: follows, isReading: isAway });

  // The dot that was pressed: its row may be far down the list.
  const [dot, setDot] = useState<{ id: string; t: number; duration: number } | null>(null);
  const here = dot?.id === trace ? dot : (rows?.find(({ id }) => id === trace) ?? null);

  const dated = seen.to - seen.from > DAY;
  const { customers, says, kinds } = usePlan<Listed>(`traces ${is ?? ""}`, rows?.length ? listedOf(rows) : undefined, { customers: true, says: false, kinds: ["database", "code"] });
  const columns = useMemo(() => traceColumns({ is, dated, customers, says }), [is, dated, customers, says]);

  const select = (id: string) => { set({ trace: id, box: undefined }); setOpen(true); };
  const only = (name: string, value: string) => { step({ q: toggled(q, name, value), box: undefined, trace: undefined }); setOpen(false); };
  const near = (part: TraceBox) => void traceNearFn({ data: { ...seen, ...asked, box: part } }).then((found) => { if (!found) return; setDot(found); select(found.id); });
  const surround = (next: TraceBox | null) => { step({ box: next ? writeBox(next) : undefined, trace: undefined, ...(next && { live: undefined }) }); setOpen(next !== null); };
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
  const none = q || is || sort === "failed" || box ? <Unmatched text={q} onClear={() => step({ q: undefined, is: undefined, sort: undefined, box: undefined })} /> : <Nothing one="trace" part="trace" kind="traces" />;
  const rail = box ? <ApartRail of={apart} box={box} onOnly={only} onClose={slim ? undefined : close} /> : trace !== undefined ? <TraceRail id={trace} onOnly={only} onClose={slim ? undefined : close} /> : null;
  const sums = field.data?.sums;
  const orderBy = (next: string) => step({ sort: next === "slow" || next === "failed" ? next : undefined, trace: undefined });
  return (
    <Split label={box ? "What sets them apart" : "This trace"} open={open && rail !== null} onClose={() => setOpen(false)} rail={rail}>
      <Block
        title="Traces"
        tabs={<Tabs label="Traces" waiting={!sums} tabs={KINDS.map(([value, label]) => ({ value, label, count: sums?.[value].traces }))} value={is ?? "all"} onChange={(next) => step({ is: isOf(next), box: undefined, trace: undefined })} />}
        actions={<>
          <QueryField label="Find traces" hint="route:/checkout  took:>1s  failed" loud={LOUD} value={text} onChange={setText} onLeave={() => list.current?.focus()} />
          <Segmented label="Which first" options={ORDERS} value={sort ?? "new"} onChange={orderBy} />
          <KeptSearches scope="traces" kind="traces" now={writeKept({ q, sort, is })} read={(filter) => writeKept(readKept(filter, KEPT))} onPick={(kept) => { const { sort: by, q: found, is: kind } = readKept(kept, KEPT); step({ q: found, is: isOf(kind), sort: by === "slow" || by === "failed" ? by : undefined, box: undefined, trace: undefined }); }} />
        </>}
      >
        <FieldFacts of={sums?.[is ?? "all"]} />
        <Field of={field.data} is={is} from={seen.from} to={seen.to} now={!scope.custom} box={box} here={here} onBox={surround} onDot={near} />
      </Block>
      <Block list title={ORDERS.find(({ value }) => value === (sort ?? "new"))!.label} actions={<>{waits > 0 && <Button onClick={() => list.current?.top()}>{`${say.count(waits)} new`}</Button>}{!narrow && rows?.length !== 0 && <Legend of={kinds.map((kind) => ({ id: kind, label: FAMILY[kind], as: shadeOf(kind) }))} />}</>}>
        <Table ref={list} of={{ ...lines, data: rows }} label="Traces" columns={columns} rows={rows} rowId={idOf} selected={trace ?? null} onSelect={select} onOpen={(id) => go(toOf({ is: "trace", id }).to)} sort={{ column: sort === "slow" ? "duration" : "t", desc: true }} onSort={(next) => { if (next) orderBy(next.column === "duration" ? "slow" : "new"); }} onEnd={() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }} fresh={fresh} onAway={setAway} empty={none} />
      </Block>
    </Split>
  );
}
