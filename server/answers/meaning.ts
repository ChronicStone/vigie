import type { AskJson } from "../../sdk/json/index.ts";
import { meanings, type Told } from "../definitions/show.ts";
import { ownNames } from "../lib/own-names.ts";
import type { Bounds } from "../query/index.ts";

type Meaning = Told["means"];
const UNITS: Record<string, Meaning> = ownNames({ s: { kind: "number", unit: "s" }, ms: { kind: "duration" }, "%": { kind: "number", unit: "%" }, "1": { kind: "number" } });
/** What the numbers of a question are counted in. A metric that nobody defined says it by its unit. */
export function meaningIn(manifest: Bounds["vocabulary"], ask: AskJson): Meaning {
  const { means } = meanings(manifest, ask);
  return ask.from.startsWith("metric:") && means.unit && Object.hasOwn(UNITS, means.unit) ? UNITS[means.unit]! : means;
}
