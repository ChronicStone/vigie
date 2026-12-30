/** The servers that OpenTelemetry does not follow by itself: the one of Bun, and the routes of Fastify. All of it stops once something else follows the app. */
import { comes, goes } from "./in-hand.ts";
import { subscribe } from "node:diagnostics_channel";
import { SUPPRESSED } from "./lines.ts";
import { place } from "./options.ts";
import { isOurs } from "./place.ts";
import { HTTP } from "./requests.ts";

type Span = {
  spanContext(): { traceId: string; spanId: string };
  updateName(name: string): void;
  setAttribute(name: string, value: string | number): void;
  setStatus(status: { code: number }): void;
  recordException(error: Error): void;
  end(): void;
};
export type Api = {
  context: { active(): object; with<T>(context: object, run: () => T): T };
  propagation: { extract(context: object, headers: Headers, getter: object): object };
  trace: {
    getTracer(name: string): { startSpan(name: string, options: object, context: object): Span };
    setSpan(context: object, span: Span): Context;
    getActiveSpan(): Span | undefined;
  };
};

type Context = { setValue(key: symbol, value: unknown): object };
type Handler = (this: unknown, request: Request, server: unknown) => unknown;
type Options = { fetch?: Handler; routes?: Record<string, unknown> };
type Server = { reload(options: Options): unknown };

const SERVER = 1;
const FAILED = 2;
const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
const headers = { keys: (of: Headers) => [...of.keys()], get: (of: Headers, name: string) => of.get(name) ?? undefined };

/** An answer that goes on after it was given: events, or lines one at a time. Any other leaves as Bun sends it, for its body is not to be read to know that. */
const GOES_ON = /text\/event-stream|application\/(?:x-)?ndjson/i;
const goesOn = ({ headers, body }: Response) => (GOES_ON.test(headers.get("content-type") ?? "") || headers.has("x-vercel-ai-ui-message-stream")) && body?.locked === false;

/** The same answer, and `over` once its last piece was taken, its caller has left, or it broke. */
function until(answer: Response, over: (error?: unknown) => void): Response {
  const reader = answer.body!.getReader();
  const pieces = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (!done) return controller.enqueue(value);
        controller.close();
        over();
      } catch (error) {
        controller.error(error);
        over(error);
      }
    },
    cancel: (why) => reader.cancel(why).finally(() => over()),
  });
  return new Response(pieces, answer);
}

/** Every request of `Bun.serve`, and of a file that exports its server, is a span. With `routes`, it says the route too. */
export function followBun(api: Api) {
  const bun = (globalThis as { Bun?: { serve(options: Options): Server } }).Bun;
  if (!bun) return;
  const { context, propagation, trace } = api;
  const tracer = trace.getTracer("@vigiejs/sdk");

  const followed = (handler: Handler, route?: string): Handler =>
    function (request, server) {
      if (!isOurs()) return handler.call(this, request, server);
      const { method } = request;
      const { pathname } = new URL(request.url);
      // Left out with all that it does, as the one of Node.js leaves it.
      if (place().settled.ignore.paths.includes(pathname)) return context.with((context.active() as Context).setValue(SUPPRESSED, true), () => handler.call(this, request, server));
      const attributes = { "http.request.method": method, "url.path": pathname, ...(route && { "http.route": route }) };
      const from = propagation.extract(context.active(), request.headers, headers);
      const span = tracer.startSpan(route ? `${method} ${route}` : method, { kind: SERVER, attributes }, from);
      // What it said last is written at the end of this turn.
      const left = (one: object) => queueMicrotask(() => goes(one));
      const answered = (answer: unknown) => {
        // A request that became a WebSocket has no answer.
        const status = answer instanceof Response ? answer.status : 101;
        span.setAttribute("http.response.status_code", status);
        if (status >= 500) span.setStatus({ code: FAILED });
        if (answer instanceof Response && goesOn(answer)) return until(answer, over);
        over();
        return answer;
      };
      const broke = (error: unknown) => {
        span.recordException(error instanceof Error ? error : new Error(String(error)));
        span.setStatus({ code: FAILED });
      };
      const over = (error?: unknown) => {
        if (error !== undefined) broke(error);
        span.end();
        left(span);
      };
      const failed = (error: unknown): never => {
        span.setAttribute("http.response.status_code", 500);
        over(error ?? new Error(String(error)));
        throw error;
      };
      comes(span);
      // As the one of Node.js does: a request that is not sampled is a request too.
      return context.with(trace.setSpan(from, span).setValue(HTTP, { type: "http", span }), () => {
        try {
          const answer = handler.call(this, request, server);
          return answer instanceof Promise ? answer.then(answered, failed) : answered(answer);
        } catch (error) {
          return failed(error);
        }
      });
    };

  /** A route is a function, one for each method, or an answer that is always the same. */
  const routed = (route: string, does: unknown): unknown => {
    if (typeof does === "function") return followed(does as Handler, route);
    if (!isPlain(does)) return does;
    return Object.fromEntries(Object.entries(does).map(([method, one]) => [method, typeof one === "function" ? followed(one as Handler, route) : one]));
  };
  /** What was exported may be an app, and not options: Hono keeps a list of its own under `routes`, and a class its `port` on its prototype. */
  const all = (options: Options): Options => {
    const own = (value: unknown) => ({ value, enumerable: true });
    const { fetch, routes } = options;
    return Object.create(options, {
      ...(fetch && { fetch: own(followed(fetch)) }),
      ...(routes && isPlain(routes) && { routes: own(Object.fromEntries(Object.entries(routes).map(([route, does]) => [route, routed(route, does)]))) }),
    }) as Options;
  };

  const serve = bun.serve;
  bun.serve = (options) => {
    const server = serve(all(options));
    const reload = server.reload.bind(server);
    server.reload = (next) => reload(all(next));
    return server;
  };
}

type Route = { method: string; routeOptions: { url?: string } };
type Fastify = { addHook(name: string, does: (request: Route, reply: unknown, error: Error) => Promise<void>): void };

/** Fastify tells who listens that an app begins. */
export function followFastify({ trace }: Api) {
  subscribe("fastify.initialization", (said) => {
    const { fastify } = said as { fastify: Fastify };
    fastify.addHook("onRequest", async ({ method, routeOptions: { url } }) => {
      const span = url && isOurs() && trace.getActiveSpan();
      if (!span) return;
      span.updateName(`${method} ${url}`);
      span.setAttribute("http.route", url);
    });
    fastify.addHook("onError", async (_request, _reply, error) => void (isOurs() && trace.getActiveSpan()?.recordException(error)));
  });
}
