/**
 * A connection the app keeps open on purpose, such as a live screen. It lasts as long as the page does, so it would fill
 * every list of what is slow. Conditions on `logs` and on `spans`.
 */
const NAMES = "'live', 'stream', 'sse', 'subscribe', 'ws', 'websocket'";
const LAST = (route: string) => `lower(arrayElement(splitByChar('/', ${route}), -1))`;
/** A route as a column has it. */
export const LIVE_ROUTE = (route: string) => `(${LAST(route)} IN (${NAMES}) OR startsWith(${route}, '/__transmit/'))`;
export const LIVE_LOG = `(Status = 101 OR LogAttributes['http.response.header.content-type'] LIKE 'text/event-stream%' OR LogAttributes['contentType'] LIKE 'text/event-stream%' OR ${LIVE_ROUTE("Route")})`;
const LONG = "Duration >= 30 * 1e9";
/**
 * The same on `spans`, for the list of the slowest: nobody is told that it was left out, so only what was open for long is.
 * An answer that streams for ten seconds is slow for whoever reads it. `here` says which spans are looked at: what they
 * carry is read of the few long ones, and not of all of them.
 */
export const liveSpan = (here: string) => `(HttpStatus = 101 OR (${LONG} AND (${LIVE_ROUTE("HttpRoute")} OR SpanId IN (SELECT SpanId FROM spans PREWHERE ${LONG} WHERE ${here} AND SpanAttributes['http.response.header.content-type'] LIKE 'text/event-stream%'))))`;
export const isLiveRoute = (route: string) => route.startsWith("/__transmit/") || NAMES.includes(`'${route.split("/").at(-1)!.toLowerCase()}'`);
/** More are not counted one by one. */
export const MOST_LIVE = 500;
export const LEFT_OUT = (n: number, most = Infinity) => n === 1 ? "1 connection kept open on purpose, such as a live screen, is left out: it is not slow." : `${n.toLocaleString("en-GB")}${n >= most ? " or more" : ""} connections kept open on purpose, such as live screens, are left out: they are not slow.`;
