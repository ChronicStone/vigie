import { keepOwn } from "./ingest/pipeline.ts";
import { DOWN_METRIC, lookAtHeartbeats } from "./state/heartbeats.ts";
import { projectNamed } from "./access/store.ts";
import { authDb } from "./state/auth-db.ts";

let since = 0;

/** Looks for the runs that did not come, and writes how each heartbeat is, which its alert and its chart read. */
export function watchHeartbeats(now = Date.now()) {
  since ||= now;
  const beats = lookAtHeartbeats(since, now);
  for (const [place, group] of Map.groupBy(beats, ({ project_id, environment }) => JSON.stringify([project_id, environment]))) {
    const [id, environment] = JSON.parse(place) as [string, string];
    const project = projectNamed(authDb, id);
    if (!project || project.archived) continue;
    const dataPoints = group.map(({ name, state }) => ({ timeUnixNano: `${now}000000`, asDouble: state === "late" || state === "failed" ? 1 : 0, attributes: [{ key: "heartbeat", value: { stringValue: name } }] }));
    const metrics = [{ name: DOWN_METRIC, description: "1 while a job is late or failed", gauge: { dataPoints } }];
    keepOwn({ resourceMetrics: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "vigie" } }] }, scopeMetrics: [{ metrics }] }] }, { project: { id: project.id, dataKey: project.dataKey }, environment });
  }
}
