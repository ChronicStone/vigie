import { type Own } from "../../sdk/ref.ts";

/**
 * Pointing at your code. Every type here is structural, so the SDK depends on no framework and no library, and any class,
 * table or schema that has the shape works.
 */
type Class<I = unknown> = abstract new (...args: never) => I;

/** A row, from whatever describes one: a Drizzle table, a Lucid or TypeORM model, a Zod, Valibot or Vine schema, or `{} as Order` for a Prisma type. */
export type RowOf<T> =
  T extends { readonly $inferSelect: infer Row } ? Row
  : T extends { readonly "~standard": { readonly types?: infer Types } } ? (NonNullable<Types> extends { readonly output: infer Row } ? Row : never)
  : T extends Class<infer Row> ? Own<Row>
  : Own<T>;

/** A job, by its class. It does its work in one of these. */
export type JobClass = Class<{ execute(...args: never): unknown } | { handle(...args: never): unknown } | { process(...args: never): unknown }>;
/** What the job is given. Known for @adonisjs/queue, @boringnode/queue, bull-queue, BullMQ and Nest's `WorkerHost`, and any `handle(payload)`. */
export type PayloadOf<J> =
  J extends JobPointer<infer Payload> ? Payload
  : J extends Class<infer Job> ?
    Job extends { readonly payload: infer Payload } ? Payload
    : Job extends { process(job: infer Given, ...rest: never): unknown } ? DataOf<Given>
    : Job extends { handle(payload: infer Payload, ...rest: never): unknown } ? DataOf<Payload>
    : Job extends { execute(payload: infer Payload, ...rest: never): unknown } ? DataOf<Payload>
    : unknown
  : unknown;
/** A BullMQ job carries the payload in `data`. */
type DataOf<T> = T extends { readonly data: infer Data; readonly attemptsMade: number } ? Data : T;

export type ErrorClass = Class<Error>;

type Kind = "job" | "route" | "error";
interface Pointer<K extends Kind> {
  readonly vigie: "pointer";
  readonly points: K;
  readonly name: string;
}
declare const carries: unique symbol;
export interface JobPointer<Payload = unknown> extends Pointer<"job"> {
  readonly [carries]?: Payload;
}
export interface RoutePointer<Params = unknown> extends Pointer<"route"> {
  readonly [carries]?: Params;
}
export type ErrorPointer = Pointer<"error">;
export type ParamsOf<R> = R extends RoutePointer<infer Params> ? Params : unknown;

/**
 * For code without a class to point at: a job that is a function, a route of another framework, a code a provider answers.
 * `named.job<{ orderId: string }>("invoice.send")`
 */
export const named = {
  job: <Payload = unknown>(name: string): JobPointer<Payload> => ({ vigie: "pointer", points: "job", name }),
  /** As it is written in the app: "/orders/:id/pay", or the name the framework gave it. */
  route: <Params = unknown>(name: string): RoutePointer<Params> => ({ vigie: "pointer", points: "route", name }),
  /** Its class name, or its code. `*` stands for any ending. */
  error: (name: string): ErrorPointer => ({ vigie: "pointer", points: "error", name }),
};

export type Job = JobClass | JobPointer;
export type Failure = ErrorClass | ErrorPointer;
export type Thing = Job | RoutePointer | Failure;

/** Where a decorator writes the name it was given. */
export const KIND: unique symbol = Symbol.for("vigie.kind") as never;

/** On a value that takes the place of one that needs your app to run. */
const STAND_IN: unique symbol = Symbol.for("vigie.stand-in") as never;

const isClass = (thing: unknown): thing is Class & { name: string; prototype: object } => typeof thing === "function";

/** The kind and the name of a thing, the same when it is sent and when it is asked about. */
export function pointed(thing: Thing): { points: Kind; name: string } {
  const missing = (thing as { [STAND_IN]?: { name: string; from: string; why?: string } } | undefined)?.[STAND_IN];
  if (missing) throw Object.assign(new Error(`${missing.name} comes from ${missing.from}, which cannot be read ${missing.why ? `here: ${missing.why}` : "without starting your app."}`), { fix: `Move ${missing.name} to a file that does not need it, or point at it by name with \`named\`.` });
  if (thing === undefined) throw new Error("This points at nothing. Is the import right, and does the file import this one back?");
  if (!isClass(thing)) return thing as Exclude<Thing, abstract new (...args: never) => unknown>;
  if (thing === (Error as unknown) || thing.prototype instanceof Error) return { points: "error", name: thing.name };
  const own = thing as unknown as { kind?: unknown; [KIND]?: string };
  return { points: "job", name: own[KIND] ?? (typeof own.kind === "string" ? own.kind : thing.name) };
}
export const isThing = (value: unknown): value is Thing => isClass(value) || (typeof value === "object" && value !== null && "vigie" in value && value.vigie === "pointer");
