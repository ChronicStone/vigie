import { TELEMETRY_MIGRATIONS } from "../state/migrations/telemetry.ts";
import { lacking } from "../state/own-columns.ts";

const KEPT = ["logs", "spans", "metrics_gauge", "metrics_sum", "metrics_histogram"];

/**
 * The tables that questions read, in a database of their own, and its name. It is made once for each shape the tables have
 * had, and stays: a test then starts at once. What only pages read is left out, and nothing in it grows old.
 */
export async function replayStore(url: string): Promise<string> {
  const headers = { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" };
  const run = async (database: string, sql: string) => {
    const response = await fetch(`${url}/?${new URLSearchParams({ database })}`, { method: "POST", body: sql, headers }).catch(() => undefined);
    if (!response) throw new Error(`replay() needs a ClickHouse, and none answers at ${url}. Leave \`vigie\` running on this machine, or say where there is one with CLICKHOUSE_URL.`);
    const text = await response.text();
    if (!response.ok) throw new Error(text.slice(0, 600));
    return text.trim();
  };
  const statements = [...TELEMETRY_MIGRATIONS.flatMap(({ statements }) => statements({ mainEnvironment: "PRD" })), ...lacking([], [])];
  const name = `vigie_replay_${Bun.hash([...statements, ...KEPT].join()).toString(36)}`;
  const exists = async () => (await run("default", `EXISTS DATABASE ${name}`)) === "1";
  if (await exists()) return name;

  // Made aside, then named in one step: tests that start together never find half of it.
  const making = `${name}_${crypto.randomUUID().slice(0, 8)}`;
  await run("default", `CREATE DATABASE ${making}`);
  try {
    for (const statement of statements) await run(making, statement);
    const made = (await run(making, "SELECT name FROM system.tables WHERE database = currentDatabase() ORDER BY engine = 'MaterializedView' DESC")).split("\n");
    for (const table of made) if (!KEPT.includes(table)) await run(making, `DROP TABLE IF EXISTS \`${table}\``);
    for (const table of KEPT) await run(making, `ALTER TABLE ${table} REMOVE TTL`);
    await run("default", `RENAME DATABASE ${making} TO ${name}`);
  } catch (error) {
    await run("default", `DROP DATABASE IF EXISTS ${making} SYNC`);
    if (!(await exists())) throw error;
  }
  return name;
}
