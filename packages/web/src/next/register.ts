import { pageAt, shapeOf } from "../known.ts";
import { type PageOptions } from "../page/options.ts";
import { readStacks } from "../server/request.ts";
import { open } from "../server/send.ts";
import { followSpans, type Reading } from "../server/spans.ts";
import { asWritten } from "../server/written.ts";

/** Next.js follows its own requests, and says so to whoever listens. These are its words for what Vigie calls otherwise. */
const STAGES: Record<string, string> = {
  "AppRender.getBodyResult": "render",
  "AppRender.fetch": "fetch",
  "Render.getServerSideProps": "getServerSideProps",
  "Render.getStaticProps": "getStaticProps",
  "Render.renderDocument": "render",
  "ResolveMetadata.generateMetadata": "metadata",
  "AppRouteRouteHandlers.runHandler": "route handler",
  "Node.runHandler": "route handler",
  "Middleware.execute": "middleware",
};
const typeOf = ({ attributes }: { attributes: Record<string, unknown> }) => String(attributes["next.span_type"] ?? "");

const NEXT: Reading = {
  request(span) {
    if (typeOf(span) !== "BaseServer.handleRequest") return undefined;
    const { attributes: a, root } = span;
    const known = a["next.route"] ?? a["http.route"];
    const path = String(a["http.target"] ?? "/").replace(/[?#].*$/, "");
    const route = known && pageAt(String(known), path);
    const status = Number(a["http.status_code"]) || 200;
    const isPage = root.seen.has("render");
    return {
      method: a["http.method"], status, "route.pattern": route, path: route === known ? shapeOf(path) : route,
      // Next has pages that it made before, and answers them without a render.
      "ssr.cache": !isPage && !root.seen.has("route handler") && route && status < 300 ? "hit" : undefined,
      "ssr.navigation": a["next.rsc"] || undefined,
    };
  },
  stage: (span) => STAGES[typeOf(span)],
  over(span, ms) {
    const name = STAGES[typeOf(span)];
    if (name) span.root.seen.add(name);
    if (name === "render") span.root.facts["ssr.renderMs"] = ms;
  },
};

/** For `instrumentation.ts`, where Next runs without reading its configuration: a standalone build, or a function at a host. */
export function register(options?: Partial<PageOptions>) {
  if (process.env.NEXT_RUNTIME === "edge") return;
  const known = JSON.parse(process.env.VIGIE_PAGE ?? "{}") as Partial<PageOptions>;
  if (!followSpans(NEXT)) return;
  if (process.env.NODE_ENV === "development") readStacks(asWritten);
  open({ service: "web", url: "", ...known, ...options });
}
