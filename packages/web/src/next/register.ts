import { learnRoute, pageAt, shapeOf } from "../known.ts";
import { type PageOptions } from "../page/options.ts";
import { once, readStacks } from "../server/request.ts";
import { open, sendAll, sender } from "../server/send.ts";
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
    if (known) learnRoute(String(known));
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
  sendAsItEnds();
}
const EVERY = 5;
/** Listeners of ours, here and in the SDK, are not the app: with nobody else listening, the process has to end by itself. */
const ours = ((globalThis as { [name: symbol]: Set<Function> | undefined })[Symbol.for("vigie@1.listens")] ??= new Set());
/**
 * Next.js ends its process as soon as the last request is answered. So from the moment it is told to stop, what is said leaves
 * at once, and not a second later. `process.exit` ends when it is called: it is never replaced.
 */
function sendAsItEnds() {
  if (!once("exit")) return;
  sender()?.endsAtOnce?.();
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    const told = () => {
      // One that has nothing to finish ends in this very millisecond. What waits is still there then, and leaves by a socket that is open: sent from here, it would be lost on its way.
      if (process.listeners(signal).some((one) => !ours.has(one))) return void setTimeout(sendOften, EVERY).unref();
      void sendAll().finally(() => (process.off(signal, told), process.kill(process.pid, signal)));
    };
    ours.add(told);
    process.on(signal, told);
  }
}
/** A run of the SDK is over once this has sent what it said: Next.js may end in the same millisecond. */
const LEAVES = Symbol.for("vigie@1.leaves");
let isSending = false;
function sendOften() {
  if (isSending) return;
  isSending = true;
  const held = globalThis as { [LEAVES]?: () => Promise<unknown> };
  // A Vigie that is away is asked once a second, and holds nobody.
  void sendAll().then((isThere) => {
    held[LEAVES] = isThere ? sendAll : undefined;
    setTimeout(() => ((isSending = false), sendOften()), isThere ? EVERY : 1_000).unref();
  });
}
