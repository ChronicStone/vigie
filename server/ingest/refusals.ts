import { nowAsked } from "../access/asking.ts";
import { stoppedToken } from "../state/tokens.ts";

/** A key that did not let an app in, for whoever is connecting it. In memory only: it is about what happens now. */
export type Refusal = { key: string; name: string | null; project: string | null; why: "none" | "unknown" | "revoked" | "ended" | "other"; at: number | null; from: string | null; first: number; last: number; times: number };

/** After this long without a try, the next one is a new story. */
export const QUIET = 10 * 60_000;
const MOST = 200;
const kept = new Map<string, Refusal>();

/** Enough to know which one it is, as on the page of the keys. Of something short, nothing. */
const shown = (secret: string) => (secret.length < 16 ? "…" : `${secret.slice(0, 7)}…${secret.slice(-2)}`);

function describe(secret: string): Pick<Refusal, "key" | "name" | "project" | "why" | "at"> {
  if (!secret) return { key: "", name: null, project: null, why: "none", at: null };
  const token = stoppedToken(secret);
  if (!token) return { key: shown(secret), name: null, project: null, why: "unknown", at: null };
  const { prefix, name, project, revoked, expires } = token;
  return { key: prefix, name, project, why: revoked !== null ? "revoked" : expires !== null && expires <= Date.now() ? "ended" : "other", at: revoked ?? expires };
}

export function refused(secret: string, now = Date.now()) {
  const from = nowAsked()?.ip ?? null;
  const id = `${Bun.hash(secret)}`;
  const known = kept.get(id);
  if (known && now - known.last < QUIET) {
    known.times++;
    known.last = now;
    known.from = from;
    return;
  }
  kept.delete(id);
  const oldest = kept.size >= MOST ? kept.keys().next().value : undefined;
  if (oldest !== undefined) kept.delete(oldest);
  kept.set(id, { ...describe(secret), from, first: now, last: now, times: 1 });
}

/** Those that began since then. An app that has sent a dead key for a week is not the one being connected. */
export const refusedSince = (since: number) => [...kept.values()].filter(({ first }) => first >= since).toSorted((a, b) => b.last - a.last);
