// @ts-expect-error made by the module, in the build of the app
import options from "#vigie-server";
import { listenToCalls } from "../server/calls.ts";
import { listenToNode } from "../server/node.ts";
import { listenToNuxt } from "../server/nuxt.ts";
import { failed, inside, join, readConsole, readStacks, rootOf } from "../server/request.ts";
import { open, sendAll } from "../server/send.ts";
import { asWritten } from "../server/written.ts";

type Thrown = { statusCode?: number; status?: number; cause?: unknown };
type Event = { context?: { matchedRoute?: { path?: string; route?: string } } };
type Nitro = { hooks: { hook(name: "error", run: (error: Thrown) => void): void; hook(name: "request", run: (event: Event) => void): void; hook(name: "close", run: () => Promise<void>): void } };
/** What renders the pages takes all that no other route does. */
const PAGES = "/**";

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
  // Nitro ends the process as soon as the last of these is over. Ours is that one: a worker of the app first ends its job in one of its own.
  queueMicrotask(() => nitro.hooks.hook("close", async () => void (await sendAll())));
  const asked = new WeakSet<object>();
  // Nitro knows the route by the name of its file, once it has found it.
  nitro.hooks.hook("request", (event) => {
    const one = inside();
    const root = one && rootOf(one);
    // What it asks of itself, without leaving the process, comes here too.
    if (!root || asked.has(root)) return;
    asked.add(root);
    join(root);
    root.find = () => {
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
