import { type Answer, type AskJson, type BlockJson, type FactJson, type FieldsJson, type GivenJson, type ManifestJson, type PanelJson, type QueryJson, type ScreenName } from "../../sdk/json/index.ts";
import { can } from "../access/can.ts";
import { type AboutSomeone, identity, peopleNow } from "../access/personal.ts";
import { nowReading } from "../access/reading.ts";
import { type Actor, HttpError } from "../api/http.ts";
import { readEvent } from "../api/logs.ts";
import { answer } from "../query/index.ts";
import { fill } from "../query/fill.ts";
import { saysOf } from "../lib/line-says.ts";
import { otherOf } from "../lib/two.ts";
import { resolve } from "../query/vocabulary.ts";
import { vocabularyOf } from "./flow-lines.ts";
import { blocksAt, Reader, wayOf } from "./looks.ts";
import { type Moment, valuesOn } from "./one.ts";
import { withShipped } from "./shipped.ts";
import { among, factsOf, type Known, HIDDEN, meaningOf, sentence, type Shown, type ShownFact } from "./shown.ts";
import { definitionsOf } from "./store.ts";
import { type Understood } from "./understood.ts";
import { isAsked, thing } from "./things.ts";

/** The thing a screen is about: a run and its job, a request and its route, an issue and its error, an entity by its name. */
export type Subject = { screen: ScreenName | "dashboard"; id?: string; name?: string };
/** Where a block is in the manifest: `["jobs", "SendInvoice", "show", 0, "row", 1]`. */
export type At = readonly (string | number)[];

const NAMED: Partial<Record<Subject["screen"], "jobs" | "routes" | "errors" | "entities" | "dashboards">> = { dashboard: "dashboards", run: "jobs", request: "routes", issue: "errors", entity: "entities" };

type Placed = { at: At; blocks: readonly BlockJson[] };
/** The blocks of a screen, and where they are written. None: nobody changed it. Several definitions may draw one log, and the `rest` of each starts from the next, as on every screen it ends on what was decided for all of them. */
export function layoutsOf(manifest: Understood, { screen, name }: Subject): Placed[] {
  const kind = NAMED[screen];
  const own = kind && name !== undefined && Object.hasOwn(manifest[kind], name) ? manifest[kind][name]!.show : undefined;
  return [
    ...(screen === "log" ? (name?.split("\n") ?? []).flatMap((place) => blocksAt(manifest, place) ?? []) : own ? [{ at: [kind!, name!, "show"], blocks: own }] : []),
    ...(screen !== "dashboard" && Object.hasOwn(manifest.screens, screen) ? [{ at: ["screens", screen], blocks: manifest.screens[screen]! }] : []),
  ];
}

/** What a block shows once it is known what the screen is about. By where the block is, as JSON. */
export type Filled =
  | { facts: ShownFact[] }
  | { link: string; to: string | null }
  /** `asks`: the app has it, so the block asks for it by itself. `problem`: why the app did not say. */
  | { entity: string; id: string | null; name: string | null; facts: ShownFact[]; link: string | null; hidden?: true; asks?: true; problem?: string }
  | { action: string; with: Record<string, unknown>; missing: string[] }
  | { props: Record<string, unknown> };

const at = (place: At) => JSON.stringify(place);

/**
 * Every value the blocks of one screen need. Questions are not asked here: each block asks its own. So does one that needs
 * the app, which may be slow or away: `only` is the place of the one that asks.
 */
export async function filled(project: string, subject: Subject, { env, from, to }: Moment, by: Actor, only?: At): Promise<Record<string, Filled>> {
  // Only these three: what is asked for may come with the id of the screen, and the block has its own.
  const moment = { env, from, to };
  const { manifest } = definitionsOf(project);
  const layouts = layoutsOf(manifest, subject);
  if (!layouts.length) return {};
  const log = subject.screen === "log" && subject.id ? await logOn(manifest, subject.id) : undefined;
  const known = log?.known ?? (await knownOn(project, subject, moment, by));
  const { entities } = manifest;
  const found: Record<string, Filled> = {};
  const asking = only && at(only);
  const visit = async (block: BlockJson, place: At): Promise<void> => {
    if ("row" in block) return each(block.row, [...place, "row"]);
    if ("group" in block) return each(block.items, [...place, "items"]);
    if (asking && at(place) !== asking) return;
    if ("facts" in block) return void (found[at(place)] = { facts: log ? Object.entries(block.facts).map(([label, fact]) => ({ label, value: log.said(fact) })) : factsOf(block.facts, known, entities) });
    if ("link" in block) {
      const to = sentence(block.to, known);
      return void (found[at(place)] = { link: block.link, to: to && isAddress(to) ? to : null });
    }
    if ("entity" in block && block.id) {
      const id = sentence(block.id, known);
      if (!id) return void (found[at(place)] = { entity: block.entity, id: null, name: null, facts: [], link: null, ...(block.id.some((part) => typeof part !== "string" && known(part.ref) === HIDDEN) && { hidden: true as const }) });
      if (!asking && isAsked(project, block.entity, env)) return void (found[at(place)] = { entity: block.entity, id, name: null, facts: [], link: null, asks: true });
      const one = await thing({ project, entity: block.entity, id, by, ...moment }).then(({ thing }) => thing, (error: unknown) => { if (!(error instanceof HttpError)) throw error; return null; });
      return void (found[at(place)] = { entity: block.entity, id, name: one?.name ?? id, facts: one?.facts ?? [], link: one?.link ?? null, ...(one?.problem && { problem: one.problem }) });
    }
    if ("action" in block) {
      const given = Object.fromEntries(Object.entries(block.with ?? {}).map(([name, value]) => [name, valueOf(value, known)]));
      return void (found[at(place)] = { action: block.action, with: given, missing: Object.keys(given).filter((name) => given[name] === undefined || given[name] === null) });
    }
    if ("component" in block) return void (found[at(place)] = { props: Object.fromEntries(Object.entries(block.props).flatMap(([name, value]) => ("ask" in value ? [] : [[name, valueOf(value, known)]]))) });
  };
  const each = async (blocks: readonly BlockJson[], place: At) => void (await Promise.all(blocks.map((block, i) => visit(block, [...place, i]))));
  await Promise.all(layouts.map((layout) => each(layout.blocks, layout.at)));
  return found;
}

const isAddress = (text: string) => /^(https?:\/\/|\/(?!\/)|mailto:)/.test(text);
const valueOf = (given: GivenJson, known: Known): unknown => {
  if ("value" in given) return given.value;
  if (!("ref" in given)) return undefined;
  const value = known(given.ref);
  return value === HIDDEN ? undefined : value;
};

/** A log says its values by what its definitions say of them, and gives them to a component as they are. */
async function logOn(manifest: Understood, id: string): Promise<{ known: Known; said: (fact: FactJson) => string | null }> {
  const event = await readEvent(id);
  const read = new Reader(manifest, event.environment).of(event.attrs, { ...event, message: saysOf(event), host: event.instance });
  return { known: (name) => read.real(name, event.kinds), said: (fact) => read.sentence(wayOf(fact))?.says ?? null };
}
async function knownOn(project: string, { screen, id, name }: Subject, moment: Moment, by: Actor): Promise<Known> {
  if (!id || screen === "dashboard") return () => undefined;
  if (screen === "log") return (await logOn(definitionsOf(project).manifest, id)).known;
  if (screen === "entity") return (await thing({ project, entity: name!, id, by, ...moment })).known;
  return among(await valuesOn(screen, id, moment));
}

// ── Questions ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** An answer, and what its numbers mean, so the page can write them. */
export type Told = Answer & { means: Pick<Shown, "kind" | "unit" | "currency">; fields: Record<string, Pick<Shown, "kind" | "unit" | "currency">> };

export const boundsOf = (project: string, { env, from, to, since }: Moment, by: Actor) => ({
  vocabulary: vocabularyOf(project),
  environment: env,
  time: { from, to, now: Date.now(), ...(since && { since }) },
  reads: nowReading(),
  // SQL written in a definition was allowed by whoever applied it, for those who may see who people are. What is read now
  // decides, and not only the right: a copy to share shows less than whoever makes it sees.
  sees: can(by.access, "personal-data:read", { project, environment: env }) ? peopleNow(env) : ({ people: (id: string, about: AboutSomeone = "person") => identity(about, id, env), sql: false } as const),
});

/** Asks what one block shows. The question comes from the definitions, never from the page. */
export async function askAt(project: string, place: At, subject: Subject | undefined, moment: Moment, by: Actor): Promise<Told> {
  const manifest = await withShipped(project, definitionsOf(project).manifest);
  const asked = questionAt(manifest, place);
  const known = subject?.id ? await knownOn(project, subject, moment, by) : undefined;
  let question: QueryJson;
  try {
    question = known ? fill(asked, (name) => { const value = known(name); return value === HIDDEN ? undefined : value; }) : asked;
  } catch {
    return { state: "no data", because: "not recorded", cost: { sql: "", ms: 0, rowsRead: 0 }, means: {}, fields: {} };
  }
  return { ...(await answer(question, { ...boundsOf(project, moment, by), vocabulary: manifest })), ...meanings(manifest, question) };
}

/** Follows a place down to its question. Only what a person wrote is reachable, by its own keys. */
function questionAt(manifest: ManifestJson, place: At): QueryJson {
  let here: unknown = manifest;
  for (const key of place) here = typeof here === "object" && here !== null && Object.hasOwn(here, key) ? (here as Record<string | number, unknown>)[key] : undefined;
  if (typeof here !== "object" || here === null) throw new HttpError(404, "This block changed. Load the page again.");
  if ("ask" in here) return (here as PanelJson).ask;
  if ("events" in here) {
    const events = here.events as Extract<BlockJson, { events: unknown }>["events"];
    const { fields } = resolve(manifest, events, "");
    // What the signal declares says more than what every event has.
    const own = Object.hasOwn(manifest.signals, events.from) ? Object.keys(manifest.signals[events.from]!.fields) : [];
    return { ...events, rows: [...new Set([...own, ...Object.keys(fields)])].filter((name) => fields[name]!.kind !== "secret").slice(0, 5), limit: 50 };
  }
  throw new HttpError(404, "This block asks nothing.");
}

/** Seconds a request are seconds. Euros of euros, or seconds of seconds, are a plain number, and so is what has no name for its unit. */
function ofTwo(manifest: Pick<ManifestJson, "signals" | "flows">, { dividedBy, percent, minus: _, ...ask }: AskJson): Told["means"] {
  if (percent) return { kind: "number", unit: "%" };
  const { means } = meanings(manifest, ask);
  if (!dividedBy) return means;
  const by = meanings(manifest, dividedBy).means;
  return (!by.kind || by.kind === "number") && !by.unit && (means.kind === "money" || means.kind === "duration" || means.unit === "ms") ? means : { kind: "number" };
}
/** What the numbers of an answer mean, so that they can be written. */
export function meanings(manifest: Pick<ManifestJson, "signals" | "flows">, question: QueryJson): Pick<Told, "means" | "fields"> {
  if ("$sql" in question) return { means: {}, fields: {} };
  let fields: FieldsJson;
  try {
    fields = resolve(manifest, { from: question.from }, "").fields;
  } catch {
    return { means: {}, fields: {} };
  }
  if ("measure" in question && otherOf(question)) return { means: ofTwo(manifest, question), fields: Object.fromEntries((question.by ?? []).map((name) => { const field = fields[name]; return [name, field && field.kind !== "secret" ? meaningOf(field) : {}]; })) };
  const meaning = (name: string) => { const field = fields[name]; return field && field.kind !== "secret" ? meaningOf(field) : {}; };
  if ("rows" in question) return { means: {}, fields: Object.fromEntries(question.rows.map((name) => [name, meaning(name)])) };
  const { measure } = question;
  const [how, what] = typeof measure === "string" ? ["count", ""] : Object.entries(measure)[0]!;
  const means = how === "share" ? { kind: "number" as const, unit: "%" } : how === "count" || how === "uniq" ? { kind: "number" as const } : meaning(what as string);
  return { means, fields: Object.fromEntries((question.by ?? []).map((name) => [name, meaning(name)])) };
}
