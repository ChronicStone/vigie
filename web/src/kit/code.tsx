import { Fragment, type CSSProperties, useEffect, useState, type ReactNode } from "react";
import { Hole, lettersOf, Words } from "./arrive.tsx";
import css from "./reading.module.css";
import { readerOf, type Lang, type Reader } from "./highlighter.ts";
import { readLog, readShape, valued } from "./log.ts";
import { levelInk, partsOfField, readSentence } from "./names.ts";
import { readDeclared, readStack, readStatement, written, type Piece } from "./reading.ts";

const LOADED = new Map<Lang, Reader>();

/** What is read before its grammar is here: nobody sees a statement plain, then in its colours. */
const AT_ONCE: Partial<Record<Lang | "text", Reader>> = { sql: readStatement };
/** Read here, with no grammar to wait for: nothing, and what an app declared. */
type Easy = "text" | "declared";
const isEasy = (lang: Lang | Easy): lang is Easy => lang === "text" || lang === "declared";
/** The reader of a language, once it is here. Until then, and if it never comes, the text is shown plain, or as `AT_ONCE` reads it. */
export function useReader(lang: Lang | Easy) {
  const known = isEasy(lang) ? undefined : LOADED.get(lang);
  // A block that waited as TypeScript may turn out to be SQL: the reader of the one never reads the other.
  const [come, setCome] = useState<{ lang: Lang; read: Reader }>();
  useEffect(() => {
    if (isEasy(lang)) return;
    let here = true;
    readerOf(lang).then((loaded) => { LOADED.set(lang, loaded); if (here) setCome({ lang, read: loaded }); }, () => {});
    return () => { here = false; };
  }, [lang]);
  if (lang === "declared") return readDeclared;
  return lang === "text" ? undefined : (known ?? (come?.lang === lang ? come.read : AT_ONCE[lang]));
}

const BREAKS = /(?<=[/._-])(?=[^/._-])/;
/** A class whose name is longer than half a phone goes on between its words: ApplyRefundTo, then WarehouseService. */
const WORDS = /(?<=[a-z\d])(?=[A-Z])/;
/** Where a name may go on to the next line: after a slash, a dot, a dash. Where there is one line it changes nothing. */
export const breaking = (text: string): ReactNode => text.split(BREAKS).flatMap((part) => (part.length > 30 && !/\s/.test(part) ? part.split(WORDS) : [part])).map((part, i, all) => <Fragment key={i}>{part}{(i < all.length - 1 || /[/._-]$/.test(part)) && <wbr />}</Fragment>);
/** The same for the name of a field, which has its own places. In a payload with no space it goes to the next line before it is cut. */
export const breakingField = (name: string): ReactNode => partsOfField(name).map((part, i, all) => <Fragment key={i}>{part}{(i < all.length - 1 || /[._]$/.test(part)) && <wbr />}</Fragment>);
/** A file goes to the next line whole: `receipts.client.` on one and `ts` on the other is read twice. */
const isShortFile = ({ ink, text }: Piece) => ink === "code-file" && text.length <= 30;
export const inked = (pieces: readonly Piece[], wraps = false): ReactNode => pieces.map((piece, index) => (piece.ink || wraps ? <span key={index} data-ink={piece.ink} data-far={piece.far}>{piece.ink === "json-key" ? <><wbr />{breakingField(written(piece))}</> : wraps && !isShortFile(piece) ? breaking(written(piece)) : written(piece)}</span> : piece.text));

/** Further in than this, a phone would have no room left for the words. */
const DEEP = 16;
/** Read by lines, so a line can carry its number, its mark and its ground. */
function Lines({ lines, wraps, from, hit, signs, numbers, whole, unread, indents }: { /** How far in each line starts: what does not fit goes on from there. */ indents?: readonly number[]; /** Words, and names that must be read whole: they go on under themselves at every width. */ wraps?: boolean; lines: readonly ReactNode[]; from?: number; /** When they do not follow each other. */ numbers?: readonly number[]; hit?: number; signs?: readonly string[]; /** What each line says in full, when a narrow block shows less. */ whole?: readonly string[]; /** Its grammar is on its way. */ unread?: boolean }) {
  return (
    <pre data-piece="code" className={css.code} data-read="" data-unread={unread || undefined} data-wraps={wraps || undefined} data-numbered={from === undefined ? undefined : from + lines.length > 1000 ? "far" : ""} tabIndex={0}>
      <code>
        {lines.map((line, index) => (
          <span key={index} className={css.line} data-hit={from !== undefined && hit === from + index ? "" : undefined} data-sign={signs?.[index] || undefined} title={whole?.[index]?.trim() || undefined}>
            {from !== undefined && <span className={css.number} aria-hidden="true">{numbers?.[index] ?? from + index}</span>}
            <span style={indents?.[index] ? ({ "--in": `${indents[index]}ch` } as CSSProperties) : undefined}>{line}{"\n"}</span>
          </span>
        ))}
      </code>
    </pre>
  );
}

/** A command goes on between its words, and a flag keeps its value: only a word longer than the line breaks inside. In words for a person or an agent, the flags alone. */
function inWords(pieces: readonly Piece[], isCommand: boolean): ReactNode {
  const words: Piece[][] = [[]];
  for (const piece of pieces) for (const text of written(piece).split(/(\s+)/)) if (/\s/.test(text)) words.push([{ ...piece, text }], []); else if (text) words.at(-1)!.push({ ...piece, text });
  return words.map((word, i) => { const said = word.map(({ text }) => text).join(""); return said.startsWith("--") || (isCommand && /\S/.test(said)) ? <span key={i} className={css.word}>{inked(word)}</span> : <Fragment key={i}>{inked(word)}</Fragment>; });
}

/** What a wait keeps of a text: how far in each line starts, and how long its words are. */
export type LinesToCome = readonly (readonly [indent: number, ...words: number[]])[];
export const linesOf = (text: string): LinesToCome => text.replace(/\n+$/, "").split("\n").map((line) => [Math.min(DEEP, line.search(/\S|$/)), ...lettersOf(line)]);

/** Code, a statement, a payload, a command, or `text` and `brief`: words to paste, and the names of code in them, never cut. In a diff each line starts with +, - or a space, and is read as `lang`. */
export function Code({ lang, diff = false, from, hit, waiting = 0, children = "" }: { lang: Lang | Easy; diff?: boolean; /** The number of its first line, when it comes from a file. */ from?: number; /** The line that failed. */ hit?: number; /** How many lines are to come, or the lines it had the last time: then they go on where those did. */ waiting?: number | LinesToCome; children?: string }) {
  const read = useReader(lang);
  if (typeof waiting !== "number") return <Lines key="waiting" from={from} wraps={lang === "text" || lang === "brief"} indents={waiting.map(([indent]) => indent)} lines={waiting.map(([indent, ...words], i) => <span key={i} data-wait="">{" ".repeat(indent)}<Words of={words} wide="ch" /></span>)} />;
  if (waiting) return <Lines key="waiting" from={from} lines={Array.from({ length: waiting }, (_, i) => <span key={i} data-wait="" style={{ paddingLeft: `${[0, 2, 4, 4, 2][i % 5]}ch` }}><Hole w={`${18 + ((i * 29) % 41)}ch`} /></span>)} />;
  const source = children.replace(/\n+$/, "").split("\n");
  const text = diff ? source.map((line) => line.slice(1)) : source;
  const isCommand = lang === "bash";
  const draw = isCommand || lang === "brief" ? (line: readonly Piece[]) => inWords(line, isCommand) : (line: readonly Piece[]) => inked(line);
  const lines = read?.(text.join("\n")).map(draw) ?? (lang === "text" ? text.map((line) => inked(readSentence(line) ?? [{ text: line }])) : text.map((line) => draw([{ text: line }])));
  const unread = !isEasy(lang) && (!read || read === AT_ONCE[lang]);
  // Another text is another block: its words do not slide from where those of the one before stood.
  if (!diff) return <Lines key={`${unread} ${children}`} unread={unread} lines={lines} wraps={lang === "text" || lang === "brief"} from={from} hit={hit} indents={text.map((line) => Math.min(DEEP, line.search(/\S|$/)))} />;
  const signs = source.map((line) => (line.startsWith("+") || line.startsWith("-") ? line.slice(0, 1) : ""));
  // A line that goes has its number before, one that comes or stays has its number after.
  let [before, after] = [from ?? 0, from ?? 0];
  const numbers = signs.map((sign) => { const number = sign === "-" ? before : after; if (sign !== "+") before++; if (sign !== "-") after++; return number; });
  return <Lines key={`${unread} ${children}`} unread={unread} from={from} numbers={numbers} lines={lines.map((line, index) => <><span className={css.sign}>{signs[index] || " "}</span>{line}</>)} signs={signs} />;
}

/** The same on one line, for a statement in a row or in a sentence. */
export function CodeLine({ lang, children }: { lang: Lang; children: string }) {
  const read = useReader(lang);
  const text = children.replace(/\s+/g, " ").trim();
  return <code className={css.inline} data-read="" title={children}>{read ? inked(read(text).flat()) : text}</code>;
}

/** What a page has read by itself: the language of its own search. */
export const Pieces = ({ of }: { of: readonly Piece[] }) => <>{inked(of)}</>;

/** The words alone, in their inks and on their lines, to be drawn under a field where they are typed: as they are typed, letter for letter. */
export function Inked({ lang, children }: { lang: Lang; children: string }) {
  const read = useReader(lang);
  const lines = read?.(children) ?? children.split("\n").map((text): Piece[] => [{ text }]);
  return lines.map((line, index) => <p key={index}>{line.map((piece, i) => <span key={i} data-ink={piece.ink}>{piece.text}</span>)}{"\n"}</p>);
}

/** An error and where it came from. Your own frames are bright, those of libraries are dim. */
export function Stack({ children }: { children: string }) {
  const lines = readStack(children);
  return <Lines lines={lines.map((line) => inked(line.pieces, true))} wraps whole={lines.map((line) => (line.foreign === null ? "" : line.pieces.map((piece) => piece.text).join("")))} />;
}

/** The words of one log line. The row around it, its time and its service belong to the list. */
export function LogLine({ children }: { children: string }) {
  return <code className={css.inline} data-read="" title={children}>{inked(readLog(children))}</code>;
}

/** The level of a line, written and coloured. `of`: something else that wears its colour, where there is no room to write it. */
export function Level({ of, children }: { of?: string; children: string }) {
  return <code className={css.inline} data-read=""><span data-ink={levelInk(of ?? children)}>{children.toLowerCase()}</span></code>;
}

/** The words of a line, each read in its colour, and those that were looked for marked. On one line in a row, on as many as it takes elsewhere. */
export function Said({ words, children }: { words: readonly string[]; children: string }) {
  return <code className={css.inline} data-read="" data-wraps="">{readLog(children).map((piece, i) => <span key={i} data-ink={piece.ink}>{marked(written(piece), words)}</span>)}</code>;
}
function marked(text: string, [word]: readonly string[]): ReactNode {
  if (!word) return text;
  const parts: ReactNode[] = [];
  const [low, wanted] = [text.toLowerCase(), word.toLowerCase()];
  let from = 0;
  for (let at = low.indexOf(wanted); at >= 0; at = low.indexOf(wanted, from)) {
    parts.push(<Fragment key={at}>{text.slice(from, at)}<mark>{text.slice(at, at + word.length)}</mark></Fragment>);
    from = at + word.length;
  }
  return parts.length ? [...parts, text.slice(from)] : text;
}

/** The words of a line, then in what is left and quieter as many of its fields as fit whole: `order=order_7816`. */
export const Beside = ({ of, also, children }: { of: readonly (readonly [name: string, value: string, /** The app says it is bad news. */ bad?: true | undefined])[]; /** What the project says of it, in words. */ also: readonly string[]; children: ReactNode }) => <span className={css.beside}>{children}{of.map(([name, value, bad]) => <span key={name}>{name}={bad ? <span data-ink="error">{/\s/.test(value) ? `"${value}"` : value}</span> : /\s/.test(value) ? `"${value}"` : inked(valued(name, value).map(quiet))}</span>)}{also.map((one) => <span key={one}>{one}</span>)}</span>;
/** Beside the words of a line, only a name of code has its inks: a route, an address, an answer. */
const quiet = (piece: Piece): Piece => (piece.ink?.startsWith("log-") ? { text: piece.text } : piece);

/** The shape of many lines: what changes from one to the next stands in orange, by its name. */
export function LogShape({ children }: { children: string }) {
  return <code className={`${css.inline} ${css.shape}`} data-read="" title={children}>{inked(readShape(children))}</code>;
}
