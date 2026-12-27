// @ts-expect-error made by the module, in the build of the app
import { hides, isPublic, tag } from "#vigie-tag";
import { makePublic, pageAt } from "../known.ts";
import { putIn } from "../server/head.ts";
import { changeTag, type PageTag } from "../server/tag.ts";
import { patternOf, type Route } from "../wraps/vue-router.ts";

type Event = { context: { vigie?: () => Route | undefined } };
type Nitro = { hooks: { hook(name: "render:html", run: (page: { head: string[] }, about: { event: Event }) => void): void } };

/** What this server was told when it was started. One build may be in two places, and its pages say which. */
function told({ env }: { env: Record<string, string | undefined> }): PageTag {
  const said: PageTag = { url: env.VIGIE_PAGE_URL?.replace(/\/$/, ""), key: env.VIGIE_BROWSER_KEY, environment: env.VIGIE_ENVIRONMENT, release: env.VIGIE_RELEASE };
  return Object.fromEntries(Object.entries(said).filter(([, value]) => value));
}
const written = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
/** What this page is called, or that nothing may be said of it until the app is there. */
function about(route?: Route) {
  const name = route && patternOf(route);
  if (name === undefined ? hides : route?.meta?.vigie === false) return " data-apart";
  return name === undefined ? "" : ` data-route="${written(pageAt(name.replace(/\/$/, "") || "/", route!.path))}"`;
}

/**
 * Of Nitro, which writes every page: for each visit, in a build, and the empty one of an app without a server. The tag is
 * in the HTML and nowhere else, so the browser never puts back one that was changed or taken away.
 */
export default function vigie(nitro: Nitro) {
  if (isPublic) makePublic();
  // Pages that are drawn in a build are for a place that is not known yet.
  const now = (import.meta as { prerender?: boolean }).prerender ? {} : told(process);
  const own: string = Object.keys(now).length ? changeTag(tag, (options) => ({ ...options, ...now })) : tag;
  nitro.hooks.hook("render:html", (page, { event }) => {
    page.head = [putIn(page.head.join(""), own.replace(' id="vigie"', (id) => `${id}${about(event.context.vigie?.())}`))];
  });
}
