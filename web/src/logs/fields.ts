import type { LogListRow } from "@server/api/logs.ts";
import type { FieldGroup, RecordedValue } from "../kit/index.ts";
import { lineOf } from "./lines.tsx";

/** What Vigie adds for itself. `vigie.why`: which field it took the reason from, that is said already. */
const OURS = /^vigie\./;
const STACK = /^(?:error|exception)\.stack(?:trace)?$/;
/** Where a field goes, by the first word of its name. What is not here is what the app says about its own work. */
const PLACES: readonly (readonly [group: string, names: RegExp])[] = [
  ["Error", /^(?:error|exception)\.|^(?:why|fix)$/],
  ["Job", /^(?:task|taskOutcome|job|queue|worker)\.|^workerId$/],
  ["Customer", /^(?:user|workspace|account|customer|organi[sz]ation|tenant|team)\.|^(?:userId|accountId|customerId)$/],
  ["Database", /^(?:db|sql|postgres|postgresql|mysql)\./],
  ["Request", /^(?:http|url|route|request|response|apiKey)\.|^(?:method|path|route|status|requestId|url)$/],
  ["Visitor", /^(?:page|userAgent|user_agent|client|browser|device|geo|visit|network)\./],
  ["App", /^(?:service|host|process|telemetry|deployment|runtime|os|container|k8s|cloud|trace|span|server|code|logger)(?:\.|$)|^(?:version|pid|traceId|spanId)$/],
];
/** Why comes first, and last what is much the same on every line. */
const rankOf = ([name]: RecordedValue) => (/^(?:reason|error\.(?:name|type)|exception\.type)$/.test(name) ? 0 : /^error\.code$/.test(name) ? 1 : /^(?:action|outcome|durationMs|duration|kind)$/.test(name) ? 3 : 2);
const TECHNICAL = new Set(["Request", "Visitor", "App"]);
/** What says how it went, whatever it was: it stands with the job or the request. */
const COMMON = /^(?:reason|operation|action|outcome|durationMs|duration|kind)$/;
/** More fields than this, and those that only say how it ran are folded. */
export const MANY = 25;
/** What the app says in one word each. */
const OWN = "Details";
const TITLES = new Map(Object.entries({ ai: "AI", gen_ai: "AI" }));
const titled = (word: string) => TITLES.get(word) ?? `${word.charAt(0).toUpperCase()}${word.slice(1).replace(/(?<=[a-z])(?=[A-Z])|[_-]/g, " ").toLowerCase()}`;

/** What the message of an error says, or else its line. */
export const thrownOf = (row: Pick<LogListRow, "body" | "status" | "duration">, attrs: Readonly<Record<string, string>>) => attrs["error.message"] || attrs["exception.message"] || lineOf(row);

/** All that was recorded with a line, by the first word of its name: the error, what the app says of its own work, who it was for, its database, the request, who asked, and the machine. */
export function groupsOf(row: Pick<LogListRow, "body" | "kind" | "service">, attrs: Readonly<Record<string, string>>, also: Readonly<Record<string, string>>): FieldGroup[] {
  const main = row.kind === "request" ? "Request" : row.kind === "task" ? "Job" : OWN;
  const fields: RecordedValue[] = Object.entries({ ...attrs, service: row.service, ...also }).filter(([name, value]) => value && !OURS.test(name) && !STACK.test(name) && !(name === "why" && attrs["vigie.why"]));
  const placeOf = (name: string) => (COMMON.test(name) ? main : (PLACES.find(([, names]) => names.test(name))?.[0] ?? (name.includes(".") ? titled(name.split(".", 1)[0]!) : OWN)));
  const by = Map.groupBy(fields, ([name]) => placeOf(name));
  const known = new Set([OWN, ...PLACES.map(([group]) => group)]);
  // A family of one is no group: a title for each line would say everything twice.
  const [families, alone] = [[...by].filter(([name, its]) => !known.has(name) && its.length > 1), [...by].filter(([name, its]) => !known.has(name) && its.length === 1).flatMap(([, its]) => its)];
  const own = [...(by.get(OWN) ?? []), ...alone];
  const groups: (readonly [string, readonly RecordedValue[]])[] = [["Error", by.get("Error") ?? []], ["Job", by.get("Job") ?? []], ...families, [OWN, own], ...PLACES.slice(2).map(([name]) => [name, by.get(name) ?? []] as const)];
  return groups.filter(([, its]) => its.length > 0).map(([name, its]) => ({ name, of: its.toSorted((a, b) => rankOf(a) - rankOf(b)), isTechnical: TECHNICAL.has(name) }));
}
export const countOf = (groups: readonly FieldGroup[]) => groups.reduce((sum, { of }) => sum + of.length, 0);
/** What is shut before anybody pressed: what only says how it ran, when there is much to read, and never the first group. */
export const foldedFirst = (groups: readonly FieldGroup[]) => (countOf(groups) > MANY ? groups.slice(1).filter(({ isTechnical }) => isTechnical).map(({ name }) => name) : []);
/** Those whose name or value has the words. */
export function found(groups: readonly FieldGroup[], words: string) {
  const word = words.trim().toLowerCase();
  return word ? groups.map((group) => ({ ...group, of: group.of.filter(([name, value]) => `${name} ${value}`.toLowerCase().includes(word)) })).filter(({ of }) => of.length) : groups;
}
