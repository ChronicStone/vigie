/** What describes something, once: how it is shown, what is worth an alert, what a person may do. */
export { component, defineAction, defineAlert, defineEntity, defineError, defineEvent, defineFlow, defineJob, defineProject, defineRoute, defineScreen, link } from "./define.ts";
export { defineLogRenderer } from "./renderer.ts";
/** What an app fills in with its own names. Whole, for only then can `declare module "@vigiejs/sdk"` add to it. */
export * from "./names.ts";
/** What does something now. `vigie` is a module and not an object, so a page only carries what it uses of it. */
export * as vigie from "./nouns.ts";
export { counter, event, gauge, histogram, span } from "./events.ts";
export { bytes, cents, choice, count, field, flag, measure, money, ms, percent, seconds, text } from "./schema.ts";
export { address, call, click, job, metric, page, route } from "./found.ts";
/** What they give back, by name: an app that writes its own declarations has to be able to say it. */
export type { Context, Counter, Draft, Event, Gauge, Histogram, Span, Started, Values } from "./events.ts";
export type { Action, Definition, Entity, Flow, Known, Made } from "./define.ts";
export type { Found, PageFields } from "./found.ts";
export type { Ref } from "./ref.ts";
export type { Field, Schema } from "./schema.ts";
export type { Follow, Providers, VigieOptions } from "./options.ts";
export type { CallSeen, LineSeen, RequestSeen, RunSeen } from "./recorder.ts";
export type { Ended, Pending, Run, RunOptions } from "./run.ts";
export type { Test } from "./test.ts";
export type { Icon, ValueWords } from "./words.ts";
