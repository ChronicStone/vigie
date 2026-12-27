import { parse } from "@babel/parser";

/**
 * What is written above a definition, which is the same text that an editor shows. Read from the syntax alone: nothing is
 * run, and no type is worked out. What it cannot find it leaves out: a field spread from another file, a draft kept in a const.
 */
export type Comments = Record<string, { /** Where it is, from 1. */ line: number; description?: string; fields: Record<string, string> }>;

type Node = { type: string; start: number; loc: { start: { line: number } } } & Record<string, any>;
const NOUNS = /^(flow|alert|action|entity)$/;
const SECTION: Record<string, string> = { flow: "flows", alert: "alerts", action: "actions", entity: "entities" };
const LONGEST = 200;

/** The first sentence, without its tags and links. */
function sentence(raw: string): string | undefined {
  const text = raw.replace(/^\*+|\*+$/g, "").replace(/^\s*\* ?/gm, "").split(/^\s*@/m)[0]!.replace(/\{@link\s+([^}\s|]+)[^}]*\}/g, "$1").replace(/\s+/g, " ").trim();
  return (/^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text).slice(0, LONGEST) || undefined;
}
/** Without what only says its type. */
const bare = (node: Node | undefined): Node | undefined => (node && /^(TSAsExpression|TSSatisfiesExpression|ParenthesizedExpression|TSNonNullExpression)$/.test(node.type) ? bare(node.expression as Node) : node);
const nameOf = (property: Node): string => String(property.key.name ?? property.key.value);
const called = (callee: Node): string => String(callee.type === "MemberExpression" ? callee.property.name : callee.name);

/** By section and name: "events/checkout.paid", "flows/order". A file that cannot be read has none. */
export function commentsOf(file: string, code: string): Comments {
  let ast: Node;
  try {
    ast = parse(code, { sourceType: "module", errorRecovery: true, plugins: ["estree", "decorators", "explicitResourceManagement", ...(file.endsWith("x") ? ["jsx" as const] : []), ...(/\.[cm]?tsx?$/.test(file) ? ["typescript" as const] : [])] }) as unknown as Node;
  } catch {
    return {};
  }
  const blocks = (ast.comments as { type: string; value: string; start: number; end: number }[]).filter(({ type, value }) => type === "CommentBlock" && value.startsWith("*"));
  /** The nearest one that ends right above it: nothing between them but space and other comments. */
  const above = (node: Node) => {
    const near = blocks.findLast(({ end }) => end <= node.start);
    return near && !code.slice(near.end, node.start).replace(/\/\/.*|\/\*[^]*?\*\//g, "").trim() ? sentence(near.value) : undefined;
  };
  const consts = new Map<string, Node>();
  const found: Comments = {};

  function fieldsOf(given: Node | undefined, into: Record<string, string> = {}) {
    let object = bare(given);
    if (object?.type === "Identifier") object = bare(consts.get(object.name as string));
    if (object?.type !== "ObjectExpression") return into;
    for (const property of object.properties as Node[]) {
      if (property.type === "SpreadElement") fieldsOf(property.argument as Node, into);
      else if (!property.computed) {
        const said = above(property);
        if (said) into[nameOf(property)] = said;
      }
    }
    return into;
  }
  function read(call: Node, statement: Node | undefined) {
    const [first, second] = call.arguments as Node[];
    if (first?.type !== "Literal" || typeof first.value !== "string") return;
    const what = called(call.callee as Node);
    const options = bare(second);
    if (what === "events" && options?.type === "ObjectExpression") {
      for (const property of options.properties as Node[]) {
        if (property.type !== "Property" || property.computed) continue;
        const draft = bare(property.value as Node);
        found[`events/${first.value}.${nameOf(property)}`] = { line: property.loc.start.line, description: above(property), fields: draft?.type === "CallExpression" ? fieldsOf(draft.arguments[0] as Node) : {} };
      }
    } else if (NOUNS.test(what) && statement) found[`${SECTION[what]}/${first.value}`] = { line: call.loc.start.line, description: above(statement), fields: {} };
  }
  function visit(node: unknown, statement?: Node) {
    if (Array.isArray(node)) return node.forEach((one) => visit(one, statement));
    if (typeof node !== "object" || node === null || typeof (node as Node).type !== "string") return;
    const here = node as Node;
    if (here.type === "VariableDeclarator" && here.id.type === "Identifier" && here.init) consts.set(here.id.name as string, here.init as Node);
    const its = /^(ExportNamedDeclaration|VariableDeclaration|ExpressionStatement)$/.test(here.type) && statement?.type !== "ExportNamedDeclaration" ? here : statement;
    if (here.type === "CallExpression") read(here, its);
    for (const [key, value] of Object.entries(here)) if (key !== "loc" && typeof value === "object") visit(value, its);
  }
  visit(ast.program);
  return found;
}
