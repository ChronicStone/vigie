import { listenToCalls } from "./calls.ts";
import { listenToNode } from "./node.ts";
import { begin, failed, inside, join, now, readConsole, rootOf, round, stage, tell } from "./request.ts";

type Render = (...args: unknown[]) => unknown;

listenToNode();
listenToCalls();
readConsole();

const isPromise = (value: unknown): value is Promise<unknown> => typeof (value as Promise<unknown> | undefined)?.then === "function";

/**
 * Around the renderers of Vue. Node says when the request began and ended. Where nobody says it, in Bun or at the edge, the
 * render is all there is of the request, and is told alone.
 */
export const renderer =
  (real: Render, name: string): Render =>
  (...args) => {
    const known = inside();
    const one = known ?? begin("GET", (args[1] as { url?: string } | undefined)?.url ?? "/");
    const root = rootOf(one);
    root.isPage = true;
    join(root);
    const from = now();
    const over = (error?: unknown) => {
      if (error) failed(one, error);
      root.facts["ssr.renderMs"] = round(now() - from);
      if (!known) tell(one, error ? 500 : 200);
    };
    try {
      const out = stage(one, "render", () => real(...args));
      // A stream is read later, and is over when the answer is.
      if (isPromise(out)) out.then(() => over(), over);
      else if (name === "renderToString" || known) root.facts["ssr.renderMs"] = round(now() - from);
      else over();
      return out;
    } catch (error) {
      over(error);
      throw error;
    }
  };

type Route = { path: string; matched: { path: string }[] };
type Router = { afterEach(after: (to: Route) => void): void };
/** Which route the page is for, as the router of the app chose it. */
export const router =
  (real: (...args: unknown[]) => Router) =>
  (...args: unknown[]) => {
    const made = real(...args);
    const one = inside();
    if (one) made.afterEach(({ matched }) => void (rootOf(one).route = matched.at(-1)?.path.replaceAll("()", "")));
    return made;
  };
