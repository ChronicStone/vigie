import { type ManifestJson } from "../../sdk/json/index.ts";
import { reading } from "../access/reading.ts";
import { projectNamed } from "../access/store.ts";
import { query } from "../lib/clickhouse.ts";
import { authDb } from "../state/auth-db.ts";
import { ai } from "./shipped/ai.ts";
import { cache } from "./shipped/cache.ts";
import { mails } from "./shipped/emails.ts";
import { runtime } from "./shipped/runtime.ts";
import { server } from "./shipped/server.ts";
import { type Kit, type Shipped } from "./shipped/written.ts";

/**
 * Dashboards that come with Vigie, written with the same functions as a project's own. One is there only for a project
 * that sends what it shows, and a project that has one of its own by that name keeps its own.
 */
const KITS: readonly Kit[] = [runtime, server, cache, mails, ai];

const HOUR = 3_600_000;
const known = new Map<string, { until: number; shown: readonly (Shipped | undefined)[] }>();
async function shippedFor(id: string) {
  const held = known.get(id);
  if (held && held.until > Date.now()) return held.shown;
  const project = projectNamed(authDb, id);
  if (!project) return [];
  // About the whole project, whoever asks: that it uses a model says nothing of anybody.
  const finds = (sql: string) => reading({ project, environments: null, people: "shown" }, () => query(sql));
  const shown = await Promise.all(KITS.map(async (kit, i) => {
    try {
      for (const { shown, found } of kit) if ((await finds(found)).length) return shown;
      return undefined;
    } catch {
      // The store is away. What was there is still there.
      return held?.shown[i];
    }
  }));
  known.set(id, { until: Date.now() + (shown.every(Boolean) ? HOUR : HOUR / 60), shown });
  return shown;
}

/** What a project defines, and what comes with Vigie for what it sends. */
export async function withShipped(project: string, manifest: ManifestJson): Promise<ManifestJson> {
  const shown = (await shippedFor(project)).filter((each) => each !== undefined);
  return { ...manifest, dashboards: Object.assign({}, ...shown.map(({ dashboards }) => dashboards), manifest.dashboards), signals: Object.assign({}, ...shown.map(({ signals }) => signals), manifest.signals) };
}
