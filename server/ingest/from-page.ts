import { type OfProject } from "../access/types.ts";
import { forVigie } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { db } from "../state/db.ts";
import { projectSetting, saveProjectSetting } from "../state/project-settings.ts";

/**
 * What a page says. Anyone can read its key there and send with it from a terminal, so it is believed on what happened in
 * a browser, and never on what the app is or did: no request, job, delivery, queue, switch, release or metric comes from
 * it. What it says of those is kept beside the rest, under `page.`, where nothing counts it and no button goes by it.
 */
type Fields = Record<string, string>;

/** The first word of the fields that only an app says, of itself or of its work. */
const OF_THE_APP = new Set([
  "method", "workerId", "task", "taskOutcome", "delivery", "inbox", "outbox", "stands", "switch", "queue", "schedule", "command", "emails", "emailDeliveries",
  "db", "cache", "redis", "messaging", "bullmq", "celery", "provider", "ai", "gen_ai", "llm", "embedding", "openinference", "traceloop", "mcp", "vigie",
]);
const isOfTheApp = (name: string) => OF_THE_APP.has(name.split(".", 1)[0]!);
/** What kind of event it is: `outbox.stands`, `task.started`. */
const NAMES = ["operation", "action"];

/** Puts what is not for a page to say beside what is. `also`: what else is known of the same fields. */
export function asPage(fields: Fields, also: Record<string, unknown> = {}) {
  for (const name of Object.keys(fields)) {
    if (!isOfTheApp(name) && !(NAMES.includes(name) && isOfTheApp(fields[name]!))) continue;
    fields[`page.${name}`] = fields[name]!;
    delete fields[name];
    if (!(name in also)) continue;
    also[`page.${name}`] = also[name];
    delete also[name];
  }
  return fields;
}
/** A page calls and works. It answers nobody, and takes nothing from a queue. */
export const kindInPage = (kind: string) => (kind === "Client" ? kind : "Internal");
/** An event of a span is known by its name: `task.recorded` says that a job was queued. */
export const mayBeInPage = ({ name }: { name?: unknown }) => !isOfTheApp(String(name ?? ""));
export const metricOfPage = (name: string) => (name.startsWith("page.") ? name : `page.${name}`);

// ── Releases ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const MOST = 20_000;
/** The versions that a server said. A page is of one of them, or of one that whoever ships it said, and makes none. */
const known = new Set<string>();
const nameOf = (project: string, environment: string, version: string) => `${project}\n${environment}\n${version}`;

type Row = { Project: string; Environment: string; ServiceVersion: string };
/** What a server sent says which versions there are. */
export function noteVersions(rows: readonly Row[]) {
  for (const { Project, Environment, ServiceVersion } of rows) {
    const name = ServiceVersion && nameOf(Project, Environment, ServiceVersion);
    if (!name || known.has(name)) continue;
    if (known.size >= MOST) known.delete(known.values().next().value!);
    known.add(name);
  }
}
/** Those that were heard before Vigie started. */
export async function learnVersions() {
  noteVersions(await forVigie(() => query<Row>("SELECT Project, Environment, ServiceVersion FROM logs WHERE Timestamp > now() - INTERVAL 30 DAY AND ServiceVersion != '' GROUP BY Project, Environment, ServiceVersion ORDER BY max(Timestamp) LIMIT 20000")));
}

/** Those of a build, by whoever sent its maps with a key that may. A build is of no environment yet. */
const MOST_BUILT = 200;
const BUILT = "versions built";
const builtIn = (project: string) => JSON.parse(projectSetting(project, BUILT) ?? "[]") as string[];
export function noteBuilt(project: string, version: string) {
  const built = builtIn(project);
  if (built.at(-1) !== version) saveProjectSetting(project, BUILT, JSON.stringify([...built.filter((one) => one !== version), version].slice(-MOST_BUILT)));
}

const declared = db.query<unknown, [string, string, string]>("SELECT 1 FROM deployments WHERE project_id = ? AND environment = ? AND version = ? LIMIT 1");
export const isVersion = ({ id, dataKey }: OfProject, environment: string, version: string) => known.has(nameOf(dataKey, environment, version)) || declared.get(id, environment, version) !== null || builtIn(id).includes(version);
