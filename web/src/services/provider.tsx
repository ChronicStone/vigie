import type { ProviderBoard } from "@server/api/providers.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { at, count, length, rate, share } from "@web/lib/say.ts";
import { toOf, type Subject } from "@web/lib/subject.ts";
import { Block, ButtonLink, Chart, columnsOf, Hole, Measure, Name, Table, Tag, type ChartSeries, type Columns } from "../kit/index.ts";

export const providerOf = (host: string) => ({ is: "provider", name: host }) satisfies Subject;
type Trouble = NonNullable<ProviderBoard["providers"][number]["trouble"]>;

/** One call in six that fails is not a provider that is down. */
const isDown = ({ asked, refused }: Trouble) => refused * 2 >= asked;
/** It said no, or it did not answer: two troubles, two words. */
export const TroubleTag = ({ trouble }: { trouble: Trouble | null }) => (trouble ? <Tag tone="bad">{`${trouble.status !== 0 && trouble.status < 500 ? "Refuses" : isDown(trouble) ? "Down" : "Failing"} since ${at(trouble.since)}`}</Tag> : null);

/** What it is asked against what it takes, when it refuses for the pace. Else how much of it fails. */
export function TroubleOpening({ provider }: { provider: { trouble: Trouble | null; perMinuteNow: number; failed: number } | undefined }) {
  if (!provider) return <Measure />;
  const { trouble, perMinuteNow, failed } = provider;
  return trouble?.allowed ? <Measure value={rate(perMinuteNow)} label="asked a minute, now" aside={`${count(trouble.allowed)} allowed`} /> : <Measure value={share(failed)} label="fail" aside={trouble?.why} />;
}

/** The header speaks of the whole period, as the figure under it does. */
const mean = (values: readonly number[]) => values.reduce((sum, n) => sum + n, 0) / Math.max(1, values.length);
type AskedOf = { start: number; step: number; asked: readonly number[]; refused: readonly number[]; trouble: Trouble | null };
export function Asked({ of, isFailing, height }: { of: AskedOf | undefined; /** Two lines to come, not one. */ isFailing: boolean; height: number }) {
  const drawn = { title: "Calls a minute", kind: "bars", height } as const;
  const series = (asked: readonly number[], refused: readonly number[], both: boolean): ChartSeries[] => [{ id: "asked", label: "Asked", tone: 1, values: asked, whole: mean(asked) }, ...(both ? [{ id: "refused", label: "Failed", tone: "bad" as const, values: refused, whole: mean(refused) }] : [])];
  if (!of) return <Chart waiting {...drawn} series={series([], [], isFailing)} />;
  return <Chart {...drawn} combine="mean" start={of.start} step={of.step} format={rate} limit={of.trouble?.allowed ? { value: of.trouble.allowed, label: "" } : undefined} series={series(of.asked, of.refused, isRefused(of.refused))} />;
}
export const isRefused = (refused: readonly number[]) => refused.some((n) => n > 0);

type Held = { id: string; noun: string; waiting: number; oldest: number };
const jobOf = (id: string) => ({ is: "job", name: id }) satisfies Subject;
const held = columnsOf<Held>();
const HELD: Columns<Held> = [
  held.accessor("id", { header: "Job", enableSorting: false, cell: (cell) => <Name of={jobOf(cell.getValue())} plain bare />, meta: { width: "minmax(140px, 1fr)" } }),
  held.accessor("waiting", { header: "Waiting", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "80px", align: "end" } }),
];
/** What cannot leave because of it. */
export function WaitingFor({ name, queues, span, opens = false }: { name?: string; /** Left out while they are on their way, and the name with them. */ queues?: readonly Held[]; span?: 4; /** With the button that opens the one queue there is. */ opens?: boolean }) {
  const open = useOpen();
  const [first, ...others] = queues ?? [];
  const noun = others.every((queue) => queue.noun === first?.noun) ? first?.noun : "";
  return (
    <Block span={span} kind="queue" title={name === undefined ? <Hole w={148} /> : `Waiting for ${name}`} ruled={opens} footer={opens && (first ? <ButtonLink render={<Go {...toOf(jobOf(first.id))} />}>Open queue</ButtonLink> : <Hole w={100} as="control" />)}>
      {queues ? <Measure value={count(queues.reduce((sum, { waiting }) => sum + waiting, 0))} label={noun || "jobs"} aside={`oldest ${length(Math.max(...queues.map(({ oldest }) => oldest)))}`} /> : <Measure />}
      <Table label="Queues that wait" fit bare columns={HELD} rows={queues && [...queues]} rowId={({ id }) => id} onOpen={(id) => open(jobOf(id))} empty="" />
    </Block>
  );
}
