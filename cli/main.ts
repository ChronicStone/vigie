/** What happens around every command: how it is typed, what it ends with, and what a program reads of it. */
import { homepage, version } from "../package.json";
import { codeOf, ENDS, Misused } from "./ending.ts";
import { type Command, explain, isCommand, overview, unheard } from "./help.ts";
import { forPrograms, sayObject, told } from "./say.ts";

/** Answers with the code to end with, or with nothing when it ended well. What it is given is what came after its name. */
export type Run = (rest: readonly string[]) => Promise<number | void>;

/** What comes after "--" is another command, with words of its own. */
const ownOf = (rest: readonly string[]) => (rest.includes("--") ? rest.slice(0, rest.indexOf("--")) : rest);

export async function main(commands: Partial<Record<Command, Run>>, typed: readonly string[], only: readonly Command[] = Object.keys(commands) as Command[]): Promise<never> {
  // Who reads it may have read enough: `vigie issues | head`.
  for (const each of [process.stdout, process.stderr]) each.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
  });
  // `vigie --seed` means `vigie up --seed`.
  const [name = "up", ...given] = typed[0]?.startsWith("-") && !["-v", "--version", "-h", "--help"].includes(typed[0]) ? ["up", ...typed] : typed;
  const asks = ownOf(given);
  if (["-v", "--version", "version"].includes(name)) return end(ENDS.done, () => console.log(version));
  if (["-h", "--help", "help"].includes(name)) return end(ENDS.done, () => console.log(given[0] && isCommand(given[0]) ? explain(given[0]) : overview({ version, homepage, only })));
  if (asks.includes("--help") || asks.includes("-h")) if (isCommand(name)) return end(ENDS.done, () => console.log(explain(name)));
  if (asks.includes("--json")) forPrograms();
  const rest = [...asks.filter((each) => each !== "--json"), ...given.slice(asks.length)];
  let code: number;
  try {
    const run = isCommand(name) ? commands[name] : undefined;
    if (!run) throw new Misused(unheard(name));
    code = (await run(rest)) ?? ENDS.done;
  } catch (error) {
    code = codeOf(error);
    // An answer of the server says its status first: "400|A key can read".
    const says = error instanceof Error ? error.message.replace(/^\d{3}\|/, "") : String(error);
    told({ error: says });
    console.error(says);
  }
  return end(code, () => sayObject(name, code));
}

/** What was printed has left before this ends: a pipe takes its time. */
async function end(code: number, last: () => void): Promise<never> {
  last();
  for (const each of [process.stdout, process.stderr]) await new Promise<void>((done) => void each.write("", () => done()));
  process.exit(code);
}
