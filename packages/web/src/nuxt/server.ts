// @ts-expect-error made by the module, in the build of the app
import options from "#vigie";
import { listenToCalls } from "../server/calls.ts";
import { listenToNode } from "../server/node.ts";
import { listenToNuxt } from "../server/nuxt.ts";
import { failed, inside, readConsole, readStacks, rootOf } from "../server/request.ts";
import { open } from "../server/send.ts";
import { changeTag, type PageTag } from "../server/tag.ts";
import { asWritten } from "../server/written.ts";

type Thrown = { statusCode?: number; status?: number; cause?: unknown };
type Event = { context?: { matchedRoute?: { path?: string; route?: string } } };
type Nitro = { hooks: { hook(name: "error", run: (error: Thrown) => void): void; hook(name: "request", run: (event: Event) => void): void; hook(name: "render:html", run: (page: { head: string[] }) => void): void } };
/** What renders the pages takes all that no other route does. */
const PAGES = "/**";

/** What this server was told when it was started. One build may be in two places, and its pages say which. */
function told({ env }: { env: Record<string, string | undefined> }): PageTag {
  const said: PageTag = { url: env.VIGIE_PAGE_URL?.replace(/\/$/, ""), key: env.VIGIE_BROWSER_KEY, environment: env.VIGIE_ENVIRONMENT, release: env.VIGIE_RELEASE || env.APP_VERSION };
  return Object.fromEntries(Object.entries(said).filter(([, value]) => value));
}

/** Of Nitro: before its first request. */
export default function vigie(nitro: Nitro) {
  // It draws pages in a build, for a server that is not there yet: nobody asked for them.
  if ((import.meta as { prerender?: boolean }).prerender) return;
  open(options);
  listenToNode();
  listenToCalls();
  listenToNuxt();
  readConsole();
  // Only a build has a number.
  if (!options.build) readStacks(asWritten);
  const now = told(process);
  if (Object.keys(now).length) nitro.hooks.hook("render:html", (page) => void (page.head = page.head.map((part) => changeTag(part, (options) => ({ ...options, ...now })))));
  // Nitro knows the route by the name of its file, once it has found it.
  nitro.hooks.hook("request", (event) => {
    const one = inside();
    if (!one) return;
    rootOf(one).find = () => {
      const { path, route = path } = event.context?.matchedRoute ?? {};
      return route === PAGES ? undefined : route;
    };
  });
  // A page that does not exist is an answer, and no error. What was thrown may be inside the one that says it.
  nitro.hooks.hook("error", (error) => {
    const one = inside();
    if (one && (error.statusCode ?? error.status ?? 500) > 499) failed(one, error.cause instanceof Error ? error.cause : error);
  });
}
