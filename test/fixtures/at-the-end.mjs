/** A shop whose logger says all of a request when its answer has left: evlog by its toolkit, or pino-http. Run by at-the-end.test.ts, on each server that Vigie follows. */
import { createServer } from "node:http";
import { vigie } from "@vigiejs/sdk";
import { initLogger } from "evlog";
import { bindNodeResponseLifecycle, defineFrameworkIntegration } from "evlog/toolkit";
import { createLoggerStorage } from "evlog/toolkit/storage";
import pinoHttp from "pino-http";

const { SERVER = "http", LOGGER = "evlog" } = process.env;
const { flush } = vigie.start({ service: "shop" });
initLogger({ pretty: false, silent: true, drain() {}, env: { service: "shop" } });

const { storage, useLogger } = createLoggerStorage("request", "shop");
const requests = defineFrameworkIntegration({
  name: "shop",
  extractRequest: (request) => ({ method: request.method, path: request.url, headers: request.headers }),
  attachLogger: () => {},
  storage,
});
/** What the shop knows of a request, on its logger, which says it at the end. */
const known = new WeakMap();
const pino = pinoHttp({ customProps: (_, response) => known.get(response) ?? {} });
const saying = (request, response, next) => {
  if (LOGGER === "pino") return pino(request, response), next((fields) => void known.set(response, { ...known.get(response), ...fields }));
  const { logger, finish, runWith } = requests.start(request);
  bindNodeResponseLifecycle(response, logger, finish);
  return runWith(() => next((fields) => useLogger().set(fields)));
};
const left = new AbortController();
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
/** One answer at once, one whose caller has left before it, one in pieces, and one that its caller leaves in the middle. */
async function answer(path, response, say) {
  if (path === "/pay") return say({ order: { id: 1 } }), response.end("ok");
  if (path === "/left") {
    say({ order: { id: 2 } });
    setTimeout(() => left.abort(), 20);
    await pause(150);
    return response.end("late");
  }
  if (path === "/pieces") {
    for (const piece of ["a", "b", "c"]) {
      response.write(piece);
      await pause(60);
    }
    return say({ order: { id: 3 } }), response.end();
  }
  say({ order: { id: 4 } });
  while (!response.destroyed && !response.closed) {
    response.write("tick");
    await pause(20);
  }
}
const plain = (request, response) => saying(request, response, (say) => answer(request.url, response, say));

let port;
if (SERVER === "express") {
  const { default: express } = await import("express");
  const app = express();
  app.use((request, response, next) => saying(request, response, (say) => ((request.say = say), next())));
  app.get("/:what", (request, response) => answer(request.path, response, request.say));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  ({ port } = server.address());
} else if (SERVER === "fastify") {
  const { default: fastify } = await import("fastify");
  const app = fastify();
  app.addHook("onRequest", (request, reply, next) => saying(request.raw, reply.raw, (say) => ((request.say = say), next())));
  app.get("/:what", (request, reply) => (reply.hijack(), answer(request.url, reply.raw, request.say)));
  await app.listen({ port: 0, host: "127.0.0.1" });
  ({ port } = app.server.address());
} else {
  const server = createServer(plain);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  ({ port } = server.address());
}
const at = `http://127.0.0.1:${port}`;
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
