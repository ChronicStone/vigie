import { query } from "../lib/clickhouse.ts";
import { dt, type ScopeInput, scopeOf, scopeParams } from "./http.ts";

/**
 * Calls to AI models, one row each, from their spans, or from the wide events that V1 asked for (`ai.feature`, `ai.costUsd`).
 * An app that sends both says each call twice, so it is one or the other. A cost nobody knows is NULL, never zero.
 */
const inside = "Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3)";
const said = (name: string) => `SpanAttributes['vigie.ai.${name}']`;
const SPANS = `SELECT Timestamp, TraceId, '' AS EventId, UserId, ServiceVersion, ${said("agent")} AS Feature, ${said("model")} AS Model,
  toFloat64OrZero(${said("read")}) + toFloat64OrZero(${said("wrote")}) AS Tokens, toFloat64OrNull(${said("cost")}) AS Cost, Duration / 1e6 AS Ms, StatusMessage AS Why,
  StatusCode = 'Error' AND Timestamp = max(Timestamp) OVER (PARTITION BY TraceId, ${said("agent")}) AS Failed
  FROM spans WHERE AiKind = 'model' AND ${inside}`;
const EVENTS = `SELECT Timestamp, TraceId, EventId, UserId, ServiceVersion, LogAttributes['ai.feature'] AS Feature, LogAttributes['ai.model'] AS Model,
  toFloat64OrZero(LogAttributes['ai.tokens']) AS Tokens, toFloat64OrNull(LogAttributes['ai.costUsd']) AS Cost, toFloat64OrZero(LogAttributes['ai.durationMs']) AS Ms, LogAttributes['ai.error'] AS Why,
  LogAttributes['ai.outcome'] = 'failed' AS Failed
  FROM logs WHERE LogAttributes['ai.feature'] != '' AND ${inside}`;

/** What to read FROM. The parameters are `env`, `from` and `to`. */
export async function modelCallsIn(params: { env: string; from: string; to: string }) {
  const [measured] = await query(`SELECT 1 FROM spans WHERE AiKind = 'model' AND ${inside} LIMIT 1`, { params });
  return `(${measured ? SPANS : EVENTS})`;
}

type Total = { calls: number; tokens: number; cost: number | null; unpriced: number; failed: number };
const TOTAL = "count() AS calls, sum(Tokens) AS tokens, sum(Cost) AS cost, countIf(Cost IS NULL AND Tokens > 0) AS unpriced, countIf(Failed) AS failed";
const NONE: Total = { calls: 0, tokens: 0, cost: null, unpriced: 0, failed: 0 };

/** What AI cost in a period, by feature and model, against the period before. */
export async function modelUse(input: ScopeInput) {
  const scope = scopeOf(input);
  const params = scopeParams(scope);
  const earlier = { ...params, from: dt(scope.from - (scope.to - scope.from)), to: dt(scope.from) };
  const [now, past] = await Promise.all([modelCallsIn(params), modelCallsIn(earlier)]);
  const [stats, previous, features, failures] = await Promise.all([
    query<Total>(`SELECT ${TOTAL} FROM ${now}`, { params }),
    query<Total>(`SELECT ${TOTAL} FROM ${past}`, { params: earlier }),
    query<Total & { feature: string; model: string }>(`SELECT Feature AS feature, Model AS model, ${TOTAL} FROM ${now} GROUP BY feature, model ORDER BY cost DESC NULLS LAST, calls DESC LIMIT 40`, { params }),
    query<{ id: string; trace: string; t: number; feature: string; error: string }>(`SELECT EventId AS id, TraceId AS trace, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, Feature AS feature, Why AS error FROM ${now} WHERE Failed ORDER BY Timestamp DESC LIMIT 20`, { params }),
  ]);
  return { stats: stats[0] ?? NONE, previous: previous[0] ?? NONE, features, failures };
}
