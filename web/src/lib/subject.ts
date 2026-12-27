/** A thing Vigie knows. From it come its address, the search that keeps only it, and the question that draws it. No page writes one of these by hand. */
export type Subject =
  | { is: "route"; method: string; route: string }
  | { is: "job" | "service" | "provider" | "release" | "worker" | "table"; name: string }
  | { is: "query"; hash: string; name?: string }
  /** `trace`: which one, of a job whose runs all have the same id. */
  | { is: "run"; id: string; trace?: string; name?: string }
  | { is: "trace" | "issue" | "alert" | "incident" | "trigger" | "approval" | "event" | "dashboard" | "flow"; id: string; name?: string }
  /** One of those that go through a flow, that the project does not describe. */
  | { is: "road"; flow: string; id: string; name?: string }
  | { is: "account" | "person"; id: string; name?: string }
  | { is: "entity"; of: string; id: string; name?: string }
  /** A page of a site, by its route. */
  | { is: "page"; service: string; page: string }
  /** The visits that have this: from FR, on a phone. "" is known as well: whoever typed the address. */
  | { is: "visits"; fact: string; value: string; name: string }
  | { is: "field"; field: string; value: string };
export type Address = { to: string; search?: Record<string, unknown> };

const part = encodeURIComponent;
/** Where its page is. The one place that writes an address. A value of a field has no page: its events are there. */
export function toOf(of: Subject): Address {
  switch (of.is) {
    case "route": return { to: "/services/routes/one", search: { method: of.method, route: of.route } };
    case "job": return { to: `/jobs/kinds/${part(of.name)}` };
    case "run": return { to: `/jobs/runs/${part(of.id)}`, ...(of.trace && { search: { run: of.trace } }) };
    case "worker": return { to: "/jobs/workers", search: { w: of.name } };
    case "service": return { to: `/services/list/${part(of.name)}` };
    case "provider": return { to: `/services/providers/${part(of.name)}` };
    case "release": return { to: `/services/releases/${part(of.name)}` };
    case "table": return { to: `/services/database/tables/${part(of.name)}` };
    case "query": return { to: `/services/database/${part(of.hash)}` };
    case "trace": return { to: `/traces/${part(of.id)}` };
    case "issue": return { to: `/issues/${part(of.id)}` };
    case "alert": return { to: `/alerts/${part(of.id)}` };
    case "incident": return { to: `/alerts/incidents/${part(of.id)}` };
    case "trigger": return { to: `/alerts/triggers/${part(of.id)}` };
    case "approval": return { to: `/approvals/${part(of.id)}` };
    case "dashboard": return { to: `/dashboards/${part(of.id)}` };
    case "flow": return { to: `/flows/${part(of.id)}` };
    case "road": return { to: `/flows/${part(of.flow)}/${part(of.id)}` };
    case "account": return { to: `/customers/accounts/${part(of.id)}` };
    case "person": return { to: `/customers/people/${part(of.id)}` };
    case "entity": return { to: `/entities/${part(of.of)}/${part(of.id)}` };
    case "event": return { to: "/logs", search: { event: of.id } };
    case "page": return { to: "/web/pages/one", search: { service: of.service, page: of.page } };
    case "visits": return { to: "/web/visits", search: { only: { [of.fact]: of.value } } };
    case "field": return { to: "/logs", search: { q: filterOf(of) } };
  }
}

/** Who is in the way of a queue or of a run, to open it. */
export const whoIs = ({ kind, name, host }: { kind: "worker" | "provider"; name: string; host?: string }): Subject | undefined => (kind === "worker" ? { is: "worker", name } : host ? { is: "provider", name: host } : undefined);

/** What one value of a field names: "GET /cart" of a route, a job, a host. undefined: it is a value and no thing. */
export function thingOf(fields: readonly string[], value: string): Subject | undefined {
  if (!value) return undefined;
  const cut = value.indexOf(" ");
  switch (fields.join()) {
    case "method,route": return { is: "route", method: value.slice(0, cut), route: value.slice(cut + 1) };
    case "job": case "kind": return { is: "job", name: value };
    case "service": return { is: "service", name: value };
    case "release": return { is: "release", name: value };
    case "host": return { is: "provider", name: value };
    case "user": return { is: "person", id: value };
    default: return undefined;
  }
}

/** A value holds spaces only between quotes, and the search has no way to say a quote. */
const asked = (value: string) => (/[\s"]/.test(value) || value === "*" ? `"${value.replaceAll('"', "")}"` : value);
/** The words of the search that keep only it, for "Only this". undefined: nothing of it is in an event. */
export function filterOf(of: Subject): string | undefined {
  switch (of.is) {
    case "route": return `route:${asked(of.route)} method:${of.method}`;
    case "job": return `task.kind:${asked(of.name)}`;
    case "run": return `task.id:${asked(of.id)}`;
    case "trace": return `trace:${asked(of.id)}`;
    case "service": return `service:${asked(of.name)}`;
    case "release": return `version:${asked(of.name)}`;
    case "worker": return `workerId:${asked(of.name)}`;
    case "account": return `workspace.accountId:${asked(of.id)}`;
    case "person": return `user.id:${asked(of.id)}`;
    case "page": return `operation:page.viewed route:${asked(of.page)}`;
    case "visits": return of.value ? `operation:page.viewed page.${of.fact === "from" ? "referrer" : of.fact}:${asked(of.value)}` : undefined;
    case "field": return `${of.field}:${asked(of.value)}`;
    default: return undefined;
  }
}

/** What Explore draws of it, as its address says it. */
export type Question = { show: string; only: Record<string, string> };
export function questionOf(of: Subject): Question | undefined {
  switch (of.is) {
    case "route": return { show: "requests.p95", only: { route: `${of.method} ${of.route}` } };
    case "job": return { show: "jobs.p95", only: { kind: of.name } };
    case "service": return { show: "requests.p95", only: { service: of.name } };
    case "release": return { show: "requests.failing", only: { release: of.name } };
    case "provider": return { show: "calls.p95", only: { host: of.name } };
    case "page": return { show: "visits", only: { page: of.page } };
    case "visits": return { show: "visits", only: { [of.fact]: of.value } };
    default: return undefined;
  }
}

/** The events that are told from their neighbours: a route among requests, a job among runs. */
const KIND: Partial<Record<Subject["is"], string>> = { route: "request", service: "request", release: "request", account: "request", person: "request", job: "task" };

export type Deed = "open" | "only" | "compare" | "alert" | "board";
/** The five actions, in their order and in their words. What makes no sense for a kind is not there. */
export const DEEDS: readonly (readonly [Deed, string])[] = [["open", "Open"], ["only", "Only this"], ["compare", "Compare"], ["alert", "Alert me"], ["board", "Add to a dashboard"]];
export function deedsOf(of: Subject): { deed: Deed; label: string; address: Address }[] {
  const [filter, question, kind] = [filterOf(of), questionOf(of), KIND[of.is]];
  const addresses: Record<Deed, Address | undefined> = {
    open: of.is === "field" ? undefined : toOf(of),
    only: filter ? { to: "/logs", search: { q: filter } } : undefined,
    compare: filter && kind ? { to: "/logs/compare", search: { kind, q: filter } } : undefined,
    alert: question && { to: "/alerts/new", search: question },
    board: question && { to: "/explore", search: { ...question, save: true } },
  };
  return DEEDS.flatMap(([deed, label]) => (addresses[deed] ? [{ deed, label, address: addresses[deed] }] : []));
}
