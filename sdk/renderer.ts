/** How a log is read, whatever logger wrote it, and what the compiler knows of it. */
import { define, type Definition, type Looks } from "./define.ts";
import { type LogFields, type SeenLogFields } from "./names.ts";
import { type Group, type Own, type Ref, type Refs, type Told } from "./ref.ts";

/** What is known of the logs of this app: what a person wrote, over what was seen. Of an app that says nothing, all is open. */
type Known = [keyof LogFields, keyof SeenLogFields] extends [never, never] ? any : LogFields & Omit<SeenLogFields, keyof LogFields>;

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Has<All, One> = All extends readonly [infer First, ...infer Rest] ? (Same<First, One> extends true ? true : Has<Rest, One>) : false;
/** "payment", "payment.refund", "payment.refund.id". A type that holds itself, as rows do with their relations, is gone into once, and what is further is open. */
type Paths<T, Above extends readonly unknown[] = []> = {
  [K in keyof Own<T> & string as string extends K ? never : K]: K | (unknown extends Own<T>[K] ? never : [Group<Own<T>[K]>] extends [never] ? never : Has<Above, Group<Own<T>[K]>> extends true ? `${K}.${string}` : `${K}.${Paths<Group<Own<T>[K]>, [...Above, Group<Own<T>[K]>]>}`);
} extends infer All ? All[keyof All] & string : never;

/** What a number is, for a person. */
type Amount = "money" | "ms" | "bytes" | "percent" | "count" | "measure";
/** `money("EUR")`, `ms()`, `flag()`: what a schema has that a unit is known by, and no more, for the compiler compares it at each value. */
interface Unit<K = Amount | "flag", V = any> { readonly "~vigie": { readonly kind: K }; readonly "~standard": { readonly types?: { readonly input: V } | undefined } }
type Limit = { readonly above: number; readonly below?: never } | { readonly below: number; readonly above?: never };
interface Reads<V> { /** Which of its values are bad news: `["declined"]`. They are red wherever it is shown. */ readonly bad?: readonly V[] }
interface ReadsNumber<V> { /** What it is: `money("EUR")`, `ms()`, `bytes()`. */ readonly as?: Unit<Amount, number>; /** Which are bad news: `{ above: 2 }`, or `[0]`. They are red wherever it is shown. */ readonly bad?: readonly V[] | Limit }
interface ReadsFlag<V> { readonly as?: Unit<"flag", boolean>; /** Which of the two is bad news. */ readonly bad?: V }
/** One value: its unit, or `{ as: ms(), bad: { above: 2000 } }`. A word has no unit. */
type ValueLook<V> = [V] extends [boolean] ? Unit<"flag", boolean> | ReadsFlag<V> : [Extract<V, number | bigint>] extends [never] ? Reads<V> : Unit<Amount, number> | ReadsNumber<V>;
type AnyLook = Unit | { readonly as?: Unit; readonly bad?: boolean | readonly (string | number)[] | Limit } | readonly [AnyLook] | { readonly [name: string]: AnyLook };
type LookOf<T> = unknown extends T ? AnyLook : LookIn<Exclude<T, null | undefined>, Group<T>>;
type LookIn<V, G> =
  [V] extends [readonly (infer One)[]] ? readonly [LookOf<One>]
  : [G] extends [never] ? ValueLook<V>
  : LooksOf<G> | (G extends { amount: number; currency: string } ? Unit<"money", { amount: number; currency: string }> : never);
/** The type itself, with how each value is read in the place of the value. */
type LooksOf<T> = { readonly [K in keyof Own<T>]?: LookOf<Own<T>[K]> };

/** What Vigie says of any log. */
interface Beside { readonly message: Ref<string>; readonly level: Ref<string>; readonly service: Ref<string>; readonly version: Ref<string>; readonly environment: Ref<string>; readonly host: Ref<string>; readonly trace: Ref<string> }
type LogIt<T> = unknown extends T ? Beside & Readonly<Record<string, any>> : Refs<T> & Omit<Beside, keyof T>;
type LogLooks<T> = Looks<LogIt<T>, "log"> & { /** How its values are read: their unit, and which ones are bad news. All of it optional. */ fields?: unknown extends T ? { readonly [name: string]: AnyLook } : LooksOf<T> };

/**
 * How a log is shown when it carries a field, whatever logger wrote it:
 *
 *     defineLogRenderer("payment", { title: ({ payment }) => `${payment.provider} ${payment.status}`, fields: { payment: { amount: money("EUR"), status: { bad: ["declined"] } } } })
 *
 * What your logs carry is said once, in `interface LogFields` or by `vigie types`, or for one log: `defineLogRenderer<RefundLog>("refund", …)`.
 * When several are about one log, all of them are drawn.
 */
export const defineLogRenderer = <T = Known>(field: unknown extends T ? string : Paths<Told<T>>, options: LogLooks<Told<T>>): Definition<"log"> => define("log", field, options);
