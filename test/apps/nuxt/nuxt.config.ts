export default defineNuxtConfig({
  compatibilityDate: "2026-12-01",
  modules: ["@vigiejs/web/nuxt"],
  nitro: {
    experimental: { tasks: true },
    scheduledTasks: { "*/2 * * * * *": ["parcels:collect"] },
  },
});
