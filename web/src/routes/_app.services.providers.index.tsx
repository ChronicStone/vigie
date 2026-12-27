import { createFileRoute } from "@tanstack/react-router";
import type { ProviderBoard, ProviderRow } from "@server/api/providers.ts";
import { providerBoardFn } from "@web/fns/providers.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useOpen, useZoom } from "@web/lib/go.tsx";
import { count, length, rate, share, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, ChartGroup, columnsOf, Hole, Ident, Measure, Name, Named, Sheet, StepArea, Table, usePlan, type Columns } from "../kit/index.ts";
import { Asked, isRefused, providerOf, TroubleOpening, TroubleTag, WaitingFor } from "../services/provider.tsx";
import { askerOf } from "../services/statement.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { newAt } from "../services/plan.ts";

export const Route = createFileRoute("/_app/services/providers/")({ staticData: { tools: ["services", "period", "live"] }, component: ProvidersPage });

/** What stands on the page, for the next time it waits: those in trouble, and how many queues wait for each, those that are drawn, and if there are others. */
type Plan = { troubled: { held: number; isFailing: boolean }[]; drawn: number; rest: boolean };
const FIRST: Plan = { troubled: [], drawn: 6, rest: true };

/** The ones with a name have a block, in whole rows of three. The rest is a list. */
const BLOCKS = 6;
function sortedOf({ providers, waiting }: ProviderBoard) {
  const troubled = providers.filter(({ trouble }) => trouble).map((one) => ({ one, queues: waiting[one.host] ?? [] }));
  const quiet = providers.filter(({ trouble, named }) => !trouble && named);
  const drawn = quiet.slice(0, Math.min(BLOCKS, quiet.length < 3 ? quiet.length : Math.floor(quiet.length / 3) * 3));
  return { troubled, drawn, rest: providers.filter((one) => !one.trouble && !drawn.includes(one)) };
}
type Sorted = ReturnType<typeof sortedOf>;
const planOf = ({ troubled, drawn, rest }: Sorted): Plan => ({ troubled: troubled.map(({ one, queues }) => ({ held: queues.length, isFailing: isRefused(one.refused) })), drawn: drawn.length, rest: rest.length > 0 });

function ProvidersPage() {
  const asked = useScoped(providerBoardFn, {});
  const { from, to, live } = useScope();
  const zoom = useZoom();
  const plan = usePlan("providers", asked.data && planOf(sortedOf(asked.data)), FIRST);
  const board = (data?: ProviderBoard) => {
    const { troubled, drawn, rest } = data ? sortedOf(data) : { rest: undefined };
    const span = ([12, 12, 6] as const)[plan.drawn] ?? 4;
    return (
      <ChartGroup period={[from, to]} events={[]} now={live ? to : undefined} onZoom={zoom}>
        <Sheet>
          {plan.troubled.map((to, nth) => <Troubled key={troubled?.[nth]?.one.host ?? nth} provider={troubled?.[nth]} at={data} held={to.held} isFailing={to.isFailing} />)}
          {Array.from({ length: plan.drawn }, (_, nth) => <Quiet key={drawn?.[nth]?.host ?? nth} provider={drawn?.[nth]} span={span} />)}
          {plan.rest && <Block span={12} kind="provider" title={plan.drawn || plan.troubled.length ? "Also called" : "Called"} meta={rest && count(rest.length)}><Rest rows={rest} /></Block>}
        </Sheet>
      </ChartGroup>
    );
  };
  return <Answer of={asked} waiting={board()}>{(data) => (data.providers.length ? board(data) : <Nothing one="call to a provider" part="call" kind="provider" waiting={board()} />)}</Answer>;
}

function Troubled({ provider, at: data, held, isFailing }: { /** Left out while it is on its way. */ provider: Sorted["troubled"][number] | undefined; at: ProviderBoard | undefined; held: number; isFailing: boolean }) {
  const { one, queues } = provider ?? {};
  const to = one && toOf(providerOf(one.host));
  return (
    <>
      <Block span={held ? 8 : 12} kind="provider" tone={one && "bad"} title={one?.name ?? <Hole w={96} />} link={to && <Go {...to} />} tag={one ? <TroubleTag trouble={one.trouble} /> : <Hole w={128} as="tag" />} actions={to && <ButtonLink kind="quiet" render={<Go {...to} />}>Open</ButtonLink>}>
        <TroubleOpening provider={one} />
        <Asked of={one && data && { start: data.start, step: data.step, ...one }} isFailing={isFailing} height={180} />
      </Block>
      {held > 0 && <WaitingFor span={4} name={one?.name} queues={queues} opens={held === 1} />}
    </>
  );
}

function Quiet({ provider, span }: { provider: ProviderRow | undefined; span: 4 | 6 | 12 }) {
  if (!provider) return <Block span={span} kind="provider" title={<Hole w={104} />}><Measure /><StepArea waiting height={88} /></Block>;
  const { host, name, p95, calls, perMinute, perMinuteNow, since, asked } = provider;
  // Said only when it fell by more than half, and there was something to fall from.
  const fell = !since && perMinute >= 1 && perMinuteNow < perMinute / 2;
  return (
    <Block span={span} kind="provider" title={name} meta={since ? newAt(since) : undefined} link={<Go {...toOf(providerOf(host))} />}>
      <Measure value={length(p95)} label="p95" aside={perMinute < 0.1 ? times(calls, "call") : fell ? `${rate(perMinuteNow)} a minute, was ${rate(perMinute)}` : `${rate(perMinute)} a minute`} />
      <StepArea values={asked} height={88} />
    </Block>
  );
}

const row = columnsOf<ProviderRow>();
const COLUMNS: Columns<ProviderRow> = [
  row.accessor("name", { header: "Provider", cell: ({ row: { original } }) => <Named kind="provider">{original.named ? original.name : <Ident as="address">{original.name}</Ident>}</Named>, meta: { width: "minmax(180px, 1fr)" } }),
  row.accessor("usedBy", { header: "Used by", cell: (cell) => cell.getValue() && <Name of={askerOf({ entry: cell.getValue(), job: !cell.getValue().includes(" ") })} plain bare />, meta: { width: "minmax(200px, 1fr)", phone: false, waits: "call" } }),
  row.accessor("calls", { header: "Calls", cell: (cell) => count(cell.getValue()), meta: { width: "88px", align: "end", phone: false } }),
  row.accessor("failed", { header: "Failed", cell: (cell) => (cell.getValue() ? share(cell.getValue()) : "0"), meta: { width: "88px", align: "end", phone: false } }),
  row.accessor("p95", { header: "p95", cell: (cell) => length(cell.getValue()), meta: { width: "92px", align: "end", phone: "84px" } }),
];
function Rest({ rows }: { rows: ProviderRow[] | undefined }) {
  const open = useOpen();
  return <Table label="Also called" fit columns={COLUMNS} rows={rows} rowId={({ host }) => host} onOpen={(host) => open(providerOf(host))} empty="" />;
}
