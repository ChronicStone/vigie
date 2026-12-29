import type { LanguageRegistration, ThemeRegistration } from "@shikijs/core";
import { readSentence } from "./names.ts";
import { readSql, type Ink, type Piece } from "./reading.ts";

/** Shiki's grammars, kept to the five languages that Vigie shows. Each arrives with the first block that needs it. */
const GRAMMARS = {
  ts: () => import("@shikijs/langs/typescript"),
  sql: () => import("@shikijs/langs/sql"),
  json: () => import("@shikijs/langs/json"),
  bash: () => import("@shikijs/langs/shellscript"),
  env: () => import("@shikijs/langs/dotenv"),
} satisfies Record<string, () => Promise<{ default: LanguageRegistration[] }>>;
const NAMES = { ts: "typescript", sql: "sql", json: "json", bash: "shellscript", env: "dotenv" } as const;

type Grammar = keyof typeof GRAMMARS;
/** `brief`: words for an agent or a person, where a line may hold a command after "run:", or set a variable. */
export type Lang = Grammar | "brief";

/** Which part of a grammar takes which ink. The last rule that fits wins. */
export type Inks = readonly [Ink, string[]][];
export const CODE: Inks = [
  ["code-mark", ["punctuation", "keyword.operator", "meta.brace", "storage.type.function.arrow"]],
  ["code-keyword", ["keyword", "storage", "constant.language", "variable.language.this", "keyword.operator.new", "keyword.operator.expression", "support.type.primitive"]],
  ["code-number", ["constant.numeric"]],
  ["code-function", ["entity.name.function", "support.function"]],
  ["code-type", ["entity.name.type", "support.class", "entity.other.inherited-class"]],
  ["code-string", ["string", "punctuation.definition.string"]],
  ["code-comment", ["comment", "punctuation.definition.comment"]],
];
const INKS: Record<Grammar, Inks> = {
  ts: CODE,
  bash: [
    ["shell-option", ["constant.other.option"]],
    ["shell-command", ["entity.name.command", "entity.name.function", "support.function.builtin.shell"]],
  ],
  env: [
    ["json-key", ["variable.key.dotenv", "keyword.key.export.dotenv"]],
    ["code-mark", ["keyword.operator.assignment.dotenv"]],
    ["code-number", ["constant.numeric.dotenv"]],
    ["code-string", ["string"]],
    ["code-comment", ["comment"]],
  ],
  sql: [
    ["sql-operator", ["punctuation", "keyword.operator"]],
    ["sql-keyword", ["keyword", "storage", "constant.language"]],
    ["sql-operator", ["keyword.operator"]],
    ["sql-number", ["constant.numeric"]],
    ["sql-function", ["entity.name.function", "support.function"]],
    ["sql-string", ["string", "punctuation.definition.string"]],
    ["sql-comment", ["comment", "punctuation.definition.comment"]],
  ],
  json: [
    ["json-mark", ["punctuation"]],
    ["json-literal", ["constant.language"]],
    ["json-number", ["constant.numeric"]],
    ["json-string", ["string", "string punctuation.definition.string"]],
    ["json-key", ["support.type.property-name.json", "support.type.property-name.json punctuation"]],
  ],
};

/** What no rule names is still a word of its language. */
const REST: Partial<Record<Lang, Ink>> = { ts: "code-variable", bash: "shell-rest", env: "shell-rest" };

/** The inks travel through Shiki as colours: it only knows colours, and the real ones live in the tokens. */
const COLOURS = new Map<string, Ink>();
const colour = (ink: Ink) => {
  const known = [...COLOURS].find(([, used]) => used === ink)?.[0];
  if (known) return known;
  const next = `#${(COLOURS.size + 1).toString(16).padStart(6, "0")}`;
  COLOURS.set(next, ink);
  return next;
};
const PLAIN = "#ffffff";
const themeOf = (name: string, inks: Inks): ThemeRegistration => ({
  name,
  type: "dark",
  fg: PLAIN,
  bg: "#000000",
  settings: [{ settings: { foreground: PLAIN } }, ...inks.map(([ink, scope]) => ({ scope, settings: { foreground: colour(ink) } }))],
});

const load = async () => {
  const [{ createHighlighterCoreSync }, { createJavaScriptRegexEngine }] = await Promise.all([import("@shikijs/core"), import("@shikijs/engine-javascript")]);
  return createHighlighterCoreSync({ themes: [], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) });
};
let highlighter: ReturnType<typeof load> | undefined;

export type Reader = (code: string) => Piece[][];
const READERS = new Map<Lang, Promise<Reader>>();

const [MOST, LONG] = [2_000, 4_000];
/** A list draws the same statements again and again, as it scrolls and as it refreshes: each is read once. A long text is a block of its own, and is not kept. */
export function kept(read: Reader): Reader {
  const known = new Map<string, Piece[][]>();
  return (code) => {
    if (code.length > LONG) return read(code);
    const before = known.get(code);
    if (before) return before;
    const lines = read(code);
    if (known.size >= MOST) known.delete(known.keys().next().value!);
    known.set(code, lines);
    return lines;
  };
}

const RUNS = /^(.*\brun: )(\S.*)$/i;
const SETS = /^[A-Z][A-Z\d_]*=/;
const RUN = /^(?:npm|npx|node|pip) /;
/** `NestJS     npx @vigiejs/nestjs init`: whose it is, on one edge with its neighbours, then what it does. */
const FOR = /^(\S+(?: \S+)? {2,})(.*)$/;
/** `in the header x-vigie-event`: the word after it is a name. */
const HEADER = /(?<=\bheader )([A-Za-z][\w-]*)/;
const SAYS = /('[^']+'|\w+\(\w*\))/;
/** Each line by what it is: the name of a part, a variable that is set, a command, alone or after the words that lead to it, or words. */
const briefOf = (command: Reader, env: Reader): Reader => kept((code) => code.split("\n").map((line) => {
  if (line.startsWith("# ")) return [{ text: line, ink: "code-comment" }];
  if (SETS.test(line)) return env(line)[0]!;
  if (RUN.test(line)) return command(line)[0]!;
  const [, whose, does = ""] = FOR.exec(line) ?? [];
  if (whose) return [{ text: whose, ink: "code-comment" }, ...(RUN.test(does) ? command(does)[0]! : does.split(SAYS).flatMap((part, i): Piece[] => (i % 2 ? [{ text: part, ink: part.startsWith("'") ? "code-string" : "code-variable" }] : (readSentence(part) ?? [{ text: part }]).map((piece) => ({ ink: "code-comment", ...piece })))))];
  const [, words, run] = RUNS.exec(line) ?? [];
  const sentence = (said: string) => said.split(HEADER).flatMap((part, i): Piece[] => (i % 2 ? [{ text: part, ink: "log-field" }] : (readSentence(part) ?? [{ text: part }])));
  return words && run ? [...sentence(words), ...command(run)[0]!] : sentence(line);
}));

/** Reads a language by its grammar, in these inks. What no rule names takes `rest`. The site reads the languages of its docs with it, in the same inks. */
export async function readerBy(name: string, grammar: () => Promise<{ default: LanguageRegistration[] }>, inks: Inks, rest?: Ink): Promise<Reader> {
  const [shiki, { default: languages }] = await Promise.all([(highlighter ??= load()), grammar()]);
  shiki.loadLanguageSync(languages);
  shiki.loadThemeSync(themeOf(name, inks));
  // No time limit: on a busy machine it would stop in the middle of a line, and the rest of it would have no ink.
  return (code) => shiki.codeToTokensBase(code, { lang: name, theme: name, tokenizeTimeLimit: 0 }).map((line) => line.map(({ content, color }): Piece => ({ text: content, ink: COLOURS.get((color ?? PLAIN).toLowerCase()) ?? rest })));
}

/** Loaded once per language. Then a block is read at once, so a list of a thousand statements never flickers. */
export function readerOf(lang: Lang): Promise<Reader> {
  const known = READERS.get(lang);
  if (known) return known;
  const reader = lang === "brief"
    ? Promise.all([readerOf("bash"), readerOf("env")]).then(([command, env]) => briefOf(command, env))
    : readerBy(NAMES[lang], GRAMMARS[lang], INKS[lang], REST[lang]).then((read) => kept(lang === "sql" ? (code) => readSql(read(code)) : read));
  // A failed download is asked for again by the next block, and this one stays readable without colour.
  READERS.set(lang, reader.catch((error: unknown) => { READERS.delete(lang); throw error; }));
  return READERS.get(lang)!;
}
