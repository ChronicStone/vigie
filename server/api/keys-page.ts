import { holdsAcross } from "../access/can.ts";
import { isPermission, type Permission } from "../access/permissions.ts";
import { projectsFor } from "../access/projects.ts";
import { DEFAULT_PROJECT, policyOf } from "../access/store.ts";
import { config } from "../config.ts";
import { type BrowserKey } from "../ingest/browser.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { type Asked, kindOf, type TokenKind } from "../state/tokens.ts";
import { type Actor } from "./http.ts";

const DAY = 86_400_000;

export type KeyRow = {
  id: string; kind: TokenKind; name: string; prefix: string; permissions: Permission[];
  project: string; environments: string[] | null; browser: BrowserKey | null;
  by: string | null; at: number; used: number | null; ip: string | null; expires: number | null; revoked: number | null;
  /** A newer key took over: this one works until it ends. */
  replaced: boolean;
  /** The last names that pages said with it and that are not in its list, the latest first. */
  asked: Asked[];
};

type Row = Omit<KeyRow, "kind" | "permissions" | "environments" | "browser" | "replaced" | "asked"> & { asked: string | null; permissions: string; environments: string | null; browser: string | null; replaced: number };

/** The keys this person may manage. One that stopped stays for a month, to answer "why does it not work any more?". */
export function keysPage(actor: Actor, now = Date.now()) {
  const keys = authDb
    .query<Row, [string, number, number]>(
      `SELECT id, name, prefix, permissions, coalesce(project_id, ?) AS project, environments, browser, asked, created_by AS by, created_at AS at, last_used_at AS used, last_used_ip AS ip, expires_at AS expires, revoked_at AS revoked,
              EXISTS (SELECT 1 FROM token n WHERE n.replaces = t.id AND n.revoked_at IS NULL) AS replaced
       FROM token t WHERE coalesce(revoked_at, expires_at, ?) > ? ORDER BY created_at DESC`,
    )
    .all(DEFAULT_PROJECT, now, now - 30 * DAY)
    .map(({ permissions, environments, browser, replaced, asked, ...row }): KeyRow => ({
      ...row,
      kind: kindOf(row.prefix),
      permissions: (JSON.parse(permissions) as unknown[]).filter(isPermission),
      environments: environments === null ? null : (JSON.parse(environments) as string[]),
      browser: browser === null ? null : (JSON.parse(browser) as BrowserKey),
      replaced: Boolean(replaced),
      asked: asked === null ? [] : (JSON.parse(asked) as Asked[]),
    }))
    .filter(({ project, environments }) => holdsAcross(actor.access, "keys:manage", { project, environments: environments && new Set(environments) }));
  const local = new URL(config.publicUrl);
  return {
    keys,
    /** Whether there ever was one, for a page without any: those that stopped long ago are not in the list. */
    hadOne: authDb.query("SELECT 1 FROM token LIMIT 1").get() !== null,
    projects: projectsFor(authDb, actor.access).filter(({ id }) => holdsAcross(actor.access, "keys:manage", { project: id, environments: null })),
    /** The most days a key that reads may work. Null is no limit. */
    mostDays: policyOf(authDb).tokenMaxDays,
    url: config.publicUrl,
    ingest: config.mode === "local" ? `${local.protocol}//${local.hostname}:${config.ingestPort}` : `${config.publicUrl}/otlp`,
  };
}

/** What a key or an agent asked for in the last 24 hours, through the tools. What a key sent is not counted by key. */
export const callsOf = (of: "token_id" | "agent_grant_id", id: string, now = Date.now()) => ({ calls: db.query<{ n: number }, [string, number, number]>(`SELECT count(*) AS n FROM agent_call WHERE ${of} = ? AND at > ? AND at <= ?`).get(id, now - DAY, now)!.n });
