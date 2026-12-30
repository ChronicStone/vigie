import { SQL } from "bun";
import { kindOfField, peopleNow } from "../access/personal.ts";
import { covers, nowReading } from "../access/reading.ts";
import { config } from "../config.ts";
import { registry } from "../extensions/index.ts";
import type { KnownAccount } from "../../sdk/v1.ts";
import { HttpError } from "./http-error.ts";
import { redactSecrets } from "./secrets.ts";
import { QueueFull, ReadQueue } from "./read-queue.ts";

/** The app belongs to the first project's main environment. For someone who may not read that, there is no app. */
const mayReadApp = () => covers(nowReading(), { Project: "", Environment: config.mainEnvironment });

/** The observed app's Postgres, through a read-only role. Optional: without it Vigie works from telemetry alone. */
export const appDb = () => (config.appDatabaseUrl && mayReadApp() ? config.appDatabaseUrl : null);

const AWAY = "Your app's database does not answer";
/** How much longer than Postgres itself Vigie waits: past it, no answer comes on that connection. */
const NO_ANSWER = 3000;
/** After it was away, it is left alone for five seconds, then ten, and never more than a minute. */
const [REST, LONGEST_REST] = [5000, 60_000];
let client: SQL | null = null;
let opening: Promise<SQL> | null = null;
let rest: { until: number; ms: number; why?: unknown } = { until: 0, ms: 0 };

/** Bun knocks again about once a second for each place of a pool, until this many seconds are over. */
const open = (max: number, more = {}) => new SQL({ url: config.appDatabaseUrl, max, idleTimeout: 30, connectionTimeout: 5, ...more });
/** What still reads may end, then its connections are closed: a dead one too, which would never close by itself. */
function letGo(db: SQL) {
  if (client === db) client = null;
  void db.close({ timeout: 20 }).catch(() => {});
}
/** One connection asks first, once for whoever waits. The others are opened when it was answered. */
async function connect(): Promise<SQL> {
  if (client) return client;
  if (Date.now() < rest.until) throw rest.why;
  opening ??= (async () => {
    const first = open(1);
    try {
      await inTime(first, first.unsafe("SELECT 1"), 5000 + NO_ANSWER);
      await first.close();
      rest = { until: 0, ms: 0 };
      const db: SQL = open(3, { onclose: (error: unknown) => { if (!isIdle(error)) letGo(db); } });
      return (client = db);
    } catch (error) {
      const ms = Math.min(LONGEST_REST, rest.ms * 2 || REST);
      rest = { until: Date.now() + ms, ms, why: error };
      throw error;
    } finally {
      letGo(first);
      opening = null;
    }
  })();
  return opening;
}
const isIdle = (error: unknown) => /_(IDLE|LIFETIME)_TIMEOUT$/.test((error as { code?: string } | null)?.code ?? "");

/** A connection can die without a word: a firewall drops it, another server takes over. Postgres is then not there to end what it was told to end. */
async function inTime<T>(db: SQL, reading: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      letGo(db);
      reject(new HttpError(503, AWAY));
    }, ms);
  });
  return Promise.race([reading, late]).finally(() => clearTimeout(timer));
}

/** Carries the rows out of a transaction that is then rolled back. */
class Undone<T> extends Error {
  constructor(readonly rows: T[]) {
    super("Rolled back on purpose");
  }
}
/**
 * Without values, a text goes to Postgres as a script of many statements, and `COMMIT` in it would end what limits the
 * others. Prepared, as a template is, it is one statement or it is refused.
 */
const one = (tx: SQL, sql: string, params: unknown[] = []) =>
  (params.length ? tx.unsafe(sql, params) : tx(Object.defineProperty([sql], "raw", { value: [sql] }) as unknown as TemplateStringsArray)) as Promise<any[]>;

/** Reads, then undoes: a setting that was changed, or a message for whoever listens, ends with it. */
async function readAndUndo<T>(db: SQL, timeoutMs: number, read: (tx: SQL) => Promise<T[]>): Promise<T[]> {
  const rows = db
    .begin("read only", async (tx) => {
      await tx.unsafe(`SET LOCAL statement_timeout = ${Math.round(timeoutMs)}`);
      throw new Undone(await read(tx));
    })
    .catch((error: unknown) => {
      if (error instanceof Undone) return error.rows as T[];
      throw error;
    });
  try {
    return await inTime(db, rows, timeoutMs + NO_ANSWER);
  } catch (error) {
    throw isAway(error as { code?: string }) ? new HttpError(503, AWAY, { cause: error }) : error;
  }
}
async function reach(): Promise<SQL> {
  if (!appDb()) throw new Error("No app database is connected. Set VIGIE_APP_DATABASE_URL to a read-only role.");
  try {
    return await connect();
  } catch (error) {
    throw isAway(error as { code?: string }) ? new HttpError(503, AWAY, { cause: error }) : error;
  }
}

/** Every read is one statement, in a read-only transaction with a statement timeout. */
export async function readOnly<T = Record<string, any>>(sql: string, params: unknown[] = [], timeoutMs = 15_000): Promise<T[]> {
  return readAndUndo<T>(await reach(), timeoutMs, (tx) => one(tx, sql, params));
}

/** These two describe, and a cursor cannot hold them. */
const [DESCRIBES, READS] = [/^(?:explain|show)\b/i, /^(?:select|with|values|table|\()/i];
const REMARKS = /^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/;
/** The role has few connections, and Vigie's own reads need theirs: the others wait here. */
const typed = new ReadQueue({ all: 3, own: 0, pages: 3 }, 50, 30_000);
/**
 * SQL that somebody typed. A cursor takes a SELECT and nothing else, and gives no more rows than are asked for. It has a
 * connection of its own, closed after: a lock it took on purpose must not outlive it.
 */
export async function readTyped<T = Record<string, any>>(sql: string, most: number, timeoutMs = 30_000): Promise<T[]> {
  const start = sql.replace(REMARKS, "");
  if (!DESCRIBES.test(start) && !READS.test(start)) throw new HttpError(400, "Only reads run here. Start with SELECT, WITH, VALUES, TABLE, SHOW or EXPLAIN.");
  await reach();
  return typed
    .run(`${most} ${timeoutMs} ${sql}`, { id: "typed" }, async () => {
      const own = open(1);
      try {
        return await readAndUndo<T>(own, timeoutMs, async (tx) => {
          if (DESCRIBES.test(start)) return one(tx, sql);
          await tx.unsafe("SET LOCAL cursor_tuple_fraction = 1");
          await one(tx, `DECLARE typed CURSOR FOR ${sql}`);
          return tx.unsafe(`FETCH ${Math.round(most)} FROM typed`);
        });
      } finally {
        void own.close({ timeout: 0 }).catch(() => {});
      }
    })
    .catch((error: unknown) => {
      throw error instanceof QueueFull ? new HttpError(503, "Too many questions wait for your app's database. Try again in a moment.") : error;
    });
}

/** No connection, no free one, or it is stopping: nothing the statement did. */
export const isAway = ({ code, errno }: { code?: string; errno?: string | number }) => /^ERR_POSTGRES_(CONNECTION|IDLE|LIFETIME)|^E(CONN|HOST|NOTFOUND)/.test(code ?? "") || /^(08|53|57P)/.test(String(errno ?? ""));

/** Keep these two the same as deploy/app-readonly.sql. */
export const SECRET_COLUMN = /(password|passwd|passphrase|passcode|pwd|secret|token|hash|otp|credential|cookie|jwt|api_?key|(private|signing|encryption|access)_?key|salt|(secure|pin)_?code|(backup|recovery|reset|login|verification|activation|access|invite)_?codes?|code_?verifier|(^|_)(pin|cvv|cvc)$|webdoc)/i;
export const NOT_SECRET = /(expires_?at|revoked_?at|access_?mode|consent)$/i;
export const isSecretColumn = (table: string, column: string) => (SECRET_COLUMN.test(column) && !NOT_SECRET.test(column)) || table === "verification";
/** A generated column holds what it is made from: `made` is its expression. */
export const isMadeOfSecrets = (made: string | null | undefined) => Boolean(made && SECRET_COLUMN.test(made));
/** A column of JSON has one name, and holds many. */
export const withoutSecrets = (value: unknown): unknown => {
  if (typeof value === "string") return redactSecrets(value);
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, item !== null && item !== "" && isSecretColumn("", name) ? "[REDACTED]" : withoutSecrets(item)]));
};

const people = new Map<string, { name: string; role: string; accountName: string; accountId?: string; email?: string }>();
const accounts = new Map<string, string>();
const facts = new Map<string, KnownAccount>();
let peopleLoadedAt = 0;

/** Display names come from the app's own tables. Telemetry itself stays free of names. */
export async function loadPeople() {
  if (Date.now() - peopleLoadedAt < 60_000) return;
  const identity = registry.identities[0];
  if (identity) {
    peopleLoadedAt = Date.now();
    const [known, more] = await Promise.all([identity.people().catch(() => []), identity.accounts?.().catch(() => []) ?? []]);
    for (const person of known) {
      people.set(person.id, { name: person.name, role: person.role ?? "", accountName: person.accountName ?? "", accountId: person.accountId, email: person.email });
      if (person.accountId) accounts.set(person.accountId, person.accountName ?? "");
    }
    for (const account of more) {
      facts.set(account.id, account);
      accounts.set(account.id, account.name);
    }
    return;
  }
  if (!appDb()) return;
  peopleLoadedAt = Date.now();
  try {
    const rows = await readOnly<any>(`SELECT u.id, u.name, u."adminRole" AS admin_role, u."accountId" AS account_id, a.name AS account_name FROM "user" u LEFT JOIN account a ON a.id = u."accountId"`, [], 5000);
    for (const row of rows) {
      people.set(String(row.id), { name: row.name, role: row.admin_role, accountName: row.account_name, accountId: row.account_id ? String(row.account_id) : undefined });
      if (row.account_id) accounts.set(String(row.account_id), row.account_name);
    }
  } catch {}
}
/** An id can be heard of anywhere: in the key of a job, an address, a message. Who it is, only for someone who may know people. */
const mayKnowPeople = () => mayReadApp() && peopleNow(config.mainEnvironment).people === "shown";
export const personName = (id: string) => (mayKnowPeople() && people.get(id)?.name) || "";
export const accountName = (id: string) => (mayKnowPeople() && accounts.get(id)) || "";
/** Who an id of a question is, by the field that carries it: `account`, `user`, or what an app calls `workspace.accountId`. The id itself when nobody knows. */
export const whoIs = (field: string, id: string) => (isAccount(field) ? accountName(id) : isPerson(field) ? personName(id) : "") || id;
export const isAccount = (field: string) => field === "account" || kindOfField(field.replace(/^@/, "")) === "account";
export const isPerson = (field: string) => field === "user" || kindOfField(field.replace(/^@/, "")) === "person";
/** Before `whoIs`, and only when one of the fields says who. */
export const loadNames = (fields: readonly string[] = []) => (fields.some((field) => isAccount(field) || isPerson(field)) ? loadPeople() : undefined);
/** Two customers may have one name. Each then says its id too: a line, a colour or a column is known by what it is called. */
export function toldApart<Row extends { id: string; label: string }>(rows: readonly Row[]): Row[] {
  const many = new Map<string, number>();
  for (const { label } of rows) many.set(label, (many.get(label) ?? 0) + 1);
  return rows.map((row) => (many.get(row.label)! > 1 && row.id && row.id !== row.label ? { ...row, label: `${row.label} (${row.id})` } : row));
}
/** What the app adds to a name: who may not know the name gets none of it. */
export const accountFacts = (id: string) => (mayKnowPeople() ? facts.get(id) : undefined);
export const personFacts = (id: string) => (mayKnowPeople() ? people.get(id) : undefined);
/** The people of an account, for what only says which person it was. */
export const peopleOf = (account: string) => (mayKnowPeople() ? [...people].filter(([, { accountId }]) => accountId === account).map(([id]) => id).slice(0, 500) : []);
/** The accounts whose name holds what someone typed. Telemetry only carries their ids. */
export const accountsLike = (text: string) => (mayKnowPeople() ? [...accounts].filter(([id, name]) => `${id} ${name}`.toLowerCase().includes(text.toLowerCase())).map(([id]) => id).slice(0, 200) : []);
/** The people whose name holds it. */
export const peopleLike = (text: string) => (mayKnowPeople() ? [...people].filter(([id, { name }]) => `${id} ${name}`.toLowerCase().includes(text.toLowerCase())).map(([id]) => id).slice(0, 200) : []);
