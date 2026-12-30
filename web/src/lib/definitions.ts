import { hashKey, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import type { At as ServerAt, Filled, Subject, Told } from "@server/definitions/show.ts";
import type { Offered } from "@server/definitions/act.ts";
import type { BlockJson, FieldJson, IdJson, PeriodJson } from "../../../sdk/json/index.ts";
import { askBlockFn, fillScreenFn, layoutsFn, thingBriefsFn } from "@web/fns/definitions.ts";
import { nameIn } from "../../../sdk/json/names.ts";
import { useScope } from "./scope.ts";
import type { At, Layout } from "../definitions/order.ts";

export type { Filled, Offered, Subject, Told };
type Shows = Readonly<Record<string, readonly BlockJson[]>>;
/** What the project's definitions change on screen. */
export type Layouts = {
  version: number;
  editing?: boolean;
  isHere?: boolean;
  screens: Shows;
  jobs: Shows;
  routes: Shows;
  errors: Shows;
  /** Of what carries a field, and of an event by its name. */
  logs: Shows;
  events: Shows;
  known: Readonly<Record<"jobs" | "routes" | "errors", Readonly<Record<string, { owner?: string; /** Milliseconds. */ within?: number }>>>>;
  entities: Readonly<Record<string, { title?: string; ids: readonly IdJson[]; show?: readonly BlockJson[]; load: boolean; /** Those it goes through, by id. */ flows: readonly string[]; facts: readonly { label: string; kind?: FieldJson["kind"] }[] }>>;
  /** How many steps each has. */
  flows: Readonly<Record<string, number>>;
  dashboards: Readonly<Record<string, { title?: string; group?: string; period?: PeriodJson; show: readonly BlockJson[] }>>;
  signals: Readonly<Record<string, { title?: string }>>;
  /** A mark that changes with what the component is. */
  components: Readonly<Record<string, string>>;
  actions: readonly Offered[];
};
const NONE: Layouts = { version: 0, screens: {}, jobs: {}, routes: {}, errors: {}, logs: {}, events: {}, known: { jobs: {}, routes: {}, errors: {} }, entities: {}, flows: {}, dashboards: {}, signals: {}, components: {}, actions: [] };

const LAYOUTS = ["definitions", "layouts"];
/** Read once, then every half minute: what somebody applies shows without a reload. While they save files with `vigie apply --watch`, every second, and on their own machine before their first save too. */
export function useLayouts(): { layouts: Layouts; known: boolean; failing: boolean } {
  const { data, isPending, failureCount } = useQuery({
    queryKey: LAYOUTS,
    queryFn: async () => {
      const { version, editing, isHere, json } = await layoutsFn();
      return { ...(JSON.parse(json) as Omit<Layouts, "version" | "editing" | "isHere">), version, editing, isHere };
    },
    staleTime: 30_000,
    refetchInterval: ({ state }) => (state.data?.editing ? 1_000 : state.data?.isHere ? 3_000 : 30_000),
    // Back from the editor.
    refetchOnWindowFocus: "always",
  });
  return { layouts: data ?? NONE, known: !isPending, failing: failureCount > 0 };
}

const NAMED = { run: "jobs", request: "routes", issue: "errors" } as const;
/** What a page is about. A route and an error may go by more than one name. */
export type On = Omit<Subject, "name"> & { name?: string | readonly (string | undefined)[] };
/** The same, by the name that the definitions use for it. */
export function subjectOf(layouts: Layouts, { name, ...on }: On): Subject {
  const kind = on.screen in NAMED ? NAMED[on.screen as keyof typeof NAMED] : undefined;
  const names = typeof name === "string" ? [name] : (name ?? []);
  return { ...on, name: (kind && nameIn(layouts[kind], names)) ?? names.find(Boolean) };
}
/** The blocks of one screen: those of this job, route, error or entity, or of all that draw this log, then those of every one. */
export function layoutsOf(layouts: Layouts, { screen, name }: Subject): Layout[] {
  const kind = screen in NAMED ? NAMED[screen as keyof typeof NAMED] : undefined;
  const has = <T extends object>(all: T, key: string | undefined) => key !== undefined && Object.hasOwn(all, key);
  const own: readonly (readonly [of: "logs" | "events" | "jobs" | "routes" | "errors", name: string])[] = screen === "log" ? (name?.split("\n") ?? []).map((place) => [place.startsWith("events/") ? "events" : "logs", place.slice(place.indexOf("/") + 1)] as const) : kind && name !== undefined ? [[kind, name]] : [];
  return [
    ...own.flatMap(([of, one]) => (has(layouts[of], one) ? [{ at: [of, one, "show"], blocks: layouts[of][one]! }] : [])),
    ...(screen === "entity" && has(layouts.entities, name) && layouts.entities[name!]!.show ? [{ at: ["entities", name!, "show"], blocks: layouts.entities[name!]!.show! }] : []),
    ...(has(layouts.screens, screen) ? [{ at: ["screens", screen], blocks: layouts.screens[screen]! }] : []),
  ];
}
/** A list and its open page draw the logs again as soon as somebody saves what they look like. */
export function useRedrawn(...of: readonly string[]) {
  const client = useQueryClient();
  const { layouts: { version }, known } = useLayouts();
  const was = useRef<number>(undefined);
  useEffect(() => {
    if (!known) return;
    if (was.current !== undefined && was.current !== version) void client.invalidateQueries({ predicate: ({ queryKey }) => of.includes(String(queryKey[0])) });
    was.current = version;
  });
}

/** What the blocks of this screen say about the thing it is about. One that the app has to be asked for says so, and is asked for by its block: `useAnswers`. */
export function useFilled(subject: Subject, on: boolean) {
  const { env, from, to } = useScope();
  const { layouts } = useLayouts();
  return useQuery({
    queryKey: ["definitions", "filled", layouts.version, env, subject],
    // The period is not in the key: what a run was given does not change with it.
    queryFn: async () => JSON.parse((await fillScreenFn({ data: { ...subject, env, from, to } })).json) as Record<string, Filled>,
    enabled: on,
    staleTime: 20_000,
  });
}

/** What the app says for these blocks, each on its own: a slow answer holds only the block it is for. */
export function useAnswers(places: readonly At[], subject: Subject): Readonly<Record<string, Filled>> {
  const { env, from, to } = useScope();
  const { layouts } = useLayouts();
  const answers = useQueries({
    queries: places.map((only) => ({
      queryKey: ["definitions", "filled", layouts.version, env, subject, only],
      queryFn: async () => JSON.parse((await fillScreenFn({ data: { ...subject, env, from, to, only: only as ServerAt as (string | number)[] } })).json) as Record<string, Filled>,
      staleTime: 20_000,
      // It could not say: asked again while someone looks.
      refetchInterval: ({ state }: { state: { data?: Record<string, Filled> } }) => (Object.values(state.data ?? {}).some((one) => "problem" in one && one.problem) ? 30_000 : (false as const)),
    })),
  });
  return Object.assign({}, ...answers.map(({ data }) => data));
}

/** One question. Its last answer stays on screen while a new one is on its way: of another period, or after its file was saved. */
export const askKey = ({ asks, subject, env }: { asks: unknown; subject?: Subject; env: string }, ...now: readonly unknown[]) => ["definitions", "ask", asks, subject ?? null, env, ...now];
export const ask = async (at: At, subject: Subject | undefined, scope: { env: string; from: number; to: number }) => JSON.parse((await askBlockFn({ data: { at: at as ServerAt as (string | number)[], subject, ...scope } })).json) as Told;

// ── Names of things ──────────────────────────────────────────────────────────────────────────────────────────────────

type Thing = { entity: string; id: string };
/** Which thing an attribute names, by what the entities say of their ids. */
export function thingAt(entities: Layouts["entities"], attribute: string, value: string, beside: Readonly<Record<string, unknown>> = {}): Thing | undefined {
  for (const [entity, { ids }] of Object.entries(entities)) {
    for (const each of ids) {
      if (typeof each === "string") {
        if ((attribute === each || (!each.includes(".") && (attribute === `task.payload.${each}` || attribute === `route.params.${each}`))) && value) return { entity, id: value };
        continue;
      }
      if (Object.entries(each.when ?? {}).some(([name, wanted]) => String(beside[name] ?? "") !== wanted)) continue;
      const [before = "", after = ""] = (each.as ?? "*").split("*");
      if (attribute === each.in && value.length > before.length + after.length && value.startsWith(before) && value.endsWith(after)) return { entity, id: value.slice(before.length, value.length - after.length) };
    }
  }
  return undefined;
}

/** How often the app is asked again for what it could not say, and when a person has waited enough to be told that nothing is known. */
const AGAIN = [1_000, 2_000, 4_000, 10_000, 30_000];
const ENOUGH = 3;
type Briefs = Awaited<ReturnType<typeof thingBriefsFn>>;
/** What the app says of these things, once it answered: their names, and their facts for a list that has columns for them. */
export function useBriefs(things: readonly Thing[], facts = false) {
  const { env } = useScope();
  const { layouts } = useLayouts();
  const wanted = useMemo(() => [...new Map(things.filter(({ entity }) => layouts.entities[entity]?.load).map((thing) => [`${thing.entity}/${thing.id}`, thing])).values()].slice(0, 200), [things, layouts]);
  const client = useQueryClient();
  const queryKey = ["definitions", "briefs", layouts.version, env, facts, wanted];
  const unsaid = (said: Briefs | undefined) => wanted.some(({ entity, id }) => said?.[`${entity}/${id}`] === undefined);
  const { data } = useQuery({
    queryKey, queryFn: () => thingBriefsFn({ data: { env, things: wanted, facts } }), enabled: wanted.length > 0, staleTime: 60_000, placeholderData: (last) => last,
    refetchInterval: ({ state }) => state.fetchStatus === "idle" && unsaid(state.data) && AGAIN[Math.min(state.dataUpdateCount + state.errorUpdateCount, AGAIN.length) - 1]!,
  });
  const asked = client.getQueryCache().findAll({ queryKey: queryKey.slice(0, 4) }).map(({ queryKey: key, state }) => ({ things: key.at(-1) as Thing[], said: state.data as Briefs | undefined, times: state.dataUpdateCount + state.errorUpdateCount, isThis: hashKey(key) === hashKey(queryKey) }));
  // A list that grows asks again: an app that said nothing of these is not waited for once more each time.
  const quiet = new Set([...new Set(wanted.map(({ entity }) => entity))].filter((entity) => {
    const ofThese = asked.filter(({ things }) => things.some((thing) => thing.entity === entity));
    const times = (some: typeof asked) => some.reduce((sum, one) => sum + one.times, 0);
    return times(ofThese.filter(({ isThis }) => isThis)) >= ENOUGH || (times(ofThese) >= ENOUGH && ofThese.every(({ things, said }) => things.every((thing) => thing.entity !== entity || !said?.[`${entity}/${thing.id}`])));
  }));
  return { of: ({ entity, id }: Thing) => data?.[`${entity}/${id}`] ?? undefined, waitsFor: ({ entity, id }: Thing) => !quiet.has(entity) && layouts.entities[entity]?.load === true && data?.[`${entity}/${id}`] === undefined };
}
/** What people call these things. Until the app says it, and for ever if it does not, their ids. */
export function useNames(things: readonly Thing[]): (thing: Thing) => string {
  const { of } = useBriefs(things);
  return (thing) => of(thing)?.name ?? thing.id;
}
export const useForget = () => {
  const client = useQueryClient();
  return () => void client.invalidateQueries({ queryKey: ["definitions"] });
};
