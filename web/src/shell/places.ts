import type { Permission } from "@server/access/permissions.ts";
import type { homeNeedsFn } from "@web/fns/home.ts";
import type { Kind } from "../kit/index.ts";

/** One list of a place, a row under it in the sidebar. `holds` are the pages about one thing of that list. */
export interface View { label: string; to: string; holds?: readonly string[]; /** Pressed after g. */ key?: string }

export interface Place {
  label: string;
  kind: Kind;
  to: string;
  /** Pressed after g. */
  key?: string;
  /** The number beside its name. `wrong` when it counts something that is failing. */
  count?: { of: "issues" | "alerts" | "tasks"; wrong?: true; /** What is counted, for who hears the page. */ says: string };
  views?: readonly View[];
  /** Pages of it that no row leads to. */
  holds?: readonly string[];
}
export interface Group { /** Home stands alone, over the others. */ title?: string; places: readonly Place[] }

/** Every place, in its group. The sidebar, ⌘K, the keys and the list on "?" are all drawn from here. */
export const PLACES: readonly Group[] = [
  { places: [{ label: "Home", kind: "home", to: "/", key: "h" }] },
  {
    title: "Triage",
    places: [
      { label: "Issues", kind: "issue", to: "/issues", key: "i", count: { of: "issues", says: "open" } },
      {
        label: "Alerts", kind: "bell", to: "/alerts", key: "a", count: { of: "alerts", wrong: true, says: "firing" },
        views: [{ label: "List", to: "/alerts" }, { label: "Incidents", to: "/alerts/incidents" }],
      },
      { label: "Automations", kind: "agent", to: "/alerts/triggers" },
    ],
  },
  {
    title: "Investigate",
    places: [
      { label: "Logs", kind: "logs", to: "/logs", key: "l" },
      { label: "Traces", kind: "traces", to: "/traces", key: "t" },
      { label: "Explore", kind: "chart", to: "/explore", key: "e", holds: ["/explore/sql"] },
      { label: "Dashboards", kind: "boards", to: "/dashboards", key: "d", holds: ["/dashboards/pages"] },
    ],
  },
  {
    title: "System",
    places: [
      {
        label: "Services", kind: "service", to: "/services/list", key: "s",
        views: [
          { label: "List", to: "/services/list", holds: ["/services/connect"] },
          { label: "Map", to: "/map" },
          { label: "Routes", to: "/services/routes", key: "r" },
          { label: "Database", to: "/services/database", key: "q" },
          { label: "Providers", to: "/services/providers" },
        ],
      },
      {
        label: "Jobs", kind: "queue", to: "/jobs", key: "j", count: { of: "tasks", wrong: true, says: "in trouble" },
        views: [
          { label: "Queues", to: "/jobs", holds: ["/jobs/kinds"] },
          { label: "Runs", to: "/jobs/runs" },
          { label: "Schedules", to: "/jobs/schedules" },
          { label: "Workers", to: "/jobs/workers", key: "w" },
        ],
      },
      { label: "Releases", kind: "release", to: "/services/releases" },
    ],
  },
  {
    title: "Product",
    places: [
      { label: "Web", kind: "browser", to: "/web", key: "b", views: [{ label: "Overview", to: "/web" }, { label: "Visits", to: "/web/visits", key: "v" }, { label: "Pages", to: "/web/pages" }] },
      { label: "Flows", kind: "steps", to: "/flows", key: "f", holds: ["/entities"] },
      { label: "Customers", kind: "person", to: "/customers", key: "c" },
      { label: "Status page", kind: "antenna", to: "/status-page" },
    ],
  },
];

/** A page of Settings. `right`: what somebody needs for it to be in their menu. Left out, it is everybody's. */
export interface Section extends View { kind: Kind; right?: Permission }
/** The rows of the sidebar inside Settings, in their order. Between Connections and Data comes one page per project, and what is called "organisation" here has the name of the company there. */
export const YOU: Section = { label: "Account", kind: "person", to: "/settings/account" };
export const GROUPS = {
  organisation: [
    { label: "People", kind: "people", to: "/settings/people", right: "people:manage" },
    { label: "Roles", kind: "roles", to: "/settings/roles" },
    { label: "Security", kind: "lock", to: "/settings/security", right: "sign-in:manage" },
    { label: "Audit", kind: "file", to: "/settings/audit", right: "audit:read" },
  ],
  connections: [
    { label: "Channels", kind: "message", to: "/settings/channels", right: "channels:manage" },
    { label: "Agents", kind: "agent", to: "/settings/agents", holds: ["/approvals"] },
    { label: "Keys", kind: "key", to: "/settings/keys", right: "keys:manage" },
    { label: "GitHub", kind: "branch", to: "/settings/github" },
  ],
  data: [
    { label: "Storage", kind: "database", to: "/settings/storage", right: "project:manage" },
    { label: "Privacy", kind: "hidden", to: "/settings/privacy", right: "project:manage" },
    { label: "Server", kind: "service", to: "/settings/server", right: "system:read" },
  ],
} as const satisfies Record<string, readonly Section[]>;
export const SECTIONS: readonly Section[] = [...GROUPS.organisation, ...GROUPS.connections, { label: "Projects", kind: "module", to: "/settings/projects" }, ...GROUPS.data, YOU];
export const SETTINGS: Place = { label: "Settings", kind: "settings", to: "/settings/people", key: "," };

/** What needs somebody, by what it is about. Home and the finder both draw it, and the finder is on every page. */
export const NEEDS: Record<Awaited<ReturnType<typeof homeNeedsFn>>["needs"][number]["about"], Kind> = { queue: "queue", channel: "message", alert: "bell", approval: "agent", issue: "issue" };

export const EVERY = PLACES.flatMap(({ places }) => places);
const under = (path: string, address: string) => path === address || (address !== "/" && path.startsWith(`${address}/`));

/** Where a page belongs: its place, the row it is under, and whether it is about one thing rather than a list. */
export function whereIs(path: string): { place: Place; view?: View; one: boolean } | null {
  if (under(path, "/settings")) return { place: SETTINGS, view: SECTIONS.find((section) => under(path, section.to)), one: false };
  const held = SECTIONS.find((section) => section.holds?.some((address) => under(path, address)));
  if (held) return { place: SETTINGS, view: held, one: true };
  let best: { place: Place; view?: View; one: boolean; length: number } | null = null;
  for (const place of EVERY) {
    const known: [string, View | undefined][] = [[place.to, place.views?.find((view) => view.to === place.to)], ...(place.holds ?? []).map((address): [string, undefined] => [address, undefined]), ...(place.views ?? []).flatMap((view): [string, View][] => [view.to, ...(view.holds ?? [])].map((address) => [address, view]))];
    for (const [address, view] of known) if (under(path, address) && address.length > (best?.length ?? 0)) best = { place, view, one: path !== address || Boolean(view?.holds?.includes(address)), length: address.length };
  }
  return best && { place: best.place, view: best.view, one: best.one };
}

/** The name of the one thing a page is about, from its address, until the page says it with <PageName>. */
export function nameOf(params: Record<string, string | undefined>, search: Record<string, unknown>): string {
  if (typeof search.route === "string") return [search.method, search.route].filter(Boolean).join(" ");
  if (typeof search.key === "string") return search.key;
  if (params.hash) return "Query";
  const value = params.kind ?? params.host ?? params.fp ?? params.id;
  if (!value) return "";
  return /^[0-9a-f-]{16,}$/i.test(value) ? value.slice(0, 8) : value;
}

/** Every key after g, and where it goes. */
export const JUMPS = new Map([...EVERY, SETTINGS].flatMap((place): { label: string; to: string; key?: string }[] => [place, ...(place.views ?? [])]).flatMap((one) => (one.key ? [[one.key, one] as const] : [])));
