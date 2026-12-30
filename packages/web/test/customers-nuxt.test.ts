/** Nitro answers on the HTTP server of Node, which says when each request begins and ends: who pays in a route of the server is on it. */
import { mock, test } from "bun:test";
import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { neverMixed, pay } from "./support/customers.ts";

test("in Nuxt, two customers at the same moment never mix", async () => {
  await mock.module("#vigie-server", () => ({ default: { service: "shop", url: "", build: "b1" } }));
  const { default: plugin } = await import("../src/nuxt/server.ts");
  const hooks: Record<string, (said: object) => void> = {};
  plugin({ hooks: { hook: (name: string, run: (said: object) => void) => (hooks[name] = run) } } as never);
  // Node says each on its own, from the socket that it came by.
  const ask = (who: string) => new Promise<void>((done) => setTimeout(async () => {
    const response = Object.assign(new EventEmitter(), { statusCode: 200, writableFinished: true, writeHead: () => {}, getHeader: () => undefined, appendHeader: () => {} });
    channel("http.server.request.start").publish({ request: { method: "POST", url: "/api/pay", headers: {} }, response });
    hooks.request!({ context: { matchedRoute: { path: "/api/pay" } } });
    await pay(who);
    channel("http.server.response.finish").publish({ response });
    done();
  }));
  await neverMixed(ask, "/api/pay");
});
