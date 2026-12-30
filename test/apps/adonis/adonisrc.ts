import { defineConfig } from "@adonisjs/core/app";

export default defineConfig({
  commands: [() => import("@adonisjs/core/commands"), () => import("@adonisjs/queue/commands")],
  providers: [
    () => import("@adonisjs/core/providers/app_provider"),
    () => import("@adonisjs/static/static_provider"),
    () => import("@adonisjs/redis/redis_provider"),
    () => import("@adonisjs/queue/queue_provider"),
    () => import("@vigiejs/adonis/vigie_provider"),
  ],
  preloads: [() => import("#start/routes"), () => import("#start/kernel")],
  metaFiles: [{ pattern: "public/**", reloadServer: false }],
});
