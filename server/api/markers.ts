import { shortRelease } from "../lib/short-release.ts";
import { z } from "zod";
import { can } from "../access/can.ts";
import { enter } from "../access/door.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { query } from "../lib/clickhouse.ts";
import { audit } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { type MadeBy } from "../state/releases.ts";
import { environmentOf } from "./environment-said.ts";
import { dt, HttpError, route, type Actor } from "./http.ts";
import { projectHere } from "./place.ts";
import { nameOf } from "./switches.ts";

/** Something that happened, at a moment or over a while, that explains what a chart does: a migration, a campaign, a sale. */
export const MARKER_KINDS = ["deploy", "release", "migration", "campaign", "incident", "config", "note"] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];

/** A link people click. Anything else than the web could run in their page. */
const link = z.string().max(2_000).refine((url) => /^https?:\/\//i.test(url) && URL.canParse(url), "The link of a marker starts with https://.");
const words = (most: number) => z.string().trim().max(most);
const madeBy = z.object({ title: words(200), commit: words(100), branch: words(300), author: words(200), url: link, source: words(100) }).partial();
/** What CI says about a release. A detail it got wrong must not stop the release from being known. */
export const madeByOf = (sent: unknown): MadeBy => madeBy.safeParse(sent ?? {}).data ?? {};

/** In ms since 1970, or a date. */
const time = z.custom<number | string>((sent) => (typeof sent === "number" ? Number.isInteger(sent) && sent > 0 : typeof sent === "string" && Date.parse(sent) > 0), "This is not a date. Write it as 2026-12-31T09:00:00Z.").transform((sent) => (typeof sent === "number" ? sent : Date.parse(sent)));
export const markerIn = z.object({
  title: words(200).min(1, "A marker needs a title."),
  kind: z.enum(MARKER_KINDS).default("note"),
  detail: words(2_000).optional(),
  url: link.optional(),
  /** Now, when left out. */
  at: time.optional(),
  /** For what lasted. Left out, it is a moment. */
  until: time.nullish(),
  /** Left out, it is about all of them. */
  environment: words(50).optional(),
  service: words(200).optional(),
  version: words(200).optional(),
  ...madeBy.omit({ url: true, title: true }).shape,
});
export type NewMarker = z.input<typeof markerIn>;

type MarkerDb = { id: string; project_id: string; environment: string | null; service: string | null; kind: MarkerKind; title: string; detail: string | null; url: string | null; at: number; until: number | null; version: string | null; commit_sha: string | null; branch: string | null; author: string | null; source: string | null; created_by: string; created_at: number };

function read<T extends z.ZodType>(schema: T, sent: unknown): z.output<T> {
  const found = schema.safeParse(sent);
  if (found.success) return found.data;
  const [wrong] = found.error.issues;
  throw new HttpError(400, wrong!.path.length && !/^(A|The) [a-z ]*marker/.test(wrong!.message) ? `${wrong!.path.join(".")}: ${wrong!.message}` : wrong!.message);
}

const inOrder = (at: number, until: number | null | undefined) => {
  if (until && until < at) throw new HttpError(400, "A marker cannot end before it starts.");
};

export function addMarker(sent: NewMarker, actor: Actor, now = Date.now()) {
  const marker = read(markerIn, sent);
  const at = marker.at ?? now;
  inOrder(at, marker.until);
  const { project, environment = null } = enter(actor.access, "releases:write", { project: projectHere(), environment: environmentOf(projectHere() ?? DEFAULT_PROJECT, marker.environment) });
  const id = crypto.randomUUID();
  db.query("INSERT INTO markers (id, project_id, environment, service, kind, title, detail, url, at, until, version, commit_sha, branch, author, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, project, environment, marker.service ?? null, marker.kind, marker.title, marker.detail ?? null, marker.url ?? null, at, marker.until ?? null, marker.version ?? null, marker.commit ?? null, marker.branch ?? null, marker.author ?? null, marker.source ?? null, actor.name, now,
  );
  audit(actor, "Added a marker", { target: { type: "marker", id, name: marker.title }, permission: "releases:write", at: { project, ...(environment && { environment }) } });
  return { id };
}

/** A marker this actor may change. A CI may add and end its markers without the right to read telemetry, so it is looked up as it is. */
function mine(actor: Actor, id: string): MarkerDb {
  const row = db.query<MarkerDb, [string]>("SELECT * FROM markers WHERE id = ?").get(id);
  if (!row || !can(actor.access, "releases:write", { project: row.project_id, ...(row.environment && { environment: row.environment }) })) throw new HttpError(404, "This marker does not exist.");
  return row;
}

const changeIn = z.object({ id: z.string(), title: markerIn.shape.title.optional(), kind: z.enum(MARKER_KINDS).optional(), detail: words(2_000).nullish(), url: link.nullish(), at: time.optional(), until: time.nullish() });
export type MarkerChange = z.input<typeof changeIn>;
/** Changes what is given and keeps the rest. */
export function changeMarker(sent: MarkerChange, actor: Actor) {
  const { id, ...given } = read(changeIn, sent);
  const old = mine(actor, id);
  const next = { ...old, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) } as MarkerDb;
  inOrder(next.at, next.until);
  db.query("UPDATE markers SET title = ?, kind = ?, detail = ?, url = ?, at = ?, until = ? WHERE id = ?").run(next.title, next.kind, next.detail, next.url, next.at, next.until, id);
  audit(actor, "Changed a marker", { target: { type: "marker", id, name: next.title }, permission: "releases:write", at: { project: old.project_id, ...(old.environment && { environment: old.environment }) } });
  return { ok: true };
}

export function removeMarker({ id }: { id: string }, actor: Actor) {
  const old = mine(actor, id);
  db.query("DELETE FROM markers WHERE id = ?").run(id);
  audit(actor, "Deleted a marker", { target: { type: "marker", id, name: old.title }, permission: "releases:write", at: { project: old.project_id, ...(old.environment && { environment: old.environment }) } });
  return { ok: true };
}

/** One line on a chart. `id` is there only for those that someone added here, and may change. */
export type Marker = { id: string | null; kind: MarkerKind; title: string; detail: string; at: number; until: number | null; service: string; version: string; url: string; by: string; commit: string; branch: string };
const MOST = 500;

/** Everything worth a line on a chart in that time: what people and CI marked, releases, and features turned on or off. */
export async function markers({ env, from, to }: { env: string; from: number; to: number }): Promise<Marker[]> {
  const own = readable().query<MarkerDb, [string, number, number]>(`SELECT * FROM markers WHERE (environment IS NULL OR environment = ?) AND at <= ? AND coalesce(until, at) >= ? ORDER BY at DESC LIMIT ${MOST}`).all(env, to, from);
  const released = readable().query<{ service: string; version: string; at: number; declared_by: string | null; made_by: string }, [string, number, number]>(`SELECT service, version, at, declared_by, made_by FROM deployments WHERE environment = ? AND at BETWEEN ? AND ? ORDER BY at DESC LIMIT ${MOST}`).all(env, from, to);
  const switched = await query<{ key: string; on: number; reason: string; by: string; at: number }>(
    `SELECT Key AS key, Enabled AS on, Reason AS reason, UserId AS by, toUnixTimestamp64Milli(CreatedAt) AS at FROM switch_changes WHERE CreatedAt >= toDateTime64({from:String}, 3) AND CreatedAt <= toDateTime64({to:String}, 3) AND Environment = {env:String} ORDER BY at DESC LIMIT ${MOST}`,
    { params: { env, from: dt(from), to: dt(to) }, timeout: 5 },
  );
  const none = { id: null, detail: "", until: null, service: "", version: "", url: "", by: "", commit: "", branch: "" };
  return [
    ...own.map((row): Marker => ({ id: row.id, kind: row.kind, title: row.title, detail: row.detail ?? "", at: row.at, until: row.until, service: row.service ?? "", version: row.version ?? "", url: row.url ?? "", by: row.author ?? row.created_by, commit: row.commit_sha ?? "", branch: row.branch ?? "" })),
    ...released.map(({ service, version, at, declared_by, made_by }): Marker => {
      const { commit = "", branch = "", url = "", author } = JSON.parse(made_by) as MadeBy;
      return { ...none, kind: "release", title: `${service} ${shortRelease(version)}`, at, service, version, url, commit, branch, by: author ?? declared_by ?? "" };
    }),
    ...switched.map(({ key, on, reason, by, at }): Marker => ({ ...none, kind: "config", title: `${key} turned ${on ? "on" : "off"}`, detail: reason, at, by: nameOf(by) })),
  ].toSorted((a, b) => a.at - b.at);
}

/** For a CI, a script or a tool. `/end` closes what started. */
route("POST", "/api/markers", "releases:write", async ({ request, actor }) => addMarker((await request.json()) as NewMarker, actor));
route("POST", "/api/markers/end", "releases:write", async ({ request, actor }) => {
  const { id, until } = (await request.json()) as { id?: string; until?: number };
  return changeMarker({ id: String(id), until: until ?? Date.now() }, actor);
});
