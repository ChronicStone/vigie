import { allow, visit } from "../access/door.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { query } from "../lib/clickhouse.ts";
import { maskingOf, preview, type RedactionRules, redactionCounts, RULES } from "../lib/redact.ts";
import { problemsOf } from "../lib/redaction-check.ts";
import { audit } from "../state/audit.ts";
import { folderRules, maskingFor, MaskingUnknown, rulesOf, saveRules, together } from "../state/redaction.ts";
import { type Actor, HttpError } from "./http.ts";
import { projectHere } from "./place.ts";

/** What this project never stores. The page, the agents and the SDK all read it here. */
const here = () => projectHere() ?? DEFAULT_PROJECT;
const SHOWN = 20;
/** Read to say how often a rule would act. The newest ones. */
const READ = 500;

/** Rules that cannot be read say so, and saving new ones is the way out. */
function whatIsSaved(project: string): { rules: RedactionRules; code: RedactionRules; broken: string | null } {
  try {
    maskingFor(project);
    return { rules: rulesOf(project, "settings"), code: rulesOf(project, "code"), broken: null };
  } catch (error) {
    if (!(error instanceof MaskingUnknown)) throw error;
    return { rules: {}, code: {}, broken: error.message };
  }
}

export function redaction() {
  const { rules, code, broken } = whatIsSaved(here());
  return {
    always: RULES.map(({ id, title, detail }) => ({ id, title, detail, count: redactionCounts[id] ?? 0 })),
    /** Written in Settings, and changed there. */
    rules,
    /** Written in the app's own code, with `project({ redact })`. */
    code,
    files: { names: folderRules().names.map(({ name, mask }) => ({ name: String(name), mask })), paths: folderRules().paths },
    /** By `attribute:…`, `path:…` and `pattern:…`, since Vigie started. */
    counts: Object.fromEntries(Object.entries(redactionCounts).filter(([id]) => id.includes(":"))),
    /** Why nothing is accepted at the moment. */
    broken,
  };
}

type Row = { id: string; t: number; service: string; text: string; attributes: Record<string, string> };

/** The newest events with these rules in place of the saved ones: the ones they change first, then the others. */
export async function redactionPreview(input: { env: string; rules: RedactionRules }) {
  const problems = problemsOf(input.rules);
  const bad = new Set(problems.map(({ rule }) => rule));
  const usable: RedactionRules = bad.has("")
    ? {}
    : { attributes: input.rules.attributes?.filter((name) => !bad.has(name)), paths: input.rules.paths?.filter((path) => !bad.has(path)), patterns: input.rules.patterns?.filter(({ source }) => !bad.has(source)) };
  const project = here();
  const rows = await query<Row>(
    `SELECT EventId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, ServiceName AS service, Body AS text, LogAttributes AS attributes FROM logs WHERE Environment = {env:String} AND Timestamp > now() - INTERVAL 7 DAY ORDER BY Timestamp DESC LIMIT ${READ}`,
    { params: { env: input.env } },
  );
  const { code } = whatIsSaved(project);
  const changes = preview(rows, maskingOf(together(code, usable), folderRules()), whatIsUsed(project));
  const events = rows.map(({ id, t, service, text }, i) => ({ id, t, service, text: changes[i]!.find(({ field }) => field === "message")?.after ?? text, changes: changes[i]! }));
  const changed = events.filter((event) => event.changes.length);
  const acted = new Map<string, number>();
  for (const event of changed) for (const rule of new Set(event.changes.flatMap(({ rules }) => rules))) acted.set(rule, (acted.get(rule) ?? 0) + 1);
  return { problems, read: rows.length, changed: changed.length, byRule: Object.fromEntries(acted), events: [...changed, ...events.filter((event) => !event.changes.length)].slice(0, SHOWN) };
}
export type RedactionPreview = Awaited<ReturnType<typeof redactionPreview>>;

function whatIsUsed(project: string) {
  try {
    return maskingFor(project);
  } catch {
    return maskingOf();
  }
}

/** Only what arrives from now on is masked. What is stored already stays as it is. */
export function saveRedaction(rules: RedactionRules, actor: Actor) {
  const project = visit(actor.access, "project:manage", projectHere());
  allow(actor.access, "project:manage", { project });
  const problems = problemsOf(rules);
  if (problems.length) throw new HttpError(400, problems.map(({ rule, says }) => (rule ? `${rule}: ${says}` : says)).join(" "));
  const before = whatIsSaved(project).rules;
  saveRules(project, "settings", rules);
  audit(actor, "Changed the masking rules", { permission: "project:manage", at: { project }, changes: { rules: { before: JSON.stringify(before), after: JSON.stringify(rules) } } });
  return redaction();
}
