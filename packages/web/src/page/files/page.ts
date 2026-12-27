/** The browser part as one file, at once, while one writes the app: `<script id="vigie" data-options="{…}">`. */
import { start } from "../now.ts";
import { type PageOptions } from "../options.ts";

const { options } = ((document.currentScript ?? document.getElementById("vigie")) as HTMLElement | null)?.dataset ?? {};
if (options) start(JSON.parse(options) as PageOptions);
