/**
 * What one question may take of the store, by the memory the store has. ClickHouse says its own limit, so the same Vigie
 * goes with a small server and a large one, and nobody sets anything.
 */
type Settings = Record<string, string | number>;
type Places = { all: number; own: number; pages: number };
export type Room = { limit: number; tight: boolean; places: Places; most: Settings };

const MB = 1_000_000;
/** What it holds before anybody asks anything: its own tables of functions and symbols, its threads, and the parts of what is stored. */
const AT_REST = 170 * MB;
/** Below this, questions wait for each other, and each is answered by one thread in small pieces. */
const TIGHT = 300 * MB;

/** The usual profile has 860 MB, and answers a question with two threads. */
const PER_THREAD = 430 * MB;

/** `limit` is what the store may use in all, in bytes. 0 when it has none. */
export function roomFor(limit: number): Room {
  const places = { all: 10, own: 4, pages: 8 };
  // A sum or an order over very many rows goes on from the disk: slower, where a small store would otherwise stop. A day of a million spans, summed by trace, takes 150 to 200 MB: at 220 it stays in memory, and four at once still all get an answer.
  const fromDisk = { max_bytes_before_external_sort: 150 * MB, max_bytes_before_external_group_by: 220 * MB };
  if (!limit) return { limit, tight: false, places, most: fromDisk };
  const free = Math.max(80 * MB, limit - AT_REST);
  // More than half for one question, so that a page that asks for too much is told so and leaves the others alone.
  const each = Math.round(free * 0.6);
  const most = { max_memory_usage: each, max_bytes_before_external_sort: Math.min(fromDisk.max_bytes_before_external_sort, Math.round(each * 0.35)), max_bytes_before_external_group_by: Math.min(fromDisk.max_bytes_before_external_group_by, Math.round(each * 0.5)) };
  return free > TIGHT ? { limit, tight: false, places, most: { ...most, max_threads: Math.max(2, Math.round(limit / PER_THREAD)) } } : { limit, tight: true, places: { all: 3, own: 1, pages: 2 }, most: { ...most, max_threads: 1, max_block_size: 8192, compile_expressions: 0, compile_aggregate_expressions: 0 } };
}

/** The settings of a question, none of them above what there is room for. */
export function within({ most }: Room, settings: Settings): Settings {
  const all = { ...settings };
  for (const [name, limit] of Object.entries(most)) all[name] = name in all ? Math.min(Number(all[name]), Number(limit)) : limit;
  return all;
}
