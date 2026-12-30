/** The names of before 2.4, written as those of today in a file of somebody else. All else in it stays as it was, to the space. */
import { type ParserPlugin, parse } from "@babel/parser";

type Node = { type: string; start: number; end: number; [key: string]: unknown };
type Named = Node & { name: string };
type Edit = { from: number; to: number; text: string };

/** What gives `vigie`. An adapter gives the whole of the SDK. */
const SDK = /^@vigiejs\/(?:sdk(?:\/worker)?|adonis|nestjs)$/;
const NOW: Readonly<Record<string, string>> = {
  action: "defineAction", alert: "defineAlert", component: "component", entity: "defineEntity", error: "defineError", event: "defineEvent", flow: "defineFlow",
  job: "defineJob", link: "link", project: "defineProject", route: "defineRoute", screen: "defineScreen",
};
/** Whether it is worth reading. */
export const mayBeOld = (source: string) => /\bVigie\b[\s\S]*\binterface\b/.test(source) || (source.includes("@vigiejs/") && new RegExp(`\\.\\s*(?:${Object.keys(NOW).join("|")})\\b`).test(source));

const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && typeof (value as Node).type === "string";
function* within(node: Node): Generator<{ node: Node; parent: Node; key: string }> {
  for (const [key, held] of Object.entries(node)) for (const one of Array.isArray(held) ? held : [held]) if (isNode(one)) { yield { node: one, parent: node, key }; yield* within(one); }
}
/** The names that a pattern gives: `a`, `{ a, b: c = d }`, `[e, ...f]`. */
function* namesOf(pattern: unknown): Generator<string> {
  if (Array.isArray(pattern)) { for (const one of pattern) yield* namesOf(one); return; }
  if (!isNode(pattern)) return;
  if (pattern.type === "Identifier") yield (pattern as Named).name;
  else yield* namesOf(pattern.properties ?? pattern.elements ?? (pattern.type === "ObjectProperty" ? pattern.value : (pattern.left ?? pattern.argument ?? pattern.parameter)));
}
/** What is said beside code that goes, to put before what takes its place. */
const COMMENT = /\/\*[\s\S]*?\*\/|\/\/.*/g;
const remarks = (code: string) => (code.match(COMMENT) ?? []).map((one) => `${one}${one.startsWith("//") ? "\n" : " "}`).join("");
const isVigie = (node: Node) => node.type === "TSModuleDeclaration" && (node.id as Named).name === "Vigie";

/**
 * The file as it is written today, or undefined when nothing in it is old. `sdk` is the package that the app has: what a file
 * without an import says of the names of an app is said to that one.
 */
export function renamed(source: string, sdk = "@vigiejs/sdk"): string | undefined {
  if (!mayBeOld(source)) return undefined;
  const plugins: ParserPlugin[] = [["typescript", {}], "decorators-legacy", "explicitResourceManagement"];
  const read = (more: ParserPlugin[]) => parse(source, { sourceType: "unambiguous", plugins: [...plugins, ...more] }).program as unknown as Node & { body: Node[] };
  let program: ReturnType<typeof read>;
  // `<T>(x)` is a type in a .ts file and a tag in a .tsx one.
  try { program = read(["jsx"]); } catch { try { program = read([]); } catch { return undefined; } }
  const all = [...within(program)];
  const edits: Edit[] = [];
  const imports = program.body.filter((one) => one.type === "ImportDeclaration");
  const from = (one: Node) => (one.source as { value?: string } | undefined)?.value ?? "";
  const isWritten = (name: string) => all.some(({ node, parent, key }) => node.type === "Identifier" && (node as Named).name === name && !(parent.type === "MemberExpression" && key === "property" && !parent.computed) && !(parent.type === "ObjectProperty" && key === "key" && !parent.shorthand) && !(parent.type === "ImportSpecifier"));

  // ── vigie.alert(…) is defineAlert(…) ──
  for (const given of imports.filter((one) => SDK.test(from(one)) && one.importKind !== "type")) {
    const specifiers = given.specifiers as (Node & { local: Named; imported?: Named })[];
    const vigie = specifiers.find(({ imported }) => imported?.name === "vigie");
    if (!vigie) continue;
    const { name } = vigie.local;
    // Somewhere in this file it is something else: a person tells them apart better.
    if (all.some(({ node }) => [node.type === "VariableDeclarator" || /Function|Class|TSEnum/.test(node.type) ? node.id : undefined, node.params, node.type === "CatchClause" ? node.param : undefined].some((one) => [...namesOf(one)].includes(name)))) continue;
    const uses = all.filter(({ node, parent, key }) => node.type === "Identifier" && (node as Named).name === name && parent.type !== "ImportSpecifier" && !(parent.type === "MemberExpression" && key === "property" && !parent.computed) && !(parent.type === "ObjectProperty" && key === "key" && !parent.shorthand));
    const old = uses.filter(({ parent, key }) => parent.type === "MemberExpression" && key === "object" && !parent.computed && Object.hasOwn(NOW, (parent.property as Named).name));
    if (!old.length) continue;
    const words = new Map<string, string>();
    for (const { parent } of old) {
      const now = NOW[(parent.property as Named).name]!;
      const has = specifiers.find(({ imported }) => imported?.name === now)?.local.name;
      // A name that the file has for something else stays its own.
      const word = words.get(now) ?? has ?? (isWritten(now) || imports.some((one) => (one.specifiers as { local: Named }[]).some(({ local }) => local.name === now)) ? `vigie${now.charAt(0).toUpperCase()}${now.slice(1)}` : now);
      if (!has) words.set(now, word);
      edits.push({ from: parent.start, to: parent.end, text: remarks(source.slice(parent.start, parent.end)) + word });
    }
    const added = [...words].map(([now, word]) => (now === word ? now : `${now} as ${word}`)).toSorted((a, b) => a.localeCompare(b)).join(", ");
    if (uses.length > old.length) { if (added) edits.push({ from: vigie.start, to: vigie.start, text: `${added}, ` }); }
    else if (added) edits.push({ from: vigie.start, to: vigie.end, text: added });
    else if (specifiers.length > 1) {
      const at = specifiers.indexOf(vigie);
      edits.push(at ? { from: specifiers[at - 1]!.end, to: vigie.end, text: "" } : { from: vigie.start, to: specifiers[1]!.start, text: remarks(source.slice(vigie.start, specifiers[1]!.start)) });
    }
  }

  // ── declare global { namespace Vigie { … } } is declare module "@vigiejs/sdk" { … } ──
  const home = imports.map(from).find((one) => SDK.test(one) && one !== "@vigiejs/sdk/worker") ?? sdk;
  const quote = /from\s*(["'])/.exec(source)?.[1] ?? '"';
  let isMoved = false;
  const move = (whole: Node, spaces: readonly Node[]) => {
    const inside = spaces.map((space, at) => {
      const { start, end } = space.body as Node;
      const [text, of, deep] = [source.slice(start + 1, end - 1), indentAt(source, whole.start), indentAt(source, space.start)];
      // What is said before it, inside `declare global`.
      const before = whole === space ? [] : (source.slice(at ? spaces[at - 1]!.end : (whole.body as Node).start + 1, space.start).match(COMMENT) ?? []);
      return `${before.map((one) => `\n${of}  ${one}`).join("")}${deep.length > of.length ? text.replaceAll(new RegExp(`^${deep.slice(of.length)}`, "gm"), "") : text}`;
    });
    edits.push({ from: whole.start, to: whole.end, text: `declare module ${quote}${home}${quote} {${inside.join("").replace(/\s*$/, inside.join("").includes("\n") ? `\n${indentAt(source, whole.start)}` : " ")}}` });
    isMoved = true;
  };
  const isModule = program.body.some(({ type }) => /^(?:Import|Export)/.test(type));
  // An import would make it a module, and what else it says to everybody would be its own.
  const isOfAll = !isModule && program.body.some((one) => !isVigie(one));
  if (!isOfAll) for (const one of program.body) {
    if (isVigie(one) && one.declare) move(one, [one]);
    else if (one.type === "TSModuleDeclaration" && (one.global || (one.id as Named).name === "global")) {
      const held = (one.body as Node & { body: Node[] }).body;
      // What else it says to everybody stays there.
      if (held.length && held.every(isVigie)) move(one, held);
    }
  }
  // Only a module adds to a module. Without it, this would take its place.
  if (isMoved && !isModule) { const at = program.body[0]!.start; edits.push({ from: at, to: at, text: `import ${quote}${home}${quote};\n\n` }); }
  if (!edits.length) return undefined;
  return edits.toSorted((a, b) => b.from - a.from || b.to - a.to).reduce((text, edit) => text.slice(0, edit.from) + edit.text + text.slice(edit.to), source);
}
const LEFT = new RegExp(`\\bvigie\\s*\\??\\.\\s*(${Object.keys(NOW).join("|")})\\s*[(<]`);
/** What a file still says as before once it was read, for a person to change. */
export function left(source: string): string | undefined {
  const code = source.replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*/g, "");
  const old = code.includes("@vigiejs/") && LEFT.exec(code)?.[1];
  if (old) return `vigie.${old} is ${NOW[old]} now.`;
  if (/\bnamespace\s+Vigie\b/.test(code)) return 'namespace Vigie is declare module "@vigiejs/sdk" now, in a file of its own.';
  return undefined;
}
const indentAt = (source: string, at: number) => /^[ \t]*/.exec(source.slice(source.lastIndexOf("\n", at - 1) + 1, at))![0];
