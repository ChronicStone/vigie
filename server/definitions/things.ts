import { can } from "../access/can.ts";
import { type EntityJson } from "../../sdk/json/index.ts";
import { type Actor, HttpError } from "../api/http.ts";
import { MOST_IDS, UNREAD } from "../../sdk/answering.ts";
import { appAddress, callApp } from "./calls.ts";
import { type Moment, seenLately, storyOf, type Told, type Values } from "./one.ts";
import { kindBy } from "../lib/kind-by.ts";
import { among, factsOf, fieldsAsked, HIDDEN, type Known, sentence, type ShownFact } from "./shown.ts";
import { definitionsOf } from "./store.ts";

export type Thing = {
  entity: string;
  id: string;
  /** What a person calls it, or its id. */
  name: string;
  title: string;
  facts: ShownFact[];
  link: string | null;
  /** Who said it: the app just now, or its last events. */
  from: "app" | "events";
  /** Why the app did not say. */
  problem?: string;
};
type Row = Readonly<Record<string, unknown>>;

const DAY = 86_400_000;
const PATIENCE = 4_000;
const FRESH = 20_000;
const MOST = 2_000;
export const MOST_NAMES = 200;
/** One screen asks for the same order several times, and so do the people around the same problem. */
const rows = new Map<string, { at: number; row: Promise<Row | null> }>();

export function entityOf(project: string, name: string): EntityJson {
  const { entities } = definitionsOf(project).manifest;
  if (!Object.hasOwn(entities, name)) throw new HttpError(404, "This page is gone.");
  return entities[name]!;
}

/** The fields of the row that a caller may have. What says who somebody is never leaves the app for whoever may not know. */
const allowed = (entity: EntityJson, seesPeople: boolean) => fieldsAsked(entity).filter((name) => seesPeople || !entity.personal?.includes(name.split(".")[0]!));

function rowOf(project: string, name: string, entity: EntityJson, id: string, env: string, by: Actor, seesPeople: boolean): Promise<Row | null> {
  const key = keyOf(project, name, id, env, by, seesPeople);
  const known = rows.get(key);
  if (known && Date.now() - known.at < FRESH) return known.row;
  return keep(key, callApp({ ...callOf(project, name, entity, env, by, seesPeople), input: { id } }) as Promise<Row | null>);
}
const callOf = (project: string, name: string, entity: EntityJson, env: string, by: Actor, seesPeople: boolean) => ({ project, environment: env, does: `entities/${name}/load`, fields: allowed(entity, seesPeople), asker: { id: by.id, name: by.name, through: by.through }, patience: PATIENCE });
/** Whoever asks is part of it: `load` can answer each person differently. */
const keyOf = (project: string, name: string, id: string, env: string, by: Actor, seesPeople: boolean) => JSON.stringify([project, definitionsOf(project).version, env, name, id, by.id, seesPeople]);
function keep(key: string, row: Promise<Row | null>) {
  const now = Date.now();
  if (rows.size > MOST) for (const [old, { at }] of rows) if (now - at > FRESH) rows.delete(old);
  rows.set(key, { at: now, row });
  row.catch(() => rows.delete(key));
  return row;
}

/** The same for many, in one call for fifty of them. Null is one that the app does not have. What could not be read is left out, and never kept. */
async function rowsOf(project: string, name: string, entity: EntityJson, ids: readonly string[], env: string, by: Actor, seesPeople: boolean): Promise<Map<string, Row | null>> {
  const keys = new Map(ids.map((id) => [id, keyOf(project, name, id, env, by, seesPeople)]));
  const missing = [...keys].flatMap(([id, key]) => (Date.now() - (rows.get(key)?.at ?? 0) < FRESH ? [] : [id]));
  for (let i = 0; i < missing.length; i += MOST_IDS) {
    const asked = missing.slice(i, i + MOST_IDS);
    const answer = callApp({ ...callOf(project, name, entity, env, by, seesPeople), input: { ids: asked } }).then((found) => (Array.isArray(found) ? (found as (Row | null | typeof UNREAD)[]) : []));
    asked.forEach((id, j) => void keep(keys.get(id)!, answer.then((found) => { const row = found[j]; return row === undefined || row === UNREAD ? Promise.reject(new HttpError(502, "Your app could not read it.")) : row; })).catch(() => {}));
  }
  const found = await Promise.all([...keys].map(async ([id, key]) => [id, await rows.get(key)?.row.catch(() => undefined)] as const));
  return new Map(found.flatMap(([id, row]) => (row === undefined ? [] : [[id, row] as const])));
}

/** Whether the app is asked what one of these is. */
export const isAsked = (project: string, name: string, env: string) => Boolean(entityOf(project, name).load && appAddress(project, env));

export type Asked = { project: string; entity: string; id: string; by: Actor; /** Its events too. Without this they are read only when the app does not say what it is. */ story?: boolean } & Moment;

/** What is known of one: from the app when it can be asked, otherwise from what it sent last. */
export async function thing({ project, entity: name, id, by, story: wanted, ...moment }: Asked): Promise<{ thing: Thing; known: Known; story: Told[] }> {
  const entity = entityOf(project, name);
  const { env } = moment;
  const seesPeople = can(by.access, "personal-data:read", { project, environment: env });
  const story = () => storyOf(entity, id, moment);
  const asked = isAsked(project, name, env) ? rowOf(project, name, entity, id, env, by, seesPeople).then((row) => ({ row }), (error: unknown) => ({ row: undefined, problem: error instanceof HttpError ? error.text : "Your app could not be asked." })) : { row: undefined };
  const [answered, told] = await Promise.all([asked, wanted ? story() : undefined]);
  const events = told ?? (answered.row ? [] : await story());
  if (answered.row === null && !events.length) throw new HttpError(404, `No ${name} has the id ${id}.`);
  const row = answered.row ?? lastSaid(name, events);
  const known: Known = (field) => (!seesPeople && entity.personal?.includes(field.split(".")[0]!) ? HIDDEN : field === "id" ? (row.id ?? id) : among(row)(field));
  return {
    thing: describe(project, name, id, known, answered.row ? "app" : "events", "problem" in answered ? answered.problem : undefined),
    known,
    story: events,
  };
}

function describe(project: string, name: string, id: string, known: Known, from: Thing["from"], problem?: string): Thing {
  const { entities } = definitionsOf(project).manifest;
  const entity = entities[name]!;
  const link = entity.link && sentence(entity.link, known);
  return { entity: name, id, name: (entity.name && sentence(entity.name, known)) || id, title: entity.title ?? spoken(name), facts: entity.facts ? factsOf(entity.facts, known, entities) : [], link: link && /^https?:\/\//.test(link) ? link : null, from, ...(problem && { problem }) };
}

/** Its last values, from what was sent about it: `order.total` is the `total` of an order. */
export function lastSaid(name: string, story: readonly Pick<Told, "values">[]): Values {
  const said: Record<string, string> = {};
  for (const { values } of story) for (const [attribute, value] of Object.entries(values)) if (attribute.startsWith(`${name}.`)) said[attribute.slice(name.length + 1)] ??= value;
  return said;
}

/** What a list says of one: its name, and its facts when the list has columns for them. */
export type Brief = { name: string; facts?: ShownFact[] };
/** Of what kind the facts of each entity were, the last time the app said them: a list that waits, or has none, then has the columns of one that is full. */
const seen = new Map<string, Readonly<Record<string, ShownFact["kind"]>>>();
export const kindsSeen = (project: string, entity: string) => seen.get(`${project}/${entity}`) ?? {};
/** The same, asked of the app about its latest ones when it has not said any since Vigie started. */
export async function kindsOf(project: string, name: string, env: string, by: Actor) {
  const entity = entityOf(project, name);
  if (isAsked(project, name, env) && !seen.has(`${project}/${name}`) && Object.values(entity.facts ?? {}).some((fact) => !("kind" in fact))) {
    const now = Date.now();
    const latest = await seenLately(entity, { env, from: now - 30 * DAY, to: now }, 5);
    await briefsOf(project, latest.map(({ id }) => ({ entity: name, id })), env, by, true);
  }
  return kindsSeen(project, name);
}
function keepKinds(place: string, rows: readonly ShownFact[][]) {
  const said = Map.groupBy(rows.flat().filter(({ value }) => value !== null), ({ label }) => label);
  if (said.size) seen.set(place, { ...seen.get(place), ...Object.fromEntries([...said].map(([label, all]) => [label, all[0]!.kind ?? kindBy(all.map(({ value }) => value!))])) });
}
/** Many at once, for the page of something that carries their ids. Null when there is nothing to say of it. One the app could not read is left out: ask again. */
export async function briefsOf(project: string, wanted: readonly { entity: string; id: string }[], env: string, by: Actor, facts = false): Promise<Record<string, Brief | null>> {
  const seesPeople = can(by.access, "personal-data:read", { project, environment: env });
  const { entities } = definitionsOf(project).manifest;
  const named = await Promise.all([...Map.groupBy(wanted.slice(0, MOST_NAMES), ({ entity }) => entity)].map(async ([name, things]): Promise<[string, Brief | null][]> => {
    const entity = Object.hasOwn(entities, name) ? entities[name]! : undefined;
    if (!entity?.load || (!entity.name && !facts) || !appAddress(project, env)) return things.map(({ id }) => [`${name}/${id}`, null]);
    const found = await rowsOf(project, name, entity, [...new Set(things.map(({ id }) => id))], env, by, seesPeople);
    const briefs = [...found].map(([id, row]): [string, Brief | null] => {
      if (!row) return [`${name}/${id}`, null];
      const known: Known = (field) => (!seesPeople && entity.personal?.includes(field.split(".")[0]!) ? HIDDEN : field === "id" ? (row.id ?? id) : among(row)(field));
      return [`${name}/${id}`, { name: (entity.name && sentence(entity.name, known)) || id, ...(facts && entity.facts && { facts: factsOf(entity.facts, known, entities) }) }];
    });
    keepKinds(`${project}/${name}`, briefs.map(([, brief]) => brief?.facts ?? []));
    return briefs;
  }));
  return Object.fromEntries(named.flat());
}

const spoken = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replace(/[-_]/g, " ");
