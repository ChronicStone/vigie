/**
 * What is known of a request, a step or a run, kept on the object that stands for it.
 *
 * A `WeakMap` says the same and costs an app far more: once it is old, the small collections of Node.js hold all that was
 * put in it as if it were still wanted, so each request stayed in memory long after its answer, and was carried along until
 * a full collection. On the object, it is gone with the object.
 */
const GONE = Symbol("gone");
export type Notes<Of extends object, Value> = { get(of: Of): Value | undefined; set(of: Of, value: Value): unknown; has(of: Of): boolean; delete(of: Of): unknown };
/** `isCopied`: somebody makes copies of the object, which are to have none of it. */
export function notes<Of extends object, Value>(name: string, { isCopied = false } = {}): Notes<Of, Value> {
  const KEY = Symbol(name);
  type Noted = { [KEY]?: Value | typeof GONE };
  /** For what lets nothing be written on it. */
  let others: WeakMap<Of, Value> | undefined;
  const isOwn = (of: Of | undefined | null) => of !== undefined && of !== null && Object.hasOwn(of, KEY);
  return {
    get(of) {
      if (!isOwn(of)) return others?.get(of);
      const value = (of as Noted)[KEY];
      return value === GONE ? undefined : (value as Value);
    },
    has: (of) => (isOwn(of) ? (of as Noted)[KEY] !== GONE : others?.has(of) === true),
    set(of, value) {
      if (!Object.isExtensible(of) && !isOwn(of)) (others ??= new WeakMap()).set(of, value);
      else if (isCopied && !isOwn(of)) Object.defineProperty(of, KEY, { value, writable: true, configurable: true });
      else (of as Noted)[KEY] = value;
    },
    delete(of) {
      if (isOwn(of)) (of as Noted)[KEY] = GONE;
      else others?.delete(of);
    },
  };
}
