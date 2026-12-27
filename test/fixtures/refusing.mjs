/** A shop on Node.js alone, that refuses, or fails. */
import { createServer } from "node:http";
import { logs, trace } from "@opentelemetry/api";

const step = (name, run) =>
  trace.getTracer("shop").startActiveSpan(name, async (span) => {
    try {
      return await run();
    } catch (error) {
      span.recordException(error);
      span.setStatus({ code: 2, message: error.message });
      throw error;
    } finally {
      span.end();
    }
  });
/** As pino gives it to OpenTelemetry: the error in a place of its own, and before that as one of the fields. */
const log = (severityText, body, id, error, isOlder) => {
  const copy = error && { type: error.name, name: error.name, message: error.message, stack: error.stack, statusCode: error.statusCode, status: error.status };
  logs.getLogger("pino").emit({ severityText, body, attributes: { id, ...(isOlder && { err: copy }) }, ...(!isOlder && { exception: copy }) });
};
const own = (message, more) => Object.assign(new Error(message), more);
const provider = () => own("The ledger has no account 7", { name: "AxiosError", status: 404 });
const answers = { "/taken": [409, "This number already belongs to Ada Lovelace."], "/broken": [500, "No stock"] };
const logging = {
  /** Fastify, for an error with a status. */
  "/log/own": async () => {
    const error = own("Ada Lovelace has it", { statusCode: 409 });
    log("info", error.message, "own", error);
    log("info", error.message, "older", error, true);
    return 409;
  },
  "/log/by-the-database": async () => {
    const error = own("Key (name)=(Ada Lovelace) exists");
    log("error", "could not reserve for Lovelace", "database", error);
    await step("reserve", () => Promise.reject(own("Lovelace has it", { cause: error }))).catch(() => {});
    log("info", "reserve", "beside");
    return 409;
  },
  /** As winston gives an error of Postgres: its fields are those of the line. */
  "/log/spread": async () => {
    const { message, stack } = own("duplicate key value violates unique constraint");
    const attributes = { id: "spread", stack, code: "23505", detail: "Key (name)=(Ada Lovelace) already exists.", where: "for Lovelace", parameters: ["Lovelace"], table: "people" };
    logs.getLogger("winston").emit({ severityText: "error", body: `could not reserve ${message}`, attributes });
    return 409;
  },
  /** Adonis, which writes a refusal without its error. */
  "/log/words": async () => {
    await step("reserve", () => Promise.reject(own("Ada Lovelace has it too", { statusCode: 409 }))).catch((error) => log("warn", error.message, "words"));
    return 409;
  },
  "/log/provider": async () => {
    await step("ask the ledger", () => Promise.reject(provider())).catch((error) => log("error", "no ledger", "provider", error));
    return 500;
  },
  "/log/slow": async (response) => {
    log("error", "no cache", "slow", own("The cache is away"));
    response.write("so far");
    await new Promise((resolve) => setTimeout(resolve, 8_000));
  },
};
const server = createServer(async (request, response) => {
  if (logging[request.url]) {
    const status = await logging[request.url](response);
    if (status) response.writeHead(status);
    return response.end();
  }
  const [status, message] = answers[request.url];
  await step("reserve", () => Promise.reject(new Error(message))).catch(() => response.writeHead(status).end());
}).listen(0, "127.0.0.1", async () => {
  // Nobody asked for this one: it is a task of the start.
  await step("nightly", () => Promise.reject(provider())).catch((error) => log("error", "no ledger tonight", "nightly", error));
  console.log(`port ${server.address().port}`);
});
