import { type Permission, type ProjectPermission } from "../access/permissions.ts";
import { type AppJson, type ProjectJson } from "../../sdk/json/index.ts";
import { understood } from "./understood.ts";
import { askedIn, askedOf } from "./written.ts";

type Kind = Exclude<keyof AppJson, "format" | "project">;
export type Change = {
  /** "alerts/late", or "project/notify" for a part of the project. */
  at: string;
  does: "add" | "change" | "remove";
  /** Which parts of it differ. */
  parts?: string[];
  /** The rights it takes, the same as by hand on screen. */
  needs: ProjectPermission[];
};

/** Nobody does through code what they may not do on screen. */
const NEEDS: Record<Kind, ProjectPermission> = {
  events: "dashboards:write",
  logs: "dashboards:write",
  around: "dashboards:write",
  comments: "dashboards:write",
  flows: "dashboards:write",
  screens: "dashboards:write",
  components: "dashboards:write",
  entities: "dashboards:write",
  jobs: "issues:write",
  routes: "issues:write",
  errors: "issues:write",
  alerts: "alerts:write",
  // It gives others something new they can do to the app.
  actions: "project:manage",
};
const OF_PROJECT: Record<Exclude<keyof ProjectJson, "id" | "status">, ProjectPermission> = { names: "project:manage", redact: "project:manage", app: "project:manage", notify: "channels:manage" };
const KINDS = Object.keys(NEEDS) as Kind[];

/** What differs between two versions, one line for each definition. */
export function changes(from: AppJson, to: AppJson): Change[] {
  const allowed = new Set(askedOf(understood(from), from).map(({ text }) => text));
  const means = understood(to);
  const written = (value: unknown) => new Set(askedIn(value, means).flatMap(({ right, text }) => (allowed.has(text) ? [] : [right])));
  return [
    ...KINDS.flatMap((kind) => {
      const [before = {}, after = {}] = [from[kind], to[kind]] as Partial<Record_>[];
      return [...differing(before, after), ...(kind === "logs" ? moved(before, after) : [])].map((change) => ({ ...change, at: `${kind}/${change.at}`, needs: [...needs(kind, (after[change.at] ?? before[change.at]!) as object), ...written(after[change.at])] }));
    }),
    ...differing(without(from.project), without(to.project)).map((change) => ({ ...change, at: `project/${change.at}`, needs: [OF_PROJECT[change.at as keyof typeof OF_PROJECT] ?? "project:manage"] })),
  ];
}
/** The rights it takes to say whose "alerts/late" is, or whose "project": the same as to change it. */
export function needsOf(app: AppJson, at: string): ProjectPermission[] {
  if (at === "project") return Object.keys(without(app.project)).map((part) => OF_PROJECT[part as keyof typeof OF_PROJECT] ?? "project:manage");
  const kind = at.slice(0, at.indexOf("/")) as Kind;
  // Whose a signal of V1 was: nothing of it is in use any more, so it is let go without a right.
  if (!Object.hasOwn(NEEDS, kind)) return [];
  return [...needs(kind, (app[kind]?.[at.slice(at.indexOf("/") + 1)] ?? {}) as object)];
}
/** Whoever defines a button gives others its right, so they must hold it. */
const needs = (kind: Kind, value: object): Set<ProjectPermission> => new Set([NEEDS[kind], ...("needs" in value && value.needs ? [value.needs as Permission as ProjectPermission] : [])]);
const without = ({ id: _, ...parts }: ProjectJson = { id: "" }) => Object.fromEntries(Object.entries(parts).filter(([, value]) => !isEmpty(value)));
const isEmpty = (value: unknown): boolean => value === undefined || (typeof value === "object" && value !== null && Object.values(value).every(isEmpty));

type Record_ = Readonly<Record<string, unknown>>;
function differing(from: Record_, to: Record_): Omit<Change, "needs">[] {
  return [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((id): Omit<Change, "needs">[] => {
    if (!Object.hasOwn(to, id)) return [{ at: id, does: "remove" }];
    if (!Object.hasOwn(from, id)) return [{ at: id, does: "add" }];
    if (same(from[id], to[id])) return [];
    const [before, after] = [from[id] as Record_, to[id] as Record_];
    const parts = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter((part) => !same(before[part], after[part]) && !/^\d+$/.test(part));
    return [{ at: id, does: "change", ...(parts.length && { parts }) }];
  });
}
/** The first of two titles is the one shown, so their order says something. The first that stands elsewhere, unless it changed as well. */
function moved(from: Record_, to: Record_): Omit<Change, "needs">[] {
  const [before, after] = [Object.keys(from).filter((id) => Object.hasOwn(to, id)), Object.keys(to).filter((id) => Object.hasOwn(from, id))];
  const id = after.find((one, i) => one !== before[i]);
  return id === undefined || !same(from[id], to[id]) ? [] : [{ at: id, does: "change", parts: ["order"] }];
}
/** Written the same, whatever the order of its keys. */
const same = (a: unknown, b: unknown) => Bun.deepEquals(plain(a), plain(b));
const plain = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
