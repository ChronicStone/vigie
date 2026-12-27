import { z } from "zod";
import { permissionForCustom } from "../../access/tools.ts";
import { runConsole } from "../../api/metrics.ts";
import { registry } from "../../extensions/index.ts";
import { scopeIn } from "../search.ts";
import { type Call, type Tool, tool } from "../tool.ts";

const LONGEST_LIST = 50;
const sqlHere = (call: Call) => async (sql: string) => (await runConsole({ ...scopeIn(call), sql })).rows;

/** The arguments a definition asks for. V1 let a wrong name through, and the tool answered as if nobody had filtered. */
function inputOf(schema: Record<string, unknown> | undefined): z.ZodObject {
  if (!schema) return z.strictObject({});
  try {
    const read = z.fromJSONSchema({ ...schema, type: "object", additionalProperties: false } as never);
    if (read instanceof z.ZodObject) return read;
  } catch {
    // A schema this reader does not know is left for the tool itself to check.
  }
  return z.looseObject(Object.fromEntries(Object.keys((schema.properties as object | undefined) ?? {}).map((name) => [name, z.unknown().optional()])));
}

/** Tools and pages the project wrote in its definitions. */
export const written = (): Tool[] => [
  ...registry.tools.map((custom) => {
    const changes = custom.scope === "write";
    return tool({
      name: custom.name,
      about: custom.description,
      needs: permissionForCustom(custom.scope),
      ...(changes && { change: (args: Record<string, unknown>) => ({ says: `Run "${custom.name}", written in ${custom.file}`, items: Object.entries(args).map(([name, value]) => `${name}: ${JSON.stringify(value)}`) }) }),
      input: inputOf(custom.input),
      run: async (args, call) => ({ data: await custom.run({ env: call.environment, sql: sqlHere(call) }, args) }),
    });
  }),
  ...registry.pages.map((page) =>
    tool({
      name: `page.${page.id}`,
      about: `The page "${page.title}" as data: its numbers and tables.`,
      input: z.strictObject({}),
      async run(_, call) {
        const read = sqlHere(call);
        const found: { says: string; rows: unknown[] }[] = [];
        const visit = async (block: { b?: string; children?: unknown[]; sql?: string; title?: string }): Promise<void> => {
          if (block.b === "row") for (const child of block.children ?? []) await visit(child as typeof block);
          else if (block.sql) found.push({ says: block.title ?? "", rows: (await read(block.sql)).slice(0, LONGEST_LIST) });
        };
        for (const block of page.layout) await visit(block);
        return { data: { says: page.title, parts: found }, notes: found.some(({ rows }) => rows.length === LONGEST_LIST) ? [`${LONGEST_LIST} rows of each part at most.`] : undefined };
      },
    }),
  ),
];
