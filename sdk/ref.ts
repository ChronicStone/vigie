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
type Single = string | number | bigint | boolean | symbol | null | undefined | Dated | readonly unknown[];
/** What a row or a payload holds, without its methods and what its library keeps on it. */
export type Own<T> = { [K in keyof T as K extends string ? (K extends `$${string}` | "stack" | "cause" ? never : IsAny<T[K]> extends true ? K : NonNullable<T[K]> extends Method ? never : K) : never]: T[K] };

/** The same shape, with a reference in place of each value. */
export type Refs<T> =
  /** Of something nobody typed: any name leads somewhere. */
  IsAny<T> extends true ? any
  : [NonNullable<T>] extends [Single] ? Ref<T>
  : { readonly [K in keyof Own<NonNullable<T>>]-?: Refs<Own<NonNullable<T>>[K]> };

const OPEN = "\u0002";
const CLOSE = "\u0003";

/** `names` are what the first word stands for where it is kept: a run's `id` is the event's "task.id". */
export function refs<T>(at = "", names: Readonly<Record<string, string>> = {}): Refs<T> {
  const spoken = () => `${OPEN}${at}${CLOSE}`;
  return new Proxy(Object.freeze({}), {
    get: (_, key) => {
      if (key === path) return at;
      if (key === Symbol.toPrimitive || key === "toString" || key === "toJSON") return spoken;
      if (typeof key === "symbol") return undefined;
      return refs(at ? `${at}.${key}` : (names[key] ?? key));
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
  const parts = text.split(new RegExp(`${OPEN}([^${CLOSE}]*)${CLOSE}`)).map((part, i) => (i % 2 ? { ref: part } : part));
  return parts.filter((part) => part !== "");
}
/** References in a text that is kept as it is, such as an id of something. */
export const hasRef = (text: string) => text.includes(OPEN);
