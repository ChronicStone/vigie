/** A shop on Hono that writes with evlog, as its own documentation says. Run by app-evlog.test.ts, under Node, under Bun and as one compiled file. */
import { createServer } from "node:http";
import { vigie } from "@vigiejs/sdk";
import { createError, createLogger, initLogger, log } from "evlog";
import * as diagnostics from "evlog/diagnostics";
import { evlog } from "evlog/hono";
import { Hono } from "hono";

const { DRAIN, PRETTY, SILENT, GIVEN, SLOW, SAMPLED, FOLLOW = "{}" } = process.env;
const { flush } = vigie.start({ service: "shop", follow: { ...JSON.parse(FOLLOW), ...(GIVEN && { evlog: diagnostics }) } });
initLogger({ env: { service: "shop" }, pretty: Boolean(PRETTY), silent: Boolean(SILENT), redact: { paths: ["card"] }, sampling: { rates: { info: SAMPLED ? 0 : 100 }, keep: [{ status: 400 }] }, ...(DRAIN && { drain: vigie.drain }) });
// What it does to be heard is not over at once.
await new Promise((done) => setTimeout(done, 100));

const app = new Hono();
app.use(evlog({ keep: async (told) => void (told.context.vip && (told.shouldKeep = true)), enrich: async ({ event }) => { if (SLOW) await new Promise((done) => setTimeout(done, 80)); event.region = "eu"; } }));
app.get("/pay", (c) => {
  const event = c.get("log");
  event.set({ order: { id: 7, items: 2 }, card: "raw-card", customerId: "c_7", user: { id: "u_1" } });
  event.info("packed");
  event.warn("one cup is broken");
  event.set({ ai: { model: "large", inputTokens: 12 } });
  event.audit?.({ action: "order.pay", actor: { type: "user", id: "u_1" }, target: { type: "order", id: "7" }, outcome: "success" });
  // A call of the app has the same words, and is no request of it.
  console.log(JSON.stringify({ level: "info", message: "bank asked", method: "POST", path: "/charge", status: 200, durationMs: 4 }));
  log.info({ message: "beside", order: 7 });
  return c.text("ok");
});
app.get("/handled", (c) => {
  c.get("log").error(createError({ message: "No printer", status: 200, why: "It is off", fix: "Turn it on" }));
  return c.text("ok");
});
app.get("/taken", () => {
  throw createError({ status: 409, message: "Ada Lovelace has it", why: "Ada Lovelace came first" });
});
app.onError((error, c) => c.text(error.message, error.status ?? 500));
/** It keeps none of these. */
app.get("/dropped", (c) => (c.get("log").discard?.(), c.text("ok")));

let port;
if (process.versions.bun) ({ port } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch }));
else {
  const server = createServer(async (request, response) => {
    const answer = await app.fetch(new Request(`http://127.0.0.1${request.url}`, { method: request.method, headers: request.headers }));
    response.writeHead(answer.status).end(await answer.text());
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  ({ port } = server.address());
}
for (const path of ["/pay", "/handled", "/taken", "/dropped"]) await (await fetch(`http://127.0.0.1:${port}${path}?page=2`)).text();
const job = createLogger({ job: "invoice" });
job.set({ rows: 3 });
job.emit();
log.info({ message: "outside", order: 8 });
await vigie.run("print", async () => {
  const mine = createLogger({ job: "print" });
  mine.set({ pages: 3 });
  mine.emit();
});
await new Promise((done) => setTimeout(done, 300));
await flush();
// Its traces leave when it is told to stop.
process.kill(process.pid, "SIGTERM");
