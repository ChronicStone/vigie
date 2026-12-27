import { type FieldJson, type FieldKind } from "../../sdk/json/index.ts";
import { type AboutSomeone, kindOfField } from "../access/personal.ts";
import { sql, type Sql } from "./sql.ts";
import { type Field } from "./vocabulary.ts";

/** A field, as something to read. `value` is null when nothing was sent. */
export type Column = {
  kind: FieldKind;
  value: Sql;
  /** For a text, the column as it is stored, with '' for nothing. Comparing it directly keeps the indexes useful. */
  text?: Sql;
  /** For what a line says: the line of a job in the word of today, and '' for any other. See job-word.ts. */
  ofJob?: Sql;
  /** While `value` is null: it will be at least this much. */
  soFar?: Sql;
  values?: readonly string[];
  /** Where a row stands for many values: their true average, the lowest and the highest. `value` is near each of them. `added` is what the whole row adds to a sum. */
  spread?: Spread;
  /** What it says about someone, if anything. */
  personal: AboutSomeone | null;
};

export type Spread = { mean: Sql; least: Sql; most: Sql; added: Sql };

/** A definition may forget to say that a field is about someone. The name it was sent under says it too, as everywhere else in Vigie. */
export const sayWho = (field: FieldJson): AboutSomeone | null => kindOfField(field.attribute) ?? ("personal" in field && field.personal ? "person" : null);
const about = (field: Field) => ({ kind: field.kind, personal: sayWho(field), ...(field.kind === "choice" ? { values: field.values } : {}) });
export const text = (field: Field, stored: Sql): Column => ({ ...about(field), text: stored, value: sql`nullIf(${stored}, '')` });
export const number = (field: Field, value: Sql): Column => ({ ...about(field), value });
export const truth = number;
