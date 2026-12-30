/**
 * Follows the functions of Inngest through its middleware:
 *
 * ```ts
 * export const inngest = new Inngest({ id: "shop", middleware: [vigieInngest()] });
 * ```
 *
 * Inngest calls a function again from its top after each step, maybe in another process, and gives it what the steps
 * before gave. So the function is one run, which ends once, and each step that really ran is one of its own.
 */
import type { Middleware } from "inngest";
import { defineAdapter, forget, type RunScope } from "./host.ts";
import { arrived } from "./leaving.ts";
import { quietly } from "./quietly.ts";
import { traceAlone } from "./runtime.ts";

const host = defineAdapter({ name: "@vigiejs/sdk/inngest", version: 1 });

/** Where it goes with the event: with what its runs are grouped by, which is the one place that is not the data of the app. */
const KEY = "vigie";
/** Inngest refuses an event that has more than this, and the app would lose it. */
const MOST = 5;

type Called = Middleware.WrapFunctionHandlerArgs;
const TIMER = "inngest/scheduled.timer";
/** What the events of one call say of who asked. Several, when the function takes them in batches: said when they agree. */
function askedBy({ event, events = [event] }: Called["ctx"]) {
  const all = new Set((events as Called["ctx"]["event"][]).map((one) => (one as { meta?: { sessions?: Record<string, string> } }).meta?.sessions?.[KEY]));
  return all.size === 1 ? [...all][0] : undefined;
}

export function vigieInngest(): Middleware.Class {
  /** Inngest makes one for each call that it answers. */
  return class {
    readonly id = "vigie";
    readonly client;
    declare functionOutputTransform: Middleware.DefaultStaticTransform;
    declare stepOutputTransform: Middleware.DefaultStaticTransform;
    #run?: RunScope;
    #isOver = false;
    readonly #steps = new Map<string, RunScope>();
    constructor({ client }: ConstructorParameters<Middleware.Class>[0]) {
      this.client = client;
    }

    transformSendEvent(sent: Middleware.TransformSendEventArgs) {
      // Inngest is another company: it hears which request asked, and nothing of the customer.
      const from = quietly(traceAlone);
      if (!from) return sent;
      const events = sent.events.map((event) => {
        const sessions = event.meta?.sessions;
        // The app wants none, or has no room left.
        if (sessions === null || Object.keys({ ...sessions, [KEY]: from }).length > MOST) return event;
        return { ...event, meta: { ...event.meta, sessions: { ...sessions, [KEY]: from } } };
      });
      return { ...sent, events };
    }

    async wrapRequest({ next }: Middleware.WrapRequestArgs) {
      try {
        return await next();
      } finally {
        // It goes on in another call.
        if (this.#run && !this.#isOver) forget(this.#run);
        // Its answer may be the last thing that the app was waiting for.
        await arrived();
      }
    }
    async wrapFunctionHandler({ ctx, fn, next }: Called) {
      this.#run = host.run({ name: fn.opts.id, is: ctx.event.name === TIMER ? "cron" : "job", id: ctx.runId, attempt: ctx.attempt + 1, from: askedBy(ctx) });
      return this.#run.within(next);
    }
    onRunComplete() {
      this.#isOver = true;
      this.#run?.done();
    }
    onRunError({ error, isFinalAttempt }: Middleware.OnRunErrorArgs) {
      this.#isOver = true;
      this.#run?.failed(error, { last: isFinalAttempt });
    }

    /** Only for one that runs now: what ran before is only read again. */
    async wrapStepHandler({ ctx, fn, next, stepInfo: { hashedId, options } }: Middleware.WrapStepHandlerArgs) {
      const step = host.run({ name: `${fn.opts.id}/${options.id}`, id: `${ctx.runId}:${hashedId}`, attempt: ctx.attempt + 1, from: askedBy(ctx) });
      this.#steps.set(hashedId, step);
      return step.within(next);
    }
    onStepComplete({ stepInfo }: Middleware.OnStepCompleteArgs) {
      this.#steps.get(stepInfo.hashedId)?.done();
    }
    onStepError({ stepInfo, error, isFinalAttempt }: Middleware.OnStepErrorArgs) {
      this.#steps.get(stepInfo.hashedId)?.failed(error, { last: isFinalAttempt });
    }
  };
}
