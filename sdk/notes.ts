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
  type Kept = Value | typeof GONE | undefined;
  type Noted = { [KEY]?: Kept };
  /** For what lets nothing be written on it. */
  let others: WeakMap<Of, Kept> | undefined;
  const isOwn = (of: Of | undefined | null) => of !== undefined && of !== null && Object.hasOwn(of, KEY);
  /** Gone: there is no note, or it was taken away. */
  function read(of: Of): Kept {
    if (others?.has(of)) return others.get(of);
    return isOwn(of) ? (of as Noted)[KEY] : GONE;
  }
  function write(of: Of, value: Kept) {
    try {
      if (isCopied && !isOwn(of)) Object.defineProperty(of, KEY, { value, writable: true, configurable: true });
      else (of as Noted)[KEY] = value;
    } catch {
      // It is frozen, or what stands for it lets nothing through.
      (others ??= new WeakMap()).set(of, value);
    }
  }
  return {
    get(of) {
      const value = read(of);
      return value === GONE ? undefined : (value as Value);
    },
    has: (of) => read(of) !== GONE,
    set: write,
    delete: (of) => void (read(of) !== GONE && write(of, GONE)),
  };
}
