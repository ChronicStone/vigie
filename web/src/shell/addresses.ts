import type { LocationRewrite } from "@tanstack/react-router";

/**
 * Where each V1 page lives in V2. One line does three things: the V1 page opens at its V2 address inside the new shell,
 * every link to it shows that address, and a V1 address found in a chat, a ticket or an agent's note goes there with its filters.
 *
 * When a page is rebuilt, its file takes the V2 address, the V1 file goes away, and its line here says `rebuilt`: the V1 address keeps redirecting.
 * An address that did not change (Home, Issues, Logs, Traces) needs no line.
 */
export const ADDRESSES: readonly { v1: string; v2: string; rebuilt?: true }[] = [
  // What it said is on Home, in the incidents and in the issues.
  { v1: "/inbox", v2: "/", rebuilt: true },
  // Where alerts lived until version 2 was finished.
  { v1: "/alerts/monitors", v2: "/alerts", rebuilt: true },
  { v1: "/alerts/monitors/new", v2: "/alerts/new", rebuilt: true },
  { v1: "/alerts/monitors/$id", v2: "/alerts/$id", rebuilt: true },
  { v1: "/slos", v2: "/alerts?of=kept", rebuilt: true },
  { v1: "/rules", v2: "/alerts?of=each", rebuilt: true },
  { v1: "/alerts/objectives", v2: "/alerts?of=kept", rebuilt: true },
  // Every address it checked is an alert now.
  { v1: "/uptime", v2: "/alerts", rebuilt: true },
  { v1: "/status-page", v2: "/alerts/status-page" },

  { v1: "/requests/$id", v2: "/traces/$id" },
  { v1: "/metrics", v2: "/explore", rebuilt: true },
  { v1: "/console", v2: "/explore/sql", rebuilt: true },
  { v1: "/runtime", v2: "/dashboards/runtime", rebuilt: true },
  { v1: "/cache", v2: "/dashboards/cache", rebuilt: true },
  { v1: "/emails", v2: "/dashboards/emails", rebuilt: true },
  { v1: "/ai", v2: "/dashboards/ai", rebuilt: true },
  { v1: "/p/$id", v2: "/dashboards/pages/$id", rebuilt: true },

  { v1: "/map", v2: "/services" },
  { v1: "/requests", v2: "/services/routes", rebuilt: true },
  { v1: "/requests/route", v2: "/services/routes/one", rebuilt: true },
  { v1: "/queries", v2: "/services/database", rebuilt: true },
  { v1: "/queries/$hash", v2: "/services/database/$hash", rebuilt: true },
  { v1: "/database", v2: "/services/database", rebuilt: true },
  { v1: "/external", v2: "/services/providers", rebuilt: true },
  { v1: "/external/$host", v2: "/services/providers/$host", rebuilt: true },
  { v1: "/releases", v2: "/services/releases", rebuilt: true },
  // Until what people see of an app had a place of its own.
  { v1: "/services/pages", v2: "/web/pages", rebuilt: true },
  { v1: "/services/pages/one", v2: "/web/pages/one", rebuilt: true },
  { v1: "/link", v2: "/services/connect", rebuilt: true },

  // One word for the steps an order or a visit goes through, and one for what an app is about.
  { v1: "/processes", v2: "/flows", rebuilt: true },
  { v1: "/processes/$id", v2: "/flows/$id", rebuilt: true },
  { v1: "/processes/$id/instance", v2: "/flows/$id/instance", rebuilt: true },
  { v1: "/processes/$id/$key", v2: "/flows/$id/$key", rebuilt: true },
  { v1: "/things/$entity", v2: "/entities/$entity", rebuilt: true },
  { v1: "/things/$entity/$id", v2: "/entities/$entity/$id", rebuilt: true },

  { v1: "/tasks", v2: "/jobs", rebuilt: true },
  { v1: "/tasks/kind/$kind", v2: "/jobs/kinds/$kind", rebuilt: true },
  { v1: "/tasks/all", v2: "/jobs/runs", rebuilt: true },
  { v1: "/tasks/bulk", v2: "/jobs/runs", rebuilt: true },
  { v1: "/tasks/run/$id", v2: "/jobs/runs/$id", rebuilt: true },
  { v1: "/commands", v2: "/jobs/runs?only=commands", rebuilt: true },
  { v1: "/jobs/commands", v2: "/jobs/runs?only=commands", rebuilt: true },
  { v1: "/schedules", v2: "/jobs/schedules", rebuilt: true },
  { v1: "/workers", v2: "/jobs/workers", rebuilt: true },

  { v1: "/settings", v2: "/settings/people", rebuilt: true },
  { v1: "/settings/members", v2: "/settings/people", rebuilt: true },
  { v1: "/settings/access", v2: "/settings/people", rebuilt: true },
  { v1: "/settings/tokens", v2: "/settings/keys", rebuilt: true },
  { v1: "/settings/services", v2: "/settings/keys", rebuilt: true },
  { v1: "/settings/retention", v2: "/settings/storage", rebuilt: true },
  { v1: "/settings/redaction", v2: "/settings/privacy", rebuilt: true },
  { v1: "/settings/extensions", v2: "/settings/projects", rebuilt: true },
  // Until Settings had a menu of its own.
  { v1: "/settings/sign-in", v2: "/settings/security", rebuilt: true },
  { v1: "/settings/data", v2: "/settings/storage", rebuilt: true },
  { v1: "/settings/you", v2: "/settings/account", rebuilt: true },

  { v1: "/users", v2: "/customers", rebuilt: true },
  { v1: "/users/$id", v2: "/customers/people/$id", rebuilt: true },
  { v1: "/accounts", v2: "/customers", rebuilt: true },
  { v1: "/customers/accounts", v2: "/customers", rebuilt: true },
  // A key is a fact of its customer.
  { v1: "/apikeys", v2: "/customers", rebuilt: true },
  { v1: "/customers/keys", v2: "/customers", rebuilt: true },
];

type Rule = { from: readonly string[]; to: string };
const partsOf = (path: string) => path.split("/").filter(Boolean);
const isName = (part: string) => part.startsWith("$");
const names = (rule: Rule) => rule.from.filter(isName).length;

/** A fixed word wins over a name: /tasks/bulk is not a task. */
const rulesOf = (pairs: { from: string; to: string }[]): Rule[] => pairs.map(({ from, to }) => ({ from: partsOf(from), to })).toSorted((a, b) => names(a) - names(b));

function follow(rules: readonly Rule[], path: string): string | null {
  const parts = partsOf(path);
  for (const rule of rules) {
    if (rule.from.length !== parts.length || !rule.from.every((part, index) => isName(part) || part === parts[index])) continue;
    // The parts stay encoded as they came: an id may hold a slash.
    return rule.to.replace(/\$\w+/g, (name) => parts[rule.from.indexOf(name)] ?? name);
  }
  return null;
}

/** /requests/$id is itself a redirect to the trace, so nothing may open it from its V2 address. */
const SEVERAL = new Set(["/requests/$id"]);
const INWARD = rulesOf(ADDRESSES.filter(({ v1 }) => !SEVERAL.has(v1)).map(({ v1, v2, rebuilt }) => (rebuilt ? { from: v1, to: v2 } : { from: v2, to: v1 })));
const OUTWARD = rulesOf(ADDRESSES.map(({ v1, v2 }) => ({ from: v1, to: v2 })));

/** The address in the bar, to the route file that draws it. */
export const inward = (path: string) => follow(INWARD, path) ?? path;
/** The route file, to the address people see and share. */
export const outward = (path: string) => follow(OUTWARD, path) ?? path;

const moved = (url: URL, path: string) => {
  if (path === url.pathname) return undefined;
  const next = new URL(url);
  const [to = path, asked] = path.split("?");
  next.pathname = to;
  for (const [name, value] of new URLSearchParams(asked)) next.searchParams.set(name, value);
  return next;
};
export const rewrite: LocationRewrite = {
  input: ({ url }) => moved(url, inward(url.pathname)),
  output: ({ url }) => moved(url, outward(url.pathname)),
};
