import { type Own, refs, type Ref, type Refs } from "../../sdk/ref.ts";

/** What a screen, a sentence or a field can speak of. Each word stands for an attribute of the event. */
type Happened = {
  /** The person it was done for. */
  readonly user: Ref<string>;
  readonly trace: Ref<string>;
  readonly service: Ref<string>;
  readonly release: Ref<string>;
  /** Milliseconds. */
  readonly duration: Ref<number>;
  readonly outcome: Ref<string>;
  /** All that was sent with it: `run.attributes["order.id"]`. */
  readonly attributes: Refs<any>;
};
export type RunContext<Payload = unknown> = Happened & {
  readonly id: Ref<string>;
  readonly kind: Ref<string>;
  readonly attempt: Ref<number>;
  readonly waited: Ref<number>;
  readonly reason: Ref<string>;
  /** What the job was given. Only what your definitions name leaves your app. */
  readonly payload: Refs<unknown extends Payload ? any : Payload>;
};
export type RequestContext<Params = unknown> = Happened & {
  readonly method: Ref<string>;
  readonly route: Ref<string>;
  readonly path: Ref<string>;
  readonly status: Ref<number>;
  readonly reason: Ref<string>;
  readonly params: Refs<unknown extends Params ? any : Params>;
};
export type ErrorContext<E = Error> = Omit<Refs<Own<E>>, "name" | "message" | "code"> & { readonly name: Ref<string>; readonly message: Ref<string>; readonly code: Ref<string> };
/** Any event. */
export type EventContext = Happened & { readonly message: Ref<string>; readonly level: Ref<string> };

const happened = { user: "user.id", trace: "trace", service: "service.name", release: "service.version", duration: "durationMs", outcome: "outcome", reason: "reason", attributes: "" };
export const runContext = <P>() => refs<never>("", { ...happened, id: "task.id", kind: "task.kind", attempt: "task.attempt", waited: "task.waitMs", payload: "task.payload" }) as unknown as RunContext<P>;
export const requestContext = <P>() => refs<never>("", { ...happened, method: "method", route: "route.pattern", path: "path", status: "status", params: "route.params" }) as unknown as RequestContext<P>;
export const errorContext = <E>() => refs<never>("error") as unknown as ErrorContext<E>;
export const eventContext = () => refs<never>("", { ...happened, message: "body", level: "severity" }) as unknown as EventContext;
