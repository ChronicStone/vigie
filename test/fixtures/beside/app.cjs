/** The same shop, all in `require`. API: another version of what an app speaks to OpenTelemetry with. */
if (process.env.THEIRS) require(process.env.THEIRS);
const { trace } = require(process.env.API ?? "@opentelemetry/api");
const express = require("express");

const app = express();
app.get("/stock", (_, response) => response.json({ left: 3 }));
app.get("/orders/:id", async ({ params }, response) => {
  trace.getActiveSpan()?.setAttribute("order.id", params.id);
  await trace.getTracer("shop").startActiveSpan("price", async (span) => (await Promise.resolve(), span.end()));
  const { left } = await (await fetch(`http://127.0.0.1:${server.address().port}/stock`)).json();
  response.json({ left });
});
const server = app.listen(0, "127.0.0.1", () => console.log(`port ${server.address().port}`));
