import type { AskJson } from "../../../sdk/json/index.ts";
import { several } from "../../../server/lib/asked.ts";

/** "order.paid" is read "Order paid". */
export const spoken = (name: string) => {
  const words = name.split("/").at(-1)!.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_.:\s]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const HOW: Record<string, (field: string) => string> = { uniq: (field) => `Different ${several(field.toLowerCase())}`, sum: (field) => field, avg: (field) => `Average ${field.toLowerCase()}`, min: (field) => `${field}, least`, max: (field) => `${field}, most`, p50: (field) => `${field}, median`, p95: (field) => `${field}, slowest 5%`, p99: (field) => `${field}, slowest 1%` };
export function measureName({ measure, where = [] }: Pick<AskJson, "measure" | "where">): string {
  if (measure === "count") return "Count";
  const [how, what] = Object.entries(measure)[0]!;
  if (how === "share") return where.length ? "Share of those" : "Share";
  return HOW[how]!(spoken(String(what)));
}
