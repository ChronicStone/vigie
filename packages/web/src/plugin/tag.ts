import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type PageOptions } from "../page/options.ts";

const read = (name: string) => readFileSync(join(dirname(dirname(fileURLToPath(import.meta.url))), name), "utf8");
/** `first` is in the page and `late` comes after it. `whole` is all of it at once, while one writes the app. */
export const PAGE = { first: read("first.js"), late: read("late.js"), whole: read("page.js") };

const attribute = (text: string) => `"${text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}"`;

/**
 * The tag of a page: what it says of itself, where the rest is, and the few lines that must be there before the app. `src`
 * is none while one writes the app. Without `inline` it runs nothing.
 */
export function tagOf(options: PageOptions, src?: string, inline = true, more = "") {
  const about = `<script id="vigie"${more}${inline ? "" : ' type="application/json"'} data-options=${attribute(JSON.stringify(options))}`;
  return `${about}${src ? ` data-src=${attribute(src)}` : ""}>${!src ? PAGE.whole : inline ? PAGE.first : ""}</script>`;
}
