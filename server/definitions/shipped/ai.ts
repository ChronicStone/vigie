import { dashboard, field, logs, modelCalls, panel, signal } from "../../builder/index.ts";
import { type Kit, written } from "./written.ts";

const lost = modelCalls.where({ outcome: "failed" });
/** A model of one's own, or one too new for the list, has no price: US$0.00 would be wrong. */
const priced = modelCalls.where({ cost: { missing: false } });
const models = dashboard("ai", [
  [panel(modelCalls.sum("cost"), { title: "Cost" }), panel(modelCalls.count(), { title: "Calls" }), panel(modelCalls.where({ outcome: "retried" }).count(), { title: "Tried again" }), panel(lost.count(), { title: "Never answered" }), panel(modelCalls.p95("duration"), { title: "Slowest 5%" }), panel(modelCalls.p95("firstWord"), { title: "First word, slowest 5%" })],
  panel(priced.sum("cost").by("model").over(), { title: "Cost", as: "bars" }),
  [panel(modelCalls.sum("cost").by("agent").top(10), { title: "Cost by agent", as: "bars" }), panel(modelCalls.sum("cost").by("model").top(10), { title: "Cost by model", as: "bars" })],
  [panel(modelCalls.sum("read").over(), { title: "Tokens read", as: "bars" }), panel(modelCalls.sum("wrote").over(), { title: "Tokens written", as: "bars" })],
  panel(lost.rows("agent", "model", "reason").limit(20), { title: "Never answered" }),
  panel(modelCalls.where({ stop: ["cut short", "refused"] }).rows("agent", "model", "stop", "wrote").limit(20), { title: "Cut short or refused" }),
], { title: "AI models" });

/** V1's way: one event for each call, with `ai.feature`, `ai.model`, `ai.tokens` and `ai.costUsd`. */
const events = signal("vigie.ai.events", {
  from: logs,
  fields: { feature: field.text("ai.feature"), model: field.text("ai.model"), tokens: field.number("ai.tokens", "tokens"), cost: field.money("ai.costUsd", "USD"), duration: field.duration("ai.durationMs"), outcome: field.text("ai.outcome"), reason: field.text("ai.error") },
}).where({ feature: { not: "" } });
const fromEvents = dashboard("ai", [
  [panel(events.sum("cost"), { title: "Cost" }), panel(events.count(), { title: "Calls" }), panel(events.where({ outcome: "failed" }).count(), { title: "Failed" }), panel(events.p95("duration"), { title: "Slowest 5%" }), panel(events.sum("tokens"), { title: "Tokens" })],
  panel(events.sum("cost").by("model").over(), { title: "Cost", as: "bars" }),
  [panel(events.sum("cost").by("feature").top(10), { title: "Cost by feature", as: "bars" }), panel(events.sum("cost").by("model").top(10), { title: "Cost by model", as: "bars" })],
  panel(events.where({ outcome: "failed" }).rows("feature", "model", "reason").limit(20), { title: "Failed" }),
], { title: "AI models" });

export const ai: Kit = [
  { shown: written(models), found: "SELECT 1 FROM spans WHERE AiKind = 'model' LIMIT 1" },
  { shown: written(fromEvents), found: "SELECT 1 FROM logs WHERE Timestamp > now() - INTERVAL 1 DAY AND LogAttributes['ai.feature'] != '' LIMIT 1" },
];
