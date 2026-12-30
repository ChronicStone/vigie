/** An app that says something of each kind and is then told to stop, as it ends when nobody helps it. Run by ending.test.ts under Node, under Bun and as one compiled file. */
import { createServer } from "node:http";
import { vigie } from "@vigiejs/sdk";
import pino from "pino";

const { HOW } = process.env;
vigie.start({ service: "shop" });
const log = pino({ name: "orders" });
const server = createServer((_, answer) => (log.info("asked"), answer.end("ok")));
await new Promise((open) => server.listen(0, "127.0.0.1", open));
const ask = () => fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { connection: "close" } }).then((answer) => answer.text());
await ask();
const work = (name) => vigie.run(name, { id: name }, async () => log.info(`${name} is over`));
await work("first");
console.log("TOLD");
if (HOW) process.on("SIGTERM", async () => {
  server.close();
  // Its last job takes a moment, and then a queue closes.
  await new Promise((done) => setTimeout(done, 60));
  await work("last");
  await new Promise((done) => setTimeout(done, 40));
  if (HOW === "exits") {
    process.exit(3);
    console.log("AFTER THE EXIT");
  }
});
process.kill(process.pid, "SIGTERM");
