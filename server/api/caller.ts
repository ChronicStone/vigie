import { reach } from "../access/can.ts";
import { PERMISSIONS } from "../access/permissions.ts";
import { type Reading, reading, readingOf } from "../access/reading.ts";
import { Refused } from "../access/refused.ts";
import { DEFAULT_PROJECT, projectNamed } from "../access/store.ts";
import { type Access } from "../access/types.ts";
import { HttpError } from "../lib/http-error.ts";
import { audit, type Comer } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";

/** The project a screen or a program names, by its id or its short name. */
export const PROJECT_HEADER = "x-vigie-project";

/** What this caller reads now: one project, the one they name or else the first they may open. */
function readingFor(access: Access, named: string | null | undefined): Reading {
  const open = reach(access, "telemetry:read").map(({ project }) => project);
  const mayOpen = (id: string) => open.includes(null) || open.includes(id);
  if (named) {
    const project = projectNamed(authDb, named);
    if (!project) throw new HttpError(404, "This project does not exist.");
    if (!mayOpen(project.id)) throw new Refused("This project does not exist.", "telemetry:read", { project: project.id }, 404);
    return readingOf(access, project);
  }
  const id = mayOpen(DEFAULT_PROJECT) ? DEFAULT_PROJECT : open[0];
  const project = id ? projectNamed(authDb, id) : null;
  return project ? readingOf(access, project) : "nothing";
}

/** What this caller reads now, in one text. A stream that stays open compares it with what it began with. */
export function whatTheyRead(by: Comer & { twoFactorBy?: number | null }, named: string | null | undefined): string {
  try {
    mustHaveSecond(by);
    return JSON.stringify(readingFor(by.access, named), (_, value) => (value instanceof Set ? [...value].toSorted() : value));
  } catch {
    return "nothing";
  }
}

/** A screen that keeps asking for the same thing is told no every few seconds. Once a minute is enough to know. */
const QUIET_MS = 60_000;
const told = new Map<string, number>();

function record(by: Comer, { permission, place, text }: Refused) {
  const now = Date.now();
  for (const [key, at] of told) if (now - at >= QUIET_MS) told.delete(key);
  const key = JSON.stringify([by.access.principal, by.through, permission, place.project, place.environment]);
  if (told.has(key)) return;
  told.set(key, now);
  audit(by, "Was refused", { target: { type: "right", id: permission, name: PERMISSIONS[permission].says }, permission, at: place, result: "refused", reason: text });
}

/** Whether someone is past the time given to turn two-factor on. */
export const isLateForSecond = (by: { twoFactorBy?: number | null } | null | undefined, now = Date.now()) => Boolean(by?.twoFactorBy && by.twoFactorBy <= now);

/** Someone past their two-factor deadline is treated as signed out everywhere outside the sign-in screen. */
export const signedIn = <T extends { twoFactorBy?: number | null }>(by: T | null, now = Date.now()): T | null => (by && !isLateForSecond(by, now) ? by : null);

/** Turning it on goes straight to the sign-in's own addresses, so this never stands in the way. */
function mustHaveSecond(by: Comer & { twoFactorBy?: number | null }) {
  if (isLateForSecond(by)) throw new HttpError(403, "Turn on two-factor to go on. The owners of this Vigie ask for it.");
}

/** Runs something for a caller. Every query it makes reads what they may read, and nothing else. What they are refused is written down. */
export function asCaller<T>(by: Comer & { twoFactorBy?: number | null }, named: string | null | undefined, run: () => T): T {
  mustHaveSecond(by);
  const noted = (error: unknown): never => {
    if (error instanceof Refused) record(by, error);
    throw error;
  };
  try {
    const result = reading(readingFor(by.access, named), run);
    return result instanceof Promise ? (result.catch(noted) as T) : result;
  } catch (error) {
    return noted(error);
  }
}
