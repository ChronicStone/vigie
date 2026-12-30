/**
 * What a logger has printed of a line, and nothing that it keeps to itself. An app takes a card number out in the format of its
 * logger, in that of one place that it prints to, or in the text alone: the fields that it gave still hold it then. So a field
 * leaves when every place printed it, with the same value: in its JSON, or in a text that has its name and its value side by
 * side, as `order=7` or `order: 7`. Anything else is only in the words of the line, as they were printed.
 */
type Fields = Record<string, unknown>;
/** Of one place that printed it. */
export type Printed = {
  /** The line, as JSON. */
  text: string;
  /** For people: what is not in here was not printed. */
  shown?: string;
};

export const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const COLORS = new RegExp(`${String.fromCharCode(27)}\\[[\\d;]*m`, "g");
export const plain = (text: string) => (text.includes("\u001b") ? text.replace(COLORS, "") : text);
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const LONGEST = 1_000_000;

/** What both hold, with the same value. */
function common(one: unknown, other: unknown): unknown {
  if (one === other) return one;
  if (!isFields(one) || !isFields(other)) return Array.isArray(one) && JSON.stringify(one) === JSON.stringify(other) ? one : undefined;
  const kept: Fields = {};
  for (const [key, value] of Object.entries(one)) {
    const same = Object.hasOwn(other, key) ? common(value, other[key]) : undefined;
    if (same !== undefined) kept[key] = same;
  }
  return kept;
}
/** Of two texts that do not say the same, where they do. */
function commonText(one: string, other: string): string {
  if (one === other) return one;
  const most = Math.min(one.length, other.length);
  let [start, end] = [0, 0];
  while (start < most && one.charCodeAt(start) === other.charCodeAt(start)) start++;
  while (end < most - start && one.charCodeAt(one.length - 1 - end) === other.charCodeAt(other.length - 1 - end)) end++;
  return `${one.slice(0, start)}…${end ? one.slice(-end) : ""}`;
}

const IN_A_WORD = /[\p{L}\p{N}_]/u;
/** A name and its value, side by side. The same value under another name says nothing of this one. */
function isShown(print: string, key: string, value: unknown): boolean {
  const said = String(value);
  const ways = typeof value === "string" ? [said, JSON.stringify(said).slice(1, -1)] : [said];
  for (let at = print.indexOf(key); at >= 0; at = print.indexOf(key, at + key.length)) {
    // Most of them are no name of a field.
    if (!/["'\s:=]/.test(print[at + key.length] ?? "") || IN_A_WORD.test(print[at - 1] ?? " ")) continue;
    const [between] = /^["']?\s{0,3}[:=]\s{0,3}["'`]?/.exec(print.slice(at + key.length, at + key.length + 9)) ?? [];
    const from = at + key.length + (between?.length ?? 0);
    if (between && ways.some((way) => print.startsWith(way, from) && !/^(?:[\p{L}\p{N}_]|[.,]\d)/u.test(print.slice(from + way.length, from + way.length + 2)))) return true;
  }
  return false;
}
const bare = (text: string) => text.replace(/["'\s]/g, "");
function shownOf(print: string, value: unknown, key: string): unknown {
  if (!key) return undefined;
  if (Array.isArray(value)) return bare(print).includes(`${bare(key)}:${bare(JSON.stringify(value))}`) ? value : undefined;
  if (!isFields(value)) return isShown(print, key, value) ? value : undefined;
  const kept = shownIn(print, value);
  return Object.keys(kept).length ? kept : undefined;
}
function shownIn(print: string, fields: Fields): Fields {
  const kept: Fields = {};
  for (const [key, value] of Object.entries(fields)) {
    const one = key === "stack" && typeof value === "string" ? stackShown(print, value) : shownOf(print, value, key);
    if (one !== undefined) kept[key] = one;
  }
  // The name and the words of an error are how its stack starts.
  return typeof kept.stack === "string" ? { ...headOf(kept.stack), ...kept } : kept;
}

/** Where the frames of a stack start. */
function framesAt(stack: string): number {
  for (let at = stack.indexOf("\n"); at >= 0; at = stack.indexOf("\n", at + 1)) if (/^\s{1,20}at \S/.test(stack.slice(at + 1, at + 25))) return at;
  return stack.length;
}
/** The name and the words that a stack starts with. */
export function headOf(stack: string): { type?: string; message?: string } {
  const head = stack.slice(0, framesAt(stack));
  const [type] = /^[\w$.]{1,200}(?=: |\n|$)/.exec(head) ?? [];
  const message = type && head.slice(type.length + 2);
  return { ...(type && { type }), ...(message && { message }) };
}
/** Its words where they were printed, and the frames that were. */
function stackShown(print: string, stack: string): string | undefined {
  const at = framesAt(stack);
  const isSaid = print.includes(stack.slice(0, at).trim());
  const frames = stack.slice(at + 1).split("\n").filter((line) => line.trim() && print.includes(line.trim()));
  if (!isSaid && !frames.length) return undefined;
  const { type } = headOf(stack);
  return [isSaid ? stack.slice(0, at) : type && print.includes(type) ? type : "Error", ...frames].join("\n");
}

type Read = { fields: Fields; said?: string; /** The text of it, where it is no JSON. */ print?: string };
function readOne({ text, shown }: Printed, messageKey: string): Read | undefined {
  if (text.length > LONGEST) return undefined;
  const all = parsed(text);
  const { [messageKey]: said, ...fields } = isFields(all) ? all : {};
  // In a form of its own: what it says is known, and its fields are not.
  const print = shown === undefined ? (all === undefined ? text : undefined) : shown;
  return { fields, ...(print !== undefined && { print: plain(print).slice(0, LONGEST).trim() }), ...(said !== undefined && said !== null && { said: plain(typeof said === "string" ? said : JSON.stringify(said)) }) };
}

/** Of the usual line, that one place printed as JSON: all its fields, the one of its message among them, with nothing copied. Undefined: read it with the others. */
export function readAlone(places: readonly Printed[]): Fields | undefined {
  const { text, shown } = places[0]!;
  if (places.length > 1 || shown !== undefined || text.length > LONGEST) return undefined;
  const all = parsed(text);
  return isFields(all) ? all : undefined;
}
/** What leaves of it. Undefined: it is too long to be read. */
export function readPrinted(places: readonly Printed[], messageKey: string): { fields: Fields; message?: string } | undefined {
  const all = places.map((one) => readOne(one, messageKey));
  if (all.includes(undefined)) return undefined;
  const read = all as Read[];
  const fields = read.map((one) => one.fields).reduce((one, other) => common(one, other) as Fields);
  const said = [...new Set(read.flatMap((one) => one.said ?? []))];
  const prints = read.flatMap((one) => one.print ?? []);
  let message = said.length ? said.reduce(commonText) : undefined;
  const isTakenOut = message !== undefined && prints.some((print) => !print.includes(message!.trim()));
  // Each text has it in its own words. Where one place also prints it whole, nothing says which of the two is for everybody.
  if (said.length < 2 && (isTakenOut || message === undefined)) message = prints.length === read.length ? [...new Set(prints)].reduce(commonText) : isTakenOut ? undefined : message;
  // Each place that printed a text says less than its fields do.
  return { fields: prints.reduce((kept, print) => shownIn(print, kept), fields), message };
}
