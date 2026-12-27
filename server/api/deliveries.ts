import { query } from "../lib/clickhouse.ts";

/** What one run sent, of a mail or of a webhook. `unknown`: it may have left, nobody knows, and it is not sent again by itself. */
export type Delivered = { name: string; id: string; sent: number; unknown: number; refused: number; skipped: number; remaining: number; /** Nothing was left to send of it. */ already: boolean };
export type Received = { consumer: string; id: string; /** It came before, so nothing was done. */ duplicate: boolean };

const number = (attrs: Record<string, string>, name: string) => Number(attrs[`delivery.${name}`]) || 0;
export const deliveredIn = (attrs: Record<string, string>): Delivered | null =>
  attrs["delivery.name"] ? { name: attrs["delivery.name"], id: attrs["delivery.id"] ?? "", sent: number(attrs, "sent"), unknown: number(attrs, "unknown"), refused: number(attrs, "failed"), skipped: number(attrs, "skipped"), remaining: number(attrs, "remaining"), already: number(attrs, "already") > 0 } : null;
export const receivedIn = (attrs: Record<string, string>): Received | null => (attrs["inbox.consumer"] ? { consumer: attrs["inbox.consumer"], id: attrs["inbox.messageId"] ?? "", duplicate: attrs["inbox.duplicate"] === "true" } : null);

const said = (field: string) => `LogAttributes['${field}']`;

/** What the provider answered about the last message that did not go through. The outbox writes it in a line of its own, in the trace of the run. */
export async function refusalIn(trace: string): Promise<string> {
  if (!trace) return "";
  const [row] = await query<{ why: string }>(`SELECT ${said("exception.message")} AS why FROM logs WHERE TraceId = {trace:String} AND mapContains(LogAttributes, 'delivery.kind') ORDER BY Timestamp DESC LIMIT 1`, { params: { trace } });
  return row?.why ?? "";
}
