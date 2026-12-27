import { type About } from "./about.ts";
import { type Action } from "./action.ts";
import { type Block, type FactValue, type Made, type Page, pageOf } from "./block.ts";
import { type Panel } from "./dashboard.ts";
import { type AnyEntity, keyOf, RUN_KEY } from "./entity.ts";
import { type Field, jsonOf } from "./field.ts";
import { type BlockJson, type FactJson, type FactsJson, type GivenJson, type IdJson, type KnownJson, type ManifestJson, type PanelJson, type Problem, type ProjectJson, type QueryJson, type ScreenName } from "../../sdk/json/index.ts";
import { type MonitorDefinition } from "./monitor.ts";
import { node } from "./node.ts";
import { type Definition, type Plugin, type ProjectDefinition } from "./project.ts";
import { type Queryable, type Question } from "./query.ts";
import { isRef, type Ref, refJson, refs, type Refs, type Said, textJson } from "../../sdk/ref.ts";
import { SCREENS } from "../../sdk/screens.ts";
import { Writer } from "./write.ts";

export type Collected = {
  manifest: ManifestJson;
  /** Your functions, by where they are used: "actions/send-again/run". They stay in your app. */
  code: ReadonlyMap<string, Function>;
  /** Your React components, by name: where one is used, and the path it is imported by. */
  components: ReadonlyMap<string, { used: Made; path: string }>;
  problems: Problem[];
  /** Every definition that is live. */
  met: ReadonlySet<object>;
};

/** Turns what a definitions folder exports into the data that is sent and the functions that are not. */
export function collect(exports: Iterable<unknown>): Collected {
  const collector = new Collector();
  collector.all([...exports].flat(9).filter(isOurs));
  return collector.done();
}

/** One question, with every signal and flow it refers to. For a test or a script. */
export function describe(question: Question): { query: QueryJson } & Pick<ManifestJson, "signals" | "flows"> {
  const writer = new Writer(({ id }) => id);
  const query = writer.question(question[node]);
  return plain({ query, signals: writer.kept.signals, flows: writer.kept.flows });
}

type Ours = Definition | ProjectDefinition | Plugin;
const KINDS = new Set(["dashboard", "monitor", "action", "entity", "about", "screen", "project", "plugin"]);
export const isOurs = (value: unknown): value is Ours => typeof value === "object" && value !== null && (("vigie" in value && KINDS.has(value.vigie as string)) || isQueryable(value));
const isQueryable = (value: object): value is Queryable => node in value && "fields" in value;
/** Drops the keys that were left out, so two equal definitions are the same text. */
const plain = <T>(json: T): T => JSON.parse(JSON.stringify(json));

class Collector {
  #write = new Writer((entity) => this.#entity(entity));
  #project: ProjectJson | undefined;
  #components = new Map<string, { used: Made; path: string }>();

  done(): Collected {
    const { kept, code, problems } = this.#write;
    return { manifest: plain({ format: 1, ...kept, project: this.#project }), code, components: this.#components, problems, met: new Set([...this.#met, ...this.#names.keys()]) };
  }

  /** Signals and flows take their names first: one that a plugin uses and the project exports keeps the project's name. */
  all(values: readonly Ours[]) {
    for (const value of values) if (isQueryable(value)) this.#write.source(value[node].source);
    for (const value of values) if (!isQueryable(value)) {
      try {
        this.#define(value);
      } catch (error) {
        // Whoever has types never comes here. The others learn which one it is, and at which line.
        const at = value.vigie === "about" ? `${{ job: "jobs", route: "routes", error: "errors" }[value.points]}/${value.name}` : `${{ dashboard: "dashboards", monitor: "monitors", action: "actions", entity: "entities", screen: "screens", project: "project", plugin: "plugins" }[value.vigie]}/${"id" in value ? value.id : "name" in value ? value.name : ""}`;
        this.#write.problem(at, "Something in it is not what it takes.", `Your editor underlines it. It stopped at: ${(error instanceof Error ? error.message : String(error)).replace(/ \(In '.*$/s, "")}`);
      }
    }
  }

  #met = new Set<object>();
  #define(value: Exclude<Ours, Queryable>) {
    this.#met.add(value);
    switch (value.vigie) {
      case "dashboard":
        return void this.#dashboard(value);
      case "monitor":
        return void this.#monitor(value);
      case "action":
        return void this.#action(value);
      case "entity":
        return void this.#entity(value);
      case "about":
        return this.#about(value);
      case "screen":
        return this.#write.keep("screens", value.name, this.#shown(value.name, value.show as Showing, value.context(), `screens/${value.name}`));
      case "plugin":
        return this.#plugin(value);
      case "project":
        return this.#declare(value);
    }
  }

  // ── What each definition becomes ─────────────────────────────────────────────────────────────────────────────────

  /** Writes a definition once, and gives its name. What it refers to may refer back to it. */
  #named<K extends "dashboards" | "monitors" | "actions" | "entities">(kind: K, id: string, definition: object, write: (name: string) => ManifestJson[K][string]): string {
    const known = this.#names.get(definition);
    if (known) return known;
    const name = this.#write.prefix + id;
    this.#names.set(definition, name);
    this.#write.keep(kind, name, write(name));
    return name;
  }
  #names = new Map<object, string>();

  #dashboard = (definition: Extract<Definition, { vigie: "dashboard" }>) => this.#named("dashboards", definition.id, definition, (name) => ({ ...definition.options, show: this.#blocks(definition.show, `dashboards/${name}`) }));

  #monitor = (definition: MonitorDefinition) =>
    this.#named("monitors", definition.id, definition, () => {
      const { watch, when, options } = definition;
      // `monitor()` accepts no question that does not measure.
      return { watch: this.#write.question(watch[node]) as ManifestJson["monitors"][string]["watch"], when, ...options, notify: listed(options.notify) };
    });

  #action = (definition: Action<never>) =>
    this.#named("actions", definition.id, definition, (name) => {
      const { post, run, with: given, ask, ...options } = definition.options;
      return { ...options, does: run ? this.#write.run(`actions/${name}/run`, run) : { post: post! }, with: given && jsonOf(given), ask: ask && jsonOf(ask) };
    });

  #entity = (definition: AnyEntity) =>
    this.#named("entities", definition.id, definition, (name) => {
      const { ids, name: called, facts, link, load, show, title, personal } = definition.options as EntityOptionsOfAny;
      const { row, id } = definition as unknown as { row: Refs<any>; id: string };
      const words = Array.isArray(facts) ? Object.fromEntries(facts.map((field) => [spoken(field), row[field] as Ref])) : (facts as ((row: Refs<any>) => Record<string, FactValue>) | undefined)?.(row);
      return {
        title,
        ids: [...(ids ?? [`${id}.id`, `${camel(id)}Id`, `${camel(id).replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}_id`]).filter((held) => (typeof held === "string" ? held : held.in) !== RUN_KEY), keyOf(definition)],
        name: called && textJson(called(row)),
        facts: words && this.#facts(words),
        personal,
        link: link && textJson(link(row)),
        load: load && this.#write.run(`entities/${name}/load`, load),
        show: show && this.#shown("entity", show as unknown as Showing, row, `entities/${name}`),
      };
    });

  #about({ points, name, options, context }: About) {
    const it = context();
    const say = (said: string | ((it: never) => Said) | undefined) => (said === undefined ? undefined : textJson(typeof said === "function" ? said(it) : said));
    const { owner, notify, problem, within, says, columns, why, fix, show, every, at, late } = options as About["options"] & { late?: undefined };
    const told = listed(notify);
    const kind = ({ job: "jobs", route: "routes", error: "errors" } as const)[points];
    const screen = ({ job: "run", route: "request", error: "issue" } as const)[points];
    const known: KnownJson = {
      owner,
      notify: told,
      problem,
      within,
      says: say(says as never),
      columns: columns && this.#facts((columns as (it: never) => Record<string, FactValue>)(it)),
      why: say(why as never),
      fix: say(fix as never),
      show: show && this.#shown(screen, show as unknown as Showing, it, `${kind}/${name}`),
    };
    this.#write.keep(kind, name, known);
    if (!every && !at) return;
    const { timezone, on } = options as { timezone?: string; on?: never };
    this.#write.keep("schedules", name, { runs: { from: "tasks", where: [{ kind: name }] }, clock: every ? { every } : { at: at!, timezone, on }, late: late ?? every ?? "10m", notify: told });
  }

  #plugin({ id, part }: Plugin) {
    this.#write.prefix = `${id}/`;
    this.all(part.define ?? []);
    this.#write.prefix = "";
  }

  // ── What screens are made of ─────────────────────────────────────────────────────────────────────────────────────

  #shown(screen: ScreenName, show: Showing, it: unknown, at: string): BlockJson[] {
    const names: readonly string[] = SCREENS[screen];
    const page = new Proxy(pageOf(names), {
      get: (known, name) => {
        if (typeof name === "string" && !(name in known)) this.#write.problem(at, `The ${screen} screen has no block "${name}".`, `It has: ${names.join(", ")}.`);
        return known[name as string] ?? { vigie: "block", block: "rest", without: [] };
      },
    });
    return this.#blocks(show(page, it), at);
  }

  #blocks = (items: readonly Block[], at: string): BlockJson[] => items.flatMap((item, i) => this.#block(item, `${at}[${i}]`));

  #block(item: Block, at: string): BlockJson | BlockJson[] {
    if (isList(item)) return { row: this.#blocks(item, at) };
    if ("vigie" in item) {
      switch (item.vigie) {
        case "panel":
          return this.#panel(item as Panel, at);
        case "action":
          return { action: this.#action(item as Action<never>) };
        case "entity":
          return { entity: this.#entity(item as AnyEntity) };
        case "dashboard":
          return { dashboard: this.#dashboard(item as never) };
        default:
          return this.#made(item as Made, at);
      }
    }
    if (node in item) return isQueryable(item) ? this.#events(item) : { ask: this.#write.question((item as Question)[node]) };
    return Object.entries(item as Record<string, readonly Block[]>).map(([group, items]) => ({ group, items: this.#blocks(items, `${at}.${group}`) }));
  }

  #events(item: Queryable): BlockJson {
    const { source, where } = item[node];
    return source.is === "flow" && !where.length ? { flow: this.#write.source(source) } : { events: this.#write.selection({ source, where }) };
  }

  #panel({ ask, options: { each, ...options } }: Panel, at: string): PanelJson {
    return { ask: this.#write.question(ask[node]), ...options, each: each && this.#blocks((each as (row: unknown) => readonly Block[])(refs()), `${at}.each`) };
  }

  #made(item: Made, at: string): BlockJson {
    switch (item.block) {
      case "facts":
        return { facts: this.#facts(item.facts), title: item.title };
      case "link":
        return { link: item.label, to: textJson(item.to) };
      case "entity":
        return { entity: this.#entity(item.entity), id: textJson(item.id) };
      case "component":
        return { component: this.#component(item, at), props: this.#given(item.props) };
      case "do": {
        const { with: takes = {} } = item.action.options;
        const missing = Object.keys(takes).filter((name) => item.with[name] === undefined);
        if (missing.length) this.#write.problem(at, `"${item.action.id}" is not given ${missing.join(", ")}.`, `Write ${item.action.id}.with({ ${missing.map((name) => `${name}: …`).join(", ")} }).`);
        return { action: this.#action(item.action as Action<never>), with: this.#given(item.with) };
      }
      case "built-in":
        return { built: item.name };
      case "rest":
        return { rest: item.without };
    }
  }

  #facts = (facts: Readonly<Record<string, FactValue>>): FactsJson => Object.fromEntries(Object.entries(facts).map(([label, value]) => [label, factJson(value)]));

  #given = (values: Readonly<Record<string, unknown>>): Record<string, GivenJson> =>
    Object.fromEntries(Object.entries(values).map(([name, value]) => [name, isRef(value) ? refJson(value) : typeof value === "object" && value !== null && node in value ? { ask: this.#write.question((value as Question)[node]) } : { value }]));

  /** `() => import("./parcel-map")` says which file it is. Bundling it is for whoever sends the definitions. */
  #component(used: Extract<Made, { block: "component" }>, at: string) {
    const path = used.load.toString().match(/["'`]([^"'`]+)["'`]/)?.[1];
    if (!path) this.#write.problem(at, "This component has no file.", 'Write component(() => import("./my-component"), { … }).');
    const name = (path ?? "").replace(/\?.*$/, "").replace(/\.\w+$/, "").split("/").pop()!;
    const known = this.#components.get(name);
    if (known && known.path !== path) this.#write.problem(at, `Two components are called "${name}".`, "Rename one of the files.");
    if (path) this.#components.set(name, { used, path });
    return name;
  }

  // ── The project ──────────────────────────────────────────────────────────────────────────────────────────────────

  #declare({ id, options }: ProjectDefinition) {
    if (this.#project) return this.#write.problem(`project "${id}"`, `There is already a project here, "${this.#project.id}".`, "A definitions folder describes one project.");
    const { plugins = [], app, status } = options;
    for (const each of plugins) this.#plugin(each);
    const parts = [...plugins.map(({ part }) => part), options];
    this.#project = {
      id,
      app,
      // The project comes last, so its own words win over a plugin's. What to hide adds up.
      names: Object.assign({}, ...parts.map((part) => part.names)),
      notify: Object.assign({}, ...parts.map((part) => part.notify)),
      redact: {
        attributes: parts.flatMap((part) => part.redact?.attributes ?? []),
        paths: parts.flatMap((part) => part.redact?.paths ?? []),
        patterns: parts.flatMap((part) => part.redact?.patterns ?? []).map(({ source, flags }) => ({ source, flags })),
      },
      status: status && { ...status, show: status.show.map(({ name, from }) => ({ name, from: isQueryable(from) ? this.#probed(from, name) : { monitor: this.#monitor(from) } })) },
    };
  }

  #probed(from: Queryable, name: string) {
    const id = this.#write.source(from[node].source);
    if (!id.includes("probe:")) this.#write.problem("project.status", `"${name}" follows a signal, which is neither up nor down.`, "Give it a monitor, or a probe.");
    return { probe: id.replace("probe:", "") };
  }
}

type Showing = (page: Page<string>, it: unknown) => readonly Block[];
type EntityOptionsOfAny = { ids?: readonly IdJson[]; name?: (row: unknown) => Said; facts?: unknown; link?: (row: unknown) => Said; load?: Function; show?: Function; title?: string; personal?: readonly string[] };

const isList = (item: Block): item is readonly Block[] => Array.isArray(item);
const listed = (names: string | readonly string[] | undefined) => (typeof names === "string" ? [names] : names);
const isField = (value: FactValue): value is Field => typeof value === "object" && !isRef(value) && "json" in value;
function factJson(value: FactValue): FactJson {
  if (isRef(value)) return refJson(value);
  return isField(value) ? (value.json as Exclude<FactJson, readonly unknown[] | { ref: string }>) : textJson(value);
}
const camel = (id: string) => id.replace(/[^a-z0-9]+(\w)/gi, (_, letter: string) => letter.toUpperCase());
/** "paidAt" is read "Paid at". */
export const spoken = (name: string) => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_.\s]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
