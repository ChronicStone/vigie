import { type IncomingMessage, type OutgoingHttpHeader, type OutgoingHttpHeaders, type ServerResponse } from "node:http";
import { type Answering, begin, enter, isFollowed, join, mayBeKept, nameOther, now, once, round, tell, traceHeader } from "./request.ts";
import { builtin } from "./runtime.ts";

type Served = { request: IncomingMessage; response: ServerResponse };
const OPEN = new WeakMap<ServerResponse, Answering>();

/** Files that are only read from a disk, and what a browser asks for without being told. */
const FILE = /^(?:text\/(?:css|javascript)|application\/(?:javascript|manifest\+json|wasm)|image\/|font\/|video\/|audio\/)/;
/** What Express knows of the route, and others who write it the same way. */
type Routed = IncomingMessage & { route?: { path?: unknown }; baseUrl?: string };

/** What Node says of each request of its own HTTP server, whatever framework is on it. Its files are left out. */
export function listenToNode() {
  const channels = builtin("node:diagnostics_channel");
  if (!channels || !once("node")) return;
  channels.subscribe("http.server.request.start", (said) => {
    const { request, response } = said as Served;
    const one = begin(request.method ?? "GET", request.url ?? "/", request.headers.traceparent as string | undefined);
    one.host = request.headers.host;
    enter(one);
    one.find = () => patternOf(request);
    OPEN.set(response, one);
    const { writeHead } = response;
    // The last moment for a header, and the first when it is known what the answer is.
    response.writeHead = function (this: ServerResponse, status: number, ...rest: unknown[]) {
      try {
        // A span around this request that nothing met before: SvelteKit says what it does to that one alone.
        if (!one.taken) join(one);
        const given = (rest.at(-1) ?? {}) as OutgoingHttpHeaders | OutgoingHttpHeader[];
        const says = (name: string) => String((Array.isArray(given) ? undefined : (given[name] ?? given[name.replace(/(^|-)\w/g, (letter) => letter.toUpperCase())])) ?? this.getHeader(name) ?? "");
        const type = says("content-type");
        one.isFile = !one.isPage && (FILE.test(type) || (/\.\w{2,5}$/.test(one.path) && (!type || says("last-modified") !== "")));
        if (type.includes("text/html")) {
          one.facts["ssr.firstByteMs"] = round(now() - one.start);
          // Nobody rendered it now: it was made before, for someone else or by the build.
          if (!one.isPage && !one.isMade) one.facts["ssr.cache"] = "hit";
          one.isPage = true;
          if (!mayBeKept(says("cache-control"))) this.appendHeader("server-timing", traceHeader(one));
        }
        if (!one.isFile) nameOther(one, status);
      } catch {}
      return (writeHead as (...args: unknown[]) => ServerResponse).call(this, status, ...rest);
    } as typeof writeHead;
    // Before its last byte left: the browser went away.
    response.once("close", () => {
      if (response.writableFinished) return;
      one.facts["ssr.left"] = true;
      over(response, one);
    });
  });
  channels.subscribe("http.server.response.finish", (said) => {
    const { response } = said as Served;
    const one = OPEN.get(response);
    if (one) over(response, one);
  });
}

function patternOf({ route, baseUrl = "" }: Routed) {
  return typeof route?.path === "string" ? `${baseUrl}${route.path}` : undefined;
}

function over(response: ServerResponse, one: Answering) {
  if (one.isFile || one.taken) return;
  // Its OpenTelemetry tells the requests, and this only what a page adds.
  if (isFollowed() && !one.isPage) return;
  const first = one.facts["ssr.firstByteMs"];
  if (typeof first === "number") one.facts["ssr.streamMs"] = round(now() - one.start - first);
  tell(one, response.statusCode);
}
