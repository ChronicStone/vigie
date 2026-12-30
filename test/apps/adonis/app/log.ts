import type { HttpContext } from "@adonisjs/core/http";
import { type AuditableLogger, createLogger, initLogger } from "evlog";
import { defineFrameworkIntegration } from "evlog/toolkit";
import { createLoggerStorage } from "evlog/toolkit/storage";
import env from "#start/env";

declare module "@adonisjs/core/http" {
  interface HttpContext {
    evlog: AuditableLogger;
  }
}

initLogger({ env: { service: env.get("APP_NAME") }, pretty: false });

const { storage, useLogger } = createLoggerStorage("request or job. Is the log middleware in start/kernel.ts?", "shop");
/** The logger of the request, or of the job, that this code is in. */
export { useLogger };

/** One event for each request, for `log_middleware.ts`. */
export const requests = defineFrameworkIntegration<HttpContext>({
  name: "adonis",
  extractRequest: ({ request }) => ({ method: request.method(), path: request.url(), headers: request.headers(), requestId: request.id() }),
  attachLogger: (ctx, logger) => void (ctx.evlog = logger as AuditableLogger),
  storage,
});

/** One event around a job, or any other work that is no request. */
export async function withLogger<Result>(operation: string, work: (logger: AuditableLogger) => Promise<Result>): Promise<Result> {
  const logger = createLogger({ operation }) as AuditableLogger;
  try {
    return await storage.run(logger, () => work(logger));
  } catch (error) {
    logger.error(error as Error);
    throw error;
  } finally {
    logger.emit();
  }
}
