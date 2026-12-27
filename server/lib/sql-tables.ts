/**
 * Every table that a ClickHouse query names, wherever it does: after FROM, JOIN or a comma, quoted or not, with comments
 * in between. Two promises stand on it: the console reads known tables only, and whoever may not see who people are gets
 * aliases. So what it cannot tell apart it says in `unclear`, for the caller to refuse.
 */
type Token = { kind: "word" | "quoted" | "text" | "value" | "sign"; text: string; start: number; end: number };
/** What stands between two parentheses, or the whole query. */
export type Frame = { parent: Frame | null; opener: string; state: "elsewhere" | "table next" | "in the list" | "arrays"; hasSelect: boolean; isInsideCall: boolean };
export type NamedTable = {
  /** The last part of its name, and what comes before it, such as a database. */
  name: string; before: string[];
  /** Where its name, its alias and FINAL stand in the query. */
  start: number; end: number;
  isFinal: boolean;
  /** As written, with its AS if it has one. */
  alias: string;
  frame: Frame;
};

const TOKEN = /(\s+|--[^\n]*|#[ !][^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^'\\]|\\[\s\S]|'')*(?:'|\\?$)|‘[^’]*(?:’|$)|\$(\w*)\$[\s\S]*?(?:\$\3\$|$))|(`(?:[^`\\]|\\[\s\S]|``)*(?:`|\\?$)|"(?:[^"\\]|\\[\s\S]|"")*(?:"|\\?$)|“[^”]*(?:”|$))|(\{\w+:[^{}]*\}|\d[\w.]*)|([A-Za-z_][\w$]*)|([\s\S])/g;

function tokensOf(sql: string): Token[] {
  return [...sql.matchAll(TOKEN)].flatMap((match): Token[] => {
    const [text, blank, string, , quoted, value, word] = match;
    if (blank) return [];
    const kind = string ? "text" : quoted ? "quoted" : value ? "value" : word ? "word" : "sign";
    return [{ kind, text, start: match.index, end: match.index + text.length }];
  });
}
/** An escape stays as it is written, so such a name is the name of no table. */
const nameOf = ({ kind, text }: Token) => (kind === "quoted" ? text.slice(1, -1).replaceAll('""', '"').replaceAll("``", "`") : text);
const isName = (token: Token | undefined) => token?.kind === "word" || token?.kind === "quoted";
const words = (text: string) => new Set(text.split(" "));

/** After one of these, a comma no longer brings another table. */
const END = words("SELECT WHERE PREWHERE GROUP HAVING ORDER LIMIT WINDOW QUALIFY UNION INTERSECT EXCEPT SETTINGS FORMAT INTO FETCH");
/** Never the alias of the table before it. */
const NO_ALIAS = new Set([...END, ...words("FROM WITH AS FINAL SAMPLE OFFSET ARRAY JOIN ON USING LEFT RIGHT INNER FULL CROSS OUTER PASTE ANY ALL ASOF SEMI ANTI GLOBAL LOCAL NATURAL")]);
/** Functions with a FROM of their own: extract(hour FROM Timestamp). */
const HAS_FROM = words("EXTRACT TRIM LTRIM RTRIM SUBSTRING SUBSTR MID OVERLAY");
/** They make their rows themselves. Any other function in the place of a table reads one that is named out of sight. */
const MAKES_ROWS = words("NUMBERS NUMBERS_MT ZEROS ZEROS_MT GENERATESERIES GENERATE_SERIES VALUES VIEW");
const GIVES_TIME = /^(to[A-Z]\w*|now|now64|today|yesterday|fromUnixTimestamp\w*)$/;
/** What can follow a multiplication, and never a star that stands for all columns. */
const isOperand = (token: Token | undefined) => token !== undefined && (token.kind === "text" || token.kind === "value" || token.kind === "quoted" || token.text === "(" || token.text === "-" || (token.kind === "word" && !NO_ALIAS.has(token.text.toUpperCase()) && !/^(REPLACE|APPLY)$/i.test(token.text)));

/** Where each parenthesis that opens is closed. */
function closings(tokens: readonly Token[]) {
  const at = new Map<number, number>();
  const opened: number[] = [];
  tokens.forEach(({ text, kind }, index) => {
    if (kind !== "sign") return;
    if (text === "(") opened.push(index);
    else if (text === ")" && opened.length) at.set(opened.pop()!, index);
  });
  return at;
}

function comparedAt(tokens: readonly Token[], closes: ReadonlyMap<number, number>, from: number) {
  const found: { name: string; before: string[] }[] = [];
  let depth = 0;
  let at = from;
  for (; at < tokens.length; at++) {
    const token = tokens[at]!;
    if (token.text === "(") depth++;
    else if (token.text === ")") { if (--depth <= 0) break; }
    else if (token.kind === "word" && /^(SELECT|WITH|FROM)$/i.test(token.text)) break;
    else if (isName(token)) {
      const path = [nameOf(token)];
      while (tokens[at + 1]?.text === "." && isName(tokens[at + 2])) path.push(nameOf(tokens[(at += 2)]!));
      if (tokens[at + 1]?.text === "(") at = closes.get(at + 1) ?? tokens.length;
      else found.push({ name: path.pop()!, before: path });
    }
    if (!depth) break;
  }
  return found.map((one) => ({ ...one, isAlone: found.length === 1 }));
}

/** Whether what holds in `outer` holds in `inner` too. */
export function isWithin(inner: Frame | null, outer: Frame): boolean {
  for (let at = inner; at; at = at.parent) if (at === outer) return true;
  return false;
}

export function readTables(sql: string) {
  const tokens = tokensOf(sql);
  const closes = closings(tokens);
  const tables: NamedTable[] = [];
  const unclear: string[] = [];
  /** Names given to a query with WITH, and where they hold. */
  const given: { name: string; frame: Frame }[] = [];
  /** Where all columns are asked for at once. */
  const stars: Frame[] = [];
  /** What stands after IN: a table can. `isAlone`: it is one name, so it is no list of columns. */
  const compared: { name: string; before: string[]; isAlone: boolean }[] = [];
  const open = (parent: Frame | null, opener: string): Frame => ({ parent, opener, state: "elsewhere", hasSelect: false, isInsideCall: false });
  let frame = open(null, "");

  /** Reads the table named at `at`, and returns where the reading goes on. */
  const table = (at: number) => {
    const path = [nameOf(tokens[at]!)];
    let last = at;
    while (tokens[last + 1]?.text === "." && isName(tokens[last + 2])) path.push(nameOf(tokens[(last += 2)]!));
    if (tokens[last + 1]?.text === "(") {
      if (!MAKES_ROWS.has(path.join(".").toUpperCase())) unclear.push(`${path.join(".")}()`);
      return last;
    }
    let isFinal = false;
    let alias = "";
    for (;;) {
      const next = tokens[last + 1];
      if (next?.kind === "word" && next.text.toUpperCase() === "FINAL" && !isFinal) { isFinal = true; last++; }
      else if (!alias && next?.kind === "word" && next.text.toUpperCase() === "AS" && isName(tokens[last + 2])) { alias = `AS ${tokens[last + 2]!.text}`; last += 2; }
      else if (!alias && next && isName(next) && !(next.kind === "word" && NO_ALIAS.has(next.text.toUpperCase()))) { alias = next.text; last++; }
      else break;
    }
    tables.push({ name: path.pop()!, before: path, start: tokens[at]!.start, end: tokens[last]!.end, isFinal, alias, frame });
    return last;
  };

  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]!;
    const before = tokens[at - 1];
    if (frame.state === "table next") {
      frame.state = "in the list";
      const keyword = token.kind === "word" && tokens[at + 1]?.text !== "." ? token.text.toUpperCase() : "";
      if (keyword === "SELECT") unclear.push(token.text);
      // `GROUP BY from ORDER BY …`: the FROM before it was the name of a column. Whatever a comma brings now can be a table.
      else if (END.has(keyword)) continue;
      else if (isName(token) && !NO_ALIAS.has(keyword)) { at = table(at); continue; }
      else if (!keyword && token.text !== "(") unclear.push(token.text);
    }
    if (token.text === "(") { frame = open(frame, before?.kind === "word" ? before.text.toUpperCase() : ""); continue; }
    if (token.text === ")") { frame = frame.parent ?? frame; continue; }
    if (token.text === ",") { if (frame.state === "in the list") frame.state = "table next"; continue; }
    if (token.text === "*") {
      const isCount = frame.opener === "COUNT" && before?.text === "(";
      const isFirst = !before || /^(SELECT|DISTINCT|ALL|[,(.])$/i.test(before.text);
      if (!isCount && (isFirst || !isOperand(tokens[at + 1]))) stars.push(frame);
      continue;
    }
    if (isName(token) && (before?.text === "," || /^(WITH|RECURSIVE)$/i.test(before?.text ?? "")) && /^AS$/i.test(tokens[at + 1]?.text ?? "") && (tokens[at + 2]?.text === "(" || /^MATERIALIZED$/i.test(tokens[at + 2]?.text ?? ""))) given.push({ name: nameOf(token), frame });
    // `t.from` and `AS from` are names, whatever they spell.
    if (token.kind !== "word" || before?.text === "." || (before?.kind === "word" && /^AS$/i.test(before.text))) continue;
    const word = token.text.toUpperCase();
    if (word === "COLUMNS" && tokens[at + 1]?.text === "(") stars.push(frame);
    if (word === "SELECT") {
      frame.hasSelect = true;
      if (frame.isInsideCall) unclear.push(`${frame.opener.toLowerCase()}()`);
    }
    const next = tokens[at + 1];
    // The store takes these words for the name of a column too: `GROUP BY from, to`, `ON limit = 1`.
    const isColumn = !next || (next.kind === "sign" && !"(*-+[{".includes(next.text));
    if (word === "FROM") {
      const isComparison = before?.text.toUpperCase() === "DISTINCT" && /^(IS|NOT)$/i.test(tokens[at - 2]?.text ?? "");
      // ORDER BY t WITH FILL FROM toDateTime(1) TO now()
      const isRange = before?.text.toUpperCase() === "FILL" && (next?.kind === "value" || (tokens[at + 2]?.text === "(" && GIVES_TIME.test(next?.text ?? "")));
      if (!frame.hasSelect && HAS_FROM.has(frame.opener)) frame.isInsideCall = true;
      else if (isComparison) compared.push(...comparedAt(tokens, closes, at + 1).map((one) => ({ ...one, isAlone: false })));
      else if (!isRange && !isColumn) frame.state = "table next";
    } else if (word === "JOIN") {
      if (!isColumn) frame.state = before?.text.toUpperCase() === "ARRAY" ? "arrays" : "table next";
    } else if (END.has(word)) {
      if (!isColumn) frame.state = "elsewhere";
    }
    // `x IN logs` compares with the rows of the table, and so does `in(x, logs)`.
    else if (/^(NOT|GLOBAL|GLOBALNOT)?(NULL)?IN$/.test(word)) compared.push(...comparedAt(tokens, closes, at + 1));
  }
  return { tables, unclear, given, stars, compared };
}
