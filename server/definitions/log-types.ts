import { type Kinds, ownIn, valueOf } from "../lib/field-kinds.ts";

/**
 * What the logs of an app carry, as the types of `defineLogRenderer`: names and what kind of value each is, and never a value.
 * The server makes it from what was sent, and `vigie types` keeps it in a file. It asks nobody for anything.
 */

/** `"number"`, `"number | string"`, a list of one shape, or what is under a name. `[id]` stands for every name that is an id. */
export type Shape = string | readonly [Shape] | { readonly [name: string]: Shape };
type Group = { readonly [name: string]: Shape };
export type Seen = { environment: string; days: number; shape: Group };
export const LOG_TYPES = "vigie-logs.d.ts";

const ID = "[id]";
const ANY = "unknown";
const DEEPEST = 6;
/** Things of a list that are looked at: they are alike. */
const OF_A_LIST = 50;
/** More names of one shape than anybody writes by hand: a map by country, by article. */
const MOST_ALIKE = 60;

const isList = (shape: Shape): shape is readonly [Shape] => Array.isArray(shape);
export const isGroup = (shape: Shape | undefined): shape is Group => typeof shape === "object" && !Array.isArray(shape);
const byName = (a: string, b: string) => Number(a === ID) - Number(b === ID) || (a < b ? -1 : a > b ? 1 : 0);
const sorted = (group: Group): Group => Object.fromEntries(Object.entries(group).toSorted(([a], [b]) => byName(a, b)));
const same = (a: Shape, b: Shape) => typesOf({ a }) === typesOf({ a: b });

/** Two values under one name. */
export function both(a: Shape, b: Shape): Shape {
  if (isGroup(a) && isGroup(b)) return sorted({ ...a, ...b, ...Object.fromEntries(Object.keys(a).filter((name) => Object.hasOwn(b, name)).map((name) => [name, both(a[name]!, b[name]!)])) });
  if (isList(a) && isList(b)) return [both(a[0], b[0])];
  // What has something under it is written by what it has: the other is a log that said less.
  if (typeof a !== "string") return a;
  if (typeof b !== "string") return b;
  return a === ANY ? b : b === ANY ? a : [...new Set([...a.split(" | "), ...b.split(" | ")])].toSorted().join(" | ");
}

/** An id, an address, a key: a name that is a value. `sha256` and `address1` are names. */
const isValue = (name: string) => name.length > 48 || /^\d+$|[@\s/:]|[-_.]\d{3,}$/.test(name) || (/\d/.test(name) && /^[\da-f]{8,}$|^[\da-f]{8}-[\da-f]{4}-|^[A-Za-z]{0,8}[-_]?(?=[\dA-Za-z]*\d[A-Za-z]+\d)[\dA-Za-z]{12,}$/i.test(name));
/** Of a map by id, what each one holds is said once. */
function folded(group: Group): Group {
  const names = Object.keys(group);
  const [first] = names;
  const all = names.length > MOST_ALIKE && names.every((name) => same(group[name]!, group[first!]!));
  const alike = (name: string) => name.replace(/\d+/g, "0");
  const sure = new Set(names.filter(isValue).map(alike));
  // Beside `lamp-1037`, `lamp-3` is one too.
  const ids = names.filter((name) => name !== ID && (all || isValue(name) || sure.has(alike(name))));
  const areIds = new Set(ids);
  if (!ids.length && !(Object.hasOwn(group, ID) && names.length > 1)) return sorted(group);
  const rest = names.filter((name) => !areIds.has(name) && name !== ID);
  const each = [...ids, ...(Object.hasOwn(group, ID) ? [ID] : [])].map((name) => group[name]!).reduce(both);
  // TypeScript wants every name to fit what is said of any.
  return sorted({ ...Object.fromEntries(rest.map((name) => [name, group[name]!])), [ID]: rest.length ? ANY : isGroup(each) ? folded(each) : each });
}

function shapeOfValue(value: unknown, deep = 0): Shape | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "object") return typeof value;
  if (deep > DEEPEST) return ANY;
  if (Array.isArray(value)) return [value.slice(0, OF_A_LIST).flatMap((one) => shapeOfValue(one, deep + 1) ?? []).reduce(both, ANY)];
  return folded(Object.fromEntries(Object.entries(value).flatMap(([name, held]) => { const shape = shapeOfValue(held, deep + 1); return shape ? [[name, shape]] : []; })));
}

type Tree = Map<string, Shape | Tree>;
/** Paths, as what is under each name. Built in place: an app that writes ids in its names sends thousands of them. */
function treeOf(paths: ReadonlyMap<string, Shape>): Group {
  const root: Tree = new Map();
  for (const [path, shape] of paths) {
    const names = path.split(".").map((name) => name || "_");
    const last = names.pop()!;
    let at: Tree | undefined = root;
    for (const name of names) {
      const held: Shape | Tree | undefined = at.get(name);
      if (held instanceof Map) at = held;
      // What has something under it is written by what it has. A list has already.
      else if (held === undefined || typeof held === "string") { const under: Tree = new Map(); at.set(name, under); at = under; }
      else { at = undefined; break; }
    }
    const held = at?.get(last);
    if (at && !(held instanceof Map)) at.set(last, held === undefined ? shape : both(held, shape));
  }
  const group = (tree: Tree): Group => Object.fromEntries([...tree].map(([name, held]) => [name, held instanceof Map ? group(held) : held]));
  return group(root);
}

/** What these logs carry. A name with dots leads somewhere, as it does in `it`. */
export function shapeOf(logs: readonly { attrs: Readonly<Record<string, string>>; kinds?: Kinds }[]): Group {
  const all = new Map<string, Shape>();
  for (const { attrs, kinds = {} } of logs) for (const [path, sent] of Object.entries(attrs)) {
    const { is, text } = valueOf(sent, ownIn(kinds, path));
    // What is in a text of JSON has no path of its own, so nothing under it can be drawn.
    const shape = is === "null" ? undefined : is === "list" ? shapeOfValue(JSON.parse(text)) : is === "object" ? ANY : is === "flag" ? "boolean" : is === "number" ? "number" : "string";
    // An address has dots of its own: what comes after its first one is no name either.
    const name = path.replace(/[^.]*@.*$/, ID);
    if (shape) all.set(name, all.has(name) ? both(all.get(name)!, shape) : shape);
  }
  const root = treeOf(all);
  const under = (group: Group): Group => folded(Object.fromEntries(Object.entries(group).map(([name, held]) => [name, isGroup(held) ? under(held) : held])));
  // At the top, a name that is a value is one that no code can speak of.
  return sorted(Object.fromEntries(Object.entries(root).filter(([name]) => name !== "vigie" && !isValue(name)).map(([name, held]) => [name, isGroup(held) ? under(held) : held])));
}

/** What the first holds and the second does not say, by its path. A kind that is no longer the same counts. */
export function missing(now: Group, was: Group, at = ""): string[] {
  return Object.entries(now).flatMap(([name, shape]) => {
    const before = was[name];
    if (before === undefined) return Object.hasOwn(was, ID) ? [] : [at + name];
    return isGroup(shape) && isGroup(before) ? missing(shape, before, `${at}${name}.`) : same(both(before, shape), before) ? [] : [at + name];
  });
}

// ── The file ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const nameIn = (name: string) => (name === ID ? "[id: string]" : /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));
function written(shape: Shape, indent: string): string {
  if (isList(shape)) { const [one] = shape; return `${typeof one === "string" && one.includes("|") ? `(${one})` : written(one, indent)}[]`; }
  if (typeof shape === "string") return shape;
  const names = Object.keys(shape);
  return names.length ? `{\n${names.map((name) => `${indent}  ${nameIn(name)}: ${written(shape[name]!, `${indent}  `)};`).join("\n")}\n${indent}}` : "{}";
}
export const typesOf = (shape: Group, days = 7, sdk = "@vigiejs/sdk") => `// Written by \`vigie types\` from what your app sent in the last ${days} days, for defineLogRenderer. Commit it, and do not edit it:
// what your app does not send yet goes in \`interface LogFields\`, which is yours.
import "${sdk}";

declare module "${sdk}" {
  interface SeenLogFields ${written(sorted(shape), "  ")}
}
`;

/** What such a file says, however an editor laid it out since. Undefined: it is not one. */
export function shapeIn(file: string): Group | undefined {
  const [, body] = /interface\s+SeenLogFields\s*(\{[\s\S]*)$/.exec(file.replace(/^\s*\/\/.*$/gm, "")) ?? [];
  if (!body) return undefined;
  const words = body.match(/"(?:[^"\\]|\\.)*"|\[id: string\]|\[\]|[\w$]+|[{}():|;,]/g) ?? [];
  let at = 0;
  const typed = (): Shape => {
    let shape: Shape;
    if (words[at] === "{") shape = group();
    else if (words[at] === "(") { at++; shape = union(); at++; } else shape = words[at++] ?? ANY;
    while (words[at] === "[]") { at++; shape = [shape]; }
    return shape;
  };
  const union = (): Shape => { let shape = typed(); while (words[at] === "|") { at++; shape = both(shape, typed()); } return shape; };
  const group = (): Group => {
    const held: Record<string, Shape> = {};
    at++;
    while (at < words.length && words[at] !== "}") {
      const name = words[at++]!;
      if (words[at] !== ":") continue;
      at++;
      held[name === "[id: string]" ? ID : name.startsWith('"') ? (JSON.parse(name) as string) : name] = union();
    }
    at++;
    return held;
  };
  return sorted(group());
}
