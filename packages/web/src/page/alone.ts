import { makePublic, pageAt } from "../known.ts";
import { early } from "./early.ts";
import { isRefused, openLeft } from "./left.ts";
import { type PageOptions } from "./options.ts";
import { patternIn } from "./routes.ts";

/** For an app whose HTML is made by its framework: what must be there first is in its files, before everything else, and `load` brings the rest. */
export function begin({ routes = [], ...options }: PageOptions & { routes?: string[] }, load: (failed: () => void) => void) {
  if (isRefused(options)) return;
  if (options.addresses === "public") makePublic();
  const { pathname } = location;
  const route = patternIn(routes)(pathname);
  early(openLeft(options, load, route && pageAt(route, pathname)));
}
