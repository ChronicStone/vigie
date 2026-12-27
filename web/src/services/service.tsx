import type { Machine, ServiceFault, Work } from "@server/api/services.ts";
import { useState } from "react";
import { useGo } from "@web/lib/go.tsx";
import { at, count, figure, length, rate, share, since, times } from "@web/lib/say.ts";
import { type Address, toOf, type Subject } from "@web/lib/subject.ts";
import { BeatLine, Block, Button, columnsOf, Compared, Ident, Named, Table, Tag, type Columns } from "../kit/index.ts";

export const serviceOf = (name: string) => ({ is: "service", name }) satisfies Subject;
export const workerOf = (name: string) => ({ is: "worker", name }) satisfies Subject;
/** What it does, as the name of a figure. */
export const DOES: Record<Work, string> = { calls: "Requests", jobs: "Jobs", events: "Events" };
/** Machines speak in MB, and of their CPU in percent. */
export const sizeOf = (mb: number) => figure(mb, "MB");
export const cpuOf = (percent: number) => share(percent / 100, "short");

/** Whole rows: one, two or three blocks in each. */
export const spanOf = (nth: number, all: number) => (all < 2 ? 12 : all === 2 || all === 4 || (all === 5 && nth < 2) ? 6 : 4);

export const ServiceTag = ({ fault, now }: { fault: ServiceFault; now: number }) => <Tag>{fault.kind === "silent" ? `${fault.machine} silent ${since(fault.since, now)}` : `${share(fault.share)} of ${fault.of} fail`}</Tag>;
/** How wide that is, for the next wait. */
export const tagWide = (fault: ServiceFault | null) => (!fault ? 0 : fault.kind === "silent" ? Math.round((fault.machine.length + 18) * 6.2) : 128);
/** The machine that stopped with work in its hands. */
export const lostOf = (fault: ServiceFault | null | undefined) => (fault?.kind === "silent" ? fault : null);
export const heldBy = ({ holds, machine }: { holds: number; machine: string }) => `${times(holds, "job")} held by ${machine}`;

/** Under its service or beside it, shop-api-6f9c7d8b9-x2k4 is 6f9c7d8b9-x2k4. shop-api-1 keeps its name: 1 is none. */
export const machineOf = ({ service, name }: Pick<Machine, "service" | "name">) => (name.startsWith(`${service}-`) && name.length > service.length + 3 ? name.slice(service.length + 1) : name);
type Does = ReadonlyMap<string, Work>;
const kindOf = ({ service }: Machine, does: Does) => (does.get(service) === "jobs" ? "worker" : "service");
const idOf = ({ service, name }: Machine) => `${service}/${name}`;
/** One that takes jobs has a page. The events of another are what there is of it. */
const pageOf = (one: Machine, does: Does): Address => (kindOf(one, does) === "worker" ? toOf(workerOf(one.name)) : { to: "/logs", search: { q: `instance:${one.name}` } });
function useMachine(machines: readonly Machine[] | undefined, does: Does) {
  const go = useGo();
  return (id: string) => { const one = machines?.find((each) => idOf(each) === id); if (one) { const { to, search } = pageOf(one, does); go(to, search); } };
}

const machine = columnsOf<Machine>();
const LIVES: Columns<Machine> = [
  machine.accessor("name", { header: "", enableSorting: false, cell: ({ row: { original } }) => machineOf(original), meta: { width: "minmax(124px, 1fr)" } }),
  machine.accessor("beats", { header: "", enableSorting: false, cell: ({ row: { original } }) => <BeatLine beats={original.beats} bad={original.holds > 0} />, meta: { width: "minmax(80px, 1.4fr)", waits: "bar" } }),
  machine.accessor("last", { header: "", enableSorting: false, cell: ({ row: { original: { holds, last, cpu, perMinute } } }) => (holds ? `since ${at(last)}` : cpu === null ? `${rate(perMinute)}/min` : `${cpuOf(cpu)} CPU`), meta: { width: "116px", align: "end" } }),
];
/** One line of life for each of its machines. */
export function Lives({ service, does, machines, lines }: { service: string | undefined; does: Work | undefined; /** Left out while they are on their way. */ machines: Machine[] | undefined; lines: number }) {
  const open = useMachine(machines, new Map(service && does ? [[service, does]] : []));
  return <Table label={`Machines of ${service ?? "a service"}`} fit bare most={lines} columns={LIVES} rows={machines} rowId={idOf} onOpen={open} empty="" />;
}

/** What the table of them has to say, for the next wait: the machines of one service do not name it, and none is lost on most days. */
export type Said = { service: boolean; state: boolean; runtime: boolean };
export const saidOf = (machines: readonly Machine[], alone = false): Said => ({ service: !alone, state: machines.some(({ holds }) => holds > 0) || machines.every(({ stopped }) => stopped), runtime: machines.some(({ cpu, memory, loop }) => cpu !== null || memory !== null || loop !== null) });
const columnsFor = (does: Does, said: Said): Columns<Machine> => [
  machine.accessor("name", { header: "Machine", cell: ({ row: { original } }) => <Named kind={kindOf(original, does)} bad={original.holds > 0}>{machineOf(original)}</Named>, meta: { width: "minmax(156px, 1fr)", phone: "minmax(110px, 1fr)" } }),
  ...(said.state ? [machine.accessor((one) => (one.holds ? 2 : one.stopped ? 1 : 0), { id: "state", header: "State", cell: ({ row: { original: { holds, stopped } } }) => (holds ? <Tag tone="bad">Silent</Tag> : stopped && <Tag tone="quiet">Stopped</Tag>), meta: { width: "92px", waits: "nothing" as const } })] : []),
  ...(said.service ? [machine.accessor("service", { header: "Service", cell: (cell) => <Named kind="service">{cell.getValue()}</Named>, meta: { width: "minmax(120px, 1fr)", phone: false as const, waits: "name" as const } })] : []),
  ...(said.runtime ? [
    machine.accessor((one) => one.cpu ?? -1, { id: "cpu", header: "CPU", cell: ({ row: { original: { cpu } } }) => cpu !== null && <Compared share={cpu / 100}>{cpuOf(cpu)}</Compared>, meta: { width: "minmax(142px, 1fr)", phone: false as const, waits: "compared" as const } }),
    machine.accessor((one) => one.memory ?? -1, { id: "memory", header: "Memory", cell: ({ row: { original: { memory } } }) => memory !== null && sizeOf(memory), meta: { width: "92px", align: "end" as const, phone: false as const } }),
    machine.accessor((one) => one.loop ?? -1, { id: "loop", header: "Loop delay", cell: ({ row: { original: { loop } } }) => loop !== null && length(loop), meta: { width: "104px", align: "end" as const, phone: false as const } }),
  ] : []),
  machine.accessor("version", { header: "Release", cell: (cell) => <Ident as="release">{cell.getValue()}</Ident>, meta: { width: "minmax(104px, 1.2fr)", phone: false } }),
  machine.accessor((one) => (one.holds || one.stopped ? one.last : one.since), { id: "since", header: "Since", cell: (cell) => at(cell.getValue()), meta: { width: "80px", align: "end" } }),
];
/** The machines there are. Those a release put away stand behind their number, and one that held a job when it went is not among them. `said`: which columns have something in them. */
export function Machines({ machines, does, said, span }: { machines: Machine[] | undefined; does: Does; said: Said; span?: 12 }) {
  const open = useMachine(machines, does);
  const [all, setAll] = useState(false);
  const there = machines?.filter(({ stopped }) => !stopped);
  const away = machines && there ? machines.length - there.length : 0;
  const folds = away > 0 && there!.length > 0;
  const shown = folds && !all ? there : machines;
  return (
    <Block span={span} kind="worker" title="Machines" meta={shown && count(shown.length)} actions={folds && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : `${count(away)} stopped`}</Button>}>
      <Table label={said.service ? "Machines" : "Machines of this service"} fit columns={columnsFor(does, { ...said, ...(shown && { state: shown.some(({ holds, stopped }) => holds > 0 || stopped) }) })} rows={shown} rowId={idOf} onOpen={open} empty="" />
    </Block>
  );
}
