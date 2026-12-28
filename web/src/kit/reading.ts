/** What a piece of text is, for whoever reads it: its kind, then its part. Each has one colour, in tokens.css, and no kind borrows from another. */
export type Ink =
  /** The type of an error, in any of them. */
  | "error"
  | `http-${"get" | "post" | "put" | "patch" | "delete" | "other"}`
  | `path-${"part" | "param" | "name"}`
  | `status-${"done" | "moved" | "refused" | "failed"}`
  | `level-${"error" | "warn" | "info" | "debug"}`
  | `log-${"number" | "string" | "field" | "quiet" | "varies"}`
  | `sql-${"keyword" | "table" | "column" | "function" | "string" | "number" | "param" | "operator" | "comment"}`
  | `json-${"key" | "string" | "number" | "literal" | "mark"}`
  | `code-${"keyword" | "function" | "type" | "variable" | "string" | "number" | "file" | "mark" | "comment"}`
  | `call-${"company" | "operation"}`
  | `cache-${"command" | "key" | "param" | "mark"}`
  | `shell-${"command" | "option" | "rest"}`
  | `job-${"family" | "mark" | "name"}`
  | `host-${"part" | "name"}`
  | `release-${"version" | "build"}`;
export type Piece = { text: string; ink?: Ink; /** What a narrow block leaves out: it is still copied. */ far?: true | "gap" };

/** Cuts a text at every match and lets `read` say what each one is. What lies between stays plain. */
export function cut(text: string, pattern: RegExp, read: (match: RegExpExecArray) => Piece[]): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > from) pieces.push({ text: text.slice(from, match.index) });
    pieces.push(...read(match).filter((piece) => piece.text));
    from = match.index + match[0].length;
  }
  if (from < text.length) pieces.push({ text: text.slice(from) });
  return pieces;
}

const FRAME = /^(?<indent>\s*)at (?:(?<wait>async )?(?<name>(?:new )?[^()]+?) \()?(?<wait2>async )?(?<folder>(?:[^\s()]*\/)?)(?<file>[^\s()/:]+(?::[^\s():\d][^\s():]*)*)(?::(?<line>\d+))?(?::(?<column>\d+))?\)?$/;
const HEAD = /^(?<lead>Uncaught |Caused by: |\s*\[cause\]: )?(?<name>[A-Za-z_$][\w$.]*)(?<code> \[\w+\])?: (?<message>.*)$/;
const FOREIGN = /node_modules|\bnode:|\binternal\/|^\s*at .*<anonymous>|\bbun:|\(native/;
/** A line of a stack in a library, and not in the app. */
export const isForeign = (line: string) => FOREIGN.test(line);

/** `Payment.charge`: a class and what it does. */
function calledIn(name: string): Piece[] {
  const [, type = "", rest = name] = /^((?:new )?\p{Lu}[\w$]*)(\..+)$/u.exec(name) ?? [];
  return type ? [{ text: type, ink: "code-type" }, { text: ".", ink: "code-mark" }, { text: rest.slice(1), ink: "code-function" }] : [{ text: name, ink: "code-function" }];
}

export type StackLine = { /** A frame of a library or of the runtime: true, false, or null when the line is not a frame. */ foreign: boolean | null; pieces: Piece[] };

/** An error as the runtime prints it. Your own frames are bright: where, in which file, at which line. Those of libraries are dim. In a narrow block a frame is its function, its file and its line. */
export function readStack(text: string): StackLine[] {
  return text.replace(/\n+$/, "").split("\n").map((line, index): StackLine => {
    if (/^\s*at /.test(line)) {
      const foreign = isForeign(line);
      const at = FRAME.exec(line)?.groups;
      if (!at) return { foreign, pieces: [{ text: line, ink: foreign ? "code-comment" : undefined }] };
      const pieces: Piece[] = [
        { text: `${at.indent ?? ""}at `, ink: "code-comment", far: true },
        { text: at.wait ?? at.wait2 ?? "", ink: "code-keyword" },
        ...calledIn(at.name ?? ""),
        { text: at.name ? " (" : "", ink: "code-mark", far: "gap" },
        { text: at.folder ?? "", ink: "code-comment", far: true },
        { text: at.file ?? "", ink: "code-file" },
        { text: at.line ? ":" : "", ink: "code-mark" },
        { text: at.line ?? "", ink: "code-number" },
        { text: at.column ? `:${at.column}` : "", ink: "code-comment", far: true },
        { text: at.name ? ")" : "", ink: "code-mark", far: true },
      ];
      return { foreign, pieces: pieces.filter((piece) => piece.text).map((piece) => (foreign ? { ...piece, ink: "code-comment" } : piece)) };
    }
    const head = HEAD.exec(line)?.groups;
    if (!head || (index > 0 && !head.lead)) return { foreign: null, pieces: [{ text: line, ink: index === 0 ? "error" : undefined }] };
    return { foreign: null, pieces: [{ text: head.lead ?? "", ink: "code-keyword" as const }, { text: head.name ?? "", ink: "error" as const }, { text: `${head.code ?? ""}: `, ink: "code-mark" as const }, { text: head.message ?? "", ink: "code-variable" as const }].filter((piece) => piece.text) };
  });
}

const CLAUSE = / (from|where|(?:left |right |full |inner |cross )?(?:outer )?join|array join|prewhere|group by|order by|limit|offset|having|returning|values|set|on conflict|for update|union all|union|settings)(?= |\(|$)/gi;

/** A statement with one clause per line. What stands between quotes is left alone. */
export function sqlLines(statement: string): string {
  return statement
    .trim()
    .split(/('(?:''|[^'])*')/)
    .map((part, index) => (index % 2 ? part : part.replace(/\s+/g, " ").replace(CLAUSE, "\n$1").replace(/(?<!between \S+) (and|or) /gi, "\n  $1 ")))
    .join("");
}

const PLAIN_SQL = /(?<ours>\$__\w+)|(?<parameter>\$\d+|\{\w+:\w+\}|(?<!:):\w+|\?)|(?<word>[A-Za-z_][\w.]*)(?=(?<call>\s*\()?)|(?<mark>[^\s\w]+)/g;

/** The words of the language itself. The grammar knows hundreds more, and people call their columns by them: status, name, type, date. */
const KEYWORDS = new Set("select insert into update delete from where and or not null is in as on using join left right inner outer full cross natural group order by having limit offset union all intersect except distinct case when then else end exists between like ilike asc desc nulls with recursive values set returning conflict do nothing create alter drop truncate table index view materialized concurrently unique primary foreign references constraint default check cascade begin commit rollback savepoint release transaction explain analyze vacuum grant revoke for skip locked nowait window partition over rows range preceding following unbounded filter within lateral interval final prewhere settings cast collate escape true false if column add rename replace temporary trigger function procedure execute returns merge matched call lock listen notify show copy".split(" "));
/** Both: before a parenthesis they are called. */
const CALLED = /^(?:left|right|replace|if)$/i;
/** After these comes the name of a table. */
const BEFORE_A_TABLE = /^(?:from|join|into|update|table)$/i;

/** After `for update`, `do update` and `create table`. */
const STILL = /^(?:select|lateral|values|if|not|exists|set|skip|nowait|of|as|using|table|where|concurrently)$/i;

/** A statement at once, without its grammar: in a list of hundreds of lines, and in a block until the grammar has come. The same letters at the same places, and nearly the same inks. */
export const readStatement = (text: string): Piece[][] => readSql(text.split("\n").map((line) => line.split(/('(?:''|[^'])*'|"[^"]*")/).map((part, i): Piece => ({ text: part, ink: i % 2 ? "sql-string" : undefined }))));

/** What the SQL grammar leaves plain, or takes for one of its words: tables, columns, parameters, and the functions it does not know. What stands between double quotes is a name, and between single quotes a value. */
export function readSql(lines: Piece[][]): Piece[][] {
  let table = "";
  // In `create index … on price_lists`, the table comes after `on`.
  let indexes = false;
  let cast = false;
  const keyword = (text: string): Ink => {
    indexes ||= /\b(?:index|trigger|policy)\b/i.test(text);
    const last = text.trim().split(/\s+/).at(-1) ?? "";
    table = BEFORE_A_TABLE.test(last) || (indexes && /^on$/i.test(last)) ? last.toLowerCase() : "";
    return "sql-keyword";
  };
  // `from now()` is no table, and `into mail (subject)` is one.
  const named = (called: boolean): Ink => { const is = table && !(called && /^(?:from|join)$/.test(table)); table = ""; return is ? "sql-table" : called ? "sql-function" : "sql-column"; };
  // Where a table is awaited, only these are not one: `from order` reads the table of orders.
  const word = (text: string, called: boolean): Ink => ((!table || STILL.test(text)) && KEYWORDS.has(text.toLowerCase()) && !(called && CALLED.test(text)) ? keyword(text) : named(called));
  return lines.map((line) =>
    line.flatMap((piece, index): Piece[] => {
      const next = line[index + 1]?.text ?? "";
      const typed = cast;
      cast = piece.text.trimEnd().endsWith("::");
      // The grammar cuts $1 in two.
      if (piece.ink === "sql-number" && line[index - 1]?.text.endsWith("$")) return [{ ...piece, ink: "sql-param" }];
      if (piece.ink === "sql-string" && /^["`]/.test(piece.text)) return [{ ...piece, ink: named(false) }];
      if (piece.ink === "sql-keyword" || piece.ink === "sql-function") {
        const text = piece.text.trim();
        // `order by`, `is not null`: only the language says two words at once. A type after `::` is one of its words too.
        return [{ ...piece, ink: /\s/.test(text) || typed ? keyword(text) : word(text, /^\s*\(/.test(next)) }];
      }
      if (piece.ink) return [piece];
      const dollar = piece.text.endsWith("$") && line[index + 1]?.ink === "sql-number";
      const text = dollar ? piece.text.slice(0, -1) : piece.text;
      const pieces = cut(text, PLAIN_SQL, ({ 0: all, groups = {} }) => [{ text: all, ink: groups.ours ? "sql-function" : groups.parameter ? "sql-param" : groups.mark ? "sql-operator" : word(all, Boolean(groups.call) || /^\s*\(/.test(next) && text.trimEnd().endsWith(all)) }]);
      return dollar ? [...pieces, { text: "$", ink: "sql-param" }] : pieces;
    }),
  );
}

const JSON_WORD = /(?<text>"(?:\\.|[^"\\])*"?)(?<named>\s*:)?|(?<number>-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)|(?<literal>true|false|null)|(?<mark>[{}[\],:]+)/gi;
/** A payload inside a line of log, at once: it is short, it may be cut, and a list has hundreds. A block of its own goes through the grammar. */
export const readJson = (text: string): Piece[] => cut(text, JSON_WORD, ({ 0: all, groups = {} }) => (groups.text ? [{ text: groups.text, ink: groups.named ? "json-key" : "json-string" }, { text: groups.named ?? "", ink: "json-mark" }] : [{ text: all, ink: groups.number ? "json-number" : groups.literal ? "json-literal" : "json-mark" }]));

/** What is written of a piece. A statement and a command of a cache are in small letters everywhere, however an app or a person typed them. */
export const written = ({ text, ink }: Piece): string => (ink === "sql-keyword" || ink === "cache-command" || (ink === "sql-function" && text === text.toUpperCase()) ? text.toLowerCase() : text);

const DECLARED = /(?<string>"[^"]*")|(?<number>-?\d+(?:\.\d+)?)|\s*(?<called>[A-Za-z_$][\w$]*(?=\())|\s*(?<word>[A-Za-z_$][\w$]*)|\s*[^\s\w"$]+\s*/g;
const KEYWORD = /^(?:import|from|true|false|null)$/;
/** What an app declared, and the few lines that declare it: `every: "15m",`. It needs no grammar, which would weigh more than the page it is on. */
export const readDeclared = (code: string): Piece[][] => code.split("\n").map((line) => cut(line, DECLARED, ({ 0: text, groups = {} }) => {
  const { string, number, called, word } = groups;
  return [{ text, ink: string ? "code-string" : number ? "code-number" : called ? "code-function" : !word ? "code-mark" : KEYWORD.test(word) ? "code-keyword" : "code-variable" }];
}));
