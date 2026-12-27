import { type Listing } from "../../sdk/json/index.ts";
import { isRef, nameOfRef, type Ref } from "../../sdk/ref.ts";
import { isSql, node, type SelectionNode, type SqlNode } from "./node.ts";
import { type Question } from "./query.ts";

/** A field inside a condition: `where((f) => sql`${f.reason} ILIKE 'ADDRESS%'`)`. */
export type FieldRef = { readonly field: string };
type Hole = FieldRef | Ref | Sql | { readonly [node]: SelectionNode } | string | number | boolean;

/** SQL with its values kept apart. It is a question like any other: show it, or read it. */
export interface Sql<Row extends Record<string, unknown> = Record<string, unknown>> extends Question<Listing<Row>> {
  readonly [node]: SqlNode;
}

/**
 * ClickHouse SQL, for what the builder does not say.
 * A signal in a gap becomes a table with your field names as columns, already limited to what the reader may see, the
 * environment and the time on screen. Anything else in a gap is sent as a value, never pasted into the text.
 */
export function sql<Row extends Record<string, unknown> = Record<string, unknown>>(strings: TemplateStringsArray, ...holes: Hole[]): Sql<Row> {
  const out: { texts: string[]; holes: SqlNode["holes"][number][] } = { texts: [strings[0]!], holes: [] };
  const write = (text: string) => void (out.texts[out.texts.length - 1] += text);
  holes.forEach((hole, i) => {
    if (isRef(hole)) {
      out.holes.push({ value: { ref: nameOfRef(hole) } });
      out.texts.push(strings[i + 1]!);
      return;
    }
    const inner = typeof hole === "object" && node in hole ? hole[node] : hole;
    if (typeof inner === "object" && isSql(inner)) {
      // A piece of SQL inside another one continues its text.
      write(inner.texts[0]!);
      out.holes.push(...inner.holes);
      out.texts.push(...inner.texts.slice(1));
    } else {
      out.holes.push(typeof inner === "object" ? (inner as FieldRef | SelectionNode) : { value: inner });
      out.texts.push("");
    }
    write(strings[i + 1]!);
  });
  return { [node]: out };
}
