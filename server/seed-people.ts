import { hashPassword } from "better-auth/crypto";
import { addEnvironments, nameFirstProject } from "./access/projects.ts";
import { DEFAULT_PROJECT, ORG } from "./access/store.ts";
import { RESPONDER } from "./access/roles.ts";
import { type AGENT_RIGHTS } from "./access/agents.ts";
import { config } from "./config.ts";
import { authDb } from "./state/auth-db.ts";
import { query } from "./lib/clickhouse.ts";
import { type Stand, standing } from "./api/standing.ts";
import { sealChannel } from "./lib/seal.ts";
import { FIXED, seedAgent } from "./seed-agent.ts";
import { db } from "./state/db.ts";

/** Who works on the demo shop: people, teams, keys, agents, and what they did for a month. Invented, like the shop. */
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const HOST = "comptoir-lune.example";
const idOf = (kind: string, name: string) => `demo-${kind}-${name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
/** The same demo every time. */
const random = (seed: number) => Math.abs(Math.sin(seed * 9301.7 + 49.3) * 43758.5453) % 1;

/** Where the shop is busy: the environment its telemetry was sent to. The tables below call it "main". */
const demo = { env: "DEV" };
const mainOr = (key = "main") => (key === "main" ? demo.env : key);
const placesOf = (environments: readonly string[] | null) => environments && JSON.stringify(environments.map(mainOr));

const WAREHOUSE = "warehouse";
type Person = { name: string; role?: string; on?: string | null; environments?: string[]; seen: number; twoFactor?: boolean; ip: string; busy: number; browser?: number };
const PEOPLE: Person[] = [
  { name: "Inès Roche", role: "owner", seen: 2 * MINUTE, twoFactor: true, ip: "203.0.113.9", busy: 0.7 },
  { name: "Tom Vidal", role: "maintainer", on: null, seen: 1 * MINUTE, twoFactor: true, ip: "203.0.113.12", busy: 0.9 },
  { name: "Salomé Kern", role: "maintainer", on: DEFAULT_PROJECT, seen: 12 * MINUTE, twoFactor: true, ip: "203.0.113.18", busy: 0.6 },
  { name: "Nora Lind", seen: HOUR, twoFactor: true, ip: "203.0.113.24", busy: 0.5 },
  { name: "Tomas Reyes", seen: 20 * HOUR, twoFactor: true, ip: "203.0.113.31", busy: 0.4, browser: 1 },
  { name: "Imke Bauer", seen: 22 * HOUR, ip: "203.0.113.40", busy: 0.2, browser: 2 },
  { name: "Rafael Duarte", seen: 3 * DAY, ip: "203.0.113.44", busy: 0.15 },
  { name: "Anouk Vasseur", role: "auditor", seen: 9 * DAY, twoFactor: true, ip: "203.0.113.47", busy: 0.05 },
  { name: "Yuna Park", seen: 5 * HOUR, ip: "203.0.113.52", busy: 0 },
];
const TEAMS = [
  { name: "Shop", role: "responder", on: DEFAULT_PROJECT, environments: null, people: ["Tom Vidal", "Salomé Kern", "Nora Lind"] },
  { name: "Warehouse", role: "responder", on: WAREHOUSE, environments: null, people: ["Tomas Reyes"] },
  { name: "Support", role: "support", on: null, environments: ["main"], people: ["Imke Bauer", "Rafael Duarte"] },
];
const BROWSERS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0",
];
const READS = RESPONDER.filter((right) => !right.endsWith(":write"));
const KEYS = [
  { name: "shop-api", prefix: "vk_x81Q…4c", permissions: ["telemetry:send"], role: "sender", by: "Inès Roche", made: 145, used: 20_000, ip: "203.0.113.20" },
  { name: "shop-worker", prefix: "vk_t07B…9a", permissions: ["telemetry:send"], role: "sender", by: "Inès Roche", made: 145, used: 30_000, ip: "203.0.113.21" },
  { name: "warehouse", prefix: "vk_m2cK…1f", permissions: ["telemetry:send"], role: "sender", by: "Tomas Reyes", made: 102, used: 4 * MINUTE, ip: "203.0.113.31", on: WAREHOUSE },
  { name: "deploy, GitHub", prefix: "vd_9kqT…e0", permissions: ["releases:write"], role: "responder", by: "Tom Vidal", made: 12, days: 90, used: 53 * MINUTE, ip: "140.82.112.9" },
  { name: "parcelo-hook", prefix: "va_b5dN…77", permissions: READS, role: "responder", by: "Tom Vidal", made: 1, days: 90, used: 3 * HOUR, ip: "203.0.113.77" },
  { name: "monthly report", prefix: "va_0zuW…c3", permissions: READS, role: "responder", by: "Salomé Kern", made: 81, days: 90, used: 24 * DAY, ip: "203.0.113.12" },
];
type Right = (typeof AGENT_RIGHTS)[number];
const READ_SOME: Right[] = ["telemetry:read", "personal-data:read"];
const READ_ALL: Right[] = [...READ_SOME, "sql:run", "app-data:read"];
type Agent = { name: string; host: string; person: string; rights: Right[]; environments: string[] | null; made: number; days: number; used: number; calls: number };
const AGENTS: Agent[] = [
  { name: "Claude Code", host: "claude.ai", person: "Tom Vidal", rights: [...READ_ALL, "issues:write", "tasks:act"], environments: null, made: 3, days: 30, used: MINUTE, calls: 214 },
  { name: "Cursor", host: "cursor.com", person: "Salomé Kern", rights: READ_SOME, environments: ["STG"], made: 3, days: 7, used: 45 * MINUTE, calls: 61 },
  { name: "nightly-triage", host: `ci.${HOST}`, person: "Inès Roche", rights: ["telemetry:read", "issues:write"], environments: ["main"], made: 32, days: 90, used: 11 * HOUR, calls: 12 },
];
const TOOLS = [
  ["now", "telemetry:read", {}], ["find", "telemetry:read", { what: "runs", query: "state:failed queue:parcelo.ship" }], ["open", "telemetry:read", { id: "provider:Parcelo" }], ["find", "telemetry:read", { what: "logs", query: "Parcelo 503" }],
  ["compare", "telemetry:read", { what: "releases" }], ["sql", "sql:run", { sql: "SELECT count() FROM logs WHERE Kind = 'task'" }], ["open", "telemetry:read", { id: "job:parcelo.ship" }],
] as const;
const DEEDS: { says: string; permission: string; target: [type: string, name: string]; changes?: Record<string, { before: unknown; after: unknown }> }[] = [
  { says: "Resolved an issue", permission: "issues:write", target: ["issue", "Invoice has no address"], changes: { status: { before: "open", after: "resolved" } } },
  { says: "Assigned an incident", permission: "incidents:write", target: ["incident", "E-mails pile up"], changes: { owner: { before: null, after: "Tom Vidal" } } },
  { says: "Changed an alert", permission: "alerts:write", target: ["alert", "Checkout fails"], changes: { threshold: { before: "2%", after: "5%" }, for: { before: "2 min", after: "1 min" } } },
  { says: "Changed a dashboard", permission: "dashboards:write", target: ["dashboard", "Checkout"] },
  { says: "Ran many runs again", permission: "tasks:act", target: ["tasks", "Requeue 34 receipts"] },
  { says: "Muted issues", permission: "issues:write", target: ["issue", "Search took more than 5 s"] },
  { says: "Wrote on an incident", permission: "incidents:write", target: ["incident", "Tallio refuses country codes"] },
  { says: "Paused an alert", permission: "alerts:write", target: ["alert", "Search is slow"] },
];
/** Where alerts go, and a week of what they said. The first two are Vigie itself, which answers yes: nobody else hears of the demo. */
const CHANNELS = [
  { name: "#shop-ops", kind: "slack", sent: 23 },
  { name: "On call", kind: "webhook", sent: 4 },
  { name: "Tom Vidal", kind: "email", sent: 6 },
] as const;
function channels(now: number, vigie: string) {
  CHANNELS.forEach(({ name, kind, sent }, at) => {
    db.query("DELETE FROM channel_message WHERE channel = ?").run(name);
    db.query("DELETE FROM channels WHERE name = ?").run(name);
    db.query("INSERT INTO channels (allow_private, id, kind, name, target) VALUES (1, ?, ?, ?, ?)").run(idOf("channel", name), kind, name, sealChannel(kind === "email" ? emailOf(name) : `${vigie}/health`));
    for (let i = 0; i < sent; i++) db.query("INSERT INTO channel_message (at, project_id, channel, error) VALUES (?, ?, ?, NULL)").run(Math.round(now - 33 * MINUTE - random(at * 71 + Math.floor(i / 2)) * 6.8 * DAY), DEFAULT_PROJECT, name);
    // What fires now was told a minute after. A person is written to, once there is a mail server.
    if (kind !== "email") for (const { alert_id, started } of db.query<{ alert_id: string; started: number }, []>("SELECT alert_id, started FROM incidents WHERE ended IS NULL").all()) db.query("INSERT INTO channel_message (at, project_id, channel, error, alerts) VALUES (?, ?, ?, NULL, ?)").run(started + MINUTE, DEFAULT_PROJECT, name, JSON.stringify([alert_id]));
  });
}

/** What agents want to do now, and have to wait for. The jobs are real ones of the demo, so the page can open them. */
type Wish = { tool: string; permission: Right; agent: string; left: number; says: string; items?: string[]; arguments: Record<string, unknown>; /** An agent that started by itself asks for a day. */ session?: string };
async function wishes(now: number): Promise<Wish[]> {
  const why = "Parcelo answers, and worker-1 is free";
  const lately = await query<{ id: string; key: string }>(
    "SELECT TaskId AS id, splitByChar(':', any(LogAttributes['task.key']))[-1] AS key FROM logs WHERE (Kind = 'task' OR LogAttributes['action'] = 'task.started') AND Environment = {env:String} AND LogAttributes['operation'] = 'task.parcelo.ship' AND TaskId != '' AND Timestamp > fromUnixTimestamp64Milli({from:Int64}) GROUP BY id ORDER BY max(Timestamp) DESC",
    { params: { env: demo.env, from: now - DAY } },
  ).catch(() => []);
  // Nobody should be asked to ship a parcel that left.
  const stands = await standing({ env: demo.env, to: now }, lately.map(({ id }) => id)).catch(() => new Map<string, Stand>());
  const jobs = lately.filter(({ id }) => ["held", "failed"].includes(stands.get(id)?.state ?? "")).slice(0, 14);
  // Those the fix of the agent is about, then the others.
  const again = (some: typeof jobs, by: Pick<Wish, "agent" | "left" | "session">): Wish[] => (some.length ? [{ tool: "jobs.requeue", permission: "tasks:act", ...by, says: `Requeue ${some.length === 1 ? `parcelo.ship ${some[0]!.key}` : `${some.length} parcelo.ship jobs`}: ${why}`, items: some.map(({ key }) => `parcelo.ship ${key}`), arguments: { ids: some.map(({ id }) => `run:${id}`), why } }] : []);
  return [
    ...again(jobs.slice(0, 2), { agent: "Claude Code", left: 21 * 60, session: FIXED }),
    ...again(jobs.slice(2), { agent: "Claude Code", left: 8.9 }),
    { tool: "issues.update", permission: "issues:write", agent: "Claude Code", left: 6.2, says: 'Resolve the issue "Coupon used twice"', arguments: { id: "issue:5d1f0c9ab2", status: "resolved" } },
    { tool: "issues.mute", permission: "issues:write", agent: "nightly-triage", left: 1.4, says: 'Mute the issues named "Search took more than 5 s": Known, the index is rebuilt on Sunday', arguments: { id: "issue:c81e44d07b", why: "Known, the index is rebuilt on Sunday" } },
  ];
}

export const emailOf = (name: string) => `${name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(" ")[0]}@${HOST}`;
const iso = (at: number) => new Date(at).toISOString();

/** Fills an empty organisation, and never one where real people work. Someone of the shop who signed in already keeps their account. */
export async function seedPeople({ environment = "DEV", now = Date.now(), vigie = `http://127.0.0.1:${config.ingestPort}` } = {}) {
  if (authDb.query("SELECT 1 FROM user WHERE email NOT LIKE ? LIMIT 1").get(`%@${HOST}`)) return;
  demo.env = environment;
  const person = new Map<string, string>();
  // They sign in with a password, which nobody knows.
  const password = await hashPassword(crypto.randomUUID());
  authDb.transaction(() => {
    authDb.query("UPDATE org SET name = 'Comptoir Lune' WHERE id = ?").run(ORG);
    nameFirstProject(authDb, "Comptoir Lune");
    authDb.query("UPDATE project SET slug = 'shop' WHERE id = ? AND name = 'Comptoir Lune'").run(DEFAULT_PROJECT);
    const { retention } = authDb.query<{ retention: string }, [string]>("SELECT retention FROM project WHERE id = ?").get(DEFAULT_PROJECT)!;
    authDb.query("INSERT OR IGNORE INTO project (id, org_id, slug, name, data_key, retention, created_at) VALUES (?, ?, 'warehouse', 'Warehouse', 'warehouse', ?, ?)").run(WAREHOUSE, ORG, retention, now - 102 * DAY);
    authDb.query("UPDATE project SET agents = 'write'").run();
    for (const project of [DEFAULT_PROJECT, WAREHOUSE]) addEnvironments(authDb, project, [demo.env, "STG"]);
    authDb.query("UPDATE environment SET label = 'Prod', protected = 1 WHERE key = ?").run(demo.env);
    authDb.query("UPDATE environment SET label = 'Staging' WHERE key = 'STG'").run();
    for (const table of ["access_grant", "team", "service_account", "agent_grant", "invite", "session"]) authDb.query(`DELETE FROM ${table} WHERE id LIKE 'demo-%'`).run();

    const grant = authDb.query("INSERT INTO access_grant (id, org_id, user_id, team_id, service_account_id, role_id, project_id, environments, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', 'Inès Roche', ?)");
    PEOPLE.forEach(({ name, role, on = null, seen, twoFactor, ip, browser = 0 }, at) => {
      const known = authDb.query<{ id: string }, [string]>("SELECT id FROM user WHERE email = ?").get(emailOf(name))?.id;
      const id = known ?? idOf("person", name);
      person.set(name, id);
      const since = now - (160 - at * 14) * DAY;
      if (!known) authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt, twoFactorEnabled) VALUES (?, ?, ?, 1, ?, ?, ?)").run(id, name, emailOf(name), iso(since), iso(since), twoFactor ? 1 : 0);
      if (!authDb.query("SELECT 1 FROM account WHERE userId = ?").get(id)) authDb.query("INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)").run(idOf("account", name), id, id, password, iso(since), iso(since));
      authDb.query("INSERT OR IGNORE INTO member (user_id) VALUES (?)").run(id);
      // An owner who signed in here is one already.
      if (role && (role !== "owner" || id === idOf("person", name))) grant.run(idOf("grant", name), ORG, id, null, null, role, on, null, since);
      const opened = (key: string, from: number, last: number, agent: string) => authDb.query("INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, ipAddress, userAgent, userId, through) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'password')").run(idOf(`session-${key}`, name), iso(last + 14 * DAY), crypto.randomUUID(), iso(from), iso(last), ip, agent, id);
      opened("1", now - seen - 5 * HOUR, now - seen, BROWSERS[browser]!);
      if (at < 3) opened("2", now - 2 * DAY, now - 7 * HOUR - at * HOUR, BROWSERS[1]!);
    });
    authDb.query("UPDATE org SET policy = json_set(policy, '$.twoFactor', 'everyone', '$.twoFactorGraceDays', 14, '$.agents', 'write') WHERE id = ?").run(ORG);
    for (const [name, days] of [["Imke Bauer", 5], ["Rafael Duarte", 2]] as const) authDb.query("UPDATE member SET two_factor_due = ? WHERE user_id = ?").run(now + days * DAY, person.get(name)!);
    for (const { name, role, on, environments, people } of TEAMS) {
      const id = idOf("team", name);
      authDb.query("INSERT INTO team (id, org_id, name) VALUES (?, ?, ?)").run(id, ORG, name);
      for (const one of people) authDb.query("INSERT INTO team_member (team_id, user_id) VALUES (?, ?)").run(id, person.get(one)!);
      grant.run(idOf("grant-team", name), ORG, null, id, null, role, on, placesOf(environments), now - 100 * DAY);
    }
    authDb.query("INSERT INTO invite (id, token_hash, email, role_id, project_id, environments, invited_by, at, expires) VALUES (?, ?, ?, 'responder', ?, NULL, 'Inès Roche', ?, ?)").run(idOf("invite", "lea"), crypto.randomUUID(), `lea.morel@${HOST}`, DEFAULT_PROJECT, now - DAY, now + 6 * DAY);

    for (const { name, prefix, permissions, role, by, made, days, used, ip, on = DEFAULT_PROJECT } of KEYS) {
      const account = idOf("account", name);
      const at = now - made * DAY;
      authDb.query("INSERT INTO service_account (id, org_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)").run(account, ORG, name, by, at);
      grant.run(idOf("grant-key", name), ORG, null, null, account, role, on, null, at);
      authDb.query("INSERT INTO token (id, service_account_id, name, prefix, hash, permissions, project_id, environments, created_by, created_at, expires_at, last_used_at, last_used_ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(idOf("key", name), account, name, prefix, crypto.randomUUID(), JSON.stringify(permissions), on, days ? JSON.stringify([demo.env]) : null, by, at, days ? at + days * DAY : null, now - used, ip);
    }
    for (const { name, host, person: of, rights, environments, made, days, used } of AGENTS) {
      const at = now - made * DAY;
      authDb.query("INSERT INTO agent_grant (id, user_id, client_id, client_name, client_host, permissions, projects, environments, created_at, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(idOf("agent", name), person.get(of)!, `https://${host}/oauth/client`, name, host, JSON.stringify(rights), JSON.stringify([DEFAULT_PROJECT]), placesOf(environments), at, at + days * DAY, now - used);
    }
  })();
  db.transaction(() => seedDeeds(person, now))();
  channels(now, vigie);
  db.transaction(() => seedAgent({ environment, now, vigie, actsFor: person.get("Inès Roche")! }))();
  await askAgain(now);
}

function seedDeeds(person: Map<string, string>, now: number) {
  db.query("DELETE FROM audit_event WHERE request_id = 'demo'").run();
  db.query("DELETE FROM agent_call WHERE agent_grant_id LIKE 'demo-%' OR token_id LIKE 'demo-%'").run();
  type Deed = { at: number; type: string; id: string | null; name: string; for?: string | null; door: string; does: string; permission?: string; target?: readonly [string, string]; changes?: object; result?: string; reason?: string; ip: string; agent?: string | null; where?: string | null };
  const deeds: Deed[] = [];
  const by = (name: string) => ({ type: "person", id: person.get(name)!, name, door: "app", ip: PEOPLE.find((one) => one.name === name)!.ip, agent: BROWSERS[PEOPLE.find((one) => one.name === name)!.browser ?? 0]! });
  PEOPLE.forEach(({ name, busy, seen }, who) => {
    for (let day = 0; day < 28; day++) {
      const start = now - day * DAY;
      const weekend = [0, 6].includes(new Date(start).getDay());
      const many = weekend ? 0 : Math.floor(random(who * 31 + day) * busy * 9);
      for (let i = 0; i < many; i++) {
        const deed = DEEDS[Math.floor(random(who * 7 + day * 3 + i) * DEEDS.length)]!;
        const at = start - HOUR - random(who + day * 5 + i * 11) * 7 * HOUR;
        if (at < now - seen) deeds.push({ at, ...by(name), does: deed.says, permission: deed.permission, target: deed.target, changes: deed.changes, where: demo.env });
      }
    }
    for (let day = 0; day < 14; day++) {
      const at = new Date(now - day * DAY).setHours(8, 0, 0, 0) + random(who * 17 + day) * 9 * HOUR;
      const isWeekend = [0, 6].includes(new Date(at).getDay());
      for (let n = 0; n < (isWeekend ? Number(random(who + day) > 0.8) : Math.round(random(who * 5 + day) * 2.4)); n++) if (at + n * 2 * HOUR < now - seen) deeds.push({ at: at + n * 2 * HOUR, ...by(name), does: "Signed in" });
    }
  });
  const claude = AGENTS[0]!;
  deeds.push(
    { at: now - 16 * MINUTE, ...by("Tom Vidal"), does: "Assigned an incident", permission: "incidents:write", target: ["incident", "Labels wait too long"], changes: { owner: { before: null, after: "Tom Vidal" } }, where: demo.env },
    { at: now - 6 * MINUTE, ...by("Inès Roche"), does: "Changed a person's role", permission: "people:manage", target: ["person", "Nora Lind"], changes: { role: { before: "Viewer", after: "Responder" } } },
    { at: now - 50 * MINUTE, type: "agent", id: idOf("agent", "Cursor"), name: "Cursor", for: person.get("Salomé Kern")!, door: "mcp", does: "Was refused", permission: "sql:run", target: ["tool", "run_sql"], result: "refused", reason: "This agent was not given this right", ip: "203.0.113.18", where: "STG" },
    { at: now - 53 * MINUTE, type: "service", id: idOf("key", "deploy, GitHub"), name: "deploy, GitHub", door: "api", does: "Declared a deployment", permission: "releases:write", target: ["release", "8d1e07"], ip: "140.82.112.9", where: demo.env },
    { at: now - DAY, ...by("Tom Vidal"), does: "Made a key", permission: "keys:manage", target: ["token", "parcelo-hook"], changes: { kind: { before: null, after: "api" }, scope: { before: null, after: "read" } }, where: demo.env },
    { at: now - 2 * DAY - 5 * HOUR, type: "unknown", id: null, name: emailOf("Tom Vidal"), door: "app", does: "Tried to sign in", result: "failed", reason: "Invalid code", ip: "203.0.113.12", agent: BROWSERS[0]! },
    { at: now - 7 * HOUR, type: "unknown", id: null, name: emailOf("Imke Bauer"), door: "app", does: "Tried to sign in", result: "failed", reason: "Invalid email or password", ip: "203.0.113.40", agent: BROWSERS[2]! },
    ...Array.from({ length: 8 }, (_, i): Deed => ({ at: now - 16 * HOUR - i * 9000, type: "unknown", id: null, name: `admin@${HOST}`, door: "app", does: "Tried to sign in", result: "failed", reason: "Invalid email or password", ip: "198.51.100.7", agent: "curl/8.7.1" })),
    { at: now - 11 * HOUR, type: "agent", id: idOf("agent", "nightly-triage"), name: "nightly-triage", for: person.get("Inès Roche")!, door: "mcp", does: "Resolved an issue", permission: "issues:write", target: ["issue", "Invoice has no address"], changes: { status: { before: "open", after: "resolved" } }, ip: "203.0.113.60", where: demo.env },
    { at: now - 3 * DAY, ...by("Tom Vidal"), does: "Connected an agent", target: ["agent", "Claude Code"], changes: { rights: { before: null, after: JSON.stringify(claude.rights) }, days: { before: null, after: 30 } } },
    { at: now - 2 * DAY, ...by("Inès Roche"), does: "Invited a person", permission: "people:manage", target: ["person", `lea.morel@${HOST}`], changes: { role: { before: null, after: "responder" } } },
  );
  const write = db.query("INSERT INTO audit_event (at, actor_type, actor_id, actor_name, on_behalf_of, door, action, permission, project_id, environment, target_type, target_name, changes, result, reason, ip, user_agent, request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo')");
  for (const deed of deeds.toSorted((a, b) => a.at - b.at)) write.run(Math.round(deed.at), deed.type, deed.id, deed.name, deed.for ?? null, deed.door, deed.does, deed.permission ?? null, deed.where ? DEFAULT_PROJECT : null, deed.where ?? null, deed.target?.[0] ?? null, deed.target?.[1] ?? null, deed.changes ? JSON.stringify(deed.changes) : null, deed.result ?? "done", deed.reason ?? null, deed.ip, deed.agent ?? null);

  const call = db.query("INSERT INTO agent_call (at, agent_grant_id, tool, permission, project_id, environment, arguments, result, characters, ms) VALUES (?, ?, ?, ?, ?, ?, ?, 'done', ?, ?)");
  AGENTS.forEach(({ name, calls, used, environments }, at) => {
    for (let i = 0; i < calls; i++) {
      const [tool, permission, given] = TOOLS[Math.floor(random(at * 13 + i) * (at === 1 ? 4 : TOOLS.length))]!;
      // An agent works by bursts: a question, then ten calls.
      const burst = random(Math.floor(i / 9) + at * 5) * 10 * HOUR;
      call.run(Math.round(now - used - burst - random(i) * 6 * MINUTE), idOf("agent", name), tool, permission, DEFAULT_PROJECT, mainOr(environments?.[0]), JSON.stringify(given), Math.round(400 + random(i * 3) * 9000), Math.round(20 + random(i * 7) * 400));
    }
  });
}

/** A question of an agent lives ten minutes. The live demo asks again, so there is always one to answer. */
export async function askAgain(now = Date.now()) {
  db.query("DELETE FROM approval WHERE id LIKE 'demo-%' AND (status != 'waiting' OR expires_at < ?)").run(now);
  for (const { tool, permission, agent, left, says, items, arguments: args, session } of await wishes(now)) {
    const id = idOf("approval", says);
    const user = authDb.query<{ user: string }, [string]>("SELECT user_id AS user FROM agent_grant WHERE id = ?").get(idOf("agent", agent))?.user;
    if (user) db.query("INSERT OR IGNORE INTO approval (id, agent_grant_id, user_id, tool, arguments, digest, permission, project_id, environment, summary, created_at, expires_at, session_id, after_issue) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT about FROM agent_session WHERE id = ?))").run(id, idOf("agent", agent), user, tool, JSON.stringify(args), id, permission, DEFAULT_PROJECT, demo.env, JSON.stringify({ says, ...(items && { items }) }), Math.round(now - ((session ? 24 * 60 : 10) - left) * MINUTE), Math.round(now + left * MINUTE), session ?? null, session ?? null);
  }
}

if (import.meta.main) await seedPeople();
