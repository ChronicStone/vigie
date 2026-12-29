import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { lineAbout, lineCode } from "@server/api/line-about.ts";
import { logEvent } from "@server/api/logs.ts";
import { runWidget } from "@server/api/dashboards.ts";
import { globalSearch } from "@server/app.ts";
import { addSavedView, dropSavedView, savedViews } from "@server/api/saved-views.ts";
import { shell } from "@server/api/shell.ts";
import { may, scoped } from "./auth.ts";

const envIn = z.object({ env: z.string() });

export const shellFn = createServerFn().middleware([may("telemetry:read")]).validator(envIn).handler(({ data, context }) => shell(data, context.actor));
export const searchFn = createServerFn().middleware([may("telemetry:read")]).validator(envIn.extend({ q: z.string() })).handler(({ data }) => globalSearch(data));

export const logEventFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data }) => logEvent(data.id));
export const lineAboutFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data }) => lineAbout(data));
export const lineCodeFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data }) => lineCode(data));
export const savedViewsFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ scope: z.string() })).handler(({ data }) => savedViews(data.scope));
export const addSavedViewFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ name: z.string().min(1), scope: z.string(), filter: z.string() })).handler(({ data, context }) => addSavedView(data, context.actor));
export const dropSavedViewFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data, context }) => dropSavedView(data, context.actor));

/** What a dashboard or a page shows, for anyone who may read it. */
export const runWidgetFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(scoped({ sql: z.string() })).handler(({ data, context }) => runWidget(data, context.actor));

