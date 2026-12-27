import type { PartName, Parts } from "@server/api/parts.ts";
import type { SharePart } from "../kit/index.ts";

const NAMES: Record<PartName, string> = { code: "Code", database: "Database", provider: "Provider", cache: "Cache" };
/** What it waits for first, its own time last. */
const DRAWN: readonly PartName[] = ["database", "provider", "code", "cache"];
const LISTED: readonly PartName[] = ["code", "database", "provider", "cache"];

/** The parts someone can see: an app without a cache never reads the word, nor one where it takes a hair. */
export function present(all: readonly (Parts | null)[]) {
  const sum = (part: PartName) => all.reduce((total, parts) => total + (parts?.[part] ?? 0), 0);
  const whole = LISTED.reduce((total, part) => total + sum(part), 0);
  return LISTED.filter((part) => sum(part) > whole * 0.03);
}

/** What each shade of the bars is, for the head of their column. */
export const legendOf = (parts: readonly PartName[]) => parts.map((part) => ({ id: part, label: NAMES[part], as: part }));
/** Where the time of one call went, as <Shares> takes it. */
export const spentOn = (parts: Parts): SharePart[] => DRAWN.map((part) => ({ id: part, label: NAMES[part], value: parts[part], as: part }));
export const partName = (part: PartName) => NAMES[part];
