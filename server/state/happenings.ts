import { forVigie } from "../access/reading.ts";
import { ClickHouseError, query } from "../lib/clickhouse.ts";
import { db } from "./db.ts";
import { partsOf } from "./grouping.ts";

/**
 * The moments something began: an issue is new or came back, an alert fires or gets worse. Written with what it is about, in
 * one transaction, so that neither is there without the other. It names things and holds no word of the app.
 */
export type Happening = {
  kind: "issue.new" | "issue.came_back" | "alert.fired" | "alert.worse";
  project: string;
  environment: string;
  /** The fingerprint of the issue, or the id of the alert. */
  about: string;
  at: number;
  /** What an alert measured then. */
  value?: number;
  quiet?: boolean;
  /** The release an issue happened in. */
  release?: string;
  /** A page said it. */
  ofPage?: boolean;
};

const add = db.query("INSERT INTO happening (project_id, environment, kind, about, at, readable_at, value, quiet, release, of_page) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
/** An alert was read from the store, so its events can be read by anyone. Those of an issue are still on their way there. */
export const noteHappening = ({ kind, project, environment, about, at, value, quiet, release, ofPage }: Happening) =>
  void add.run(project, environment, kind, about, at, kind.startsWith("alert.") ? at : null, value ?? null, quiet ? 1 : 0, release || null, ofPage ? 1 : 0);

const drop = db.query("DELETE FROM happening WHERE about = ? AND kind = 'issue.new' AND readable_at IS NULL");
/** It turned out to be an issue that was known already, before anyone was told. */
export const wasKnown = (issue: string) => void drop.run(issue);

const last = db.query<{ value: number }, [string, number]>("SELECT value FROM happening WHERE about = ? AND kind IN ('alert.fired', 'alert.worse') AND at >= ? AND value IS NOT NULL ORDER BY id DESC LIMIT 1");
/** How bad this alert was the last time that was written down, since it started. */
export const lastValue = (alert: string, started: number) => last.get(alert, started)?.value;

const KEPT = 90 * 86_400_000;
export const forgetHappenings = (now = Date.now()) => db.query("DELETE FROM happening WHERE at < ?").run(now - KEPT).changes;

type Waiting = { id: number; about: string; at: number };
const waiting = db.query<Waiting, []>("SELECT id, about, at FROM happening WHERE readable_at IS NULL ORDER BY id LIMIT 500");
const settled = db.query("UPDATE happening SET readable_at = ? WHERE id = ?");
/** A project may leave the lines of an error out, or the store may refuse them: they will never be there. */
const PATIENCE = 2 * 60_000;
/** Since when the store answers without them. */
const missing = new Map<number, number>();
/** It did not answer: it is away or busy, and one more question every two seconds helps nobody. */
const REST = 30_000;
let askAgainAt = 0;

/**
 * Asks the store for the events of what just happened. Whoever is told before it has them reads that nothing did.
 * `behind`: some rows wait on disk for a store that was away, so not being there yet means nothing.
 */
export async function settleHappenings(now = Date.now(), behind = false) {
  const all = now < askAgainAt ? [] : waiting.all();
  if (!all.length) return;
  const seen = await newest(all).catch((error: unknown) => {
    if (!(error instanceof ClickHouseError)) throw error;
    // Nothing is given up meanwhile.
    askAgainAt = now + REST;
    return null;
  });
  if (!seen) return;
  for (const { id, about, at } of all) {
    const isThere = (seen.get(about) ?? -1) >= at;
    if (!isThere) {
      if (behind || !missing.has(id)) missing.set(id, now);
      if (now - missing.get(id)! < PATIENCE) continue;
    }
    missing.delete(id);
    settled.run(now, id);
  }
}

/** When each of these issues last happened, as the store has it. */
async function newest(all: readonly Waiting[]) {
  const issueOfPart = new Map(all.flatMap(({ about }) => partsOf(about).map((part) => [part, about] as const)));
  const params = { from: Math.min(...all.map(({ at }) => at)), fps: [...issueOfPart.keys()] };
  const since = "Timestamp >= fromUnixTimestamp64Milli({from:Int64})";
  const rows = await forVigie(() =>
    query<{ fp: string; at: number }>(
      `SELECT fp, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS at FROM (
        SELECT Fingerprint AS fp, Timestamp FROM logs WHERE ${since} AND Fingerprint IN {fps:Array(String)}
        UNION ALL SELECT SpanAttributes['vigie.fingerprint'] AS fp, Timestamp FROM spans WHERE ${since} AND StatusCode = 'Error' AND SpanAttributes['vigie.fingerprint'] IN {fps:Array(String)}
      ) GROUP BY fp`,
      { params },
    ),
  );
  const seen = new Map<string, number>();
  for (const { fp, at } of rows) {
    const issue = issueOfPart.get(fp)!;
    seen.set(issue, Math.max(seen.get(issue) ?? 0, Number(at)));
  }
  return seen;
}
