import { type AlertWhen } from "../../sdk/v1.ts";
import { type FactJson, type KnownJson, type ManifestJson, type SelectionJson } from "../../sdk/json/index.ts";
import { nameIn } from "../../sdk/json/names.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { projectHere } from "../api/place.ts";
import { milliseconds } from "../query/time.ts";
import { type Moment, type Values, valuesOfEach } from "./one.ts";
import { among, factsOf, namesIn, sentence, type ShownFact } from "./shown.ts";
import { definitionsOf } from "./store.ts";

type Kind = "jobs" | "routes" | "errors";
type Known = Pick<ManifestJson, Kind>;

/** What applied definitions say of the jobs, routes and errors of the project that is being read. */
const here = () => definitionsOf(projectHere() ?? DEFAULT_PROJECT).manifest;
const one = (known: Known, kind: Kind, names: readonly (string | undefined)[]): KnownJson | undefined => {
  const name = nameIn(known[kind], names);
  return name === undefined ? undefined : known[kind][name];
};

/** The names a route goes by in an event: the one the framework gave it, its path, and its path with the method. */
const routeNames = (said: Values) => {
  const path = said["route.pattern"] ?? said["http.route"];
  return path ? [said["route.name"], path, `${said.method ?? said["http.request.method"] ?? ""} ${path}`] : [said["route.name"]];
};
/** What is known of the job or the route that this event is about. */
const workIn = (known: Known, said: Values) => (said["task.kind"] ? one(known, "jobs", [said["task.kind"]]) : one(known, "routes", routeNames(said)));
const errorNames = (said: Values) => [said["error.name"], said["error.type"], said["taskOutcome.code"], said["error.code"], said.reason];

// ── An error ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Explained = { why: string; fix: string };
/** Why this happens and what to do, in the team's own words. Empty when they said nothing. */
export function explained(said: Values, known: Known = here()): Explained {
  const error = one(known, "errors", errorNames(said));
  const words = (text: KnownJson["why"]) => (text && sentence(text, among(said))) ?? "";
  return { why: words(error?.why), fix: words(error?.fix) };
}
/** Whether they said anything about it. */
export const knowsError = (error: string) => one(here(), "errors", [error]) !== undefined;
export const tellsOf = (error: string, project: string) => one(definitionsOf(project).manifest, "errors", [error])?.notify;
/** The team said that this is not a problem. */
export const isExpected = (error: string) => one(here(), "errors", [error])?.problem === false;

const MOST = 10_000;
/** How many times in a row each work failed: all its errors under "", and each error that has its own rule under its name. */
const inARow = new Map<string, Map<string, { times: number; last: object }>>();
export const forgetRows = () => inARow.clear();

const RULES = new WeakMap<Known, boolean>();
const hasRules = (known: Known) => {
  if (!RULES.has(known)) RULES.set(known, [known.jobs, known.routes, known.errors].some((all) => Object.values(all).some(({ problem }) => problem !== undefined)));
  return RULES.get(known)!;
};

export type Happened = { /** The request or the job. What broke in it counts once. */ work: object; /** Sent on its own, or as a span. */ through: string; environment: string; said: Values; /** Its error, by its names. Left out when it went well. */ error?: string };
/** Reads what happened, in order, and says of each failure whether it is a problem. Undefined when no definition has a word to say. */
export function problemsIn(project: string): ((one: Happened) => boolean) | undefined {
  const { manifest } = definitionsOf(project);
  if (!hasRules(manifest)) return undefined;
  return ({ work: row, through, environment, said, error }) => {
    const work = said["task.kind"] ?? routeNames(said).at(-1) ?? "";
    const key = JSON.stringify([project, environment, through, work]);
    if (error === undefined) {
      if (work) inARow.delete(key);
      return false;
    }
    const names = [error, ...errorNames(said)];
    const own = nameIn(manifest.errors, names);
    const rule = own !== undefined && manifest.errors[own]!.problem !== undefined ? { name: own, problem: manifest.errors[own]!.problem } : { name: "", problem: workIn(manifest, said)?.problem };
    if (rule.problem === undefined) return true;
    if (rule.problem === false) return false;
    if (!inARow.has(key) && inARow.size >= MOST) inARow.delete(inARow.keys().next().value!);
    const counted = inARow.get(key) ?? new Map<string, { times: number; last: object }>();
    const before = counted.get(rule.name);
    const times = (before?.times ?? 0) + (before?.last === row ? 0 : 1);
    inARow.set(key, counted.set(rule.name, { times, last: row }));
    return times >= rule.problem.after;
  };
}

// ── A run, or a request ──────────────────────────────────────────────────────────────────────────────────────────────

/** How long one takes at most, in ms. 0 when nobody said. */
export const withinOf = (kind: "jobs" | "routes", ...names: (string | undefined)[]) => {
  const { within } = one(here(), kind, names) ?? {};
  return within ? milliseconds(within) : 0;
};

/** What one says of itself: the line that names it, and the team's own columns. */
export type Line = { says: string | null; columns: ShownFact[] };
/** Those lines, for many at once. `names`: every name its job or its route goes by. */
export async function linesOf(screen: "run" | "request", rows: readonly { id: string; names: readonly (string | undefined)[] }[], moment: Moment): Promise<Map<string, Line>> {
  const { entities, ...known } = here();
  const kind = screen === "run" ? "jobs" : "routes";
  const spoken = rows.flatMap(({ id, names }) => {
    const about = one(known, kind, names);
    return about?.says || about?.columns ? [{ id, ...about }] : [];
  });
  if (!spoken.length) return new Map();
  const values = await valuesOfEach(screen, spoken.map(({ id }) => id), [...new Set(spoken.flatMap(({ says, columns }) => [...namesIn(says), ...namesIn(columns)]))], moment);
  return new Map(
    spoken.flatMap(({ id, says, columns = {} }) => {
      const said = values.get(id);
      if (!said) return [];
      return [[id, { says: says ? sentence(says, among(said)) : null, columns: factsOf(columns as Readonly<Record<string, FactJson>>, among(said), entities) }] as const];
    }),
  );
}

/** The jobs and routes that a question reads, through the signals it is made of. */
export function readBy(manifest: Pick<ManifestJson, "signals">, selection: SelectionJson): { job?: string; route?: string } {
  const found: { job?: string; route?: string } = {};
  const met = new Set<string>();
  for (let at: SelectionJson | undefined = selection; at && !met.has(at.from); at = Object.hasOwn(manifest.signals, at.from) ? manifest.signals[at.from] : undefined) {
    met.add(at.from);
    for (const filter of at.where ?? []) {
      const { kind, route, routeName } = filter as Readonly<Record<string, unknown>>;
      if (typeof kind === "string") found.job ??= kind;
      if (typeof (route ?? routeName) === "string") found.route ??= (route ?? routeName) as string;
    }
  }
  return found;
}
/** Who looks after what an alert watches. */
export function teamOf(when: AlertWhen, manifest: ManifestJson = here()): string | null {
  const said = when as { kind?: string; taskKind?: string; route?: string; method?: string; attributes?: Readonly<Record<string, string>> };
  const { job, route } = when.source === "question" || when.source === "budget" ? readBy(manifest, when.ask) : when.source === "late" ? readBy(manifest, when.runs) : { job: said.kind ?? said.taskKind ?? said.attributes?.["task.kind"], route: said.route };
  return one(manifest, "jobs", [job])?.owner ?? one(manifest, "routes", [route, route && `${said.method ?? ""} ${route}`])?.owner ?? null;
}

/** Hosts by the name people use, as `project({ names })` gives it. */
export const namesHere = () => here().project?.names ?? {};
