import { serveStatic } from "@hono/bun";
import { app } from "./app.ts";
import { stopWork } from "./jobs.ts";

app.get("*", serveStatic({ root: "dist" }));

const server = Bun.serve({ fetch: app.fetch, port: process.env.PORT });

process.once("SIGTERM", async () => {
  await server.stop();
  await stopWork();
});
