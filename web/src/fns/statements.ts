import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { statementList, statementPage } from "@server/api/statements.ts";
import { may, scoped } from "./auth.ts";

export const statementListFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({})).handler(({ data }) => statementList(data));
export const statementPageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ hash: z.string(), runs: z.enum(["slow", "failed", "latest", "rows"]).optional() })).handler(({ data }) => statementPage(data));
