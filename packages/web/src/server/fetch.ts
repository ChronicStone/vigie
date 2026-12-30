import { type ServerResponse } from "node:http";
import { listenToCalls } from "./calls.ts";
import { FILE } from "./files.ts";
import { type Answering, begin, failed, inside, join, mayBeKept, now, readConsole, round, tell, tellStage, traceHeader, within } from "./request.ts";

type Handler<Rest extends unknown[]> = (request: Request, ...rest: Rest) => Response | Promise<Response>;

/** Around the handler of a framework that answers a `Request` with a `Response`. */
export function serving<Rest extends unknown[]>(real: Handler<Rest>): Handler<Rest> {
  listenToCalls();
  readConsole();
  return (request, ...rest) => {
    const already = inside();
    const one = already && !already.taken ? already : begin(request.method, request.url, request.headers.get("traceparent"));
    one.taken = true;
    join(one);
    return within(one, async () => {
      let response: Response;
      try {
        response = await real(request, ...rest);
      } catch (error) {
        failed(one, error);
        tell(one, 500);
        throw error;
      }
      return one.isHeld ? response : follow(one, response);
    });
  };
}

/** Around all that a server does for one request: its own hooks and routes too, where a logger says what it knows of it. Told by the framework inside, or here when that one never saw it. */
export function holding<Rest extends unknown[]>(real: Handler<Rest>): Handler<Rest> {
  listenToCalls();
  readConsole();
  return (request, ...rest) => {
    // It asks itself, without leaving the process.
    if (inside()) return real(request, ...rest);
    const one = begin(request.method, request.url, request.headers.get("traceparent"));
    one.isHeld = true;
    endWith(one, (request as OfNode).runtime?.node?.res);
    return within(one, async () => {
      let response: Response;
      try {
        response = await real(request, ...rest);
      } catch (error) {
        if (!one.told) {
          failed(one, error);
          tell(one, 500);
        }
        throw error;
      }
      if (one.told || !(response instanceof Response)) return response;
      if (!one.taken && (FILE.test(response.headers.get("content-type") ?? "") || response.headers.has("last-modified"))) return response;
      return follow(one, response);
    });
  };
}

type OfNode = Request & { runtime?: { node?: { res?: ServerResponse } } };
/** Under Nitro, the server of Node has the last word: a logger hears from it that all has left, out of the request, unless it is told in it. */
function endWith(one: Answering, response?: ServerResponse) {
  if (!response || response.closed) return;
  const { emit } = response;
  let status: number | undefined;
  one.ends = (known) => {
    status = known;
    if (response.closed) tell(one, known);
  };
  response.emit = function (this: ServerResponse, ...said: Parameters<typeof emit>) {
    if (said[0] === "close" && status !== undefined) tell(one, status);
    return said[0] === "close" || said[0] === "finish" ? within(one, () => emit.apply(this, said)) : emit.apply(this, said);
  } as typeof emit;
}

/** What goes on after it was given: a page as it is rendered, events, and lines one at a time. */
const GOES_ON = /text\/(?:html|event-stream)|application\/(?:x-)?ndjson/i;

function follow(one: Answering, response: Response) {
  const { status, headers, body } = response;
  const over = () => (one.ends ? one.ends(status) : tell(one, status));
  const type = headers.get("content-type") ?? "";
  if (!body || !GOES_ON.test(type)) {
    over();
    return response;
  }
  if (type.includes("text/html")) one.isPage = true;
  let first = 0;
  let bytes = 0;
  const begun = () => {
    if (!one.isPage) return;
    first = now();
    one.facts["ssr.firstByteMs"] = round(first - one.start);
    if (!one.loaded) return;
    tellStage(one, { name: "render", from: one.loaded, to: first });
    one.facts["ssr.renderMs"] = round(first - one.loaded);
  };
  const ended = () => {
    if (one.told) return;
    if (first) tellStage(one, { name: "stream", from: first });
    if (one.isPage) Object.assign(one.facts, { "ssr.streamMs": first ? round(now() - first) : undefined, "ssr.bytes": bytes });
    over();
  };
  const reader = body.getReader();
  // Pulled only as fast as the browser takes it, and stopped when it leaves.
  const counted = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await within(one, () => reader.read());
        if (done) {
          ended();
          return controller.close();
        }
        if (!first) begun();
        bytes += value.byteLength;
        controller.enqueue(value);
      } catch (error) {
        failed(one, error);
        ended();
        controller.error(error);
      }
    },
    cancel(reason) {
      one.facts["ssr.left"] = true;
      ended();
      return within(one, () => reader.cancel(reason));
    },
  });
  const said = new Response(counted, response);
  if (!mayBeKept(headers.get("cache-control"))) said.headers.append("server-timing", traceHeader(one));
  return said;
}
