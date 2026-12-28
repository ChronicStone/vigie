/** Next.js and SvelteKit trace themselves for whoever stands where OpenTelemetry does. When the app brings its own, that is where it goes. */
import { afterAll, expect, spyOn, test } from "bun:test";
import { context, metrics, propagation, trace } from "@opentelemetry/api";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { followSpans } from "../src/server/spans.ts";

const API = Symbol.for("opentelemetry.js.api.1");
afterAll(() => [context, metrics, propagation, trace].forEach((each) => each.disable()));

test.each([["sdk/place.ts", "packages/web/src/server/place.ts"], ["sdk/parts.ts", "packages/web/src/page/parts.ts"], ["cli/commands/tag.ts", "packages/web/src/server/tag.ts"], ["cli/drivers.ts", "packages/web/src/plugin/drivers.ts"]])("%s and its copy in this package say the same", async (...both) => {
  const [sdk, web] = await Promise.all(both.map((path) => Bun.file(`${import.meta.dir}/../../../${path}`).text()));
  expect(web!.split("\n").slice(1).join("\n")).toBe(sdk!);
});

test("one that registers later is not refused, and has what was asked of ours before", () => {
  const said = spyOn(console, "warn").mockImplementation(() => {});
  // Since 1.10 of `@opentelemetry/api`, what counts or logs leaves a place whose version nobody may write.
  (globalThis as Record<symbol, unknown>)[API] = Object.defineProperty({}, "version", { value: "1.10.0", enumerable: true });
  const told: string[] = [];
  expect(followSpans({ request: () => undefined, stage: ({ name }) => void told.push(name) })).toBe(true);
  // A framework asks for its tracer as it starts, and keeps it.
  const kept = (globalThis as unknown as Record<symbol, { trace: { getTracer(name: string): { startSpan(name: string): { end(): void } } } }>)[API]!.trace.getTracer("next.js");
  kept.startSpan("before").end();
  // By the package of the app too, whichever 1.x it has.
  trace.getTracer("shop").startSpan("own").end();
  expect([told, said.mock.calls.length]).toEqual([["before", "own"], 0]);
  // One that only counts takes nobody's place.
  expect(metrics.setGlobalMeterProvider({ getMeter: () => ({}) as never })).toBe(true);
  trace.getTracer("shop").startSpan("still ours").end();
  expect([told.at(-1), said.mock.calls.length]).toEqual(["still ours", 0]);

  const sent = new InMemorySpanExporter();
  expect(trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: sent })] }))).toBe(true);
  kept.startSpan("after").end();
  trace.getTracer("shop").startSpan("own").end();
  expect(sent.getFinishedSpans().map(({ name }) => name)).toEqual(["after", "own"]);
  expect(told).toEqual(["before", "own", "still ours"]);
  expect(said.mock.calls.map(([text]) => String(text))).toEqual([expect.stringContaining("/docs/install/beside")]);
  // And when theirs was there first, ours does not start.
  expect(followSpans({ request: () => undefined, stage: () => undefined })).toBe(false);
  said.mockRestore();
});
