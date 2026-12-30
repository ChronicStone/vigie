/** What a field holds: any Standard Schema, or one of ours, which is a Standard Schema that also has a meaning. */
import { type Duration, type MatchJson } from "./json/signal.ts";
import { type Kind, type ValueWords, type Words } from "./words.ts";

type Result<Out> = { readonly value: Out; readonly issues?: undefined } | { readonly issues: readonly { readonly message: string }[] };
/** Zod, Valibot, ArkType, Effect, and ours: https://standardschema.dev */
export interface Schema<In = unknown, Out = In> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown, options?: any) => Result<Out> | Promise<Result<Out>>;
    readonly types?: { readonly input: In; readonly output: Out } | undefined;
    /** Standard JSON Schema: how Vigie learns the choices, the title and the description of a schema of yours. */
    readonly jsonSchema?: { readonly input: (options: { target: "draft-2020-12" }) => Record<string, unknown> };
  };
}
export type Fields = Readonly<Record<string, Schema<any, any>>>;
export type InputOf<S> = S extends { readonly "~standard": { readonly types?: infer T } } ? (NonNullable<T> extends { readonly input: infer In } ? In : never) : never;
export type OutputOf<S> = S extends { readonly "~standard": { readonly types?: infer T } } ? (NonNullable<T> extends { readonly output: infer Out } ? Out : never) : never;

/** What Vigie is told of a field. */
export type Meaning = Words & {
  kind?: Kind;
  unit?: string;
  values?: readonly unknown[];
  /** What people call each value. */
  words?: Readonly<Record<string, string | ValueWords>>;
  personal?: true;
  /** The name it had before. */
  was?: string;
  /** Times this is what is kept: 1000 for seconds. */
  times?: number;
  /** The amount is in the smallest unit of its currency. */
  cents?: true;
  /** `tenant.fields`: filled in by the context when you leave it out. */
  given?: true;
  /** As it was written: `sent()` puts it in the units Vigie keeps. */
  bad?: MatchJson;
};

/** A field with a meaning. It is a Standard Schema, so it also goes wherever your schema library takes one. */
export interface Field<K extends Kind, V> extends Schema<V> {
  readonly "~vigie": Meaning & { readonly kind: K };
  /** It may be left out, or come later. */
  optional(): Field<K, V | undefined>;
}

const isNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value);
/* @__NO_SIDE_EFFECTS__ */
function make<K extends Kind, V>(meaning: Meaning & { kind: K }, fits: (value: any) => boolean, says: string): Field<K, V> {
  const validate = (value: unknown): Result<V> => (fits(value) ? { value: value as V } : { issues: [{ message: `${says}, not ${typeof value === "string" ? `"${value.slice(0, 40)}"` : String(value)}` }] });
  return {
    "~standard": { version: 1, vendor: "vigie", validate },
    "~vigie": meaning,
    optional: () => make(meaning, (value) => value === undefined || fits(value), says),
  };
}

// ── Amounts. A unit is what makes a field something to add up, to average, to draw ───────────────────────────────────

/** An amount in the smallest unit is worth this much of the currency: 0.01 of a euro, 1 yen. */
export const smallest = (currency: string) => 10 ** -(new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2);
const isMoney = (currencies: readonly string[]) => (value: any) => isNumber(value?.amount) && typeof value.currency === "string" && (!currencies.length || currencies.includes(value.currency));
type Money = {
  /** Always the same currency: a number. */
  <C extends string>(currency: C): Field<"money", number>;
  /** Any currency, or one of these: `{ amount, currency }`. Vigie never adds two currencies up. */
  <const C extends string = string>(...currencies: C[]): Field<"money", { amount: number; currency: C }>;
};
const moneyOf = (cents?: true): Money => ((...currencies: string[]) =>
  currencies.length === 1
    ? make({ kind: "money", unit: currencies[0], cents }, isNumber, "An amount")
    : make({ kind: "money", ...(currencies.length && { values: currencies }), cents }, isMoney(currencies), currencies.length ? `An amount in ${currencies.join(" or ")}` : "{ amount, currency }")) as Money;
/** `money("EUR")`: 42.5 is 42.50 €. */
export const money: Money = /* @__PURE__ */ moneyOf();
/** The same in the smallest unit of the currency, as Stripe has it: 4250 is 42.50 €. */
export const cents: Money = /* @__PURE__ */ moneyOf(true);
/** How long, in milliseconds. */
export const ms = (): Field<"ms", number> => make({ kind: "ms" }, isNumber, "Milliseconds");
/** How long, in seconds. Vigie keeps milliseconds. */
export const seconds = (): Field<"ms", number> => make({ kind: "ms", times: 1_000 }, isNumber, "Seconds");
export const bytes = (): Field<"bytes", number> => make({ kind: "bytes" }, isNumber, "Bytes");
/** 0 to 100. It has an average, never a sum. */
export const percent = (): Field<"percent", number> => make({ kind: "percent" }, isNumber, "A percentage");
/** How many: `count()`, `count("tokens")`. It adds up. */
export const count = (of?: string): Field<"count", number> => make({ kind: "count", unit: of }, isNumber, "A number");
/** A level, in a unit of yours: `measure("°C")`. It has an average, never a sum. */
export const measure = (unit: string): Field<"measure", number> => make({ kind: "measure", unit }, isNumber, "A number");

// ── Words, for an app without a schema library ───────────────────────────────────────────────────────────────────────

/** `text()`, or `text<Plan>()` with a type of your app. */
export const text: { (): Field<"text", string>; <T extends string>(): Field<"text", T> } = (): Field<"text", any> => make({ kind: "text" }, (value) => typeof value === "string", "A text");
/** One of a few: `choice(["card", "transfer"])`. */
export const choice = <const T extends string>(values: readonly T[]): Field<"choice", T> => make({ kind: "choice", values }, (value) => values.includes(value), `One of ${values.join(", ")}`);
/** Yes or no. */
export const flag = (): Field<"flag", boolean> => make({ kind: "flag" }, (value) => typeof value === "boolean", "true or false");

// ── Around a schema that may be somebody else's ──────────────────────────────────────────────────────────────────────

const around = <S extends Schema<any, any>>(schema: S, more: Meaning): S => ({ "~standard": schema["~standard"], "~vigie": { ...(schema as { "~vigie"?: Meaning })["~vigie"], ...more } }) as unknown as S;
type Around<S extends Schema<any, any>> = Pick<S, "~standard" | Extract<"~vigie", keyof S>>;
type Size = `${number}${"B" | "kB" | "MB" | "GB" | "KiB" | "MiB" | "GiB"}`;
type KindOf<S> = S extends { readonly "~vigie": { readonly kind: infer K } } ? K : "text";
/** A limit in the unit of its field. */
type LimitOf<K> = number | (K extends "ms" ? Duration : K extends "bytes" ? Size : K extends "percent" ? `${number}%` : never);
/** Which values are bad news: one, several, or the words of an alert's `where`. */
export type Bad<S, V = NonNullable<InputOf<S>>> = V | readonly V[] | { not: V | readonly V[] } | (V extends string ? { contains: string } | { startsWith: string } : V extends boolean ? never : { above: LimitOf<KindOf<S>>; below?: LimitOf<KindOf<S>> } | { above?: never; below: LimitOf<KindOf<S>> });
type EachValue<V> = `${V & (string | number | boolean)}`;
export type FieldWords<V> = Words & {
  /** What people call each value: `{ new: "New engine", old: "Old engine" }`. In this order, each keeps its colour everywhere. */
  values?: { readonly [K in EachValue<V>]?: string | ValueWords };
  /** Shown only to people who may see personal data. The others see an alias, and can still count. */
  personal?: true;
  /** The name it had before. What was sent under that name is read as this field. */
  was?: string;
};
/** What people should know of a field, around any schema: `field(z.email(), { personal: true })`. */
export const field = <const S extends Schema<any, any>>(schema: S, { values, ...words }: FieldWords<NonNullable<InputOf<S>>> & { /** Which values are bad news: `["declined", "failed"]`, `{ above: 1 }`. They are red wherever it is shown. */ bad?: Bad<S> }): Around<S> => around(schema, { ...words, ...(values && { words: values as Meaning["words"] }) } as Meaning);
export const given = <S extends Schema<any, any>>(schema: S): S => around(schema, { given: true });

/** A value of a log: its unit when it has one, and which are bad news. */
export const read = (unit: Schema<any, any> | undefined, bad?: MatchJson): Schema<any, any> => around(unit ?? ({ "~standard": { version: 1, vendor: "vigie", validate: (value) => ({ value }) } }), { ...(!unit && typeof bad === "boolean" && { kind: "flag" as const }), ...(bad !== undefined && { bad }) });

/** What is known of a field: from ours directly, from yours through Standard JSON Schema when its library has it. */
export function meaningOf(schema: Schema<any, any>): Meaning {
  const ours = (schema as { "~vigie"?: Meaning })["~vigie"];
  if (ours?.kind) return ours;
  let json: Record<string, unknown> = {};
  try { json = schema["~standard"].jsonSchema?.input({ target: "draft-2020-12" }) ?? {}; } catch { /* A schema with no JSON form, such as a date, is still a field. */ }
  const each = (json.anyOf ?? json.oneOf) as { const?: unknown; title?: string; description?: string }[] | undefined;
  const titled = each?.every((one) => "const" in one) ? each : undefined;
  const values = (json.enum as unknown[] | undefined) ?? titled?.map((one) => one.const);
  const words = titled && Object.fromEntries(titled.map((one) => [String(one.const), { label: one.title, description: one.description }]));
  return {
    ...(values ? { kind: "choice", values } : json.type === "string" ? { kind: "text" } : json.type === "boolean" ? { kind: "flag" } : {}),
    ...(typeof json.title === "string" && { label: json.title }), ...(typeof json.description === "string" && { description: json.description }), ...(words && { words }), ...ours,
  };
}
