import { type Block, type Definition } from "./define.ts";
import { type Said as SaidEvent } from "./events.ts";
import {
  type AlertJson, type AppActionJson, type AppEntityJson, type AppFlowJson, type AppJson, type AppStepJson, type BlockJson, type CheckJson, type Duration, type ErrorJson, type EventJson, type FactsJson, type FilterJson,
  type GivenJson, type JobJson, type KeptJson, type LogJson, type MatchJson, type MeaningJson, type MeaningsJson, type MeasureJson, type OtherOnJson, type Problem, type ProjectJson, type RouteJson, type TextJson, type ThanJson, type Weekday, type WhichJson,
} from "./json/index.ts";
import { isRef, type Read, refJson, refs, type Said, shownIn, textJson } from "./ref.ts";
import { shared, type Told } from "./runtime.ts";
import { type Fields, meaningOf, read, type Schema } from "./schema.ts";
import { type ScreenName, SCREENS } from "./screens.ts";
import { asKept, inUnit, type Limit, plainLimit, round, scale, toKept } from "./limits.ts";
import { toldJson } from "./start.ts";
import { Mistake, nameOf } from "./things.ts";

export type Collected = {
  app: AppJson;
  /** Your functions, by where they are used: "actions/refund/run". They stay in your app. */
  code: ReadonlyMap<string, Function>;
  /** Your React components, by name: the definition that uses each, and the path it is imported by. */
  components: ReadonlyMap<string, { used: object; path: string }>;
  /** The fields that a job or a route names, by its key: "job:SendInvoice". */
  fields: ReadonlyMap<string, Fields>;
  /** `of`: the definition it is in. Whoever read the files knows its line. */
  problems: (Problem & { of?: object })[];
};
/** What a process wrote down so far, unless a test gives its own. */
type Written = { told: Iterable<Told>; defined: Iterable<object>; around: Iterable<Fields> };
const written = (): Written => ({ told: shared().definitions.values(), defined: shared().defined, around: shared().around.values() });

/** Turns what an app defines into the data that is sent and the functions that are not. */
export const collect = (from: Written = written()): Collected => new Collector(from).done();

/** The section of each kind, in what is sent. */
export const SECTIONS = { event: "events", log: "logs", job: "jobs", route: "routes", error: "errors", entity: "entities", action: "actions", alert: "alerts", flow: "flows", screen: "screens", project: "project" } as const;
type Section = Exclude<(typeof SECTIONS)[keyof typeof SECTIONS], "project">;

type It = (it: never) => unknown;
type Looks = { title?: string | It; columns?: It; actions?: It; show?: (page: never, it: never) => readonly unknown[] };
type Shown = KeptJson & { notify?: string | readonly string[] } & Looks;
type Found = { found: string; name: unknown; only?: Record<string, unknown>; check?: CheckJson };

/** What each first word stands for where it is kept. */
const HAPPENED = { user: "user.id", trace: "trace", service: "service.name", release: "service.version", duration: "durationMs", outcome: "outcome", reason: "reason" };
const NAMES: Record<string, Record<string, string>> = {
  event: HAPPENED,
  span: HAPPENED,
  job: { ...HAPPENED, id: "task.id", attempt: "task.attempt", waited: "task.waitMs", subject: "task.subject.id", key: "task.key", payload: "task.payload" },
  route: { ...HAPPENED, method: "method", path: "path", status: "status", params: "route.params", body: "route.body" },
  error: { user: "user.id", trace: "trace", service: "service.name", release: "service.version", error: "error" },
  call: { path: "path", status: "status" },
};
/** What the first word of `it` stands for. Something that has a field of its own by one of these names means its own. */
type Names = Readonly<Record<string, string>>;
const itOf = (kind: string, fields: object = {}): Names => Object.fromEntries(Object.entries(NAMES[kind] ?? {}).filter(([name]) => !(name in fields)));

/** The parts that are drawn. The others are a sentence. */
const LOOKS: ReadonlySet<string> = new Set(["title", "columns", "actions", "show"]);
/** A name taken out of `it` that nothing uses: `({ payment, user }) => payment.provider`. It says nothing wrong. */
function isUnused(run: Function, said: string): boolean {
  const text = String(run);
  const met = (name: string) => [...text.matchAll(new RegExp(`(?<![\\w$])${name.replace(/[$.*+?^{}()|[\]\\]/g, "\\$&")}(?![\\w$])(?:\\s*:\\s*([\\w$]+))?`, "g"))];
  const [first, ...more] = met(said.slice(said.lastIndexOf(".") + 1));
  if (!first || more.length || /[.["'`]\s*$/.test(text.slice(0, first.index))) return false;
  return first[1] === undefined || met(first[1]).length === 1;
}
/** What fields mean, and which of their values are bad. */
const meanings = (fields: Fields): MeaningsJson => Object.fromEntries(Object.entries(fields).map(([name, schema]) => [name, asKept(meaningOf(schema)) as MeaningJson]));
/** Nobody turned what a logger wrote into the units of Vigie: how to do it is said with them. */
const asLogged = (fields: Fields): MeaningsJson => { const said = meanings(fields); return Object.fromEntries(Object.entries(said).map(([name, meaning]) => { const times = scale(meaningOf(fields[name]!)); return [name, times === 1 ? meaning : { ...meaning, times }]; })); };
const asTold = (told: Told) => ({ ...toldJson(told), fields: meanings(told.fields) });
/** `{ as: ms(), bad: { above: 2 } }`, and not a group of the log that has fields by these names. */
function valueOf(held: object): Schema | undefined {
  const { as, bad, ...others } = held as { as?: unknown; bad?: unknown };
  if (Object.keys(others).length || (as === undefined && bad === undefined) || (as !== undefined && !isSchema(as))) return undefined;
  const isLimit = typeof bad === "object" && bad !== null && !isSchema(bad) && Object.entries(bad).every(([name, limit]) => (name === "above" || name === "below") && typeof limit === "number");
  const isValues = Array.isArray(bad) && bad.every((one) => typeof one !== "object");
  return bad === undefined || typeof bad === "boolean" || isValues || isLimit ? read(as as Schema | undefined, bad as MatchJson) : undefined;
}
/** The fields of a log by their path: `{ payment: { amount } }` is "payment.amount", and `{ tools: [{ ms }] }` is "tools[].ms". */
const inside = (fields: object, before = ""): Fields =>
  Object.fromEntries(Object.entries(fields).flatMap(([name, held]): [string, Schema][] => {
    const at = `${before}${name}`;
    const [each, under] = Array.isArray(held) ? [held[0] as object, `${at}[]`] : [held as object, at];
    const value = isSchema(each) ? each : valueOf(each);
    return value ? [[under, value]] : Object.entries(inside(each, `${under}.`));
  }));

class Collector {
  #app: { -readonly [K in keyof AppJson]: AppJson[K] };
  #code = new Map<string, Function>();
  #components = new Map<string, { used: object; path: string }>();
  #problems: Collected["problems"] = [];
  /** The one being read, and where it goes. */
  #one: object | undefined;
  #at = "";
  #told: Map<string, Told>;
  #fields = new Map<string, Fields>();

  constructor({ told, defined, around }: Written) {
    this.#told = new Map([...told].map((one) => [one.id, one]));
    this.#app = { format: 1, events: Object.fromEntries([...this.#told].map(([id, one]) => [id, asTold(one)])), around: meanings(Object.assign({}, ...around) as Fields), jobs: {}, routes: {}, errors: {}, entities: {}, actions: {}, alerts: {}, flows: {}, screens: {}, components: {}, comments: {} };
    const all = [...defined] as Definition[];
    for (const one of all) if (one.vigie === "job" || one.vigie === "route") this.#within(one, () => this.#fields.set(`${one.vigie}:${nameOf(one.id)}`, (one.options as { fields?: Fields }).fields ?? {}));
    for (const one of all) this.#within(one, () => this.#define(one));
  }

  done(): Collected {
    // Without the keys that were left out, so that two equal definitions are the same text.
    return { app: JSON.parse(JSON.stringify(this.#app)) as AppJson, code: this.#code, components: this.#components, fields: this.#fields, problems: this.#problems };
  }

  /** One that is wrong says so, and the others are still read. */
  #within(one: Definition, run: () => void) {
    this.#one = one;
    try {
      run();
    } catch (error) {
      const { message, fix } = error instanceof Mistake ? error : { message: `Something in it is not what it takes: ${(error instanceof Error ? error.message : String(error)).replace(/ \(In '.*$/s, "")}`, fix: "Your editor underlines it." };
      const at = `${SECTIONS[one.vigie as keyof typeof SECTIONS] ?? one.vigie}/${typeof one.id === "string" ? one.id : "?"}`;
      if (!this.#problems.some(({ of, says }) => of === one && says === message)) this.#problem(at, message, fix);
    }
  }
  #problem(at: string, says: string, fix: string) {
    this.#problems.push({ at, says, fix, of: this.#one });
  }
  /** The same definition met twice is one. Two different ones with one name are a mistake. */
  #keep<S extends Section>(section: S, id: string, json: NonNullable<AppJson[S]>[string]) {
    const all = (this.#app[section] ??= {}) as Record<string, unknown>;
    const known = all[id];
    if (known && JSON.stringify(known) !== JSON.stringify(json)) this.#problem(`${section}/${id}`, "Two different definitions have this name.", "Keep one, or rename one of them.");
    else all[id] = json;
  }

  #define({ vigie, id, options }: Definition) {
    if (typeof id === "object" && id !== null && !Array.isArray(id) && !("~vigie" in id)) throw new Mistake("This is how version 1 wrote it.", 'Import it from "@vigiejs/sdk/v1", or let `vigie upgrade` write it as today.');
    const name = vigie === "event" ? (id as SaidEvent)["~vigie"].id : nameOf(id);
    const at = (this.#at = `${SECTIONS[vigie as keyof typeof SECTIONS]}/${name}`);
    switch (vigie) {
      case "event": {
        const told = (id as SaidEvent)["~vigie"];
        const { events } = this.#app as unknown as { events: Record<string, EventJson> };
        events[name] = { ...events[name]!, ...asTold(told), ...this.#shown(options, "log", itOf("event", told.fields), at) };
        return;
      }
      case "log": {
        const { fields } = options as { fields?: object };
        if (!/^[^\s*.[\]]+(\.[^\s*.[\]]+)*$/.test(name)) throw new Mistake(`"${name}" is not a field that a log carries.`, 'Give its name, such as "payment" or "payment.refund".');
        return this.#keep("logs", name, { ...this.#shown(options, "log", {}, at), fields: fields && asLogged(inside(fields)) } satisfies LogJson);
      }
      case "job": {
        const { fields, every, at: time, timezone, days, monthDay, within, issue } = options as { fields?: Fields; every?: Duration; at?: string; timezone?: string; days?: readonly Weekday[]; monthDay?: number; within?: Duration; issue?: JobJson["problem"] };
        const json: JobJson = { ...this.#shown(options, "run", itOf("job", fields), at), fields: fields && meanings(fields), within, problem: issue, clock: every ? { every } : time ? { at: time, timezone, on: days, monthDay } : undefined };
        return this.#keep("jobs", name, json);
      }
      case "route": {
        const { fields, within } = options as { fields?: Fields; within?: Duration };
        return this.#keep("routes", name, { ...this.#shown(options, "request", itOf("route", fields), at), fields: fields && meanings(fields), within } satisfies RouteJson);
      }
      case "error": {
        const { why, fix, issue } = options as { why?: string | It; fix?: string | It; issue?: false };
        const it = itOf("error");
        return this.#keep("errors", name, { ...this.#shown(options, "issue", it, at), why: this.#said("why", why, it), fix: this.#said("fix", fix, it), problem: issue } satisfies ErrorJson);
      }
      case "entity":
        return this.#entity(name, options, at);
      case "action":
        return this.#action(name, options);
      case "alert":
        return this.#keep("alerts", name, this.#alert(options as AlertOptions));
      case "flow": {
        const { follow, within, steps, ends } = options as { follow?: Definition | "visit" | "user"; within?: Duration; steps: Steps; ends?: readonly { on: unknown; as: string; id?: It; where?: object }[] };
        return this.#keep("flows", name, { ...kept(options), follow: typeof follow === "object" ? { entity: nameOf(follow.id) } : follow, within, steps: this.#steps(steps), ends: ends?.map(({ as, ...end }) => ({ ...this.#way(end), as })) } satisfies AppFlowJson);
      }
      case "screen":
        return this.#keep("screens", name, this.#show(name as ScreenName, (options as { show: Looks["show"] }).show!, itOf("event"), at));
      case "project":
        return this.#project(name, options as ProjectOptions);
    }
  }

  // ── What each one becomes ────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Runs one part of a definition. It is read once, with no values: a condition in it is always true, so half of what was
   * written would never be seen. What it read and does not give back says so.
   */
  #over<T>(part: string, run: (it: never) => T, names: Names): T {
    const read: Read = new Map();
    const given = run(refs("", names, read) as never);
    const shown = shownIn(given);
    for (const [at, { said, times }] of read) {
      if (times <= (shown.get(at) ?? 0) || isUnused(run, said)) continue;
      this.#problem(`${this.#at}.${part}`, `\`${said}\` is read in \`${part}\` but not shown.`, `A definition has no values yet: ${LOOKS.has(part) ? "say `bad` on the field, or use a component" : "write it without a condition"}.`);
    }
    return given;
  }
  #said = (part: string, says: string | It | undefined, names: Names): TextJson | undefined => (says === undefined ? undefined : textJson((typeof says === "function" ? this.#over(part, says, names) : says) as Said));

  #shown(options: object, screen: ScreenName, it: Names, at: string) {
    const { title, columns, actions, show } = options as Shown;
    return {
      ...kept(options),
      title: this.#said("title", title, it),
      columns: columns && facts(this.#over("columns", columns, it) as Record<string, Said>),
      actions: actions && this.#blocks(this.#over("actions", actions, it) as readonly Block[], `${at}.actions`),
      show: show && this.#show(screen, show, it, at),
    };
  }

  #entity(id: string, options: object, at: string) {
    const { of, ids, fields, link, load } = options as { of?: object; ids?: AppEntityJson["ids"]; fields?: Fields; link?: It; load?: Function };
    const it: Names = {};
    const camel = id.replace(/[^a-z0-9]+(\w)/gi, (_, letter: string) => letter.toUpperCase());
    // Described with fields of ours, it says what they are.
    const known = Object.fromEntries(Object.entries(of && typeof of === "object" ? of : {}).filter((each): each is [string, Schema] => isSchema(each[1])));
    const all = { ...known, ...fields };
    const json: AppEntityJson = {
      ...this.#shown(options, "entity", it, at),
      ids: [...(ids ?? [`${id}.id`, `${camel}Id`, `${camel.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}_id`]), ...(ids?.some((held) => typeof held === "object" && held.in === "task.key") ? [] : [{ in: "task.key", as: `${id}:*` }])],
      fields: Object.keys(all).length ? meanings(all) : undefined,
      link: this.#said("link", link, it),
      load: load && this.#run(`entities/${id}/load`, load),
    };
    this.#keep("entities", id, json);
  }

  #action(id: string, options: object) {
    const { input = {}, permission, confirm, handler } = options as { input?: Fields; permission: AppActionJson["needs"]; confirm?: string; handler: (press: object) => unknown };
    const run = async (given: Record<string, unknown>, doing: object) => handler({ input: await checked(input, given), ...doing });
    const optional = Object.keys(input).filter((name) => fits(input[name]!, undefined));
    this.#keep("actions", id, { ...kept(options), needs: permission, confirm, does: this.#run(`actions/${id}/run`, run), input: meanings(input), optional: optional.length ? optional : undefined } satisfies AppActionJson);
  }
  #run(place: string, code: Function) {
    this.#code.set(place, code);
    return { code: true } as const;
  }

  #project(id: string, { names, redact, notify, app }: ProjectOptions) {
    if (this.#app.project && this.#app.project.id !== id) return this.#problem(`project/${id}`, `There is already a project here, "${this.#app.project.id}".`, "These files describe one project.");
    const patterns = redact?.patterns?.map(({ source, flags }) => ({ source, flags }));
    this.#app.project = { id, names, notify: notify as ProjectJson["notify"], app, redact: redact && { ...redact, patterns } };
  }

  // ── What happens, and what it is about ───────────────────────────────────────────────────────────────────────────

  /** The key of what is pointed at, whatever stands for it. */
  #which(on: unknown): WhichJson {
    if (typeof on === "string") return { key: `all:${on}` };
    if (typeof on === "object" && on !== null) {
      if ("~vigie" in on) return { key: `${(on as SaidEvent)["~vigie"].is}:${(on as SaidEvent)["~vigie"].id}` };
      if ("found" in on) return foundJson(on as Found);
      if ("vigie" in on) return { key: `${(on as Definition).vigie}:${nameOf((on as Definition).id)}` };
    }
    return { key: `job:${nameOf(on)}` };
  }
  #fieldsOf = (on: unknown, { key }: WhichJson): Fields => (typeof on === "object" && on !== null && "~vigie" in on ? (on as SaidEvent)["~vigie"].fields : (this.#fields.get(key) ?? {}));

  #steps = (steps: Steps): AppStepJson[] =>
    Object.entries(steps).map(([name, step]) => {
      const { on, id, where, ...more } = (typeof step === "object" && step !== null && "on" in step ? step : { on: step }) as { on: unknown; id?: It; where?: object };
      const [first, ...others] = (Array.isArray(on) ? on : [on]).map((one) => this.#way({ on: one, id, where }));
      if (!first) throw new Mistake(`Nothing does the step "${name}".`, "Say in `on` what does it.");
      return { name, ...first, or: others.length ? others : undefined, ...more };
    });
  /** One thing that happens, which one it is about, and only those that match. */
  #way({ on, id, where }: { on: unknown; id?: It; where?: object }) {
    const which = this.#which(on);
    const fields = this.#fieldsOf(on, which);
    return { on: which, id: this.#said("id", id, itOf(kindOf(which.key), fields)), where: where && filter(where, fields) };
  }

  #alert({ on, where, by, above, below, keep, than, per, over, atLeast, dividedBy, minus, for: hold, quiet, waiting, ...options }: AlertOptions): AlertJson {
    const limits = Object.entries({ above, below, keep }).filter(([, value]) => value !== undefined).map(([name]) => `\`${name}\``);
    if (limits.length > 1) throw new Mistake(`This alert has ${limits.length === 2 ? "two" : "three"} limits: ${limits.join(" and ")}.`, "Keep one, and write a second alert for the other.");
    const about = this.#which(on);
    const which = waiting ? queueOf(about) : about;
    const fields = this.#fieldsOf(on, which);
    const common = { ...kept(options), on: which, by: typeof by === "string" ? [by] : by, per, atLeast, for: hold, quiet };
    if (waiting) {
      if (measured(options, fields)[0] !== "count" || where || per || dividedBy || minus || keep !== undefined) throw new Mistake("`waiting` is what this alert measures, and it says something else beside it.", "Leave out the other measure, `where`, `per` and `keep`.");
      if (above === undefined && below === undefined) throw new Mistake("This alert has no limit.", "Say `above` or `below`.");
    }
    if (above === undefined && below === undefined && keep === undefined) {
      const every = which.check?.every;
      if (!every) throw new Mistake("This alert has no limit.", "Say `above`, `below` or `keep`.");
      // Two of the last three checks failed.
      return { ...common, measure: "count", where: { outcome: "failed" }, when: { above: 1 }, over: `${(plainLimit(every) as number) * 3}ms` };
    }
    const [said, field] = waiting ? [{ max: waiting === "oldest" ? "oldest" : "waiting" } as MeasureJson] : measured(options, fields);
    // A metric is sent in seconds, in bytes or as a part of one, and only the server knows which. The unit of the limit says how to read it.
    const read = which.key.startsWith("metric:") && !than && !dividedBy && !minus && typeof said === "object" ? readAs(above ?? below) : undefined;
    const measure = read ? ({ [Object.keys(said)[0]!]: read } as MeasureJson) : said;
    const against: ThanJson | undefined = typeof than === "object" ? { others: filter(than, fields) } : than;
    const second = dividedBy ?? minus;
    const other = second && this.#other(second);
    if (dividedBy && minus) throw new Mistake("This alert divides and takes away.", "Say `dividedBy` or `minus`.");
    if (second && (keep !== undefined || per || typeof than === "object")) throw new Mistake("A metric from two others takes a limit.", "Say `above` or `below`, without `per`. `than` takes a time.");
    const percent = Boolean(dividedBy) && !than && [above, below].some((value) => typeof value === "string" && value.endsWith("%"));
    const two = { ...(other && (dividedBy ? { dividedBy: other.half } : { minus: other.half })), ...(percent && { percent: true as const }) };
    // "15%" more than yesterday is a share of it, whatever is measured.
    const limit = (value: Limit) => (read === "size" ? round((plainLimit(value) as number) / 1_048_576) : than || !field || percent || (dividedBy && other?.field) ? plainLimit(value) : inUnit(value, fields[field]));
    const only = where && filter(where, fields);
    if (keep !== undefined) return { ...common, measure: measure === "count" ? { share: { outcome: "succeeded" } } : measure, where: only, when: { keep: plainLimit(keep) as number }, over: over ?? "30d" };
    const when = above === undefined ? { below: limit(below!), than: against } : { above: limit(above), than: against };
    return { ...common, measure, where: only, ...two, when, over: over ?? "5m" };
  }
  /** The second of two metrics: what it is on, and what it measures there. */
  #other({ on, where, ...options }: OtherOptions): { half: OtherOnJson; field?: string } {
    const which = this.#which(on);
    const fields = this.#fieldsOf(on, which);
    const [measure, field] = measured(options, fields);
    return { half: { on: which, measure, ...(where && { where: filter(where, fields) }) }, ...(field && { field }) };
  }

  // ── What screens are made of ─────────────────────────────────────────────────────────────────────────────────────

  #show(screen: ScreenName, show: NonNullable<Looks["show"]>, it: Names, at: string): BlockJson[] {
    const names: readonly string[] = SCREENS[screen] ?? [];
    const page = new Proxy({} as Record<string, Built>, {
      get: (_, name) => {
        // `...page`: all that Vigie draws here, but what is named elsewhere.
        if (name === Symbol.iterator) return () => [{ vigie: "block", block: "rest" }][Symbol.iterator]();
        if (typeof name === "string" && !names.includes(name)) this.#problem(at, `The ${screen} screen has no block "${name}".`, `It has: ${names.join(", ")}.`);
        return { vigie: "block", block: "built", name };
      },
    });
    // Under the name of the function a person wrote: its text says which names it uses.
    return this.#blocks(this.#over("show", Object.assign((given: never) => show(page as never, given), { toString: () => String(show) }), it), at);
  }

  #blocks = (items: readonly unknown[], at: string): BlockJson[] => items.flatMap((item, i) => this.#block(item, `${at}[${i}]`));

  #block(item: unknown, at: string): BlockJson | BlockJson[] {
    if (Array.isArray(item)) return { row: this.#blocks(item, at) };
    if (typeof item !== "object" || item === null) throw new Mistake("A screen is made of blocks.", "Give it `page.steps`, a card, a button, a link or a component.");
    if (!("vigie" in item)) return Object.entries(item as Record<string, readonly unknown[]>).map(([group, items]) => ({ group, items: this.#blocks(items, `${at}.${group}`) }));
    if (item.vigie !== "block") {
      const { vigie, id } = item as Definition;
      return (vigie === "entity" ? { entity: nameOf(id) } : vigie === "action" ? { action: nameOf(id) } : { flow: nameOf(id) }) as BlockJson;
    }
    const block = item as unknown as Built;
    switch (block.block) {
      case "built":
        return { built: block.name };
      case "rest":
        return { rest: [] };
      case "link":
        return { link: block.label, to: textJson(block.to) };
      case "card":
        return { entity: block.entity, id: textJson(block.of) };
      case "component":
        return { component: this.#component(block, at), props: given(block.props) };
      case "button": {
        const { action, input, values } = block;
        return { action, with: given(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, isRef(value) || !input[name] ? value : toKept(value, meaningOf(input[name]))]))) };
      }
    }
  }

  /** `() => import("./parcel-map")` says which file it is. Bundling it is for whoever sends the definitions. */
  #component(used: Extract<Built, { block: "component" }>, at: string) {
    const path = used.load.toString().match(/["'`]([^"'`]+)["'`]/)?.[1];
    if (!path) throw new Mistake("This component has no file.", 'Write component(() => import("./my-component"), { … }).');
    const name = path.replace(/\?.*$/, "").replace(/\.\w+$/, "").split("/").pop()!;
    const known = this.#components.get(name);
    if (known && known.path !== path) this.#problem(at, `Two components are called "${name}".`, "Rename one of the files.");
    this.#components.set(name, { used, path });
    return name;
  }
}

type Built =
  | { block: "built"; name: string }
  | { block: "rest" }
  | { block: "link"; label: string; to: Said }
  | { block: "card"; entity: string; of: Said }
  | { block: "component"; load: Function; props: Record<string, unknown> }
  | { block: "button"; action: string; input: Fields; values: Record<string, unknown> };
type ProjectOptions = { names?: Record<string, string>; redact?: { attributes?: readonly string[]; paths?: readonly string[]; patterns?: readonly RegExp[] }; notify?: object; app?: Record<string, string> };
type Steps = Readonly<Record<string, unknown>>;
type OtherOptions = { on: unknown; where?: object } & Record<string, unknown>;
type AlertOptions = { on: unknown; where?: object; dividedBy?: OtherOptions; minus?: OtherOptions; by?: string | readonly string[]; per?: AlertJson["per"]; above?: Limit; below?: Limit; keep?: Limit; than?: Exclude<ThanJson, object> | object; over?: Duration; atLeast?: number; for?: Duration; quiet?: AlertJson["quiet"]; waiting?: "oldest" | "count" } & Record<string, unknown>;

const isSchema = (value: unknown): value is Schema => typeof value === "object" && value !== null && "~standard" in value;
const kindOf = (key: string) => key.slice(0, key.indexOf(":"));
const listed = (names: string | readonly string[] | undefined) => (typeof names === "string" ? [names] : names);
const facts = (values: Record<string, Said>): FactsJson => Object.fromEntries(Object.entries(values).map(([label, value]) => [label, isRef(value) ? refJson(value) : textJson(value)]));
const given = (values: Record<string, unknown>): Record<string, GivenJson> => Object.fromEntries(Object.entries(values).map(([name, value]) => {
  if (isRef(value)) return [name, refJson(value)];
  if (shownIn(value).size) throw new Mistake(`\`${name}\` holds a value that is not known yet inside something else.`, "Give each value under a name of its own.");
  return [name, { value }];
}));

/** The words of a definition, and nothing else of its options. */
function kept(options: object): KeptJson & { notify?: readonly string[] } {
  const { label, icon, description, good, owner, group, notify } = options as Shown;
  return Object.fromEntries(Object.entries({ label, icon, description, good, owner, group, notify: listed(notify) }).filter(([, value]) => value !== undefined));
}

/** A button on one page, or one that has several names, is one of all the clicks: a key is one name. */
function foundJson({ found, name, only = {}, check }: Found): WhichJson {
  if (found === "click" && (Array.isArray(name) || !name)) return { key: "all:clicks", only: { ...(Array.isArray(name) && { name: name as string[] }), ...only } as FilterJson };
  return { key: `${found}:${nameOf(name)}`, ...(Object.keys(only).length && { only: only as FilterJson }), ...(check && { check }) };
}

const MEASURES = ["p50", "p75", "p95", "p99", "avg", "min", "max", "sum"] as const;
/** What is measured, and the field whose unit the limit is in. */
function measured(options: Record<string, unknown>, fields: Fields): [MeasureJson, field?: string] {
  for (const name of MEASURES) if (typeof options[name] === "string") return [{ [name]: options[name] } as MeasureJson, options[name]];
  if (typeof options.unique === "string") return [{ uniq: options.unique }];
  if (typeof options.share === "object") return [{ share: filter(options.share!, fields) }];
  return ["count"];
}

/** How the jobs of one kind wait. Their figures carry the kind of the job, and never the name of the queue. */
function queueOf({ key }: WhichJson): WhichJson {
  if (key === "all:jobs") return { key: "all:queues" };
  if (key.startsWith("job:")) return { key: "all:queues", only: { job: key.slice("job:".length) } };
  throw new Mistake("Only a job waits.", "Put the alert on a job, or on \"jobs\" for all of them.");
}
/** The amount of a metric, in the kind of unit that its limit has. */
const readAs = (limit: Limit | undefined) => (typeof limit !== "string" || limit === "usual" ? undefined : limit.endsWith("%") ? "percent" : limit.endsWith("B") ? "size" : "time");

/** `{ total: { above: 100 }, method: "card" }`, in the units of Vigie. */
const filter = (where: object, fields: Fields): FilterJson =>
  Object.fromEntries(Object.entries(where).map(([name, match]: [string, unknown]) => {
    if (typeof match !== "object" || match === null || Array.isArray(match) || !("above" in match || "below" in match)) return [name, match];
    return [name, Object.fromEntries(Object.entries(match).map(([side, limit]) => [side, inUnit(limit as Limit, fields[name])]))];
  })) as FilterJson;

function fits(schema: Schema, value: unknown): boolean {
  const result = schema["~standard"].validate(value);
  return !(result instanceof Promise) && !result.issues;
}
/** What a person gave, back in the unit your code uses, and as your schemas make it. */
async function checked(input: Fields, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(input)) {
    const value = values[name];
    const result = await schema["~standard"].validate(typeof value === "number" ? round(value / scale(meaningOf(schema))) : value);
    if (result.issues) throw new Error(`${name}: ${result.issues[0]?.message ?? "This is not what it takes."}`);
    out[name] = result.value;
  }
  return out;
}
