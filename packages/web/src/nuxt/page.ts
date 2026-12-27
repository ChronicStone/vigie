// @ts-expect-error made by the plugin of Vite, which has it once for all that needs it
import "virtual:vigie/page";
// @ts-expect-error of the app that this is in. All of `#app` would bring `useAsyncData` and `$fetch` with it, 7 kB for a site that has none.
import { defineNuxtPlugin } from "#app/nuxt";
import { page } from "../page/here.ts";

const round = (ms: number) => Math.round(ms * 10) / 10;
type Hooks = { hook(name: string, run: (...args: never[]) => void): void; payload: { serverRendered?: boolean } };

/** What Nuxt tells its own plugins of a page. */
export default defineNuxtPlugin((nuxt: Hooks) => {
  nuxt.hook("vue:error", (error: unknown, instance: { $options?: { __name?: string } } | null, info: string) => {
    page()?.broke(error, "caught", { "error.component": instance?.$options?.__name, "error.during": info });
  });
  nuxt.hook("app:error", (error: unknown) => page()?.broke(error, "uncaught"));
  // It loads its pages while it hydrates, so the end is when the last of them is there.
  if (!nuxt.payload.serverRendered) return;
  const from = performance.now();
  let isOver = false;
  nuxt.hook("app:suspense:resolve", () => {
    if (isOver) return;
    isOver = true;
    page()?.facts({ "hydration.start": round(from), "hydration.ms": round(performance.now() - from) });
  });
});
