/** A real ClickHouse database of its own, filled with whatever a test says happened. */
import { type Duration } from "../../sdk/json/index.ts";
import { ReadError, type Reader } from "../../server/query/index.ts";
import { lacking } from "../../server/state/own-columns.ts";
import { TELEMETRY_MIGRATIONS } from "../../server/state/migrations/telemetry.ts";

/** The one the server's own client uses. */
const WHO = { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" };
const UNITS = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
export const ago = (duration: Duration, now: number) => now - Number.parseFloat(duration) * UNITS[duration.replace(/[\d.]/g, "") as keyof typeof UNITS];

type Attributes = Record<string, string | number | boolean | undefined>;
export type Happened = Attributes & { at: Duration | number; service?: string; environment?: string; project?: string; trace?: string; body?: string };

export class Store {
  readonly #url = process.env.CLICKHOUSE_URL!;
  readonly database = `vigie_query_${process.pid}_${crypto.randomUUID().slice(0, 8)}`;
  constructor(readonly now = Date.now()) {}

  static async open(now?: number) {
    const store = new Store(now);
    await store.#send(`CREATE DATABASE ${store.database}`, { database: "default" });
    for (const { statements } of TELEMETRY_MIGRATIONS) for (const statement of statements({ mainEnvironment: "PRD" })) await store.exec(statement);
    for (const statement of lacking([], [])) await store.exec(statement);
    return store;
  }
  async [Symbol.asyncDispose]() {
    await this.exec(`DROP DATABASE ${this.database} SYNC`);
  }

  exec = async (sql: string) => void (await (await this.#send(sql, {})).text());

  logs = (events: readonly Happened[]) => this.#insert("logs", events, (row, attributes) => ({ Timestamp: row.at, ServiceName: row.service, Environment: row.environment, Project: row.project, TraceId: row.trace, Body: row.body, SeverityText: "info", LogAttributes: attributes }));
  spans = (events: readonly (Happened & { ms: number; failed?: boolean })[]) =>
    this.#insert("spans", events, (row, { ms, failed, ...attributes }) => ({ Timestamp: row.at, ServiceName: row.service, Environment: row.environment, Project: row.project, TraceId: row.trace, Duration: Number(ms) * 1_000_000, StatusCode: failed === "true" ? "Error" : "Ok", SpanAttributes: attributes }));
  gauges = (name: string, events: readonly (Happened & { value: number })[]) => this.#insert("metrics_gauge", events, (row, { value, ...attributes }) => ({ TimeUnix: row.at, MetricName: name, ServiceName: row.service, Environment: row.environment, Project: row.project, Attributes: attributes, Value: Number(value) }));

  async #insert(table: string, events: readonly Happened[], write: (row: { at: string; service: string; environment: string; project: string; trace: string; body: string }, attributes: Record<string, string>) => object) {
    const lines = events.map(({ at, service = "shop-api", environment = "PRD", project = "", trace = crypto.randomUUID(), body = "", ...attributes }) => {
      const time = new Date(typeof at === "number" ? at : ago(at, this.now)).toISOString();
      return JSON.stringify(write({ at: time, service, environment, project, trace, body }, Object.fromEntries(Object.entries(attributes).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])))));
    });
    await this.exec(`INSERT INTO ${table} SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n${lines.join("\n")}`);
  }

  /** What the server's own reader does, on this database. */
  read: Reader = async ({ sql, params, maxRows, settings = {}, typed }) => {
    const cells = Object.entries(params).map(([key, value]) => [`param_${key}`, typeof value === "string" ? value.replaceAll("\\", "\\\\").replaceAll("\t", "\\t").replaceAll("\n", "\\n") : String(value)]);
    const response = await this.#send(sql, { ...LIMITS, ...settings, ...Object.fromEntries(cells), max_result_rows: String(maxRows), ...(typed && { readonly: "1" }) }).catch((error: Error) => Promise.reject(new ReadError(error.message)));
    const answer = (await response.json()) as { data: Record<string, unknown>[]; exception?: string; statistics: { elapsed: number; rows_read: number } };
    if (answer.exception) throw new ReadError(answer.exception);
    return { rows: answer.data, ms: answer.statistics.elapsed * 1_000, rowsRead: answer.statistics.rows_read };
  };

  async #send(sql: string, settings: Record<string, string>) {
    const response = await fetch(`${this.#url}/?${new URLSearchParams({ database: this.database, session_timezone: "UTC", ...settings })}`, { method: "POST", body: sql, headers: WHO });
    if (!response.ok) throw new Error(((text) => text.match(/"exception": "(.*)"/)?.[1] ?? text)(await response.text()).slice(0, 600));
    return response;
  }
}

/** Those of `queryWithStats` in `server/lib/clickhouse.ts`. */
const LIMITS = { default_format: "JSON", output_format_json_quote_64bit_integers: "0", max_execution_time: "15", readonly: "2", max_rows_to_read: "50000000", max_memory_usage: "300000000", result_overflow_mode: "break" };
