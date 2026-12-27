import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { routePage } from "../../server/api/routes.ts";
import { config } from "../../server/config.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const env = config.ingest.defaultEnvironment;
const now = Math.floor(Date.now() / MINUTE) * MINUTE;
const from = now - 60 * MINUTE;

/** Two calls a minute on each of two machines. `took` in ms: of a minute when the machine is held up, and of the others. */
async function calls(route: string, held: string, free: string) {
  await exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, InstanceId, LogAttributes) SELECT fromUnixTimestamp64Milli(toInt64(${from} + number * 15000)) AS at, '${env}', 'api', if(number % 2, 'one', 'two') AS machine,
    map('kind', 'request', 'method', 'GET', 'route.pattern', '${route}', 'status', '200', 'durationMs', toString(if(machine = 'one' AND intDiv(number, 4) BETWEEN 20 AND 44, ${held}, ${free}) + cityHash64(number, '${route}') % 40)) FROM numbers(236)`);
}

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await calls("/slowed", "900", "100");
  await calls("/same", "100", "100");
  await calls("/barely", "115", "100");
  // The loop of "one" is late for 25 minutes. "two" works hard, as it does all day, and answers.
  await exec(`INSERT INTO metrics_gauge (TimeUnix, Environment, ServiceName, MetricName, MetricUnit, Attributes, Value) SELECT fromUnixTimestamp64Milli(toInt64(${from} + number * 60000)), '${env}', 'api', 'nodejs.eventloop.delay.p99', 's', map('service.instance.id', 'one'), if(number BETWEEN 20 AND 44, 0.34, 0.012) FROM numbers(60)`);
  await exec(`INSERT INTO metrics_gauge (TimeUnix, Environment, ServiceName, MetricName, MetricUnit, Attributes, Value) SELECT fromUnixTimestamp64Milli(toInt64(${from} + number * 60000)), '${env}', 'api', 'process.cpu.utilization', '1', map('service.instance.id', 'two'), 0.6 FROM numbers(60)`);
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("a route while its machine is held up", () => {
  const read = async (route: string, start = from) => (await forVigie(() => routePage({ env, from: start, to: now, method: "GET", route }))).pressure;
  test("its calls then against the others, on the machine and in the minutes it was", async () => {
    const found = await read("/slowed");
    expect(found?.held).toBeWithin(900, 940);
    expect(found?.free).toBeWithin(100, 140);
  });
  test("nothing when they take as long, when it is a few milliseconds, or when the period holds too few of either", async () => {
    expect(await read("/same")).toBeNull();
    expect(await read("/barely")).toBeNull();
    expect(await read("/slowed", now - 20 * MINUTE)).toBeNull();
  });
});
