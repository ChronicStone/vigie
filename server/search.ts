import { seenLately } from "./definitions/one.ts";
import { definitionsOf } from "./definitions/store.ts";
import { DEFAULT_PROJECT } from "./access/store.ts";
import { projectHere } from "./api/place.ts";
import { registry } from "./extensions/index.ts";
import { accountName, loadPeople, personName } from "./lib/appdb.ts";
import { query } from "./lib/clickhouse.ts";
import { titleOf } from "./api/issues.ts";
import { readable } from "./state/readable.ts";

export type FoundKind = "trace" | "run" | "route" | "queue" | "issue" | "alert" | "provider" | "person" | "account" | "entity";
export interface Finding {
  kind: FoundKind;
  label: string;
  to: string;
  search?: Record<string, string>;
  /** What the app calls it is asked to the app, by whoever may. */
  thing?: { entity: string; id: string };
  /** The kind of thing, in the words of the app: "Orders". */
  group?: string;
  /** Said on the right: where it is, how it stands. */
  aside?: string;
}

const EACH = 6;
const DAY = 86_400_000;
const WEEK = "Minute >= now() - INTERVAL 7 DAY AND Environment = {env:String}";
/** Every word is somewhere in it, in any order: "post orders" is POST /v1/orders. */
const HOLDS = (column: string) => `arrayAll(word -> positionCaseInsensitive(${column}, word) > 0, {words:Array(String)})`;

type Ask = { q: string; words: string[]; env: string };

/** What was typed or pasted, looked for everywhere a name or an id can be. One place that is slow or down does not hold the others. */
export async function globalSearch({ q: typed, env }: { q: string; env: string }): Promise<Finding[]> {
  const q = typed.trim().slice(0, 200);
  if (q.length < 2) return [];
  const ask: Ask = { q, words: q.split(/\s+/).slice(0, 6), env };
  // Only what looks like an id is searched among ids: they are not indexed by their parts.
  const looksLikeId = ask.words.length === 1 ? q.length >= 4 && /\d/.test(q) : ask.words.filter((word) => /\d/.test(word)).length === 1;
  const places = [exactly, ...(looksLikeId ? [byId] : []), routes, queues, issues, alerts, others];
  const looked = await Promise.allSettled(places.map((place) => place(ask)));
  const found = looked.flatMap((one) => (one.status === "fulfilled" ? one.value : []));
  const failed = looked.find((one) => one.status === "rejected");
  // "Nothing has this name" is only true when every place answered.
  if (!found.length && failed) throw failed.reason;
  return found;
}

async function exactly({ q, env }: Ask): Promise<Finding[]> {
  if (!/^[\w-]{6,64}$/.test(q)) return [];
  const [traces, runs] = await Promise.all([
    /^[0-9a-f]{32}$/i.test(q) ? query<{ id: string }>("SELECT TraceId AS id FROM trace_index WHERE TraceId = {q:String} LIMIT 1", { params: { q: q.toLowerCase() } }) : [],
    query<{ kind: string; env: string }>("SELECT any(TaskKind) AS kind, any(Environment) AS env FROM logs WHERE Kind = 'task' AND TaskId = {q:String} HAVING kind != ''", { params: { q }, timeout: 3 }),
  ]);
  return [
    ...traces.map(({ id }): Finding => ({ kind: "trace", label: id, to: `/traces/${id}` })),
    ...runs.map((run): Finding => ({ kind: "run", label: `${run.kind} ${q}`, to: `/jobs/runs/${encodeURIComponent(q)}`, ...(run.env !== env && { search: { env: run.env } }) })),
  ];
}

/** An order, an invoice: what the app calls a thing. Without definitions, the runs that were about it. */
async function byId({ words, env }: Ask): Promise<Finding[]> {
  const q = words.find((word) => /\d/.test(word))!;
  // "Order 7781" is how its page is called: the other words say what it is.
  const kind = words.filter((word) => word !== q).map((word) => word.toLowerCase());
  const entities = Object.entries(definitionsOf(projectHere() ?? DEFAULT_PROJECT).manifest.entities).filter(([entity, { title = "" }]) => kind.every((word) => `${entity} ${title}`.toLowerCase().includes(word)));
  const moment = { env, from: Date.now() - 30 * DAY, to: Date.now() };
  // Whoever types 7781 means order_7781, before 77812.
  const closest = (seen: { id: string }[]) => seen.toSorted((a, b) => Number(b.id.endsWith(q)) - Number(a.id.endsWith(q)) || a.id.length - b.id.length).slice(0, EACH);
  const things = (await Promise.all(entities.map(async ([entity, { title, ids }]) => closest(await seenLately({ ids }, moment, 50, q)).map(({ id }): Finding => ({ kind: "entity", group: title, label: id, thing: { entity, id }, to: `/entities/${entity}/${encodeURIComponent(id)}` }))))).flat();
  if (things.length || kind.length) return things;
  const runs = await query<{ id: string; kind: string; key: string }>("SELECT TaskId AS id, any(TaskKind) AS kind, any(LogAttributes['task.key']) AS key FROM logs WHERE Kind = 'task' AND Environment = {env:String} AND Timestamp >= now() - INTERVAL 7 DAY AND positionCaseInsensitive(LogAttributes['task.key'], {q:String}) > 0 GROUP BY id ORDER BY max(Timestamp) DESC LIMIT {each:UInt8}", { params: { q, env, each: EACH }, timeout: 4 });
  return runs.map(({ id, kind, key }): Finding => ({ kind: "run", label: `${kind} ${key}`, to: `/jobs/runs/${encodeURIComponent(id)}` }));
}

async function routes({ words, env }: Ask): Promise<Finding[]> {
  const rows = await query<{ method: string; route: string }>(`SELECT Method AS method, Route AS route FROM req_1m WHERE ${WEEK} AND Route != '' AND ${HOLDS("concat(Method, ' ', Route)")} GROUP BY method, route ORDER BY sum(Requests) DESC LIMIT {each:UInt8}`, { params: { words, env, each: EACH } });
  return rows.map(({ method, route }) => ({ kind: "route", label: `${method} ${route}`, to: "/services/routes/one", search: { method, route } }));
}

async function queues({ words, env }: Ask): Promise<Finding[]> {
  const rows = await query<{ kind: string }>(`SELECT TaskKind AS kind FROM task_1m WHERE ${WEEK} AND ${HOLDS("TaskKind")} GROUP BY kind ORDER BY sum(Attempts) DESC LIMIT {each:UInt8}`, { params: { words, env, each: EACH } });
  return rows.map(({ kind }) => ({ kind: "queue", label: kind, to: `/jobs/kinds/${encodeURIComponent(kind)}` }));
}

const like = (word: string) => `%${word.replace(/[\\%_]/g, "\\$&")}%`;
async function issues({ words, env }: Ask): Promise<Finding[]> {
  const rows = readable()
    .query<{ fingerprint: string; name: string; message: string; status: string }, string[]>(`SELECT fingerprint, name, message, status FROM issues WHERE environment = ?${" AND (name || ' ' || message) LIKE ? ESCAPE '\\'".repeat(words.length)} ORDER BY status != 'open', last_seen DESC LIMIT ${EACH}`)
    .all(env, ...words.map(like));
  return rows.map(({ fingerprint, status, ...issue }) => ({ kind: "issue", label: titleOf(issue), to: `/issues/${fingerprint}`, aside: status === "open" ? undefined : `${status[0]!.toUpperCase()}${status.slice(1)}` }));
}

async function alerts({ words }: Ask): Promise<Finding[]> {
  const rows = readable()
    .query<{ id: string; name: string; state: string; paused: number }, string[]>(`SELECT id, name, state, paused FROM alerts WHERE 1 = 1${" AND name LIKE ? ESCAPE '\\'".repeat(words.length)} ORDER BY state != 'firing', name LIMIT ${EACH}`)
    .all(...words.map(like));
  return rows.map(({ id, name, state, paused }) => ({ kind: "alert", label: name, to: `/alerts/${encodeURIComponent(id)}`, aside: paused ? "Paused" : state === "firing" ? "Firing" : undefined }));
}

/** Those who are asked, and those who ask. Names of people come from the app's own database, for whoever may read it. */
async function others({ words, env }: Ask): Promise<Finding[]> {
  const holds = (text: string) => words.every((word) => text.toLowerCase().includes(word.toLowerCase()));
  await loadPeople();
  const [hosts, seen] = await Promise.all([
    query<{ host: string }>("SELECT Host AS host FROM provider_calls WHERE Timestamp >= now() - INTERVAL 7 DAY AND Environment = {env:String} AND Host != '' GROUP BY host ORDER BY count() DESC LIMIT 200", { params: { env } }),
    query<{ person: string; account: string }>("SELECT UserId AS person, any(AccountId) AS account FROM logs WHERE Timestamp >= now() - INTERVAL 7 DAY AND Environment = {env:String} AND UserId != '' GROUP BY person ORDER BY count() DESC LIMIT 5000", { params: { env }, timeout: 4 }),
  ]);
  const people = seen.map(({ person, account }) => ({ person, account, name: personName(person) || person, firm: accountName(account) || account }));
  const accounts = [...new Map(people.filter(({ account }) => account).map(({ account, firm }) => [account, firm]))];
  return [
    ...hosts.map(({ host }) => ({ host, name: registry.catalog.providers[host] ?? host })).filter(({ host, name }) => holds(`${name} ${host}`)).map(({ host, name }): Finding => ({ kind: "provider", label: name, to: `/services/providers/${encodeURIComponent(host)}`, aside: name === host ? undefined : host })).slice(0, EACH),
    ...people.filter(({ person, name }) => holds(`${name} ${person}`)).map(({ person, name, firm }): Finding => ({ kind: "person", label: name, to: `/customers/people/${encodeURIComponent(person)}`, aside: firm || undefined })).slice(0, EACH),
    ...accounts.filter(([id, firm]) => holds(`${firm} ${id}`)).map(([id, firm]): Finding => ({ kind: "account", label: firm, to: `/customers/accounts/${encodeURIComponent(id)}` })).slice(0, EACH),
  ];
}
