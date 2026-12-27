import { dashboard, field, panel, signal } from "../../builder/index.ts";
import { BUILT_INS } from "../../builder/signal.ts";
import { type Kit, written } from "./written.ts";

/** What the OpenTelemetry Collector reads of a machine and of its containers: `deploy/server`. */
const from = BUILT_INS.metrics;
const [machine, container] = [field.text("service.instance.id"), field.text("container.name")];
const percent = field.reading("vigie.metric.percent", "%");
const megabytes = field.reading("vigie.metric.mb", "MB");
const cpu = signal("vigie.server.cpu", { from: from.where({ name: "system.cpu.utilization" }), fields: { machine, busy: field.reading("vigie.metric.busy", "%") } });
const memory = signal("vigie.server.memory", { from: from.where({ name: "system.memory.utilization" }), fields: { machine, state: field.text("state"), used: percent } }).where({ state: "used" });
const disk = signal("vigie.server.disk", { from: from.where({ name: "system.filesystem.utilization" }), fields: { machine, disk: field.text("mountpoint"), used: percent } });
const load = signal("vigie.server.load", { from: from.where({ name: "system.cpu.load_average.1m" }), fields: { machine, each: field.reading("metric.value") } });
const network = signal("vigie.server.network", { from: from.where({ name: "system.network.io" }), fields: { machine, way: field.text("direction"), moved: field.number("vigie.metric.mb", "MB") } });
const work = signal("vigie.server.containers.cpu", { from: from.where({ name: "container.cpu.utilization" }), fields: { machine, container, busy: percent } });
const held = signal("vigie.server.containers.memory", { from: from.where({ name: "container.memory.usage.total" }), fields: { machine, container, used: megabytes } });
const limit = signal("vigie.server.containers.limit", { from: from.where({ name: "container.memory.percent" }), fields: { machine, container, used: percent } });
const up = signal("vigie.server.containers.uptime", { from: from.where({ name: "container.uptime" }), fields: { machine, container, seconds: field.reading("metric.value", "s") } });
/** Read every minute, each start is read once this young. A counter of restarts misses those that Swarm replaces. */
const started = up.where({ seconds: { below: 60 } });

/** Long enough for two readings: what it is now, not over the time on screen. */
const NOW = "2m";
const figures = [
  panel(cpu.max("busy").last(NOW), { title: "CPU now" }), panel(memory.max("used").last(NOW), { title: "Memory used" }),
  panel(disk.max("used").last(NOW), { title: "Fullest disk" }), panel(load.max("each").last(NOW), { title: "Load per core" }),
] as const;

const containersOfOne = [
  [panel(work.avg("busy").by("container").top(10).over(), { title: "CPU by container" }), panel(held.avg("used").by("container").top(10).over(), { title: "Memory by container" })],
  [panel(work.avg("busy").by("container").top(10), { title: "Busiest containers", as: "bars" }), panel(held.avg("used").by("container").top(10), { title: "Largest containers", as: "bars" })],
  [panel(limit.max("used").by("container").top(10), { title: "Closest to limit", as: "bars" }), panel(started.count().by("container").top(10), { title: "Container starts", as: "bars" })],
] as const;
/** Two machines may each have a "postgres". */
const containersOfMany = [
  [panel(work.avg("busy").by("container", "machine").top(10).over(), { title: "CPU by container" }), panel(held.avg("used").by("container", "machine").top(10).over(), { title: "Memory by container" })],
  [panel(work.avg("busy").by("container", "machine").top(10), { title: "Busiest containers", as: "bars" }), panel(held.avg("used").by("container", "machine").top(10), { title: "Largest containers", as: "bars" })],
  [panel(limit.max("used").by("container", "machine").top(10), { title: "Closest to limit", as: "bars" }), panel(started.count().by("container", "machine").top(10), { title: "Container starts", as: "bars" })],
] as const;

const ofOne = (containers: typeof containersOfOne | readonly []) => written(dashboard("server", [
  [...figures],
  [panel(cpu.avg("busy").over(), { title: "CPU" }), panel(memory.avg("used").over(), { title: "Memory" })],
  ...containers.map((row) => [...row]),
  [panel(disk.max("used").by("disk").over(), { title: "Disks" }), panel(network.sum("moved").by("way").over(), { title: "Network" })],
], { title: "Server" }));
const ofMany = (containers: typeof containersOfMany | readonly []) => written(dashboard("server", [
  [...figures],
  [panel(cpu.avg("busy").by("machine").over(), { title: "CPU" }), panel(memory.avg("used").by("machine").over(), { title: "Memory" })],
  ...containers.map((row) => [...row]),
  // Disks and ways of several machines are more lines than a chart can hold.
  [panel(disk.max("used").by("disk", "machine").top(10), { title: "Fullest disks", as: "bars" }), panel(network.where({ way: "receive" }).sum("moved").by("machine").over(), { title: "Network in" }), panel(network.where({ way: "transmit" }).sum("moved").by("machine").over(), { title: "Network out" })],
], { title: "Server" }));

/** Machines of two environments are never on one screen. */
const found = (machines: number, containers: number) => `SELECT 1 FROM metrics_gauge WHERE TimeUnix > now() - INTERVAL 1 DAY AND MetricName IN ('system.memory.utilization', 'container.uptime', 'container.cpu.utilization') GROUP BY Environment HAVING uniqIf(Attributes['service.instance.id'], MetricName = 'system.memory.utilization') >= ${machines} AND countIf(MetricName != 'system.memory.utilization') >= ${containers} LIMIT 1`;
export const server: Kit = [
  { shown: ofMany(containersOfMany), found: found(2, 1) },
  { shown: ofMany([]), found: found(2, 0) },
  { shown: ofOne(containersOfOne), found: found(1, 1) },
  { shown: ofOne([]), found: found(1, 0) },
];
