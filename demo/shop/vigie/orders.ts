import { customers } from "../../../definitions/people/customers.ts";

export type Order = { id: string; number: number; status: "Paid" | "Packed" | "Shipped"; total: number; items: number; customer: string; email: string; paidAt: Date };

const { CLICKHOUSE_URL = "http://127.0.0.1:18777", CLICKHOUSE_DATABASE = "vigie", CLICKHOUSE_USER = "default", CLICKHOUSE_PASSWORD = "" } = process.env;

/**
 * An app looks this up in its own database. The demo shop has none: its orders only exist in what the seed says about
 * them, so they are read back from there, and the page of an order agrees with its jobs.
 */
export async function findOrder(id: string): Promise<Order | null> {
  const number = Number(/^order_(\d+)$/.exec(id)?.[1]);
  const found = number ? (await together(id)).get(id) : undefined;
  if (!found) return null;
  const { total, account, paid, packed, shipped } = found;
  const customer = customers.find((one) => one.account === account);
  // The seed does not say the total of every order. A shop knows it.
  return { id, number, status: shipped ? "Shipped" : packed ? "Packed" : "Paid", total: total || 18 + ((number * 137) % 41_200) / 100, items: 1 + (number % 4), customer: customer?.accountName ?? "", email: `orders@${account.slice(4)}.example`, paidAt: new Date(paid) };
}

type Read = Record<"total" | "paid" | "packed" | "shipped", number> & { id: string; account: string };
let next: { ids: Set<string>; rows: Promise<Map<string, Read>> } | undefined;
/** Those asked for within the same few milliseconds are one query. */
function together(id: string) {
  if (!next) {
    const ids = new Set<string>();
    next = { ids, rows: Bun.sleep(4).then(() => ((next = undefined), read([...ids]))) };
  }
  next.ids.add(id);
  return next.rows;
}

async function read(ids: readonly string[]): Promise<Map<string, Read>> {
  const url = new URL(CLICKHOUSE_URL);
  // The ids are `order_` and digits, nothing else gets here.
  url.search = String(new URLSearchParams({ database: CLICKHOUSE_DATABASE, param_keys: `[${ids.map((id) => `'order:${id}'`).join(",")}]`, default_format: "JSONEachRow", output_format_json_quote_64bit_integers: "0" }));
  const answer = await fetch(url, {
    method: "POST",
    headers: { "x-clickhouse-user": CLICKHOUSE_USER, "x-clickhouse-key": CLICKHOUSE_PASSWORD },
    body: `SELECT substring(LogAttributes['task.key'], 7) AS id, toFloat64OrZero(anyIf(LogAttributes['order.total'], LogAttributes['order.id'] = substring(LogAttributes['task.key'], 7))) AS total, any(AccountId) AS account, toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS paid,
      countIf(TaskKind = 'receipts.render' AND Outcome = 'succeeded') AS packed, countIf(TaskKind = 'parcelo.ship' AND Outcome = 'succeeded') AS shipped
      FROM logs WHERE Kind = 'task' AND Timestamp > now() - INTERVAL 30 DAY AND LogAttributes['task.key'] IN {keys:Array(String)} GROUP BY id`,
  });
  if (!answer.ok) throw new Error("The orders cannot be read.");
  const lines = (await answer.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Read);
  return new Map(lines.map((line) => [line.id, line]));
}
