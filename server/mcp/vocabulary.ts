import { type BuiltIn, type FieldsJson } from "../../sdk/json/index.ts";
import { BUILT_INS } from "../builder/signal.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { projectHere } from "../api/place.ts";
import { vocabularyOf } from "../definitions/flow-lines.ts";
import { named } from "../query/vocabulary.ts";
import { type Source } from "./heard.ts";

/** The names a question may use besides what Vigie records by itself: what the project of this call defined, never another's. */
export const vocabulary = () => vocabularyOf(projectHere() ?? DEFAULT_PROJECT);

/** Every name that `from` accepts, with its fields. A signal has those of what it is made from too. */
export function signals(): Record<string, FieldsJson> {
  const words = vocabulary();
  // What a key names is in the catalog, with its words.
  const names = new Set([...Object.keys(BUILT_INS), ...Object.keys(words.signals), ...Object.keys(words.flows)].filter((name) => !name.includes(":") || name.startsWith("metric:")));
  return Object.fromEntries([...names].map((name) => [name, named(words, name, "").fields]));
}

const HEARD: Partial<Record<BuiltIn, Source>> = { requests: "requests", tasks: "job runs", calls: "calls to providers", statements: "traces", cacheCalls: "traces", modelCalls: "AI calls" };
/** Which kind of telemetry a question reads, down to what Vigie records: a signal made from requests is silent when requests are. */
export function heardOf(from: string): Source {
  const source = named(vocabulary(), from, "from");
  return HEARD[(source.is === "flow" ? source.start.store : source.is === "journey" ? source.steps[0]!.on.store : source.store) as BuiltIn] ?? "logs";
}
