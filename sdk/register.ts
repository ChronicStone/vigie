/**
 * Connects an app on Node.js or Bun that has no package of its own here, without a change in its code:
 *
 *     node --import @vigiejs/sdk/register server.js
 *
 * OpenTelemetry follows its requests, its queries and its calls, and what `@vigiejs/sdk` says leaves too, in the same traces.
 * Where to send comes from `VIGIE_URL` and `VIGIE_KEY`, also from a `.env`. Without an address, nothing starts.
 */
import { eachSays, saidIn } from "./contexts.ts";
import { elysia } from "./elysia.ts";
import { aboutPackage, fromEnv, readEnv } from "./env.ts";
import { deepStacks } from "./files.ts";
import { follow } from "./follow.ts";
import { following } from "./following.ts";
import { hono } from "./hono.ts";
import { sendBeforeLeaving, waits } from "./leaving.ts";
import { loadLoggers, loggers } from "./loggers.ts";
import { place } from "./options.ts";
import { followErrors } from "./refusals.ts";
import { type Around } from "./requests.ts";
import { say, surround } from "./runtime.ts";
import { followBun, followFastify } from "./servers.ts";
import { open } from "./start.ts";

readEnv();

/** Express, Fastify and Koa answer an error with one of these. */
function statusOf(error: unknown) {
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  return status ?? statusCode;
}

const said = fromEnv();
const url = said.url?.replace(/\/$/, "");
if (url && !URL.canParse(url)) say(`VIGIE_URL is not an address (${url}), so nothing is sent.`);
else if (url) {
  deepStacks();
  const { name = "app", version } = aboutPackage();
  const { service = name, environment = "development", release = version, key } = said;
  // Told of each logger as it is loaded, where OpenTelemetry can.
  place().findsLoggers = !process.versions.bun && !said.tracesOff;
  const telemetry = open({ service, url, key, release, environment });
  // Whatever the app says of itself later, with `vigie.start({ … })`, is added to this one.
  place().started = { service, ...telemetry };
  const traces = said.tracesOff ? undefined : followed();

  if (traces) waits().add(() => traces.flush());
  sendBeforeLeaving({
    flush: () => Promise.all([telemetry.flush(), traces?.flush()]),
    shutdown: () => Promise.all([telemetry.flush(), traces?.shutdown()]),
  });

  function followed() {
    const traces = follow({
      url: url!,
      key,
      resource: { "service.name": service, "deployment.environment.name": environment, "service.version": release },
      by: "@vigiejs/sdk",
      statusOf,
      // An answer from 400 to 499 is between the app and its caller, also where Express, Fastify or a library writes the error down.
      processors: () => [followErrors({ statusOf }), eachSays, following()],
      // Bun tells of no logger: `loadLoggers` looks for them there.
      ours: [hono, elysia, ...(process.versions.bun ? [] : loggers)] as never,
      isLeftOut: (path) => place().settled.ignore.paths.includes(path),
    });
    const { trace, context } = traces.otel;
    surround(() => {
      const span = trace.getActiveSpan()?.spanContext();
      return span && { trace: span.traceId, span: span.spanId, ...saidIn(context.active() as Around) };
    });
    // Nobody tells of a logger there.
    if (traces.isBeside && place().findsLoggers) loadLoggers();
    if (traces.isBeside) return traces;
    followBun(traces.otel);
    followFastify(traces.otel);
    return traces;
  }
}
