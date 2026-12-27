/**
 * A connection the app keeps open on purpose, such as a live screen. It lasts as long as the page does, so it would fill
 * every list of what is slow. Conditions on `logs` and on `spans`.
 */
const NAMES = "'live', 'stream', 'sse', 'subscribe', 'ws', 'websocket'";
const LAST = (route: string) => `lower(arrayElement(splitByChar('/', ${route}), -1))`;
export const LIVE_LOG = `(Status = 101 OR LogAttributes['http.response.header.content-type'] LIKE 'text/event-stream%' OR LogAttributes['contentType'] LIKE 'text/event-stream%' OR ${LAST("Route")} IN (${NAMES}) OR startsWith(Route, '/__transmit/'))`;
export const isLiveRoute = (route: string) => route.startsWith("/__transmit/") || NAMES.includes(`'${route.split("/").at(-1)!.toLowerCase()}'`);
export const LEFT_OUT = (n: number) => `${n.toLocaleString("en-GB")} connections kept open on purpose, such as live screens, are left out: they are not slow.`;
