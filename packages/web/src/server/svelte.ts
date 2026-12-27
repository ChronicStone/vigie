import { pageAt, shapeOf } from "../known.ts";
import { listenToNode } from "./node.ts";
import { readConsole } from "./request.ts";
import { type Fields } from "./send.ts";
import { followSpans, type Reading } from "./spans.ts";

const STAGES: Record<string, string> = { "sveltekit.endpoint": "endpoint", "sveltekit.form_action": "form action", "sveltekit.remote.call": "remote function", fetch: "fetch" };
/** `src/routes/products/[id]/+page.server.js` is `/products/[id]`, and a layout is said to be one. */
const loaderOf = ({ "sveltekit.load.node_id": id, "http.route": route }: Fields) => {
  const file = String(id ?? "").replace(/^.*?routes/, "");
  return /\+(page|layout)/.test(file) ? `${file.replace(/\/\+(page|layout).*$/, "") || "/"}${file.includes("+layout") ? " layout" : ""}` : String(route);
};

const SVELTE: Reading = {
  calls: true,
  request({ name, attributes: a, root }) {
    if (name !== "sveltekit.handle.root" || a["sveltekit.is_sub_request"]) return undefined;
    const path = URL.parse(String(a["http.url"]))?.pathname ?? "/";
    const known = a["http.route"] === "unknown" || !a["http.route"] ? undefined : String(a["http.route"]);
    const route = known && pageAt(known, path);
    return { method: a["http.method"], status: (root.status ?? Number(a["http.response.status_code"])) || 200, "route.pattern": route, path: route === known ? shapeOf(path) : route, "ssr.navigation": a["sveltekit.is_data_request"] || undefined };
  },
  stage: ({ name, attributes }) => (name === "sveltekit.load" ? `load ${loaderOf(attributes)}` : STAGES[name]),
  over({ name, attributes, root }, ms) {
    const { facts } = root;
    // Only what is inside the hooks of the app knows how it was answered.
    if (name === "sveltekit.resolve") root.status = Number(attributes["http.response.status_code"]) || undefined;
    if (name !== "sveltekit.load") return;
    facts["ssr.loaders"] = Number(facts["ssr.loaders"] ?? 0) + 1;
    if (ms >= Number(facts["ssr.slowestLoaderMs"] ?? 0)) Object.assign(facts, { "ssr.slowestLoader": loaderOf(attributes), "ssr.slowestLoaderMs": ms });
  },
};

listenToNode();
readConsole();
followSpans(SVELTE);

/** What SvelteKit takes of `@opentelemetry/api`, for an app that does not have it. */
type Api = { trace: unknown; context: unknown; propagation: unknown };
export const { trace, context, propagation } = (globalThis as unknown as Record<symbol, Api>)[Symbol.for("opentelemetry.js.api.1")]!;
export const SpanStatusCode = { UNSET: 0, OK: 1, ERROR: 2 };
