/** Next.js follows itself and tells `register`: who pays in a server action is on the request that asked for it. */
import { join } from "node:path";
import { expect, test } from "bun:test";
import { register } from "../src/next/register.ts";
import { neverMixed, pay } from "./support/customers.ts";

type Span = { setAttribute(name: string, value: unknown): void; end(): void };
type Tracer = { startActiveSpan<T>(name: string, options: object, run: (span: Span) => T): T };

test("in Next.js, two customers at the same moment never mix", async () => {
  register();
  const tracer = (globalThis as unknown as Record<symbol, { trace: { getTracer(name: string): Tracer } }>)[Symbol.for("opentelemetry.js.api.1")]!.trace.getTracer("next.js");
  const step = <T>(type: string, more: object, run: (span: Span) => Promise<T>) =>
    tracer.startActiveSpan(type, { attributes: { "next.span_type": type, ...more } }, async (span) => {
      try {
        return await run(span);
      } finally {
        span.end();
      }
    });
  await neverMixed((who) => step("BaseServer.handleRequest", { "http.method": "POST", "http.target": "/checkout" }, async (span) => {
    span.setAttribute("next.route", "/checkout");
    await step("AppRender.getBodyResult", {}, () => pay(who));
  }), "/checkout");
});

test("what the server says last leaves before Next.js ends its process, and `process.exit` ends it at once", async () => {
  const got: string[] = [];
  const vigie = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) { got.push(await request.text()); return new Response("{}"); } });
  const end = async (url: string) => {
    const app = Bun.spawn([process.execPath, join(import.meta.dir, "fixtures/next-ends.ts")], { env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: url }, stdout: "pipe", stderr: "ignore" });
    const from = performance.now();
    const out = await new Response(app.stdout).text();
    await app.exited;
    return { out, code: app.exitCode, ms: performance.now() - from };
  };
  try {
    const [there, away] = await Promise.all([end(vigie.url.origin), end("http://127.0.0.1:9")]);
    for (const { out, code, ms } of [there, away]) expect({ out, code, isSoon: ms < 1_500 }).toEqual({ out: "asked\n", code: 143, isSoon: true });
    expect(got.join("")).toContain("the last one");
    // The same millisecond as the exit: the run is over once this has arrived.
    expect(got.join("")).toMatch(/"operation":"ship-parcel".*"outcome":"succeeded"/);
  } finally {
    await vigie.stop(true);
  }
}, 20_000);
