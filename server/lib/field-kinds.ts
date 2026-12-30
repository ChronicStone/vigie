/**
 * Every field of an event is kept as text, in one map. What that text cannot say is written beside it, in `Kinds`:
 *
 * - `text`: it was sent as a text, and reads as a number or as true. `01234` never does, `42` does.
 * - `null`: it was sent, and is null. The map has nothing under that name.
 * - `cut 48211`: its app sent the first part of a text that long.
 *
 * Nothing is there for most fields: the text is what it looks like. Rows from before Kinds are read the same way.
 */
export type Kinds = Record<string, string>;

/** What an event says under that name. A field may be called `constructor`, which every object has. */
export const ownIn = (held: Readonly<Record<string, string>> | undefined, field: string) => (held && Object.hasOwn(held, field) ? held[field] : undefined);

/** Written so that JavaScript and ClickHouse read it the same way: what a number looks like once it is written. */
const NUMBER = "^-?(0|[1-9][0-9]*)([.][0-9]+)?([eE][+-]?[0-9]+)?$";
const number = new RegExp(NUMBER);
const FLAGS = new Set(["true", "false"]);

/** Whether a text would be taken for something else. */
export const looksOtherwise = (text: string) => FLAGS.has(text) || number.test(text);

const CUT = /… \[cut, ([\d,]{1,15}) characters\]$/;
/** The packages of Vigie end a text they cut with `… [cut, 48,211 characters]`: the length it had, or null. */
export const saysItWasCut = (text: string) => (text.endsWith(" characters]") ? Number(CUT.exec(text)?.[1]?.replaceAll(",", "") ?? 0) || null : null);
export const cutAt = (length: number) => `cut ${length}`;
/** How long it was before its app cut it. */
export const wholeLength = (kind: string | undefined) => (kind?.startsWith("cut ") ? Number(kind.slice(4)) : null);

export type Value = { is: "text" | "number" | "flag" | "null" | "list" | "object"; /** As it is stored: a number past 2^53 keeps its digits. */ text: string; /** The length it had, when only its beginning was sent. */ whole: number | null };

export function valueOf(text: string | undefined, kind: string | undefined): Value {
  const whole = wholeLength(kind);
  if (kind === "null" || text === undefined) return { is: "null", text: "", whole };
  const as = (is: Value["is"]): Value => ({ is, text, whole });
  if (kind) return as("text");
  if (number.test(text)) return as("number");
  if (FLAGS.has(text)) return as("flag");
  if (text.startsWith("[") || text.startsWith("{")) {
    try {
      return as(Array.isArray(JSON.parse(text)) ? "list" : "object");
    } catch {}
  }
  return as("text");
}

// ── In ClickHouse ────────────────────────────────────────────────────────────────────────────────────────────────────

const quote = (text: string) => `'${text}'`;
/** The number of a field, or null: what was sent as a text is none, and neither are NaN and the infinities. `key` is SQL. */
export const numberSql = (key: string, map = "LogAttributes") => `if(match(${map}[${key}], ${quote(NUMBER)})${map === "LogAttributes" ? ` AND Kinds[${key}] = ''` : ""}, toFloat64OrNull(${map}[${key}]), NULL)`;

/** Its lists by name, in a column of their own: see `server/state/own-columns.ts`. */
export const LISTS = "Lists";
export const LISTS_ARE = "Array(LowCardinality(String)) MATERIALIZED mapKeys(mapFilter((_, value) -> startsWith(value, '['), LogAttributes)) CODEC(ZSTD(1))";
