import { ownNames } from "../lib/own-names.ts";
import { type Answer, certain } from "./answer.ts";

/** One occurrence, or one run of the same work that went well, with the fields that could tell them apart. */
export type Fields = Readonly<Record<string, string>>;

const FEWEST = 5;
const MOST_ELSEWHERE = 0.5;
const SPOKEN: Record<string, string> = ownNames({ release: "release", worker: "worker", account: "account", provider: "provider", service: "service", route: "route", job: "job" });

/**
 * "All 38 share worker worker-2". Said when 5 occurrences or more all have the same value of a field, and at most half of
 * the work that went well has it. Otherwise nothing: a value that everything has explains nothing.
 */
export function shared(occurrences: readonly Fields[], well: readonly Fields[]): Answer | undefined {
  if (occurrences.length < FEWEST || well.length < FEWEST) return undefined;
  const found = Object.keys(SPOKEN).flatMap((field) => {
    const value = occurrences[0]![field];
    if (!value || !occurrences.every((each) => each[field] === value)) return [];
    const elsewhere = well.filter((each) => each[field] === value).length / well.length;
    return elsewhere <= MOST_ELSEWHERE ? [{ field, value, elsewhere }] : [];
  });
  if (!found.length) return undefined;
  const [first, ...others] = found.toSorted((a, b) => a.elsewhere - b.elsewhere);
  const name = ({ field, value }: { field: string; value: string }) => `${SPOKEN[field]} ${value}`;
  return certain(
    `All ${occurrences.length} share ${name(first!)}`,
    `${Math.round(first!.elsewhere * 100)}% of the ${well.length.toLocaleString("en-GB")} that went well have it.`,
    ...others.map((other) => `They also share ${name(other)}, as do ${Math.round(other.elsewhere * 100)}% of those that went well.`),
  );
}
