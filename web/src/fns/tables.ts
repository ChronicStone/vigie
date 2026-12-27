import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { dbRows, dbSql } from "@server/api/database.ts";
import { tablePage, tableSizes } from "@server/api/tables.ts";
import { may, scoped } from "./auth.ts";

const filterIn = z.object({ column: z.string(), op: z.string(), value: z.string().optional() });

export const tableSizesFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string() })).handler(({ data, context }) => tableSizes(data, context.actor));
export const tablePageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ table: z.string() })).handler(({ data, context }) => tablePage(data, context.actor));
// Both check the right on the application's own data, and write the reading down.
export const tableRowsFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")])
  .validator(z.object({ table: z.string(), where: z.array(filterIn).optional(), find: z.string().optional(), sort: z.string().optional(), desc: z.boolean().optional(), offset: z.number().optional(), limit: z.number().optional() }))
  .handler(({ data: { where, find, ...data }, context }) => dbRows({ source: "pg", ...data, filters: where, search: find }, context.actor));
export const tableSqlFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ sql: z.string() })).handler(({ data, context }) => dbSql({ source: "pg", sql: data.sql }, context.actor));
