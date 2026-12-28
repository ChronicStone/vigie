/** A shop where two customers are served at once. */
import { setTimeout as wait } from "node:timers/promises";
import { SpanKind, trace } from "@opentelemetry/api";
import { event, span, text, vigie } from "@vigiejs/sdk";

const customer = vigie.context({ customerId: text(), plan: text() });
const engine = vigie.context({ engine: text() });
const bank = vigie.events("bank", { answered: event({ orderId: text(), ...customer.fields }), opened: span({}) });
// True of the whole process.
engine.set(() => ({ engine: "v2" }));

// Asked for by nobody, as a message of a WebSocket is. Made before any request, so what it runs is in none.
let messages = 0;
const message = () => {
  customer.set({ customerId: "of nobody" });
  customer.run({ customerId: "of a message" }, () => bank.answered.emit({ orderId: `m_${messages++}` }));
};
// Before the first request, and while they run.
message();
setTimeout(() => setInterval(message, 40).unref(), 100);

// A worker of its own, which opens the span of each job. The second learns nothing from the first.
const job = (id, also) => trace.getTracer("shop").startActiveSpan("job", { kind: SpanKind.CONSUMER }, (step) => {
  if (also) customer.set(also);
  bank.answered.emit({ orderId: `j_${id}` });
  step.end();
});
customer.run({ customerId: "of a job" }, () => { job(1); job(2, { customerId: "learned" }); job(3); });

// A task of a clock, whose first step is over when it knows for whom it works.
trace.getTracer("shop").startActiveSpan("clock", (task) => {
  trace.getTracer("shop").startActiveSpan("query", (step) => step.end());
  customer.set({ customerId: "of the clock" });
  bank.answered.emit({ orderId: "c_1" });
  task.end();
});

/** Bun hands what was around the start of the server to each message. */
const websocket = {
  message(socket, id) {
    if (id !== "null") customer.set({ customerId: id });
    bank.answered.emit({ orderId: `w_${id}` });
    socket.send("ok");
  },
};
async function answer(url) {
  const { searchParams } = new URL(url, "http://shop.test");
  const id = searchParams.get("id");
  // Said in a step of the request, as a middleware is one, and known after it.
  if (id) await trace.getTracer("shop").startActiveSpan("who", async (step) => { customer.set({ customerId: id, plan: "team" }); step.end(); });
  // A worker that the first who needs it opens: what it does later is not for them.
  if (id === "quick") bank.opened.run(() => setInterval(() => job("later"), 40).unref());
  await wait(Number(searchParams.get("wait")));
  bank.answered.emit({ orderId: `o_${id}` });
  // For this work alone, also in a step of it.
  if (id) customer.run({ customerId: `guest of ${id}` }, () => trace.getTracer("shop").startActiveSpan("guest", (step) => { bank.answered.emit({ orderId: `g_${id}` }); step.end(); }));
  return "ok";
}
async function open() {
  if (process.versions.bun) return console.log(`port ${Bun.serve({ port: 0, hostname: "127.0.0.1", websocket, fetch: async (request, server) => (server.upgrade(request) ? undefined : new Response(await answer(request.url))) }).port}`);
  const { createServer } = await import("node:http");
  const server = createServer(async (request, response) => response.end(await answer(request.url)));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  console.log(`port ${server.address().port}`);
}
// A server hands what was around its start to all that it answers.
if (process.argv.includes("in-a-run")) await bank.opened.run(() => customer.run({ customerId: "who opened", plan: "none" }, async () => { await open(); await new Promise(() => {}); }));
// One that is over, while the server that it opened goes on.
else if (process.argv.includes("in-a-span")) await trace.getTracer("shop").startActiveSpan("start", async (span) => { await open(); span.end(); });
else await open();
