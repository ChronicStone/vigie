/** A small shop with an OpenTelemetry of its own, or a Sentry, loaded by whoever starts it, or here, before anything else, when THEIRS says which. */
if (process.env.THEIRS) await import(process.env.THEIRS);
const { trace } = await import("@opentelemetry/api");
const { default: express } = await import("express");

const app = express();
app.get("/stock", (_, response) => response.json({ left: 3 }));
app.get("/orders/:id", async ({ params }, response) => {
  // On the span of the request, as an app writes there what only it knows.
  trace.getActiveSpan()?.setAttribute("order.id", params.id);
  await trace.getTracer("shop").startActiveSpan("price", async (span) => (await Promise.resolve(), span.end()));
  const { left } = await (await fetch(`http://127.0.0.1:${server.address().port}/stock`)).json();
  response.json({ left });
});
const server = app.listen(0, "127.0.0.1", () => console.log(`port ${server.address().port}`));
