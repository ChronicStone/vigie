import { type AnyEntity } from "./entity.ts";
import { type HoleJson, type ManifestJson, type Problem, type QueryJson, type SelectionJson, type SignalJson, type SqlJson } from "../../sdk/json/index.ts";
import { isRef, refJson } from "../../sdk/ref.ts";
import { isSql, type QuestionNode, type SelectionNode, type SourceNode, type SqlNode } from "./node.ts";

type NamedSource = Exclude<SourceNode, { is: "built-in" }>;
type Kind = Exclude<{ [K in keyof ManifestJson]: ManifestJson[K] extends Readonly<Record<string, unknown>> ? K : never }[keyof ManifestJson], undefined>;
const CODE = { code: true } as const;

/** Writes SDK values as JSON. Values point at each other; here each one gets its name, and is written once. */
export class Writer {
  /** `entity` writes a thing that a flow follows, and gives its name. */
  constructor(readonly entity: (entity: AnyEntity) => string) {}

  readonly kept: { [K in Kind]: Record<string, ManifestJson[K][string]> } = { signals: {}, flows: {}, entities: {}, probes: {}, dashboards: {}, monitors: {}, schedules: {}, actions: {}, jobs: {}, routes: {}, errors: {}, screens: {}, components: {} };
  /** Your functions, by where they are used: "actions/ship-again/run". They stay in your app. */
  readonly code = new Map<string, Function>();
  readonly problems: Problem[] = [];
  /** Put in front of every id while a plugin is being written: "courier/". */
  prefix = "";
  #names = new Map<NamedSource, string>();

  question(question: QuestionNode): QueryJson {
    if (isSql(question)) return this.#sql(question);
    const { source, where, ...rest } = question;
    return { ...this.selection({ source, where }), ...known(rest) };
  }

  selection({ source, where }: SelectionNode): SelectionJson {
    return { from: this.source(source), where: where.length ? where.map((condition) => (isSql(condition) ? this.#sql(condition) : known(condition))) : undefined };
  }

  /** The name of a source. The first time it is met, the source is written too, so what is used comes along without being exported. */
  source(source: SourceNode): string {
    if (source.is === "built-in") return source.id;
    const known = this.#names.get(source);
    if (known) return known;
    // A metric is a fact of the app: it has the same name for everybody.
    const name = source.id.startsWith("metric:") ? source.id : `${this.prefix}${source.id}`;
    this.#names.set(source, name);
    if (source.is === "flow") this.#flow(name, source);
    else this.#signal(name, source);
    return name;
  }

  /** The same thing met twice is one thing. Two things with one name are a mistake. */
  keep<K extends Kind>(kind: K, name: string, json: ManifestJson[K][string]) {
    const all: Record<string, unknown> = this.kept[kind];
    const known = all[name];
    if (known && !same(known, json)) this.problem(`${kind.replace(/ies$/, "y").replace(/s$/, "")} "${name}"`, "Two different definitions have this id.", "Rename one of them.");
    else all[name] = json;
  }

  run(place: string, code: Function) {
    this.code.set(place, code);
    return CODE;
  }

  problem(at: string, says: string, fix: string) {
    this.problems.push({ at, says, fix });
  }

  #sql({ texts, holes }: SqlNode): SqlJson {
    return { $sql: { texts, holes: holes.map((hole): HoleJson => ("source" in hole ? this.selection(hole) : hole)) } };
  }

  #signal(name: string, { of, fields, title, probe }: Extract<SourceNode, { is: "signal" }>) {
    const signal: SignalJson = { ...this.selection(of), fields, title };
    const known = this.kept.signals[name];
    // One metric can be read with other fields somewhere else. It is still one metric.
    const agree = name.startsWith("metric:") && known && Object.keys(fields).every((key) => !known.fields[key] || same(known.fields[key], fields[key]));
    if (agree) this.kept.signals[name] = { ...known, fields: { ...known.fields, ...fields } };
    else this.keep("signals", name, signal);
    if (probe) this.keep("probes", name.replace("probe:", ""), probe);
  }

  #flow(name: string, { by, start, steps, title, jobs }: Extract<SourceNode, { is: "flow" }>) {
    this.keep("flows", name, { by, start: this.selection(start), steps: steps.map((step) => ({ ...step, on: this.selection(step.on) })), title, jobs: jobs && { ...jobs, entity: this.entity(jobs.entity) } });
  }
}

/** A filter as data, with each reference as the place it names. */
const known = <T>(value: T): T => (isRef(value) ? refJson(value) : Array.isArray(value) ? value.map(known) : typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, known(each)])) : value) as T;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
