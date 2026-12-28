import type { StatusModel, Trouble } from "@server/api/status.ts";
import { length, lowerFirst } from "../lib/say.ts";

export const SAID: Record<Trouble, string> = { late: "Late", slow: "Slow", failing: "Failing", disturbed: "Disturbed", down: "Down", maintenance: "Maintenance" };
const IS: Record<Trouble, string> = { late: "late", slow: "slow", failing: "failing", disturbed: "disturbed", down: "down", maintenance: "under maintenance" };
const WORST_FIRST: Trouble[] = ["down", "failing", "disturbed", "late", "slow", "maintenance"];

const and = new Intl.ListFormat("en", { type: "conjunction" });
const areMany = (name: string) => /[^s]s$/i.test(name.trim());
/** "Parcels are", "Payment is": a name that ends like a plural is one. */
export const nameIs = (names: readonly string[]) => `${and.format(names.map((name, i) => (i ? lowerFirst(name) : name)))} ${names.length > 1 || areMany(names[0]!) ? "are" : "is"}`;

/** A failure is looked for each minute: it never lasted less. */
export const lasted = (ms: number) => length(Math.max(60_000, ms));

const FEW = 3;
/** What a visitor came for, in one line. An "e-mail" is never cut at its hyphen. */
export const headline = (model: Pick<StatusModel, "components" | "active">) => said(model).replaceAll("-", "\u2011");
function said({ components, active }: Pick<StatusModel, "components" | "active">): string {
  const wrong = WORST_FIRST.flatMap((trouble) => {
    const names = components.filter((one) => one.trouble === trouble).map(({ name }) => name);
    const shown = names.length > FEW ? [...names.slice(0, FEW - 1), `${names.length - FEW + 1} more`] : names;
    return names.length ? [`${nameIs(shown)} ${IS[trouble]}`] : [];
  });
  if (wrong.length) return wrong.map((one, i) => (i ? lowerFirst(one) : one)).join(", ");
  if (active.length) return active[0]!.title;
  return components.some(({ checked }) => checked) ? "What we check works" : "Nothing is checked yet";
}

/** The first message, from how it was said the last time. The hour becomes the one of now. */
export const opening = ({ name, trouble, last }: { name: string; trouble: Trouble; last: string | null }, since: string) => last?.replace(/\b\d{1,2}:\d{2}\b/, since) ?? `${nameIs([name])} ${IS[trouble]} since ${since}.`;
