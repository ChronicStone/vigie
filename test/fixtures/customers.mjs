/** A shop where two customers are served at once. */
import { setTimeout as wait } from "node:timers/promises";
import { trace } from "@opentelemetry/api";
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

async function answer(url) {
  const { searchParams } = new URL(url, "http://shop.test");
  const id = searchParams.get("id");
  // Said in a step of the request, as a middleware is one, and known after it.
  if (id) await trace.getTracer("shop").startActiveSpan("who", async (step) => { customer.set({ customerId: id, plan: "team" }); step.end(); });
  await wait(Number(searchParams.get("wait")));
  bank.answered.emit({ orderId: `o_${id}` });
  // For this work alone, also in a step of it.
  if (id) customer.run({ customerId: `guest of ${id}` }, () => trace.getTracer("shop").startActiveSpan("guest", (step) => { bank.answered.emit({ orderId: `g_${id}` }); step.end(); }));
  return "ok";
}
async function open() {
  if (process.versions.bun) return console.log(`port ${Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async ({ url }) => new Response(await answer(url)) }).port}`);
  const { createServer } = await import("node:http");
  const server = createServer(async (request, response) => response.end(await answer(request.url)));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  console.log(`port ${server.address().port}`);
}
// A server hands what was around its start to all that it answers.
if (process.argv.includes("in-a-run")) await bank.opened.run(() => customer.run({ customerId: "who opened", plan: "none" }, open));
else await open();
