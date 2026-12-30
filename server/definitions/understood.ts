import { type AppFlowJson, type AppJson, type AppStepJson, type BlockJson, type EntityJson, type FactJson, type FieldJson, type FieldsJson, type FlowJson, type IdJson, type KnownJson, type ManifestJson, type MeaningJson, type MeaningsJson, type ScheduleJson, type SignalJson, type ToldJson } from "../../sdk/json/index.ts";
import { checksOf, LASTS, recordedAs } from "../query/keys.ts";

/** Steps that follow one another. By the key of the metric: "flow:order". */
export type Journey = Pick<AppFlowJson, "label" | "follow" | "within" | "steps" | "ends"> & { /** As 2.3 read it: a run that waited, or that will be tried again, had done its step. Only to say what changes. */ before?: true; /** The name its steps are kept under in `flow_lines`, once all of them are. */ kept?: string; /** The days whose visits are in `flow_days`, each with how far it went. */ closed?: { from: number; to: number }; /** How many lines it has in `flow_lines`: by environment, then by day since 1970. */ lines?: Readonly<Record<string, Readonly<Record<string, number>>>>; /** How far that is: "12 of 30 days". */ filling?: string; /** The names that the entity it follows has its id under. */ ids?: readonly IdJson[] };
/** What names mean to the engine, once all that an app says of itself was understood. */
export type Understood = ManifestJson & {
  /** What the contexts of the app add to everything Vigie records of it. */
  around: FieldsJson;
  journeys: Readonly<Record<string, Journey>>;
  /** By their id in the app. What they watch is a question like any other: `askOf` in `watching.ts`. */
  alerts: AppJson["alerts"];
  /** How a log is shown when it carries a field, in the order they were written, and how an event of the app is, by its name. */
  logs: Readonly<Record<string, LogLook>>;
  events: Readonly<Record<string, LogLook>>;
  /** What the fields of a job, of a route and of every line are, by the name of each. */
  meant: { jobs: Readonly<Record<string, MeaningsJson>>; routes: Readonly<Record<string, MeaningsJson>>; around: MeaningsJson };
  /** What the definitions of V1 named, and these do not. A chart or an alert that names one goes on; no list offers it. */
  old?: Old;
};
export type LogLook = Pick<KnownJson, "says" | "columns" | "show"> & { fields?: MeaningsJson };
/** `until`: when definitions of today took their place. */
export type Old = Pick<ManifestJson, "signals" | "flows"> & { until: number };

export const NOTHING: ManifestJson = { format: 1, signals: {}, flows: {}, entities: {}, probes: {}, dashboards: {}, monitors: {}, schedules: {}, actions: {}, jobs: {}, routes: {}, errors: {}, screens: {}, components: {} };
export const NO_APP: AppJson = { format: 1, events: {}, around: {}, logs: {}, jobs: {}, routes: {}, errors: {}, entities: {}, actions: {}, alerts: {}, flows: {}, screens: {}, components: {}, comments: {} };

// ── Fields ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const AMOUNTS = new Set<MeaningJson["kind"]>(["money", "ms", "bytes", "percent", "count", "measure"]);
export const isAmount = ({ kind }: MeaningJson) => AMOUNTS.has(kind);

/** One field as the engine reads it. `at`: the attributes that may hold it, the first that was sent. */
function fieldOf(meaning: MeaningJson, [attribute, ...others]: readonly [string, ...string[]]): FieldJson {
  const { kind = "text", unit, values, personal, was, label } = meaning;
  const or = [...(was ? [was] : []), ...others];
  const kept = { attribute, ...(or.length && { or }), ...(personal && { personal }), ...(label && { title: label }) };
  switch (kind) {
    case "choice": {
      const known = values?.filter((value) => value !== null).map(String) ?? [];
      return known.length ? { kind: "choice", ...kept, values: known } : { kind: "text", ...kept };
    }
    case "flag": return { kind: "flag", ...kept };
    case "money": return { kind: "money", ...kept, currency: unit ?? String(values?.[0] ?? ""), ...(values && values.length > 1 && { currencies: values.map(String) }) };
    case "ms": return { kind: "duration", ...kept };
    case "bytes": return { kind: "number", ...kept, unit: "By" };
    case "count": return { kind: "number", ...kept, ...(unit && { unit }) };
    case "percent": return { kind: "reading", ...kept, unit: "%" };
    case "measure": return { kind: "reading", ...kept, ...(unit && { unit }) };
    default: return { kind: "text", ...kept };
  }
}
/** `inside`: where else a field of this name may be, such as what a job was given. */
export const fieldsOf = (meanings: MeaningsJson, inside: readonly string[] = []): FieldsJson =>
  Object.fromEntries(Object.entries(meanings).flatMap(([name, meaning]): [string, FieldJson][] => {
    const field = fieldOf(meaning, [name, ...inside.map((of) => `${of}.${name}`)]);
    return [[name, field], ...(field.kind === "money" && field.currencies ? [[`${name}.currency`, { kind: "choice", attribute: `${name}.currency`, values: field.currencies }] as [string, FieldJson]] : [])];
  }));

/** What a metric was sent as: each of its amounts is one of its own, and the words are on all of them. */
const VALUE: Partial<Record<NonNullable<MeaningJson["kind"]>, string>> = { ms: "vigie.metric.ms", percent: "vigie.metric.percent" };
function metricOf({ is, id, fields }: ToldJson): SignalJson {
  const all = Object.entries(fields);
  const amounts = all.filter(([, meaning]) => isAmount(meaning));
  const words = fieldsOf(Object.fromEntries(all.filter(([, meaning]) => !isAmount(meaning))));
  const recorded = recordedAs(`${is}:${id}`)!;
  if (!amounts.length) return { ...recorded, fields: { ...recorded.fields, ...words } };
  const named = amounts.map(([name, { personal: _, was: __, ...meaning }]): [string, FieldJson] => [name, fieldOf(meaning, [`${VALUE[meaning.kind!] ?? "metric.value"}@${id}.${name}`])]);
  return { from: "metrics", where: [{ name: amounts.map(([name]) => `${id}.${name}`) }], fields: { ...Object.fromEntries(named), ...words }, counts: is === "counter" ? amounts[0]![0] : is === "gauge" ? null : undefined };
}

/** What was told of one event, span or metric, as the engine asks for it. */
export function signalOf(told: ToldJson): SignalJson {
  const { is, id, fields } = told;
  if (is !== "event" && is !== "span") return metricOf(told);
  return { ...recordedAs(`${is}:${id}`)!, fields: { ...(is === "span" && LASTS), ...fieldsOf(fields) } };
}

// ── Addresses ────────────────────────────────────────────────────────────────────────────────────────────────────────

type Alerts = AppJson["alerts"];
/** An alert on an address that says nothing more: it tells when that does not answer as it should. */
export const isDown = ({ on: { key }, measure, when }: Alerts[string]) => key.startsWith("address:") && measure === "count" && "above" in when && when.above === 1 && !when.than;
/** Each address once, however many alerts are on it. Its checks have the name of the one that tells when it is down, or of the first. */
export function addressesIn(alerts: Alerts) {
  const found = new Map<string, { id: string; url: string; check: Alerts[string]["on"]["check"]; label?: string }>();
  for (const [id, alert] of Object.entries(alerts).toSorted(([, a], [, b]) => Number(isDown(b)) - Number(isDown(a)))) {
    const { key, check } = alert.on;
    if (key.startsWith("address:") && !found.has(key)) found.set(key, { id, url: key.slice("address:".length), check, label: alert.label });
  }
  return found;
}

// ── An app ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const map = <A, B>(all: Readonly<Record<string, A>>, as: (one: A, name: string) => B) => Object.fromEntries(Object.entries(all).map(([name, one]) => [name, as(one, name)]));
const said = <T extends object>(parts: T): T => Object.fromEntries(Object.entries(parts).filter(([, value]) => value !== undefined)) as T;

type Looks = { title?: KnownJson["says"]; columns?: KnownJson["columns"]; actions?: readonly BlockJson[]; show?: readonly BlockJson[] };
/** Buttons and nothing else of the page: they come first, then all that Vigie shows there. */
const shows = ({ actions, show }: Looks) => show ?? (actions?.length ? [{ row: actions }, { rest: [] }] : undefined);
/** A column that shows a field the app described is written as that: an amount in its currency, a time in its unit. */
const described = (columns: KnownJson["columns"], fields: MeaningsJson = {}) => columns && map(columns, (fact) => ("ref" in fact && Object.hasOwn(fields, fact.ref) ? (fieldOf(fields[fact.ref]!, [fact.ref]) as FactJson) : fact));
const known = ({ title, columns, actions, show, fields, ...one }: Looks & { fields?: MeaningsJson } & Pick<KnownJson, "owner" | "notify" | "problem" | "within" | "why" | "fix">): KnownJson =>
  said({ owner: one.owner, notify: one.notify, problem: one.problem, within: one.within, why: one.why, fix: one.fix, says: title, columns: described(columns, fields), show: shows({ actions, show }) });

/** Its columns name where a value is, and its fields say what it means: a log is read by `looks.ts`, which has both. */
const look = ({ title, columns, actions, show, fields }: Looks & { fields?: MeaningsJson }): LogLook => said({ says: title, columns, show: shows({ actions, show }), fields });
const inside = (all: Readonly<Record<string, { fields?: MeaningsJson }>>) => Object.fromEntries(Object.entries(all).flatMap(([name, { fields }]) => (fields ? [[name, fields]] : [])));

const entity = ({ label, title, columns, ids, fields, link, load, ...looks }: AppJson["entities"][string]): EntityJson => {
  const personal = Object.entries(fields ?? {}).filter(([, meaning]) => meaning.personal).map(([name]) => name);
  return said({ ids, title: label, name: title, facts: described(columns, fields), personal: personal.length ? personal : undefined, link, load, show: shows(looks) });
};
/** One more turn, or ten minutes after the time. */
const scheduled = (name: string, clock: ScheduleJson["clock"], { label, notify }: AppJson["jobs"][string]): ScheduleJson => said({ runs: { from: "tasks", where: [{ kind: name }] }, clock, late: "every" in clock ? clock.every : "10m", title: label, notify });

const flow = ({ label, follow, within, steps, ends }: AppFlowJson, entities: AppJson["entities"]): Journey => said({ label, follow, within, steps, ends, ids: typeof follow === "object" ? entities[follow.entity]?.ids : undefined });
/**
 * One made of jobs, all of the same entity, is followed run by run: a page then says who holds each step, and not only that it
 * waits. Undefined for any other, which is followed by what happened.
 */
function followedByRun({ label, follow, steps, ends }: AppFlowJson): FlowJson | undefined {
  if (typeof follow !== "object" || ends || !steps.every(({ on: { key, only }, where, id, or }) => key.startsWith("job:") && !only && !where && !id && !or)) return undefined;
  const [first, ...rest] = steps;
  const on = ({ on: { key } }: AppStepJson) => ({ from: "tasks", where: [{ kind: key.slice("job:".length) }] });
  return said({
    title: label, by: "key", start: on(first!), jobs: { entity: follow.entity, first: said({ name: first!.name, title: first!.label, within: first!.within }) },
    steps: rest.map((step) => said({ name: step.name, title: step.label, on: on(step), within: step.within, optional: step.optional, beside: step.beside })),
  });
}

/** Which values are bad is applied with the rest of the look, and no process says it. */
const withBad = (fields: MeaningsJson, applied: MeaningsJson = {}): MeaningsJson => map(fields, (meaning, name) => (Object.hasOwn(applied, name) && applied[name]!.bad !== undefined ? { ...meaning, bad: applied[name]!.bad } : meaning));

/**
 * What an app says, turned into what the server works with. `told` is what its processes said when they started: it is what
 * they really send, so it wins over what was applied, which may be of another day.
 */
export function understood(app: AppJson, told: readonly ToldJson[] = [], around: MeaningsJson = {}): Understood {
  const events = new Map([...Object.values(app.events), ...told.map((one) => ({ ...one, fields: withBad(one.fields, app.events[one.id]?.fields) }))].map((one) => [`${one.is}:${one.id}`, one]));
  const everywhere = withBad({ ...app.around, ...around }, app.around);
  const ofJobs = Object.entries(app.jobs).filter(([, { fields }]) => fields).map(([name, { fields }]): [string, SignalJson] => { const recorded = recordedAs(`job:${name}`)!; return [`job:${name}`, { ...recorded, fields: { ...recorded.fields, ...fieldsOf(fields!, ["task.payload"]) } }]; });
  const ofRoutes = Object.entries(app.routes).filter(([, { fields }]) => fields).map(([name, { fields }]): [string, SignalJson] => [`route:${name}`, { ...recordedAs(`route:${name}`)!, fields: fieldsOf(fields!, ["route.params", "route.body"]) }]);
  const addresses = addressesIn(app.alerts);
  return {
    ...NOTHING,
    signals: Object.fromEntries([...[...addresses.values()].map(({ id, url }): [string, SignalJson] => [`address:${url}`, checksOf(id)]), ...[...events].map(([key, one]): [string, SignalJson] => [key, signalOf(one)]), ...ofJobs, ...ofRoutes]),
    around: fieldsOf(everywhere),
    journeys: Object.fromEntries(Object.entries(app.flows).map(([id, one]) => [`flow:${id}`, flow(one, app.entities)])),
    flows: Object.fromEntries(Object.entries(app.flows).flatMap(([id, one]) => { const jobs = followedByRun(one); return jobs ? [[id, jobs]] : []; })),
    alerts: app.alerts,
    logs: map(app.logs ?? {}, look),
    events: Object.fromEntries([...events.values()].filter(({ is }) => is === "event" || is === "span").map((one) => [one.id, look({ ...app.events[one.id], ...one })])),
    meant: { jobs: inside(app.jobs), routes: inside(app.routes), around: everywhere },
    entities: map(app.entities, entity),
    schedules: Object.fromEntries(Object.entries(app.jobs).flatMap(([name, job]) => (job.clock ? [[name, scheduled(name, job.clock, job)]] : []))),
    actions: map(app.actions, ({ does, needs, confirm, label, input, optional }) => said({ does, needs, confirm, title: label, ask: input && fieldsOf(input), optional })),
    jobs: map(app.jobs, known),
    routes: map(app.routes, known),
    errors: map(app.errors, known),
    probes: Object.fromEntries([...addresses.values()].map(({ id, url, check: { every, ...expect } = { every: "1m" as const }, label }) => [id, said({ url, every, title: label, expect: Object.keys(expect).length ? expect : undefined })])),
    screens: app.screens,
    components: app.components,
    ...(app.project && { project: app.project }),
  };
}

const SECTION = { event: "events", span: "events", gauge: "events", counter: "events", histogram: "events", job: "jobs", route: "routes", flow: "flows" } as const;
/** Where the reader finds it: what is wrong with the key "job:SendInvoice" is at "jobs/SendInvoice". */
export const placed = (at: string) => at.replace(/^signals\/(\w+):/, (whole, is: string) => (is in SECTION ? `${SECTION[is as keyof typeof SECTION]}/` : whole)).replace(/^flows\/flow:/, "flows/");
