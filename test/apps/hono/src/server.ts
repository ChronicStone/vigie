import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { app } from "./app.ts";
import { stopWork } from "./jobs.ts";

app.get("*", serveStatic({ root: "dist" }));

const server = serve({ fetch: app.fetch, port: Number(process.env.PORT) });

process.once("SIGTERM", async () => {
  server.close();
  await stopWork();
});
