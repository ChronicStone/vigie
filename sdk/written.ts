/** What an app gives to its logger, written at once: it may be written on later. */
type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Record<PropertyKey, unknown> => typeof value === "object" && value !== null;
const LONGEST = 1_000_000;
/** What a line holds, now: it may be written on later. An error says itself, and what holds itself is left out. */
export function written(value: unknown): string {
  const above: unknown[] = [];
  try {
    const text = JSON.stringify(value, function (this: unknown, _name, one: unknown) {
      if (typeof one === "bigint") return String(one);
      if (!isObject(one)) return one;
      while (above.length && above.at(-1) !== this) above.pop();
      if (above.includes(one)) return undefined;
      above.push(one);
      return one instanceof Error ? partsOf(one) : one;
    });
    return text && text.length <= LONGEST ? text : "{}";
  } catch {
    return "{}";
  }
}
const partsOf = (error: Error): Record<string, unknown> => ({ ...(error as object), type: error.name, message: error.message, stack: error.stack, ...(error.cause instanceof Error && { cause: error.cause }) });

/** `{ user: { id } }` as `user.id`: the names that a span can have. */
export function flatten(fields: Fields, under = ""): Fields {
  return Object.assign({}, ...Object.entries(fields).map(([name, value]) => {
    if (value === undefined || value === null) return {};
    if (isObject(value) && !Array.isArray(value)) return flatten(value as Fields, `${under}${name}.`);
    return { [`${under}${name}`]: Array.isArray(value) ? JSON.stringify(value) : value };
  }));
}
