import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Elysia, status, t } from "elysia";
import { Hono } from "hono";
import { followed as followedElysia } from "../../sdk/elysia.ts";
import { followed } from "../../sdk/hono.ts";
import { type Api, followBun, followFastify } from "../../sdk/servers.ts";

type Seen = { name: string; from?: string; ended: number; thrown?: string; times?: number } & Record<string, unknown>;
let seen: Seen[];
let api: Api;
const { serve } = Bun;
const OURS = Symbol.for("vigie.follows");

const follows = globalThis as { [OURS]?: boolean };
beforeEach(() => {
  seen = [];
  follows[OURS] = true;
  const current = new AsyncLocalStorage<{ span?: object }>();
  const spanOf = (one: Seen) => ({
    spanContext: () => ({ traceId: "", spanId: "" }),
    updateName: (name: string) => void (one.name = name),
    setAttribute: (name: string, value: unknown) => void (one[name] = value),
    setStatus: ({ code }: { code: number }) => void (one.code = code),
    recordException: (error: Error) => void Object.assign(one, { thrown: error.message, times: (one.times ?? 0) + 1 }),
    end: () => void one.ended++,
  });
  api = {
    context: { active: () => current.getStore() ?? {}, with: (next, run) => current.run(next as object, run) },
    propagation: { extract: (_context, headers) => ({ from: headers.get("traceparent") ?? undefined }) },
    trace: {
      getTracer: () => ({
        startSpan: (name, options, context) => {
          const one: Seen = { name, ended: 0, from: (context as { from?: string }).from, ...(options as { attributes: object }).attributes };
          seen.push(one);
          return spanOf(one);
        },
      }),
      setSpan: (context, span) => ({ ...context, span }),
      getActiveSpan: () => current.getStore()?.span as never,
    },
  };
});
afterEach(() => {
  Bun.serve = serve;
  delete follows[OURS];
});

test("every request of a Bun server is followed, with its route when Bun knows it", async () => {
  followBun(api);
  const server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    routes: { "/orders/:id": (request) => Response.json(request.params), "/tills": { POST: () => new Response("", { status: 201 }) }, "/ready": new Response("yes") },
    fetch: async ({ url }) => {
      if (url.endsWith("/lost")) throw new Error("No such place");
      return new Response("", { status: 503 });
    },
    error: () => new Response("", { status: 500 }),
  });
  const call = (path: string, init?: RequestInit) => fetch(new URL(path, server.url), init);
  expect(await (await call("/orders/o_1?x=1", { headers: { traceparent: "from-the-api" } })).json()).toEqual({ id: "o_1" });
  expect((await call("/tills", { method: "POST" })).status).toBe(201);
  expect(await (await call("/ready")).text()).toBe("yes");
  expect((await call("/elsewhere")).status).toBe(503);
  expect((await call("/lost")).status).toBe(500);
  expect(seen).toEqual([
    { name: "GET /orders/:id", from: "from-the-api", ended: 1, "http.request.method": "GET", "url.path": "/orders/o_1", "http.route": "/orders/:id", "http.response.status_code": 200 },
    { name: "POST /tills", from: undefined, ended: 1, "http.request.method": "POST", "url.path": "/tills", "http.route": "/tills", "http.response.status_code": 201 },
    { name: "GET", from: undefined, ended: 1, "http.request.method": "GET", "url.path": "/elsewhere", "http.response.status_code": 503, code: 2 },
    { name: "GET", from: undefined, ended: 1, "http.request.method": "GET", "url.path": "/lost", "http.response.status_code": 500, code: 2, thrown: "No such place", times: 1 },
  ]);

  // `bun --hot` gives the same server its new code.
  server.reload({ fetch: () => new Response("new") });
  expect(await (await call("/again")).text()).toBe("new");
  expect(seen.at(-1)).toMatchObject({ "url.path": "/again", ended: 1 });
  await server.stop(true);
});

test("an app that is given whole is served as it was, with its own port and its own list of routes", async () => {
  followBun(api);
  class App {
    routes = [{ path: "/a/:id", method: "GET" }];
    get port() { return 0; }
    fetch = () => new Response("ok");
  }
  const server = Bun.serve(new App() as never);
  expect(server.port).not.toBe(3000);
  expect(await (await fetch(new URL("/a/1", server.url))).text()).toBe("ok");
  expect(seen).toHaveLength(1);
  await server.stop(true);
});

test("Fastify says its routes and its errors on the request that is followed", async () => {
  followFastify(api);
  const hooks: Record<string, (...said: unknown[]) => Promise<void>> = {};
  channel("fastify.initialization").publish({ fastify: { addHook: (name: string, does: never) => void (hooks[name] = does) } });
  const span = api.trace.getTracer("").startSpan("GET", {}, {});
  await api.context.with(api.trace.setSpan({}, span), async () => {
    const answered = hooks.onRequest!({ method: "GET", routeOptions: { url: "/tills/:id" } });
    const failed = hooks.onError!({}, {}, new RangeError("This till is closed"));
    await Promise.all([answered, failed]);
  });
  expect(seen).toEqual([{ name: "GET /tills/:id", from: undefined, ended: 0, "http.route": "/tills/:id", thrown: "This till is closed", times: 1 }]);
});

test("Hono says its routes, also of an app inside another, and what was thrown", async () => {
  const Followed = followed(Hono as never, api) as unknown as typeof Hono;
  const orders = new Followed().get("/:id", (c) => c.text(c.req.param("id"))).post("/", () => { throw new RangeError("No basket"); });
  const app = new Followed().use("/orders/*", async (_, next) => next()).route("/orders", orders).all("/ping", (c) => c.text("yes")).get("*", (c) => c.text("a page"));
  app.onError((_, c) => c.text("Sorry", 500));
  const call = async (method: string, path: string) => {
    const span = api.trace.getTracer("").startSpan(method, {}, {});
    const { status } = await api.context.with(api.trace.setSpan({}, span), async () => app.request(path, { method }));
    const { name, thrown, times, "http.route": route } = seen.at(-1)!;
    // An app inside another passes it on, and it is said once.
    expect(times).toBe(thrown ? 1 : undefined);
    return { status, name, route, thrown };
  };
  expect(app).toBeInstanceOf(Hono);
  expect(await call("GET", "/orders/o_1")).toEqual({ status: 200, name: "GET /orders/:id", route: "/orders/:id", thrown: undefined });
  expect(await call("POST", "/orders")).toEqual({ status: 500, name: "POST /orders", route: "/orders", thrown: "No basket" });
  expect(await call("GET", "/ping")).toMatchObject({ route: "/ping" });
  expect(await call("GET", "/elsewhere")).toMatchObject({ route: "/*" });
  // Nothing answered this one.
  expect(await call("DELETE", "/elsewhere")).toEqual({ status: 404, name: "DELETE", route: undefined, thrown: undefined });
});

/** What Elysia does by itself, where a listener that comes too early would change it. */
function shop(Made: typeof Elysia) {
  const signed = new Made({ name: "signed" }).derive({ as: "global" }, ({ headers }) => ({ who: headers["x-who"] ?? "nobody" }));
  const tills = new Made({ prefix: "/tills" }).use(signed).get("/", ({ who }) => who).get("/:id", ({ params }) => params.id)
    .get("/broken", () => { throw new RangeError("This till is on fire"); })
    // It hears the routes that come after it, and not this one.
    .onError(({ error }) => new Response(`Sorry: ${(error as Error).message}`, { status: 503 }))
    .get("/late", () => { throw new RangeError("Too late"); });
  return new Made().get("/", "always the same").use(tills).get("/teapot", () => status(418, "tea")).get("/refused", () => { throw Object.assign(new Error("Already paid"), { status: 409 }); })
    .get("/typed", ({ query }) => query.n, { query: t.Object({ n: t.Numeric() }) }).all("/any/*", ({ params }) => params["*"]);
}
const asked = ["/", "/tills", "/tills/t_1", "/tills/broken", "/tills/late", "/teapot", "/refused", "/typed", "/typed?n=4", "/any/a/b", "/elsewhere"];

test("Elysia says its routes and what was thrown, and answers as it did", async () => {
  const [app, bare] = [shop(followedElysia(Elysia as never, api) as unknown as typeof Elysia), shop(Elysia)];
  const answer = async (from: { handle(request: Request): Promise<Response> }, path: string) => {
    const response = await from.handle(new Request(`http://shop.test${path}`));
    return { status: response.status, body: await response.text() };
  };
  const told: Record<string, unknown> = {};
  for (const path of asked) {
    const span = api.trace.getTracer("").startSpan("GET", {}, {});
    expect(await api.context.with(api.trace.setSpan({}, span), () => answer(app, path))).toEqual(await answer(bare, path));
    const { name, thrown, times } = seen.at(-1)!;
    expect(times).toBe(thrown ? 1 : undefined);
    told[path] = thrown ? [name, thrown] : name;
  }
  expect(app).toBeInstanceOf(Elysia);
  expect(told).toEqual({
    "/": "GET /", "/tills": "GET /tills", "/tills/t_1": "GET /tills/:id",
    "/tills/broken": ["GET /tills/broken", "This till is on fire"], "/tills/late": ["GET /tills/late", "Too late"],
    "/teapot": "GET /teapot", "/refused": "GET /refused", "/typed": "GET /typed", "/typed?n=4": "GET /typed", "/any/a/b": "GET /any/*",
    // Nothing answered this one.
    "/elsewhere": "GET",
  });
});

test("once something else follows the app, a Bun server is left to it", async () => {
  followBun(api);
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("yes") });
  follows[OURS] = false;
  expect(await (await fetch(server.url)).text()).toBe("yes");
  expect(seen).toEqual([]);
  await server.stop(true);
});
