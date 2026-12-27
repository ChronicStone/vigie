import { shapeOf } from "../known.ts";
import { type Answering, hex, inside, isFollowed, now, once, rootOf, tellStage } from "./request.ts";
import { builtin } from "./runtime.ts";
import { joins, sender } from "./send.ts";

/** What undici says of each call of `fetch`, in Node. */
type Asked = { origin: string | URL; path: string; method: string; headers: string | string[]; addHeader(name: string, value: string): void };
type Call = { one: Answering; from: number; span: string; status?: number };

/** The calls that a render makes, as Node tells them: nothing is put in the place of `fetch`. */
export function listenToCalls() {
  const channels = builtin("node:diagnostics_channel");
  if (!channels || !once("calls")) return;
  const open = new WeakMap<Asked, Call>();
  const on = (name: string, hear: (said: { request: Asked; response?: { statusCode: number }; error?: Error }) => void) => channels.subscribe(`undici:request:${name}`, (said) => hear(said as Parameters<typeof hear>[0]));
  on("create", ({ request }) => {
    const one = inside();
    if (!one || isFollowed() || `${request.origin}${request.path}`.startsWith(sender()?.url ?? "\n")) return;
    const span = hex(8);
    const said = /00-([\da-f]{32}-[\da-f]{16})-\d\d/.exec(String(request.headers));
    // A proxy sends on what it was sent. What anyone else wrote is of someone who follows calls already.
    if (said && said[1] !== `${one.trace}-${rootOf(one).parent}`) return;
    const header = `00-${one.trace}-${span}-01`;
    if (!said) {
      if (joins(request.origin, one.host)) request.addHeader("traceparent", header);
    }
    else if (typeof request.headers === "string") request.headers = request.headers.replace(said[0], header);
    else request.headers = request.headers.map((part) => (part === said[0] ? header : part));
    one.called ??= shapeOf(request.path.replace(/\?.*$/, ""));
    open.set(request, { one, from: now(), span });
    rootOf(one).calls++;
  });
  on("headers", ({ request, response }) => {
    const call = open.get(request);
    if (call) call.status = response?.statusCode;
  });
  const over = (request: Asked, error?: Error) => {
    const call = open.get(request);
    if (!call) return;
    open.delete(request);
    const { one, from, span, status } = call;
    const path = shapeOf(request.path.replace(/\?.*$/, ""));
    const { host } = new URL(request.origin);
    tellStage(one, { name: `${request.method} ${host}${path}`, kind: "client", from, span, parent: one.within, failed: Boolean(error) || (status ?? 0) > 499, more: { "http.request.method": request.method, "http.response.status_code": status, "url.template": path, "server.address": host, "error.type": error?.name } });
  };
  on("trailers", ({ request }) => over(request));
  on("error", ({ request, error }) => over(request, error));
}
