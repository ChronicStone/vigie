/** A shop that says what it knows of a request when its answer has left, and listens to that after us. Run by ends.test.ts, on Node. */
import { createServer } from "node:http";
import { inside } from "../../src/server/around.ts";
import { holding, serving } from "../../src/server/fetch.ts";
import { listenToNode } from "../../src/server/node.ts";
import { open, sendAll } from "../../src/server/send.ts";

// In place of the SDK, which says what the contexts of the app hold.
globalThis[Symbol.for("vigie@1")] = { says: ({ context }) => context };
open({ service: "shop", url: process.env.VIGIE });
listenToNode();
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const gone = {};
const server = createServer(async (request, response) => {
  const { said } = inside();
  const say = (order) => void (said["order.id"] = order);
  if (request.url === "/pay") return response.once("finish", () => say(1)), response.end("ok");
  if (request.url === "/pieces") {
    response.write("a");
    await pause(40);
    return response.once("finish", () => say(2)), response.end("b");
  }
  if (request.url === "/half") return response.once("close", () => say(3)), response.write("tick");
  // Its caller has gone long before the shop has an answer.
  gone[request.url]();
  await pause(120);
  if (request.url === "/never") return say(5);
  response.end("late");
  say(4);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const at = `http://127.0.0.1:${server.address().port}`;
for (const path of ["/pay", "/pieces"]) await (await fetch(at + path)).text();
const half = new AbortController();
await (await fetch(`${at}/half`, { signal: half.signal })).body.getReader().read();
half.abort();
for (const path of ["/left", "/never"]) {
  const left = new AbortController();
  gone[path] = () => left.abort();
  await fetch(at + path, { signal: left.signal }).catch(() => {});
}
// A framework that answers a `Request` has its answer long before the last event.
const events = serving(async () => {
  const { said } = inside();
  let most = 3;
  const pieces = new ReadableStream({
    async pull(pieces) {
      await pause(30);
      if (most-- > 0) return pieces.enqueue(new TextEncoder().encode("data: tick\n\n"));
      said["order.id"] = 6;
      pieces.close();
    },
  });
  return new Response(pieces, { headers: { "content-type": "text/event-stream" } });
});
await (await events(new Request("https://shop.example/events"))).text();
// Nitro has hooks of its own, before and after the framework in it, and routes that the framework never sees.
const say = (order) => void (inside().said["order.id"] = order);
const start = serving(async (request) => new Response(request.url.endsWith("/live") ? new Blob(["data: tick\n\n"]).stream() : "ok", request.url.endsWith("/live") ? { headers: { "content-type": "text/event-stream" } } : {}));
/** As h3 does, for what is to be known at the end of a stream. */
const watched = ({ body, headers }, over) => new Response(body.pipeThrough(new TransformStream({ flush: over })), { headers });
const app = holding(async (request) => {
  const answer = await (request.url.endsWith("/health") ? new Response("ok") : start(request));
  if (request.url.endsWith("/live")) return watched(answer, () => say(9));
  say(request.url.endsWith("/health") ? 8 : 7);
  return answer;
});
for (const path of ["start", "health", "live"]) await (await app(new Request(`https://shop.example/${path}`))).text();
// Under Nitro on Node, h3 listens to the answer of Node, which tells its end out of any request.
const sent = holding(async ({ runtime: { node } }) => {
  node.res.once("close", () => (inside() ? say(10) : undefined));
  return watched(new Response(new Blob(["data: tick\n\n"]).stream(), { headers: { "content-type": "text/event-stream" } }), () => {});
});
const nitro = createServer(async (_, res) => {
  const answer = await sent(Object.assign(new Request("https://shop.example/sent"), { runtime: { node: { res } } }));
  for await (const piece of answer.body) res.write(piece);
  await pause(60);
  res.end();
});
await new Promise((done) => nitro.listen(0, "127.0.0.1", done));
await (await fetch(`http://127.0.0.1:${nitro.address().port}`)).text();
await holding(async () => new Response("", { headers: { "content-type": "text/css" } }))(new Request("https://shop.example/shop.css"));
await pause(200);
await sendAll();
process.exit();
