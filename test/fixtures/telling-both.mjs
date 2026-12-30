/** Loggers that print their lines and give them to `vigie.drain` too. Two requests are answered in one turn. Run by app-tells.test.ts. */
import { createServer } from "node:http";
import { configure, getConsoleSink, getLogger, jsonLinesFormatter } from "@logtape/logtape";
import { redactByField } from "@logtape/redaction";
import { vigie } from "@vigiejs/sdk";
import { Logger } from "tslog";

const { flush } = vigie.start({ service: "shop" });
const json = redactByField(getConsoleSink({ formatter: jsonLinesFormatter }), { fieldPatterns: ["card"], action: () => "***" });
const text = getConsoleSink();
const emit = vigie.drain;
await configure({ sinks: { json, text, vigie: emit }, loggers: [{ category: "after", sinks: ["json", "vigie"], lowestLevel: "info" }, { category: "before", sinks: ["vigie", "json"], lowestLevel: "info" }, { category: "words", sinks: ["text", "vigie"], lowestLevel: "info" }, { category: ["logtape", "meta"], sinks: [], lowestLevel: "error" }] });
const LOGGERS = { after: getLogger("after"), before: getLogger("before"), words: getLogger("words") };
const collects = new Logger({ name: "collects", type: "json", mask: { keys: ["card"] } });
const pretty = new Logger({ name: "pretty", type: "pretty", mask: { keys: ["card"] } });
for (const one of [collects, pretty]) one.attachTransport(vigie.drain);

function say(who) {
  for (const [name, logger] of Object.entries(LOGGERS)) logger.info(`${name} for {who}`, { who, order: 7, ...(name !== "words" && { card: "raw-card" }) });
  collects.info(`collects for ${who}`, { order: 7, card: "raw-card" });
  collects.error(`collects failed for ${who}`, new RangeError("too many"));
  pretty.warn(`pretty for ${who}`, { order: 7, card: "raw-card" });
}

/** Both are answered once both are there. */
let count = 0;
let open;
const isFull = new Promise((done) => (open = done));
async function both(who) {
  if (++count === 2) open();
  await isFull;
  say(who);
  return "ok";
}
const names = (url) => new URL(url, "http://shop.example").pathname.slice(1);
let port;
if (process.versions.bun) ({ port } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async ({ url }) => new Response(await both(names(url))) }));
else {
  const server = createServer(async ({ url }, response) => response.end(await both(names(url))));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  ({ port } = server.address());
}
await Promise.all(["ada", "bob"].map(async (who) => (await fetch(`http://127.0.0.1:${port}/${who}`)).text()));
await flush();
process.kill(process.pid, "SIGTERM");
