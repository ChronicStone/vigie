import type { homeMachinesFn, homeQueuesFn } from "@web/fns/home.ts";
import { count, length, share, since, size } from "@web/lib/say.ts";
import { Block, Chart, type ChartProps, type ChartSeries, type Kind } from "../kit/index.ts";

export type Machines = Awaited<ReturnType<typeof homeMachinesFn>>;
export type Queues = Awaited<ReturnType<typeof homeQueuesFn>>;
export const nameOf = (queue: string) => queue || "All queues";

/** The two queues whose oldest job waited longest. The one that is late now is the red one. */
export function LongestWait({ data }: { data: Queues | undefined }) {
  if (!data) return <Chart waiting title="Longest wait" height={200} series={TWO} />;
  const peak = (values: readonly (number | null)[]) => Math.max(0, ...values.map((value) => value ?? 0));
  const [first, second] = data.queues.toSorted((a, b) => Number(b.late) - Number(a.late) || b.now.oldest - a.now.oldest || peak(b.oldest) - peak(a.oldest));
  // In minutes, or in seconds while nothing waits: so that the axis counts in round ones.
  const unit = Math.max(peak(first?.oldest ?? []), peak(second?.oldest ?? [])) > 120_000 ? 60_000 : 1000;
  const inUnits = (values: readonly (number | null)[]) => values.map((value) => (value === null ? null : value / unit));
  const series = [second && { id: second.queue, label: nameOf(second.queue), tone: 1 as const, values: inUnits(second.oldest), whole: second.now.oldest / unit }, first && { id: first.queue, label: nameOf(first.queue), tone: first.late ? ("bad" as const) : second ? (2 as const) : (1 as const), values: inUnits(first.oldest), whole: first.now.oldest / unit, fill: true }].filter((one) => one !== undefined);
  return <Chart title="Longest wait" start={data.start} step={data.step} height={200} combine="max" series={series} format={(value) => since(0, value * unit)} />;
}
const TWO = [{ id: "second", label: "", tone: 1 }, { id: "first", label: "", tone: 2 }] as const;

/** What a machine says of itself. Many say less, so which there are is known only with the answer. */
export const PARTS = ["cpu", "memory", "connections", "delay"] as const;
export type Part = (typeof PARTS)[number];
const ABOUT: Record<Part, { title: string; kind: Kind }> = { cpu: { title: "CPU", kind: "worker" }, memory: { title: "Memory", kind: "service" }, connections: { title: "Database connections", kind: "database" }, delay: { title: "Event loop delay", kind: "clock" } };
const hasAny = (values: readonly (number | null)[]) => values.some((value) => value !== null);
export const partsOf = (data: Machines): Part[] => PARTS.filter((part) => (part === "cpu" ? data.cpu.length > 0 : hasAny(data[part])));

function drawing(data: Machines, part: Part): Pick<ChartProps, "series" | "format" | "combine" | "max" | "limit"> {
  const one = (label: string, values: readonly (number | null)[]): ChartSeries[] => [{ id: part, label, tone: 1, values, fill: true }];
  switch (part) {
    case "cpu": return { max: 100, series: data.cpu.map(({ name, silent, values }, i): ChartSeries => ({ id: name, label: name, tone: silent ? "bad" : i === 0 || data.cpu[0]!.silent ? 1 : 4, values })), format: (value) => share(value / 100) };
    case "memory": return { combine: "max", series: one("Memory", data.memory), format: (mb) => size(mb * 1_048_576) };
    case "connections": return { combine: "max", series: one("In use", data.connections), format: (value) => count(value, "short"), limit: data.mostConnections ? { value: data.mostConnections, label: `Limit ${count(data.mostConnections)}` } : undefined };
    case "delay": return { combine: "max", series: one("Delay", data.delay), format: length };
  }
}

/** One block for each. `parts`: those there were the last time, while it waits. */
export function MachineCharts({ data, parts }: { data: Machines | undefined; parts: readonly Part[] }) {
  return parts.map((part) => (
    <Block key={part} span={3} kind={ABOUT[part].kind} title={ABOUT[part].title}>
      {data ? <Chart title={ABOUT[part].title} start={data.start} step={data.step} height={170} {...drawing(data, part)} /> : <Chart waiting title={ABOUT[part].title} height={170} />}
    </Block>
  ));
}
