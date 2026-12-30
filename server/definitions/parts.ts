import { type AppJson } from "../../sdk/json/index.ts";
import { type Places } from "./store.ts";
import { NO_APP } from "./understood.ts";

/** Who applied each definition, when several apps share a project: "alerts/late" is of "api". The first is the one that says it. What is not here is of the main part. */
export type Owners = Readonly<Record<string, readonly string[]>>;
/** The part of whoever names none. */
export const MAIN = "main";

export type Whole = { app: AppJson; places: Places; owners: Owners };
type Kind = Exclude<keyof AppJson, "format" | "project">;

export const isPart = (name: string) => /^[a-z\d][\w.-]{0,39}$/i.test(name);
export const ownersOf = ({ owners }: Pick<Whole, "owners">, at: string) => owners[at] ?? [MAIN];
/** "alerts/late" and its value, for each definition, and what is said of the project as one. */
const each = ({ format: _, project, ...kinds }: AppJson): [string, unknown][] => [
  ...Object.entries(kinds).flatMap(([kind, all]) => Object.entries(all ?? {}).map(([id, one]): [string, unknown] => [`${kind}/${id}`, one])),
  ...(project ? [["project", project] as [string, unknown]] : []),
];
export const partsOf = (whole: Whole) => [...new Set(each(whole.app).flatMap(([at]) => ownersOf(whole, at)))].toSorted();

/** Definitions of this part that another one had first, and says otherwise. */
export type Differs = { at: string; by: string };

/**
 * What a project defines once one part says this, and nothing else. What the others say stays. Two parts may name the same
 * thing, such as an order that both apps know: whoever had it first says what it is, whatever the order they are applied
 * in, and it leaves with the last of them.
 */
export function joined(now: Whole, part: string, { app, places }: Pick<Whole, "app" | "places">): Whole & { differs: Differs[] } {
  const sent = new Map(each(app));
  const known = new Map(each(now.app));
  const differs: Differs[] = [];
  // What was applied before the apps had names is taken over by the one that says it now.
  const others = (at: string) => (known.has(at) ? ownersOf(now, at).filter((owner) => owner !== part && !(owner === MAIN && sent.has(at))) : []);
  const whole = { format: app.format, ...Object.fromEntries(Object.keys({ ...NO_APP, ...app }).filter((key) => key !== "format" && key !== "project").map((kind) => [kind, {}])) } as unknown as AppJson;
  const placed: Record<string, string> = {};
  const owners: Record<string, readonly string[]> = {};
  // Among logs the order says which title comes first: that of who writes them now.
  for (const at of new Set([...[...sent.keys()].filter((one) => one.startsWith("logs/")), ...known.keys(), ...sent.keys()])) {
    const rest = others(at);
    if (!sent.has(at) && !rest.length) continue;
    const mine = sent.has(at) && (!rest.length || ownersOf(now, at)[0] === part);
    if (sent.has(at) && !mine && !Bun.deepEquals(sent.get(at), known.get(at))) differs.push({ at, by: rest[0]! });
    const one = mine ? sent.get(at) : known.get(at);
    if (at === "project") whole.project = one as AppJson["project"];
    else (whole[at.slice(0, at.indexOf("/")) as Kind] as Record<string, unknown>)[at.slice(at.indexOf("/") + 1)] = one;
    const place = mine ? places[at] : now.places[at];
    if (place) placed[at] = place;
    const of = !sent.has(at) ? rest : mine ? [part, ...rest] : [...rest, part];
    if (of.length > 1 || of[0] !== MAIN) owners[at] = of;
  }
  return { app: whole, places: placed, owners, differs };
}
