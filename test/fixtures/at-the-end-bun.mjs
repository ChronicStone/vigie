/** The same shop on the server of Bun, with what evlog has for Hono and for Elysia. Run by at-the-end.test.ts. */
import { vigie } from "@vigiejs/sdk";
import { initLogger } from "evlog";

const { flush } = vigie.start({ service: "shop" });
initLogger({ pretty: false, silent: true, drain() {}, env: { service: "shop" } });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const left = new AbortController();

/** Tells its caller as it goes: what is said at the last piece is of the request too. */
const pieces = (most, over) =>
  new Response(
    new ReadableStream({
      async pull(pieces) {
        await pause(20);
        if (most-- > 0) return pieces.enqueue(new TextEncoder().encode("data: tick\n\n"));
        over();
        pieces.close();
      },
      cancel: over,
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
const answer = async (path, log) => {
  if (path === "/pay") return log.set({ order: { id: 1 } }), new Response("ok");
  if (path === "/left") {
    log.set({ order: { id: 2 } });
    setTimeout(() => left.abort(), 20);
    await pause(150);
    return new Response("late");
  }
  if (path === "/pieces") return pieces(3, () => log.set({ order: { id: 3 } }));
  return pieces(10_000, () => log.set({ order: { id: 4 } }));
};

let fetches;
if (process.env.SERVER === "elysia") {
  const [{ Elysia }, { evlog }] = await Promise.all([import("elysia"), import("evlog/elysia")]);
  fetches = new Elysia().use(evlog()).get("/:what", ({ path, log }) => answer(path, log)).fetch;
} else {
  const [{ Hono }, { evlog }] = await Promise.all([import("hono"), import("evlog/hono")]);
  const app = new Hono();
  app.use(evlog());
  app.get("/:what", (c) => answer(c.req.path, c.get("log")));
  fetches = app.fetch;
}
const at = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: fetches }).url.origin;
await (await fetch(`${at}/pay`)).text();
await fetch(`${at}/left`, { signal: left.signal }).catch(() => {});
await (await fetch(`${at}/pieces`)).text();
const stop = new AbortController();
const half = await fetch(`${at}/half`, { signal: stop.signal });
await half.body.getReader().read();
stop.abort();
await pause(300);
await flush();
process.kill(process.pid, "SIGTERM");
