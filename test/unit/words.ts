import { join } from "node:path";
import { parse } from "@babel/parser";

/**
 * One word for each thing, in every place a person or an agent reads. On the left what we stopped saying, on the right what we say.
 * Three words of the same table are not here, since they have another life: a line of a log, a check of GitHub, a message in a chat.
 */
const gone = ([words, said]: string[]) => [new RegExp(`(?<![\\w./:$@-])(?:${words})(?![\\w/:$@(-]|\\.\\w)`, "i"), said!] as const;
export const GONE: readonly (readonly [RegExp, string])[] = [
  ["process(?:es)?|funnels?", "Flow"],
  ["problems?", "Issue"],
  ["monitors?|rules?|objectives?|probes?|SLOs?|uptime checks?", "Alert"],
  ["goals?|thresholds?", "Limit"],
  ["tasks?", "Job, or run"],
  ["attempts?", "Try"],
  ["stages?|spans?", "Step"],
  ["signals?", "Metric"],
  ["wide[- ]events?", "Event"],
  ["routing", "Trigger"],
  ["restore points?", "Version"],
  ["agent runs?|runs? of (?:an|the|its|this) agents?", "Session"],
  // Beside a dot, a slash or a colon it is a name of code: process.env, task.id, /rules.
].map(gone);
/** A sentence may say these three. A label, a title or an empty state that does had no better word yet. */
export const GONE_ON_SCREEN = [["things?", "Entity, or its own name"], ["measures?", "Metric"], ["history", "Version"]].map(gone);

export type Said = { file: string; line: number; text: string };
type Node = { type: string; loc: { start: { line: number } }; [part: string]: unknown };

/** What a piece of the kit shows as it is given, even one small word. */
const SHOWN = new Set(["label", "title", "header", "note", "aside", "one", "many", "noun", "placeholder", "hint", "empty", "says", "meta", "side"]);
/** What is counted is said: times(n, "job"). */
const COUNTS = new Set(["times"]);
const isSentence = (text: string) => /\s\S|\S\s/.test(text) || /^[A-Z]/.test(text);

/** SQL, whole or in parts, a path, a list of class names: read by a machine. */
const FOR_A_MACHINE = /\b(?:SELECT|FROM|WHERE|CREATE TABLE|ALTER TABLE|INSERT|GROUP BY|ORDER BY|DESC|PREWHERE|AND|AS|IN|countIf|toDateTime|LogAttributes)\b|\b\w+(?:If|Array\w*|Map)?\((?=[^)]*(?:=|->))|:String\}|(?:=|!=) '/;

/** Every string of a file that somebody may read: the text between tags, and what is written between quotes but for names of code, keys, types and imports. `comments`: those an editor shows to whoever uses the code. */
export function said(file: string, source: string, comments = false): Said[] {
  const found: Said[] = [];
  const see = (node: Node, text: string) => { if (text.trim()) found.push({ file, line: node.loc.start.line, text: text.trim() }); };
  const walk = (node: Node, up: Node | null, as: string): void => {
    if (/^(Import|ExportAll)Declaration$/.test(node.type) || (node.type.startsWith("TS") && !/^TS(As|NonNull|Satisfies)Expression$/.test(node.type))) return;
    if (node.type === "JSXText") see(node, node.value as string);
    if (node.type === "TemplateElement") { const { cooked } = node.value as { cooked: string }; if (isSentence(cooked)) see(node, cooked); }
    if (node.type === "StringLiteral" && as !== "key" && up?.type !== "BinaryExpression" && up?.type !== "SwitchCase") {
      const name = up?.type === "JSXAttribute" ? (up.name as Node).name : up?.type === "ObjectProperty" ? ((up.key as Node).name ?? (up.key as Node).value) : undefined;
      if (isSentence(node.value as string) || SHOWN.has(name as string) || (up?.type === "CallExpression" && COUNTS.has((up.callee as Node).name as string))) see(node, node.value as string);
    }
    for (const [part, value] of Object.entries(node)) {
      if (part === "loc" || part === "typeAnnotation" || part === "typeParameters" || !value || typeof value !== "object") continue;
      for (const each of Array.isArray(value) ? value : [value]) if (each && typeof (each as Node).type === "string") walk(each as Node, node, part);
    }
  };
  const { program, comments: written } = parse(source, { sourceType: "module", plugins: ["typescript", "jsx", "decorators-legacy"] });
  walk(program as unknown as Node, null, "");
  if (comments) for (const one of written ?? []) if (one.type === "CommentBlock" && one.value.startsWith("*")) see(one as unknown as Node, one.value.replace(/^\s*\*/gm, " ").replace(/\s+/g, " "));
  return found.filter(({ text }) => !FOR_A_MACHINE.test(text));
}

export const ROOT = join(import.meta.dir, "../..");
/** Read once each, whatever is asked of them. */
export async function saidIn(glob: string, without: RegExp = /routeTree/, comments = false): Promise<Said[]> {
  const files = [...new Bun.Glob(glob).scanSync(ROOT)].filter((file) => !/node_modules|\/dist\/|\.gen\./.test(file) && !without.test(file)).toSorted();
  return (await Promise.all(files.map(async (file) => said(file, await Bun.file(join(ROOT, file)).text(), comments)))).flat();
}

/** Words that stay in the files of `in`, and why. They are taken out of a text before it is read. */
export type Kept = { words: RegExp; in: RegExp; why: string };
export const without = (text: string, file: string, kept: readonly Kept[], used?: Set<Kept>) => kept.reduce((rest, one) => {
  const next = one.in.test(file) ? rest.replaceAll(one.words, "") : rest;
  if (next !== rest) used?.add(one);
  return next;
}, text);
export const wordsGone = (all: readonly Said[], kept: readonly Kept[], used?: Set<Kept>, words = GONE) =>
  all.flatMap(({ file, line, text }) => {
    const left = without(text, file, kept, used);
    return words.flatMap(([word, now]) => { const at = word.exec(left); return at ? [`${file}:${line} says "${at[0]}", we say ${now}: ${text.slice(0, 160)}`] : []; });
  });
