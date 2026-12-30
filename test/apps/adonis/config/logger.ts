import { defineConfig, targets } from "@adonisjs/core/logger";
import env from "#start/env";

export default defineConfig({
  default: "app",
  loggers: { app: { enabled: true, name: env.get("APP_NAME"), level: "info", transport: { targets: [targets.file({ destination: 1 })] } } },
});
