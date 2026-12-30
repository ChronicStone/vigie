import { DEFAULT_PROJECT } from "../access/store.ts";
import { config } from "../config.ts";
import { act, offered } from "../definitions/act.ts";
import { flowNow } from "../definitions/flows.ts";
import { type At, askAt, filled, type Subject } from "../definitions/show.ts";
import { followed, stepNames } from "../definitions/followed.ts";
import { type Moment, seenLately, type Told } from "../definitions/one.ts";
import { withShipped } from "../definitions/shipped.ts";
import { definitionsOf, EDITING } from "../definitions/store.ts";
import { briefsOf, kindsOf, kindsSeen, entityOf, thing } from "../definitions/things.ts";
import { waysOf } from "../definitions/ways.ts";
import { heldOf, unfinished, type Unfinished } from "../definitions/unfinished.ts";
import { milliseconds } from "../query/time.ts";
import { type Actor } from "./http.ts";
import { projectHere } from "./place.ts";
import { stepsOf } from "./process-board.ts";

const here = () => projectHere() ?? DEFAULT_PROJECT;

/**
 * What the project's definitions change on screen, read once: which blocks, in which order, which attributes are ids of
 * things with a page, and the buttons. No value of anybody is in it.
 */
export async function layouts(actor: Actor) {
  const project = here();
  const { version, note, at, manifest: own } = definitionsOf(project);
  const manifest = await withShipped(project, own);
  const shows = (known: Readonly<Record<string, { show?: unknown }>>) => Object.fromEntries(Object.entries(known).flatMap(([name, { show }]) => (show ? [[name, show]] : [])));
  const known = (all: typeof manifest.jobs) => Object.fromEntries(Object.entries(all).flatMap(([name, { owner, within }]) => (owner || within ? [[name, { owner, within: within && milliseconds(within) }]] : [])));
  return {
    version,
    /** Someone saves a file and looks at the page: it asks again at once. */
    editing: note === EDITING && Date.now() - at < 10 * 60_000,
    /** The Vigie of whoever writes the definitions: their first save is not waited for either. */
    isHere: config.mode === "local",
    /** As text: blocks hold questions, and those have no end that a server function could describe. */
    json: JSON.stringify({
      screens: manifest.screens,
      jobs: shows(manifest.jobs),
      routes: shows(manifest.routes),
      errors: shows(manifest.errors),
      logs: shows(own.logs),
      events: shows(own.events),
      known: { jobs: known(manifest.jobs), routes: known(manifest.routes), errors: known(manifest.errors) },
      entities: Object.fromEntries(Object.entries(manifest.entities).map(([name, { title, ids, show, load, facts }]) => [name, { title, ids, show, load: Boolean(load), flows: waysOf(manifest, name, "").map(({ process }) => process), facts: Object.entries(facts ?? {}).map(([label, fact]) => { const kind = "kind" in fact ? fact.kind : kindsSeen(project, name)[label]; return { label, ...(kind && { kind }) }; }) }])),
      /** How many steps each flow has, so that the page of one waits with as many. */
      flows: Object.fromEntries(followed().map((flow) => [flow.id, stepsOf(flow).length])),
      dashboards: Object.fromEntries(Object.entries(manifest.dashboards).map(([name, { title, group, period, show }]) => [name, { title, group, period, show }])),
      signals: Object.fromEntries(Object.entries(manifest.signals).map(([name, { title }]) => [name, { title }])),
      components: Object.fromEntries(Object.entries(manifest.components).map(([name, { script }]) => [name, Bun.hash(script).toString(36)])),
      actions: offered(manifest, project, actor),
    }),
  };
}

export const fillScreen = async (input: Subject & Moment & { only?: At }, actor: Actor) => ({ json: JSON.stringify(await filled(here(), input, input, actor, input.only)) });
export const askBlock = async (input: { at: At; subject?: Subject } & Moment, actor: Actor) => ({ json: JSON.stringify(await askAt(here(), input.at, input.subject, input, actor)) });
export const flowBlock = (input: { id: string } & Moment, actor: Actor) => flowNow(here(), input.id, input, actor);
export const pressButton = (input: { id: string; env: string; input: Record<string, unknown> }, actor: Actor) => act(here(), input, actor);
export const thingBriefs = (input: { things: { entity: string; id: string }[]; facts?: boolean; env: string }, actor: Actor) => briefsOf(here(), input.things, input.env, actor, input.facts);

// ── The page of a thing ──────────────────────────────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
/** One line of what happened to it. A job that is not over is one too, and `ms` is how long it has been so. */
export type Event = Omit<Told, "values" | "fingerprint" | "outcome"> & { outcome: string; issue: string | null; /** What it said of itself, when it did not work. */ why: string; open?: Unfinished["state"]; late?: true; /** Something had ended it, and with this it began again. */ again?: true };

export async function thingPage(input: { entity: string; id: string } & Moment, actor: Actor) {
  const project = here();
  const now = Date.now();
  // Its story is as long as it lasted, whatever period is on screen.
  const { thing: about, story } = await thing({ project, by: actor, story: true, entity: input.entity, id: input.id, env: input.env, from: Math.min(input.from, now - 30 * DAY), to: now });
  const open = await unfinished(entityOf(project, input.entity), input.id, new Set(story.flatMap(({ task }) => task || [])), input.env);
  const events: Event[] = [
    ...open.map(({ id, kind, state, since, started, worker, traceId, code, late }): Event => ({ t: started || since, id, kind: "task", task: id, trace: traceId, name: "", route: "", job: kind, outcome: "", status: 0, ms: now - (started || since), says: "", issue: null, why: state === "held" ? (worker ? `${worker} stopped` : "nobody took it") : code, open: state, ...(late && { late }) })),
    // That a worker took a job is said by how the job ended, or by the line that says it did not.
    ...story.filter(({ values }) => values.action !== "task.started").map(({ values, fingerprint, ...event }): Event => ({ ...event, t: event.t - event.ms, issue: fingerprint || null, why: values.why ?? values["error.message"] ?? values.reason ?? "" })),
    // Each where it began, as on the road above it: it is written down where it ended.
  ].toSorted((a, b) => b.t - a.t);
  const [worst] = open;
  return { ...about, events, held: worst?.late ? { state: worst.state, worker: worst.worker, for: now - (worst.started || worst.since) } : null, issues: [...new Set(events.flatMap(({ issue }) => issue ?? []))] };
}
export type ThingPage = Awaited<ReturnType<typeof thingPage>>;

/** In "Order 7781" the number is what an id has too. */
const idIn = (typed: string) => typed.trim().split(/\s+/).toSorted((a, b) => Number(/\d/.test(b)) - Number(/\d/.test(a)) || b.length - a.length)[0]!;
const PAGE = 50;
/** The ones that were spoken of in the period, the newest first. One that is looked for is found whenever it was. `page`: so many at a time, from 0; without it the 200 newest. `failed`: only those the red figure of the list counts. */
export async function thingList({ q, page, failed, ...input }: { entity: string; q?: string; page?: number; failed?: boolean } & Moment, by: Actor) {
  const project = here();
  const entity = entityOf(project, input.entity);
  const now = Date.now();
  const read = async () => {
    if (q) return seenLately(entity, { env: input.env, from: Math.min(input.from, now - 30 * DAY), to: now }, 200, idIn(q), 0, failed);
    if (page === undefined) return seenLately(entity, input, 200, "", 0, failed);
    const rows = await seenLately(entity, input, PAGE, "", page * PAGE, failed);
    // An old address, when fewer are left.
    return rows.length || !page ? rows : ((page = 0), seenLately(entity, input, PAGE, "", 0, failed));
  };
  const [rows, held, kinds] = await Promise.all([read(), heldOf(entity, input.env), kindsOf(project, input.entity, input.env, by)]);
  const names = stepNames(input.entity);
  return {
    title: entity.title ?? null, of: rows[0]?.of ?? 0, failing: rows[0]?.failing ?? 0, from: (page ?? 0) * PAGE, /** Of what kind each fact is that the project says nothing of: the columns are the same with rows and without. */ kinds,
    rows: rows.map(({ broke, failing: _, ...one }) => ({ ...one, held: held.has(one.id), /** The step it did not pass, when the project says its steps. */ at: names.get(held.get(one.id) ?? "") ?? broke.flatMap((work) => names.get(work) ?? [])[0] ?? null })),
  };
}
