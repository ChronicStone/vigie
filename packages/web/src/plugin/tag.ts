import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type PageOptions } from "../page/options.ts";
import { LATER } from "./settings.ts";

const read = (name: string) => readFileSync(join(dirname(dirname(fileURLToPath(import.meta.url))), name), "utf8");
/** `first` is in the page and `late` comes after it. `whole` is all of it at once, while one writes the app. */
export const PAGE = { first: read("first.js"), late: read("late.js"), whole: read("page.js") };

const attribute = (text: string) => `"${text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}"`;

/**
 * The tag of a page: what it says of itself, where the rest is, and the few lines that must be there before the app. `src`
 * is none while one writes the app. Without `inline` it runs nothing, and neither does one that waits for its key: a policy that
 * refuses scripts in the HTML leaves it alone, and `changeTag` makes it a script when it has one.
 */
export function tagOf(options: PageOptions, src?: string, inline = true, more = "") {
  const waits = options.key === LATER;
  const first = waits ? JSON.stringify(PAGE.first).replaceAll("<", "\\u003c") : PAGE.first;
  const about = `<script id="vigie"${more}${inline && !waits ? "" : ' type="application/json"'} data-options=${attribute(JSON.stringify(options))}`;
  return `${about}${src ? ` data-src=${attribute(src)}` : ""}>${!src ? PAGE.whole : inline ? first : ""}</script>`;
}
