import "../otel.js";
await import("reflect-metadata");
const { Ignitor, prettyPrintError } = await import("@adonisjs/core/ignitor");

const APP_ROOT = new URL("../", import.meta.url);
const importer = (path: string) => import(path.startsWith(".") ? new URL(path, APP_ROOT).href : path);

new Ignitor(APP_ROOT, { importer })
  .tap((app) => {
    app.booting(async () => {
      await import("#start/env");
    });
    app.listen("SIGTERM", () => app.terminate());
  })
  .httpServer()
  .start()
  .catch((error) => {
    process.exitCode = 1;
    void prettyPrintError(error);
  });
