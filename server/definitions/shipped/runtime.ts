import { dashboard, field, panel, requests, signal, tasks } from "../../builder/index.ts";
import { BUILT_INS } from "../../builder/signal.ts";
import { type Kit, written } from "./written.ts";

const from = BUILT_INS.metrics;
const machine = field.text("service.instance.id");
const cpu = signal("vigie.runtime.cpu", { from: from.where({ name: "process.cpu.utilization" }), fields: { machine, busy: field.reading("vigie.metric.percent", "%") } });
const memory = signal("vigie.runtime.memory", { from: from.where({ name: "process.memory.usage" }), fields: { machine, used: field.reading("vigie.metric.mb", "MB") } });
const heap = signal("vigie.runtime.heap", { from: from.where({ name: "v8.heap.used" }), fields: { machine, used: field.reading("vigie.metric.mb", "MB") } });
const delay = signal("vigie.runtime.delay", { from: from.where({ name: "nodejs.eventloop.delay.p99" }), fields: { machine, late: field.duration("vigie.metric.ms") } });
const loop = signal("vigie.runtime.loop", { from: from.where({ name: "nodejs.eventloop.utilization" }), fields: { machine, busy: field.reading("vigie.metric.percent", "%") } });
const connections = signal("vigie.runtime.connections", { from: from.where({ name: "db.client.connection.count" }), fields: { machine, open: field.reading("metric.value"), state: field.text("state") } });
/** The names of OpenTelemetry's own runtime metrics: the heap comes in spaces, and connections say their state in full. */
const spaces = signal("vigie.runtime.spaces", { from: from.where({ name: "v8js.memory.heap.used" }), fields: { machine, space: field.text("v8js.heap.space.name"), used: field.reading("vigie.metric.mb", "MB") } });

const LATE = "over 100 ms, requests wait";
/** Bring the period closer on any of the charts above, and these say what ran then. */
const ran = [panel(requests.max("duration").by("route").top(10), { title: "Longest requests", as: "bars" }), panel(tasks.max("duration").by("kind").top(10), { title: "Longest jobs", as: "bars" })] as const;

export const runtime: Kit = [
  {
    shown: written(dashboard("runtime", [
      [panel(cpu.max("busy"), { title: "Processor, highest" }), panel(memory.max("used"), { title: "Memory, highest" }), panel(delay.max("late"), { title: "Event loop delay, longest" }), panel(connections.where({ state: "used" }).max("open"), { title: "Connections in use, most" })],
      [panel(cpu.avg("busy").by("machine").over(), { title: "Processor" }), panel(memory.avg("used").by("machine").over(), { title: "Memory" })],
      [panel(delay.max("late").by("machine").over(), { title: "Event loop delay", note: LATE }), panel(heap.avg("used").by("machine").over(), { title: "Memory held by JavaScript" })],
      [panel(connections.avg("open").by("state").over(), { title: "Database connections" }), panel(cpu.max("busy").by("machine").top(10), { title: "Busiest machines", as: "bars" })],
      [...ran],
    ], { title: "Runtime" })),
    found: "SELECT 1 FROM metrics_gauge WHERE TimeUnix > now() - INTERVAL 1 DAY AND MetricName IN ('process.memory.usage', 'v8.heap.used') LIMIT 1",
  },
  {
    shown: written(dashboard("runtime", [
      [panel(loop.max("busy"), { title: "Event loop busy, most" }), panel(delay.max("late"), { title: "Event loop delay, longest" })],
      [panel(delay.max("late").by("machine").over(), { title: "Event loop delay", note: LATE }), panel(loop.avg("busy").by("machine").over(), { title: "Event loop busy" })],
      panel(spaces.avg("used").by("space").over(), { title: "Memory held by JavaScript, by space" }),
      [...ran],
    ], { title: "Runtime" })),
    found: "SELECT 1 FROM metrics_gauge WHERE TimeUnix > now() - INTERVAL 1 DAY AND MetricName IN ('nodejs.eventloop.utilization', 'v8js.memory.heap.used') LIMIT 1",
  },
];
