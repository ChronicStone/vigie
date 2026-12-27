import type { AskJson } from "../../../sdk/json/index.ts";
import { z } from "@web/lib/search.ts";
import { withOther } from "../../../server/lib/two.ts";

type Loose = Record<string, unknown>;
const isObject = (value: unknown): value is Loose => typeof value === "object" && value !== null && !Array.isArray(value);
const isHalf = (value: unknown): value is Loose => isObject(value) && typeof value.from === "string" && (typeof value.measure === "string" || isObject(value.measure)) && (value.where === undefined || isObject(value.where) || (Array.isArray(value.where) && value.where.every(isObject)));
/** One condition, one field: a hand writes it alone, and a question holds a list of them. */
const listed = <Ask extends object>(ask: Ask): Ask => { const { where, by } = ask as Loose; return { ...ask, ...(isObject(where) && { where: [where] }), ...(typeof by === "string" && { by: [by] }) }; };

/** A question as a link holds it: the same JSON as the one of a chart and of an alert. What is no question is left out by the page, not by an error. */
export const askInAddress = z
  .custom<AskJson>((value) => isHalf(value) && [value.dividedBy, value.minus].every((other) => other === undefined || isHalf(other)) && (value.by === undefined || typeof value.by === "string" || (Array.isArray(value.by) && value.by.every((name) => typeof name === "string"))))
  .transform((ask) => withOther(listed(ask), listed));
