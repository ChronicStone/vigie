import { heldByPerson } from "../access/grants.ts";
import { lastTry } from "../access/company.ts";
import { roles } from "../access/own-roles.ts";
import { can } from "../access/can.ts";
import { isAdmin } from "../access/policy.ts";
import { projectsFor } from "../access/projects.ts";
import { accessOfPerson, policyOf, rolesForPeople } from "../access/store.ts";
import { config } from "../config.ts";
import { authDb } from "../state/auth-db.ts";
import { allowed as serverAllows } from "../mcp/offered.ts";
import { db } from "../state/db.ts";
import { companySignIns, googleAddress } from "./company.ts";
import { type Actor } from "./http.ts";

const CAME = "action LIKE 'Signed in%' AND result = 'done'";

/** Who the two-factor rule is about and has none yet. Their delay starts on their first visit after the rule, so until then nothing is counted. */
export function withoutSecondFactor() {
  const { twoFactor } = policyOf(authDb);
  if (twoFactor === "optional") return [];
  const names = new Map(roles(authDb).map(({ id, name, permissions }) => [id, { name, wide: permissions.length }]));
  return authDb
    .query<{ id: string; name: string; due: number | null }, []>(
      `SELECT u.id, coalesce(nullif(u.name, ''), u.email) AS name, m.two_factor_due AS due FROM user u LEFT JOIN member m ON m.user_id = u.id
       WHERE coalesce(u.twoFactorEnabled, 0) = 0 AND m.disabled_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM account a JOIN company_sign_in c ON c.id = a.providerId WHERE a.userId = u.id AND c.enabled = 1 AND c.second_factor = 1)
       ORDER BY due IS NULL, due`,
    )
    .all()
    .flatMap((person) => {
      const held = heldByPerson(authDb, person.id);
      if (!held.length || (twoFactor === "admins" && !isAdmin(accessOfPerson(authDb, person.id)))) return [];
      return { ...person, role: held.map(({ role }) => names.get(role.id)!).toSorted((a, b) => b.wide - a.wide)[0]!.name };
    });
}

/** How anyone comes in, who still has no second factor, and how long everything that opens a door may last. */
export async function securityPage(actor: Actor, now = Date.now()) {
  const count = (sql: string, ...args: (string | number)[]) => authDb.query<{ n: number }, (string | number)[]>(sql).get(...args)!.n;
  const today = new Date(now).setHours(0, 0, 0, 0);
  const uses = new Map(db.query<{ id: string; n: number }, [number]>(`SELECT target_id AS id, count(*) AS n FROM audit_event WHERE at >= ? AND target_type = 'company sign-in' AND ${CAME} GROUP BY id`).all(today).map(({ id, n }) => [id, n]));
  const through = (provider: string) => count("SELECT count(DISTINCT userId) AS n FROM account WHERE providerId = ?", provider);
  const givable = new Set(rolesForPeople(authDb).map(({ id }) => id));
  const { oidcIssuer, oidcName } = config.auth;
  const server = serverAllows();
  return {
    /** The one set in the environment, which is not changed from here. */
    fixed: oidcIssuer ? { name: oidcName, issuer: oidcIssuer, people: through("app") } : null,
    companies: (await companySignIns()).map((company) => ({ ...company, today: uses.get(company.id) ?? 0, people: through(company.id), tried: lastTry(authDb, actor, company.id) })),
    password: authDb.query<{ id: string; name: string }, []>("SELECT u.id, coalesce(nullif(u.name, ''), u.email) AS name FROM user u WHERE EXISTS (SELECT 1 FROM account a WHERE a.userId = u.id AND a.providerId = 'credential') ORDER BY name").all(),
    googleAddress: googleAddress(),
    rules: policyOf(authDb),
    missing: withoutSecondFactor().length,
    /** What each limit is about, as many as there are now. */
    now: {
      sessions: count("SELECT count(*) AS n FROM session WHERE expiresAt > ?", new Date(now).toISOString()),
      agents: count("SELECT count(*) AS n FROM agent_grant WHERE revoked_at IS NULL AND expires_at > ?", now),
      keys: count("SELECT count(*) AS n FROM token WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)", now),
      copies: db.query<{ n: number }, [number]>("SELECT count(*) AS n FROM snapshots WHERE expires_at > ?").get(now)!.n,
    },
    /** What the server's own setting lets agents do at most, above the rule. null: it leaves the choice to the rule. */
    server: server === "all" ? null : server,
    mayAgents: can(actor.access, "agents:manage"),
    roles: roles(authDb).filter(({ id }) => givable.has(id)),
    projects: projectsFor(authDb, actor.access),
  };
}
