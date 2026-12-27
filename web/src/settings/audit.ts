import type { AuditLine } from "@server/api/audit-page.ts";

/** The same thing done several times in a row. `line` is the newest of them. */
export type Lines = { line: AuditLine; times: AuditLine[] };
/** Between two of them: longer, and it is another moment of the day. */
const APART = 10 * 60_000;
const isSame = (one: AuditLine, other: AuditLine) => one.actor === other.actor && one.who === other.who && one.did === other.did && one.to === other.to && one.where === other.where && one.result === other.result && Math.abs(one.at - other.at) <= APART;

/** Newest first, as they come. */
export function folded(lines: readonly AuditLine[]): Lines[] {
  const out: Lines[] = [];
  for (const line of lines) {
    const last = out.at(-1);
    if (last && isSame(last.times.at(-1)!, line)) last.times.push(line);
    else out.push({ line, times: [line] });
  }
  return out;
}
