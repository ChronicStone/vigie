import type { LogListRow } from "@server/api/logs.ts";

type Page = { rows: LogListRow[]; next: number | null };
/** The part of an EventSource that is used here. */
export type Stream = Pick<EventTarget, "addEventListener"> & { close: () => void };

const [MOST, PAGE] = [10_000, 1000];
/** What an app gathers for a while arrives with an older time. */
const LATE = 30_000;
/** What was taken in before the stream opened is in the store a moment later. */
const STORED = 3000;
const DRAW = 400;

/** From the same thousandth of a second on: several lines may share it, and those already here are left out. */
export const pageAfter = ({ rows, next }: Page) => (next === null ? undefined : rows[0]!.t === next ? next : next + 1);

/** Each line once, the newest first. */
export function joined(...lists: readonly (readonly LogListRow[])[]) {
  const known = new Map(lists.flat().map((row) => [row.id, row]));
  return [...known.values()].toSorted((a, b) => b.t - a.t);
}

/**
 * The lines that come after `since`, with no hole between them and those of the list. The stream says only what arrives while it
 * is open: each time it opens, and each time it says that it left some out, the store is asked for the rest.
 */
export function follow({ stream, ask, since, onLines, onTooMany, now = Date.now }: {
  stream: Stream; ask: (span: { from: number; to: number; before?: number; limit: number }) => Promise<Page>; since: number;
  /** All of them, and how many are new since the last time. */
  onLines: (rows: LogListRow[], fresh: number) => void;
  /** More than a page can hold: the list has to begin again. */
  onTooMany: () => void; now?: () => number;
}) {
  let [all, came]: [LogListRow[], LogListRow[]] = [[], []];
  let [whole, over] = [since, false];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const catchUp = async () => {
    const [from, to] = [whole - LATE, now()];
    let before: number | undefined;
    for (let read = 0; read < MOST; read += PAGE) {
      const page = await ask({ from, to: to + LATE, limit: PAGE, ...(before && { before }) });
      if (over) return;
      came = [...came, ...page.rows];
      before = pageAfter(page);
      if (before !== undefined) continue;
      whole = Math.max(whole, to);
      return;
    }
    onTooMany();
  };
  const later = (after: number) => {
    const timer = setTimeout(() => { timers.delete(timer); if (!over) void catchUp().catch(() => { if (!over) later(STORED); }); }, after);
    timers.add(timer);
  };
  const fill = () => { later(0); later(STORED); };
  stream.addEventListener("open", fill);
  stream.addEventListener("skipped", fill);
  stream.addEventListener("message", (event) => { came = [...came, ...(JSON.parse((event as MessageEvent<string>).data) as LogListRow[])]; });
  // Several times a second is as fast as anyone reads: what comes in between is drawn at once.
  const show = setInterval(() => {
    if (!came.length) return;
    const next = joined(all, came);
    const fresh = next.length - all.length;
    came = [];
    if (next.length > MOST) return onTooMany();
    if (fresh === 0) return;
    all = next;
    onLines(all, fresh);
  }, DRAW);
  return () => { over = true; stream.close(); clearInterval(show); timers.forEach(clearTimeout); };
}
