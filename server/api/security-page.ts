import { agentsOf } from "../access/agents.ts";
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
import { keysPage } from "./keys-page.ts";

const CAME = "action LIKE 'Signed in%' AND result = 'done'";

/** Those who have access now, and what they have. Who still asks to come in, or is turned off, is nobody here: every block of the page counts the same people. */
function peopleIn() {
  const all = authDb.query<{ id: string }, []>("SELECT u.id FROM user u LEFT JOIN member m ON m.user_id = u.id WHERE m.disabled_at IS NULL").all();
  return new Map(all.map(({ id }) => [id, heldByPerson(authDb, id)] as const).filter(([, held]) => held.length > 0));
}

/** Everyone who may come in, and whether they have a second factor: their own, or that of the company they come through. */
function secondFactors(inside = peopleIn()) {
  const { twoFactor } = policyOf(authDb);
  const names = new Map(roles(authDb).map(({ id, name, permissions }) => [id, { name, wide: permissions.length }]));
  return authDb
    .query<{ id: string; name: string; due: number | null; has: number }, []>(
      `SELECT u.id, coalesce(nullif(u.name, ''), u.email) AS name, m.two_factor_due AS due,
              (coalesce(u.twoFactorEnabled, 0) = 1 OR EXISTS (SELECT 1 FROM account a JOIN company_sign_in c ON c.id = a.providerId WHERE a.userId = u.id AND c.enabled = 1 AND c.second_factor = 1)) AS has
       FROM user u LEFT JOIN member m ON m.user_id = u.id ORDER BY due IS NULL, due, name`,
    )
    .all()
    .flatMap((person) => {
      const held = inside.get(person.id);
      if (!held || (twoFactor === "admins" && !isAdmin(accessOfPerson(authDb, person.id)))) return [];
      return { ...person, has: person.has === 1, role: held.map(({ role }) => names.get(role.id)!).toSorted((a, b) => b.wide - a.wide)[0]!.name };
    });
}

/** Who the two-factor rule is about and has none yet. Their delay starts on their first visit after the rule, so until then nothing is counted. */
export const withoutSecondFactor = () => (policyOf(authDb).twoFactor === "optional" ? [] : secondFactors().filter(({ has }) => !has));

/** Something that opens a door: since when, and until when. null: it has no end. */
export interface Ending { id: string; name: string; from: number; to: number | null }
const SHOWN = 4;
/** Those that end first. */
const soonest = (all: readonly Ending[]) => all.toSorted((a, b) => (a.to ?? Infinity) - (b.to ?? Infinity)).slice(0, SHOWN);

/** Everything that opens a door now: how many there are, and of those this person may see, the ones that end first. */
function doors(actor: Actor, now: number, inside: ReadonlyMap<string, unknown>) {
  const count = (sql: string) => authDb.query<{ n: number }, [number]>(sql).get(now)!.n;
  const until = new Date(now).toISOString();
  const sessions = authDb.query<{ id: string; who: string; name: string; from: string; to: string }, [string]>(`SELECT s.id, u.id AS who, coalesce(nullif(u.name, ''), u.email) AS name, s.createdAt AS "from", s.expiresAt AS "to" FROM session s JOIN user u ON u.id = s.userId WHERE s.expiresAt > ? ORDER BY s.expiresAt`).all(until).filter(({ who }) => inside.has(who));
  const copies = db.query<Ending & { project: string; environment: string }, [number]>(`SELECT id, title AS name, created_at AS "from", expires_at AS "to", project_id AS project, environment FROM snapshots WHERE expires_at > ?`).all(now);
  return {
    sessions: { n: sessions.length, next: sessions.slice(0, SHOWN).map(({ id, name, from, to }): Ending => ({ id, name, from: Date.parse(from), to: Date.parse(to) })) },
    agents: { n: count("SELECT count(*) AS n FROM agent_grant WHERE revoked_at IS NULL AND expires_at > ?"), next: soonest(agentsOf(authDb, actor, now).map(({ id, client, connected, expires }) => ({ id, name: client.name ?? client.host ?? "An agent", from: connected, to: expires }))) },
    copies: { n: copies.length, next: soonest(copies.filter(({ project, environment }) => can(actor.access, "telemetry:read", { project, environment })).map(({ id, name, from, to }) => ({ id, name, from, to }))) },
    keys: { n: count("SELECT count(*) AS n FROM token WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)"), next: soonest(keysPage(actor, now).keys.filter(({ revoked, expires }) => revoked === null && (expires === null || expires > now)).map(({ id, name, at, expires }) => ({ id, name, from: at, to: expires }))) },
  };
}

/** How anyone comes in, who still has no second factor, and how long everything that opens a door may last. */
export async function securityPage(actor: Actor, now = Date.now()) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const uses = new Map(db.query<{ id: string; n: number }, [number]>(`SELECT target_id AS id, count(*) AS n FROM audit_event WHERE at >= ? AND target_type = 'company sign-in' AND ${CAME} GROUP BY id`).all(today).map(({ id, n }) => [id, n]));
  const inside = peopleIn();
  const through = (provider: string) => authDb.query<{ id: string; name: string }, [string]>("SELECT u.id, coalesce(nullif(u.name, ''), u.email) AS name FROM user u WHERE EXISTS (SELECT 1 FROM account a WHERE a.userId = u.id AND a.providerId = ?) ORDER BY name").all(provider).filter(({ id }) => inside.has(id));
  const givable = new Set(rolesForPeople(authDb).map(({ id }) => id));
  const { oidcIssuer, oidcName } = config.auth;
  const server = serverAllows();
  return {
    /** The one set in the environment, which is not changed from here. */
    fixed: oidcIssuer ? { name: oidcName, issuer: oidcIssuer, who: through("app") } : null,
    companies: (await companySignIns()).map((company) => ({ ...company, today: uses.get(company.id) ?? 0, who: through(company.id), tried: lastTry(authDb, actor, company.id) })),
    password: through("credential"),
    googleAddress: googleAddress(),
    rules: policyOf(authDb),
    /** Who the two-factor rule is about, those who have it first. When it is for nobody, everyone. */
    secondFactors: secondFactors(inside).toSorted((a, b) => Number(b.has) - Number(a.has)).map(({ id, name, has }) => ({ id, name, has })),
    doors: doors(actor, now, inside),
    /** What the server's own setting lets agents do at most, above the rule. null: it leaves the choice to the rule. */
    server: server === "all" ? null : server,
    mayAgents: can(actor.access, "agents:manage"),
    roles: roles(authDb).filter(({ id }) => givable.has(id)),
    projects: projectsFor(authDb, actor.access),
  };
}
