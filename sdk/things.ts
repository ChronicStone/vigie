/** Pointing at your code. Structural: no framework and no library is needed here. */
import { type Fields, type InputOf, type Schema } from "./schema.ts";
import { type Own } from "./ref.ts";

type Class<I = unknown> = abstract new (...args: never) => I;
/** One method of a class, as Adonis writes its routes: `[OrdersController, "pay"]`. */
type MethodOf<C> = C extends Class<infer I> ? { [K in keyof I]: I[K] extends (...args: never) => unknown ? K : never }[keyof I] & string : never;
export type Method = readonly [controller: Class, method: string];
/** The same, with a method that this class has: said at the name of the method. */
export type Checked<T> = T extends readonly [infer C extends Class, infer M] ? (M extends MethodOf<C> ? T : readonly [controller: C, method: MethodOf<C>]) : T;

declare global {
  namespace Vigie {
    /** Your jobs by name, with what each is given: `{ "invoice.send": { invoiceId: string } }`. The adapters fill it from your queues and your outboxes. */
    interface Jobs {}
    /** Your routes by name, with their params. The Adonis adapter fills it from your own routes. */
    interface Routes {}
  }
}
/** A name your app knows, or any when nothing told us. */
export type NameIn<T> = [keyof T] extends [never] ? string : keyof T & string;

/** A job by its class: `execute` in @adonisjs/queue, `process` in @nestjs/bullmq, `run` in adonis-outbox. By its method in @nestjs/outbox. */
export type JobClass = Class<{ execute(...args: never): unknown } | { run(...args: never): unknown } | { handle(...args: never): unknown } | { process(...args: never): unknown }>;
/** A BullMQ job carries it in `data`, a job of adonis-outbox in `payload`. */
type Carried<T> = T extends { readonly data: infer Data; readonly attemptsMade: number } ? Data : T extends { readonly payload: infer Payload; readonly kind: string } ? Payload : T;
type First<F> = F extends (first: infer A, ...rest: never) => unknown ? A : unknown;
export type PayloadOf<J> =
  J extends readonly [Class<infer I>, infer M] ? (M extends keyof I ? Carried<First<I[M]>> : unknown)
  : J extends Class<infer I> ? (I extends { readonly payload: infer P } ? P : I extends { process: infer F } ? Carried<First<F>> : I extends { run: infer F } ? Carried<First<F>> : I extends { handle: infer F } ? Carried<First<F>> : I extends { execute: infer F } ? Carried<First<F>> : unknown)
  : J extends keyof Vigie.Jobs ? Vigie.Jobs[J]
  : unknown;
export type ParamsOf<R> = R extends keyof Vigie.Routes ? Vigie.Routes[R] : unknown;
export type ErrorClass = Class<Error>;
export type InstanceOf<C> = C extends Class<infer I> ? I : Error;

/** What describes a row: a Drizzle table, a Lucid or TypeORM model, a schema, or a map of fields. */
export type RowOf<T> =
  T extends { readonly $inferSelect: infer Row } ? Row
  : T extends Schema<any, infer Row> ? Row
  : T extends Class<infer Row> ? Own<Row>
  : T extends Fields ? ([keyof T] extends [never] ? any : { [K in keyof T]: InputOf<T[K]> })
  : T;

/** On a value that takes the place of one that needs your app to run. */
const STAND_IN: unique symbol = Symbol.for("vigie.stand-in") as never;
/** Where a decorator, or an outbox, writes the name of a job on its class. */
export const KIND: unique symbol = Symbol.for("vigie.kind") as never;

/** The name it has when it is sent, and when it is asked about. */
export function nameOf(thing: unknown): string {
  if (typeof thing === "string") return thing;
  if (Array.isArray(thing)) return `${nameOf(thing[0])}.${thing[1]}`;
  const missing = (thing as { [STAND_IN]?: { name: string; from: string; why?: string } } | undefined)?.[STAND_IN];
  if (missing) throw new Mistake(`${missing.name} comes from ${missing.from}, which cannot be read ${missing.why ? `here: ${missing.why}` : "without starting your app."}`, `Move ${missing.name} to a file that does not need it, or write its name: "${missing.name}".`);
  if (typeof thing !== "function") throw new Mistake("This points at nothing.", "Is the import right, and does the file import this one back?");
  const own = thing as unknown as { kind?: unknown; [KIND]?: string };
  return own[KIND] ?? (typeof own.kind === "string" ? own.kind : thing.name);
}
/** What somebody wrote cannot be, and what to do about it. */
export class Mistake extends Error {
  constructor(says: string, readonly fix: string) {
    super(says);
  }
}
