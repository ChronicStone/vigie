import { type z } from "zod";
import { type Problem } from "../../sdk/json/index.ts";

export type Checked<T> = { ok: true; value: T } | { ok: false; problems: Problem[] };

type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T;
/** Every key present, so that one missing on either side shows: `{}` and `{ a?: 1 }` accept each other. */
type Whole<T> = T extends object ? { readonly [K in keyof T]-?: Whole<T[K]> } : T;
type Both<A, B> = [A, B] extends [B, A] ? true : false;
/** Whether two types accept the same values and know the same keys, all the way down. */
export type Same<A, B> = 0 extends 1 & A ? false : Both<Frozen<A>, Frozen<B>> extends true ? Both<Whole<A>, Whole<B>> : false;

export function checker<T>() {
  return <S extends z.ZodType>(schema: S, _same: Same<z.output<S>, T>, /** Its places are named as people name them: "monitors/late.when". */ byName = false) =>
    (value: unknown): Checked<T> => {
      const parsed = schema.safeParse(value, { reportInput: true });
      return parsed.success ? { ok: true, value: parsed.data as T } : { ok: false, problems: onePerPlace(parsed.error.issues.map((issue) => explain(issue, byName))) };
    };
}

/**
 * A union fails with the complaints of every branch, and people need one: about the branch they were writing.
 * That is the one missing the fewest keys, then the one that was right the furthest.
 */
function explain(issue: Issue, byName: boolean, above: PropertyKey[] = []): Problem {
  const path = [...above, ...issue.path];
  if (issue.code === "invalid_key" && issue.issues[0]) return explain({ ...issue.issues[0], path: [] }, byName, path);
  if (issue.code === "invalid_union" && !issue.message.includes("known here") && !issue.message.startsWith("Something is missing")) {
    const branch = issue.errors.toSorted((a, b) => count(a, missing) - count(b, missing) || furthest(b) - furthest(a) || a.length - b.length)[0];
    if (branch?.length) return explain(branch.toSorted((a, b) => rank(b) - rank(a))[0]!, byName, path);
  }
  const [says = "", fix] = missing(issue) && !issue.message.endsWith(".") ? ["This is missing."] : issue.code === "invalid_type" ? [issue.input === undefined ? "This is missing." : `This takes ${/^[aeiou]/.test(issue.expected) ? "an" : "a"} ${issue.expected === "string" ? "text" : issue.expected}, and got ${JSON.stringify(issue.input)?.slice(0, 60)}.`] : issue.message.split(/(?<=\.) (?=Did you|Use one)/);
  return { at: byName && path.length > 1 && path[0] !== "project" ? `${String(path[0])}/${String(path[1])}${place(["", ...path.slice(2)])}` : place(path), says, ...(fix ? { fix } : {}) };
}

/** The first problem at a place usually causes the next ones there. */
const onePerPlace = (problems: Problem[]) => problems.filter((problem, i) => problems.findIndex(({ at }) => at === problem.at) === i);

type Issue = z.core.$ZodIssue;
const count = (issues: Issue[], is: (issue: Issue) => boolean) => issues.filter(is).length;
const missing = (issue: Issue) => issue.path.length === 1 && "input" in issue && issue.input === undefined;
const depth = (issue: Issue): number => issue.path.length + (issue.code === "invalid_union" ? Math.max(0, ...issue.errors.flat().map(depth)) : 0);
const furthest = (issues: Issue[]) => Math.max(0, ...issues.map(depth));
/** A key nobody knows explains the one that is missing, so it comes first. */
const rank = (issue: Issue) => (issue.code === "unrecognized_keys" ? 100 : 0) + depth(issue);
const place = (path: PropertyKey[]) => path.map((key, i) => (typeof key === "number" ? `[${key}]` : `${i ? "." : ""}${String(key)}`)).join("");
