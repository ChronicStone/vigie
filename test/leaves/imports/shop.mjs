/** A shop that imports all that it needs, and nothing that it requires. `WORDS`: a file that only a loader of its own can read. */
import http, { createServer } from "node:http";
import express from "express";
import pino from "pino";

// Bun tells nobody what it loads.
if (process.versions.bun) (await import("@vigiejs/sdk")).vigie.start({ service: "shop", follow: { http } });
const { word } = process.env.WORDS ? await import(process.env.WORDS) : { word: "blue" };
const log = pino();
const app = express();
app.get("/cups/:id", (_, response) => {
  log.info("a cup was asked for");
  response.send(word);
});
const server = createServer(app).listen(0, "127.0.0.1", () => console.log(`HERE ${JSON.stringify({ shop: server.address().port })}`));
process.on("SIGTERM", () => server.close());
