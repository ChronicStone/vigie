import type { FieldJson } from "../../sdk/json/index.ts";

type Kind = Exclude<FieldJson["kind"], "secret">;
/** Of what kind some values are, when the project does not say. Undefined for words, and for none. */
export const kindBy = (values: readonly (string | number | boolean)[]): Kind | undefined =>
  !values.length ? undefined : values.every((value) => typeof value === "number") ? "number" : values.every((value) => typeof value === "boolean") ? "flag" : values.every((value) => /^\d{4}-\d\d-\d\dT/.test(String(value))) ? "time" : undefined;
