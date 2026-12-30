import { type EventView, type LogRenderer, type Tone, type View } from "../../sdk/v1.ts";
import { camel, labelOf, member, object, Raw, type Stays, text, type Written } from "./as-code.ts";

/**
 * A `defineLogRenderer` of the first version, as `defineLogRenderer`. It is a function over a log, and can hold any code. So it is
 * run on a log that does not exist, where each value is known again wherever it comes out: under a label, in a phrase, as a
 * length of time. What comes out changed was worked out by it, and that is told and not guessed.
 */
export type OfRenderer = (Written & { /** What the old one did that the new one does not. */ lost: string[] }) | Stays | { id: string; needless: string };

type Change = { key: string; is: string | number | boolean | undefined };
type Part = string | { key: string };
type Read = { how: "text" | "number" | "flag" | "asked" };
type Shown = { label?: string; value: View; tone?: Tone };

// Of the private part of Unicode: no renderer writes them.
const [OPENS, CLOSES, ANY] = ["\uE001", "\uE002", "\uE003"];
/** No log has these figures. The second time they are far apart, so what is worked out from two of them comes out otherwise. */
const FIRST = [7_000_003, 8_100_019];
const APART: Readonly<Record<number, number>> = { 7_000_003: 1_013, 8_100_019: 2_345_677 };
const MOST_COLUMNS = 6;
const FOR_AGENTS = "An agent reads the title and the columns, and no words of their own (text).";

/** The log that does not exist. */
function pretended(from: number, { key: changed, is }: Partial<Change> = {}) {
  const reads = new Map<string, Read["how"]>();
  const figures = new Map<number, string>();
  const read = (key: string, how: Read["how"]) => { if ((how !== "asked" || !reads.has(key)) && reads.get(key) !== "number") reads.set(key, how); };
  const isChanged = (key: string) => changed !== undefined && (key === changed || (changed === ANY && key.includes(ANY)));
  const str = (key: string) => (read(key, "text"), isChanged(key) ? String(is ?? "") : `${OPENS}${key}${CLOSES}`);
  const num = (key: string) => {
    read(key, "number");
    if (isChanged(key)) return Number(is) || 0;
    const known = [...figures].find(([, one]) => one === key)?.[0] ?? from + figures.size * APART[from]!;
    figures.set(known, key);
    return known;
  };
  const e: EventView = {
    str, num,
    bool: (key) => (read(key, "flag"), isChanged(key) ? is === true : true),
    has: (key) => (read(key, "asked"), !(isChanged(key) && is === undefined)),
    // Which fields there are, only a real log knows.
    keys: (prefix = "") => [`${prefix}${ANY}`],
    attrs: new Proxy({}, { get: (_, key) => (typeof key === "string" ? str(key) : undefined), has: () => true }),
  };
  return { e, reads, figures };
}
type Pretended = ReturnType<typeof pretended>;

/** The words and the fields that a text was made of. Undefined: it holds a figure that no field has. */
function partsOf(said: string, { figures }: Pretended): Part[] | undefined {
  const parts: Part[] = [];
  let at = 0;
  for (const found of said.matchAll(/\uE001(.*?)\uE002|\d{7,}(?:\.\d+)?/g)) {
    const key = found[1] ?? figures.get(Number(found[0]));
    if (key === undefined) return undefined;
    if (found.index > at) parts.push(said.slice(at, found.index));
    parts.push({ key });
    at = found.index + found[0].length;
  }
  return at < said.length ? [...parts, said.slice(at)] : parts;
}
const refsOf = (parts: readonly Part[]) => parts.flatMap((part) => (typeof part === "string" ? [] : [part.key]));

/** One thing that was shown: what it says, and the unit it was shown in. */
function valueOf(value: View, log: Pretended): { parts?: Part[]; unit?: string } {
  if (typeof value === "number") return { parts: partsOf(String(value), log) };
  if (typeof value === "string") return { parts: partsOf(value, log) };
  if (!value) return {};
  switch (value.t) {
    case "text": case "badge": case "code": return { parts: partsOf(value.text, log) };
    case "link": return { parts: partsOf(value.text ?? value.id, log) };
    case "duration": return { parts: partsOf(String(value.ms), log), unit: "ms" };
    case "bytes": return { parts: partsOf(String(value.value), log), unit: "bytes" };
    case "status": return { parts: partsOf(String(value.code), log) };
    default: return {};
  }
}

/** Everything with a label, wherever it is, and what else was drawn. */
function walk(views: readonly View[], shown: Shown[] = [], others: Exclude<View, string | number | false | null | undefined>[] = []) {
  for (const view of views) {
    if (!view || typeof view !== "object") { if (view) shown.push({ value: view }); continue; }
    if (view.t === "section" || view.t === "stack" || view.t === "inline") walk(view.children, shown, others);
    else if (view.t === "nums") shown.push(...view.items);
    else if (view.t === "kv") { for (const row of view.rows) if (row.key?.includes(ANY)) others.push({ t: "kv", rows: [row] }); else shown.push(row); }
    else if (["text", "badge", "duration", "bytes", "status", "link"].includes(view.t)) shown.push({ value: view });
    else others.push(view);
  }
  return { shown, others };
}
const toneOf = ({ tone, value }: Shown) => tone ?? (value && typeof value === "object" && "tone" in value ? value.tone : undefined);
const isBad = (tone: Tone | undefined) => tone === "error" || tone === "warn";

/** Words that its code holds: one of them may be the value that it colours. */
const wordsIn = (run: (e: EventView) => unknown) => [...new Set([...String(run).matchAll(/(["'`])([^"'`\\\n]{1,60})\1|\b(\w{1,60})\s*:/g)].map(([, , quoted, name]) => quoted ?? name!))].slice(0, 80);

const quiet = <T>(run: () => T): T | undefined => {
  try { return run(); } catch { return undefined; }
};

/** One that parses a field gets the field: there is no JSON in a log that does not exist, and the rest of it can still be read. */
export function rendererAsCode(renderer: LogRenderer): OfRenderer {
  const { parse } = JSON;
  JSON.parse = (said: string, ...more: []) => (/^\uE001[^\uE001]*\uE002$/.test(said) ? said : parse(said, ...more));
  try { return asCode(renderer); } finally { JSON.parse = parse; }
}
function asCode({ id, match, when, render, row, text: asText }: LogRenderer): OfRenderer {
  const field = /^([\w$-]+(?:\.[\w$-]+)*)(?:\.\*?)?$/.exec(match)?.[1];
  if (!field) return { id, why: `"${match}" is for every name that begins so, and defineLogRenderer is for one field.` };
  const log = pretended(FIRST[0]!);
  const second = pretended(FIRST[1]!);
  let drawn: ReturnType<typeof walk>;
  let again: ReturnType<typeof walk>;
  let phrase: string | null | undefined;
  try {
    [drawn, again] = [walk(render(log.e)), walk(render(second.e))];
    phrase = row?.(log.e);
  } catch (error) {
    return { id, why: `It cannot be read without a real log: ${plain(error instanceof Error ? error.message.split("\n")[0]! : String(error))}` };
  }
  const lost: string[] = [];
  const units = new Map<string, string>();
  const bad = new Map<string, unknown>();

  // ── For which logs ──
  let name = field;
  if (when) {
    const asked = pretended(FIRST[0]!);
    const isDrawn = quiet(() => when(asked.e));
    const [only, ...others] = asked.reads.keys();
    const isPresence = isDrawn && only && !others.length && (only === field || only.startsWith(`${field}.`)) && !quiet(() => when(pretended(FIRST[0]!, { key: only, is: undefined }).e)) && wordsIn(when).every((word) => !quiet(() => when(pretended(FIRST[0]!, { key: only, is: word }).e)) || asked.reads.get(only) !== "text");
    if (isPresence) name = only;
    else lost.push(`It asked for more before it was drawn (when). This one is for every log that carries ${field}.`);
  }

  // ── The line ──
  let title: Part[] | undefined;
  if (row) {
    const parts = phrase ? partsOf(phrase, log) : undefined;
    const others = quiet(() => partsOf(row(second.e) ?? "", second));
    const refs = parts ? refsOf(parts) : [];
    const asked = pretended(FIRST[0]!);
    quiet(() => row(asked.e));
    // Said of a log that has the field, and not when it is 0 or false: a condition, and a title has none.
    const isAlways = [...asked.reads].every(([key, how]) => {
      const said = (is: Change["is"]) => Boolean(quiet(() => row(pretended(FIRST[0]!, { key, is }).e)));
      return (how === "number" ? said(0) : how === "flag" ? said(false) : true) && (refs.includes(key) || said(undefined));
    });
    if (!parts || JSON.stringify(parts) !== JSON.stringify(others)) lost.push(phrase ? "What it said beside a line (row) was worked out from its fields." : "What it said beside a line (row) depends on more than its fields.");
    else if (!isAlways) lost.push(`It said ${JSON.stringify(parts.map((part) => (typeof part === "string" ? part : "…")).join(""))} beside some lines only (row). A title is for all of them.`);
    else if (refs.length) title = parts;
  }
  const inTitle = new Set(title && refsOf(title));
  if (asText && !title) lost.push(FOR_AGENTS);

  // ── What is on top of its page ──
  const columns = new Map<string, Part[]>();
  for (const [at, one] of drawn.shown.entries()) {
    const { parts, unit } = valueOf(one.value, log);
    const twin = again.shown[at];
    const same = parts?.length && JSON.stringify(parts) === JSON.stringify(twin && valueOf(twin.value, second).parts);
    const refs = same ? refsOf(parts) : [];
    if (!same || !refs.length) {
      if (one.label !== undefined || (parts && !same) || (one.value && !parts)) lost.push(`${JSON.stringify(plain(one.label ?? "A value"))} was worked out from its fields, so it has no column.`);
      continue;
    }
    // A label with a figure in it changes with each log.
    const label = one.label !== undefined && one.label === twin?.label && !one.label.includes(OPENS!) ? one.label.charAt(0).toUpperCase() + one.label.slice(1) : labelOf(refs[0]!.split(".").at(-1)!);
    if (columns.size < MOST_COLUMNS && !columns.has(label) && !refs.every((key) => inTitle.has(key))) columns.set(label, parts);
    if (parts.length === 1 && unit) units.set(refs[0]!, unit);
    if (parts.length === 1 && !bad.has(refs[0]!)) {
      const found = badOf(refs[0]!, log.reads.get(refs[0]!), (change) => isBad(quiet(() => toneOf(walk(render(pretended(FIRST[0]!, change).e)).shown[at] ?? { value: null }))), wordsIn(render));
      if (found !== undefined) bad.set(refs[0]!, found);
    }
  }
  for (const view of drawn.others) {
    if (view.t === "kv") {
      const coloured = wordsIn(render).filter((word) => walk(render(pretended(FIRST[0]!, { key: ANY!, is: word }).e)).others.some((one) => one.t === "kv" && isBad(one.rows[0]!.tone)));
      if (coloured.length) lost.push(`It coloured ${coloured.map((word) => JSON.stringify(word)).join(", ")} wherever they were. Say it of their field: { bad: ${text(coloured)} }.`);
    } else lost.push(`It drew ${BLOCKS[view.t] ?? "a block"} of its own. The values are under Fields, and component() draws anything.`);
  }

  if (!title && !columns.size) {
    const isPlain = drawn.others.every(({ t }) => t === "kv") && !lost.some((one) => one !== FOR_AGENTS);
    return isPlain ? { id, needless: "It listed its fields, and a log lists them by itself." } : { id, why: lost.join(" ") };
  }

  // ── The code ──
  const used = [...new Set([...(title ? refsOf(title) : []), ...[...columns.values()].flatMap(refsOf)])];
  const uses = new Set<string>();
  const lookOf = (key: string) => {
    const unit = units.get(key) ?? (log.reads.get(key) === "flag" && !bad.has(key) ? "flag" : undefined);
    if (unit) uses.add(unit);
    const news = bad.has(key) ? `bad: ${text(bad.get(key))}` : undefined;
    return unit && news ? new Raw(`{ as: ${unit}(), ${news} }`) : unit ? new Raw(`${unit}()`) : news && new Raw(`{ ${news} }`);
  };
  const shape: Record<string, unknown> = {};
  for (const key of used) {
    const look = lookOf(key);
    if (!look) continue;
    const path = key.split(".");
    let into = shape;
    for (const part of path.slice(0, -1)) into = (into[part] = into[part] && !(into[part] instanceof Raw) ? into[part] : {}) as Record<string, unknown>;
    into[path.at(-1)!] = look;
  }
  const given = (keys: readonly string[]) => {
    const tops = [...new Set(keys.map((key) => key.split(".")[0]!))];
    return `({ ${tops.map((top) => (camel(top) === top ? top : `${/^[A-Za-z_]\w*$/.test(top) ? top : text(top)}: ${camel(top)}`)).join(", ")} })`;
  };
  const ref = (key: string) => { const [top, ...path] = key.split("."); return `${camel(top!)}${path.map(member).join("")}`; };
  // The unit is said by the field now, and the old words said it too.
  const literal = (part: string, before: Part | undefined) => (typeof before === "object" && units.get(before.key) === "ms" ? part.replace(/^\s?ms\b/, "") : part).replace(/[`\\]|\$\{/g, "\\$&");
  const words = (parts: readonly Part[]) => (parts.length === 1 && typeof parts[0] === "object" ? ref(parts[0].key) : `\`${parts.map((part, i) => (typeof part === "string" ? literal(part, parts[i - 1]) : `\${${ref(part.key)}}`)).join("")}\``);
  const lines = [
    title && `  title: ${given(refsOf(title))} => ${words(title)},`,
    columns.size && `  columns: ${given([...columns.values()].flatMap(refsOf))} => (${object(Object.fromEntries([...columns].map(([label, parts]) => [label, new Raw(words(parts))])), "  ")}),`,
    Object.keys(shape).length && `  fields: ${object(shape, "  ")},`,
  ].filter(Boolean);
  const notes = lost.filter((one) => one !== FOR_AGENTS).map((one) => `// ${plain(one).replace(/[\n\r\u2028\u2029]+/g, " ")}\n`).join("");
  return { id: name, uses: [...uses], lost, code: `${notes}defineLogRenderer(${text(name)}, {\n${lines.join("\n")}\n});` };
}
const BLOCKS: Readonly<Record<string, string>> = { table: "a table", sql: "SQL", code: "code", json: "JSON", callout: "a note", meter: "a bar" };
/** For a person: the name of a field where the log that does not exist had its value. */
const plain = (said: string) => said.replace(/\uE001(.*?)\uE002/g, "$1").replace(/\d{7,}(?:\.\d+)?/g, "…");

/** Which values it coloured as bad news, found by asking it. */
function badOf(key: string, how: Read["how"] | undefined, isBadWith: (change: Change) => boolean, words: readonly string[]): unknown {
  const at = (is: Change["is"]) => isBadWith({ key, is });
  if (how === "flag") return at(true) !== at(false) ? at(true) : undefined;
  if (how === "text") {
    // One that is bad whatever it says is a colour, and no news.
    if (at("\uE004")) return undefined;
    const found = words.filter((word) => at(word));
    return found.length ? found : undefined;
  }
  if (how !== "number") return undefined;
  let [low, high] = [0, 2 ** 30];
  const [first, last] = [at(low), at(high)];
  if (first === last) return undefined;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (at(middle) === first) low = middle;
    else high = middle;
  }
  return last ? { above: low } : { below: high };
}
