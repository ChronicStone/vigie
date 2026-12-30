/** A shop that writes with pino, winston and bunyan, each as its own documentation says. Run by app-lines.test.ts under Node, under Bun and as one compiled file. */
import { createServer } from "node:http";
import { vigie } from "@vigiejs/sdk";
import bunyan from "bunyan";
import pino from "pino";
import pinoHttp from "pino-http";
import winston from "winston";

const { LINES, FLOOD, IN_ONE_FILE, OLDER } = process.env;
if (LINES === "off") vigie.start({ service: "shop", follow: { logs: false } });
if (LINES === "loggers") vigie.start({ service: "shop", follow: { console: false } });
if (IN_ONE_FILE) vigie.start({ service: "shop", follow: { winston, bunyan } });
const { flush } = vigie.start({ service: "shop", ignore: { paths: ["/health"] } });

if (OLDER) {
  const { default: older } = await import("pino-9");
  vigie.start({ service: "shop", follow: { pino: older } });
  older({ name: "older" }).info({ order: 7 }, "from an older pino");
}
const orders = pino({ name: "orders", redact: ["card"] });
const stock = winston.createLogger({ defaultMeta: { service: "stock" }, format: winston.format.json(), transports: [new winston.transports.Console()] });
/** Printed for people, in color, with a level of its own. */
const pretty = winston.createLogger({ levels: { error: 0, notice: 1, chatty: 2 }, level: "notice", format: winston.format.combine(winston.format.label({ label: "pretty" }), winston.format.simple()), transports: [new winston.transports.Console({ level: "chatty" }), new winston.transports.Console({ level: "error" })] });
const mails = bunyan.createLogger({ name: "mails" });

function write(where) {
  orders.child({ part: "pay" }).info({ order: 7, card: "4242", method: "card", service: "bank" }, `pino ${where}`);
  orders.debug("hidden by its level");
  stock.info(`winston ${where}`, { order: 7 });
  stock.debug("hidden by its level");
  pretty.chatty(`pretty ${where}`);
  mails.warn({ order: 7 }, `bunyan ${where}`);
  mails.debug("hidden by its level");
}
function refuse(message) {
  const error = Object.assign(new Error(message), { status: 409 });
  orders.warn(error, "pino could not");
  stock.warn("winston could not", error);
  mails.warn(error, "bunyan could not");
}
const web = pinoHttp({ logger: pino({ name: "web" }) });

function answer(path, request, response) {
  if (path === "/pay") write("inside");
  if (path === "/link") orders.info("sent https://shop.example/reset?token=t0ken-of-ann");
  if (path === "/health") orders.info("from the health check");
  if (path === "/taken") return refuse("Ada Lovelace has it"), 409;
  if (path === "/broken") return refuse("No stock"), 500;
  if (path === "/web" && response) {
    web(request, response);
    request.log.info("inside pino-http");
  }
  return 200;
}
let port;
if (process.versions.bun) ({ port } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => new Response("ok", { status: answer(new URL(request.url).pathname) }) }));
else {
  const server = createServer((request, response) => {
    const status = answer(request.url, request, response);
    // Later than what was written: a line with an error waits for this.
    setTimeout(() => response.writeHead(status).end(), 50);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  ({ port } = server.address());
}

if (FLOOD) {
  const began = performance.now();
  for (let i = 0; i < Number(FLOOD); i++) orders.info({ order: i, part: "pay" }, "counted");
  console.error(`FLOOD ${((performance.now() - began) * 1_000) / Number(FLOOD)}`);
} else {
  write("outside");
  console.log("from the console");
  for (const path of ["/pay", "/link", "/taken", "/broken", "/health", "/web"]) await (await fetch(`http://127.0.0.1:${port}${path}`, { headers: { cookie: "session=8f2c11d0" } })).text();
}
await new Promise((done) => setTimeout(done, 100));
// Once for what waits, and once for what an answer let go meanwhile.
await flush();
await flush();
process.exit();
