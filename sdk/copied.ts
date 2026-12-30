/**
 * What an app gave to `console`, copied at once: it may be written on later. Only what is there is taken. Nothing of the app is
 * called for it, no getter, `toJSON`, `toString` nor `inspect.custom`, and what has one of these says itself in its own way: it
 * is in the words that were printed, and nowhere else.
 */
import { builtin } from "./builtin.ts";

type Fields = Record<string, unknown>;
/** Of one print: `console` shows two steps down, and an object of a library may have no end. */
const DEEPEST = 4;
const MOST = 1_000;
const LONGEST = 100_000;
type Left = { values: number; text: number };
/** No app calls a field so. */
export const ITS_ERROR = "(error)";
const CUSTOM = Symbol.for("nodejs.util.inspect.custom");

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
const types = () => builtin("node:util")!.types;
const ownOf = (value: object, key: PropertyKey) => Object.getOwnPropertyDescriptor(value, key);
/** Without asking a getter. */
function dataOf(value: object, key: PropertyKey): unknown {
  for (let one: object | null = value; one && !types().isProxy(one); one = Object.getPrototypeOf(one) as object | null) {
    const found = ownOf(one, key);
    if (found) return found.value as unknown;
  }
  return undefined;
}
const saysItself = (value: object) => types().isProxy(value) || CUSTOM in value || (!(value instanceof Date) && "toJSON" in value);
const isPlain = (value: object) => {
  const above: unknown = Object.getPrototypeOf(value);
  return above === null || above === Object.prototype || (Object.getPrototypeOf(above) === null && ownOf(above as object, "constructor")?.value?.name === "Object");
};
const isError = (value: unknown): value is Error => isObject(value) && !types().isProxy(value) && value instanceof Error;

/** Undefined: it has something that is not said here. */
function copyOf(value: unknown, left: Left, above: readonly object[] = []): unknown {
  if (--left.values < 0 || left.text < 0) return undefined;
  if (typeof value === "string") return (left.text -= value.length) < 0 ? undefined : value;
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (typeof value === "bigint") return String(value);
  if (!isObject(value) || above.length >= DEEPEST || above.includes(value) || (saysItself(value) && !isError(value))) return undefined;
  if (value instanceof Date) return Number.isNaN(Date.prototype.getTime.call(value)) ? undefined : Date.prototype.toISOString.call(value);
  const inside = [...above, value];
  if (isError(value)) return copyOfError(value, left, inside);
  if (Array.isArray(value)) {
    const all: unknown[] = [];
    for (let at = 0; at < value.length; at++) {
      const one = copyOf(ownOf(value, at)?.value, left, inside);
      if (one === undefined) return undefined;
      all.push(one);
    }
    return all;
  }
  if (ArrayBuffer.isView(value)) return undefined;
  const all = copyOfFields(value, left, inside);
  return isPlain(value) || Object.keys(all).length ? all : undefined;
}
function copyOfFields(value: object, left: Left, inside: readonly object[]): Fields {
  const all: Fields = {};
  for (const key of Object.keys(value)) {
    if (left.values < 0) break;
    const one = key === "__proto__" ? undefined : copyOf(ownOf(value, key)?.value, left, inside);
    if (one !== undefined) all[key] = one;
  }
  return all;
}
/** Its stack is what `console` has asked it for. */
function stackOf(error: Error): string | undefined {
  try {
    return typeof error.stack === "string" ? error.stack : undefined;
  } catch {
    return undefined;
  }
}
function copyOfError(error: Error, left: Left, inside: readonly object[]): Fields {
  const [name, message, stack, cause] = [dataOf(error, "name"), dataOf(error, "message"), stackOf(error), ownOf(error, "cause")?.value];
  // One that has its own way to be written, as those of a client of HTTP, holds what was asked for with its key.
  const more = saysItself(error) ? Object.fromEntries(["code", "status"].flatMap((key) => (["string", "number"].includes(typeof ownOf(error, key)?.value) ? [[key, ownOf(error, key)!.value as unknown]] : []))) : copyOfFields(error, left, inside);
  return {
    ...more,
    type: typeof name === "string" ? name : "Error",
    ...(typeof message === "string" && { message }),
    ...(stack && { stack }),
    ...(cause !== undefined && { cause: copyOf(cause, left, inside) }),
  };
}

/** As `console` shows it on Bun, which prints it from within: what says itself there is only named here. */
function shownOf(value: unknown, left: Left, above: readonly object[] = []): unknown {
  if (typeof value === "function") return named("Function");
  if (!isObject(value)) return value;
  if (types().isProxy(value)) return named("Proxy");
  if ((saysItself(value) && !(isError(value) && !(CUSTOM in value))) || ArrayBuffer.isView(value)) return named(classOf(value));
  if (value instanceof Date) return new Date(Date.prototype.getTime.call(value));
  if (above.includes(value)) return named("Circular");
  if (above.length >= DEEPEST || --left.values < 0) return named(Array.isArray(value) ? "Array" : "Object");
  const inside = [...above, value];
  if (isError(value)) return above.length ? named(`${classOf(value)}: ${String(dataOf(value, "message"))}`) : textOfError(value, left);
  const each = (one: unknown) => shownOf(one, left, inside);
  if (Array.isArray(value)) return Array.from({ length: Math.min(value.length, MOST) }, (_, at) => each(ownOf(value, at)?.value));
  if (types().isMap(value)) return new Map(Array.from(Map.prototype.entries.call(value) as Iterable<[unknown, unknown]>, ([key, one]) => [each(key), each(one)]));
  if (types().isSet(value)) return new Set(Array.from(Set.prototype.values.call(value) as Iterable<unknown>, each));
  const all: Fields = {};
  for (const key of Object.keys(value)) {
    const own = ownOf(value, key)!;
    if (key !== "__proto__") all[key] = "value" in own ? each(own.value) : named("Getter");
  }
  return all;
}
const classOf = (value: object) => {
  const name = isObject(value) && dataOf(dataOf(value, "constructor") as object ?? {}, "name");
  return typeof name === "string" && name ? name : "Object";
};
const named = (name: string) => ({ [CUSTOM]: () => `[${name}]` });
function textOfError(error: Error, left: Left): string {
  const { type, message, stack, cause: _, ...more } = copyOfError(error, left, [error]);
  const { cause } = error;
  const said = stack ?? `${String(type)}: ${String(message)}`;
  const rest = Object.keys(more).length ? ` ${builtin("node:util")!.inspect(more)}` : "";
  return `${String(said)}${rest}${isError(cause) && cause !== error ? `\n  [cause]: ${String(copyOfError(cause, left, [error, cause]).stack)}` : ""}`;
}

export type Copied = {
  /** What it says, without its objects. Undefined: they are part of it. */
  words?: string;
  /** Its fields, and its error under `ITS_ERROR`, as JSON. Undefined: it has none. */
  given?: string;
  /** The whole of it, as it is printed. */
  text(): string;
};
const ASKS = /%[sdifjoOc%]/g;
export function copied(given: readonly unknown[]): Copied {
  const util = builtin("node:util")!;
  const [first] = given;
  const text = () => {
    const left = { values: MOST, text: LONGEST };
    return util.formatWithOptions({ depth: 2, colors: false }, ...(given.map((one) => shownOf(one, left)) as [unknown]));
  };
  if (given.every((one) => !isObject(one) && typeof one !== "function")) return { text };
  const asked = typeof first === "string" ? (first.match(ASKS) ?? []).filter((one) => one !== "%%").length : 0;
  const left = { values: MOST, text: LONGEST };
  const said: unknown[] = given.slice(0, asked + 1);
  let fields: Fields = {};
  let error: unknown;
  let isWhole = true;
  if (!asked) said.length = 0;
  for (const one of given.slice(said.length)) {
    if (isError(one) && error === undefined) error = copyOfError(one, left, [one]);
    else if (isObject(one) && !Array.isArray(one) && !saysItself(one) && isPlain(one)) fields = { ...fields, ...copyOfFields(one, left, [one]) };
    else if (isObject(one) || typeof one === "function") isWhole = false;
    else said.push(one);
  }
  const words = isWhole && said.length ? util.format(...(said.map((one) => shownOf(one, left)) as [unknown])) : undefined;
  return { text, given: JSON.stringify({ ...fields, ...(error !== undefined && { [ITS_ERROR]: error }) }), words: isWhole ? (words ?? "") : undefined };
}
