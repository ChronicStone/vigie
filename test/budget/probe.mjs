/** Says what the process holds and has used, when it is asked by a signal: a route for it would be one more request, and a line that is printed is one more that Vigie sends. */
import { writeSync } from "node:fs";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

process.on("SIGUSR2", () => {
  const { user, system } = process.cpuUsage();
  writeSync(3, `USES ${JSON.stringify({ rss: process.memoryUsage().rss, cpu: user + system })}\n`);
});
/** What is in use, once what is not has been collected. Node gives its collector to nobody who has not asked for it. */
process.on("SIGHUP", () => {
  if (globalThis.Bun) Bun.gc(true);
  else {
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc");
    // The second one takes what the first one only let go of.
    collect();
    collect();
  }
  const { heapUsed, external } = process.memoryUsage();
  writeSync(3, `LIVES ${JSON.stringify({ alive: heapUsed + (globalThis.Bun ? 0 : external) })}\n`);
});
globalThis.isHere = (port) => {
  const { user, system } = process.cpuUsage();
  writeSync(3, `HERE ${JSON.stringify({ port, ms: performance.now(), cpu: user + system })}\n`);
};
/** What each app answers, after a wait as long as a query, and with one line of its log. */
globalThis.shop = {
  rows: Array.from({ length: 50 }, (_, id) => ({ id, name: `lamp ${id}`, price: id * 1.5 })),
  wait: () => new Promise((next) => setTimeout(next, 5)),
};
