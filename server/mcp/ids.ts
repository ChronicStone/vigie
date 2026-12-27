import { config } from "../config.ts";
import { refuse } from "./refuse.ts";

/** Where each kind of object opens in the app. An id says its kind, so `open` never has to guess: "run:0192…". */
const PAGES = {
  issue: (id: string) => `/issues/${encodeURIComponent(id)}`,
  request: (id: string) => `/traces/${encodeURIComponent(id)}`,
  trace: (id: string) => `/traces/${encodeURIComponent(id)}`,
  run: (id: string) => `/jobs/runs/${encodeURIComponent(id)}`,
  log: (id: string) => `/logs?event=${encodeURIComponent(id)}`,
  /** `<trace>/<span>` */
  call: (id: string) => id.replace(/^([^/]+)\/(.+)$/, (_, trace: string, span: string) => `/traces/${encodeURIComponent(trace)}?span=${encodeURIComponent(span)}`),
  person: (id: string) => `/customers/people/${encodeURIComponent(id)}`,
  account: (id: string) => `/customers/accounts/${encodeURIComponent(id)}`,
  release: (version: string) => `/services/releases/${encodeURIComponent(version)}`,
  /** `<flow>` or `<flow>/<what it follows>` */
  flow: (id: string) => {
    const [flow, ...key] = id.split("/");
    return `/flows/${encodeURIComponent(flow!)}${key.length ? `/${encodeURIComponent(key.join("/"))}` : ""}`;
  },
  alert: (id: string) => `/alerts/${encodeURIComponent(id)}`,
  provider: (host: string) => `/services/providers/${encodeURIComponent(host)}`,
  /** `<METHOD> <route>` */
  route: (id: string) => {
    const [method, ...route] = id.split(" ");
    return `/services/routes/one?${new URLSearchParams({ method: method!, route: route.join(" ") })}`;
  },
  statement: (hash: string) => `/services/database/${encodeURIComponent(hash)}`,
  job: (kind: string) => `/jobs/kinds/${encodeURIComponent(kind)}`,
  /** What an agent did, from when Vigie started it. */
  session: () => "/alerts/triggers",
} satisfies Record<string, (id: string) => string>;

export type Kind = keyof typeof PAGES;
export const KINDS = Object.keys(PAGES) as Kind[];
export type Id = { kind: Kind; value: string };

/** What an id began with before it had its name of today. Old tickets and instructions of agents have them. */
const BEFORE: Readonly<Record<string, Kind>> = { problem: "issue", process: "flow" };

const isKind = (text: string): text is Kind => Object.hasOwn(PAGES, text);
const pageOf = ({ kind, value }: Id) => `${config.publicUrl}${PAGES[kind](value)}`;

/** The page of what `open` was given, by the id that says its kind. None for one that says nothing, or something of before. */
export function pathOf(id: string): string | undefined {
  const [, start = "", value = ""] = /^(\w+):(.+)$/.exec(id) ?? [];
  const kind = BEFORE[start] ?? start;
  return value && isKind(kind) ? PAGES[kind](value) : undefined;
}

/** The id that `open` accepts. Enough inside another object: its page is one call away. */
export const idFor = (kind: Kind, value: string) => `${kind}:${value}`;
/** What the objects of a list carry: their id, and the page for people. */
export const ref = (kind: Kind, value: string) => ({ id: idFor(kind, value), url: pageOf({ kind, value }) });

/** An id as it was given: with its kind, as a link to a page of Vigie, or bare. */
export function idOf(text: string): Id | { kind: null; value: string } {
  const said = text.trim();
  if (/^https?:\/\//.test(said) || said.startsWith("/")) return ofAddress(said) ?? refuse(`"${text}" is not a page Vigie can open for you.`, "Send the link to an issue, a trace, a job, a flow, an alert, a provider, a route or a person.");
  const [start = "", ...rest] = said.split(":");
  const kind = Object.hasOwn(BEFORE, start) ? BEFORE[start]! : start;
  if (rest.length && isKind(kind)) return { kind, value: rest.join(":") };
  return { kind: null, value: said };
}

/** V1's addresses and V2's: a link found in an old ticket still opens. The first group is the id. */
const ADDRESSES: [RegExp, Kind][] = [
  [/^\/issues\/([^/]+)$/, "issue"],
  [/^\/requests\/(?!route$)([^/]+)$/, "log"],
  [/^\/traces\/([^/]+)$/, "trace"],
  [/^\/(?:tasks\/run|jobs\/runs)\/(?!bulk$)([^/]+)$/, "run"],
  [/^\/(?:tasks\/kind|jobs\/kinds)\/([^/]+)$/, "job"],
  [/^\/alerts\/(?:monitors\/)?(?!new$|monitors$|slos$|objectives$|uptime$|rules$|incidents$|triggers$|status-page$)([^/]+)$/, "alert"],
  [/^\/(?:external|services\/providers)\/([^/]+)$/, "provider"],
  [/^\/(?:queries|services\/database)\/(?!data$|tables$)([^/]+)$/, "statement"],
  [/^\/(?:users|customers\/people)\/([^/]+)$/, "person"],
  [/^\/customers\/accounts\/([^/]+)$/, "account"],
  [/^\/services\/releases\/([^/]+)$/, "release"],
  [/^\/(?:flows|processes)\/([^/]+)$/, "flow"],
];

function ofAddress(address: string): ReturnType<typeof idOf> | undefined {
  const url = URL.parse(address, config.publicUrl);
  if (!url) return undefined;
  const { pathname, searchParams: asked } = url;
  const event = asked.get("event");
  if (pathname === "/logs" && event) return { kind: "log", value: event };
  if (/^\/(requests\/route|services\/routes\/one)$/.test(pathname)) return { kind: "route", value: `${asked.get("method")} ${asked.get("route")}` };
  const instance = /^\/(?:flows|processes)\/([^/]+)\/instance$/.exec(pathname);
  if (instance) return { kind: "flow", value: `${decodeURIComponent(instance[1]!)}/${asked.get("key")}` };
  const one = /^\/(?:flows|processes)\/([^/]+)\/([^/]+)$/.exec(pathname);
  if (one) return { kind: "flow", value: `${decodeURIComponent(one[1]!)}/${decodeURIComponent(one[2]!)}` };
  // What an order is called says nothing of the flow it is in, so it is looked for as a bare id.
  const thing = /^\/(?:entities|things)\/[^/]+\/([^/]+)$/.exec(pathname);
  if (thing) return { kind: null, value: decodeURIComponent(thing[1]!) };
  for (const [page, kind] of ADDRESSES) {
    const id = page.exec(pathname)?.[1];
    if (!id) continue;
    const span = kind === "trace" ? asked.get("span") : null;
    return span ? { kind: "call", value: `${decodeURIComponent(id)}/${span}` } : { kind, value: decodeURIComponent(id) };
  }
  return undefined;
}
