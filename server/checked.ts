import { config } from "./config.ts";
import { keepOwn } from "./ingest/pipeline.ts";
import { projectNamed } from "./access/store.ts";
import { authDb } from "./state/auth-db.ts";

/** How long an address took to answer. What it answered is beside it. The `checks` of the SDK read this. */
export const CHECK_METRIC = "vigie.check";
export type Checked = { id: string; project: string; at: number; ok: boolean; status: number | null; ms: number };

/** Checks are kept as telemetry too, so a chart and an alert ask about them as about anything else. An address is of no environment: each one can read it. */
export function keepChecks(checks: readonly Checked[]) {
  for (const [id, group] of Map.groupBy(checks, ({ project }) => project)) {
    const project = projectNamed(authDb, id);
    if (!project || project.archived) continue;
    const dataPoints = group.map((check) => {
      // Two projects can check an address under one name. Each one asks about its own.
      const said = { "probe.id": check.id.replace(`${id}:`, ""), up: String(check.ok), ...(check.status !== null && { status: String(check.status) }) };
      return { timeUnixNano: `${check.at}000000`, asDouble: check.ms, attributes: Object.entries(said).map(([key, value]) => ({ key, value: { stringValue: value } })) };
    });
    const metrics = [{ name: CHECK_METRIC, unit: "ms", description: "How long an address took to answer", gauge: { dataPoints } }];
    const payload = { resourceMetrics: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "vigie" } }] }, scopeMetrics: [{ metrics }] }] };
    for (const environment of config.environments) keepOwn(payload, { project: { id: project.id, dataKey: project.dataKey }, environment });
  }
}
