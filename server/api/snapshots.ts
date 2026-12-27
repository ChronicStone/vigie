import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { can } from "../access/can.ts";
import { allow, visit } from "../access/door.ts";
import { identity } from "../access/personal.ts";
import { nowReading, type Reading, reading } from "../access/reading.ts";
import { policyOf, projectNamed } from "../access/store.ts";
import { type Doer } from "../access/types.ts";
import { serverSecret } from "../auth/secret.ts";
import { config } from "../config.ts";
import { audit } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { dropSnapshot, readSnapshot, saveSnapshot, type SnapshotRow } from "../state/snapshots.ts";
import { asCaller, signedIn } from "./caller.ts";
import { environmentRead } from "./environment-said.ts";
import { type Actor, HttpError, route } from "./http.ts";
import { projectHere } from "./place.ts";
import { pageIn, type Shared, type SharedPage, takePage, withoutPeople } from "./snapshot-pages.ts";

/**
 * A frozen copy of a page, behind a link. It outlives the telemetry it shows and any change to it, so it always ends, it
 * can be taken back, and who people are is left out unless someone who may know asks for it, and then only for the team.
 */
const DAY = 86_400_000;
const MOST_BYTES = 20 * 1024 * 1024;
const MOST_LIVE = 500;
const USUAL_DAYS = 7;

export const shareIn = z.object({
  page: pageIn,
  env: z.string().min(1).max(50),
  from: z.number().int().positive(),
  to: z.number().int().positive(),
  /** Until when, counted from now. */
  days: z.number().int().min(1, "A shared copy lives at least a day.").optional(),
  audience: z.enum(["team", "anyone"]).default("team"),
  people: z.enum(["hidden", "shown"]).default("hidden"),
});
export type NewShare = z.input<typeof shareIn>;

/** The link's secret is made from the id and the server's own key, so the list can show a link again and nothing keeps it. */
const sealOf = (id: string) => new Bun.CryptoHasher("sha256", serverSecret()).update(`snapshot|${id}`).digest("base64url").slice(0, 24);
const ID = 12;
export const linkOf = (id: string) => `${config.publicUrl.replace(/\/$/, "")}/shared/${id}${sealOf(id)}`;
function idIn(token: string) {
  const id = token.slice(0, ID);
  const [given, right] = [Buffer.from(token.slice(ID)), Buffer.from(sealOf(id))];
  return given.length === right.length && timingSafeEqual(given, right) ? id : null;
}

const placeOf = (row: SnapshotRow) => ({ project: row.project_id, environment: row.environment });
const mayEnd = (by: Actor, row: SnapshotRow) => (row.owner === by.id && can(by.access, "telemetry:read", placeOf(row))) || can(by.access, "telemetry:share", placeOf(row));

/** What the button may offer here: nothing when the organisation does not share. */
export function sharingHere({ env }: { env: string }, by: Doer) {
  const { sharing, shareMaxDays } = policyOf(authDb);
  const at = { project: visit(by.access, "telemetry:read", projectHere()), environment: env };
  return { on: sharing !== "off", anyone: sharing === "anyone" && can(by.access, "telemetry:share", at), people: can(by.access, "personal-data:read", at), days: Math.min(USUAL_DAYS, shareMaxDays), mostDays: shareMaxDays };
}

export async function share(sent: NewShare, by: Actor, now = Date.now()) {
  const read = shareIn.safeParse(sent);
  if (!read.success) throw new HttpError(400, z.prettifyError(read.error));
  const { page, from, audience, people } = read.data;
  const to = Math.min(read.data.to, now);
  if (from >= to) throw new HttpError(400, "A shared page needs a period that ends after it starts.");
  const { sharing, shareMaxDays } = policyOf(authDb);
  if (sharing === "off") throw new HttpError(403, "Sharing is turned off for this Vigie.");
  if (audience === "anyone" && sharing !== "anyone") throw new HttpError(403, "Here, a page is only shared with people who can sign in.");
  if (audience === "anyone" && people === "shown") throw new HttpError(400, "A link for anyone never shows who people are.");
  const days = read.data.days ?? Math.min(USUAL_DAYS, shareMaxDays);
  if (days > shareMaxDays) throw new HttpError(400, `A shared copy lives ${shareMaxDays} days at most here.`);

  const what = nowReading();
  // Only Vigie's own work reads everything, and it shares nothing.
  if (typeof what === "string") throw new HttpError(403, "Say which project.");
  const env = environmentRead(what.project.id, read.data.env);
  const place = { project: what.project.id, environment: env };
  const permission = audience === "anyone" ? "telemetry:share" : "telemetry:read";
  allow(by.access, permission, place);
  if (people === "shown") allow(by.access, "personal-data:read", place);
  if (db.query<{ n: number }, [string]>("SELECT count(*) AS n FROM snapshots WHERE project_id = ?").get(place.project)!.n >= MOST_LIVE) throw new HttpError(409, `This project already shares ${MOST_LIVE} copies. End some of them first.`);

  // Nothing of another environment gets in, even for someone who may read both: whoever opens it may not.
  const limited: Reading = { project: what.project, environments: new Set([env]), people: people === "shown" ? "shown" : new Set() };
  const taken = await reading(limited, () => takePage(page, { env, from, to }, by));
  const { title, content } = people === "shown" ? taken : withoutPeople(taken, page.kind, audience);
  const text = JSON.stringify(content);
  if (Buffer.byteLength(text) > MOST_BYTES) throw new HttpError(413, "This is too much for one copy. Choose a shorter period.");
  const id = Buffer.from(crypto.getRandomValues(new Uint8Array(9))).toString("base64url");
  const row = await saveSnapshot(
    { id, project_id: place.project, environment: env, kind: page.kind, title: title.slice(0, 300), query: JSON.stringify(page), from_at: taken.from ?? from, to_at: taken.to ?? to, audience, shows_people: people === "shown" ? 1 : 0, owner: by.id, created_by: by.name, created_at: now, expires_at: now + days * DAY },
    text,
  );
  audit(by, "Shared a page", { target: { type: "snapshot", id, name: row.title }, permission, at: place, changes: { audience: { before: null, after: audience }, people: { before: null, after: people }, ends: { before: null, after: new Date(row.expires_at).toISOString() } } });
  return { id, address: linkOf(id), ends: row.expires_at };
}

const listed = (row: SnapshotRow, by: Actor) => ({
  id: row.id, kind: row.kind as Shared["kind"], title: row.title, env: row.environment, from: row.from_at, to: row.to_at, at: row.created_at, ends: row.expires_at, by: row.created_by, audience: row.audience, people: row.shows_people ? ("shown" as const) : ("hidden" as const), bytes: row.bytes,
  /** Null for someone who may not end it: a link for anyone is worth what it shows. */
  address: row.audience === "team" || mayEnd(by, row) ? linkOf(row.id) : null,
  mayEnd: mayEnd(by, row),
});
export type SharedRow = ReturnType<typeof listed>;

/** What is shared now, the latest first. With `person`, only the copies that hold them: to answer someone who asks to be erased. */
export async function snapshots({ person }: { person?: string }, by: Actor, now = Date.now()): Promise<SharedRow[]> {
  const rows = readable().query<SnapshotRow, [number]>("SELECT * FROM snapshots WHERE expires_at > ? ORDER BY created_at DESC").all(now);
  if (!person) return rows.map((row) => listed(row, by));
  if (person.length < 3) throw new HttpError(400, "Give the id of a person or of an account.");
  const holds = await Promise.all(rows.map(async (row) => {
    allow(by.access, "personal-data:read", placeOf(row));
    const hidden: Reading = { project: { id: row.project_id, dataKey: "" }, environments: null, people: new Set() };
    const names = [person, identity("person", person, row.environment, hidden), identity("account", person, row.environment, hidden)].map((name) => JSON.stringify(name));
    const text = (await readSnapshot(row.id)) ?? "";
    return names.some((name) => text.includes(name));
  }));
  return rows.filter((_, i) => holds[i]).map((row) => listed(row, by));
}

export async function endShare({ id }: { id: string }, by: Actor) {
  const row = readable().query<SnapshotRow, [string]>("SELECT * FROM snapshots WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "This shared copy does not exist, or has ended.");
  if (!mayEnd(by, row)) allow(by.access, "telemetry:share", placeOf(row));
  await dropSnapshot(id);
  audit(by, "Ended a shared page", { target: { type: "snapshot", id, name: row.title }, permission: row.owner === by.id ? "telemetry:read" : "telemetry:share", at: placeOf(row) });
  return { ok: true };
}

const GONE = "This link has ended";
/** Opens a link. The same words for one that never existed, has ended, or that this reader may not know of. */
export async function openShared(token: string, reader: Actor | null, now = Date.now()) {
  const person = signedIn(reader, now);
  const id = idIn(token);
  const row = id && db.query<SnapshotRow, [string, number]>("SELECT * FROM snapshots WHERE id = ? AND expires_at > ?").get(id, now);
  const { sharing } = policyOf(authDb);
  if (!row || sharing === "off" || projectNamed(authDb, row.project_id)?.archived) throw new HttpError(404, GONE);
  // A rule made stricter since then also holds for the links already sent.
  const forTeam = row.audience === "team" || sharing === "team";
  if (forTeam) {
    if (!person) throw new HttpError(401, "Sign in to open this.");
    if (!can(person.access, "telemetry:read", placeOf(row)) || (row.shows_people && !can(person.access, "personal-data:read", placeOf(row)))) throw new HttpError(404, GONE);
    asCaller(person, row.project_id, () => {});
  }
  const text = await readSnapshot(row.id);
  if (text === null) throw new HttpError(404, GONE);
  const inside = person !== null && can(person.access, "telemetry:read", placeOf(row));
  return {
    title: row.title, env: row.environment, from: row.from_at, to: row.to_at, at: row.created_at, ends: row.expires_at, audience: row.audience, people: row.shows_people ? ("shown" as const) : ("hidden" as const),
    /** For someone who may also read it live: who shared it, and what to open. */
    live: inside ? { by: row.created_by, page: JSON.parse(row.query) as SharedPage } : null,
    page: { kind: row.kind, content: JSON.parse(text) } as Shared,
  };
}
export type OpenShared = Awaited<ReturnType<typeof openShared>>;

route("GET", "/api/snapshots", "telemetry:read", ({ url, actor }) => snapshots({ person: url.searchParams.get("person") ?? undefined }, actor));
route("POST", "/api/snapshots", "telemetry:read", async ({ request, actor }) => share((await request.json()) as NewShare, actor));
route("POST", "/api/snapshots/end", "telemetry:read", async ({ request, actor }) => endShare({ id: String(((await request.json()) as { id?: unknown }).id) }, actor));
