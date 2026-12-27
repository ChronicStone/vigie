/** A shop where two customers are served at once. `customer` is said once, before the app waits for anything. */
import { setTimeout as wait } from "node:timers/promises";
import { trace } from "@opentelemetry/api";
import { event, text, vigie } from "@vigiejs/sdk";

const customer = vigie.context({ customerId: text(), plan: text() });
const bank = vigie.events("bank", { answered: event({ orderId: text(), ...customer.fields }) });

async function answer(url) {
  const { searchParams } = new URL(url, "http://shop.test");
  const id = searchParams.get("id");
  // Said in a step of the request, as a middleware is one, and known after it.
  if (id) await trace.getTracer("shop").startActiveSpan("who", async (span) => { customer.set({ customerId: id, plan: "team" }); span.end(); });
  await wait(Number(searchParams.get("wait")));
  if (id) bank.answered.emit({ orderId: `o_${id}` });
  return "ok";
}
if (process.versions.bun) console.log(`port ${Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async ({ url }) => new Response(await answer(url)) }).port}`);
else {
  const { createServer } = await import("node:http");
  const server = createServer(async (request, response) => response.end(await answer(request.url))).listen(0, "127.0.0.1", () => console.log(`port ${server.address().port}`));
}
