import { stem } from "../lib/error-signature.ts";
import { query } from "../lib/clickhouse.ts";
import { audit } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { issueOf, partsOf } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { dt, HttpError, type Actor } from "./http.ts";
import { placeSaid, toChange } from "./place.ts";
import { type IssueDb } from "./reliability.ts";

const MOST_WORDS = 1000;
const SHOWN = 20;

/** What an error said, from the same fields and in the same order as when it came in. A cause that Vigie found came after. */
const SAID = "coalesce(nullIf(LogAttributes['error.message'], ''), nullIf(LogAttributes['exception.message'], ''), nullIf(if(LogAttributes['vigie.why'] = '', LogAttributes['why'], ''), ''), nullIf(LogAttributes['taskOutcome.reason'], ''), nullIf(LogAttributes['reason'], ''), Body)";
const SPAN_SAID = "EventsAttributes[indexOf(EventsName, 'exception')]['exception.message']";

type Word = { part: string; message: string; n: number; last: number; release: string };
type Part = { fp: string; issue: string; was: string; events: number; by: string; at: number };

const saidIn = (table: "logs" | "spans", said: string, fingerprint: string) =>
  `SELECT ${fingerprint} AS part, argMax(${said}, Timestamp) AS message, count() AS n, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS last, argMax(ServiceVersion, Timestamp) AS release
   FROM ${table} WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND ${fingerprint} IN {fps:Array(String)}${table === "spans" ? " AND StatusCode = 'Error'" : ""}
   GROUP BY part, replaceRegexpAll(substring(${said}, 1, 200), '[0-9a-fA-F]*[0-9][0-9a-fA-F]*', '?') ORDER BY n DESC LIMIT ${MOST_WORDS}`;

/** What an issue is made of: each thing it says, how often, and what people merged into it. */
export async function issueMakeup({ fp: asked, env, from, to }: { fp: string; env: string; from: number; to: number }) {
  const fp = issueOf(asked);
  const issue = readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE fingerprint = ?").get(fp);
  if (!issue || issue.environment !== env) throw new HttpError(404, "This issue does not exist here.");
  const fps = partsOf(fp);
  const how = { params: { env, from: dt(from), to: dt(to), fps } };
  const words = (await Promise.all([query<Word>(saidIn("logs", SAID, "Fingerprint"), how), query<Word>(saidIn("spans", SPAN_SAID, "SpanAttributes['vigie.fingerprint']"), how)])).flat();
  const says = new Map<string, { part: string; says: string; message: string; n: number; last: number; release: string }>();
  for (const { part, message, n, last, release } of words) {
    const key = `${part}\n${stem(message)}`;
    const one = says.get(key);
    if (!one) says.set(key, { part, says: stem(message), message: message.slice(0, 300), n, last, release });
    else says.set(key, { ...one, n: one.n + n, ...(last > one.last && { message: message.slice(0, 300), last, release }) });
  }
  const parts = readable().query<Part, [string]>("SELECT part AS fp, issue, was, events, by, at FROM issue_parts WHERE issue = ? ORDER BY at DESC").all(fp);
  const splits = readable().query<{ fp: string; says: string; by: string; at: number }, [string]>("SELECT issue AS fp, says, by, at FROM issue_splits WHERE part IN (SELECT value FROM json_each(?)) ORDER BY at DESC").all(JSON.stringify(fps));
  return {
    fp,
    /** The different things it says, the most frequent first. `total` counts those not shown too. */
    says: [...says.values()].toSorted((a, b) => b.n - a.n).slice(0, SHOWN),
    total: says.size,
    /** What was merged into it, and can be taken out again. */
    merged: parts.map(({ was, events, ...part }) => {
      const { name, message, events: before } = JSON.parse(was) as IssueDb & { events: number };
      return { fp: part.fp, name, message, events: before + events, by: part.by, at: part.at };
    }),
    /** What was taken out of it, and goes into an issue of its own since. */
    split: splits,
  };
}
export type IssueMakeup = Awaited<ReturnType<typeof issueMakeup>>;

type Row = IssueDb & { events: number; first_seen: number; last_seen: number };
const note = (fp: string, by: Actor, action: string, text?: string) => db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES (?, ?, ?, ?, ?)").run(fp, Date.now(), by.name, action, text || null);
const about = (issue: IssueDb) => ({ target: { type: "issue", id: issue.fingerprint, name: issue.name }, permission: "issues:write", at: { project: issue.project_id, environment: issue.environment } }) as const;

/** Makes one issue of several. Their events keep their own fingerprint, so any of them can be taken out again. */
export function mergeIssues({ into, fps, why = "" }: { into: string; fps: string[]; why?: string }, actor: Actor) {
  const target = toChange<Row>(actor, "issues:write", "issues", issueOf(into));
  const others = [...new Set(fps.map(issueOf))].filter((fp) => fp !== target.fingerprint).map((fp) => toChange<Row>(actor, "issues:write", "issues", fp));
  if (!others.length) throw new HttpError(400, "Choose at least one other issue to merge into this one.");
  const elsewhere = others.find((issue) => issue.project_id !== target.project_id || issue.environment !== target.environment);
  if (elsewhere) throw new HttpError(400, `"${elsewhere.name}" is in ${placeSaid(elsewhere.environment, elsewhere.project_id)} and this one in ${placeSaid(target.environment, target.project_id)}. Only issues of one environment can be merged.`);
  const now = Date.now();
  db.transaction(() => {
    let began = target.first_seen;
    for (const issue of others) {
      db.query("INSERT INTO issue_parts (part, issue, project_id, environment, was, began, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(issue.fingerprint, target.fingerprint, issue.project_id, issue.environment, JSON.stringify(issue), target.first_seen, actor.name, now);
      db.query("DELETE FROM issues WHERE fingerprint = ?").run(issue.fingerprint);
      // Someone still has to look at it when one of them was open.
      db.query("UPDATE issues SET events = events + ?, last_seen = max(last_seen, ?), first_seen = ?, status = CASE WHEN status = 'resolved' AND ? = 'open' THEN 'open' ELSE status END WHERE fingerprint = ?").run(issue.events, issue.last_seen, (began = Math.min(began, issue.first_seen)), issue.status, target.fingerprint);
      note(target.fingerprint, actor, `Merged "${issue.message.split("\n")[0]!.slice(0, 120) || issue.name}" into it`, why.trim());
    }
  })();
  audit(actor, "Merged issues", { ...about(target), changes: { merged: { before: null, after: others.map(({ fingerprint }) => fingerprint).join(", ") } }, ...(why.trim() && { reason: why.trim() }) });
  return { fp: target.fingerprint };
}

/** Takes something out of an issue: one that was merged into it, or from now on the errors that say this. */
export function splitIssue({ fp: asked, part, message }: { fp: string; part?: string; message?: string }, actor: Actor) {
  const issue = toChange<Row>(actor, "issues:write", "issues", issueOf(asked));
  const now = Date.now();
  if (message === undefined) {
    const merged = part ? readable().query<{ was: string; events: number; last_seen: number | null }, [string, string]>("SELECT was, events, last_seen FROM issue_parts WHERE part = ? AND issue = ?").get(part, issue.fingerprint) : null;
    if (!merged) throw new HttpError(404, "This was not merged into the issue.");
    const was = JSON.parse(merged.was) as Row;
    const back = { ...was, events: was.events + merged.events, last_seen: merged.last_seen ?? was.last_seen, ...(was.status === "resolved" && merged.events && { status: "open", regressed: 1 }) };
    const columns = Object.keys(back);
    db.transaction(() => {
      db.query(`INSERT INTO issues (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...(Object.values(back) as string[]));
      const own = db.query<{ began: number }, [string]>("SELECT max(began) AS began FROM issue_parts WHERE issue = ?").get(issue.fingerprint)!.began;
      db.query("DELETE FROM issue_parts WHERE part = ?").run(was.fingerprint);
      const left = db.query<{ first: number | null }, [string]>("SELECT min(json_extract(was, '$.first_seen')) AS first FROM issue_parts WHERE issue = ?").get(issue.fingerprint)!.first;
      db.query("UPDATE issues SET events = max(0, events - ?), first_seen = ? WHERE fingerprint = ?").run(back.events, Math.min(own, left ?? own), issue.fingerprint);
      note(issue.fingerprint, actor, `Took "${was.message.split("\n")[0]!.slice(0, 120) || was.name}" out of it`);
      note(was.fingerprint, actor, "Took it out of the issue it was merged into");
    })();
    audit(actor, "Split an issue", { ...about(issue), changes: { split: { before: null, after: was.fingerprint } } });
    return { fp: was.fingerprint };
  }
  const says = stem(message);
  const from = part ?? issue.fingerprint;
  if (!says) throw new HttpError(400, "Choose which of its messages goes into an issue of its own.");
  if (!partsOf(issue.fingerprint).includes(from)) throw new HttpError(404, "This is not a part of the issue.");
  const fp = Bun.hash(`${from}|${says}|split`).toString(36);
  // Split, merged back, and split again.
  if (issueOf(fp) === issue.fingerprint) return splitIssue({ fp: issue.fingerprint, part: fp }, actor);
  db.transaction(() => {
    db.query("INSERT OR IGNORE INTO issue_splits (part, says, issue, project_id, environment, by, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(from, says, fp, issue.project_id, issue.environment, actor.name, now);
    db.query("INSERT OR IGNORE INTO issues (fingerprint, project_id, name, message, service, environment, entry, first_seen, last_seen, events, priority) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)").run(fp, issue.project_id, issue.name, message.slice(0, 1000), issue.service, issue.environment, issue.entry, now, now, issue.priority);
    note(issue.fingerprint, actor, "From now on, some of its errors go into an issue of their own", message.split("\n")[0]!.slice(0, 300));
    note(fp, actor, "Took it out of another issue", issue.message.split("\n")[0]!.slice(0, 300));
  })();
  audit(actor, "Split an issue", { ...about(issue), changes: { split: { before: null, after: fp } } });
  return { fp };
}
