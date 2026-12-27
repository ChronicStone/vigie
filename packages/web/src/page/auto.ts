/** The browser part as one file, for a page that loads it by a tag: `<script id="vigie" src="…" data-options="{…}">`. */
import { type PageOptions } from "./options.ts";
import { start } from "./start.ts";

const { options } = ((document.currentScript ?? document.getElementById("vigie")) as HTMLElement | null)?.dataset ?? {};
if (options) start(JSON.parse(options) as PageOptions);
