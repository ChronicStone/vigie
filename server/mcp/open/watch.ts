import { environmentSaid } from "../place.ts";
import { alarmRecord } from "../../answers/alarm-record.ts";
import { type Answer, certain, lasting, unexplained } from "../../answers/answer.ts";
import { releaseEffect } from "../../answers/release-effect.ts";
import { alarmScores } from "../../api/alarm-score.ts";
import { releasePage } from "../../api/releases.ts";
import { alertDetail, alerts, releases } from "../../api/reliability.ts";
import { causesOf, pastOf, saysPast, summaryOf } from "../../alerts.ts";
import { type AlertWhen } from "../../../sdk/v1.ts";
import { withoutPassword } from "../../state/addresses.ts";
import { waitsFor } from "../../definitions/watching.ts";
import { suggest } from "../../contract/suggest.ts";
import { inUnit } from "../../lib/in-unit.ts";
import { filled } from "../envelope.ts";
import { ref } from "../ids.ts";
import { DAY, iso } from "../period.ts";
import { cameBack, isNew, problemRow, problemsHere } from "../problems.ts";
import { notSeen } from "../releases.ts";
import { refuse } from "../refuse.ts";
import { mayJudge } from "../rights.ts";
import { scopeIn } from "../search.ts";
import { type Call } from "../tool.ts";
import { SPOKEN, verdictsHere } from "../verdicts.ts";
import { link, type Opened } from "./shape.ts";

const whenRead = (when: AlertWhen) => (when.source === "address" ? { ...when, url: withoutPassword(when.url) } : when);

export async function openAlert(id: string, call: Call): Promise<Opened> {
  const all = alerts();
  if (!all.some((each) => each.id === id)) return refuse(`There is no alert "${id}" here.`, all.length ? suggest(id, all.map((each) => each.id)) : "No alert is set up.");
  const alert = await alertDetail({ ...scopeIn(call), id });
  const firing = alert.state === "firing" && !alert.paused;
  const causes = firing ? await causesOf(alert.rule, call.environment) : [];
  const past = firing ? await pastOf(alert.rule, call.environment) : null;
  const verdict = verdictsHere(call.environment, call.now).get(`alert:${id}`);
  const last = alert.incidents[0];
  const wentWell = alert.incidents.find(({ ended }) => ended);
  const now: Answer[] = alert.paused
    ? [certain("Paused, so it watches nothing")]
    : alert.error
      ? [unexplained(`Vigie cannot check it: ${alert.error.replace(/\.$/, "")}`)]
      : alert.value === null
        ? [unexplained(!alert.last_checked ? "Not checked yet" : waitsFor(alert.rule.when) ? `Not enough yet: it waits for ${waitsFor(alert.rule.when)} events in ${lasting(Number.parseInt(alert.rule.window) * 1000)}` : "Checked, and nothing to measure so far")]
        : [certain(summaryOf(alert.rule, alert.value).replace(/\.$/, ""))];
  const cause = causes[0];
  return {
    title: alert.name,
    state: alert.paused ? "paused" : alert.error ? "cannot be checked" : firing ? "firing" : "quiet",
    answers: [...now, ...(past?.total ? [certain(`Past the limit by ${past.of.join(" and ")}: ${saysPast(alert.rule, past)}`)] : []), ...(cause ? [certain(`Behind it: ${cause.code} in ${cause.where}, ${cause.count.replace("×", " times")}`)] : []), alarmRecord(alarmScores(call.now)(id))],
    when: { since: firing && alert.since ? iso(alert.since) : undefined, lastFired: last && iso(last.started), lastEnded: wentWell?.ended ? iso(wentWell.ended) : undefined, checked: alert.last_checked ? iso(alert.last_checked) : undefined },
    facts: filled({
      watches: whenRead(alert.rule.when),
      limit: alert.threshold === null ? undefined : `${alert.rule.below === undefined ? "over" : "under"} ${inUnit(alert.threshold, alert.rule.unit)}`,
      over: alert.rule.window,
      file: alert.file,
      past: past?.total ? { total: past.total, first: past.rows.slice(0, 20).map(({ by, value, counted }) => ({ ...by, value, measuredOn: counted })) } : undefined,
      verdict: verdict && filled({ says: SPOKEN[verdict.verdict], note: verdict.note, by: verdict.author_name, at: iso(verdict.at) }),
    }),
    connected: causes.flatMap((each) => [link("behind it", "issue", each.fingerprint, `${each.code} in ${each.where}, ${each.count}`), link("for example", each.taskId ? "run" : "trace", each.taskId || each.traceId)]).slice(0, 6),
    parts: { firings: () => ({ data: alert.incidents.map(({ started, ended, peak, note }) => filled({ at: iso(started), lasted: ended ? lasting(ended - started) : "still firing", peak: peak ?? undefined, note })), nothing: alert.incidents.length ? undefined : { because: "none", says: "It never fired." } }) },
    next: firing && !verdict && mayJudge(call) ? `When you know, judge alert:${id}: "expected" if it was wrong, "watch", "ticket" or "fixed" if it was right.` : undefined,
  };
}

const perMinute = (n: number) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));
export async function openRelease(version: string, call: Call): Promise<Opened> {
  const { rows, running } = await releases({ env: call.environment });
  const release = rows.find((each) => each.version === version);
  const waiting = notSeen(call.environment, rows, call.now).find((each) => each.version === version);
  if (waiting) return { title: version, state: waiting.state, answers: [waiting.answer], when: { declared: iso(waiting.at) }, facts: { by: waiting.declared_by, service: waiting.service } };
  if (!release) return refuse(`Vigie saw no release "${version}" in ${environmentSaid(call)}.`, rows.length ? suggest(version, rows.map((each) => each.version)) : "It saw none: the app does not send its version.");
  const before = rows[rows.indexOf(release) + 1];
  const period = { from: release.first, to: Math.min(call.now, release.first + DAY) };
  // What went quiet is a word more: a release whose page cannot be read is still told.
  const [problems, fewer] = await Promise.all([problemsHere(call, period), releasePage({ env: call.environment, version }).then(({ others }) => others.fewer, () => [])]);
  const theirs = problems.filter((problem) => problem.seen.n && (problem.regressed_in === version || (isNew(problem, period) && problem.first_seen <= period.to) || (cameBack(problem, period) && problem.regressed_in === version)));
  const services = running.filter((each) => each.version === version).map(({ service }) => service);
  const side = (each: typeof release.before) => ({ requests: each.requests, failed: each.failed, slowest5pc: lasting(each.p95) });
  return {
    title: version,
    state: services.length ? "running" : "replaced",
    answers: [releaseEffect({ ...release, cameBack: release.regressedIssues })],
    when: { first: iso(release.first), last: iso(release.last) },
    facts: filled({
      runs: services,
      by: release.declaredBy,
      hourBefore: side(release.before),
      hourAfter: side(release.after),
      slower: release.slower.slice(0, 8).map((each) => ({ ...ref("route", each.route), before: lasting(each.before), after: lasting(each.after) })),
      calledLess: fewer.map(({ method, name, before: was, after }) => ({ what: `${method} ${name}`.trim(), aMinute: perMinute(after), was: perMinute(was) })),
      issuesSince: theirs.slice(0, 10).map((problem) => ({ ...problemRow(problem), says: `${problem.regressed_in === version ? "Came back" : "New"}: ${problemRow(problem).says}` })),
    }),
    connected: [link("before it", "release", before?.version)],
    notes: call.now - release.first < 3_600_000 ? [`It is out for ${lasting(call.now - release.first)}: the hour after it is not over.`] : ["Issues are those first seen in the day after it. Being new does not prove the release caused them."],
    next: before ? `compare a "${before.version}" with b "${version}" to see everything that moved.` : undefined,
  };
}
