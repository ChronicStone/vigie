/**
 * What a page draws by hand while the kit has it. Each habit is counted in each file, and today's count is the most there may ever be: kit-only.json.
 * Did it go down? `bun run kit:count` writes the new numbers. It never writes a higher one: a new row by hand has no number to hide behind.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const web = join(import.meta.dir, "../../web/src");
const kept = join(import.meta.dir, "kit-only.json");
export type Counts = Record<string, Record<string, number>>;

/** Four widths change the layout: a phone, half blocks, the menu of Settings, the icons of the places. */
const WIDTHS = new Set(["600", "601", "860", "861", "900", "901", "1180", "1181"]);
type Rule = { selector: string; body: string; around: string };
/** Every rule of a sheet, with the @media and the parents it is in. */
function rulesOf(css: string): Rule[] {
  const rules: Rule[] = [];
  const open: string[] = [];
  let text = "";
  for (const letter of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (letter === "{") { open.push(text.trim()); text = ""; }
    else if (letter === "}") { const selector = open.pop() ?? ""; if (text.trim()) rules.push({ selector, body: text.trim(), around: open.join(" ") }); text = ""; }
    else text += letter;
  }
  return rules;
}
const rule = (holds: (rule: Rule) => boolean) => (css: string) => rulesOf(css).filter(holds).length;
const seen = (pattern: RegExp) => (code: string) => code.match(pattern)?.length ?? 0;

/** The kit, the lib and what asks the server are under everybody. The shell and the question (one control for a chart, an alert and Explore) are under the areas, the areas under the routes. */
/** The floor under every page. ".." is out of the web: what the server or the SDK shares with it. */
const GROUND = new Set(["lib", "fns", ".."]);
const SHARED = new Set(["shell", "question"]);
const areaOf = (file: string) => (file.includes("/") ? file.split("/")[0]! : "routes");
function strays(code: string, file: string) {
  const from = areaOf(file);
  return [...code.matchAll(/^(?:import|export) (?!type )[^;]*?from "([^"]+)"/gm)].filter(([, path]) => {
    const to = path!.startsWith("@web/") ? path!.slice(5).split("/")[0]! : path!.startsWith("..") ? join(file, "..", path!).split("/")[0]! : from;
    // A route has no look of its own: it wears the one of its area.
    if (to === from || from === "routes") return false;
    if (path!.endsWith(".css")) return true;
    if (GROUND.has(to)) return false;
    if (from === "lib" || from === "kit") return true;
    return to !== "kit" && (SHARED.has(from) || !SHARED.has(to));
  }).length;
}

export const HABITS: { id: string; /** What is there. */ says: string; /** What to take instead. */ use: string; of: "css" | "code"; count: (text: string, file: string) => number }[] = [
  { id: "row", says: "a row drawn by hand", use: "<Line> in <Lines>, or <Table>", of: "css", count: rule(({ body }) => /padding[^;]*--k-edge/.test(body) && /display:\s*(grid|flex)/.test(body) && /height[^;]*(--k-row|\d\dpx)/.test(body)) },
  { id: "hover", says: "the ground of a row under the pointer", use: "<Line> or <Table>", of: "css", count: rule(({ selector, body }) => /:hover/.test(selector) && /background[^;]*--k-hover/.test(body)) },
  { id: "chosen", says: "the ground of a chosen row", use: "<Line isOn> or <Table selected>", of: "css", count: rule(({ selector, body }) => /--k-selected/.test(body) && /aria-(selected|pressed|checked)|data-(picked|on)/.test(selector)) },
  { id: "focus", says: "a focus ring", use: "a piece of the kit: each has its own", of: "css", count: rule(({ selector, body }) => /:focus-visible/.test(selector) && /outline:\s*2px/.test(body)) },
  { id: "heads", says: "the heads of columns", use: "<Table>", of: "css", count: rule(({ body }) => /--k-row-head/.test(body) && /muted/.test(body)) },
  { id: "bar", says: "a bar on a track", use: "<Meter>, <Shares> or <Timeline>", of: "css", count: rule(({ body }) => /background:[^;]*(--k-fill|--k-data-|--hue|--step|--tone)/.test(body) && /height:\s*(\d+px|100%)|inset/.test(body)) },
  { id: "square", says: "a small square", use: "<Squares> or <Legend>", of: "css", count: rule(({ body }) => /width:\s*(var\(--k-mark\)|[68]px|1[024]px)/.test(body) && /height:\s*(var\(--k-mark\)|[68]px|1[024]px)/.test(body)) },
  { id: "button", says: "a button made bare", use: "<Button>, <IconButton> or <Line onPress>", of: "css", count: rule(({ body }) => /border:\s*0/.test(body) && /background:\s*none/.test(body)) },
  { id: "scroll", says: "a scroll of its own", use: "<Split> or <Table>", of: "css", count: rule(({ body }) => /scrollbar-width/.test(body)) },
  { id: "mono", says: "letters of code", use: "<Name>, <Ident> or <Code>", of: "css", count: rule(({ body }) => /--k-mono/.test(body)) },
  { id: "underline", says: "the line under a link", use: "<Name>", of: "css", count: rule(({ body }) => /text-underline-offset/.test(body)) },
  { id: "title", says: "a title", use: "<Block>, <ObjectHeader> or <Head>", of: "css", count: rule(({ body }) => /--k-weight-name/.test(body)) },
  { id: "width", says: "a width that changes the layout and is none of the four", use: "600, 860, 900 or 1180, or a container", of: "css", count: (css) => [...css.matchAll(/@media[^{]*?(?:max|min)-width:\s*(\d+)px/g)].filter(([, width]) => !WIDTHS.has(width!)).length },
  { id: "moves", says: "an animation of its own", use: "nothing: each piece waits and arrives by itself", of: "css", count: seen(/@keyframes/g) },
  { id: "format", says: "a number or a date written by hand", use: "lib/say.ts", of: "code", count: seen(/new Intl\.(NumberFormat|DateTimeFormat)|\bIntl\.(NumberFormat|DateTimeFormat)\([^)]*\)\.format|\.toLocale\w*String\(|\.toFixed\(/g) },
  { id: "plural", says: "one or many, by hand", use: "say.times", of: "code", count: seen(/=== 1 \?/g) },
  { id: "address", says: "an address written by hand", use: "toOf of lib/subject.ts, or <Name>", of: "code", count: seen(/encodeURIComponent\(/g) },
  { id: "patch", says: "the address of a page changed through a cast", use: "useAddress(Route)", of: "code", count: seen(/useStep\(\) as\b|\bas never\b/g) },
  { id: "shape", says: "a grey shape while it waits", use: "`waiting`, with the same pieces", of: "code", count: seen(/\bshape=/g) },
  { id: "style", says: "a style in the page", use: "a piece that takes the fact, not the look", of: "code", count: seen(/\bstyle=\{/g) },
  { id: "raw", says: "a <button> or a drawing of its own", use: "<Button>, <Line onPress>, or a drawing of the kit", of: "code", count: seen(/<(button|svg|input|select|textarea|table)\b/g) },
  { id: "pointer", says: "a gesture of its own", use: "<Chart onZoom>, <Table> or <Lines>", of: "code", count: seen(/\bonPointer\w+=|\bonKeyDown=/g) },
  { id: "copy", says: "a copy of its own", use: "<CopyButton>", of: "code", count: seen(/navigator\.clipboard/g) },
  { id: "sentence", says: "a title that is a sentence", use: "the name of the thing, one to three words, and its state in a <Tag>", of: "code", count: seen(/<(?:Block|Card|Figures|Head)\b[^<]*?\btitle="(?:[^"\s]+\s+){3,}[^"]*"|\bheader: "(?:[^"\s]+\s+){3,}[^"]*"/g) },
  { id: "asleep", says: "a main button that does not answer", use: "a press that says what is missing; `working` while it is sent", of: "code", count: seen(/<Button\b[^<]*?kind="primary"[^<]*?\bdisabled=\{(?![^}]*(?:isPending|working))/g) },
  { id: "layer", says: "something taken from a floor above, or from another area", use: "the kit or the lib: what two areas share goes down", of: "code", count: strays },
];
/** The demo of the kit draws its own scenery, and one area is the library of a project: neither is a page. */
const isOut = (file: string) => file.startsWith("kit/page/") || file === "routeTree.gen.ts";

/** A drawing of one page and of no other: it puts its marks where the answer says and follows the pointer, so it has places, an <svg> and gestures of its own. Its colours, its words and its waits come from the kit as everywhere. */
const DRAWINGS: Record<string, string> = {
  "map/block.tsx": "the blocks of the map", "map/stage.tsx": "the canvas they stand on, moved by the hand", "map/coming.tsx": "the same boxes, waiting", "events/dots.tsx": "one mark for each event",
  "traces/lane.tsx": "the steps of a trace on its time", "traces/field.tsx": "the traces of a period, one dot each", "traces/proof.tsx": "one step among all the times it ran",
  "access/lamp.module.css": "what was shared, in the light of the lamp",
  "map/map.module.css": "the blocks of the map, and the canvas they stand on", "traces/trace.module.css": "the steps of a trace on its time",
  "boards/hands.tsx": "the charts under the hand, and the lines that are pulled", "boards/sheet.tsx": "the places of a dashboard", "boards/phone.tsx": "what comes first on a phone, taken in the hand",
};
const PLACED = new Set(["style", "raw", "pointer"]);
/** And the sheet of one says how its boxes look: under the pointer, chosen, reached by the keyboard. */
const WORN = new Set(["hover", "chosen", "focus", "heads", "bar", "button", "scroll", "title"]);

/** What a tag of the page prints: the thing between `<span …>` and what closes it. */
const TAG = String.raw`<(?:span|b|i|em|small|strong|p|div|h1|h2|h3|li|dt|dd|td|th|time|code|a|label|mark|s|u)(?:\s(?:[^<>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)?>`;
const CODED = "route|method|job|queue|host|hostname|statement|sql|query|version|release|sha|commit|email|path|url|origin|file|entry|call|event|field|metric|kind|topic|handler|hash|trace|traceId|address|id|key|worker|service|provider|table|column|cron|schedule";
/** A route, a method, SQL, a dotted name, a host, an e-mail, written in the page itself. */
const WRITTEN = String.raw`(?:GET|POST|PUT|PATCH|DELETE|HEAD) \S+|/[\w:*-]+(?:/[\w:.*-]+)*|(?:[a-z][\w-]*\.)+[a-z][\w-]*|[\w.+-]+@[\w.-]+|(?:[Ss][Ee][Ll][Ee][Cc][Tt]|insert into|INSERT INTO|update|UPDATE|delete from|DELETE FROM) \w[^<{]*`;
const PLAIN = [new RegExp(`${TAG}\\{(?:\\w+[?!]?\\.)*(?:${CODED})!?\\}`, "g"), new RegExp(`${TAG}\\{(?:labelOf|partOf|shortRelease|titleOfStatement|hostOf|tidySql)\\([^{}<>]*\\)\\}`, "g"), new RegExp(`${TAG}(?:\\{["'\`])?(?:${WRITTEN})(?:["'\`]\\})?</`, "g")];
/** Names of code that a page prints by itself, in the ink of words. A piece of the kit reads what it is given: a page that prints one in a tag of its own says <Read>, <Ident> or <Recorded>. */
export const plainNames = (code: string): string[] => PLAIN.flatMap((pattern) => [...code.matchAll(pattern)].map(([all]) => all));
export const pages = () => readdirSync(web, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".tsx") && !file.startsWith("kit/page/")).map((file) => [file, readFileSync(join(web, file), "utf8")] as const);

export function countAll(): Counts {
  const files = readdirSync(web, { recursive: true, encoding: "utf8" }).filter((file) => /\.(css|tsx?)$/.test(file) && !isOut(file)).toSorted();
  const counts: Counts = Object.fromEntries(HABITS.map(({ id }) => [id, {}]));
  for (const file of files) {
    const [text, of] = [readFileSync(join(web, file), "utf8"), file.endsWith(".css") ? "css" : "code"] as const;
    for (const habit of HABITS) {
      // The kit is where these are drawn, and the lib where they are written. Only the floors are for them too.
      if (habit.of !== of || (/^(kit|lib)\//.test(file) && habit.id !== "layer") || ((PLACED.has(habit.id) || WORN.has(habit.id)) && file in DRAWINGS)) continue;
      const n = habit.count(text, file);
      if (n > 0) counts[habit.id]![file] = n;
    }
  }
  return counts;
}
export const ceilings = (): Counts => JSON.parse(readFileSync(kept, "utf8")) as Counts;

if (import.meta.main) {
  const [now, was] = [countAll(), process.argv.includes("--first") ? null : ceilings()];
  const next: Counts = {};
  for (const { id } of HABITS) next[id] = Object.fromEntries(Object.entries(now[id]!).flatMap(([file, n]) => { const most = was ? Math.min(n, was[id]?.[file] ?? 0) : n; return most > 0 ? [[file, most]] : []; }));
  writeFileSync(kept, `${JSON.stringify(next, null, 1)}\n`);
  for (const { id, says } of HABITS) console.log(String(Object.values(next[id]!).reduce((sum, n) => sum + n, 0)).padStart(5), says);
}
