import { createInterface } from "node:readline/promises";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

const isOurs = (folder: string) => folder.includes("node_modules");
const onPath = () => (process.env.PATH ?? "").split(delimiter).some((folder) => folder && !isOurs(folder) && ["vigie", "vigie.cmd"].some((name) => existsSync(join(folder, name))));
/** What to type to start this again: `bunx` and `npx` run it from a folder of their own, and leave no `vigie` behind. */
export const VIGIE = isOurs(import.meta.dirname) && !onPath() ? "npx @vigiejs/cli" : "vigie";

/** What the commands print. Colours only where someone reads them: not in a file, not in a pipe, not with NO_COLOR. */
const { FORCE_COLOR, NO_COLOR, TERM } = process.env;
const isInked = FORCE_COLOR ? FORCE_COLOR !== "0" : !NO_COLOR && TERM !== "dumb" && Boolean(process.stdout.isTTY);
const inked = (code: number) => (said: string) => (isInked ? `\x1b[${code}m${said}\x1b[0m` : said);
export const [bold, dim, red, green] = [inked(1), inked(2), inked(31), inked(32)] as const;
export const ok = (said: string) => console.log(`${green("✓")} ${said}`);
export const bad = (said: string) => console.log(`${red("✗")} ${said}`);

/** With --json, one object is all that a program reads on stdout. What a person reads goes to stderr then. */
let object: Record<string, unknown> | undefined;
export function forPrograms() {
  object = {};
  console.log = (...said: unknown[]) => console.error(...said);
}
/** Adds to that object. Without --json, nobody asked. */
export const told = (part: Record<string, unknown>) => void (object && Object.assign(object, part));
export function sayObject(command: string, code: number) {
  if (object) process.stdout.write(`${JSON.stringify({ command, code, ...object })}\n`);
}
/** Where a command that this one starts prints. */
export const itsOutput = () => ["inherit", object ? 2 : "inherit", "inherit"] as ["inherit", 2 | "inherit", "inherit"];

/**
 * What a Vigie answers, as a terminal may show it. Names in it were chosen by whoever sent telemetry, and a control
 * character in one of them could move the cursor, rewrite a line above or name the window.
 */
export const plain = (text: string) => text.replace(/\r(?!\n)|(?![\t\r\n])\p{Cc}/gu, "");
export const plainly = <T>(text: string) => JSON.parse(text, (_, value: unknown) => (typeof value === "string" ? plain(value) : value)) as T;

/** Without a terminal to answer in, the answer is the one that is offered. */
export async function ask(question: string, fallback: string) {
  if (!process.stdin.isTTY) return fallback;
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await reader.question(`${question} ${dim(`(${fallback})`)} `)).trim();
  reader.close();
  return answer || fallback;
}
