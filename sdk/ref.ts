import { type RefJson, type TextJson } from "./json/index.ts";

declare const holds: unique symbol;
const path: unique symbol = Symbol.for("vigie.ref");

/**
 * A value that is known later: the amount of this run, the id in this address. It is written when definitions are read,
 * and filled in when somebody looks. In a template it becomes part of the sentence.
 */
export interface Ref<T = unknown> {
  readonly [path]: string;
  /** Exists for the compiler only. */
  readonly [holds]?: T;
}

type IsAny<T> = 0 extends 1 & T ? true : false;
type Method = (...args: never) => unknown;
/** A date of any library: `Date`, Luxon, Temporal. It is one value, not an object to look into. */
type Dated = { toISOString(): string } | { toISO(): string | null } | { epochMilliseconds: number };
export type Single = string | number | bigint | boolean | symbol | null | undefined | Dated | readonly unknown[];
/** What has something under it. Of a value that is one of several, a card or a transfer, all that any of them has. */
export type Group<T> = AllOf<Exclude<NonNullable<T>, Single>>;
type NamesOf<T> = T extends unknown ? keyof T : never;
type AllOf<T> = [NamesOf<T>] extends [keyof T] ? T : { [K in NamesOf<T>]: T extends unknown ? (K extends keyof T ? T[K] : never) : never };
/** What a row or a payload holds, without its methods and what its library keeps on it. */
export type Own<T> = { [K in keyof T as K extends string ? (K extends `$${string}` | "stack" | "cause" ? never : IsAny<T[K]> extends true ? K : NonNullable<T[K]> extends Method ? never : K) : never]: T[K] };

/** What somebody says it is, and not what the rest of the line makes of it. As `NoInfer`, which leaves its mark on a type and in each message. */
export type Told<T> = [T][T extends unknown ? 0 : never];

/** The same shape, with a reference in place of each value. */
export type Refs<T> =
  /** Of something nobody typed: any name leads somewhere. */
  unknown extends T ? any
  : [NonNullable<T>] extends [Single] ? Ref<T>
  : { readonly [K in keyof Own<Group<T>>]-?: Refs<Own<Group<T>>[K]> };

const OPEN = "\u0002";
const CLOSE = "\u0003";
const REFS = new RegExp(`${OPEN}([^${CLOSE}]*)${CLOSE}`, "g");

/** What was read of a definition's `it`: each value by where it is kept, the name it was asked by, and how many times. */
export type Read = Map<string, { said: string; times: number }>;
const note = (read: Read, at: string, said: string, times: number) => void read.set(at, { said, times: (read.get(at)?.times ?? 0) + times });

/** `names` are what the first word stands for where it is kept: a run's `id` is the event's "task.id". */
export function refs<T>(at = "", names: Readonly<Record<string, string>> = {}, read?: Read, said = at): Refs<T> {
  const spoken = () => `${OPEN}${at}${CLOSE}`;
  return new Proxy(Object.freeze({}), {
    get: (_, key) => {
      if (key === path) return at;
      if (key === Symbol.toPrimitive || key === "toString" || key === "toJSON") return spoken;
      if (typeof key === "symbol") return undefined;
      const [next, name] = at ? [`${at}.${key}`, `${said}.${key}`] : [names[key] ?? key, key];
      // Who goes further did not read this one.
      if (read && at) note(read, at, said, -1);
      if (read) note(read, next, name, 1);
      return refs(next, names, read, name);
    },
    has: (_, key) => key === path,
  }) as Refs<T>;
}

export const isRef = (value: unknown): value is Ref => typeof value === "object" && value !== null && path in value;
export const nameOfRef = (ref: Ref) => ref[path];
export const refJson = (ref: Ref): RefJson => ({ ref: ref[path] });

/** What may be said: a sentence, a value, or a sentence with values in it. */
export type Said = string | Ref;
/** Cuts a sentence at its references. */
export function textJson(said: Said): TextJson {
  const text = `${said as string}`;
  const parts = text.split(REFS).map((part, i) => (i % 2 ? { ref: part } : part));
  return parts.filter((part) => part !== "");
}
/** How many times each value is in what a definition gave back, wherever it is there. */
export function shownIn(value: unknown, shown = new Map<string, number>(), seen = new Set<unknown>()): Map<string, number> {
  const add = (at: string) => void shown.set(at, (shown.get(at) ?? 0) + 1);
  if (typeof value === "string") for (const [, at] of value.matchAll(REFS)) add(at!);
  else if (isRef(value)) add(nameOfRef(value));
  // What is defined elsewhere, a table or a schema, has no value of this one, and may hold itself.
  else if (typeof value === "object" && value !== null && !seen.has(value) && !("~standard" in value) && !("vigie" in value && value.vigie !== "block")) {
    seen.add(value);
    for (const each of Object.values(value)) shownIn(each, shown, seen);
  }
  return shown;
}
/** References in a text that is kept as it is, such as an id of something. */
export const hasRef = (text: string) => text.includes(OPEN);
