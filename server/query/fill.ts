import { type QueryJson, type SelectionJson } from "../../sdk/json/index.ts";
import { refuse } from "./refused.ts";

type Where = "match" | "limit" | "hole";
/** What a reference stands for, or undefined when the thing on the screen does not say. */
export type Lookup = (name: string) => unknown;

/** A question about the thing on the screen, with what it says in place of each reference. */
export const fill = <T extends QueryJson | SelectionJson>(question: T, lookup: Lookup): T =>
  walk(question, "match", (name) => {
    const value = lookup(name);
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : refuse("", `Nothing here says what "${name}" is.`);
  }) as T;

/** The same question with something in every gap that suits any kind of field, to check the rest of it. */
export const suppose = <T extends QueryJson | SelectionJson>(question: T): T => walk(question, "match", (_, where) => ({ match: { missing: true }, limit: 0, hole: "" })[where]) as T;

function walk(value: unknown, where: Where, put: (name: string, where: Where) => unknown): unknown {
  if (Array.isArray(value)) return value.map((each) => walk(each, where, put));
  if (typeof value !== "object" || value === null) return value;
  if ("ref" in value && typeof value.ref === "string" && Object.keys(value).length === 1) return put(value.ref, where);
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, walk(each, LIMITS.has(key) ? "limit" : key === "value" ? "hole" : "match", put)]));
}
const LIMITS = new Set(["above", "below", "atLeast", "atMost"]);

