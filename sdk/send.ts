import { type AppJson, type AppStepJson, type IdJson, type TextJson } from "./json/index.ts";
import { nameIn } from "./json/names.ts";
import { eachIn } from "./json/each-way.ts";
import { wire } from "./events.ts";
import { type Fields } from "./schema.ts";

/** What the adapters need to send what definitions speak of, and nothing else. */

type Nested = Record<string, unknown>;
type Names = readonly (string | undefined)[];
/** What may leave of it, and nothing else. Undefined when that is nothing. */
type Picks<Which> = (which: Which, from: unknown) => Nested | undefined;

/** Which values of a payload, an address, a body or an error leave the app. */
export type Wanted = {
  payload: Picks<string>;
  /** Which entity a run is about, from what the job was given: "order:o_7781". A flow finds each step of one order by it. */
  key: (job: string, payload: unknown) => string | undefined;
  params: Picks<Names>;
  /** Of what was sent to a route, in its body. */
  body: Picks<Names>;
  error: Picks<Names>;
  /** Your definitions say something of this error, so it is worth naming even when it is only an answer to the caller. */
  knows: (names: Names) => boolean;
};
const none = () => undefined;
export const NOTHING: Wanted = { payload: none, key: none, params: none, body: none, error: none, knows: () => false };

const PLACES = { payload: "task.payload.", params: "route.params.", body: "route.body.", error: "error." } as const;
type Place = keyof typeof PLACES;
/** Always sent with an error, so nobody has to ask. */
const KNOWN = new Set(["name", "message", "code", "stack"]);
/** Where the values of each kind are. */
const HELD: Record<string, readonly Place[]> = { job: ["payload"], route: ["params", "body"], error: ["error"] };

/**
 * Reads it from the definitions. What is said about one job is sent for that job only: a name used elsewhere does not make
 * the payload of every other job leave the app.
 */
export function wantedOf(app: AppJson, fields: ReadonlyMap<string, Fields> = new Map()): Wanted {
  const every = Object.fromEntries(Object.keys(PLACES).map((place) => [place, new Set<string>()])) as Record<Place, Set<string>>;
  const own = Object.fromEntries(Object.keys(PLACES).map((place) => [place, {}])) as Record<Place, Record<string, Set<string>>>;
  /** `names` are attributes, such as `task.payload.orderId`. They are wanted of the one that is named, and of every one where nothing is. */
  const note = (names: readonly string[], of?: { is: string; name: string }) => {
    for (const [place, before] of Object.entries(PLACES) as [Place, string][]) {
      const into = of && HELD[of.is]?.includes(place) ? (own[place][of.name] ??= new Set()) : every[place];
      for (const name of names) if (name.startsWith(before) && !(place === "error" && KNOWN.has(name.slice(before.length)))) into.add(name.slice(before.length));
    }
  };
  for (const [is, all] of [["job", app.jobs], ["route", app.routes], ["error", app.errors]] as const) for (const [name, said] of Object.entries(all)) {
    note(refsIn(said), { is, name });
    // A field is read by its name in what it was given, unless the app logged it.
    for (const field of "fields" in said && said.fields ? Object.keys(said.fields) : []) for (const place of HELD[is]!) (own[place][name] ??= new Set()).add(field);
  }
  for (const flow of Object.values(app.flows)) for (const { id, on } of eachIn(flow)) note(refsIn(id), thingOf(on.key));
  note(refsIn(app.screens));
  for (const { ids, show } of Object.values(app.entities)) {
    note(refsIn(show));
    // An id called `orderId` is met in what a job is given and in an address.
    for (const id of ids) {
      for (const name of typeof id === "string" ? [id] : [id.in, ...Object.keys(id.when ?? {})]) {
        if (name.includes(".")) note([name]);
        else for (const place of ["payload", "params"] as const) every[place].add(name);
      }
    }
  }
  /** A field that says its unit leaves in the one Vigie keeps. */
  const picks = (is: string, place: Place): Picks<Names> => (names, from) => {
    const name = nameIn(own[place], names);
    const said = fields.get(`${is}:${name}`) ?? {};
    const plain = [...new Set([...every[place], ...(name === undefined ? [] : own[place][name]!)])].filter((one) => !(one in said));
    const picked = { ...pick(plain, from), ...(typeof from === "object" && from !== null && wire({ id: `${is} ${name}`, fields: said }, from as Nested, true)) };
    return Object.keys(picked).length ? picked : undefined;
  };
  const payload = picks("job", "payload");
  return {
    payload: (job, from) => payload([job], from),
    key: keysOf(app),
    params: picks("route", "params"),
    body: picks("route", "body"),
    error: picks("error", "error"),
    knows: (names) => nameIn(app.errors, names) !== undefined,
  };
}

/** "job:SendInvoice" is a job, called SendInvoice. */
const thingOf = (key: string) => ({ is: key.slice(0, key.indexOf(":")), name: key.slice(key.indexOf(":") + 1) });

const RUN_KEY = "task.key";
/** What a flow follows, for a job that is one of its steps. Otherwise the one entity whose id is in the payload: of two, nothing says which. */
function keysOf({ entities, flows }: AppJson): Wanted["key"] {
  const named = (thing: string, id: string) => entities[thing]?.ids.flatMap((held) => (typeof held === "object" && held.in === RUN_KEY && !held.when ? [(held.as ?? "*").replace("*", () => id)] : []))[0];
  const things = Object.fromEntries(Object.entries(entities).map(([name, { ids }]) => [name, (payload: unknown) => {
    const id = ids.map((held) => heldBy(held, payload)).find(Boolean);
    return id && named(name, id);
  }]));
  const followed: Record<string, { of: string; step: Pick<AppStepJson, "id"> }> = {};
  for (const flow of Object.values(flows)) if (typeof flow.follow === "object" && things[flow.follow.entity]) for (const step of eachIn(flow)) {
    const { is, name } = thingOf(step.on.key);
    if (is === "job") followed[name] ??= { of: flow.follow.entity, step };
  }
  return (job, payload) => {
    if (typeof payload !== "object" || payload === null) return undefined;
    const name = nameIn(followed, [job]);
    if (name) {
      const { of, step } = followed[name]!;
      const id = step.id && filled(step.id, payload);
      const said = id ? named(of, id) : things[of]!(payload);
      if (said) return said;
    }
    const [only, ...others] = Object.values(things).flatMap((of) => of(payload) ?? []);
    return others.length ? undefined : only;
  };
}
/** The text, with what the payload holds in its gaps. Undefined when it holds none. */
function filled(text: TextJson, payload: unknown): string | undefined {
  const parts = text.map((part) => (typeof part === "string" ? part : idText(at(part.ref.replace(PLACES.payload, ""), payload))));
  return parts.every(Boolean) ? parts.join("") : undefined;
}
/** An id as a payload holds it: `orderId`, or `order.id` inside an object. */
function heldBy(held: IdJson, payload: unknown): string | undefined {
  const { in: name, as = "*", when = {} } = typeof held === "string" ? { in: held } : held;
  if (name.startsWith("task.") && !name.startsWith(PLACES.payload)) return undefined;
  if (Object.entries(when).some(([beside, wanted]) => String(at(beside.replace(PLACES.payload, ""), payload) ?? "") !== wanted)) return undefined;
  const text = idText(at(name.replace(PLACES.payload, ""), payload));
  const [before = "", after = ""] = as.split("*");
  return text.length > before.length + after.length && text.length <= LONGEST_ID && text.startsWith(before) && text.endsWith(after) ? text.slice(before.length, text.length - after.length) : undefined;
}
const LONGEST_ID = 200;
const idText = (value: unknown) => (typeof value === "number" || typeof value === "bigint" ? String(value) : typeof value === "string" ? value : "");
const at = (path: string, from: unknown) => path.split(".").reduce<unknown>((held, part) => (typeof held === "object" && held !== null && Object.hasOwn(held, part) ? (held as Nested)[part] : undefined), from);

/** The attributes that something speaks of. */
function refsIn(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return [];
  if (Array.isArray(value)) return value.flatMap(refsIn);
  return Object.entries(value).flatMap(([key, held]) => (key === "ref" && typeof held === "string" ? [held] : refsIn(held)));
}

/** These values of a payload, an address or an error, where they were. Undefined when it has none of them. */
export function pick(names: readonly string[], from: unknown): Nested | undefined {
  const picked: Nested = {};
  for (const name of names) put(picked, name, () => name.split(".").reduce<unknown>((held, part) => (typeof held === "object" && held !== null ? (held as Nested)[part] : undefined), from));
  return Object.keys(picked).length ? picked : undefined;
}

const LONGEST = 2_000;
/** A text that was cut says so where it stops, with how long it was: whoever reads it does not take a part for the whole. */
function whole(text: string): string {
  if (text.length <= LONGEST) return text;
  const said = `… [cut, ${text.length.toLocaleString("en-US")} characters]`;
  // Never half of an emoji.
  return text.slice(0, LONGEST - said.length).replace(/[\uD800-\uDBFF]$/, "") + said;
}
/** `order.id` is written `{ order: { id } }`, next to what the app already said of the order. */
function put(into: Nested, name: string, read: () => unknown) {
  const sent = asSent(read);
  if (sent === undefined) return;
  const parts = name.split(".");
  if (parts.some((part) => part === "__proto__")) return;
  let at = into;
  for (const part of parts.slice(0, -1)) at = (typeof at[part] === "object" && at[part] !== null ? at[part] : (at[part] = {})) as Nested;
  at[parts.at(-1)!] = sent;
}
/** Undefined when it cannot be written: it holds itself, as an answer of axios does, or refuses to be read. The app goes on as if nobody had asked. */
function asSent(read: () => unknown) {
  try {
    return textOrNumber(read());
  } catch {
    return undefined;
  }
}
function textOrNumber(value: unknown): string | number | boolean | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") return whole(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return String(value);
  if (typeof value !== "object") return undefined;
  if ("epochMilliseconds" in value) return new Date(Number(value.epochMilliseconds)).toISOString();
  const written: unknown = "toJSON" in value && typeof value.toJSON === "function" ? value.toJSON() : value;
  // A date that is not one.
  if (written === null) return undefined;
  if (typeof written !== "object") return textOrNumber(written);
  return whole(JSON.stringify(written, (_, held: unknown) => (typeof held === "bigint" ? String(held) : held)));
}

const MOST_REFUSED = 8;
const isList = (value: unknown): value is unknown[] => Array.isArray(value) && value.length > 0;
const textOf = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : Array.isArray(value) ? value.join(".") : "");
/**
 * The fields a validator refused, from its error: "email (required)". Written "password:required", one would look like a
 * password and be masked. VineJS, Zod and class-validator each have their own list of them. What someone typed is in none
 * of these, and the sentence of a rule goes only when the rule has no name.
 */
export function refusedBy(error: unknown): string[] | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { messages, issues, errors } = error as Nested;
  const answer = "getResponse" in error && typeof error.getResponse === "function" ? (error.getResponse() as unknown) : undefined;
  const { message, issues: theirs, errors: listed } = (typeof answer === "object" && answer !== null ? answer : {}) as Nested;
  const list = [messages, issues, errors, message, theirs, listed].find(isList);
  const said = list?.slice(0, MOST_REFUSED).flatMap((one) => {
    if (typeof one === "string") return one.slice(0, 160);
    if (typeof one !== "object" || one === null) return [];
    const { field, path, property, rule, code, constraints } = one as Nested;
    const name = [field, path, property].map(textOf).find(Boolean);
    const how = textOf(rule) || textOf(code) || (typeof constraints === "object" && constraints !== null ? Object.keys(constraints)[0] : "");
    return name ? (how ? `${name} (${how})` : name) : [];
  });
  return said?.length ? said : undefined;
}
