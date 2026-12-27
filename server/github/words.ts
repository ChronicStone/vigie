import { shortRelease } from "../lib/short-release.ts";
import { count } from "../answers/answer.ts";
import { type ReleasePage } from "../api/releases.ts";
import { FEWEST } from "../api/routes.ts";
import { config } from "../config.ts";
import { type Check, MARK } from "../lib/github.ts";

/**
 * What Vigie writes on a pull request. Names and messages come from telemetry, and anyone may have sent those: each is
 * written as code, where GitHub reads no link, no mention and no HTML.
 */
const base = config.publicUrl.replace(/\/$/, "");
export const releaseAddress = (version: string) => `${base}/services/releases/${encodeURIComponent(version)}`;
export const issueAddress = (issue: string) => `${base}/issues/${encodeURIComponent(issue)}`;

const MOST_SHOWN = 5;
const code = (text: string, most = 160) => {
  const line = text.replace(/\s+/g, " ").replaceAll("`", "'").trim();
  return `\`${line.length > most ? `${line.slice(0, most - 1)}…` : line || "?"}\``;
};
const percent = (share: number) => `${Number((share * 100).toFixed(share < 0.1 ? 1 : 0))}%`;
const took = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${Number((ms / 1000).toFixed(1))} s`);
const each = (n: number) => String(Number(n.toFixed(n < 10 ? 1 : 0)));

export type Verdict = { state: "worse" | "fine" | "unknown"; title: string; lines: string[]; code: string };
type Page = Pick<ReleasePage, "version" | "broke" | "brokeInAll" | "news" | "before" | "after">;
type Broke = Page["broke"][number];

function lineOf({ kind, method, label, failing, queries, before, after, issue }: Broke) {
  const share = ({ failed, calls }: Broke["after"]) => (calls ? failed / calls : 0);
  const name = kind === "provider" ? code(label) : code(`${method} ${label}`);
  const was = (text: string) => (before.calls ? `, was ${text}` : ", new with it");
  const said = failing ? `fails ${percent(share(after))} of the time${was(percent(share(before)))}`
    : queries ? `asks the database ${each(after.queries)} times a call${was(each(before.queries))}`
    : `takes ${took(after.p95)}${was(took(before.p95))} (slowest 5%)`;
  return `- ${name} ${said}${issue ? `: [${code(issue.title)}](${issueAddress(issue.fp)})${issue.isNew ? ", new" : ""}` : ""}`;
}

/** The line that fails, and the two on each side. Lines may hold backticks, so the fence is longer than any of theirs. */
function codeOf(broke: readonly Broke[]) {
  const source = broke.find((one) => one.source)?.source;
  if (!source) return "";
  const lines = source.lines.filter(({ n }) => Math.abs(n - source.line) <= 2);
  const fence = "`".repeat(Math.max(3, ...lines.flatMap(({ text }) => [...text.matchAll(/`+/g)].map(([run]) => run.length + 1))));
  return `${code(`${source.path}:${source.line}`)}\n${fence}${/\.([a-z]+)$/.exec(source.path)?.[1] ?? ""}\n${lines.map(({ text }) => text).join("\n")}\n${fence}`;
}

/** What a release changed, in an hour of real use on each side of it. */
export function verdictOf({ version, broke, brokeInAll, news, before, after }: Page): Verdict {
  const name = shortRelease(version);
  if (brokeInAll) {
    const lines = broke.slice(0, MOST_SHOWN).map(lineOf);
    if (brokeInAll > lines.length) lines.push(`- and ${brokeInAll - lines.length} more`);
    return { state: "worse", title: `${name} made ${count(brokeInAll, "thing")} worse`, lines, code: codeOf(broke) };
  }
  if (!before || !after || Math.min(before.calls, after.calls) < FEWEST) return { state: "unknown", title: "Too few requests to compare", lines: [], code: "" };
  const lines = news.slice(0, MOST_SHOWN).map((one) => `- [${code(one.title)}](${issueAddress(one.fp)}) ${one.back ? "came back" : `is new, ${count(one.n, "time")}`}`);
  return { state: "fine", title: `${name} made nothing worse`, lines, code: "" };
}

/** On a public repository, anyone reads it: what broke, how often and where stays in Vigie. */
export const forPublic = ({ state, title }: Verdict): Verdict => ({ state, title, lines: [], code: "" });

const others = (numbers: readonly number[]) => (numbers.length ? `Released with ${numbers.slice(0, 10).map((number) => `#${number}`).join(", ")}${numbers.length > 10 ? ` and ${numbers.length - 10} more` : ""}.` : "");

export function textOf(verdict: Verdict, version: string, together: readonly number[]) {
  return [verdict.lines.join("\n"), verdict.code, [others(together), `[Open the release in Vigie](${releaseAddress(version)})`].filter(Boolean).join(" ")].filter(Boolean).join("\n\n");
}

/** The release of one service among several says which: each then has its own line on the pull request. */
export const checkName = (services: readonly string[], everyone: readonly string[]) => (everyone.every((service) => services.includes(service)) ? "Vigie" : `Vigie: ${services.slice(0, 3).join(", ")}${services.length > 3 ? ` and ${services.length - 3} more` : ""}`);

export const waitingCheck = (name: string, version: string, together: readonly number[]): Check => ({
  name,
  status: "in_progress",
  title: `${shortRelease(version)} is out: an hour to compare`,
  summary: textOf({ state: "unknown", title: "", lines: ["Vigie compares what runs now with the hour before the release."], code: "" }, version, together),
  address: releaseAddress(version),
});
export const saidCheck = (name: string, verdict: Verdict, version: string, together: readonly number[], blocks: boolean): Check => ({
  name,
  status: "completed",
  conclusion: verdict.state === "worse" ? (blocks ? "failure" : "neutral") : verdict.state === "fine" ? "success" : "neutral",
  title: verdict.title,
  summary: textOf(verdict, version, together),
  address: releaseAddress(version),
});

type Fix = { issue: string; title: string; state: "holds" | "came back"; says: string };
/** "The fix holds: `Stock goes below zero`. 0 errors in 9,140 runs since b30f51." */
export const fixText = ({ issue, title, state, says }: Fix, isPublic: boolean) => {
  const lead = state === "holds" ? "The fix holds" : "Not fixed yet";
  return isPublic ? `**${lead}.** [Open the issue in Vigie](${issueAddress(issue)})` : `**${lead}:** [${code(title)}](${issueAddress(issue)}). ${says}.`;
};

/** The one comment of a pull request: what its release broke, then how its fixes go. Empty when there is nothing to say. */
export const commentOf = (parts: readonly string[]) => {
  const said = parts.filter(Boolean);
  return said.length ? [MARK, ...said].join("\n\n") : "";
};
export const worseText = (verdict: Verdict, version: string, together: readonly number[]) => `**${verdict.title}**\n\n${textOf(verdict, version, together)}`;

const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FIXES = new RegExp(`\\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?):?\\s+(?:\\[[^\\]\\n]{0,300}\\]\\()?<?${escaped}/issues/([\\w-]{1,100})`, "gi");
/** The issues a pull request says it fixes, by their address: "Fixes https://vigie.example/issues/3f2a". */
export const fixedIn = ({ title, body }: { title: string; body: string | null }) => [...new Set([...`${title}\n${body ?? ""}`.slice(0, 100_000).matchAll(FIXES)].map(([, issue]) => issue!))].slice(0, 20);
