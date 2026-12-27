import { listenToCalls } from "./calls.ts";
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
      return follow(one, response);
    });
  };
}

function follow(one: Answering, response: Response) {
  const { status, headers, body } = response;
  const over = () => tell(one, status);
  if (!body || !headers.get("content-type")?.includes("text/html")) {
    over();
    return response;
  }
  one.isPage = true;
  let first = 0;
  let bytes = 0;
  const begun = () => {
    first = now();
    one.facts["ssr.firstByteMs"] = round(first - one.start);
    if (!one.loaded) return;
    tellStage(one, { name: "render", from: one.loaded, to: first });
    one.facts["ssr.renderMs"] = round(first - one.loaded);
  };
  const ended = () => {
    if (one.told) return;
    if (first) tellStage(one, { name: "stream", from: first });
    Object.assign(one.facts, { "ssr.streamMs": first ? round(now() - first) : undefined, "ssr.bytes": bytes });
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
      return reader.cancel(reason);
    },
  });
  const said = new Response(counted, response);
  if (!mayBeKept(headers.get("cache-control"))) said.headers.append("server-timing", traceHeader(one));
  return said;
}
