/** An app that ends with an error that nobody caught, or by `process.exit`, has said what it said just before, and ends as soon as it did. */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const APP = `import http from "node:http";
import { event, text, vigie } from "@vigiejs/sdk";
import pino from "pino";
const log = pino({ base: null });
const { HOW } = process.env;
const { paid } = vigie.events("order", { paid: event({ orderId: text() }) });
const end = () => {
  log.info({ order: 7, password: "raw" }, "just before");
  paid.emit({ orderId: "o_7" });
  log.error(new Error("Card refused"), "not paid");
  if (HOW === "throw") throw new RangeError("No shelf");
  if (HOW === "reject") return void Promise.reject(new RangeError("No shelf"));
  if (HOW === "exits") process.exit(3);
};
if (HOW === "in a request") http.createServer(() => { log.error(new Error("Card refused"), "not paid"); setTimeout(() => { log.info("just before"); throw new RangeError("No shelf"); }, 5); }).listen(0, function () { setTimeout(() => http.get({ port: this.address().port }).on("error", () => {}), 200); });
else setTimeout(end, 300);
setInterval(() => {}, 1_000);
`;
const RUNS = [["Node.js", "node", "--import"], ["Bun", process.execPath, "--preload"]] as const;
const ENDS = [["throw", 1], ["reject", 1], ["exits", 3], ["in a request", 1]] as const;

test.each(RUNS.flatMap(([name, run, preload]) => ENDS.map(([how, code]) => [name, how, code, run, preload] as const)))("under %s, one that ends by %s", async (_, HOW, code, run, preload) => {
  const folder = mkdtempSync(join(root, "test/fixtures/last-"));
  // As far as a Vigie is: what is written behind an answer that is not there yet is never read.
  const vigie = standIn({ answersIn: 60 });
  try {
    writeFileSync(join(folder, "app.mjs"), APP);
    const ended = async (url: string) => {
      const app = Bun.spawn([run, preload, "@vigiejs/sdk/register", join(folder, "app.mjs")], { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "production", HOW, VIGIE_SERVICE: "shop", VIGIE_KEY: "k_1", VIGIE_URL: url }, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
      const wrong = await new Response(app.stderr).text();
      return { code: await app.exited, wrong };
    };
    const { code: gave, wrong } = await ended(vigie.url);
    expect({ gave, wrong: wrong.match(/\[vigie\].*/g) }).toEqual({ gave: code, wrong: null });
    if (HOW !== "exits") expect(wrong).toContain("No shelf");
    for (let i = 0; i < 100 && !vigie.events.some(({ message }) => message === "not paid"); i++) await Bun.sleep(10);
    const said = vigie.events.map(({ message, operation }) => message ?? operation).sort();
    expect(said).toEqual(HOW === "in a request" ? ["just before", "not paid"] : ["just before", "not paid", "order.paid"]);
    expect(vigie.events).toContainEqual(expect.objectContaining({ message: "not paid", level: "error", "exception.message": "Card refused" }));
    if (HOW !== "in a request") expect(vigie.events).toContainEqual(expect.objectContaining({ message: "just before", order: 7, password: "[REDACTED]" }));
    // Nobody is there: it ends as it does.
    expect((await ended("http://127.0.0.1:9")).code).toBe(code);
  } finally {
    await vigie.stop();
    rmSync(folder, { recursive: true, force: true });
  }
}, 30_000);
