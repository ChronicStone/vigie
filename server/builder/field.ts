import { type FieldJson, type FieldKind } from "../../sdk/json/index.ts";
import { isRef, nameOfRef, type Ref } from "../../sdk/ref.ts";

declare const holds: unique symbol;

/** One attribute the app sends: its name, what it means, and the type of its value. */
export interface Field<K extends FieldKind = FieldKind, V = unknown> {
  readonly json: FieldJson & { readonly kind: K };
  /** Exists for the compiler only. */
  readonly [holds]?: V;
}
export interface OpenField<K extends FieldKind, V> extends Field<K, V> {
  /** Shown only to people who may see personal data. Others see an alias, and can still count. */
  personal(): OpenField<K, V>;
  title(text: string): OpenField<K, V>;
}
export type Fields = Readonly<Record<string, Field>>;

type Kept = Exclude<FieldJson, { kind: "secret" }>;
const open = <K extends Kept["kind"], V>(json: Kept & { kind: K }): OpenField<K, V> => {
  const as = (more: Partial<Kept>) => open<K, V>({ ...json, ...more } as Kept & { kind: K });
  return { json: json as unknown as OpenField<K, V>["json"], personal: () => as({ personal: true }), title: (title) => as({ title }) };
};

/** An attribute, by its name or by the place in your code it comes from: `run.payload.orderId`. */
type Attribute = string | Ref;
const nameOf = (attribute: Attribute) => (isRef(attribute) ? nameOfRef(attribute) : attribute);

/**
 * Names the attribute once. Everywhere else, your own name for it is used.
 * An app can always forget an attribute, so every value may be null, and the compiler asks what to do then.
 */
export const field = {
  text: (attribute: Attribute) => open<"text", string | null>({ kind: "text", attribute: nameOf(attribute) }),
  /** Joins signals together: two signals that share an id can follow the same thing. */
  id: (attribute: Attribute) => open<"id", string | null>({ kind: "id", attribute: nameOf(attribute) }),
  number: (attribute: Attribute, unit?: string) => open<"number", number | null>({ kind: "number", attribute: nameOf(attribute), ...(unit ? { unit } : {}) }),
  money: (attribute: Attribute, currency: string) => open<"money", number | null>({ kind: "money", attribute: nameOf(attribute), currency }),
  /** Milliseconds in the data, "2h" in your code. */
  duration: (attribute: Attribute) => open<"duration", number | null>({ kind: "duration", attribute: nameOf(attribute) }),
  /** A level read now and then, such as memory in use. It has an average and a maximum, never a sum. */
  reading: (attribute: Attribute, unit?: string) => open<"reading", number | null>({ kind: "reading", attribute: nameOf(attribute), ...(unit ? { unit } : {}) }),
  flag: (attribute: Attribute) => open<"flag", boolean | null>({ kind: "flag", attribute: nameOf(attribute) }),
  time: (attribute: Attribute) => open<"time", number | null>({ kind: "time", attribute: nameOf(attribute) }),
  choice: <const V extends readonly [string, ...string[]]>(attribute: Attribute, values: V) => open<"choice", V[number] | null>({ kind: "choice", attribute: nameOf(attribute), values }),
  /** Dropped when it arrives. It is never stored, so nothing can ask for it. */
  secret: (attribute: Attribute): Field<"secret", never> => ({ json: { kind: "secret", attribute: nameOf(attribute) } }),
};

export type KindOf<T extends Field> = T["json"]["kind"];
export type ValueOf<T extends Field> = T extends Field<FieldKind, infer V> ? V : never;
/** The names of the fields of some kinds. The template makes the compiler list them in its message, instead of naming this type. */
export type Named<F extends Fields, K extends FieldKind> = `${{ [P in keyof F]: KindOf<F[P]> extends K ? P : never }[keyof F] & string}`;
export type Visible<F extends Fields> = Named<F, Exclude<FieldKind, "secret">>;
/** One event, as your code sees it. */
export type RowOf<F extends Fields> = { readonly [P in Visible<F>]: ValueOf<F[P]> } & { /** Milliseconds since 1970. */ readonly at: number; readonly trace: string | null };

export const jsonOf = (fields: Fields) => Object.fromEntries(Object.entries(fields).map(([name, { json }]) => [name, json]));
