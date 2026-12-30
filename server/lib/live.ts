/**
 * A connection the app keeps open on purpose, such as a live screen. It lasts as long as the page does, so it would fill
 * every list of what is slow. Conditions on `logs` and on `spans`.
 */
const NAMES = "'live', 'stream', 'sse', 'subscribe', 'ws', 'websocket'";
const LAST = (route: string) => `lower(arrayElement(splitByChar('/', ${route}), -1))`;
/** A route as a column has it. */
export const LIVE_ROUTE = (route: string) => `(${LAST(route)} IN (${NAMES}) OR startsWith(${route}, '/__transmit/'))`;
export const LIVE_LOG = `(Status = 101 OR LogAttributes['http.response.header.content-type'] LIKE 'text/event-stream%' OR LogAttributes['contentType'] LIKE 'text/event-stream%' OR ${LIVE_ROUTE("Route")})`;
/**
 * The same on `spans`, for the list of the slowest: nobody is told that it was left out, so only what was open for long is.
 * An answer that streams for ten seconds is slow for whoever reads it. How long each took is known to the nanosecond, and
 * is what the list reads anyway: that says which they are.
 * `kept`: the routes of HELD_ROUTES, where one that somebody closed after ten seconds is no slow answer either.
 */
const OPEN_SPAN = `(HttpStatus = 101 OR ${LIVE_ROUTE("HttpRoute")} OR SpanAttributes['http.response.header.content-type'] LIKE 'text/event-stream%')`;
export const LIVE_SPANS = (here: string, kept?: string) => `SELECT Duration FROM spans PREWHERE Duration >= 30 * 1e9 WHERE ${here} AND ${OPEN_SPAN}${kept ? `
  UNION ALL SELECT Duration FROM spans PREWHERE Duration BETWEEN 1e9 AND 30 * 1e9 WHERE ${here} AND ${OPEN_SPAN} AND HttpRoute IN ${kept}` : ""}`;
/**
 * Where most connections are open for long, and there are a few of them. Only what took a second is read, and counted: by its route alone,
 * every request of the period would be, and a median keeps what it has read.
 */
export const HELD_ROUTES = (here: string) => `SELECT HttpRoute AS route FROM spans PREWHERE Duration >= 1e9 WHERE ${here} AND HttpRoute != '' AND ${OPEN_SPAN} GROUP BY HttpRoute HAVING count() > 2 AND countIf(Duration >= 30 * 1e9) * 2 >= count() LIMIT 200`;
export const isLiveRoute = (route: string) => route.startsWith("/__transmit/") || NAMES.includes(`'${route.split("/").at(-1)!.toLowerCase()}'`);
/** More are not counted one by one. */
export const MOST_LIVE = 500;
export const LEFT_OUT = (n: number, most = Infinity) => n === 1 ? "1 connection kept open on purpose, such as a live screen, is left out: it is not slow." : `${n.toLocaleString("en-GB")}${n >= most ? " or more" : ""} connections kept open on purpose, such as live screens, are left out: they are not slow.`;
