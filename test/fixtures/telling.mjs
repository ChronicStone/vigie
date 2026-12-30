/** Loggers that print nothing here, and what their documentation has for that: each is given `vigie.drain`. Run by app-tells.test.ts. */
import { createServer } from "node:http";
import { configure, getLogger } from "@logtape/logtape";
import { vigie } from "@vigiejs/sdk";
import { BlankTransport, LogLayer } from "loglayer";

const { flush } = vigie.start({ service: "shop" });
const emit = vigie.drain;

await configure({ sinks: { vigie: vigie.drain }, loggers: [{ category: "till", sinks: ["vigie"], lowestLevel: "info" }, { category: ["logtape", "meta"], sinks: [], lowestLevel: "error" }] });
const tape = getLogger(["till", "front"]);
const layer = new LogLayer({ transport: new BlankTransport({ shipToLogger: (told) => (vigie.drain(told), told.messages) }) });

function say(where) {
  tape.info(`{cups} cups ${where} by {name}.`, { cups: 2, name: "till", order: 7 });
  tape.debug(`not asked for ${where}`);
  layer.withContext({ order: 7 }).withError(new RangeError("too many")).withMetadata({ cups: 3 }).error(`layer ${where}`);
  emit({ level: "warn", message: `whole ${where}`, fields: { order: 7 }, error: new TypeError("no card"), logger: "bank", time: Date.now() });
  emit({ severity: "ERROR", msg: `flat ${where}`, order: 7 });
  emit({ message: `words alone ${where}` });
  emit(`text ${where}`);
  emit([{ level: 20, msg: `first of two ${where}` }, { level: 50, msg: `second of two ${where}`, order: 7 }]);
}
/** It never fails, whatever it is given. */
const round = { level: "info", message: "round", order: 7 };
round.self = round;
const throws = { level: "info", get message() { throw new Error("raw-throws"); } };
for (const odd of [round, throws, undefined, null, 7, [], new Proxy({}, { get() { throw new Error("raw-proxy"); } })]) emit(odd);
emit({ level: "info", message: "after all that", order: 7 });

say("outside");
let port;
if (process.versions.bun) ({ port } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => (say("inside"), new Response("ok")) }));
else {
  const server = createServer((_, response) => (say("inside"), response.end("ok")));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  ({ port } = server.address());
}
await (await fetch(`http://127.0.0.1:${port}/`)).text();
await flush();
process.exit();
