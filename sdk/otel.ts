/**
 * The little that we say to OpenTelemetry, through the place that every version of it has in a process. So the SDK needs
 * no package of it, and an app without it loses nothing: there is no span then, and what is sent says its trace itself.
 */
import { isOurs } from "./place.ts";
import { SPAN } from "./requests.ts";

export type Attributes = Record<string, string | number | boolean>;
type Ids = { traceId: string; spanId: string };
export type Span = {
  kind?: number;
  attributes?: Record<string, unknown>;
  spanContext(): Ids;
  isRecording(): boolean;
  setAttribute(name: string, value: string | number | boolean): unknown;
  setStatus(status: { code: number; message?: string }): unknown;
  addEvent(name: string, attributes: Attributes, time: number): unknown;
  end(time?: number): void;
};
export type Context = { getValue(key: symbol): unknown; setValue(key: symbol, value: unknown): Context };
type Token = { dispose?(): void } | undefined;
type Contexts = { active(): Context; with<T>(context: Context, work: () => T): T; attach?(context: Context): Token };
type Options = { kind: number; root?: boolean; startTime?: number; attributes?: Attributes };
type Api = { context?: Contexts; trace?: { getTracer(name: string): { startSpan(name: string, options: Options, context?: Context): Span } } };

/** As OpenTelemetry numbers them. */
export const KINDS = { SERVER: 1, CLIENT: 2, PRODUCER: 3, CONSUMER: 4 } as const;
export const ERROR = 2;
const api = () => (globalThis as { [key: symbol]: Api | undefined })[Symbol.for("opentelemetry.js.api.1")];

export const activeContext = (): Context | undefined => api()?.context?.active();
export const spanIn = (context = activeContext()): Span | undefined => context?.getValue(SPAN) as Span | undefined;
/** One that nobody records has no id. */
export function idsOf(span: Span | undefined): Partial<Ids> {
  const { traceId, spanId } = span?.spanContext() ?? {};
  return traceId && spanId && !/^0+$/.test(traceId) ? { traceId, spanId } : {};
}
/** Only in a trace that is ours. In one of somebody else there is nothing of ours: neither one more, nor one around what is theirs. */
export const beginSpan = (by: string, name: string, options: Options, context = activeContext()): Span | undefined => (isOurs() ? api()?.trace?.getTracer(by).startSpan(name, options, context) : undefined);
export const holding = (span: Span, context = activeContext()) => context?.setValue(SPAN, span);
export const inContext = <T>(context: Context | undefined, work: () => T): T => (context ? api()!.context!.with(context, work) : work());
/** From here to the end of what a channel of Node runs. */
export const attach = (context: Context) => api()?.context?.attach?.(context);
