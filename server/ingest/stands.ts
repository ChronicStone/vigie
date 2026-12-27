import { config } from "../config.ts";
import { type OfProject } from "../access/types.ts";
import { noteStands, noteSwitch, standsFrom, switchFrom, type Stands, type SwitchChange, type SwitchKept } from "../state/stands.ts";

type Line = { Timestamp: string; ServiceName: string; Project: string; Environment: string; InstanceId: string; LogAttributes: Record<string, string> };
type Gauge = Record<string, unknown>;
const msOf = (stamp: string) => Date.parse(`${stamp.slice(0, 23).replace(" ", "T")}Z`);

/** The same gauges as an app that measures its queue by itself. So the curves, the alerts and the lists know both. */
function gaugesOf({ Timestamp, ServiceName, Project, Environment, InstanceId }: Line, { kinds }: Stands, switches: readonly SwitchKept[]): Gauge[] {
  // What a switch held only waits since that let it go.
  const letGo = new Map(switches.flatMap(({ key, since }) => (since ? [[key, since] as const] : [])));
  const gauge = (name: string, unit: string, what: string, kind: string, value: number, more: Record<string, string> = {}) => ({ MetricName: `${config.taskMetrics}.${name}`, MetricUnit: unit, MetricDescription: what, ServiceName, Project, Environment, TimeUnix: Timestamp, Attributes: { "task.kind": kind, ...more, "service.instance.id": InstanceId }, Value: value });
  return kinds.flatMap(({ kind, due, scheduled, running, held, oldestAt, switch: own }) => [
    ...Object.entries({ due, scheduled, running, held }).map(([state, value]) => gauge("backlog", "tasks", "Jobs by state", kind, value, { "task.state": state })),
    gauge("oldest_due_age", "s", "How long the oldest job that is due waits", kind, due && oldestAt ? Math.max(0, (msOf(Timestamp) - Math.max(Date.parse(oldestAt), letGo.get(own ?? "") ?? 0)) / 1000) : 0),
  ]);
}

/** What could not be kept now is found by the next count, a minute later. The lines that came with it are not held up. */
function kept<T>(note: () => T, otherwise: T) {
  try {
    return note();
  } catch (error) {
    console.error(`Could not keep how a queue stands: ${String(error)}`);
    return otherwise;
  }
}

/**
 * What an app says of its outbox as a whole. How it stands is not a line of a log: it becomes gauges, and the last one is
 * kept. That somebody pressed a switch is a line like others, and it is kept too.
 */
export function readStands<Row extends Line>(rows: Row[], project: OfProject): { lines: Row[]; gauges: Gauge[]; changes: SwitchChange[] } {
  const [lines, gauges, changes]: [Row[], Gauge[], SwitchChange[]] = [[], [], []];
  for (const row of rows) {
    const { action, operation } = row.LogAttributes;
    const place = { project, environment: row.Environment, service: row.ServiceName };
    if (operation === "outbox.stands") {
      const stands = standsFrom(row.LogAttributes);
      const known = kept(() => noteStands(place, msOf(row.Timestamp), stands), { switches: [], changes: [] });
      gauges.push(...gaugesOf(row, stands, known.switches));
      changes.push(...known.changes);
      continue;
    }
    lines.push(row);
    const pressed = action === "switch.changed" ? switchFrom(row.LogAttributes) : null;
    if (pressed) changes.push(...kept(() => noteSwitch(place, msOf(row.Timestamp), pressed), []));
  }
  return { lines, gauges, changes };
}
