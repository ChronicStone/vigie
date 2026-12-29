import { createFileRoute } from "@tanstack/react-router";
import type { ServiceBoard, ServiceRow } from "@server/api/services.ts";
import { serviceBoardFn } from "@web/fns/services.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { count, length, rate, share, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { toOf } from "@web/lib/subject.ts";
import { typed } from "@web/lib/words.ts";
import { Amount, Answer, Block, Chart, ChartGroup, columnsOf, Hole, Measure, Named, Sheet, Table, Unmatched, usePlan, type Columns } from "../kit/index.ts";
import { heldBy, kindOf, lostOf, Machines, type Said, saidOf, serviceOf, ServiceTag, spanOf, tagWide } from "../services/service.tsx";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";
import { Nothing } from "../shell/nothing.tsx";

const search = z.object({ q: typed });
export const Route = createFileRoute("/_app/services/list/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: ServicesPage });

/** More of them than this are a list. */
const BLOCKS = 6;
/** What stands on the page, for the next time it waits. */
type Plan = { /** How wide the tag of each is. */ services: number[]; stores: number; rest: { p95: boolean; machines: boolean } | null; machines: Said | null };
/** The first time: what serves, what works and what is seen, over a database and a cache. */
const FIRST: Plan = { services: [0, 0, 0], stores: 2, rest: null, machines: { service: true, state: false, runtime: true, release: null } };

/** The ones that work have a block, those in trouble first. The rest is a list. */
function sortedOf({ services, machines, stores, ...shared }: ServiceBoard, wanted = "") {
  const has = (name: string) => name.toLowerCase().includes(wanted);
  const found = services.filter(({ name, machines }) => has(name) || machines.some((one) => has(one.name)));
  const drawn = found.filter(({ machines, perMinute, fault }) => fault || machines.length || perMinute >= 1).slice(0, BLOCKS);
  return { ...shared, drawn, rest: found.filter((one) => !drawn.includes(one)), machines: machines.filter(({ service, name }) => has(name) || has(service)), stores: stores.filter(({ name }) => has(name)).slice(0, BLOCKS), does: new Map(services.map(({ name, work }) => [name, work])) };
}
type Sorted = ReturnType<typeof sortedOf>;
const planOf = ({ drawn, rest, machines, stores }: Sorted): Plan => ({
  services: drawn.map(({ fault }) => tagWide(fault)),
  stores: stores.length,
  rest: rest.length ? { p95: rest.some(({ p95 }) => p95 !== null), machines: rest.some(({ machines }) => machines.length > 0) } : null,
  machines: machines.length ? saidOf(machines) : null,
});

function ServicesPage() {
  const { at: { q = "" }, set } = useAddress(Route);
  const { from, to, custom } = useScope();
  const asked = useScoped(serviceBoardFn, {});
  // What is kept for the next wait is the whole page, not what was looked for in it.
  const kept = usePlan("services", asked.data && planOf(sortedOf(asked.data)), FIRST);
  const board = (now?: Sorted) => {
    const plan = now ? planOf(now) : kept;
    return (
      <ChartGroup period={[from, to]} now={custom ? undefined : to}><Sheet>
        {plan.services.map((tag, nth, all) => <Service key={now?.drawn[nth]?.name ?? nth} one={now?.drawn[nth]} board={now} tag={tag} span={spanOf(nth, all.length)} />)}
        {Array.from({ length: plan.stores }, (_, nth) => <Store key={now?.stores[nth]?.system ?? nth} one={now?.stores[nth]} board={now} span={spanOf(nth, plan.stores)} />)}
        {plan.rest && <Block span={12} kind="service" title={plan.services.length ? "Also running" : "Running"} meta={now && count(now.rest.length)}><Rest rows={now?.rest} has={plan.rest} /></Block>}
        {plan.machines && <Machines span={12} machines={now?.machines} does={now?.does ?? NONE} said={plan.machines} />}
      </Sheet></ChartGroup>
    );
  };
  return (
    <>
      <BarTools><Find what="Find a service" q={q} /></BarTools>
      <Answer of={asked} waiting={board()}>
        {(data) => {
          const wanted = q.trim();
          const now = sortedOf(data, wanted.toLowerCase());
          if (now.drawn.length || now.rest.length || now.stores.length) return board(now);
          return wanted ? <Unmatched text={wanted} onClear={() => set({ q: undefined })} /> : <Nothing one="service" part="event" kind="service" waiting={board()} />;
        }}
      </Answer>
    </>
  );
}
const NONE = new Map<never, never>();
const WORK: Record<ServiceRow["work"], string> = { calls: "requests", jobs: "jobs", events: "events" };

/** What there was in each minute, whatever the length of a step: the same figure as over it. */
const aMinute = (values: readonly (number | null)[], step: number) => values.map((value) => value && value / (step / 60_000));
function Pulse({ name, of, height }: { name: string; /** Left out while it is on its way. */ of?: { values: readonly (number | null)[]; start: number; step: number }; height: number }) {
  if (!of) return <Chart waiting quiet title={name} height={height} />;
  return <Chart quiet title={name} start={of.start} step={of.step} height={height} format={rate} series={[{ id: "work", label: name, tone: 1, values: aMinute(of.values, of.step), fill: true }]} />;
}

function Service({ one, board, tag, span }: { /** Left out while it is on its way. */ one: ServiceRow | undefined; board: Sorted | undefined; tag: number; span: 4 | 6 | 12 }) {
  const lost = lostOf(one?.fault);
  return (
    <Block
      span={span} kind={kindOf(one?.work)} tone={one?.fault ? "bad" : undefined} title={one?.name ?? <Hole w={104} />} opens={Boolean(one)} link={one && <Go {...toOf(serviceOf(one.name))} />}
      tag={one?.fault ? <ServiceTag fault={one.fault} now={board!.now} /> : tag > 0 && <Hole w={tag} as="tag" />}
    >
      {one ? <Measure value={rate(one.perMinute)} label={`${WORK[one.work]}/min`} aside={lost ? <strong>{heldBy(lost)}</strong> : one.p95 !== null && <>p95 <strong><Amount>{length(one.p95)}</Amount></strong></>} /> : <Measure />}
      <Pulse name={one ? `${WORK[one.work]} a minute` : ""} of={one && board && { values: one.series, start: board.start, step: board.step }} height={208} />
    </Block>
  );
}

function Store({ one, board, span }: { one: Sorted["stores"][number] | undefined; board: Sorted | undefined; span: 4 | 6 | 12 }) {
  if (!one || !board) return <Block span={span} kind="database" title={<Hole w={72} />}><Measure /><Pulse name="" height={128} /></Block>;
  const { pool, found, stores, shared } = board;
  const isCache = one.kind === "cache";
  const work = isCache ? "reads" : "queries";
  const aside = isCache ? found !== null && <><strong>{share(found)}</strong> found</> : pool && stores.filter(({ kind }) => kind === "database").length === 1 && <><strong>{count(pool.used)}</strong> of {times(pool.open, "connection")}</>;
  return (
    <Block span={span} kind={isCache ? "cache" : "database"} title={one.name} opens link={<Go {...(isCache ? toOf({ is: "dashboard", id: "cache" }) : { to: "/services/database" })} />}>
      <Measure value={rate(one.perMinute)} label={`${work}/min`} aside={aside} />
      <Pulse name={`${work} a minute`} of={{ values: one.series, ...shared }} height={128} />
    </Block>
  );
}

const row = columnsOf<ServiceRow>();
/** A head over nothing says nothing. */
const columnsFor = (has: NonNullable<Plan["rest"]>): Columns<ServiceRow> => [
  row.accessor("name", { header: "Service", cell: (cell) => <Named kind="service">{cell.getValue()}</Named>, meta: { width: "minmax(160px, 1fr)" } }),
  row.accessor("perMinute", { header: "A minute", cell: ({ row: { original } }) => `${rate(original.perMinute)} ${WORK[original.work]}`, meta: { width: "150px", align: "end", phone: "104px" } }),
  ...(has.p95 ? [row.accessor((one) => one.p95 ?? -1, { id: "p95", header: "p95", cell: ({ row: { original } }) => original.p95 !== null && length(original.p95), meta: { width: "110px", align: "end" as const, phone: false as const } })] : []),
  ...(has.machines ? [row.accessor((one) => one.machines.length, { id: "machines", header: "Machines", cell: (cell) => cell.getValue() > 0 && count(cell.getValue()), meta: { width: "110px", align: "end" as const, phone: false as const } })] : []),
];
function Rest({ rows, has }: { rows: ServiceRow[] | undefined; has: NonNullable<Plan["rest"]> }) {
  const open = useOpen();
  return <Table label="Also running" fit columns={columnsFor(has)} rows={rows} rowId={({ name }) => name} onOpen={(name) => open(serviceOf(name))} empty="" />;
}
