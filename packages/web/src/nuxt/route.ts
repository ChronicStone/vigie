// @ts-expect-error of the app that this is in
import { defineNuxtPlugin } from "#app/nuxt";

type Nuxt = { $router?: { currentRoute: { value: unknown } }; ssrContext?: { event: { context: Record<string, unknown> } } };

/** On the server: which page this is, for the tag that is written in it. */
export default defineNuxtPlugin((nuxt: Nuxt) => {
  if (nuxt.ssrContext) nuxt.ssrContext.event.context.vigie = () => nuxt.$router?.currentRoute.value;
});
