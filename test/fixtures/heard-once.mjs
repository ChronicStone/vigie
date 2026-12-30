/** A shop whose logger writes to a file, to two places at once, or in a form of its own, and which prints the same words by itself. Run by heard-once.test.ts. */
import { vigie } from "@vigiejs/sdk";
import pino from "pino";
import pinoPretty from "pino-pretty";

const { flush } = vigie.start({ service: "shop" });
const [toFile, pretty] = [pino({ transport: { target: "pino/file", options: { destination: process.env.FILE } } }), (more) => pinoPretty({ sync: true, colorize: true, ...more })];
const both = pino({}, pino.multistream([{ stream: process.stdout }, { level: "error", stream: process.stderr }]));
const files = pino({}, pino.multistream([{ stream: pino.destination({ fd: 1 }) }, { stream: pino.destination({ dest: 2, sync: false }) }]));
const bare = pino({}, pretty({ ignore: "time,pid,hostname" }));
const mixed = pino({}, pino.multistream([{ stream: process.stdout }, { stream: pretty() }]));
const inTurn = pino({}, { write: (text) => void setTimeout(() => process.stdout.write(text), 5) });
const noisy = pino({}, { write: (text) => (console.log("The file is turned"), process.stdout.write(text.replace("ada", "***"))) });
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

toFile.info("Order paid");
console.log("Order paid");
await pause(5);
console.log("Order paid, again: Order paid");
const refused = new Error("Card refused");
toFile.error(refused, "Not paid");
await pause(5);
console.error("Not paid", refused);
both.error(new RangeError("No stock"), "Not packed");
both.info("Packed");
files.error(new RangeError("No paper"), "Not printed");
bare.error(new RangeError("No van"), "Not sent");
bare.info("Sent");
mixed.error(new RangeError("No label"), "Not labelled");
inTurn.error(new RangeError("No bell"), "Not rung");
noisy.info("For ada");
for (let at = 0; at < 3; at++) console.log("The same");
await pause(150);
await flush();
process.exit();
