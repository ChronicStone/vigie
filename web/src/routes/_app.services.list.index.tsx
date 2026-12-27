import { createFileRoute } from "@tanstack/react-router";
import type { ServiceBoard, ServiceRow } from "@server/api/services.ts";
import { serviceBoardFn } from "@web/fns/services.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { count, length, rate, share, times } from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { toOf } from "@web/lib/subject.ts";
import { typed } from "@web/lib/words.ts";
import { Answer, Block, ButtonLink, columnsOf, Hole, Measure, Named, Note, Sheet, StepArea, Table, Unmatched, usePlan, type Columns } from "../kit/index.ts";
import { heldBy, Lives, lostOf, Machines, type Said, saidOf, serviceOf, ServiceTag, spanOf, tagWide, workerOf } from "../services/service.tsx";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";
import { Nothing } from "../shell/nothing.tsx";

const search = z.object({ q: typed });
export const Route = createFileRoute("/_app/services/list/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: ServicesPage });

/** More of them than this are a list, and more machines than this are in the table under it. */
const [BLOCKS, LANES] = [6, 4];
/** What stands in the block of a service: how wide its tag is, how many machines it has a line for, if it lost one. */
type Drawn = { tag: number; lanes: number; more: boolean; lost: boolean };
/** What stands on the page, for the next time it waits. */
type Plan = { services: Drawn[]; stores: number; rest: { p95: boolean; machines: boolean } | null; machines: Said | null };
const CALM: Drawn = { tag: 0, lanes: 2, more: false, lost: false };
const FIRST: Plan = { services: [CALM, CALM], stores: 1, rest: null, machines: { service: true, state: false, runtime: true } };

const thereOf = ({ machines }: ServiceRow) => machines.filter(({ stopped }) => !stopped);
/** The ones that work have a block, those in trouble first. The rest is a list. */
function sortedOf({ services, machines, stores, ...shared }: ServiceBoard, wanted = "") {
  const has = (name: string) => name.toLowerCase().includes(wanted);
  const found = services.filter(({ name, machines }) => has(name) || machines.some((one) => has(one.name)));
  const drawn = found.filter(({ machines, perMinute, fault }) => fault || machines.length || perMinute >= 1).slice(0, BLOCKS);
  return { ...shared, drawn, rest: found.filter((one) => !drawn.includes(one)), machines: machines.filter(({ service, name }) => has(name) || has(service)), stores: stores.filter(({ name }) => has(name)).slice(0, BLOCKS), does: new Map(services.map(({ name, work }) => [name, work])) };
}
type Sorted = ReturnType<typeof sortedOf>;
const planOf = ({ drawn, rest, machines, stores }: Sorted): Plan => ({
  services: drawn.map((one) => ({ tag: tagWide(one.fault), lanes: Math.min(LANES, thereOf(one).length), more: thereOf(one).length > LANES, lost: lostOf(one.fault) !== null })),
  stores: stores.length,
  rest: rest.length ? { p95: rest.some(({ p95 }) => p95 !== null), machines: rest.some(({ machines }) => machines.length > 0) } : null,
  machines: machines.length ? saidOf(machines) : null,
});

function ServicesPage() {
  const { at: { q = "" }, set } = useAddress(Route);
  const asked = useScoped(serviceBoardFn, {});
  // What is kept for the next wait is the whole page, not what was looked for in it.
  const kept = usePlan("services", asked.data && planOf(sortedOf(asked.data)), FIRST);
  const board = (now?: Sorted) => {
    const plan = now ? planOf(now) : kept;
    return (
      <Sheet>
        {plan.services.map((to, nth, all) => <Service key={now?.drawn[nth]?.name ?? nth} one={now?.drawn[nth]} plan={to} span={spanOf(nth, all.length)} now={now?.now} />)}
        {Array.from({ length: plan.stores }, (_, nth) => <Store key={now?.stores[nth]?.system ?? nth} one={now?.stores[nth]} board={now} span={spanOf(nth, plan.stores)} />)}
        {plan.rest && <Block span={12} kind="service" title={plan.services.length ? "Also running" : "Running"} meta={now && count(now.rest.length)}><Rest rows={now?.rest} has={plan.rest} /></Block>}
        {plan.machines && <Block span={12} kind="worker" title="Machines" meta={now && count(now.machines.length)}><Machines machines={now?.machines} does={now?.does ?? NONE} said={plan.machines} /></Block>}
      </Sheet>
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

function Service({ one, plan, span, now = 0 }: { /** Left out while it is on its way. */ one: ServiceRow | undefined; plan: Drawn; span: 4 | 6 | 12; now: number | undefined }) {
  const to = one && toOf(serviceOf(one.name));
  const lost = lostOf(one?.fault);
  return (
    <Block
      span={span} kind="service" tone={one?.fault ? "bad" : undefined} title={one?.name ?? <Hole w={104} />} link={to && <Go {...to} />}
      tag={one?.fault ? <ServiceTag fault={one.fault} now={now} /> : plan.tag > 0 && <Hole w={plan.tag} as="tag" />}
      ruled footer={plan.lost && (lost ? <ButtonLink render={<Go {...toOf(workerOf(lost.machine))} />}>{`Open ${lost.machine}`}</ButtonLink> : <Hole w={112} as="control" />)}
    >
      {one ? <Measure value={rate(one.perMinute)} label={`${WORK[one.work]} a minute`} aside={lost ? heldBy(lost) : one.p95 !== null && `p95 ${length(one.p95)}`} /> : <Measure />}
      {plan.lanes > 0 && <Lives service={one?.name} does={one?.work} machines={one && thereOf(one)} lines={plan.lanes} />}
      {plan.more && <Note>{one && times(thereOf(one).length - LANES, "more machine")}</Note>}
      {!plan.lost && (one ? <StepArea values={one.series} height={56} /> : <StepArea waiting height={56} />)}
    </Block>
  );
}

function Store({ one, board, span }: { one: Sorted["stores"][number] | undefined; board: Sorted | undefined; span: 4 | 6 | 12 }) {
  if (!one || !board) return <Block span={span} kind="database" title={<Hole w={72} />}><Measure /><StepArea waiting height={64} /></Block>;
  const { pool, found, stores } = board;
  const isCache = one.kind === "cache";
  const aside = isCache ? found !== null && `${share(found)} found` : pool && stores.filter(({ kind }) => kind === "database").length === 1 && `${count(pool.used)} of ${times(pool.open, "connection")}`;
  return (
    <Block span={span} kind={isCache ? "cache" : "database"} title={one.name} link={<Go {...(isCache ? toOf({ is: "dashboard", id: "cache" }) : { to: "/services/database" })} />}>
      <Measure value={rate(one.perMinute)} label={isCache ? "reads a minute" : "queries a minute"} aside={aside} />
      <StepArea values={one.series} height={64} />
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
