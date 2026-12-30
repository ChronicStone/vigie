/**
 * Where a Vigie is spoken to, and by whom: the server opens these, the CLI and the SDK knock, and a relay in an app lets
 * them through. Written once, so that none of them can come to differ from the others.
 */

/** What apps and pages send, on both ports. */
export const SENT = { traces: "/v1/traces", logs: "/v1/logs", metrics: "/v1/metrics", events: "/v1/events", definitions: "/v1/definitions" } as const;
/** What the one line of a CI says. Only the address of Vigie itself has these: the port that telemetry is sent to does not. */
export const RELEASED = { deployments: "/api/deployments", sourceMaps: "/api/source-maps", plan: "/api/definitions/plan", apply: "/api/definitions/apply", pushed: "/api/definitions/pushed" } as const;

/** How each kind of key begins. */
export const KEYS = { ingest: "vk_", browser: "vb_", api: "va_", mcp: "vm_", deploy: "vd_" } as const;
/** The project that a screen or a program names, by its id or its short name. */
export const PROJECT_HEADER = "x-vigie-project";

const MB = 1024 * 1024;
/** One request of a page, once unpacked. */
export const MOST_FROM_A_PAGE = MB;
/** The same through a relay, where the app holds it. A page sends 30 kB at once, and 38 kB for one error with the longest stack it keeps, three bytes a letter. */
export const MOST_THROUGH_A_RELAY = 128 * 1024;
/** One source map, unpacked. */
export const MOST_OF_A_MAP = 15 * MB;

/** All that is read of a request that comes through a relay. Anything else in it stays in the app. */
export type Passing = { query: readonly string[]; headers: readonly string[] };
export const OF_A_PAGE: Passing = { query: ["key", "sent"], headers: ["content-type", "origin", "user-agent"] };
export const OF_A_RELEASE: Passing = { query: ["id", "version"], headers: ["authorization", "content-encoding", "content-type", "user-agent", PROJECT_HEADER] };

const ANY_PORT = /^(https?:\/\/(?:localhost|127\.0\.0\.1)):\d+$/;
/** Whether a page is of one of these sites: `https://shop.example`, or `https://*.shop.example` for every site under it. A port of one's own machine changes with the app that runs, so without one it means all of them. */
export function mayComeFrom(origin: string, sites: readonly string[]): boolean {
  const asked = origin.toLowerCase();
  const anyPort = ANY_PORT.exec(asked)?.[1];
  if (anyPort && sites.includes(anyPort)) return true;
  return sites.some((site) => {
    const [start, end] = site.split("*.") as [string, string?];
    return end === undefined ? asked === site : asked.startsWith(start) && asked.endsWith(`.${end}`) && !asked.slice(start.length, -end.length - 1).includes("/");
  });
}
