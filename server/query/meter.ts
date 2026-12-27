import { type Cost } from "../../sdk/json/index.ts";
import { limits, reading } from "../access/reading.ts";
import { aboutTheText, ClickHouseError } from "../lib/store-problem.ts";
import { type Bounds } from "./bounds.ts";
import { clickhouse, ReadError, type Statement } from "./read.ts";
import { refuse } from "./refused.ts";
import { type Sql } from "./sql.ts";
import { BY_DAY } from "./visit-facts.ts";

/** The first that fits. */
const WRONG = [
  { sign: /\(READONLY\)/, says: "SQL cannot change settings here.", fix: "Remove SETTINGS." },
  { sign: /TOO_MANY_ROWS|Limit for rows/, says: "This would read too many events.", fix: "Ask for a shorter time, or narrow it with a filter." },
  { sign: /TIMEOUT_EXCEEDED|Timeout exceeded/i, says: "This took too long, and was stopped.", fix: "Ask for a shorter time, or narrow it with a filter." },
  { sign: /\(total\) memory limit/, says: "Vigie's database has no memory left at this moment.", fix: "Try again in a minute." },
  { sign: /MEMORY_LIMIT_EXCEEDED|[Mm]emory limit/, says: "This needs more memory than one question may use.", fix: "Ask for a shorter time, or for fewer groups." },
];

/** For everyone who can open the page. */
export const UNSAID = "Vigie's database could not answer this. What it said can hold what was recorded, so it is only in Vigie's own log.";

/**
 * Small blocks, and sorting and grouping that go on on disk: the memory of a question does not follow the size of what
 * it is about. Nor the size of the machine: each thread holds its own groups, and ten of them ask for nearly twice the
 * memory of three, to answer little sooner.
 */
const FRUGAL = { max_threads: "3", max_block_size: "16384", max_bytes_before_external_sort: "50000000", max_bytes_before_external_group_by: "220000000" };

/**
 * Following a million of something over a month groups them one by one, and ties those that others caused. None of it fits
 * in the memory of a question: it goes to the disk in parts, sooner than the rest. It begins with one part and has more as it
 * needs them: each takes 4 MB while it is still empty, and 16 of them for each join filled a small store to follow the visits of one day.
 */
export const FOLLOWING = { join_algorithm: "grace_hash", grace_hash_join_initial_buckets: "1", max_bytes_in_join: "40000000", max_bytes_before_external_group_by: "60000000", max_bytes_before_external_sort: "40000000", max_threads: "2" };

/**
 * ClickHouse remembers which blocks of a table hold nothing for a condition. It forgets that a limit on the reader was
 * part of it, so what one person may not see would be missing from the answer of the next one.
 */
const FORGETFUL = { use_query_condition_cache: "0" };

/** Reads the statements of one question, and adds up what they cost. A statement that fails fails the question. */
export class Meter {
  readonly cost: Cost = { sql: "", ms: 0, rowsRead: 0 };
  constructor(readonly bounds: Bounds) {}

  async read(statement: Sql, maxRows: number): Promise<Record<string, unknown>[]> {
    const { text: sql, params } = statement.render();
    // Its values can be identities, so someone who sees aliases gets the text without them.
    this.cost.sql += `${this.cost.sql && ";\n\n"}${this.bounds.sees.people === "shown" ? statement : sql}`;
    const { typed } = statement;
    if (typed) await this.#inspect({ sql, params });
    return this.#run({ sql, params, maxRows, typed });
  }

  async #run(statement: Omit<Statement, "settings">) {
    const { reads, read = clickhouse } = this.bounds;
    try {
      const { rows, ms, rowsRead } = await reading(reads, () => read({ ...statement, settings: { ...FRUGAL, ...(statement.sql.includes("FROM flow_lines") && FOLLOWING), ...(statement.sql.includes("visits") && BY_DAY), ...FORGETFUL, ...limits(reads) } }));
      this.cost.ms += ms;
      this.cost.rowsRead += rowsRead;
      return rows;
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      const known = WRONG.find(({ sign }) => sign.test(error.message));
      // What the store says can quote what was recorded: "Cannot parse 'ada@shop.example'".
      const { kept, sees } = this.bounds;
      const quotes = (kept || sees.people !== "shown") && !(error.cause instanceof ClickHouseError && error.cause.problem === "unreachable");
      const why = quotes ? (aboutTheText(error.message) ?? (kept ? UNSAID : "Vigie's database could not answer this. Why can hold what was recorded, so it is only told to whoever may see who people are.")) : error.message;
      return refuse("the question", known?.says ?? why, known?.fix);
    }
  }

  // ── SQL written by hand ──────────────────────────────────────────────────────────────────────────────────────────

  /**
   * What the asker may read is a setting that ClickHouse applies wherever a text reads a table. It holds as long as the
   * text reads tables and not around them: changing a setting is refused by the store itself, see `typed` in `read.ts`. The store's own tables are refused even to those who may read
   * everything: they keep the text of every question, with its values.
   *
   * ClickHouse itself says what is in the text: it reads its own language better than a pattern can. Its description is
   * searched whole, not line by line, because a name chosen by the writer can hold anything, a new line included.
   */
  async #inspect({ sql, params }: Pick<Statement, "sql" | "params">) {
    const lines = await this.#run({ sql: `EXPLAIN QUERY TREE run_passes = 0 ${sql}`, params, maxRows: MOST_LINES, typed: true });
    if (lines.length >= MOST_LINES) refuse("the question", "This SQL is too long to be checked.");
    // The text can choose how the store writes its answer. What cannot be read as a description was not checked.
    if (!lines.length || !lines.every(({ explain }) => typeof explain === "string")) refuse("the question", "SQL cannot choose its format here.", "Remove FORMAT.");
    const tree = lines.map(({ explain }) => explain).join("\n");
    if (/^\s*SETTINGS\b/m.test(tree)) refuse("the question", "SQL cannot change settings here.", "Remove SETTINGS.");
    for (const [, through = ""] of tree.matchAll(/table_function_name: (\w*)/g)) if (!HARMLESS.has(through)) refuse("the question", `SQL cannot read through ${through}() here.`, "Read an event, a job, a route, or a table of Vigie.");
    // `system.one` is what a SELECT without a FROM reads. The limits do not reach a table through the `_mv` that fills it.
    for (const [, table = ""] of tree.matchAll(/identifier: ((?:system|information_schema|default)\.\w*|[\w.]*_mv\b)/gi)) if (table !== "system.one") refuse("the question", `${table} is not for reading here.`, "Read an event, a job, a route, or a table of Vigie.");
    // Vigie may share its store with others, whose tables know no limit of its own. What of `system` may be read is said above.
    if (!/identifier: [^,]*\./.test(tree)) return;
    const others = await this.#run({ sql: "SELECT name FROM system.databases WHERE name NOT IN (currentDatabase(), 'system')", params: {}, maxRows: MOST_LINES, typed: false });
    for (const { name } of others) if (tree.includes(`identifier: ${String(name)}.`)) refuse("the question", `The database ${String(name)} is not for reading here.`, "Read an event, a job, a route, or a table of Vigie.");
  }
}

const MOST_LINES = 100_000;
const HARMLESS = new Set(["numbers", "generateSeries", "generate_series", "values", "zeros"]);
