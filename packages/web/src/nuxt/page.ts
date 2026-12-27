// @ts-expect-error of the app that this is in
import { defineNuxtPlugin } from "#app";
import { now, round } from "../page/look.ts";
import { page } from "../page/here.ts";

type Hooks = { hook(name: string, run: (...args: never[]) => void): void; payload: { serverRendered?: boolean } };

/** What Nuxt tells its own plugins of a page. */
export default defineNuxtPlugin((nuxt: Hooks) => {
  nuxt.hook("vue:error", (error: unknown, instance: { $options?: { __name?: string } } | null, info: string) => {
    page()?.broke(error, "caught", { "error.component": instance?.$options?.__name, "error.during": info });
  });
  nuxt.hook("app:error", (error: unknown) => page()?.broke(error, "uncaught"));
  // It loads its pages while it hydrates, so the end is when the last of them is there.
  if (!nuxt.payload.serverRendered) return;
  const from = now();
  let isOver = false;
  nuxt.hook("app:suspense:resolve", () => {
    if (isOver) return;
    isOver = true;
    page()?.facts({ "hydration.start": round(from), "hydration.ms": round(now() - from) });
  });
});
