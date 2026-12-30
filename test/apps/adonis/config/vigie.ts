import { defineConfig } from "@vigiejs/adonis";
import env from "#start/env";

export default defineConfig({
  url: env.get("VIGIE_URL"),
  key: env.get("VIGIE_KEY"),
  service: env.get("APP_NAME"),
});
