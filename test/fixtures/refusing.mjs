/** A shop on Node.js alone, that refuses, or fails. */
import { createServer } from "node:http";
import { trace } from "@opentelemetry/api";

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
const answers = { "/taken": [409, "This number already belongs to Ada Lovelace."], "/broken": [500, "No stock"] };
const server = createServer(async (request, response) => {
  const [status, message] = answers[request.url];
  await step("reserve", () => Promise.reject(new Error(message))).catch(() => response.writeHead(status).end());
}).listen(0, "127.0.0.1", () => console.log(`port ${server.address().port}`));
