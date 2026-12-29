/**
 * A connection the app keeps open on purpose, such as a live screen. It lasts as long as the page does, so it would fill
 * every list of what is slow. Conditions on `logs` and on `spans`.
 */
const NAMES = "'live', 'stream', 'sse', 'subscribe', 'ws', 'websocket'";
const LAST = (route: string) => `lower(arrayElement(splitByChar('/', ${route}), -1))`;
/** A route as a column has it. */
export const LIVE_ROUTE = (route: string) => `(${LAST(route)} IN (${NAMES}) OR startsWith(${route}, '/__transmit/'))`;
export const LIVE_LOG = `(Status = 101 OR LogAttributes['http.response.header.content-type'] LIKE 'text/event-stream%' OR LogAttributes['contentType'] LIKE 'text/event-stream%' OR ${LIVE_ROUTE("Route")})`;
/** The same on `spans`, for the list of the slowest. A route is only called live there once it was open for long: nobody is told that it was left out. */
export const LIVE_SPAN = `(HttpStatus = 101 OR SpanAttributes['http.response.header.content-type'] LIKE 'text/event-stream%' OR (${LIVE_ROUTE("HttpRoute")} AND Duration >= 30 * 1e9))`;
export const isLiveRoute = (route: string) => route.startsWith("/__transmit/") || NAMES.includes(`'${route.split("/").at(-1)!.toLowerCase()}'`);
/** More are not counted one by one. */
export const MOST_LIVE = 500;
export const LEFT_OUT = (n: number, most = Infinity) => n === 1 ? "1 connection kept open on purpose, such as a live screen, is left out: it is not slow." : `${n.toLocaleString("en-GB")}${n >= most ? " or more" : ""} connections kept open on purpose, such as live screens, are left out: they are not slow.`;
