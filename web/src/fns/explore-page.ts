import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { askFor, explore, exploreAsk, exploreKept, exploreValues, keepQuestion } from "@server/api/explore.ts";
import { consoleTables, runConsole } from "@server/api/metrics.ts";
import { typingSql } from "@server/api/place.ts";
import { dropMetric, inCode, madeMetrics, saveMetric, shownIn, twinOf } from "@server/api/made-metrics.ts";
import { question } from "./asking.ts";
import { may, scopeIn, scoped } from "./auth.ts";

const name = z.string().max(300);
/** As a link says it, and what was saved before the catalog. */
const named = { show: name, only: z.record(name, name).optional(), by: name.optional() };
const how = { against: z.enum(["day", "week"]).optional(), top: z.number().int().min(1).max(50).optional() };

export const exploreValuesFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ show: name, q: name.optional() })).handler(({ data, context }) => exploreValues(data, context.actor));
export const exploreFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.union([scoped({ ask: question, ...how }), scoped({ ...named, ...how })])).handler(({ data, context }) => explore(data, context.actor));
/** What a link that says `show` and `only` asks, for an alert on it. */
export const askForFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(named)).handler(({ data, context }) => askFor(data, context.actor));
export const exploreAskFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data, context }) => exploreAsk(data, context.actor));
export const exploreKeptFn = createServerFn().middleware([may("telemetry:read")]).handler(() => exploreKept());

const saved = z.object({ in: z.literal("saved"), name, at: z.string().max(20_000) });
const onBoard = z.object({ in: z.literal("dashboard"), name, at: z.string().max(20_000), dashboard: z.string().optional(), called: name.optional(), question: z.union([z.object({ ask: question }), z.object({ env: z.string(), sql: z.string().max(20_000), drawn: z.enum(["lines", "table"]) })]) });
export const saveQuestionFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(saved).handler(({ data, context }) => keepQuestion(data, context.actor));
export const boardQuestionFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(onBoard).handler(({ data, context }) => keepQuestion(data, context.actor));

/** What SQL may read, with its columns and what each holds. */
export const sqlTablesFn = createServerFn().middleware([may("telemetry:read")]).handler(() => consoleTables());
export const runSqlFn = createServerFn({ method: "POST" }).middleware([may("sql:run")]).validator(scoped({ sql: z.string().max(20_000) })).handler(({ data, context }) => typingSql(context.actor, () => runConsole(data)));

// ── Metrics made on screen ───────────────────────────────────────────────────────────────────────────────────────────

const label = z.string().trim().min(1).max(100);
const description = z.string().max(300);
export const madeMetricsFn = createServerFn().middleware([may("telemetry:read")]).handler(() => madeMetrics().map((made) => { const twin = twinOf(made); return { ...made, ask: JSON.stringify(made.ask), charts: shownIn(made.id), twin: twin && { ...twin, ask: JSON.stringify(inCode(made, twin)) } }; }));
export const makeMetricFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ label, description: description.optional(), ask: question })).handler(({ data, context }) => saveMetric(data, context.actor));
export const changeMetricFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ id: name, label, description })).handler(({ data, context }) => saveMetric(data, context.actor));
export const dropMetricFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ id: name, use: z.literal("code").optional() })).handler(({ data, context }) => dropMetric(data, context.actor));
