import type { Shown } from "@server/definitions/shown.ts";
import * as say from "./say.ts";

export type Meaning = Pick<Shown, "kind" | "unit" | "currency">;
const isWhen = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value);
export const NUMBERS: ReadonlySet<string> = new Set(["number", "money", "duration", "reading"]);

/** A value of the app as a person reads it, by what its project says it is. What was not sent is a dash: it is not a zero. */
export function written(value: Shown["value"] | undefined, meaning: Meaning = {}): string {
  if (value === null || value === undefined || value === "") return "–";
  const { kind, unit, currency } = meaning;
  if (kind === "flag" || typeof value === "boolean") return value === true || value === "true" ? "Yes" : "No";
  if (kind === "time" || (!kind && isWhen(value))) {
    const at = typeof value === "number" || /^\d+$/.test(String(value)) ? Number(value) : Date.parse(String(value));
    return Number.isNaN(at) ? String(value) : say.at(at, "full");
  }
  const number = typeof value === "number" ? value : kind && NUMBERS.has(kind) ? Number(value) : Number.NaN;
  if (Number.isNaN(number)) return String(value);
  if (kind === "money" && currency) return say.money(number, currency);
  return kind === "duration" ? say.length(number) : say.figure(number, unit);
}
