/** A shop that writes with each logger there is, as its own documentation says, and with one that nobody knows. Vigie is told of none. Run by app-prints.test.ts under Node, under Bun and as one compiled file. */
import { writeSync, write as writeLater } from "node:fs";
import { createServer } from "node:http";
import { inspect } from "node:util";
import { ConsolaTransport } from "@loglayer/transport-consola";
import { PinoTransport } from "@loglayer/transport-pino";
import { configure, getConsoleSink, getLogger, jsonLinesFormatter } from "@logtape/logtape";
import { redactByField, redactByPattern, EMAIL_ADDRESS_PATTERN } from "@logtape/redaction";
import { vigie } from "@vigiejs/sdk";
import bunyan from "bunyan";
import { createConsola } from "consola";
import debug from "debug";
import { initLogger, log as evlog } from "evlog";
import log4js from "log4js";
import loglevel from "loglevel";
import { ConsoleTransport, LogLayer, StructuredTransport } from "loglayer";
import npmlog from "npmlog";
import pino from "pino";
import pinoPretty from "pino-pretty";
import { Roarr } from "roarr";
import signale from "signale";
import { Logger as TsLog } from "tslog";
import winston from "winston";

const { WHAT = "loggers", FOLLOW } = process.env;
const { flush } = vigie.start({ service: "shop", ...(FOLLOW && { follow: JSON.parse(FOLLOW) }) });

const sunk = {
  json: getConsoleSink({ formatter: jsonLinesFormatter }),
  text: getConsoleSink(),
  masked: redactByField(getConsoleSink({ formatter: redactByPattern(jsonLinesFormatter, [EMAIL_ADDRESS_PATTERN]) }), { fieldPatterns: [/card/], action: () => "***" }),
};
await configure({ sinks: sunk, loggers: [{ category: ["json"], sinks: ["json"], lowestLevel: "debug" }, { category: ["text"], sinks: ["text"], lowestLevel: "debug" }, { category: ["masked"], sinks: ["masked"], lowestLevel: "info" }, { category: ["logtape", "meta"], sinks: [], lowestLevel: "error" }] });
initLogger({ pretty: false, env: { service: "shop" }, ...(WHAT === "masks" && { redact: { paths: ["card"] } }) });
const four = log4js.getLogger();
four.level = "info";
loglevel.setLevel("info");
debug.enable("shop");
const [pinoNow, pinoLater, pinoPrettily, pinoElsewhere] = [pino(), pino(pino.destination({ sync: false })), pino(pinoPretty({ colorize: true, sync: true })), process.env.IN_ONE_FILE ? undefined : pino({ transport: { target: "pino-pretty" } })];
const wins = winston.createLogger({ transports: [new winston.transports.Console()] });
const bun = bunyan.createLogger({ name: "mails" });
const consola = createConsola({ level: 4 });
const ts = new TsLog({ type: "json" });
const tsText = new TsLog({ type: "pretty" });
const over = (transport) => new LogLayer({ transport });
const [layerText, layerJson, layerPino, layerConsola] = [over(new ConsoleTransport({ logger: console })), over(new StructuredTransport({ logger: console })), over(new PinoTransport({ logger: pino() })), over(new ConsolaTransport({ logger: createConsola({ level: 4 }) }))];
/** Of the shop itself. */
const till = { warn: (words, more) => process.stdout.write(`${JSON.stringify({ "@timestamp": new Date().toISOString(), lvl: "warning", category: ["till", "front"], ...more, msg: words })}\n`), say: (words) => process.stdout.write(`${new Date().toISOString()} [till] WARN  ${words}\n`) };

const LOGGERS = {
  console: (words) => console.log(words, { order: 7 }),
  "console.warn": (words) => console.warn(words, { order: 7 }),
  pino: (words) => pinoNow.info({ order: 7 }, words),
  "pino, later": (words) => pinoLater.info({ order: 7 }, words),
  "pino, pretty": (words) => pinoPrettily.info({ order: 7 }, words),
  ...(pinoElsewhere && { "pino, pretty in a worker": (words) => pinoElsewhere.info({ order: 7 }, words) }),
  winston: (words) => wins.info(words, { order: 7 }),
  bunyan: (words) => bun.info({ order: 7 }, words),
  consola: (words) => consola.info(words, { order: 7 }),
  "tslog, json": (words) => ts.info(words, { order: 7 }),
  "tslog, pretty": (words) => tsText.info(words, { order: 7 }),
  "logtape, json": (words) => getLogger(["json"]).info(`${words} {order}`, { order: 7 }),
  "logtape, text": (words) => getLogger(["text"]).warn(words, { order: 7 }),
  evlog: (words) => evlog.info({ message: words, order: 7 }),
  log4js: (words) => four.info(words, { order: 7 }),
  loglevel: (words) => loglevel.warn(words, { order: 7 }),
  signale: (words) => signale.info(words),
  roarr: (words) => Roarr.info({ order: 7 }, words),
  debug: (words) => debug("shop")(words),
  npmlog: (words) => npmlog.info("shop", words),
  "loglayer, console": (words) => layerText.withMetadata({ order: 7 }).warn(words),
  "loglayer, structured": (words) => layerJson.withMetadata({ order: 7 }).withError(new Error("late")).warn(words),
  "loglayer, pino": (words) => layerPino.withMetadata({ order: 7 }).warn(words),
  "loglayer, consola": (words) => layerConsola.withMetadata({ order: 7 }).warn(words),
  "of the shop, json": (words) => till.warn(words, { order: 7 }),
  "of the shop, text": (words) => till.say(words),
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** What no logger does, and an app may. */
async function awkward() {
  writeSync(1, "in one ");
  await pause(10);
  writeSync(1, "piece\n");
  const cut = Buffer.from("a caf\u00e9 is paid\n");
  writeSync(1, cut.subarray(0, 6));
  writeSync(1, cut.subarray(6));
  process.stdout.write("no end to it");
  await pause(200);
  process.stdout.write("\n");
  await new Promise((done) => writeLater(1, "written later\n", null, "utf8", done));
  await new Promise((done) => writeLater(1, Buffer.from("xx by its bytes\nyy"), 3, 13, null, done));
  process.stdout.write('{"level":"info","msg":"first of two","time":1000}\n{"level":"warn","msg":"second of two"}\n');
  process.stdout.write(`${inspect({ basket: "of one", lines: Array.from({ length: 5 }, (_, at) => ({ name: "a cup that is blue", at })) })}\n`);
  process.stderr.write(`${new Error("Out of cups").stack}\n`);
  process.stderr.write("on stderr, and well\n");
  process.stderr.write('level=error msg="Card refused" order=7\n');
  for (let at = 0; at <= 100; at += 10) process.stdout.write(`\r[${"=".repeat(at / 10)}] ${at}% drawn`);
  process.stdout.write("\n\u001b[2K\u001b[1Gdrawn again\n");
  process.stdout.write("\n  \n----------\n");
  process.stdout.write(Uint8Array.from([137, 80, 78, 71, 0, 1, 2, 3, 10]));
  process.stdout.write(Buffer.from("drawn").toString("base64"), "base64");
  // Bun writes `console` by another way than `stdout`, in the middle of what is still leaving.
  await new Promise((done) => process.stdout.write(`${"long ".repeat(250_000)}\n`, done));
  await pause(100);
  console.log("[vigie] of Vigie itself");
  await new Promise((done) => process.stdout.write("with an answer\n", done));
}

/** Every value that nobody may read has `raw-` in it. */
let asked = 0;
function masks() {
  getLogger(["masked"]).info("logtape paid by {mail}", { mail: "raw-ann@shop.example", card: "raw-card", order: 7 });
  getLogger(["masked"]).debug("raw-under its level");
  evlog.info({ message: "evlog paid", card: "raw-card", order: 7 });
  class Buyer {
    name = "raw-name";
    [inspect.custom]() {
      asked++;
      return "Buyer(***)";
    }
  }
  class Card {
    number = "raw-number";
    toJSON() {
      asked++;
      return { number: "***" };
    }
  }
  const basket = { order: 7, a: { b: { c: { d: "raw-deep" } } }, get total() { return asked++, "raw-total"; } };
  Object.defineProperty(basket, "hidden", { value: "raw-hidden", enumerable: false });
  console.log("basket", basket);
  asked = 0;
  console.log("buyer", { order: 7, buyer: new Buyer() });
  const once = asked;
  asked = 0;
  // Its number is printed: this one is for whoever writes it as JSON.
  if (process.env.CARD) console.log("card", { order: 7, card: new Card() });
  console.log("proxy", new Proxy({ order: 7 }, { get: () => (asked++, "raw-proxy"), ownKeys: () => (asked++, []), getPrototypeOf: () => (asked++, null) }));
  const round = { order: 7, name: "round" };
  round.self = round;
  console.log("round", round);
  console.log("%s paid %d of %o%c.", "ann", 7, { cups: 2 }, "color: red");
  console.log({ level: "warn", msg: "a record", order: 7, logger: "till" });
  console.log({ order: 7, paid: true });
  console.log("many", ["a", "b"], new Map([["cups", 2]]));
  console.error("failed", Object.assign(new RangeError("too many", { cause: new Error("no more cups") }), { code: "E_CUPS" }));
  console.error(new TypeError("alone"));
  // What it throws, it throws at the app as well.
  console.log("throws", { order: 7, get price() { throw new Error("raw-thrown"); } });
  console.log("big", { order: 7, all: Array.from({ length: 50_000 }, (_, at) => at) });
  const later = { order: 7 };
  console.log("now", later);
  later.order = 8;
  process.stderr.write(`ASKED ${once} ${asked}\n`);
}
function refuse(words) {
  const error = Object.assign(new Error(words), { status: 409 });
  console.error("console", error);
  consola.error(error);
  process.stdout.write(`${JSON.stringify({ level: "warn", msg: `json ${words}`, err: { type: "Error", message: words, stack: error.stack, status: 409 } })}\n`);
  process.stderr.write(`${error.stack}\n`);
}

function answer(path) {
  if (path === "/taken") return refuse("Ada Lovelace has it"), 409;
  if (path === "/broken") return refuse("No stock"), 500;
  if (path === "/two") for (const where of ["first", "second"]) LOGGERS["tslog, json"](`tslog ${where}`);
  if (path === "/pay") for (const [name, say] of Object.entries(LOGGERS)) say(`${name} inside`);
  return 200;
}
let port;
if (process.versions.bun) ({ port } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => new Response("ok", { status: answer(new URL(request.url).pathname) }) }));
else {
  const server = createServer((request, response) => {
    const status = answer(request.url);
    setTimeout(() => response.writeHead(status).end(), 50);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  ({ port } = server.address());
}

if (WHAT === "awkward") await awkward();
if (WHAT === "masks") masks();
if (WHAT === "refusals") for (const path of ["/taken", "/broken"]) await (await fetch(`http://127.0.0.1:${port}${path}`)).text();
if (WHAT === "together") {
  const ask = async () => (await fetch(`http://127.0.0.1:${port}/two`)).text();
  await ask();
  await pause(100);
  await vigie.run("beside", ask);
}
if (WHAT === "loggers") {
  // The worker of one of them is slow to start.
  await pause(300);
  await (await fetch(`http://127.0.0.1:${port}/pay`)).text();
  for (const [name, say] of Object.entries(LOGGERS)) say(`${name} outside`);
}
await pause(600);
await flush();
process.exit();
