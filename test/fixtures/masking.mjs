/**
 * A shop whose loggers take out what nobody may read, each in the ways that its own documentation gives. Every value that is
 * taken out has `raw-` in it. Run by app-masks.test.ts under Node, under Bun and as one compiled file.
 */
import { vigie } from "@vigiejs/sdk";
import bunyan from "bunyan";
import pino from "pino";
import winston from "winston";

// An app may write its own `console` before anything else: what it prints is what it says.
const { log } = console;
if (process.env.OWN_CONSOLE) console.log = (...line) => log(...line.map((one) => String(one).replace(/raw-\w+/g, "***")));

const { flush } = vigie.start({ service: "shop", follow: { console: true, winston, bunyan } });
const { combine, errors, json, printf, simple, splat, timestamp } = winston.format;
const given = () => ({ order: 7, card: "raw-card", buyer: { name: "raw-name", city: "Lyon" } });
const hide = (text) => text.replace(/raw-\w+/g, "***");
const mask = winston.format((info) => Object.assign(info, { message: hide(info.message), card: "***", buyer: { ...info.buyer, name: "***" } }));
const without = winston.format((info) => {
  const { card, buyer, ...rest } = info;
  return { ...rest, message: hide(info.message) };
});
const drops = winston.format((info) => (info.message.includes("health") ? false : info));
const place = (options) => new winston.transports.Console(options);
const write = (name, options) => {
  const logger = winston.createLogger({ defaultMeta: { service: name }, ...options });
  logger.info(`${name} paid with raw-card`, given());
  logger.info(`${name} health raw-dropped`);
  // Written while the first ones still leave, and once they have.
  setTimeout(() => (logger.info(`${name} again raw-card`, given()), logger.info(`${name} health raw-dropped`)), 20);
  return logger;
};

write("logger-json", { format: combine(drops(), mask(), json()), transports: [place()] });
write("place-json", { format: json(), transports: [place({ format: combine(drops(), mask(), json()) })] });
write("place-without", { transports: [place({ format: combine(drops(), without(), json()) })] });
write("replacer", { format: combine(drops(), json({ replacer: (key, value) => (key === "card" || key === "name" ? "***" : key === "message" ? hide(value) : value) })), transports: [place()] });
write("text", { format: combine(drops(), timestamp(), printf(({ level, message, order, buyer }) => `${level}: ${hide(message)} order=${order} ${buyer?.city}`)), transports: [place()] });
write("simple", { format: combine(drops(), mask(), simple()), transports: [place()] });
// A line for people and one for machines: only the second one takes something out. Then one that is dropped in one place alone.
write("two", { format: drops(), transports: [place({ format: json() }), place({ format: combine(mask(), json()) })] });
write("one-of-two", { format: combine(mask(), json()), transports: [place({ format: drops() }), place({ format: winston.format(() => false)() })] });
write("under", { format: drops(), transports: [place({ format: combine(mask(), json()) }), place({ level: "error", format: json() })] });

// An error, whose words are among the fields of the line and in its stack.
const breaks = (print) => winston.createLogger({ defaultMeta: { service: "broken" }, format: combine(errors({ stack: true }), splat(), print), transports: [place()] });
breaks(printf(({ level, message }) => `${level}: ${hide(message)}`)).error("broken alone", new Error("raw-words"));
breaks(printf(({ level, message, stack }) => `${level}: ${hide(message)} ${hide(stack)}`)).error("broken by", new Error("raw-words"));
breaks(json()).error("broken with", { err: Object.assign(new Error("raw-inside"), { code: "E_CARD" }) });

const orders = pino({ name: "pino-paths", redact: ["card", "buyer.name", "msg"] });
orders.info(given(), "pino-paths paid with raw-card");
const kept = pino({ name: "pino-all", messageKey: "text", redact: { paths: ["card", "err.card"], remove: true }, mixin: () => ({ shop: "Lyon", key: "raw-key" }), serializers: { text: hide, buyer: ({ city }) => ({ city }), key: () => "***" }, formatters: { log: (all) => ({ ...all, ip: undefined }) } });
kept.info({ ...given(), ip: "raw-ip" }, "pino-all paid with raw-card");
kept.child({ key: "raw-key" }).info({ err: Object.assign(new Error("closed"), { card: "raw-card" }) }, "pino-all child raw-card");
pino({ name: "pino-write", hooks: { streamWrite: hide } }).info(given(), "pino-write paid with raw-card");
pino({ name: "pino-method", hooks: { logMethod(line, print) { print.apply(this, line.map((one) => (typeof one === "string" ? hide(one) : { ...one, card: "***", buyer: undefined }))); } } }).info(given(), "pino-method paid with raw-card");

const mails = bunyan.createLogger({ name: "bunyan", serializers: { card: () => "***", buyer: ({ city }) => ({ city }) } });
mails.info(given(), "bunyan paid");

console.log("console paid with", process.env.OWN_CONSOLE ? "raw-card" : hide("raw-card"));

await new Promise((done) => setTimeout(done, 150));
await flush();
process.exit();
