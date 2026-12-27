import type { AskJson, FilterJson } from "../../sdk/json/index.ts";

/** Whether a filter keeps what went wrong, whoever wrote it. */
const FAILING = /^(failed|failure|error|fatal|refused|stuck|bounced)$/i;
const isFailing = (filter: FilterJson): boolean =>
  Object.entries(filter).some(([name, match]) => {
    if (name === "status") return typeof match === "number" ? match >= 500 : typeof match === "object" && match !== null && "atLeast" in match && Number(match.atLeast) >= 400;
    if (name === "error") return match === true;
    const values = Array.isArray(match) ? match : [match];
    return ["outcome", "level", "state"].includes(name) && values.length > 0 && values.every((value) => typeof value === "string" && FAILING.test(value));
  });
/** It counts what went wrong. */
export const aboutFailures = ({ measure, where = [] }: Pick<AskJson, "measure" | "where">) => [...(where as FilterJson[]).filter((one) => !("$sql" in one)), ...(typeof measure === "object" && "share" in measure ? [measure.share] : [])].some(isFailing);
/** A part of a split that is made of failures. */
export const isBadPart = (by: readonly string[], labels: readonly (string | null)[]) => by.some((name, i) => (name === "status" ? /^5\d\d$/.test(labels[i] ?? "") : ["outcome", "level", "state"].includes(name) && FAILING.test(labels[i] ?? "")));
