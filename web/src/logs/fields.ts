import type { LogListRow } from "@server/api/logs.ts";
import type { FieldGroup, RecordedValue, WrittenAs } from "../kit/index.ts";
import * as say from "@web/lib/say.ts";
import { lineOf } from "./lines.tsx";

/** What Vigie adds for itself. `vigie.why`: which field it took the reason from, that is said already. */
const OURS = /^vigie\./;
const STACK = /^(?:error|exception)\.stack(?:trace)?$/;
/** Where a field goes, by the first word of its name. What is not here is what the app says about its own work. */
const PLACES: readonly (readonly [group: string, names: RegExp])[] = [
  ["Error", /^(?:error|exception)\.|^(?:why|fix)$/],
  ["Job", /^(?:task|taskOutcome|job|queue|worker)\.|^workerId$/],
  ["Request", /^(?:http|url|route|request|response|apiKey)\.|^(?:method|path|route|status|requestId|url)$/],
  ["Customer", /^(?:user|workspace|account|customer|organi[sz]ation|tenant|team)\.|^(?:userId|accountId|customerId)$/],
  ["Database", /^(?:db|sql|postgres|postgresql|mysql)\./],
  ["Visitor", /^(?:page|userAgent|user_agent|client|browser|device|geo|visit|network)\./],
  ["App", /^(?:service|host|process|telemetry|deployment|runtime|os|container|k8s|cloud|trace|span|server|code|logger)(?:\.|$)|^(?:version|pid|traceId|spanId)$/],
];
/** Why comes first, and last what is much the same on every line. */
const rankOf = ([name]: RecordedValue) => (/^(?:reason|error\.(?:name|type)|exception\.type)$/.test(name) ? 0 : /^error\.code$/.test(name) ? 1 : /^(?:action|outcome|durationMs|duration|kind)$/.test(name) ? 3 : 2);
/** What says how it went, whatever it was: it stands with the job or the request. */
const COMMON = /^(?:reason|operation|action|outcome|durationMs|duration|kind)$/;
/** What the app says in one word each. */
const OWN = "Details";
const TITLES = new Map(Object.entries({ ai: "AI", gen_ai: "AI" }));
const titled = (word: string) => TITLES.get(word) ?? `${word.charAt(0).toUpperCase()}${word.slice(1).replace(/(?<=[a-z])(?=[A-Z])|[_-]/g, " ").toLowerCase()}`;

/** What the message of an error says, or else its line. */
export const thrownOf = (row: Pick<LogListRow, "body" | "status" | "duration">, attrs: Readonly<Record<string, string>>) => attrs["error.message"] || attrs["exception.message"] || lineOf(row);

/** All that was recorded with a line, by the first word of its name: the error, what the app says of its own work, the request, who it was for, its database, the visitor and the machine. */
export function groupsOf(row: Pick<LogListRow, "body" | "kind" | "service">, attrs: Readonly<Record<string, string>>, also: Readonly<Record<string, string>>, /** Fields that are said above them. */ said: ReadonlySet<string> = new Set()): FieldGroup[] {
  const main = row.kind === "request" ? "Request" : row.kind === "task" ? "Job" : OWN;
  const fields: RecordedValue[] = Object.entries({ ...attrs, service: row.service, ...also }).filter(([name, value]) => value && !said.has(name) && !OURS.test(name) && !STACK.test(name) && !(name === "why" && attrs["vigie.why"]));
  const placeOf = (name: string) => (COMMON.test(name) ? main : (PLACES.find(([, names]) => names.test(name))?.[0] ?? (name.includes(".") ? titled(name.split(".", 1)[0]!) : OWN)));
  const by = Map.groupBy(fields, ([name]) => placeOf(name));
  const known = new Set([OWN, ...PLACES.map(([group]) => group)]);
  // A family of one is no group: a title for each line would say everything twice.
  const [families, alone] = [[...by].filter(([name, its]) => !known.has(name) && its.length > 1), [...by].filter(([name, its]) => !known.has(name) && its.length === 1).flatMap(([, its]) => its)];
  const own = [...(by.get(OWN) ?? []), ...alone];
  const groups: (readonly [string, readonly RecordedValue[]])[] = [["Error", by.get("Error") ?? []], ["Job", by.get("Job") ?? []], ...families, [OWN, own], ...PLACES.slice(2).map(([name]) => [name, by.get(name) ?? []] as const)];
  return groups.filter(([, its]) => its.length > 0).map(([name, its]) => ({ name, of: its.toSorted((a, b) => rankOf(a) - rankOf(b)), ...underOf(name, its) }));
}
/** `payment.`, when all that is in a group begins with it. */
function underOf(name: string, its: readonly RecordedValue[]): { under?: string } {
  const [first = ""] = its[0] ?? [];
  const under = first.slice(0, first.indexOf(".") + 1);
  return under && name !== OWN && its.every(([field]) => field.startsWith(under)) ? { under } : {};
}
/** The one field that all of a group is under, when the app wrote it: `payment`. */
export function rootOf({ name, of }: FieldGroup, own: ReadonlySet<string>): string | undefined {
  if (name !== OWN && PLACES.some(([group]) => group === name)) return undefined;
  const roots = new Set(of.filter(([field]) => own.has(field)).map(([field]) => field.split(".", 1)[0]!));
  const [root] = roots;
  return roots.size === 1 && !COMMON.test(root!) ? root : undefined;
}
export const countOf = (groups: readonly FieldGroup[]) => groups.reduce((sum, { of }) => sum + of.length, 0);
/** What is open before anybody pressed: what is not as usual, the error, and what the log is about. That is what the app wrote a definition for, or else the first thing it says of its own work. The rest says what matters on one line. */
export function openFirst(groups: readonly FieldGroup[], about: readonly string[], written: Readonly<Record<string, WrittenAs>> = {}): ReadonlySet<string> {
  const isAbout = ({ of }: FieldGroup) => of.some(([name]) => about.some((field) => name === field || name.startsWith(`${field}.`)));
  const own = groups.filter(isAbout);
  // What changed is why somebody opened it.
  const first = groups.filter(({ name, of }) => name === "Unusual" || name === "Error" || of.some(([field]) => Object.hasOwn(written, field) && "before" in written[field]!));
  const said = own.length ? own : groups.filter(({ name }) => name !== "Unusual" && !PLACES.some(([group]) => group === name)).slice(0, 1);
  return new Set([...first, ...said, ...(first.length || said.length ? [] : groups.slice(0, 1))].map(({ name }) => name));
}

/** The fields that tell a group in one line, in the order they are read. */
const TELLING: ReadonlyMap<string, readonly RegExp[]> = new Map(Object.entries({
  Error: [/^error\.(?:name|type)$|^exception\.type$/, /^error\.code$/, /message$/],
  Job: [/^task\.kind$/, /^outcome$/, /^reason$/],
  Customer: [/name$/, /^user\.id$|^userId$/, /\.id$|Id$/],
  App: [/^service(?:\.name)?$/, /^(?:service\.)?version$/, /^host(?:\.name)?$/],
  Visitor: [/browser.*name$/, /os.*name$/, /country/],
}));
const FEW = 3;
/** A value that a line has room for: words, and not a payload. */
const isShort = ([, value]: RecordedValue) => value.length <= 60 && !/^[[{]/.test(value) && !value.includes("\n");
/** `76` says nothing alone: `76 ms`, `rows 3`. */
const BARE = /^(?:-?\d+(?:\.\d+)?|true|false)$/;
const bare = (field: string, value: string) => (/^duration(?:Ms)?$/.test(field) ? say.length(Number(value)) : `${field.slice(field.lastIndexOf(".") + 1)} ${value === "true" ? "yes" : value === "false" ? "no" : value}`);
/** What matters of a group, for when it is folded: `POST /v1/orders/7816/pay  402  76 ms`. */
export function sumOf({ name, of }: FieldGroup, { method, path, status, duration, who }: { method: string; path: string; status: number; duration: number; /** Its name, when it is more than its id. */ who?: string }, written: Readonly<Record<string, WrittenAs>> = {}): FieldGroup["sum"] {
  if (name === "Request" && (path || method)) return [...(method ? [{ name: "method", value: method }] : []), ...(path ? [{ name: "path", value: path }] : []), ...(status ? [{ name: "status", value: String(status) }] : []), ...(duration ? [{ name: "took", value: "", says: say.length(duration) }] : [])];
  if (name === "Customer" && who) return [{ name: "who", value: who, says: who }];
  const isOne = ([field]: RecordedValue) => !Object.hasOwn(written, field) || "says" in written[field]!;
  const all = of.filter((one) => isShort(one) && isOne(one));
  const told = (TELLING.get(name) ?? []).map((names) => all.find(([field]) => names.test(field))).filter((one) => one !== undefined);
  const its = (told.length ? [...new Set(told)] : all).slice(0, name === "Customer" ? 1 : FEW).map(([field, value]) => ({ name: field, value, ...(told.length === 0 && !Object.hasOwn(written, field) && BARE.test(value) && { says: bare(field, value) }) }));
  return its.length ? its : [{ name: "count", value: "", says: say.times(of.length, "field") }];
}
/** Those whose name or value has the words. */
export function found(groups: readonly FieldGroup[], words: string) {
  const word = words.trim().toLowerCase();
  return word ? groups.map((group) => ({ ...group, of: group.of.filter(([name, value]) => `${name} ${value}`.toLowerCase().includes(word)) })).filter(({ of }) => of.length) : groups;
}
