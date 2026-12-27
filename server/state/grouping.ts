import { db } from "./db.ts";
import { readable } from "./readable.ts";

/** Everything that was merged into one issue, step by step: a part may have parts of its own. */
const INSIDE = "WITH RECURSIVE inside(fp) AS (SELECT ? UNION SELECT part FROM issue_parts JOIN inside ON issue = fp)";

const next = db.query<{ issue: string }, [string]>("SELECT issue FROM issue_parts WHERE part = ?");
/** The issue a fingerprint belongs to now. */
export function issueOf(fp: string) {
  for (let into = next.get(fp); into; into = next.get(fp)) fp = into.issue;
  return fp;
}

/** The fingerprints of the events of an issue: its own, and those of what was merged into it. */
export const partsOf = (issue: string) => readable().query<{ fp: string }, [string]>(`${INSIDE} SELECT fp FROM inside`).all(issue).map(({ fp }) => fp);

/** SQL: how many times it happened. An app may write one failure in its log, in the event of the request and in the trace. */
export const TIMES = "uniqExact(cityHash64(if(TraceId != '', TraceId, EventId)))";
export const timesIf = (condition: string) => `uniqExactIf(cityHash64(if(TraceId != '', TraceId, EventId)), ${condition})`;

const quoted = (fps: string[]) => `[${fps.map((fp) => `'${fp.replace(/[^\w-]/g, "")}'`).join(", ")}]`;

/** SQL for the issue of an event, from the column with its fingerprint. */
export function issueSql(environment: string, column = "Fingerprint") {
  const merged = readable().query<{ part: string }, [string]>("SELECT part FROM issue_parts WHERE environment = ?").all(environment).map(({ part }) => part);
  return merged.length ? `transform(${column}, ${quoted(merged)}, ${quoted(merged.map(issueOf))}, ${column})` : column;
}
