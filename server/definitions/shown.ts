import { type EntityJson, type FactJson, type FactsJson, type FieldJson, type ManifestJson, type TextJson } from "../../sdk/json/index.ts";
import { idIn, placesOf, type Values } from "./one.ts";

/** A value ready to be read: what it is, and what it means. The page writes it the way it writes every other one. */
export type Shown = {
  value: string | number | boolean | null;
  kind?: Exclude<FieldJson["kind"], "secret">;
  unit?: string;
  currency?: string;
  /** Who it is about is not for whoever asks. */
  hidden?: true;
  /** It is the id of a thing with a page. */
  thing?: { entity: string; id: string };
};
export type ShownFact = Shown & { label: string };
/** What a name stands for. Undefined when nothing says, "hidden" when it is not for whoever asks. */
export type Known = (name: string) => unknown;
export const HIDDEN = Symbol("hidden");

const single = (value: unknown): string | number | boolean | null => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return JSON.stringify(value);
};

/** A sentence with its gaps filled. Null when none of what it speaks of is known: "Invoice for order" would say nothing. */
export function sentence(text: TextJson, known: Known): string | null {
  const said = text.map((part) => (typeof part === "string" ? part : known(part.ref)));
  const gaps = said.filter((_, i) => typeof text[i] !== "string");
  if (gaps.length && gaps.every((value) => value === HIDDEN || single(value) === null)) return null;
  return said.map((value) => (value === HIDDEN ? "someone" : (single(value) ?? "?"))).join("");
}

/** Which entity an attribute holds the id of, if any. */
export function thingIn(entities: ManifestJson["entities"], attribute: string, value: string, known?: Known): Shown["thing"] {
  for (const [entity, one] of Object.entries(entities)) {
    for (const held of placesOf(one)) {
      const id = held.attribute === attribute ? idIn(held, value, known) : undefined;
      if (id) return { entity, id };
    }
  }
  return undefined;
}

function shown(fact: FactJson, known: Known, entities: ManifestJson["entities"]): Shown {
  if (Array.isArray(fact)) return { value: sentence(fact as TextJson, known) };
  const { attribute, meaning } = "ref" in fact ? { attribute: fact.ref, meaning: {} } : { attribute: (fact as Meant).attribute, meaning: meaningOf(fact as Meant) };
  const found = known(attribute);
  if (found === HIDDEN) return { value: null, hidden: true };
  const value = single(found);
  const thing = value === null ? undefined : thingIn(entities, attribute, String(value), known);
  return { value, ...meaning, ...(thing && { thing }) };
}
type Meant = Exclude<FieldJson, { kind: "secret" }>;
export const meaningOf = (field: Meant): Pick<Shown, "kind" | "unit" | "currency"> => ({ kind: field.kind, ...("unit" in field && field.unit && { unit: field.unit }), ...("currency" in field && { currency: field.currency }) });

export const factsOf = (facts: FactsJson, known: Known, entities: ManifestJson["entities"]): ShownFact[] => Object.entries(facts).map(([label, fact]) => ({ label, ...shown(fact, known, entities) }));

/** Every name that these definitions ask a row or an event for. */
export function namesIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(namesIn);
  if (typeof value !== "object" || value === null) return [];
  if ("ref" in value && typeof value.ref === "string") return [value.ref];
  if ("attribute" in value && typeof value.attribute === "string") return [value.attribute];
  return Object.values(value).flatMap(namesIn);
}

export const among = (values: Values | Readonly<Record<string, unknown>>): Known => (name) => (Object.hasOwn(values, name) ? (values as Record<string, unknown>)[name] : undefined);
export const fieldsAsked = (entity: EntityJson, extra: unknown = null) => [...new Set([...namesIn(entity.name), ...namesIn(entity.facts), ...namesIn(entity.link), ...namesIn(entity.show), ...namesIn(extra)])];
