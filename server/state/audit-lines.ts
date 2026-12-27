import { type AuditRow } from "./audit.ts";

const COLUMNS = ["at", "actor_type", "actor_name", "actor_id", "on_behalf_of", "door", "action", "permission", "project_id", "environment", "target_type", "target_id", "target_name", "changes", "result", "reason", "ip", "user_agent", "request_id"] as const satisfies (keyof AuditRow)[];
type Written = Record<(typeof COLUMNS)[number], string | number | null>;

/** Dates people and programs both read. */
const asWritten = (row: AuditRow): Written => ({ ...row, at: new Date(row.at).toISOString() });

/** A spreadsheet runs a cell that starts like a formula, and some of these words come from other people. Signed numbers stay numbers. */
const NUMBER = /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const inert = (text: string) => (/^[=+\-@\t\r]/.test(text) && !NUMBER.test(text) ? `'${text}` : text);
const cell = (value: string | number | null) => {
  const text = value === null ? "" : inert(String(value));
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export type AuditFormat = "csv" | "jsonl";
export const AUDIT_FORMATS: Record<AuditFormat, { type: string; head: string; line: (row: AuditRow) => string }> = {
  csv: {
    type: "text/csv; charset=utf-8",
    head: `${COLUMNS.join(",")}\r\n`,
    line: (row) => {
      const written = asWritten(row);
      return `${COLUMNS.map((column) => cell(written[column])).join(",")}\r\n`;
    },
  },
  jsonl: { type: "application/x-ndjson", head: "", line: (row) => `${JSON.stringify({ ...asWritten(row), changes: row.changes && JSON.parse(row.changes) })}\n` },
};
