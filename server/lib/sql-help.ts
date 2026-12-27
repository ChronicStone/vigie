import { asNames } from "./as-name.ts";
import { closest, suggest } from "../contract/suggest.ts";

/** What went wrong in SQL someone typed: said in one line, with the name that was probably meant. */
export type SqlProblem = { says: string; fix?: string };

const listed = (names: readonly string[], what: string) => (names.length ? `${what}: ${asNames(names.slice(0, 40))}${names.length > 40 ? "…" : ""}.` : undefined);

/** `tables`: every table that may be read, with its columns. Only those the query reads are searched for a name. */
export function clickHouseProblem(message: string, sql: string, tables: Readonly<Record<string, readonly string[]>>): SqlProblem {
  const read = Object.keys(tables).filter((table) => new RegExp(`\\b(?:from|join)\\s+[\`"]?${table}\\b`, "i").test(sql));
  const columns = [...new Set(read.flatMap((table) => tables[table]!))];
  const table = /Unknown table (\S+?)\. You can read/.exec(message)?.[1];
  if (table) return { says: `There is no table "${table}".`, fix: suggest(table, Object.keys(tables)) };
  const column = /(?:Unknown expression(?: or function)? identifier|Missing columns:|Unknown identifier:?)\s*[`'"]?([\w.]+)[`'"]?/.exec(message)?.[1];
  if (column) {
    const name = column.split(".").at(-1)!;
    const near = closest(name, columns);
    return { says: `There is no column "${column}"${read.length ? ` in ${read.join(" or ")}` : ""}.`, fix: near ? `Did you mean "${near}"?` : listed(columns, "It has") };
  }
  const fn = /Function with name [`'"]?(\w+)[`'"]? does not exist/.exec(message)?.[1];
  const meant = /Maybe you meant: \[?'([^']+)'/.exec(message)?.[1];
  if (fn) return { says: `ClickHouse has no function "${fn}".`, fix: meant && `Did you mean "${meant}"?` };
  const syntax = /Syntax error: failed at position (\d+)/.exec(message)?.[1];
  if (syntax) return { says: `The SQL stops making sense at "${sql.slice(Math.max(0, Number(syntax) - 1), Number(syntax) + 30).trim()}".`, fix: "Vigie reads ClickHouse SQL." };
  if (/TIMEOUT_EXCEEDED|Timeout exceeded/i.test(message)) return { says: "The query took more than 10 seconds.", fix: "Filter on Timestamp with $__timeFilter(Timestamp), or ask for a shorter period." };
  if (/TOO_MANY_ROWS|MEMORY_LIMIT/i.test(message)) return { says: "The query reads too much.", fix: "Filter on Timestamp with $__timeFilter(Timestamp), and on Environment." };
  return { says: tidy(message) };
}

/** `hint`: what Postgres itself suggests. */
export function postgresProblem({ message, code, hint }: { message: string; code?: string; hint?: string }, sql: string, tables: Readonly<Record<string, readonly string[]>>): SqlProblem {
  const quoted = /"([^"]+)"/.exec(message)?.[1] ?? /(?:column|relation) (\S+) does not exist/.exec(message)?.[1];
  const read = Object.keys(tables).filter((table) => new RegExp(`\\b(?:from|join)\\s+(?:"?public"?\\.)?"?${table}"?\\b`, "i").test(sql));
  if (quoted && (code === "42P01" || /relation .* does not exist/.test(message))) return { says: `There is no table "${quoted}".`, fix: suggest(quoted, Object.keys(tables)) };
  if (quoted && (code === "42703" || /column .* does not exist/.test(message))) {
    const name = quoted.split(".").at(-1)!;
    const columns = [...new Set(read.flatMap((table) => tables[table]!))];
    const near = closest(name, columns);
    // Postgres lowers a name without quotes, so "accountId" typed bare is looked for as accountid.
    const cased = near && /[A-Z]/.test(near) ? `Write it with quotes: "${near}".` : near && `Did you mean "${near}"?`;
    return { says: `There is no column "${name}"${read.length ? ` in ${read.join(" or ")}` : ""}.`, fix: cased ?? listed(columns, "It has") ?? hint };
  }
  if (code === "57014") return { says: "The query took more than 30 seconds.", fix: "Add a filter or a limit." };
  if (code === "42501") return { says: "Vigie's role may not read this.", fix: "It reads no credentials." };
  if (code === "25006") return { says: "Only reads run here." };
  return { says: tidy(message), fix: hint };
}

const tidy = (message: string) => message.replace(/^Code: \d+\. DB::Exception: /, "").replace(/\s*\([A-Z_]+\)\s*$/, "").slice(0, 300);
