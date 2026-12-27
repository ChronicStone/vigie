import { type KeptJson, type MeaningsJson, type ToldByJson, type ToldJson } from "../../sdk/json/index.ts";
import { db } from "../state/db.ts";

/** What the running apps of a project say of their own events, and what people call things on the screen. Kept by project, not by environment: an event means the same everywhere. */
export type Told = { /** Changes with what the apps say, and not with the words of people. */ version: number; events: readonly ToldJson[]; around: MeaningsJson; met: Met; words: Words };
type Words = Readonly<Record<string, Pick<KeptJson, "label" | "description">>>;
/** By "event:checkout.paid", then by field: its values, in the order they were first met. */
export type Met = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;

const DAY = 86_400_000;
const FORGOTTEN = 90 * DAY;
/** More than people can name. An app that makes names from ids would fill the disk. */
export const MOST = 20_000;
/** Of what all apps of a project say, as text. It is read whole, and a key that only sends can write it. */
const MOST_TEXT = 32 * 1024 * 1024;
/** Values of one field that have a colour of their own. */
const MOST_MET = 1_000;

const known = new Map<string, Told & { named: number }>();
/** People change a word more often than apps start: what is read again is only that. */
const wordsOf = (project: string) => `${project} words`;
const versionOf = (of: string) => db.query<{ n: number }, [string]>("SELECT n FROM things_version WHERE project_id = ?").get(of)?.n ?? 0;
const changed = (project: string) => void db.query("INSERT INTO things_version (project_id, n) VALUES (?, 1) ON CONFLICT (project_id) DO UPDATE SET n = n + 1").run(project);

export function toldIn(project: string): Told {
  const version = versionOf(project);
  const named = versionOf(wordsOf(project));
  const now = known.get(project);
  if (now?.version === version && now.named === named) return now;
  const all = <T>(sql: string) => db.query<T, [string]>(sql).all(project);
  const words = Object.fromEntries(all<{ key: string; label: string | null; description: string | null }>("SELECT key, label, description FROM thing_words WHERE project_id = ?").map(({ key, label, description }) => [key, { ...(label && { label }), ...(description && { description }) }]));
  if (now?.version === version) {
    const read = { ...now, named, words };
    known.set(project, read);
    return read;
  }
  const met: Record<string, Record<string, string[]>> = {};
  for (const { key, field, met: values } of all<{ key: string; field: string; met: string }>("SELECT key, field, met FROM thing_values WHERE project_id = ?")) (met[key] ??= {})[field] = JSON.parse(values) as string[];
  const read = {
    version, named,
    events: all<{ told: string }>("SELECT told FROM told WHERE project_id = ? ORDER BY key").map(({ told }) => JSON.parse(told) as ToldJson),
    around: Object.assign({}, ...all<{ fields: string }>("SELECT fields FROM told_around WHERE project_id = ? ORDER BY at").map(({ fields }) => JSON.parse(fields) as MeaningsJson)) as MeaningsJson,
    words,
    met,
  };
  known.set(project, read);
  return read;
}

/** What one process says when it starts. The last one to speak is right. Gives how many were left out, over what is kept. */
export function hear(project: string, { service, release = "", definitions, around }: ToldByJson, now = Date.now()): number {
  let left = 0;
  db.transaction(() => {
    const before = new Map(db.query<{ key: string; told: string; at: number }, [string]>("SELECT key, told, at FROM told WHERE project_id = ?").all(project).map((row) => [row.key, row]));
    const write = db.query("INSERT INTO told (project_id, key, service, release, at, told) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (project_id, key) DO UPDATE SET service = excluded.service, release = excluded.release, at = excluded.at, told = excluded.told");
    let news = false;
    let count = before.size;
    const { said } = db.query<{ said: number }, [string]>("SELECT (SELECT coalesce(sum(length(told)), 0) FROM told WHERE project_id = ?1) + (SELECT coalesce(sum(length(fields)), 0) FROM told_around WHERE project_id = ?1) AS said").get(project)!;
    let room = MOST_TEXT - said;
    const { met } = db.query<{ met: number }, [string]>("SELECT coalesce(sum(length(met)), 0) AS met FROM thing_values WHERE project_id = ?").get(project)!;
    const mayMeet = met < MOST_TEXT;
    for (const one of definitions) {
      const key = `${one.is}:${one.id}`;
      const was = before.get(key);
      if (!was && ++count > MOST) { left++; continue; }
      const told = JSON.stringify(one);
      const more = told.length - (was?.told.length ?? 0);
      if (more > 0 && more > room) { left++; continue; }
      room -= more;
      if (was?.told === told && now - was.at < DAY) continue;
      write.run(project, key, service, release, now, told);
      if (was?.told === told) continue;
      news = true;
      // One id is one kind of thing: a counter that became an event is an event.
      for (const is of ["event", "span", "gauge", "counter", "histogram"]) if (is !== one.is && before.has(`${is}:${one.id}`)) db.query("DELETE FROM told WHERE project_id = ? AND key = ?").run(project, `${is}:${one.id}`);
      if (mayMeet) meet(project, key, one.fields);
    }
    if (around) {
      const fields = JSON.stringify(around);
      const was = db.query<{ fields: string }, [string, string]>("SELECT fields FROM told_around WHERE project_id = ? AND service = ?").get(project, service);
      if (fields.length - (was?.fields.length ?? 0) > Math.max(0, room)) left++;
      else {
        db.query("INSERT INTO told_around (project_id, service, at, fields) VALUES (?, ?, ?, ?) ON CONFLICT (project_id, service) DO UPDATE SET at = excluded.at, fields = excluded.fields").run(project, service, now, fields);
        if (was?.fields !== fields) { news = true; if (mayMeet) meet(project, "around", around); }
      }
    }
    const changes = db.query("DELETE FROM told WHERE project_id = ? AND at < ?").run(project, now - FORGOTTEN).changes + db.query("DELETE FROM told_around WHERE project_id = ? AND at < ?").run(project, now - FORGOTTEN).changes;
    if (news || changes) changed(project);
  })();
  return left;
}

/** The colour of a value is given the first time it is met, and stays its own when others come or go. */
export function meet(project: string, key: string, fields: MeaningsJson) {
  for (const [field, { kind, values }] of Object.entries(fields)) {
    if (kind !== "choice" || !values?.length) continue;
    const was = db.query<{ met: string }, [string, string, string]>("SELECT met FROM thing_values WHERE project_id = ? AND key = ? AND field = ?").get(project, key, field);
    const met = was ? (JSON.parse(was.met) as string[]) : [];
    const all = [...new Set([...met, ...values.filter((value) => value !== null).map(String)])].slice(0, Math.max(MOST_MET, met.length));
    if (all.length > met.length) db.query("INSERT INTO thing_values (project_id, key, field, met) VALUES (?, ?, ?, ?) ON CONFLICT (project_id, key, field) DO UPDATE SET met = excluded.met").run(project, key, field, JSON.stringify(all));
  }
}
/** The same for what was applied. */
export const meetAll = (project: string, all: readonly (readonly [key: string, fields: MeaningsJson | undefined])[]) => db.transaction(() => { for (const [key, fields] of all) if (fields) meet(project, key, fields); changed(project); })();

/** What people call it from now on. An empty text gives the word back to the code. */
export function call(project: string, { key, label, description, by }: { key: string; label?: string; description?: string; by: string }, now = Date.now()) {
  db.transaction(() => {
    const was = db.query<{ label: string | null; description: string | null }, [string, string]>("SELECT label, description FROM thing_words WHERE project_id = ? AND key = ?").get(project, key);
    const next = { label: label === undefined ? (was?.label ?? null) : label.trim() || null, description: description === undefined ? (was?.description ?? null) : description.trim() || null };
    if (next.label || next.description) db.query("INSERT INTO thing_words (project_id, key, label, description, by, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (project_id, key) DO UPDATE SET label = excluded.label, description = excluded.description, by = excluded.by, at = excluded.at").run(project, key, next.label, next.description, by, now);
    else db.query("DELETE FROM thing_words WHERE project_id = ? AND key = ?").run(project, key);
    changed(wordsOf(project));
  })();
}
