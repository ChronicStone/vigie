import { type FieldsJson } from "../../sdk/json/index.ts";

/**
 * What is known of a visit, and where its line says it. The Web screens, a question on `all:visits` and a flow that follows
 * visits all read it from here, so "came from" is the same thing in the three.
 *
 * A site they came from, else the campaign that sent them: a letter opens in a program that names no site.
 */
const first = (part: "Page" | "Referrer" | "Source" | "Medium" | "Campaign" | "Release") => `tupleElement(First, '${part}')`;
const FROM = `multiIf(${first("Referrer")} != '', ${first("Referrer")}, ${first("Campaign")} != '', ${first("Campaign")}, ${first("Source")})`;
export const VISIT_SQL = {
  from: FROM,
  campaign: first("Campaign"),
  source: first("Source"),
  medium: first("Medium"),
  country: "toString(Country)",
  device: "toString(Device)",
  browser: "toString(Browser)",
  system: "toString(System)",
  language: "toString(Language)",
  release: first("Release"),
  arrived: first("Page"),
  /** Each on a line of its own, so that one is looked for whole: "\n/basket\n". */
  saw: "concat('\\n', arrayStringConcat(arrayMap(p -> p.2, Pages), '\\n'), '\\n')",
} as const;
export type VisitText = keyof typeof VISIT_SQL;

const text = (attribute: string) => ({ kind: "text" as const, attribute });
/** The same, as fields of a question. A release is said by whatever made the row, so it is not among them. */
export const VISIT_FACTS = {
  from: text("page.referrer"), campaign: text("page.campaign"), source: text("page.source"), medium: text("page.medium"),
  country: text("page.country"), device: text("page.device"), browser: text("page.browser"), system: text("page.system"), language: text("page.language"),
  arrived: text("vigie.visit.arrived"), saw: text("vigie.visit.saw"),
} satisfies FieldsJson;
export const isVisitFact = (name: string): name is keyof typeof VISIT_FACTS => Object.hasOwn(VISIT_FACTS, name);

/**
 * With every reading of the lines of visits. A visit is one line of its day, so the days need not be merged with each other:
 * that is what lets a month be read in a small store. And its parts are put together column by column, so a column is read
 * whole: of `First.Referrer` alone, the store takes the first that it finds. For the same reason nothing here writes a dot.
 */
export const BY_DAY = { do_not_merge_across_partitions_select_final: "1", optimize_functions_to_subcolumns: "0" } as const;
