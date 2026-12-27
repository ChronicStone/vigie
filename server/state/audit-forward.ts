import { webhookHeaders } from "../alerts.ts";
import { auditAfter, lastAudit } from "./audit.ts";
import { AUDIT_FORMATS } from "./audit-lines.ts";
import { db } from "./db.ts";

/**
 * Sends each audit row to another system as it happens, such as a log archive the owners of this server cannot edit.
 * A row counts as sent once the other side said so, so nothing is lost while it is away. It may arrive twice: `id` tells.
 */
export type Destination = { url: string; secret: string };

const BATCH = 200;
const SENT = "audit.sent";
const sentUpTo = () => {
  const value = db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get(SENT)?.value;
  return value === undefined ? null : Number(value);
};
const remember = (id: number) => void db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(SENT, String(id));

/** The last row the other side has. It starts with what happens from now on: the past is in the export. */
export function forwardedUpTo() {
  const known = sentUpTo();
  if (known !== null) return known;
  const now = lastAudit();
  remember(now);
  return now;
}

/** Sends what is waiting, in order, and says how much went. Throws when the other side does not take it: ask again later. */
export async function forwardAudit({ url, secret }: Destination) {
  let sent = 0;
  for (;;) {
    const rows = auditAfter(forwardedUpTo(), BATCH);
    if (!rows.length) return sent;
    const last = rows.at(-1)!.id;
    const body = rows.map(AUDIT_FORMATS.jsonl.line).join("");
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-ndjson", ...(secret && webhookHeaders(secret, body, `audit_${rows[0]!.id}_${last}`)) },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`The audit log's destination answered ${response.status}.`);
    remember(last);
    sent += rows.length;
  }
}
