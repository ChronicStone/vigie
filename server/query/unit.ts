import { type AskJson, type FieldsJson } from "../../sdk/json/index.ts";
import { otherOf } from "../lib/two.ts";
import { isSqlJson } from "./match.ts";
import { refuse } from "./refused.ts";

type Half = Pick<AskJson, "from" | "where" | "measure">;
/** Ten euros and ten dollars are not twenty of anything. */
function oneCurrency({ measure, where = [] }: Half, by: readonly string[], fields: FieldsJson, at: string) {
  if (typeof measure === "string" || "share" in measure || "uniq" in measure) return;
  const [[how, name]] = Object.entries(measure) as [[string, string]];
  const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
  if (field?.kind !== "money" || !field.currencies) return;
  const currency = `${name}.currency`;
  const isOne = where.some((each) => !isSqlJson(each) && typeof each[currency] === "string");
  if (!by.includes(currency) && !isOne) refuse(`${at}measure.${how}`, `"${name}" comes in several currencies: ${field.currencies.join(", ")}.`, `Split by "${currency}", or keep one of them.`);
}

/** What the number of one half is in, as it is said: "ms", "EUR", "%". Empty when it is a plain number. */
export function unitOf({ measure, where = [] }: Half, fields: FieldsJson): string {
  if (typeof measure === "string" || "uniq" in measure) return "";
  if ("share" in measure) return "%";
  const name = Object.values(measure)[0] as string;
  const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
  if (field?.kind === "duration") return "ms";
  if (field?.kind === "money") {
    const only = where.flatMap((each) => (!isSqlJson(each) && typeof each[`${name}.currency`] === "string" ? [each[`${name}.currency`] as string] : []));
    return only[0] ?? field.currency;
  }
  return (field?.kind === "number" || field?.kind === "reading") && field.unit !== "1" ? (field.unit ?? "") : "";
}
const isMoney = ({ measure }: Half, fields: FieldsJson) => typeof measure === "object" && !("share" in measure) && !("uniq" in measure) && fields[Object.values(measure)[0] as string]?.kind === "money";
const said = (unit: string) => (unit ? `in ${unit}` : "a plain number");

/** Whether what is added, taken away or divided is of the same thing. `fields`: those of each half. */
export function agree(ask: AskJson, fields: readonly FieldsJson[]) {
  const other = otherOf(ask);
  oneCurrency(ask, ask.by ?? [], fields[0]!, "");
  if (!other) return;
  const at = ask.dividedBy ? "dividedBy" : "minus";
  oneCurrency(other, ask.by ?? [], fields[1]!, `${at}.`);
  const [one, two] = [unitOf(ask, fields[0]!), unitOf(other, fields[1]!)];
  if (one === two) return;
  if (ask.minus) refuse(at, `One is ${said(one)} and the other ${said(two)}, so one less the other means nothing.`, "Take away something of the same unit, or divide.");
  if (isMoney(ask, fields[0]!) && isMoney(other, fields[1]!)) refuse(at, `One is in ${one} and the other in ${two}, and Vigie does not change money.`, "Divide by something in the same currency.");
}
