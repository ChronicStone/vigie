/** Says how much CPU a reading of all metrics takes with as many objects alive as it is told. `@vigiejs/sdk/register` is loaded first. */
import { metrics } from "@opentelemetry/api";

const provider = metrics.getMeterProvider();
const held = Array.from({ length: Number(process.argv[2]) }, (_, i) => ({ i, at: [i], name: `cup ${i}` }));
const took = [];
for (let i = 0; i < 6; i++) {
  await new Promise((next) => setTimeout(next, 50));
  const before = process.cpuUsage();
  // Read at once, and sent after: what is read holds the app.
  const sent = provider.forceFlush();
  await Promise.resolve();
  const { user, system } = process.cpuUsage(before);
  took.push((user + system) / 1_000);
  await sent;
}
console.log(JSON.stringify({ held: held.length, took: took.slice(1) }));
process.exit();
