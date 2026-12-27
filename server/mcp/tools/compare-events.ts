import { shareText, traitText, type Trait } from "../../answers/compare-events.ts";
import { type EventCompare, eventCompare } from "../../api/events.ts";
import { type Filter } from "../../api/logs.ts";
import { filled } from "../envelope.ts";
import { refuse } from "../refuse.ts";
import { checkFields, HOW, searchOf, scopeIn, spoken, wrongValue } from "../search.ts";
import { type Call, type Result } from "../tool.ts";

const START = "events:";
export const asksEvents = (text: string | undefined) => text?.trimStart().startsWith(START) ?? false;

/** `events:kind=ssr.render firstByte>300`, as filters: each word must be somewhere in what the event says. */
async function askedOf(text: string, narrowed: string, call: Call) {
  const search = searchOf(`${text.trimStart().slice(START.length)} ${narrowed}`);
  await checkFields(search, call);
  const filters: Filter[] = [...search.filters, ...search.words.map((word): Filter => ({ field: "message", op: "contains", values: [word] }))];
  return { search, filters, says: spoken(search) };
}

/** What sets some events apart, the same answer as the page Compare: every share is counted on all of them. */
export async function compareSomeEvents(a: string, b: string | undefined, narrowed: string, call: Call): Promise<Result> {
  if (!asksEvents(a) || (b !== undefined && !asksEvents(b))) refuse("Events are compared with events.", `Start both with ${START}, or leave b out to compare a with the rest of its kind. ${HOW}`);
  const [mine, theirs] = await Promise.all([askedOf(a, narrowed, call), b === undefined ? undefined : askedOf(b, narrowed, call)]);
  if (!mine.filters.length) refuse("Say which events to compare.", `a: "${START}kind=ssr.render firstByte>300". ${HOW}`);
  const isKind = ({ field, op }: Filter) => op === "is" && ["kind", "operation", "service", "task.kind"].includes(field);
  if (!theirs && mine.filters.every(isKind)) refuse("a names a whole kind, so there is no rest to compare it with.", 'Add what sets them apart: "level=error", "durationMs>300", "engine=new". Or give b.');
  const found = await eventCompare({ ...scopeIn(call), filters: mine.filters, against: theirs && { filters: theirs.filters } });
  const understood = `${mine.says || "every event"}, against ${theirs ? theirs.says || "every event" : "the others of the same kind"}`;
  if (!found.inside) return { data: [], understood, nothing: { because: "none", says: (await wrongValue(mine.search, call)) ?? "No event matches a in this period." } };
  return { understood, data: told(found, call.limit), notes: found.split.length ? ["always: never the same on both sides. That is often what was asked under another name."] : [] };
}

const amount = (value: number) => Math.round(value * 100) / 100;
function told({ says, rows, split, inside, others, main, repeat, same, fields }: EventCompare, limit: number) {
  const row = ({ search, has, without, inside, others, middle, usual, with: also, follow }: EventCompare["rows"][number]) =>
    filled({ has: search, a: shareText(inside), b: shareText(others), events: has, without: without || undefined, usual: usual ?? undefined, half: middle ? { a: amount(middle[0]), b: amount(middle[1]) } : undefined, alwaysWith: also.map((one: Trait) => traitText(one)).slice(0, 8), dueToIt: follow.slice(0, 8) });
  return filled({
    says: says.says, sure: says.sure, proof: says.proof,
    events: { a: inside, b: others },
    main: main ? { field: main.field, a: { half: amount(main.inside.half), oneInTwentyOver: amount(main.inside.most) }, b: { half: amount(main.others.half), oneInTwentyOver: amount(main.others.most) } } : undefined,
    differences: rows.slice(0, limit).map(row),
    always: split.slice(0, limit).map(row),
    movesWithIt: repeat.slice(0, 12),
    fields: { all: fields, same },
  });
}
