/** What a limit is worth: "2s" is 2000, "25%" is 25, and a number is in the unit of its field. What is sent is in the one Vigie keeps. */
import { type MatchJson } from "./json/signal.ts";
import { type Meaning, meaningOf, type Schema, smallest } from "./schema.ts";
import { Mistake } from "./things.ts";

export type Limit = number | string;
const SIZES = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, KiB: 1_024, MiB: 1_048_576, GiB: 1_073_741_824 };
const LENGTHS = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** "2s" is 2000, "25%" is 25, "1kB" is 1000. */
export function plainLimit(value: Limit): number | "usual" {
  if (typeof value === "number") return value;
  if (value === "usual") return value;
  const [, n, unit] = /^(-?[\d.]+)(ms|s|m|h|d|%|[kMG]?B|[KMG]iB)$/.exec(value) ?? [];
  if (n === undefined) throw new Mistake(`"${value}" is not a limit.`, 'Write a number, "2s", "25%", "410MiB" or "usual".');
  return unit === "%" ? Number(n) : Number(n) * { ...LENGTHS, ...SIZES }[unit as keyof typeof LENGTHS];
}
export const scale = ({ times, cents, unit }: Meaning) => (times ?? 1) * (cents ? smallest(unit ?? "EUR") : 1);
export const round = (n: number) => Math.round(n * 1e6) / 1e6;
export const toKept = (value: unknown, meaning: Meaning) => (typeof value === "number" ? round(value * scale(meaning)) : value);
const limitIn = (value: Limit, meaning: Meaning) => (typeof value === "number" ? (toKept(value, meaning) as number) : plainLimit(value));
export const inUnit = (value: Limit, schema: Schema | undefined) => (typeof value === "number" && schema ? limitIn(value, meaningOf(schema)) : plainLimit(value));

/** Which values are bad news, in the units Vigie keeps. */
function badOf(bad: unknown, meaning: Meaning): MatchJson {
  if (Array.isArray(bad)) return bad.map((one) => toKept(one, meaning)) as MatchJson;
  if (typeof bad !== "object" || bad === null) return toKept(bad, meaning) as MatchJson;
  if ("not" in bad) return { not: badOf(bad.not, meaning) } as MatchJson;
  return ("above" in bad || "below" in bad ? Object.fromEntries(Object.entries(bad).filter(([, limit]) => limit !== undefined).map(([side, limit]) => [side, limitIn(limit as Limit, meaning)])) : bad) as MatchJson;
}
/** What is told of a field. How a value is turned into the unit of Vigie stays here: it is done before it is sent. */
export function asKept({ given: _, times, cents, bad, ...meaning }: Meaning): Omit<Meaning, "given" | "times" | "cents"> {
  return { ...meaning, ...(bad !== undefined && { bad: badOf(bad, { times, cents, unit: meaning.unit }) }) };
}
