import { type CSSProperties, type ReactNode } from "react";
import css from "./ident.module.css";
import { breaking, breakingField, inked as spoken, useReader } from "./code.tsx";
import type { Lang } from "./highlighter.ts";
import { cutAt, isSentence, langOf, methodInk, readName, said, type NameOf } from "./names.ts";
import { written, type Piece } from "./reading.ts";
import { Amount } from "./unit.tsx";

/** In mono all of it, or only the names in it. */
const face = (pieces: readonly Piece[] | null) => pieces && (isSentence(pieces) ? { "data-says": "" } : { "data-name": "" });
/** Where a line may break before it breaks a word: after a slash, a dot, a dash, or as the name of a field does. */
type Wraps = boolean | "field";
const inked = (pieces: readonly Piece[], wraps: Wraps = false): ReactNode => pieces.map((piece, index) => !piece.ink && !wraps ? piece.text : <span key={index} data-ink={piece.ink}>{wraps === "field" ? breakingField(written(piece)) : wraps ? breaking(written(piece)) : written(piece)}</span>);

/** `5 min`, `1 min 35 s`: how long. It is read as a figure wherever it stands, its units in grey. */
const LASTS = /^[<>~]?\d[\d.,]*[ \u00a0](?:ms|s|min|h|d)(?:[ \u00a0]\d+[ \u00a0](?:s|min|h))*$/;
/**
 * A name of code in its inks: a route, a file, a version, an address. Every page that shows one goes through here, and none inks by itself.
 * Each kind of name has a theme of its own, tokens.css says which, and all are in mono: the face says that it is code, the hue says of which kind.
 * One word stays as it is, and so do words that people wrote.
 */
export function Read({ as, marks, wraps, children }: { /** Its place has two lines or more: they break after a slash, a dot or a dash, or as the name of a field does. */ wraps?: Wraps; /** What it is of, when the text alone does not say. */ as?: NameOf; /** The letters somebody looked for, from and to. */ marks?: readonly (readonly [number, number])[]; children: string }) {
  const text = marks?.length && as !== "release" ? children : said(children, as);
  const lang = langOf(text, as);
  if (lang && !marks?.length) return <Spoken lang={lang}>{text}</Spoken>;
  const pieces = readName(text, as);
  if (!marks?.length && LASTS.test(text)) return <Amount>{text}</Amount>;
  if (!marks?.length) return pieces || wraps ? <span className={css.read} {...face(pieces)}>{inked(pieces ?? [{ text }], wraps)}</span> : <>{children}</>;
  const parts: ReactNode[] = [];
  let [rest, from]: [Piece[], number] = [pieces ?? [{ text }], 0];
  for (const [start, end] of marks) {
    // A commit is shown by its first letters, and what was found may be further.
    if (start < from || start >= text.length) continue;
    const [before, after] = cutAt(rest, start - from);
    const [found, left] = cutAt(after, end - start);
    parts.push(<span key={`${start} before`}>{inked(before)}</span>, <mark key={start}>{inked(found)}</mark>);
    [rest, from] = [left, end];
  }
  return <span className={css.read} {...face(pieces)}>{parts}{inked(rest)}</span>;
}

/** The name of a field that was recorded, beside its value or over a column of them: grey and in mono, so that the value is what is read. */
export const FieldName = ({ children }: { children: string }) => <span data-field="" className={css.field}>{breakingField(children)}</span>;
/** `vitals.ttfb`, `requestId`: no title that somebody wrote is one word with a dot or a capital in it. */
const FIELD = /^[a-z][a-z\d]*(?:[._][\w-]+|[A-Z]\w*)+$/;
/** The head of a column: words, or the field it holds. */
export const headIn = (said: string): ReactNode => (FIELD.test(said) ? <FieldName>{said}</FieldName> : said);

/** What a piece of the kit was given to show. Text that is a name of code is read as one, words and drawings stay as they are: so no page has to think of it. */
export const nameIn = (shown: ReactNode, as?: NameOf): ReactNode => (typeof shown === "string" ? <Read key="name" as={as}>{shown}</Read> : shown);

/** One line of a language, by its grammar, in the inks of a block of code. */
function Spoken({ lang, children }: { lang: Lang; children: string }) {
  const read = useReader(lang);
  const text = children.replace(/\s+/g, " ").trim();
  return <span className={css.read} data-read="" data-unread={!read || undefined}>{read ? spoken(read(text).flat()) : text}</span>;
}

/** A real identifier in a row: a route, a job, an id. `lead` is its verb, on a width of its own so the names line up. */
export function Ident({ lead, leadWidth = 48, as, children }: { lead?: string; leadWidth?: number; as?: NameOf; children: string }) {
  return <span className={css.ident} title={children} style={lead ? ({ "--lead": `${leadWidth}px` } as CSSProperties) : undefined}>{lead && <span className={css.lead} data-lead="" data-name=""><span data-ink={methodInk(lead) ?? "http-other"}>{lead}</span></span>}<Ends as={as}>{children}</Ends></span>;
}

const END = 10;
/** Where a cut name goes on: at its last word, `/checkout`, or the last two when it is short, `.customer.sync`. Of a longer one, what follows a dash; without any, its last letters. A lone letter before the slash says nothing. */
export function endOf(name: string): number {
  const start = name.slice(0, -5);
  return [/[/.: ][^/.: ]*$/, /[-_][^-_]*$/].map((mark) => start.search(mark)).find((at) => at >= 0 && name.length - at <= 16) ?? (/[/.:](?=[^/.:]+$)/.exec(name)?.index || name.length - END);
}
/** A short name of one word has nothing before its end. `parcelo.ship` has: its last word is what it is. */
export const hasEnd = (name: string) => name.length >= 14 || (name.length > 8 && /^[^\s/.:]+[/.:][^\s/.:]+$/.test(name));
/** Fewer letters of its start than this say nothing: `/p…/:slug` is the shortest a path is cut to. */
const LEAST = 3;
/** A long name in what gives way, what stands between, and what stays. Where fewer than `least` letters of the start would be left, the last part stands alone, `:slug`: `/:slug` is another page. */
export function partsOf(name: string): { start: string; between: string; end: string; least: number } {
  const at = endOf(name);
  const between = /[/.: _-]/.test(name[at]!) ? name[at]! : "";
  return { start: name.slice(0, at), between, end: name.slice(at + between.length), least: Math.min(LEAST, at) };
}
/** How wide the last letters are, in em: a browser cannot say it before it draws, and the start is cut to what they leave. */
const widthOf = (text: string) => [...text].reduce((sum, one) => sum + (/[ijl.:,I]/.test(one) ? 0.25 : /[frtJ]/.test(one) ? 0.4 : /[sz/-]/.test(one) ? 0.5 : /[wmMW@]/.test(one) ? 0.92 : /[\dA-Z_]/.test(one) ? 0.68 : 0.6), 0.1);
/** How wide a name of code is on a line of a list: every letter of its face is as wide, 0.6 of 13 px, a little closer. Nothing when it is read as words. */
export const nameWidth = (text: string, as?: NameOf) => (readName(said(text, as), as) || langOf(said(text, as), as) ? Math.ceil(said(text, as).length * 13 * 0.59) : undefined);
/**
 * The end of a long name is what tells it from its neighbours: where a line is cut, in a row or a header, it is cut before its last letters, and whole on hover. Elsewhere it wraps as any text.
 * What is written in a language is told by how it begins, `select orders`: it is cut where the row ends.
 */
export function Ends({ as, children: recorded }: { as?: NameOf; children: string }) {
  const children = said(recorded, as);
  if (langOf(children, as)) return <span className={css.line}><Read as={as}>{children}</Read></span>;
  if (!hasEnd(children)) return <Read as={as}>{children}</Read>;
  const { start, between, end: word, least } = partsOf(children);
  const [at, end] = [start.length, between + word];
  const pieces = readName(children, as);
  const [first, rest] = pieces ? cutAt(pieces, at) : [];
  const [mark, last] = rest ? cutAt(rest, between.length) : [];
  // Words that end on a name end in its face, whose letters are all as wide.
  const tail = rest?.every(({ text, ink }) => ink || text === " ") ? (end.length + 0.5) * 0.6 : widthOf(end);
  return <span className={css.whole} title={recorded} data-cut="" {...face(pieces)} style={{ "--tail": `${tail.toFixed(2)}em`, "--letters": end.length, "--least": least, "--between": between.length } as CSSProperties}><span className={css.start}>{first ? inked(first) : start}</span>{between && <span className={css.mark}>{mark ? inked(mark) : between}</span>}<span className={css.end}>{last ? inked(last) : word}</span></span>;
}

/** On one line: a name is cut before its last letters, and words at their end. `GET /v1/cart`, `load /cart` and `postwing.example /v2/mails` are names. */
export function Line({ as, children }: { as?: NameOf; children: string }) {
  return /\s/.test(children) && !/^(?:[A-Z]{3,14}|[a-z]+(?: from| into)?|[^\s/]+(?= \/)) \S+$/.test(said(children, as)) ? <Read as={as}>{children}</Read> : <Ends as={as}>{children}</Ends>;
}

const RECORDED: [RegExp, NameOf][] = [[/(^|[._])status(_?code)?$/i, "status"], [/(^|[._])(level|severity)$/i, "level"], [/^provider\.operation$/, "operation"], [/(^|[._])(statement|sql|query|query\.text)$/i, "sql"], [/(^|[._])(version|release)$/i, "release"], [/(^|[._])(error|exception)\.message$/i, "error"], [/(^|[._])(host|hostname|server\.address|peer\.name|peer\.host)$/i, "address"]];
/** What the values of a field are, from the name of the field. undefined: their text says it. */
export const asField = (name: string): NameOf | undefined => RECORDED.find(([field]) => field.test(name))?.[1];
/** What an app recorded in a field: a number, a flag, a statement or a name, each in its inks. Its own name says what cannot be read in it. */
export function Recorded({ name, wraps, children }: { name: string; /** Its place has two lines or more. */ wraps?: boolean; children: string }) {
  const known = asField(name);
  const as = /^(?:-?\d+(?:\.\d+)?|true|false|null)$/.test(children) && !(known && readName(children, known)) ? "json" : known;
  if (wraps) return <Read as={as} wraps>{children}</Read>;
  return langOf(children, as) || readName(children, as) ? <Ident as={as}>{children}</Ident> : <>{children}</>;
}
