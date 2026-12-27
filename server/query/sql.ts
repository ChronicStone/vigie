export type Value = string | number | boolean;

/**
 * SQL with its values kept apart. Whatever goes in a gap is sent as a value; only another `Sql` can add SQL,
 * so a name or a text from outside can never become part of the question.
 */
export class Sql {
  constructor(
    readonly texts: readonly string[],
    readonly values: readonly Value[],
    /** Holds text that a person wrote. */
    readonly typed: boolean,
  ) {}

  /** As the store receives it. A value used twice is sent once. */
  render(): { text: string; params: Record<string, string | number> } {
    const params: Record<string, string | number> = {};
    const known = new Map<Value, string>();
    const text = this.#fill((value) => {
      const type = typeof value === "string" ? "String" : typeof value === "boolean" ? "Bool" : Number.isSafeInteger(value) ? "Int64" : "Float64";
      if (!known.has(value)) {
        known.set(value, `p${known.size}`);
        params[known.get(value)!] = typeof value === "boolean" ? Number(value) : value;
      }
      return `{${known.get(value)}:${type}}`;
    });
    return { text, params };
  }

  /** With its values written in, to be read by a person or pasted in a console. */
  toString() {
    return this.#fill((value) => (typeof value === "string" ? `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'` : String(value)));
  }

  #fill(write: (value: Value) => string) {
    return this.texts.reduce((text, next, i) => text + write(this.values[i - 1]!) + next);
  }
}

export const sql = (texts: TemplateStringsArray, ...holes: readonly (Sql | Value)[]): Sql =>
  holes.reduce<Sql>((before, hole, i) => glue(glue(before, hole instanceof Sql ? hole : new Sql(["", ""], [hole], false)), raw(texts[i + 1]!)), raw(texts[0]!));
const glue = (a: Sql, b: Sql) => new Sql([...a.texts.slice(0, -1), a.texts.at(-1)! + b.texts[0]!, ...b.texts.slice(1)], [...a.values, ...b.values], a.typed || b.typed);

/** Text of ours, as it is. Never give it something that came from outside. */
export const raw = (text: string) => new Sql([text], [], false);
/** Text a person wrote. What it may read is checked before it runs. */
export const typed = (text: string) => new Sql([text], [], true);
export const name = (id: string) => raw(`\`${id.replaceAll("\\", "\\\\").replaceAll("`", "\\`")}\``);
export const join = (parts: readonly Sql[], between = ", ") => parts.reduce((all, part) => glue(glue(all, raw(between)), part));
/** Every condition holds. No condition at all always does. */
export const every = (conditions: readonly Sql[]) => (conditions.length ? join(conditions, " AND ") : raw("1"));
