import { shortRelease } from "../lib/short-release.ts";
import type { AskJson, FilterJson } from "../../sdk/json/index.ts";
import type { AlertRule } from "../../sdk/v1.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { config } from "../config.ts";
import { askedOver } from "../definitions/watching.ts";
import { registry } from "../extensions/index.ts";
import { inKeys } from "../boards/names.ts";
import { inWords, seconds } from "./alerts.ts";
import type { Actor } from "./http.ts";
import { hostName } from "./map.ts";
import { type Marker, markers } from "./markers.ts";
import { inFull } from "./made-metrics.ts";
import { projectHere } from "./place.ts";
import { checkTypedRule } from "./reliability.ts";
import { watchedIn } from "../state/addresses.ts";

const MINUTE = 60_000;
/** What an hour before may be the reason. A release that came after it fired is not. */
const [BEFORE, AFTER] = [60 * MINUTE, 5 * MINUTE];
/** The last ones: each is two or three questions. */
export const MOST = 24;
const TOGETHER = 4;

/** What stood around one time an alert fires: "Release 2.31.0", "Paynest down", and how many customers it was about. Null: not known. */
export type Around = { at: string | null; customers: number | null };

/** For times that happened, or that would have: what else happened then, and whom it hit. The newest first are read, the others are left out. */
export async function alertTimes({ rule: typed, spans }: { rule: AlertRule; spans: readonly { from: number; to: number | null }[] }, actor: Actor, now = Date.now()): Promise<Around[]> {
  const rule = inFull(typed);
  checkTypedRule(rule, actor, config.alertEnvironment, watchedIn(projectHere() ?? DEFAULT_PROJECT, rule.when));
  if (!spans.length) return [];
  const env = config.alertEnvironment;
  const asks = inWords(rule) ?? rule;
  const [of, within] = [wrongOf(asks), callsOf(asks)];
  const before = Math.max(5 * MINUTE, Math.min(BEFORE, seconds(rule.window) * 1000));
  const near = await markers({ env, from: Math.min(...spans.map(({ from }) => from)) - BEFORE, to: now }).catch(() => []);
  const found: Around[] = spans.map(() => ({ at: null, customers: null }));
  const left = spans.map((span, i) => ({ ...span, i })).toSorted((a, b) => b.from - a.from).slice(0, MOST);
  const read = async () => {
    for (let one = left.shift(); one; one = left.shift()) {
      const time = { from: one.from - before, to: one.to ?? now };
      const [down, customers] = await Promise.all([within && downIn(within, time, env).catch(() => null), of ? hitIn(of, time, env).catch(() => null) : null]);
      found[one.i] = { at: reasonAt(near, one.from, time.to) ?? down, customers };
    }
  };
  await Promise.all(Array.from({ length: TOGETHER }, read));
  return found;
}

/** What somebody marked or released just before it, the last one first. A release says its version, since one goes out service by service. */
function reasonAt(near: readonly Marker[], from: number, to: number): string | null {
  const one = near.findLast(({ at, until }) => (at >= from - BEFORE && at <= from + AFTER) || (until !== null && at <= from && until >= from)) ?? near.find(({ at, until }) => until !== null && at <= to && until >= from);
  return !one ? null : one.kind === "release" ? `Release ${shortRelease(one.version)}` : one.title;
}

const FEWEST = 3;
/** A company that refused at least half of what it was asked in that time. */
async function downIn(within: AskJson["where"], time: { from: number; to: number }, env: string): Promise<string | null> {
  const hosts = await askedOver({ from: "calls", where: within, measure: { share: { outcome: "failed" } }, by: ["host"], top: 50 }, time, env);
  const [worst] = hosts.filter(({ value, of }) => (value ?? 0) >= 50 && of >= FEWEST).toSorted((a, b) => b.of * (b.value ?? 0) - a.of * (a.value ?? 0));
  const host = worst?.by?.host;
  return typeof host === "string" && host ? `${registry.catalog.providers[host] ?? hostName(host)} down` : null;
}

/** The calls that what it asks about makes: of its route, of its job. Null: it does not call anybody. */
function callsOf({ when }: AlertRule): FilterJson[] | null {
  if (when.source !== "question" && when.source !== "budget") return null;
  const { from, where = [] } = inKeys(when.ask);
  const { route, job, host } = Object.assign({}, ...where) as FilterJson;
  const [is, id] = [from.slice(0, from.indexOf(":")), from.slice(from.indexOf(":") + 1)];
  if (is === "route") return [{ route: id.replace(/^[A-Z]+ /, "") }];
  if (is === "job") return [{ job: id }];
  if (is === "call") return [{ host: id }];
  return ["all:requests", "all:jobs", "all:calls"].includes(from) ? [{ ...(route !== undefined && { route }), ...(job !== undefined && { job }), ...(host !== undefined && { host }) }].filter((one) => Object.keys(one).length) : null;
}

/** Those that went wrong, of what an alert asks about. Null: what it asks is not about somebody. */
function wrongOf({ when, above }: AlertRule): AskJson | null {
  if (when.source !== "question" && when.source !== "budget") return null;
  const { from, where = [], measure } = when.ask;
  if (/^(metric|gauge|counter|histogram|flow):/.test(from)) return null;
  const wrong = typeof measure === "string" ? null : "share" in measure && !("$sql" in measure.share) ? isWrong(measure.share, when.source === "budget") : "duration" in Object.fromEntries(Object.values(measure).map((field) => [field, true])) && above ? { duration: { above } } : null;
  return { from, where: [...where, ...(wrong ? [wrong] : [])], measure: "count" };
}
/** A share to keep says what is good. */
function isWrong(share: FilterJson, isGood: boolean): FilterJson | null {
  if (!isGood) return share;
  const { outcome, status } = share;
  if (outcome === "succeeded") return { outcome: "failed" };
  return typeof status === "object" && status !== null && "below" in status ? { status: { atLeast: status.below } } as FilterJson : null;
}

/** Companies first. An app that has none counts people. */
async function hitIn(of: AskJson, time: { from: number; to: number }, env: string): Promise<number | null> {
  for (const who of ["@workspace.accountId", "user"]) {
    const [one] = await askedOver({ ...of, measure: { uniq: who } }, time, env).catch(() => []);
    if (one?.value) return one.value;
  }
  return null;
}
