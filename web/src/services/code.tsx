import type { Method, MethodPage } from "@server/api/services.ts";
import { useMemo, useState } from "react";
import { methodPageFn, serviceCodeFn } from "@web/fns/services.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { figure, rate, share, times } from "@web/lib/say.ts";
import type { Subject } from "@web/lib/subject.ts";
import { Answer, Bar, Block, ButtonLink, Code, columnsOf, Compared, Empty, Field, Hole, Ident, Legend, longestOf, Measure, Name, Named, Pairs, Segmented, Shares, type SharePart, Split, StepArea, Table, Tag, Unmatched, usePlan, type Columns } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { providerOf } from "./provider.tsx";
import { Lines, linesOf } from "./route.tsx";
import { askerOf, ran } from "./statement.tsx";

type Search = { by?: "function"; fn?: string; q?: string };

const folderOf = (module: string) => module.split(/[_-]/).filter(Boolean).map((part, i) => (i ? part : part[0]!.toUpperCase() + part.slice(1))).join(" ") || "Elsewhere";
const FaultOf = ({ fault }: { fault: NonNullable<Method["fault"]> }) => <Tag>{fault.kind === "queries" ? times(fault.n, "query") : `${share(fault.share)} fail`}</Tag>;
const tookOf = ({ own, waiting }: Method) => (own ?? 0) + waiting;

/** What the list has to say, for the next wait. A service whose spans only say who asks has no time of its own to show. */
type Has = { own: boolean; fault: boolean };
const PARTS = { own: { id: "own", label: "Its own time", as: "code" }, waiting: { id: "waiting", label: "Waiting", as: "queue" } } as const satisfies Record<string, Omit<SharePart, "value">>;
const method = columnsOf<Method>();
/** `narrow`: a phone has room for one figure, and what is wrong comes before how often it runs. */
const columnsFor = ({ own, fault }: Has, most: number, narrow: boolean): Columns<Method> => [
  method.accessor("name", { header: "Function", cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(216px, 1.2fr)", phone: "minmax(150px, 1fr)" } }),
  ...(fault ? [method.accessor((one) => (one.fault?.kind === "queries" ? one.fault.n : one.fault ? 1 : 0), { id: "fault", header: narrow ? "Runs/min" : "", enableSorting: false, cell: ({ row: { original } }) => (original.fault ? <FaultOf fault={original.fault} /> : narrow && rate(original.perMinute)), meta: { width: "104px", waits: narrow ? "figure" as const : "nothing" as const, ...(narrow && { align: "end" as const }) } })] : []),
  method.accessor(tookOf, { id: "time", header: () => <Legend else="Time" of={own ? [PARTS.own, PARTS.waiting] : [PARTS.waiting]} />, cell: ({ row: { original } }) => <Shares parts={[{ ...PARTS.own, value: original.own ?? 0 }, { ...PARTS.waiting, value: original.waiting }]} of={most} format={ran} />, meta: { width: "minmax(120px, 1fr)", phone: false, waits: "bar" } }),
  ...(own ? [method.accessor((one) => one.own ?? -1, { id: "own", header: "Own/min", cell: ({ row: { original } }) => original.own !== null && ran(original.own), meta: { width: "92px", align: "end" as const, phone: false as const } })] : []),
  method.accessor("perMinute", { header: "Runs/min", cell: (cell) => rate(cell.getValue()), meta: { width: "92px", align: "end", phone: fault && narrow ? false : "80px" } }),
];

/** The functions of a service: how long each works by itself, and how long it waits. */
export function CodeOf({ name, by, fn, q = "", step, set }: Search & { name: string; step: (patch: Search) => void; set: (patch: Search) => void }) {
  const [open, setOpen] = useState(false);
  const narrow = useNarrow();
  const asked = useScoped(serviceCodeFn, { name });
  const all = asked.data;
  const has = usePlan("code", all && { own: all.some(({ own }) => own !== null), fault: all.some(({ fault }) => fault) }, { own: true, fault: false });
  const wanted = q.trim().toLowerCase();
  const rows = useMemo(() => {
    const found = all?.filter((one) => `${folderOf(one.module)} ${one.name}`.toLowerCase().includes(wanted));
    return by ? found?.toSorted((a, b) => tookOf(b) - tookOf(a)) : found;
  }, [all, wanted, by]);
  const columns = useMemo(() => columnsFor(has, longestOf(all?.map(tookOf) ?? []), narrow), [has.own, has.fault, all, narrow]); // oxlint-disable-line react-hooks/exhaustive-deps
  const one = rows?.find((row) => row.name === fn) ?? rows?.[0];
  const list = (
    <Split label="This function" open={open && one !== undefined} onClose={() => setOpen(false)} rail={rows && !one ? null : <Rail key={one?.name} service={name} one={one} onFunction={(next) => set({ fn: next })} />}>
      <Block list title="Functions">
        <Bar end={<Segmented label="Order" options={[{ value: "module", label: "By module" }, { value: "function", label: "By function" }]} value={by ?? "module"} onChange={(next) => step({ by: next === "function" ? "function" : undefined })} />}>
          <Field label="Find a function" hideLabel icon="search" type="search" placeholder="Find a function" shortcut="/" value={q} onValueChange={(next: string) => set({ q: next || undefined })} />
        </Bar>
        <Table label="Functions" of={asked} columns={columns} rows={rows} rowId={(row) => row.id} group={by ? undefined : ({ module }) => folderOf(module)} selected={one?.id} onSelect={(id) => { set({ fn: id }); setOpen(true); }} empty={<Unmatched text={q} onClear={() => set({ q: undefined })} />} />
      </Block>
    </Split>
  );
  return all?.length === 0 ? <Empty kind="service" behind={list} action={<ButtonLink render={<Go to="/traces" search={{ svc: name, is: "all" }} />}>Its traces</ButtonLink>}>No function named in its traces</Empty> : list;
}

/** What is said of a function, for the next wait: `place`: how many lines of its file, 0 for its address alone. `calls`: the same of the only one that calls it. */
type Plan = { steps: boolean; place: number | null; callers: boolean; calls: number };
const FIRST: Plan = { steps: true, place: 0, callers: true, calls: 0 };
const planOf = ({ each, steps, place, source, callers }: MethodPage): Plan => ({ steps: each !== null || steps.length > 0, place: place && (source ? linesOf(source, true) : 0), callers: callers.length > 0, calls: callers[0]?.source ? linesOf(callers[0].source, true) : 0 });

function Rail({ service, one, onFunction }: { service: string; one: Method | undefined; onFunction: (name: string) => void }) {
  const asked = useScoped(methodPageFn, { name: service, method: one?.name ?? "" }, { enabled: one !== undefined });
  const plan = usePlan("function", asked.data && planOf(asked.data), FIRST);
  const file = (page?: MethodPage) => (
    <>
      <Block kind="service" tone={one?.fault ? "bad" : undefined} title={one ? <Ident>{one.name}</Ident> : <Hole w={148} />} tag={one?.fault && <FaultOf fault={one.fault} />}>
        {one ? <Measure value={rate(one.perMinute)} label="runs a minute" aside={page?.each && `p95 ${ran(page.each.p95)}`} /> : <Measure />}
        {page ? <StepArea values={page.series} height={56} /> : <StepArea waiting height={56} />}
      </Block>
      {plan.steps && <Block kind="clock" title="One run"><OneRun page={page} onFunction={onFunction} /></Block>}
      {plan.place !== null && <Written page={page} lines={plan.place} />}
      {plan.callers && <Block kind="traces" title="Called from"><Callers page={page} onFunction={onFunction} />{plan.calls > 0 && (page?.callers[0]?.source ? <Lines source={page.callers[0].source} short /> : <Code lang="ts" waiting={plan.calls} />)}</Block>}
    </>
  );
  return <Answer of={asked} waiting={file()}>{file}</Answer>;
}

const fileOf = ({ path, line }: { path: string; line: number }) => `${path.split("/").at(-1)}${line ? `:${line}` : ""}`;
/** Its lines when Vigie can read the repository, or else where they are. */
function Written({ page, lines }: { page: MethodPage | undefined; lines: number }) {
  const { place, source } = page ?? {};
  if (!lines) return <Block kind="file" title="Written in">{place ? <Pairs rows={[["File", <Ident key="file">{`${place.path}${place.line ? `:${place.line}` : ""}`}</Ident>]]} /> : <Pairs waiting={["File"]} />}</Block>;
  return <Block kind="file" title={place ? <span title={place.path}><Ident>{fileOf(place)}</Ident></span> : <Hole w={132} />}>{source ? <Lines source={source} short /> : <Code lang="ts" waiting={lines} />}</Block>;
}

/** What one run is made of. `of`: the page of a query or of a provider, or another function. */
type Step = { id: string; kind: "own" | MethodPage["steps"][number]["kind"]; name: string; times: number; took: number; of?: Subject };
const stepsOf = ({ each, steps }: MethodPage): Step[] => [
  ...(each ? [{ id: "own", kind: "own" as const, name: "Itself", times: 1, took: each.own }] : []),
  ...steps.map(({ kind, name, host, hash, times, took }, nth): Step => ({ id: `${kind} ${name} ${nth}`, kind, name, times, took, of: kind === "database" ? { is: "query", hash, name } : kind === "provider" ? providerOf(host) : undefined })),
];
const step = columnsOf<Step>();
const stepsFor = (top: number): Columns<Step> => [
  step.accessor("name", { header: "", enableSorting: false, cell: ({ row: { original: { kind, name, of } } }) => (kind === "own" ? name : kind === "code" ? <Ident>{name}</Ident> : of?.is === "query" ? <Name of={of} plain bare /> : <Named kind={kind}>{name}</Named>), meta: { width: "minmax(110px, 1fr)", waits: "name" } }),
  step.accessor("times", { header: "", enableSorting: false, cell: (cell) => cell.getValue() >= 1.5 && figure(cell.getValue(), "x"), meta: { width: "62px", align: "end", waits: "nothing" } }),
  step.accessor("took", { header: "", enableSorting: false, cell: (cell) => <Compared share={cell.getValue() / (top || 1)}>{ran(cell.getValue())}</Compared>, meta: { width: "150px", waits: "compared" } }),
];
function OneRun({ page, onFunction }: { page: MethodPage | undefined; onFunction: (name: string) => void }) {
  const open = useOpen();
  const rows = page && stepsOf(page);
  return <Table label="One run" fit bare columns={stepsFor(Math.max(0, ...(rows ?? []).map(({ took }) => took)))} rows={rows} rowId={({ id }) => id} onOpen={(id) => { const { of, kind, name } = rows!.find((one) => one.id === id)!; if (of) open(of); else if (kind === "code") onFunction(name); }} empty="" />;
}

type Caller = MethodPage["callers"][number];
/** A route by its method and its path, a job by its name. Anything else a span was called has no page. */
const askerIn = ({ name, entry }: Caller) => (name || !/^[A-Z]+ \/|^\S+$/.test(entry) ? undefined : askerOf({ entry, job: !entry.includes(" ") }));
const idOf = ({ name, path, line, entry }: Caller) => `${name || entry} ${path}:${line}`;
const caller = columnsOf<Caller>();
const callersFor = (placed: boolean): Columns<Caller> => [
  caller.accessor("name", { header: "", enableSorting: false, cell: ({ row: { original } }) => { const of = askerIn(original); return of ? <Name of={of} plain bare /> : <Ident>{original.name || original.entry}</Ident>; }, meta: { width: "minmax(150px, 1.4fr)", waits: "name" } }),
  ...(placed ? [caller.accessor("path", { header: "", enableSorting: false, cell: ({ row: { original } }) => original.path && <span title={original.path}><Ident>{fileOf(original)}</Ident></span>, meta: { width: "minmax(96px, 1fr)", align: "end" as const, waits: "nothing" as const } })] : []),
];
function Callers({ page, onFunction }: { page: MethodPage | undefined; onFunction: (name: string) => void }) {
  const open = useOpen();
  return <Table label="Called from" fit bare columns={callersFor(page?.callers.some(({ path }) => path) ?? false)} rows={page?.callers} rowId={idOf} onOpen={(id) => { const one = page!.callers.find((each) => idOf(each) === id)!; const of = askerIn(one); if (of) open(of); else if (one.name) onFunction(one.name); }} empty="" />;
}
