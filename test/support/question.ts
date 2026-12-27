import * as sdk from "../../server/builder/index.ts";
import { node } from "../../server/builder/node.ts";

/** Runs a file of definitions made of one panel or one monitor, and gives back the question in it. */
export function nodeOf(code: string): unknown {
  const made = code.match(/export const \w+ = ([\s\S]+);$/)![1]!;
  const value = new Function(...Object.keys(sdk), `return ${made}`)(...Object.values(sdk)) as { vigie: string } & Record<string, any>;
  const question = value.vigie === "dashboard" ? value.show[0].ask : value.watch;
  const { source, where, ...rest } = question[node];
  return { from: source.id, where, ...rest, ...(value.vigie === "monitor" && { ...value.when, ...value.options }) };
}
