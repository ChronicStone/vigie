import { type Answer, certain, lasting } from "./answer.ts";

/** Times in ms. */
type QuerySpan = { id: string; parent: string; statement: string; start: number; duration: number };
type Parent = { id: string; duration: number };

const FEWEST = 10;
const SHARE = 0.2;
/** Clocks round: a query that starts this little before the last one ended still waited for it. */
const ROUNDING = 1;

/**
 * "38 reads of account, asked for one at a time". Said when one parent runs the same statement 10 times or more, one
 * after the other, for over 20 % of its own time. Otherwise nothing: it is a normal query.
 */
export function repeatedQuery(queries: readonly QuerySpan[], parents: readonly Parent[]): (Answer & { spans: string[] }) | undefined {
  const groups = Map.groupBy(queries, ({ parent, statement }) => `${parent}\n${normalised(statement)}`);
  const found = [...groups.values()].flatMap((group) => {
    const parent = parents.find(({ id }) => id === group[0]!.parent);
    const inTurn = group.toSorted((a, b) => a.start - b.start);
    const waits = inTurn.every((query, i) => !i || query.start >= inTurn[i - 1]!.start + inTurn[i - 1]!.duration - ROUNDING);
    const time = group.reduce((sum, { duration }) => sum + duration, 0);
    if (!parent || group.length < FEWEST || !waits || time <= parent.duration * SHARE) return [];
    return [{ group: inTurn, time, parent }];
  });
  const worst = found.toSorted((a, b) => b.time - a.time)[0];
  if (!worst) return undefined;
  const { group, time, parent } = worst;
  const { verb, table } = shapeOf(group[0]!.statement);
  return {
    ...certain(`${group.length} ${verb}${table ? ` of ${table}` : ""}, asked for one at a time`, `The same statement ran ${group.length} times, one after the other.`, `Together they took ${lasting(time)} of ${lasting(parent.duration)}.`),
    spans: group.map(({ id }) => id),
  };
}

/** Two runs of one query differ only in their values. */
const normalised = (statement: string) =>
  statement
    .replace(/'(?:[^']|'')*'/g, "?")
    .replace(/\$\d+|\b\d+(?:\.\d+)?\b/g, "?")
    .replace(/\(\s*\?(?:\s*,\s*\?)*\s*\)/g, "(?)")
    .replace(/\s+/g, " ")
    .trim();

function shapeOf(statement: string) {
  const verb = /^\s*(insert|update|delete)\b/i.exec(statement)?.[1]?.toLowerCase();
  const table = /\b(?:from|into|update)\s+(?:only\s+)?(?:"?\w+"?\.)?"?(\w+)"?/i.exec(statement)?.[1];
  return { verb: verb ? `${verb}s`.replace("deletes", "deletions") : "reads", table };
}
