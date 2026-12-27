import { z } from "zod";
import { suggest } from "../contract/suggest.ts";
import { LISTED } from "./before.ts";
import { refuse } from "./refuse.ts";

/** What every tool understands. A tool that has no use for one still says what it assumed. */
export const EVERYWHERE = z.strictObject({
  project: z.string().optional().describe("Only when you may read several projects."),
  environment: z.string().optional().describe('Such as "prod". Default: the main one.'),
  since: z.string().optional().describe('"24h", "7d", "yesterday" or a time. Default 24h.'),
  until: z.string().optional().describe("Default: now."),
  limit: z.int().min(1).max(500).optional().describe("Most rows. Default 20."),
  size: z.int().min(1_000).max(100_000).optional().describe("Most characters in the answer. Default 24000."),
});
export type Everywhere = z.output<typeof EVERYWHERE>;

/** The names agents typed in V1. One idea, one name: the others are understood, and the answer says which name to use. */
const SYNONYMS: Record<string, { name: string; /** The name it has in a tool that lacks the first. */ or?: string; read?: (value: unknown) => unknown }> = {
  env: { name: "environment" },
  q: { name: "query" },
  traceId: { name: "id" },
  fingerprint: { name: "id" },
  fp: { name: "id" },
  minutes: { name: "since", read: (value) => `${String(value)}m` },
  // Before 2.0: what an alert watches, and what issues.mute gave.
  rule: { name: "watch", or: "id" },
};

/** Gives each argument its one name. */
export function named(given: unknown, names: readonly string[]) {
  if (given === undefined || given === null) return { args: {}, heard: [] };
  if (typeof given !== "object" || Array.isArray(given)) return refuse("The arguments must be an object.");
  const args: Record<string, unknown> = {};
  const heard: string[] = [];
  for (const [key, value] of Object.entries(given)) {
    if (value === undefined || value === null) continue;
    const synonym = names.includes(key) ? undefined : Object.hasOwn(SYNONYMS, key) ? SYNONYMS[key] : undefined;
    // A tool that takes several ids understands one.
    const called = synonym?.or && !names.includes(synonym.name) ? synonym.or : synonym?.name;
    const several = called === "id" || key === "id" ? !names.includes("id") && names.includes("ids") : false;
    const name = several ? "ids" : (called ?? key);
    if (!names.includes(name)) refuse(`There is no argument "${key}" here.`, suggest(key, names));
    if (name in args) refuse(`"${name}" is given twice, under two names. Send one.`);
    const listed = name === "what" ? LISTED[String(value)] : undefined;
    args[name] = several ? [value] : synonym?.read ? synonym.read(value) : (listed ?? value);
    if (listed) heard.push(`what "${String(value)}" was read as "${listed}"`);
    if (name !== key) heard.push(`"${key}" was read as "${name}"`);
  }
  for (const [key, value] of Object.entries(given)) if (value === null && names.includes(key) && !(key in args)) args[key] = null;
  return { args, heard };
}

/** Reads the arguments of a tool, or says what is wrong with the first one that is. */
export function read<S extends z.ZodObject>(schema: S, args: Record<string, unknown>): z.output<S> {
  // Some send null for what they leave out. Where a tool knows null, it takes something back.
  const said = Object.fromEntries(Object.entries(args).filter(([name, value]) => value !== null || (schema.shape[name] as z.ZodType | undefined)?.safeParse(null).success));
  const parsed = schema.safeParse(said, { reportInput: true });
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  const at = issue.path.join(".");
  if (issue.code === "invalid_value") return refuse(`${at}: "${String(issue.input)}" is not one of its values.`, suggest(String(issue.input), issue.values.map(String)));
  if (issue.code === "unrecognized_keys") return refuse(`There is no argument "${[at, issue.keys[0]].filter(Boolean).join(".")}" here.`, at ? undefined : suggest(issue.keys[0]!, Object.keys(schema.shape)));
  if (issue.input === undefined) return refuse(`"${at}" is missing.`, describe(schema, at));
  return refuse(`${at}: ${issue.message}.`, describe(schema, at));
}

const describe = (schema: z.ZodObject, at: string) => (schema.shape[at.split(".")[0]!] as z.ZodType | undefined)?.description;
