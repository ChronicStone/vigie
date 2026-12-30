/** Adds one line to a file of somebody else, at the place it belongs, and leaves the rest as it was. Null when that place is not where it usually is. */
import { type ParserPlugin, parse } from "@babel/parser";

type Node = { type: string; start: number; end: number; [key: string]: unknown };
type Edit = readonly [at: number, text: string];

const read = (source: string) => {
  const plugins: ParserPlugin[] = ["typescript", "jsx"];
  return (parse(source, { sourceType: "unambiguous", plugins }).program as unknown as { body: Node[] }).body;
};
const edited = (source: string, edits: readonly Edit[]) => edits.toSorted((a, b) => b[0] - a[0]).reduce((text, [at, added]) => text.slice(0, at) + added + text.slice(at), source);

/** Their quotes and their semicolons. */
function hand(source: string) {
  const quote = /(?:from|require\()\s*(["'])/.exec(source)?.[1] ?? /[[(:,]\s*(["'])/.exec(source)?.[1] ?? "'";
  const semi = /(?:from\s*["'][^"']+["']|require\(["'][^"']+["']\));/.test(source) ? ";" : "";
  return { quote, semi };
}
/** A text of ours, in double quotes and with semicolons, written as the file beside it is. */
export function inHandOf(beside: string, text: string) {
  const { quote, semi } = hand(beside);
  const quoted = quote === '"' ? text : text.replaceAll('"', quote);
  return semi ? quoted : quoted.replace(/;$/gm, "");
}
/** `import { name } from "…"` after the last import, or `require` in a file that has no import. */
function importing(source: string, body: readonly Node[], name: string, module: string): Edit {
  const { quote, semi } = hand(source);
  const imports = body.filter(({ type }) => type === "ImportDeclaration");
  const last = imports.at(-1);
  if (last) return [last.end, `\nimport { ${name} } from ${quote}${module}${quote}${semi}`];
  return [0, isCommon(body) ? `const { ${name} } = require(${quote}${module}${quote})${semi}\n` : `import { ${name} } from ${quote}${module}${quote}${semi}\n\n`];
}
const isCommon = (body: readonly Node[]) => body.some((each) => given(each)?.common);

/** What a file of settings gives: `export default …` or `module.exports = …`. */
function given(node: Node): { value: Node; common: boolean } | undefined {
  if (node.type === "ExportDefaultDeclaration") return { value: node.declaration as Node, common: false };
  const { expression } = node as { expression?: Node };
  if (node.type !== "ExpressionStatement" || expression?.type !== "AssignmentExpression") return undefined;
  const { object, property } = expression.left as { object?: { name?: string }; property?: { name?: string } };
  return object?.name === "module" && property?.name === "exports" ? { value: expression.right as Node, common: true } : undefined;
}

/** The object of the settings, through `defineConfig(…)`, a function that gives it, a name it was put in, or a `satisfies`. */
function settings(node: Node | undefined, body: readonly Node[], deep = 0): Node | undefined {
  if (!node || deep > 8) return undefined;
  const on = (next: unknown) => settings(next as Node | undefined, body, deep + 1);
  switch (node.type) {
    case "ObjectExpression": return node;
    case "CallExpression": return on((node.arguments as Node[])[0]);
    case "TSSatisfiesExpression": case "TSAsExpression": case "ParenthesizedExpression": return on(node.expression);
    case "ArrowFunctionExpression": case "FunctionExpression": return on(node.body);
    case "BlockStatement": return on((node.body as Node[]).findLast(({ type }) => type === "ReturnStatement")?.argument);
    case "Identifier":
      return on(body.flatMap((each) => (each.type === "VariableDeclaration" ? (each.declarations as { id: { name?: string }; init?: Node }[]) : [])).find(({ id }) => id.name === node.name)?.init);
    default: return undefined;
  }
}

/** One more at the end of a list of the settings. The list is made when there is none. */
function added(source: string, list: string, item: string): readonly Edit[] | null {
  const body = read(source);
  const object = settings(body.map(given).find(Boolean)?.value, body);
  if (!object) return null;
  const properties = object.properties as { key?: { name?: string; value?: string }; value?: Node; start: number }[];
  const own = properties.find(({ key }) => (key?.name ?? key?.value) === list)?.value;
  if (!own) {
    const [next] = properties;
    // Written like the others: on lines of their own, or all on one.
    const lead = next ? source.slice(object.start + 1, next.start) : " ";
    return [[object.start + 1, `${lead}${list}: [${item}]${next ? "," : " "}`]];
  }
  if (own.type !== "ArrayExpression") return null;
  const last = (own.elements as (Node | null)[]).at(-1);
  if (!last) return [[own.start + 1, item]];
  const lineOf = (at: number) => source.lastIndexOf("\n", at);
  const apart = lineOf(last.start) !== lineOf(own.start) ? `\n${/^[ \t]*/.exec(source.slice(lineOf(last.start) + 1))![0]}` : " ";
  return [[last.end, `,${apart}${item}`]];
}

/** What a person reads on a button may name somebody, so it is sent when the app asks for it and not before. */
const QUIET = "{ texts: false }";

/** `plugins: [react(), vigie({ texts: false })]`: after the plugin of the framework, which is there already. */
export function inVite(source: string): string | null {
  if (source.includes("@vigiejs/web")) return source;
  const edits = added(source, "plugins", `vigie(${QUIET})`);
  return edits && edited(source, [...edits, importing(source, read(source), "vigie", "@vigiejs/web/vite")]);
}

/** `modules: ['@vigiejs/web/nuxt']`, and `vigie: { texts: false }` under it. */
export function inNuxt(source: string): string | null {
  if (source.includes("@vigiejs/web")) return source;
  const { quote } = hand(source);
  const edits = added(source, "modules", `${quote}@vigiejs/web/nuxt${quote}`);
  if (!edits) return null;
  const listed = edited(source, edits);
  const { properties } = settings(read(listed).map(given).find(Boolean)?.value, read(listed)) as unknown as { properties: { key?: { name?: string }; start: number; end: number }[] };
  const list = properties.find(({ key }) => key?.name === "modules");
  if (!list || properties.some(({ key }) => key?.name === "vigie")) return listed;
  const lead = /\n[ \t]*$/.exec(listed.slice(0, list.start))?.[0] ?? " ";
  return edited(listed, [[list.end, `,${lead}vigie: ${QUIET}`]]);
}

/** `export default withVigie(…, { texts: false })`, around what was there. */
export function inNext(source: string): string | null {
  if (source.includes("@vigiejs/web")) return source;
  const body = read(source);
  const value = body.map(given).find(Boolean)?.value;
  if (!value || value.type === "FunctionDeclaration" || value.type === "ClassDeclaration") return null;
  return edited(source, [[value.start, "withVigie("], [value.end, `, ${QUIET})`], importing(source, body, "withVigie", "@vigiejs/web/next")]);
}

/** How a script starts a program of the app: `node …`, `tsx watch …`, `bun run src/index.ts`, also after `NODE_ENV=production`. */
const STARTS = /^(\s*(?:cross-env\s+)?(?:\w+=\S+\s+)*)(?:(node|tsx)(\s+watch)?|(bun)(\s+run(?=\s+(?:--[\w-]+\s+)*\S+\.[cm]?[jt]sx?\b)|(?!\s+(?:run|install|x|build|test|add)\b)))\s+(?!--version)/;
/** Starts Node with one more module: `node --import … server.js`. Bun calls it `--preload`. What it does not know stays as it is. */
export function inScript(script: string): string {
  if (script.includes("@vigiejs/sdk/register")) return script;
  // The last one is the app. What goes before makes it ready: a build, or the tables of its database.
  const [, ready = "", last = script] = /^(.*(?:&&|;))(.*)$/s.exec(script) ?? [];
  return ready + last.replace(STARTS, (_, before: string, node = "", watch = "", bun = "", run = "") => `${before}${node}${watch}${bun}${run} ${bun ? "--preload" : "--import"} @vigiejs/sdk/register `);
}

/** `VigieModule.forRoot({ definitions: () => import('./vigie.js') })`, when nothing else was said there. */
export function inNest(source: string): string | null {
  if (/VigieModule\.forRoot\([^;]*\bdefinitions:/.test(source)) return source;
  if (!/VigieModule\.forRoot\(\s*\)/.test(source)) return null;
  const { quote } = hand(source);
  return source.replace(/VigieModule\.forRoot\(\s*\)/, `VigieModule.forRoot({ definitions: () => import(${quote}./vigie.js${quote}) })`);
}

/** How a file asks for others. Undefined: it asks for none, and what is around it decides. */
export function wayOf(file: string, source: string): "import" | "require" | undefined {
  if (/\.c[jt]s$/.test(file)) return "require";
  if (/\.m[jt]s$/.test(file)) return "import";
  let kinds: string[] = [];
  try {
    kinds = read(source).map(({ type }) => type);
  } catch {
    // Not something that can be read.
  }
  if (kinds.some((type) => /^(?:Import|Export)/.test(type))) return "import";
  return /\brequire\s*\(|\bmodule\.exports\b|\bexports\./.test(source) ? "require" : /\.tsx?$/.test(file) ? "import" : undefined;
}

/** What a file says for these names in any of its objects, as it is written there. The first of each. */
export function valuesIn(source: string, names: readonly string[]): Record<string, string | undefined> {
  const found: Record<string, string> = {};
  const look = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(look);
    if (!node || typeof node !== "object" || !("type" in node)) return;
    const { type, key, value } = node as Node & { key?: { name?: string; value?: string }; value?: Node };
    const name = key?.name ?? key?.value;
    if (type === "ObjectProperty" && name && value && names.includes(name)) found[name] ??= source.slice(value.start, value.end);
    for (const each of Object.values(node)) look(each);
  };
  try {
    look(read(source));
  } catch {
    // Not something that can be read.
  }
  return found;
}

/** The line that the config of the Adonis package has ready. */
export const inAdonis = (source: string): string | null => (/^\s*definitions:/m.test(source) ? source : /\/\/ definitions: \(\) => import\('#vigie'\),/.test(source) ? source.replace("// definitions:", "definitions:") : null);

/** The lists of a file, without what is asked for from this module in them: `() => import("module/part")`, alone or in an object. */
export function without(source: string, module: string): string {
  const gone: (readonly [from: number, to: number])[] = [];
  const look = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(look);
    if (!node || typeof node !== "object" || !("type" in node)) return;
    const { type, elements } = node as Node & { elements?: (Node | null)[] };
    if (type === "ArrayExpression") {
      for (const each of elements!) {
        if (!each || !["ArrowFunctionExpression", "ObjectExpression"].includes(each.type) || !source.slice(each.start, each.end).includes(module)) continue;
        // With the comma after it and the line it was on.
        const [, after] = /^((?:\s*,)?(?:[ \t]*(?:\n|(?=\S)))?)/.exec(source.slice(each.end))!;
        // The last of a line has its comma before it.
        const before = (after!.endsWith("\n") ? /[ \t]*$/ : after!.includes(",") ? /$/ : /(?:,\s*)?$/).exec(source.slice(0, each.start))![0].length;
        gone.push([each.start - before, each.end + after!.length]);
      }
    }
    for (const each of Object.values(node)) look(each);
  };
  try {
    look(read(source));
  } catch {
    // Not something that can be read.
  }
  return gone.toSorted((a, b) => b[0] - a[0]).reduce((text, [from, to]) => text.slice(0, from) + text.slice(to), source);
}
