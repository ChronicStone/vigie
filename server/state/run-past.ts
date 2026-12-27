import { exec, query, whenFree } from "../lib/clickhouse.ts";
import { reading } from "../access/reading.ts";
import { db } from "./db.ts";
import { ON_DISK } from "./migrations/on-disk.ts";
import { AT_START, HISTORY, saidBefore } from "./migrations/run-events.ts";
import { uncounted } from "./uncounted.ts";

const DONE = "runs written until";
const read = db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?");
const write = db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
/** Older than anything that is kept. */
const ALL = "1970-01-01";
const ask = <T>(sql: string) => reading("everything", () => whenFree(() => query<T>(sql, { timeout: 60 }), 12));
const RUNS = "logs WHERE TaskId != ''";
const countOf = async (day: string) => (await ask<{ n: number }>(`SELECT count() AS n FROM ${RUNS} AND toDate(Timestamp) = '${day}'`))[0]!.n;

/** One day, made aside. It takes the place of what the views wrote of it since, which it holds too: done twice, it is the same. */
async function writeDay(day: string): Promise<void> {
  const before = await countOf(day);
  await exec("DROP TABLE IF EXISTS run_events_new SYNC");
  await exec("CREATE TABLE run_events_new AS run_events");
  await exec(`ALTER TABLE run_events_new MODIFY SETTING ${ON_DISK}`);
  for (const sql of saidBefore(`toDate(Timestamp) = '${day}'`)) await exec(`INSERT INTO run_events_new ${sql}`);
  // Something of that day came late, while it was made. It would be lost.
  if ((await countOf(day)) !== before) return writeDay(day);
  await exec(`ALTER TABLE run_events REPLACE PARTITION '${day}' FROM run_events_new`);
  await exec("DROP TABLE IF EXISTS run_events_new SYNC");
}

const dayAfter = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

/** What was said of each run before the days that Vigie started with, the last day first, while it runs. It goes on from where it stopped. */
export async function writePastRuns() {
  const done = read.get(DONE)?.value;
  if (done === ALL) return;
  const until = done ? `'${done}'` : `today() - ${AT_START}`;
  const days = await ask<{ day: string }>(`SELECT DISTINCT toString(toDate(Timestamp)) AS day FROM ${RUNS} AND toDate(Timestamp) < ${until} AND toDate(Timestamp) >= today() - ${HISTORY} ORDER BY day DESC`);
  const [first] = days;
  if (first) uncounted.jobs = dayAfter(first.day);
  for (const [i, { day }] of days.entries()) {
    await writeDay(day);
    write.run(DONE, day);
    uncounted.jobs = day;
    console.warn(`Writing once what was said of each run: ${day}, ${i + 1} of ${days.length} days.`);
  }
  write.run(DONE, ALL);
  uncounted.jobs = null;
}
