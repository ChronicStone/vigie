import { workNamed } from "../ingest/from-spans.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { type OfProject } from "../access/types.ts";
import { HERE } from "../ingest/origin.ts";
import { someUnread } from "../ingest/sentry/frames.ts";
import { nowRead } from "../ingest/stacks.ts";
import { explained, problemsIn } from "../definitions/known.ts";
import { definitionsOf } from "../definitions/store.ts";
import { ownFrames, signatureOf, stem } from "../lib/error-signature.ts";
import { webAddress } from "../lib/web-address.ts";
import { db } from "./db.ts";
import { issueOf } from "./grouping.ts";
import { noteHappening, wasKnown } from "./happenings.ts";
import { readable } from "./readable.ts";

const hash = (text: string) => Bun.hash(text).toString(36);

const environmentOf = db.query<{ environment: string }, [string]>("SELECT environment FROM issues WHERE fingerprint = ?");

/** How Vigie grouped until 25 December 2026, and before it told environments apart. An issue from then goes on as it is. */
function earlierFingerprints(name: string, message: string, stack: string | undefined, environment: string, project: string) {
  const says = message.replace(/\b[0-9a-f]{8,}\b|\b\d+\b|"[^"]*"|'[^']*'/gi, "?").slice(0, 200);
  // The message is in the first line, as long as it was sent. No frame is this long.
  const line = stack?.split("\n").find((each) => each.includes(" at ") && !each.includes("node_modules"))?.slice(0, 1000);
  const frame = line?.trim().replace(/:\d+:\d+\)?$/, "") ?? "";
  const stable = frame.replace(/([-._])(?=[A-Za-z0-9_]*\d)[A-Za-z0-9_]{8,}(?=\.[cm]?js\b)/g, "$1*").replace(/\?[^\s):]*/, "");
  const first = project === DEFAULT_PROJECT;
  return [...(first ? [hash(`${name}|${frame || says}`)] : []), hash(`${first ? "" : `${project}|`}${environment}|${name}|${stable || says}`)];
}

/** What was thrown, as a stack begins: `Exception: `, `TypeError [ERR_INVALID_URL]: `. */
const CLASS = /^[\w$.]+(?: \[\w+\])?: /;
/** `E_NOT_NOW`, `ENOENT`, `23505`. A class has small letters. */
const isCode = (name: string) => !/[a-z]/.test(name);
const namesOf = db.query<{ name: string }, [string, string, string, string]>("SELECT DISTINCT name FROM issues WHERE environment = ? AND project_id = ? AND substr(stack, 1, length(?)) = ?");

/** One problem per project and environment: an error seen in staging first must still show up in production. */
export function fingerprintOf(name: string, message: string, stack: string | undefined, environment: string, project = DEFAULT_PROJECT) {
  const known = earlierFingerprints(name, message, stack, environment, project).find((fp) => environmentOf.get(issueOf(fp))?.environment === environment);
  if (known) return known;
  const called = (as: string) => hash(`${project === DEFAULT_PROJECT ? "" : `${project}|`}${environment}|${as}|${signatureOf(as, message, stack)}`);
  const usual = called(name);
  if (!stack || environmentOf.get(issueOf(usual))) return usual;
  // A step says the code of an exception where the event of its work says its class, and either comes first.
  const thrown = CLASS.exec(stack)?.[0];
  const other = thrown && namesOf.all(environment, project, thrown, thrown).find((one) => isCode(one.name) !== isCode(name) && environmentOf.get(issueOf(called(one.name))));
  return other ? called(other.name) : usual;
}

/** What the app says belongs together, as a Sentry SDK sends it. "{{ default }}" in it stands for the usual way. */
const grouped = (usual: string, own: string | undefined, environment: string, project: string) => (own ? hash(`${project}|${environment}|${own.replace(/\{\{\s*default\s*\}\}/, usual)}`) : usual);

/** An error from before it was resolved may arrive after: it does not say that it came back. */
const CAME_BACK = "(status = 'resolved' AND $last >= COALESCE(resolved_at, 0))";
const AGAIN = `
    regressed = CASE WHEN ${CAME_BACK} THEN 1 ELSE regressed END,
    regressed_in = CASE WHEN ${CAME_BACK} THEN $version ELSE regressed_in END,
    status = CASE WHEN ${CAME_BACK} OR (status = 'archived' AND archived_until < $last) THEN 'open' ELSE status END`;
const SEEN = "first_seen = min(first_seen, $first), last_seen = max(last_seen, $last), events = events + $n";
const upsert = db.query(`
  INSERT INTO issues (fingerprint, project_id, name, message, service, environment, entry, first_seen, last_seen, events, why, fix, link, stack, priority)
  VALUES ($fp, $project, $name, $message, $service, $environment, $entry, $first, $last, $n, $why, $fix, $link, $stack, $priority)
  ON CONFLICT(fingerprint) DO UPDATE SET
    ${SEEN},
    -- The one that says where it broke gives the title.
    message = CASE WHEN $stack IS NULL AND stack IS NOT NULL THEN message ELSE $message END,
    why = COALESCE($why, why),
    fix = COALESCE($fix, fix),
    link = COALESCE($link, link),
    stack = COALESCE($stack, stack),
    -- A line of the log comes first and does not say where. The request or the job it broke does.
    entry = CASE WHEN entry = '' THEN $entry ELSE entry END,${AGAIN}
`);
/** For what was merged into it: it counts, and the issue goes on saying what it says. */
const bump = db.query(`
  UPDATE issues SET ${SEEN},${AGAIN}
  WHERE fingerprint = $fp
`);
const countPart = db.query(`
  WITH RECURSIVE around(fp) AS (SELECT $part UNION SELECT issue FROM issue_parts JOIN around ON part = fp)
  UPDATE issue_parts SET events = events + $n, last_seen = max(COALESCE(last_seen, 0), $last) WHERE part IN (SELECT fp FROM around)
`);

const isEntry = (row: any) => !row.ParentSpanId || row.SpanKind === "Server" || row.SpanKind === "Consumer";
const isClientError = (row: any) => /^4\d\d$/.test(String(row.SpanAttributes["http.response.status_code"] ?? row.SpanAttributes["http.status_code"] ?? ""));

const HOLD_MS = 10 * 60_000;
const MAX_HELD = 5_000;
const MAX_PER_TRACE = 50;
/** Exceptions inside a call, by trace, until the request or task around it ends. Spans arrive as they end, so the call comes first. */
const held = new Map<string, { at: number; rows: any[] }>();

/** One trace may cross two projects. Neither answers for the other's exceptions. */
const traceOf = (row: any) => `${row.Project}|${row.TraceId}`;

function hold(row: any, now: number) {
  const trace = held.get(traceOf(row));
  if (trace && trace.rows.length < MAX_PER_TRACE) trace.rows.push(row);
  if (!trace) held.set(traceOf(row), { at: now, rows: [row] });
  for (const [id, { at }] of held) {
    if (held.size <= MAX_HELD && now - at < HOLD_MS) break;
    held.delete(id);
  }
}

/** An error that counts, and the row that will say which issue it is. */
type Failure = { row: any; says: Record<string, string>; name: string; message: string; stack: string | undefined; entry: string; code?: string; /** The request or the job it broke. */ work: any };

/** A name and a place are words. An issue stays for good, and is read with each list. */
const MOST_WORDS = 300;
const words = (text: unknown) => String(text).slice(0, MOST_WORDS);

/** `remember` once the failures are written. Before that, the same rows may come a second time. */
type Broken = { failures: Failure[]; remember?: () => void };

/** With a client of PostgreSQL the step says what was wrong, and its exception only "error of type 'error' occurred (code: 42703)". */
const saidOf = (exception: Record<string, string>, step = "") => (step && !exception["exception.type"] && !exception["exception.stacktrace"] ? step : (exception["exception.message"] ?? step));
/**
 * The exceptions that broke something. One inside a call is not a problem by itself: clients record every refused
 * call, and the app may expect it, retry it or fall back. It counts once the request or task around it failed.
 */
function brokenBy(rows: any[], now: number): Broken {
  const threw = (row: any) => row.EventsName.includes("exception");
  const calls = Map.groupBy(rows.filter((row) => !isEntry(row) && threw(row)), traceOf);
  const told = new Set<string>();
  let sent: Set<any> | undefined;
  const failures = rows.filter(isEntry).flatMap((entry) => {
    if (isClientError(entry)) return [];
    const trace = traceOf(entry);
    const inside = entry.StatusCode === "Error" && !told.has(trace) ? [...(held.get(trace)?.rows ?? []), ...(calls.get(trace) ?? [])].slice(0, MAX_PER_TRACE) : [];
    if (inside.length) told.add(trace);
    const failures = threw(entry) ? [...inside, entry] : inside;
    if (!failures.length) return [];
    sent ??= new Set(rows);
    return failures.map((row): Failure => {
      const exception = row.EventsAttributes[(row.EventsName as string[]).indexOf("exception")];
      // The call left with an earlier batch and can say nothing more, so the request around it does.
      const says = sent!.has(row) || threw(entry) ? row.SpanAttributes : entry.SpanAttributes;
      return { row, says, name: words(exception["exception.type"] ?? "Error"), message: saidOf(exception, row.StatusMessage), stack: exception["exception.stacktrace"], entry: words(workNamed(entry) || row.SpanName), work: entry };
    });
  });
  return {
    failures,
    remember() {
      for (const [trace, list] of calls) if (!told.has(trace)) for (const row of list) hold(row, now);
      for (const trace of told) held.delete(trace);
    },
  };
}

function failedLog(row: any): Failure | null {
  const a = row.LogAttributes;
  const failed = row.SeverityText === "error" || row.SeverityText === "fatal";
  // The app logs a failed task attempt at info level with a code and no exception. It is still a failure.
  const taskFailed = a.outcome === "failed" && Boolean(a["taskOutcome.code"]);
  // A 404 or a refused form is the app answering correctly, not a problem to triage.
  if (!failed && !taskFailed && (!a["error.message"] || /^4\d\d$/.test(a.status ?? ""))) return null;
  const name = a["error.name"] ?? a["error.type"] ?? a["exception.type"] ?? a["taskOutcome.code"] ?? a.reason ?? (a["ai.feature"] ? `AI ${a["ai.feature"]} failed` : undefined);
  return {
    row,
    work: row,
    says: a,
    name: words(name ?? "Error"),
    message: String(a["error.message"] ?? a["exception.message"] ?? a.why ?? a["taskOutcome.reason"] ?? a.reason ?? row.Body),
    stack: a["error.stack"] ?? a["exception.stacktrace"],
    entry: words(a["route.pattern"] ? [a.method, a["route.pattern"]].filter(Boolean).join(" ") : a["task.kind"] ? `task ${a["task.kind"]}` : (a.operation ?? a["sentry.transaction"] ?? "")),
    // One code on one kind is one problem, whatever the row it happened on.
    ...(taskFailed && !a["error.name"] && { code: `${a["task.kind"]}:${name}` }),
  };
}

const splitsOf = db.query<{ says: string; issue: string }, [string]>("SELECT says, issue FROM issue_splits WHERE part = ?");

const whose = db.query<{ service: string }, [string]>("SELECT service FROM issues WHERE fingerprint = ?");
/** Anyone can send as a page. What one says never changes the issue of another app, nor brings it back: it has one of its own. */
function ofThePage(fp: string, service: string) {
  const known = whose.get(issueOf(fp));
  return known && known.service !== service ? hash(`${fp}|page`) : fp;
}

/** The fingerprint an error gets: what it says of itself, or the issue people made for those that say this. */
function groupOf(failure: Failure, project: string, fromPage: boolean) {
  const fp = usualGroupOf(failure, project);
  return fromPage ? ofThePage(fp, failure.row.ServiceName) : fp;
}
function usualGroupOf({ row, says, name, message, stack, code }: Failure, project: string) {
  const usual = code ? fingerprintOf(code, name, undefined, row.Environment, project) : fingerprintOf(name, message, stack, row.Environment, project);
  const fp = grouped(usual, says["error.fingerprint"], row.Environment, project);
  const splits = splitsOf.all(fp);
  if (!splits.length) return fp;
  const itSays = stem(message);
  return splits.find((split) => split.says === itSays)?.issue ?? fp;
}

const NEW_PER_MINUTE = 200;
/** Each may write to people and start an agent. A page breaks in a few new ways after a release, and anyone can send as one. */
const NEW_OF_PAGES = 20;
const made = new Map<string, { since: number; n: number }>();
/** An app whose messages have something new in them each time would make an issue of every error. */
function mayMakeOne(project: string, now: number, fromPage: boolean) {
  const whose = fromPage ? `${project}\npages` : project;
  const lately = made.get(whose);
  if (!lately || now - lately.since >= 60_000) made.set(whose, { since: now, n: 1 });
  else if (lately.n >= (fromPage ? NEW_OF_PAGES : NEW_PER_MINUTE)) return false;
  else lately.n++;
  return true;
}

const MAX_TOLD = 20_000;
/** One failure that was counted, and which others of its trace are the same one. */
type Told = { fp: string; issue: string; service: string; /** Its message without ids and numbers. Empty: it only says that something failed. */ words: string; /** The app's own part of its stack. Empty: it does not say where. */ place: string; at: number };
/** Which failures were counted, by trace. The app may write the same one in its log, in the event of the request and in the trace. */
const told = new Map<string, Told[]>();
function toldIn(row: any, now: number) {
  if (!row.TraceId) return [];
  const key = traceOf(row);
  let known = told.get(key);
  if (known?.length && now - known[0]!.at < HOLD_MS) return known;
  known = [];
  told.delete(key);
  told.set(key, known);
  for (const [id, [first]] of told) {
    if (id === key || (told.size <= MAX_TOLD && first && now - first.at < HOLD_MS)) break;
    told.delete(id);
  }
  return known;
}

/** Knex writes the query before what the database said. The trace has that alone. */
const QUERY = /^(?:select|insert|update|delete|with|replace|call)\s[\s\S]* - (?=\S)/i;
/** What two reports of one failure have in common. A line that only has a status, or the text of its own event, names no error. */
const wordsOf = ({ row, says, name, message }: Failure) =>
  row.LogAttributes && !["error.name", "error.type", "error.message", "exception.type", "exception.message", "why", "taskOutcome.code"].some((field) => says[field]) && (says.method || says["task.kind"]) ? "" : stem((message.startsWith(`${name}: `) ? message.slice(name.length + 2) : message).replace(QUERY, ""));
const placeOf = ({ stack }: Failure) => ownFrames(stack).map(({ fn, file }) => `${fn} ${file}`).join("\n");
/** What a line of the log calls `SQLITE_ERROR` is `SqliteError` in the event of the request: a name alone makes no second failure. */
function isSame(one: Told, here: Told) {
  if (one.service !== here.service) return false;
  if (one.place && here.place) return one.place === here.place && one.words === here.words;
  if (!one.place && !here.place) return Boolean(one.words) && one.words === here.words;
  const [placed, other] = one.place ? [one, here] : [here, one];
  return !other.words || other.words === placed.words;
}

type Group = { fp: string; n: number; /** When the earliest and the latest of them happened. */ first: number; latest: number; last: Failure; tooMany: boolean };

/** When it happened, not when it arrived: an app that lost the network sends its errors later. A clock that runs ahead is not believed. */
const happenedAt = (row: any, now: number) => Math.min(now, Date.parse(`${row.Timestamp?.replace(" ", "T")}Z`) || now);

/** What failed, without what the app's definitions say is expected, or did not happen often enough in a row. */
function problemsOnly(rows: any[], kind: "log" | "span", project: string, now: number): Broken {
  const { failures, remember }: Broken = kind === "span" ? brokenBy(rows, now) : { failures: rows.flatMap((row) => failedLog(row) ?? []) };
  const isProblem = problemsIn(project);
  if (!isProblem) return { failures, remember };
  const failuresOf = Map.groupBy(failures, ({ work }) => work);
  const saidBy = (row: any): Record<string, string> => (kind === "span" ? row.SpanAttributes : row.LogAttributes);
  // A line written along the way says nothing of how the work ended.
  const isOver = (row: any) => (kind === "span" ? isEntry(row) && row.StatusCode !== "Error" : row.LogAttributes.outcome !== "failed" && Boolean(row.LogAttributes.outcome ?? row.LogAttributes.status));
  const problems = rows.flatMap((row) => {
    const happened = { work: row, through: kind, environment: row.Environment, said: saidBy(row) };
    const broke = failuresOf.get(row) ?? [];
    if (!broke.length && isOver(row)) isProblem(happened);
    return broke.filter(({ says, name }) => isProblem({ ...happened, said: { ...happened.said, ...says }, error: name }));
  });
  return { failures: problems, remember };
}

type IssueRow = Record<string, string | number | null> & { fingerprint: string; stack: string | null; events: number; first_seen: number; last_seen: number; message: string };
const rowOf = db.query<IssueRow, [string]>("SELECT * FROM issues WHERE fingerprint = ?");
const makePart = db.query("INSERT OR IGNORE INTO issue_parts (part, issue, project_id, environment, was, began, by, at) VALUES (?, ?, ?, ?, ?, ?, 'Vigie', ?)");
const takeOver = db.query("UPDATE issues SET name = ?, message = ?, stack = ?, entry = ? WHERE fingerprint = ?");
const takeIn = db.query("UPDATE issues SET events = events + ?, first_seen = min(first_seen, ?), last_seen = max(last_seen, ?) WHERE fingerprint = ?");
const forget = db.query("DELETE FROM issues WHERE fingerprint = ?");
const noted = db.query("INSERT INTO issue_activity (fingerprint, at, actor, action) VALUES (?, ?, 'Vigie', ?)");
const learn = db.query("UPDATE issues SET why = COALESCE(why, ?), fix = COALESCE(fix, ?), link = COALESCE(link, ?) WHERE fingerprint = ?");
/** What the app says to do about it. The key of a page is read by anyone who opens it: what a page sends never tells the team what to do, nor where to go. */
const helpOf = (says: Record<string, string>, fromPage: boolean) => (fromPage ? { why: null, fix: null, link: null } : { why: says.why ?? says["error.why"] ?? null, fix: says.fix ?? says["error.fix"] ?? null, link: webAddress(says.link ?? says["error.link"]) });

/**
 * The failure was counted from a line that does not say where, and this is the same one with its place. Both are one issue
 * from now on. True when it still has to be counted.
 */
function givePlace(counted: Told, { row, name, message, stack, entry }: Failure, fp: string, project: string, now: number) {
  const issue = rowOf.get(counted.issue);
  const own = rowOf.get(issueOf(fp));
  if (!issue) return true;
  // The same words, from another place: that issue has its own.
  if (ownFrames(issue.stack ?? undefined).length) {
    bump.run({ $fp: issue.fingerprint, $n: -1, $first: issue.first_seen, $last: 0, $version: row.ServiceVersion });
    if (counted.fp !== issue.fingerprint) countPart.run({ $part: counted.fp, $n: -1, $last: 0 });
    return true;
  }
  if (own) {
    makePart.run(issue.fingerprint, own.fingerprint, project, row.Environment, JSON.stringify(issue), own.first_seen, now);
    forget.run(issue.fingerprint);
    wasKnown(issue.fingerprint);
    takeIn.run(issue.events, issue.first_seen, issue.last_seen, own.fingerprint);
    noted.run(own.fingerprint, now, `Merged "${issue.message.split("\n")[0]!.slice(0, 120)}" into it: the same error, from a line that does not say where`);
  } else {
    makePart.run(fp, issue.fingerprint, project, row.Environment, JSON.stringify({ ...issue, fingerprint: fp, name, message: message.slice(0, 1000), stack: stack!.slice(0, 8000), entry, events: 0 }), issue.first_seen, now);
    takeOver.run(name, message.slice(0, 1000), stack!.slice(0, 8000), entry, issue.fingerprint);
  }
  return false;
}

const saidBefore = db.query<IssueRow, [string, string]>("SELECT * FROM issues WHERE project_id = ? AND stack = ?");
/** A map came after the first errors of its build: their issues say where from now on, and are the ones that the next errors join. */
export function repairIssues(project: string, now = Date.now()) {
  for (const { stack, original } of nowRead(project)) {
    for (const issue of saidBefore.all(project, stack.slice(0, 8000))) {
      const [name, message, environment] = [String(issue.name), issue.message, String(issue.environment)];
      const fp = fingerprintOf(name, message, original, environment, project);
      const own = rowOf.get(issueOf(fp));
      if (own && own.fingerprint !== issue.fingerprint) {
        makePart.run(issue.fingerprint, own.fingerprint, project, environment, JSON.stringify(issue), own.first_seen, now);
        forget.run(issue.fingerprint);
        takeIn.run(issue.events, issue.first_seen, issue.last_seen, own.fingerprint);
        noted.run(own.fingerprint, now, "Merged the same error into it, from before its source map came");
        continue;
      }
      if (fp !== issue.fingerprint && !own) makePart.run(fp, issue.fingerprint, project, environment, JSON.stringify({ ...issue, fingerprint: fp, stack: original.slice(0, 8000), events: 0 }), issue.first_seen, now);
      takeOver.run(name, message, original.slice(0, 8000), String(issue.entry), issue.fingerprint);
    }
  }
}
/** A build sends its maps one by one, and time to read them comes back little by little. */
const REPAIR_AFTER = 1_000;
const repairs = new Map<string, ReturnType<typeof setTimeout>>();
export function repairSoon(project: string) {
  clearTimeout(repairs.get(project));
  const timer = setTimeout(() => {
    repairs.delete(project);
    try {
      repairIssues(project);
    } catch (error) {
      console.error(`Could not put the stacks of ${project} back in its files: ${error instanceof Error ? error.message : error}`);
    }
    repairUnread(project);
  }, REPAIR_AFTER);
  timer.unref();
  repairs.set(project, timer);
}
export const isRepairing = (project: string) => repairs.has(project);
/** After a burst of errors: those there was no time to read are issues of their own until they are. */
export const repairUnread = (project: string) => { if (someUnread(project) && !repairs.has(project)) repairSoon(project); };

/** Groups errors at ingest. A resolved issue that fires again reopens as a regression. */
export function noteIssues(rows: any[], kind: "log" | "span", { id: project, page = false }: Pick<OfProject, "id"> & { page?: boolean } = HERE.project, now = Date.now()) {
  const { failures, remember } = problemsOnly(rows, kind, project, now);
  if (!failures.length) return void remember?.();
  // In a storm most errors are the same one: it is read once, and written once with how many there were.
  const known = new Map<string, Pick<Told, "fp" | "issue">>();
  const groups = new Map<string, Group>();
  /** What was told before this batch. When it cannot be written, the app sends it again, and it must count then. */
  const was = new Map<Told[], Told[]>();
  const write = db.transaction(() => {
    const rules = muteRules.all(project);
    for (const failure of failures) {
      const { row, says, name, message, stack, code } = failure;
      const same = `${row.Environment}\n${code ?? name}\n${says["error.fingerprint"] ?? ""}\n${message}\n${stack ?? ""}`;
      let of = known.get(same);
      if (!of) {
        const fp = groupOf(failure, project, page);
        known.set(same, (of = { fp, issue: issueOf(fp) }));
      }
      let isNew = true;
      if (row.TraceId) {
        const before = toldIn(row, now);
        if (!was.has(before)) was.set(before, before.map((one) => ({ ...one })));
        const here = { fp: of.fp, issue: of.issue, service: row.ServiceName, words: wordsOf(failure), place: placeOf(failure), at: now };
        const again = before.find(({ issue }) => issue === of!.issue);
        // An app that says itself what belongs together is not second-guessed.
        const twin = again || says["error.fingerprint"] ? undefined : before.find((one) => isSame(one, here));
        if (twin && (twin.place || !here.place)) {
          says["vigie.fingerprint"] = twin.fp;
          const { why, fix, link } = helpOf(says, page);
          if (why || fix || link) learn.run(why, fix, link, twin.issue);
          continue;
        }
        if (twin) {
          // What this batch counted of it is written first, so that there is one place to look.
          const waiting = groups.get(twin.fp);
          if (waiting) save(project, waiting, rules, page);
          groups.delete(twin.fp);
          known.clear();
          isNew = givePlace(twin, failure, of.fp, project, now);
          known.set(same, (of = { fp: of.fp, issue: issueOf(of.fp) }));
          Object.assign(twin, here, { issue: of.issue });
        } else if (again) isNew = false;
        else before.push(here);
      }
      let group = groups.get(of.fp);
      if (!group) {
        const tooMany = !statusOf.get(of.issue) && !mayMakeOne(project, now, page);
        if (tooMany) {
          const fp = hash(`${project}|${row.Environment}|too many kinds${page ? " of pages" : ""}`);
          known.set(same, (of = { fp, issue: fp }));
        }
        group = groups.get(of.fp) ?? { fp: of.fp, n: 0, first: Infinity, latest: 0, last: failure, tooMany };
        groups.set(of.fp, group);
      }
      if (isNew) group.n++;
      const at = happenedAt(row, now);
      group.first = Math.min(group.first, at);
      if (at >= group.latest) [group.latest, group.last] = [at, failure];
      says["vigie.fingerprint"] = group.fp;
    }
    for (const group of groups.values()) save(project, group, rules, page);
  });
  try {
    // It reads before it writes. Begun as a reader, it would fail at once while another process writes, instead of waiting.
    write.immediate();
  } catch (error) {
    for (const [list, before] of was) list.splice(0, list.length, ...before);
    throw error;
  }
  remember?.();
}

type MuteRule = { id: string; pattern: string; service: string | null; environment: string | null };
const muteRules = db.query<MuteRule, [string]>("SELECT id, pattern, service, environment FROM mute_rules WHERE project_id = ?");

/** The first rule that covers this error. A rule matches the name or message, within its service and environment. */
export function muteRuleFor(name: string, message: string, service: string, environment: string, rules: MuteRule[]) {
  const text = `${name} ${message}`.toLowerCase();
  return rules.find((rule) => text.includes(rule.pattern.toLowerCase()) && (!rule.service || rule.service === service) && (!rule.environment || rule.environment === environment));
}

const setMuted = db.query("UPDATE issues SET muted_by = ? WHERE fingerprint = ?");

const statusOf = db.query<{ status: string; resolved_at: number | null }, [string]>("SELECT status, resolved_at FROM issues WHERE fingerprint = ?");

function save(project: string, { fp, n, first, latest, last, tooMany }: Group, rules: MuteRule[], fromPage: boolean) {
  const issue = issueOf(fp);
  const { row, says: a, name, message, stack, entry } = last;
  const said = tooMany ? null : explained({ ...a, "error.name": name, "error.message": message }, definitionsOf(project).manifest);
  const help = helpOf(a, fromPage);
  const before = statusOf.get(issue);
  const cameBack = () => {
    if (before?.status !== "resolved" || latest < (before.resolved_at ?? 0)) return;
    noteHappening({ kind: "issue.came_back", project, environment: row.Environment, about: issue, at: latest, release: row.ServiceVersion, ofPage: fromPage });
  };
  if (issue !== fp) {
    bump.run({ $fp: issue, $n: n, $first: first, $last: latest, $version: row.ServiceVersion });
    countPart.run({ $part: fp, $n: n, $last: latest });
    return void cameBack();
  }
  upsert.run({
    $fp: fp,
    $project: project,
    $name: tooMany ? "Too many kinds of errors" : name,
    $message: tooMany ? `Too many kinds of errors at once. The last one: ${message}`.slice(0, 1000) : message.slice(0, 1000),
    $service: row.ServiceName,
    $environment: row.Environment,
    $entry: tooMany ? "" : entry,
    $first: first,
    $last: latest,
    $n: n,
    $why: tooMany ? `More than ${fromPage ? NEW_OF_PAGES : NEW_PER_MINUTE} new kinds of errors came in one minute. The rest are counted here, so that the list stays readable.` : said!.why || help.why,
    $fix: tooMany ? "Look at what changes from one message to the next, and put it in a field instead of in the message." : said!.fix || help.fix,
    $link: tooMany ? null : help.link,
    $stack: stack?.slice(0, 8000) ?? null,
    $version: row.ServiceVersion,
    $priority: a["taskOutcome.type"] === "RETRY" || a["ai.feature"] ? "medium" : row.Environment === "PRD" ? "high" : "medium",
  });
  const rule = tooMany ? undefined : muteRuleFor(name, message, row.ServiceName, row.Environment, rules);
  if (rule) setMuted.run(rule.id, fp);
  else if (before) cameBack();
  else if (!tooMany) noteHappening({ kind: "issue.new", project, environment: row.Environment, about: fp, at: first, release: row.ServiceVersion, ofPage: fromPage });
}

/** The kinds of errors that were never seen before this period, with when each one began. */
export const newKinds = ({ env, from, to }: { env: string; from: number; to: number }) =>
  readable().query<{ fingerprint: string; first_seen: number }, [string, number, number]>("SELECT fingerprint, first_seen FROM issues WHERE environment = ? AND first_seen > ? AND first_seen <= ? AND muted_by IS NULL").all(env, from, to);
