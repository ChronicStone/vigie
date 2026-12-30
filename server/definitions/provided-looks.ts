import { type KnownJson, type MeaningsJson, type TextJson } from "../../sdk/json/index.ts";

/** One value, or a few in a sentence. Of several ways, the first whose values are all there: libraries name one thing differently. */
type Way = string | TextJson;
export type Provided = { field: string; /** Another field that says the same: whoever draws that one draws this. */ columns: Readonly<Record<string, readonly Way[]>>; says?: KnownJson["says"]; fields: MeaningsJson };

const at = (...parts: string[]): TextJson => parts.map((part, i) => (i % 2 ? { ref: part } : part)).filter((part) => part !== "");
const ms = { kind: "ms" } as const;
const usd = { kind: "money", unit: "USD" } as const;
const count = { kind: "count" } as const;
const tokens = (read: string, written: string) => at("", read, " in, ", written, " out");

/**
 * What Vigie draws of the fields that many libraries write alike, with nothing defined. It adds the figures one looks for
 * and their units, and never a title: the words of the log stay. A definition of the app on the same field replaces it.
 */
export const PROVIDED: readonly Provided[] = [
  {
    // What `evlog/ai` writes, and what apps write by hand after it.
    field: "ai",
    columns: { Model: ["ai.model"], Tokens: [tokens("ai.inputTokens", "ai.outputTokens"), "ai.tokens", "ai.totalTokens"], Cost: ["ai.cost", "ai.estimatedCost", "ai.costUsd"], Took: ["ai.totalDurationMs", "ai.msToFinish", "ai.durationMs"] },
    fields: { "ai.inputTokens": count, "ai.outputTokens": count, "ai.tokens": count, "ai.totalTokens": count, "ai.cost": usd, "ai.estimatedCost": usd, "ai.costUsd": usd, "ai.totalDurationMs": ms, "ai.msToFinish": ms, "ai.msToFirstChunk": ms, "ai.durationMs": ms, "ai.toolCalls[].ms": ms, "ai.toolCalls[].durationMs": ms, "ai.tools[].durationMs": ms },
  },
  {
    // The names of OpenTelemetry.
    field: "gen_ai",
    columns: { Model: ["gen_ai.response.model", "gen_ai.request.model"], Tokens: [tokens("gen_ai.usage.input_tokens", "gen_ai.usage.output_tokens")], Cost: ["gen_ai.usage.cost", "gen_ai.usage.total_cost"], Tool: ["gen_ai.tool.name"] },
    fields: { "gen_ai.usage.input_tokens": count, "gen_ai.usage.output_tokens": count, "gen_ai.usage.cost": usd, "gen_ai.usage.total_cost": usd },
  },
  {
    // One statement, or what a request asked of its database in all. The second is on every request: its units are enough, and the line keeps its room for who and what.
    field: "db",
    columns: { Rows: ["db.response.returned_rows", "db.rows"] },
    fields: { "db.queries": count, "db.response.returned_rows": count, "db.rows": count, "db.durationMs": ms, "db.repeatedQueries": { ...count, bad: { above: 3 } } },
  },
  {
    // Who did what, to what: the names of `log.audit()` in evlog, and the plain ones.
    field: "audit",
    columns: { Who: ["audit.actor.displayName", "audit.actor.name", "audit.actor.id", "audit.who", "audit.actor", "audit.by"], Did: ["audit.action", "audit.what"], To: [at("", "audit.target.type", " ", "audit.target.id"), "audit.target.id", "audit.target"], Outcome: ["audit.outcome"] },
    fields: { "audit.outcome": { kind: "text", bad: ["failure", "denied", "failed"] } },
  },
  // The lines that evlog keeps inside its wide event.
  { field: "requestLogs", columns: {}, fields: { "requestLogs[].level": { kind: "text", bad: ["error", "fatal"] } } },
];
