import type { LogListRow } from "@server/api/logs.ts";
import { isError, LEVEL, lineOf } from "./lines.tsx";

type Said = Pick<LogListRow, "body" | "status" | "duration" | "level" | "service" | "route" | "taskKind">;
/** The route or the job a line comes from, when its words do not say it. */
export const wherefrom = (row: Said) => [row.route, row.taskKind].find((from) => from && !lineOf(row).includes(from)) ?? "";

/** The header, the words and the line under them say these already, once their value is there too. */
const TOLD = /^(level|service|service\.name|status|http\.status|http\.response\.status_code|method|http\.request\.method|path|route|route\.pattern|http\.route|task\.kind|operation|message|msg|(?:error|exception)\.(?:message|type|name))$/;
/** How long it took is said in other units, and a time in another shape. Its stack, its reason and its issue have a place of their own. */
const PLACED = /^(durationMs|duration|duration_ms|t|time|timestamp|(?:error|exception)\.stack(?:trace)?|stack|error\.why|error\.fix|why|fix|vigie\.fingerprint)$/;
const WHO = /(?:^|\.)(user|account|customer|org|organi[sz]ation|team|tenant|order|cart|payment|invoice|product)(?:$|\.|_?id$)/i;
const WHY = /^(reason|error|outcome|code)\b/i;
const GOOD = /^(succeeded|success|ok)$/;
const LAST = /^(vigie|version|host|instance|ip|ua|user_?agent|client|device|browser|os|pid|runtime|sdk)\b|(?:[._]id|[a-z]Id)$/i;

/** What an error says, over the words of its line, and those words without it: `receipts.email will retry`. Without a message of its own its words are the error. */
export function thrownOf(row: Said, attrs: Readonly<Record<string, string>>): { says: string; words: string } {
  const line = lineOf(row);
  const says = attrs["error.message"] || attrs["exception.message"] || line;
  return { says, words: line.includes(says) ? "" : wordsOf(row) };
}
/** Its words over where it comes from: a job is known by its name. */
export const wordsOf = (row: Said) => { const line = lineOf(row); return row.taskKind && line.startsWith(`job ${row.taskKind}`) ? line.slice(4) : line; };

/** The fields of an event as they are read: who and what first, why, then the rest, what tells one machine from another, and last what is a record of its own. Those of one first word stand together. */
export function fieldsOf(row: Said, attrs: Readonly<Record<string, string>>, also: Readonly<Record<string, string>>, hasPage: (name: string, value: string) => boolean): (readonly [name: string, value: string])[] {
  const words = [lineOf(row), row.body, ...(isError(row) ? [thrownOf(row, attrs).says] : [])];
  const said = new Set([...words, row.service, String(row.status), row.route, row.taskKind, `task.${row.taskKind}`, row.level, LEVEL[row.level]]);
  const isSaid = (name: string, value: string) => PLACED.test(name) || (TOLD.test(name) && (said.has(value) || words.some((one) => one.includes(value))));
  const rankOf = (name: string, value: string) => (/^[[{]/.test(value) ? 4 : WHY.test(name) && !GOOD.test(value) ? 1 : WHO.test(name) ? 0 : LAST.test(name) ? 3 : hasPage(name, value) ? 0 : 2);
  const fields = Object.entries({ ...attrs, ...also }).filter(([name, value]) => value && !isSaid(name, value));
  // Who and why leave the family that only happens to hold them.
  const familyOf = (name: string, rank: number) => (name.includes(".") && (rank > 1 || /^(user|account|customer|order|error)\./.test(name)) ? name.split(".", 1)[0]! : name);
  const families = Map.groupBy(fields.map((field) => ({ field, rank: rankOf(...field) })), ({ field: [name], rank }) => familyOf(name, rank));
  return [...families.values()].map((its) => its.toSorted((a, b) => a.rank - b.rank)).toSorted(([a], [b]) => a!.rank - b!.rank).flatMap((its) => its.map(({ field }) => field));
}
