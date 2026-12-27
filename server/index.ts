import { config } from "./config.ts";
import { whileStarting } from "./ingest/while-starting.ts";
import { TakenEarly } from "./ingest/taken-early.ts";
import { fromWhom } from "./ingest/routes.ts";
import { sayAside, startPipeline, stopPipeline, storeApart } from "./ingest/pipeline.ts";
import { chooseReader, ClickHouseError, exec, fitTheStore, ping } from "./lib/clickhouse.ts";
import { migrate } from "./schema.ts";
import { handleApp, handleSent } from "./app.ts";
import { mustSayWhoReads } from "./access/reading.ts";
import { outliveLostReads } from "./lib/lost-read.ts";
import { watchOwnLog } from "./lib/own-log.ts";
import { redactSecrets } from "./lib/secrets.ts";
import { startBackground } from "./background.ts";
import { hears } from "./state/hearing.ts";
import { stopUnfinished } from "./api/bulk.ts";
import { saysOf, unreadableSecrets } from "./api/kept-secrets.ts";
import { forgetSetupCode, hasOwner, migrateAuth, setupCode } from "./auth.ts";
import { roleWarnings } from "./lib/app-role.ts";
import { loadExtensions, registry, watchExtensions } from "./extensions/index.ts";

/** The store opens its door before its tables are loaded: a question about them waits, for as long as that takes. Any answer will do, even a refusal. */
// Without the name of the database in the address: the first start has none yet, and the store would refuse, in red, on somebody's first screen.
const tablesAnswer = () => exec(`SELECT count() FROM system.columns WHERE database = '${config.clickhouse.database}'`, { withDatabase: false, settings: { max_execution_time: 15 } }).then(() => true, (error: unknown) => error instanceof ClickHouseError && error.problem === "refused");

async function waitForClickHouse() {
  const from = Date.now();
  for (let attempt = 0; Date.now() - from < 5 * 60_000; attempt++) {
    if ((await ping()) && (await tablesAnswer())) return;
    if (attempt === 0) console.log(`Waiting for ClickHouse at ${config.clickhouse.url}…`);
    await Bun.sleep(1000);
  }
  throw new Error(`ClickHouse did not answer at ${redactSecrets(config.clickhouse.url)}`);
}

outliveLostReads();
watchOwnLog();

const [doorOfSent, doorOfApp] = [whileStarting(handleSent, { disk: new TakenEarly(config.dataDir, "sent"), store: storeApart, aside: sayAside, from: fromWhom }), whileStarting(handleApp, { disk: new TakenEarly(config.dataDir, "app"), store: storeApart, aside: sayAside, from: fromWhom })];
/** The runtime cuts there without a word. What Vigie takes is less, and it says so. */
const MOST_ARRIVING = 32 * 1024 * 1024;
Bun.serve({
  hostname: config.host,
  port: config.ingestPort,
  idleTimeout: 60,
  maxRequestBodySize: MOST_ARRIVING,
  fetch: (request, server) => doorOfSent.fetch(request, server.requestIP(request)?.address),
});
Bun.serve({
  hostname: config.host,
  port: config.uiPort,
  idleTimeout: 120,
  maxRequestBodySize: MOST_ARRIVING,
  fetch: (request, server) => doorOfApp.fetch(request, server.requestIP(request)?.address),
});

await waitForClickHouse();
await migrate();
// After the first start has made the database: before, the store refuses the question.
await chooseReader();
const { tight, limit } = await fitTheStore();
if (tight) {
  console.log(`Small profile: ClickHouse has ${Math.round(limit / 1e6)} MB, so Vigie asks it less at a time.`);
  // A burst waits at the sender's rather than in the memory that is left.
  if (!process.env.VIGIE_MAX_QUEUE_BYTES) config.ingest.maxQueueBytes = 16 * 1024 * 1024;
}
await migrateAuth();
// Some name a channel by the address it writes to.
for (const lost of await unreadableSecrets()) console.warn(saysOf(lost).replace(/\S+@\S+/g, "…"));
await loadExtensions();
watchExtensions();
const broken = registry.loaded.filter((l) => !l.ok);
for (const item of broken) console.warn(`Definition failed: ${item.file}: ${item.error}`);
startPipeline();
mustSayWhoReads();
startBackground();
stopUnfinished();

// Before the doors open: what they read by then is in memory for a second, as always.
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    // Asked twice, it means now.
    if (stopping) process.exit(1);
    stopping = true;
    void stopPipeline()
      .catch((error: unknown) => console.error("The last events could not be written:", error))
      .finally(() => process.exit(0));
  });
}

await Promise.all([doorOfSent.open(), doorOfApp.open()]);

// Both doors are open: from here on silence is the app's.
hears();

if (hasOwner()) forgetSetupCode();
else if (config.mode === "server") console.log(`First run. Create the owner at ${config.publicUrl} with this setup code: ${setupCode()}`);
// "vigie up" says it better, once everything is there.
if (process.env.VIGIE_STARTED_BY !== "up") console.log(`Vigie is running.\n  App:    ${config.publicUrl}\n  OTLP:   http://${config.host}:${config.ingestPort}/v1/{traces,logs,metrics}\n  MCP:    ${config.publicUrl}/mcp\n  Mode:   ${config.mode}`);
// Last, and not waited for: the database of the app may be away.
for (const warning of await roleWarnings()) console.warn(warning);
