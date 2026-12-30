import { defineConfig, drivers } from "@adonisjs/queue";

export default defineConfig({
  default: "redis",
  adapters: { redis: drivers.redis({ connectionName: "main" }) },
  worker: { concurrency: 5, idleDelay: "200ms" },
  locations: ["./app/jobs/**/*.{ts,js}"],
});
