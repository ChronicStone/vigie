import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The words that the code of an app writes in its addresses: `orders` and `lines` of `/orders/${id}/lines`. Only these
 * are ever said of an address (see ../known.ts), so a word that is missed here is hidden, and never the other way round.
 */
const HELD = String.raw`\$\{(?:[^{}\x60]|\x60[^\x60]*\x60|\{[^{}]*\})*\}`;
/** Comments, rules, and the three kinds of text, whichever comes first. */
const TEXTS = new RegExp(String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?<=[=(,:[!&|?{};]\s*|return\s)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/|(["'])((?:\\.|(?!\1)[^\\\n])*)\1|\x60((?:\\.|${HELD}|[^\\\x60])*)\x60`, "g");
const HOLES = new RegExp(HELD, "g");
const IMPORTED = /(?:\bfrom|\bimport|\bimport\()\s*$/;
/** What is an address, or the name of an element, without a slash in it: `path: "orders"`, `api.get("orders")`. */
const NAMED = /(?:\b(?:path|to|href|url|src|action|id|data-testid)["']?\s*[:=]\s*\{?|\b(?:get|post|put|patch|del|delete|head|fetch|request)(?:<[^()]*>)?\(\s*)$/i;
/** `useAsyncData("orders", …)`: Nuxt says what it loads by this key. */
const KEYED = /\buse\w*(?:Data|Fetch)(?:<[^()]*>)?\(\s*$/;
const BARE = /\b(?:href|src|id|data-testid)=([^\s"'`>]+)/g;
const FILE = /([^/]+\.(?:avif|gif|jpe?g|png|svg|webp))(?:\?.*)?$/i;
const WORD = /^[\p{L}_][\p{L}\p{N}_.~+-]*$/u;
const LONGEST = 48;
/** Where something of the app goes in a text. */
const HOLE = "\0";

export function wordsIn(code: string): Set<string> {
  const found = new Set<string>();
  const add = (word: string) => void (WORD.test(word) && !/\.(?:m?js|css)$/.test(word) && word.length <= LONGEST && found.add(word));
  for (const { 0: whole, 2: plain, 3: made, index } of code.matchAll(TEXTS)) {
    const text = (plain ?? made?.replace(HOLES, (inside) => {
      for (const word of wordsIn(inside.slice(2, -1))) found.add(word);
      return HOLE;
    }));
    if (!text) continue;
    const before = code.slice(Math.max(0, index - 60), index);
    if (IMPORTED.test(before)) {
      add(FILE.exec(text)?.[1] ?? "");
      continue;
    }
    // A piece of a page, as Solid, Svelte and Vue write what never changes.
    if (text.includes("<")) {
      const page = text.replace(/\\(["'`/])/g, "$1");
      if (page.length < whole.length) for (const word of wordsIn(page)) found.add(word);
      for (const [, value] of page.matchAll(BARE)) value!.split("/").forEach(add);
      continue;
    }
    if (KEYED.test(before)) {
      const [head = ""] = text.split(HOLE);
      if (/^[\p{L}_][\p{L}\p{N}_.:/-]*$/u.test(head)) found.add(head);
    }
    if (/\s|^[.@]/.test(text)) continue;
    const path = text.replace(/^[a-z]+:\/\/[^/]*|[?#].*$/gi, "");
    if (path.includes("/") || NAMED.test(before)) path.split("/").forEach(add);
  }
  return found;
}

/** Said by the file itself, at its end, so that every place in it stays where it was. */
export const saidBy = (words: Iterable<string>) => {
  const all = [...words];
  return all.length ? `\n;(globalThis[Symbol.for("vigie.words")]??=new Set)${all.map((word) => `.add(${JSON.stringify(word)})`).join("")};` : "";
};

/** Code that the app wrote, and not the styles of a component or a file that is taken as it is. */
const isOfApp = (id: string) => !/[\\/]node_modules[\\/]|^\0|[?&](?:raw|url|inline|worker|sharedworker)\b|[?&]type=style|\.(?:css|s[ac]ss|less|styl)\b/.test(id);
export const saidIn = (code: string, id: string) => (isOfApp(id) ? saidBy(wordsIn(code)) : "");

/** Those of an app whose files do not pass here when they are built. */
export function wordsUnder(folder: string): string[] {
  const found = new Set<string>();
  const into = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (/^(?:\..*|node_modules|public|dist|build|out|coverage)$/.test(entry.name)) continue;
      const path = join(at, entry.name);
      if (entry.isDirectory()) into(path);
      else if (/\.(?:[cm]?[jt]sx?|mdx?)$/.test(entry.name) && !/\.(?:test|spec|d)\./.test(entry.name)) for (const word of wordsIn(readFileSync(path, "utf8"))) found.add(word);
    }
  };
  try {
    into(folder);
  } catch {}
  return [...found];
}
