import { type AppJson, type ManifestJson } from "../../sdk/json/index.ts";
import { version as VERSION } from "../../package.json";
import { db } from "../state/db.ts";
import { type Owners } from "./parts.ts";
import { meetAll, toldIn } from "./told.ts";
import { NO_APP, type Old, type Understood, understood } from "./understood.ts";

/** Where each definition is written, by kind and name: "monitors/late" is at "vigie/shop.ts:24". */
export type Places = Readonly<Record<string, string>>;
export type Version = { version: number; at: number; by: string; note: string };
export type Kept = Version & { /** What was applied, as it was sent. */ app: AppJson; /** What the server works with: the same, and what the running apps tell. */ manifest: Understood; places: Places; owners: Owners; /** The version of Vigie that applied it. Null: before 2.4. */ vigie: string | null; /** URLs trusted to reach private addresses; null means every URL in this version (owner/operator or pre-migration). */ privateUrls: string[] | null };

export { NO_APP, NOTHING } from "./understood.ts";
const NONE: Stored = { version: 0, at: 0, by: "", note: "", app: NO_APP, places: {}, owners: {}, vigie: null, privateUrls: null };
/** Enough to go back a long way. */
const VERSIONS = 100;

type Stored = Omit<Kept, "manifest"> & { /** From before an app said all of itself in one piece. It is read, and never applied again. */ before?: ManifestJson };
type Row = Version & { app: string | null; manifest: string; places: string; owners: string; vigie: string | null; private_urls: string | null };
const read = ({ app, manifest, places, owners, private_urls, ...version }: Row): Stored => ({ ...version, app: app ? { ...NO_APP, ...(JSON.parse(app) as AppJson) } : NO_APP, ...(!app && { before: JSON.parse(manifest) as ManifestJson }), places: JSON.parse(places) as Places, owners: JSON.parse(owners) as Owners, privateUrls: private_urls === null ? null : (JSON.parse(private_urls) as string[]) });
const meaning = (project: string, { before, ...stored }: Stored): Kept => {
  const { events, around } = toldIn(project);
  const manifest = understood(stored.app, events, around);
  return { ...stored, manifest: before ? { ...manifest, ...before, signals: { ...manifest.signals, ...before.signals } } : manifest };
};
/** The last definitions of V1 that this project had, whatever was applied since. */
export function oldOf(project: string): Old | undefined {
  const row = db.query<{ version: number; manifest: string }, [string]>("SELECT version, manifest FROM definitions WHERE project_id = ? AND app IS NULL ORDER BY version DESC LIMIT 1").get(project);
  if (!row) return undefined;
  const { signals = {}, flows = {} } = JSON.parse(row.manifest) as Partial<ManifestJson>;
  const { at } = db.query<{ at: number | null }, [string, number]>("SELECT min(at) AS at FROM definitions WHERE project_id = ? AND version > ?").get(project, row.version)!;
  return { signals, flows, until: at ?? Date.now() };
}
const inUse = new Map<string, { kept: Kept; told: number }>();

/** What a project defines now. Version 0 when it defines nothing. */
export function definitionsOf(project: string): Kept {
  const version = db.query<{ version: number | null }, [string]>("SELECT max(version) AS version FROM definitions WHERE project_id = ?").get(project)!.version ?? 0;
  const { version: told } = toldIn(project);
  const known = inUse.get(project);
  if (known?.kept.version === version && known.told === told) return known.kept;
  const now = version ? versionOf(project, version)! : meaning(project, NONE);
  const old = now.app === NO_APP ? undefined : oldOf(project);
  const kept = old ? { ...now, manifest: { ...now.manifest, old } } : now;
  inUse.set(project, { kept, told });
  return kept;
}

export function versionOf(project: string, version: number): Kept | undefined {
  const row = db.query<Row, [string, number]>("SELECT version, at, by, note, app, manifest, places, owners, vigie, private_urls FROM definitions WHERE project_id = ? AND version = ?").get(project, version);
  return row ? meaning(project, read(row)) : undefined;
}

/** Whether a URL (or `env:NAME` channel target) in this project's applied definitions was saved by a trusted owner/operator. */
export function isPrivateUrlTrusted(project: string, url: string): boolean {
  const { privateUrls } = definitionsOf(project);
  return privateUrls === null || privateUrls.includes(url);
}

/** Every outbound URL defined in an app manifest, with its location key for diagnostics. */
export function urlsIn(app: AppJson): { at: string; url: string }[] {
  const out: { at: string; url: string }[] = [];
  for (const [env, url] of Object.entries(app.project?.app ?? {})) out.push({ at: `project/app.${env}`, url });
  for (const [id, { does }] of Object.entries(app.actions)) if ("post" in does) out.push({ at: `actions/${id}.does.post`, url: does.post });
  for (const [id, { on: { key } }] of Object.entries(app.alerts)) if (key.startsWith("address:")) out.push({ at: `alerts/${id}.on`, url: key.slice("address:".length) });
  return out;
}

/** Every `env:NAME` channel variable referenced by `project.notify`. */
export function envChannelsIn(app: AppJson): string[] {
  return Object.values(app.project?.notify ?? {}).flatMap((channel) => ("slack" in channel ? [`env:${channel.slack}`] : "webhook" in channel ? [`env:${channel.webhook}`] : []));
}

export const versionsOf = (project: string) => db.query<Version, [string]>("SELECT version, at, by, note FROM definitions WHERE project_id = ? ORDER BY version DESC").all(project);
/** Every project that defines something. */
export const projectsWithDefinitions = () => db.query<{ project: string }, []>("SELECT DISTINCT project_id AS project FROM definitions").all().map(({ project }) => project);

/** What `vigie apply --watch` leaves: one version for all the saves in a row, not one for each. */
export const EDITING = "While editing";

/** One more version, in use from now on. */
export function keep(project: string, { app, manifest, places, owners = {}, by, note, privateUrls = null }: Pick<Kept, "places" | "by" | "note"> & Partial<Pick<Kept, "owners" | "app" | "privateUrls">> & { manifest?: ManifestJson }): Kept {
  const before = definitionsOf(project);
  const version = before.version + 1;
  db.transaction(() => {
    if (note === EDITING && before.note === EDITING && before.by === by) db.query("DELETE FROM definitions WHERE project_id = ? AND version = ?").run(project, before.version);
    db.query("INSERT INTO definitions (project_id, version, at, by, note, app, manifest, places, owners, vigie, private_urls) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(project, version, Date.now(), by, note, app ? JSON.stringify(app) : null, JSON.stringify(manifest ?? {}), JSON.stringify(places), JSON.stringify(owners), VERSION, privateUrls === null ? null : JSON.stringify(privateUrls));
    db.query("DELETE FROM definitions WHERE project_id = ?1 AND version <= ?2 AND version IS NOT (SELECT max(version) FROM definitions WHERE project_id = ?1 AND app IS NULL)").run(project, version - VERSIONS);
    if (app) meetAll(project, [...Object.entries(app.events).map(([, one]) => [`${one.is}:${one.id}`, one.fields] as const), ...Object.entries(app.jobs).map(([name, { fields }]) => [`job:${name}`, fields] as const), ...Object.entries(app.routes).map(([name, { fields }]) => [`route:${name}`, fields] as const), ["around", app.around] as const]);
  })();
  return definitionsOf(project);
}
