import { BUILT_INS } from "../builder/signal.ts";
import { jsonOf } from "../builder/field.ts";
import { eachWay } from "../../sdk/json/each-way.ts";
import { type ManifestJson, type AppStepJson, type BuiltIn, type FieldJson, type FieldsJson, type FilterJson, type FlowJson, type SelectionJson, type SqlJson, type StepJson } from "../../sdk/json/index.ts";
import { suggest } from "../contract/suggest.ts";
import { kindOfField } from "../access/personal.ts";
import { type Bounds } from "./bounds.ts";
import { ALL_KEYS, recordedAs } from "./keys.ts";
import { refuse } from "./refused.ts";
import { VISIT_FACTS } from "./visit-facts.ts";

/** What is stored, by kind. Clicks, visits and queues are only named by a key: "click:Pay now", "all:visits". */
export type Recorded = BuiltIn | "clicks" | "visits" | "queues";
const ONLY_BY_KEY: Record<Exclude<Recorded, BuiltIn>, FieldsJson> = {
  clicks: { name: { kind: "text", attribute: "click.name" }, testId: { kind: "text", attribute: "click.testId" }, page: { kind: "text", attribute: "route.pattern" }, service: { kind: "text", attribute: "service.name" }, release: { kind: "text", attribute: "service.version" }, user: { kind: "id", attribute: "user.id", personal: true } },
  // How each one stands, counted every minute. A level: the most of a period, never all of them together.
  queues: {
    job: { kind: "text", attribute: "task.kind" }, service: { kind: "text", attribute: "service.name" },
    oldest: { kind: "duration", attribute: "vigie.queue.oldest" },
    waiting: { kind: "reading", attribute: "vigie.queue.due" }, scheduled: { kind: "reading", attribute: "vigie.queue.scheduled" }, running: { kind: "reading", attribute: "vigie.queue.running" }, held: { kind: "reading", attribute: "vigie.queue.held" },
  },
  visits: {
    ...VISIT_FACTS,
    pages: { kind: "number", attribute: "vigie.visit.pages" }, stayed: { kind: "duration", attribute: "vigie.visit.stayed" },
    onePage: { kind: "flag", attribute: "vigie.visit.onePage" }, signedIn: { kind: "flag", attribute: "vigie.visit.signedIn" }, error: { kind: "flag", attribute: "vigie.visit.error" },
    visit: { kind: "id", attribute: "page.visit" }, service: { kind: "text", attribute: "service.name" }, release: { kind: "text", attribute: "service.version" }, user: { kind: "id", attribute: "user.id", personal: true },
  },
};

/** Conditions, with what their names meant where they were written. */
export type Scope = { fields: FieldsJson; where: readonly (FilterJson | SqlJson)[]; at: string };

/** Events, down to what Vigie records. */
export type Events = {
  is: "events";
  store: Recorded;
  fields: FieldsJson;
  /** The fields that signals declared, as opposed to those everything has. */
  declared: ReadonlySet<string>;
  /** The attributes marked personal, here or in what it is made from. What was sent is about someone whatever name a signal gives it. */
  personal: ReadonlySet<string>;
  scopes: readonly Scope[];
  /** The field that says how many there are, where a row is not one. Null: it is a level, never counted. */
  counts?: string | null;
};
export type Step = Omit<StepJson, "on"> & { on: Events; at: string };
export type Flow = { is: "flow"; by: string; start: Events; steps: readonly Step[]; fields: FieldsJson; scopes: readonly Scope[] };
/** One way to do a step, with what it is on. Several have the same `n` when any of them does it. */
export type JourneyStep = { n: number; on: Events; /** What ends it is counted after the steps, under its word. */ json: AppStepJson & { ends?: true } };
/** Steps that follow one another, each with what it is on. */
export type Journey = { is: "journey"; journey: NonNullable<Bounds["vocabulary"]["journeys"]>[string]; steps: readonly JourneyStep[]; fields: FieldsJson; scopes: readonly Scope[] };
export type Source = Events | Flow | Journey;
type Vocabulary = Bounds["vocabulary"];

const NAMED = Object.fromEntries(Object.entries(BUILT_INS).map(([id, { fields }]) => [id, jsonOf(fields)])) as Record<BuiltIn, FieldsJson>;
const STORED: Record<Recorded, FieldsJson> = { ...NAMED, ...ONLY_BY_KEY };
const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

/** Follows names down to what is stored. Every name that means nothing is refused here, with the one that was probably meant. */
export function resolve(vocabulary: Vocabulary, { from, where }: SelectionJson, at: string, through: readonly string[] = []): Source {
  const place = at ? `${at}.` : "";
  const source = named(vocabulary, from, `${place}from`, through);
  return where?.length ? { ...source, scopes: [...source.scopes, { fields: source.fields, where, at: `${place}where` }] } : source;
}

const marked = (fields: FieldsJson): ReadonlySet<string> => new Set(Object.values(fields).flatMap((field) => ("personal" in field && field.personal ? [field.attribute] : [])));
const marking = (fields: FieldsJson, personal: ReadonlySet<string>): FieldsJson => Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.kind !== "secret" && personal.has(field.attribute) ? { ...field, personal: true } : field]));

/** What the contexts of an app are on. An event has those it names, and nothing more. */
const AROUND = /^(?:all:(?:requests|jobs|pages|clicks)$|job:|route:|page:|click:)/;
/** The key of the one job, route or event that a name of V1 stood for. Undefined: it was more than one, or something else. */
export function recordedFrom({ signals }: Pick<ManifestJson, "signals">, name: string): string | undefined {
  const conditions: Record<string, unknown> = {};
  let at = name;
  for (let deep = 0; Object.hasOwn(signals, at) && deep < 20; deep++) { const { from, where = [] } = signals[at]!; Object.assign(conditions, ...where); at = from; }
  const { kind, route, method, routeName, event } = conditions;
  if (at === "tasks" && typeof kind === "string") return `job:${kind}`;
  if (at === "requests") return typeof routeName === "string" ? `route:${routeName}` : typeof route === "string" ? `route:${typeof method === "string" ? `${method} ` : ""}${route}` : undefined;
  return at === "logs" && typeof event === "string" ? `event:${event}` : undefined;
}
/** Whether anything here has this name. */
export const isKnown = ({ signals, flows, journeys = {}, old }: Vocabulary, from: string) => [NAMED, signals, flows, journeys, old?.signals ?? {}, old?.flows ?? {}].some((names) => Object.hasOwn(names, from)) || recordedAs(from) !== undefined;

/** What one name stands for. */
export function named(vocabulary: Vocabulary, from: string, at: string, through: readonly string[] = []): Source {
  // What only a key names is only reached from one: nobody asks of "clicks".
  const builtIn = own(NAMED, from) ?? (recordedAs(through.at(-1) ?? "")?.from === from ? own(STORED, from) : undefined);
  if (builtIn) return { is: "events", store: from as Recorded, fields: builtIn, declared: new Set(), personal: marked(builtIn), scopes: [] };
  if (through.includes(from)) return refuse(at, `"${from}" is defined from itself: ${[...through, from].join(", from ")}.`);
  const { old } = vocabulary;
  // A name of V1 means what it meant, after all that is defined today.
  const signal = own(vocabulary.signals, from) ?? (own(vocabulary.flows, from) ? undefined : (recordedAs(from) ?? (own(vocabulary.journeys ?? {}, from) ? undefined : old && own(old.signals, from))));
  if (signal) {
    const around = AROUND.test(from) ? vocabulary.around : undefined;
    const parent = eventsOnly(resolve(vocabulary, signal, `signals/${from}`, [...through, from]), `signals/${from}.from`);
    const personal = parent.personal.union(marked(signal.fields)).union(marked(around ?? {}));
    return { ...parent, fields: marking({ ...around, ...parent.fields, ...signal.fields }, personal), personal, declared: parent.declared.union(new Set(Object.keys(signal.fields))), counts: signal.counts === undefined ? parent.counts : signal.counts };
  }
  const journey = own(vocabulary.journeys ?? {}, from);
  if (journey) return journeyOf(vocabulary, from, journey);
  const flow = own(vocabulary.flows, from) ?? (old && own(old.flows, from));
  if (flow) return flowOf(vocabulary, from, flow);
  return refuse(at, `There is no "${from}" here.`, suggest(from, [...Object.keys(vocabulary.journeys ?? {}), ...Object.keys(NAMED), ...ALL_KEYS, ...Object.keys(vocabulary.signals), ...Object.keys(vocabulary.flows)]));
}

function flowOf(vocabulary: Vocabulary, id: string, { by, start, steps }: FlowJson): Flow {
  const at = `flows/${id}`;
  const signal = (selection: SelectionJson, place: string) => eventsOnly(resolve(vocabulary, selection, place), place);
  const first = signal(start, `${at}.start`);
  const key = lookup(first.fields, by, `${at}.by`);
  if (key.kind !== "id") refuse(`${at}.by`, `"${by}" is a ${key.kind}. A flow follows an id.`);
  return {
    is: "flow",
    by,
    start: first,
    steps: steps.map((step, i) => ({ ...step, on: signal(step.on, `${at}.steps[${i}].on`), at: `${at}.steps[${i}]` })),
    fields: {
      ...first.fields,
      state: { kind: "choice", attribute: "state", values: ["running", "stuck", "failed", "done"] },
      step: { kind: "choice", attribute: "step", values: steps.map(({ name }) => name) },
      waited: { kind: "duration", attribute: "waited" },
      took: { kind: "duration", attribute: "took" },
      why: { kind: "text", attribute: "why" },
    },
    scopes: [],
  };
}

const CARRIED: FieldsJson = { service: { kind: "text", attribute: "service.name" }, release: { kind: "text", attribute: "service.version" } };
function journeyOf(vocabulary: Vocabulary, key: string, journey: Journey["journey"]): Journey {
  const place = key.replace(/^flow:/, "flows/");
  const many = typeof journey.follow === "string";
  if (journey.ends && many) return refuse(`${place}.ends`, "Visits are counted at each step they reach, and nothing ends them.", "Leave out `ends`, or follow an entity.");
  const happening = (json: JourneyStep["json"], n: number, at: string): JourneyStep => {
    const { on: { key: from, only }, where } = json;
    if (from === "all:visits") return refuse(`${at}.on`, "A visit is what goes through the steps, and is none of them.", "Name a page, a click, an event or a route.");
    if (/^(?:flow|gauge|counter|histogram|address):/.test(from)) return refuse(`${at}.on`, `A ${from.slice(0, from.indexOf(":"))} is not something that happens to one of them.`, "Name an event, a job, a route, a page, a click or a call.");
    const narrowed = [only, where].filter((each) => each !== undefined);
    return { on: eventsOnly(resolve(vocabulary, { from, ...(narrowed.length && { where: narrowed }) }, `${at}.on`), `${at}.on`), json, n };
  };
  const steps = [
    ...journey.steps.flatMap((step, i) => eachWay(step).map((way, w) => happening({ ...step, ...way }, i + 1, `${place}.steps[${i}]${w ? `.or[${w - 1}]` : ""}`))),
    ...(journey.ends ?? []).map(({ as, ...end }, i) => happening({ ...end, name: as, ends: true }, journey.steps.length + i + 1, `${place}.ends[${i}]`)),
  ];
  const names = journey.steps.map(({ name }) => name);
  const came: FieldsJson = Object.fromEntries(names.map((name) => [`at.${name}`, { kind: "time" as const, attribute: `at.${name}` }]));
  return {
    is: "journey", journey, steps, scopes: [],
    fields: many
      ? { reached: { kind: "choice", attribute: "reached", values: names }, duration: { kind: "duration", attribute: "took" }, ...(journey.follow === "visit" && { next: { kind: "text" as const, attribute: "next" }, why: { kind: "text" as const, attribute: "why" }, ...VISIT_FACTS }), ...CARRIED, ...came }
      : { id: { kind: "id", attribute: "flow.id", ...(steps.some(({ json: { id = [] } }) => id.some((part) => typeof part !== "string" && kindOfField(part.ref))) && { personal: true }) }, step: { kind: "choice", attribute: "step", values: names }, state: { kind: "choice", attribute: "state", values: ["running", "stuck", "failed", "done", ...(journey.ends ? ["ended"] : [])] }, transition: { kind: "choice", attribute: "transition", values: ["stuck"] }, waited: { kind: "duration", attribute: "waited" }, duration: { kind: "duration", attribute: "took" }, why: { kind: "text", attribute: "why" }, ...CARRIED, ...came, ...(journey.ends && { "began.again": { kind: "text" as const, attribute: "began.again" } }) },
  };
}

const eventsOnly = (source: Source, at: string): Events => (source.is === "events" ? source : refuse(at, "A flow cannot be used here.", "Name an event, a job, a route, or something else that Vigie records."));

export type Field = Exclude<FieldJson, { kind: "secret" }>;
export function lookup(fields: FieldsJson, name: string, at: string): Field {
  const field = own(fields, name);
  if (!field) return refuse(at, `There is no field "${name}" here.`, suggest(name, Object.keys(fields)));
  return field.kind === "secret" ? refuse(at, `"${name}" is secret: it was dropped when it arrived.`) : field;
}
/** The names a question may use. */
export const visible = (fields: FieldsJson) => Object.keys(fields).filter((name) => fields[name]!.kind !== "secret");
