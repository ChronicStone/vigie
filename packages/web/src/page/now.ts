import { early } from "./early.ts";
import { isRefused, openLeft } from "./left.ts";
import { type PageOptions } from "./options.ts";
import { start as follow, type Written } from "./start.ts";

/** All of it at once: while one writes an app, or for a page that starts it by its own code. */
export function start(options: PageOptions, written?: Written) {
  if (isRefused(options)) return;
  early(openLeft(options, () => {}));
  return follow(written);
}
