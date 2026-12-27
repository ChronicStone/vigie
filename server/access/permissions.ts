type Level = "project" | "organisation";
/** "people": a signed-in person only, never a token or an agent. "machines": a token only. */
type Holder = "anyone" | "people" | "machines";
type Entry = { level: Level; says: string; for?: Holder; needs?: readonly string[] };

/** Every right in Vigie, with the sentence shown on screen. The names are also the scopes of tokens and agents. */
export const PERMISSIONS = {
  "telemetry:read": { level: "project", says: "Read logs, traces, metrics, jobs, flows, issues, alerts and dashboards" },
  "ask:use": { level: "project", says: "Ask Vigie, which sends results to the AI provider" },
  "telemetry:share": { level: "project", says: "Share a frozen copy of a page with anyone who has its link" },
  "personal-data:read": { level: "project", says: "See who people are, instead of an alias" },
  // Someone who types SQL reads every column, so hiding people from them would be a false promise.
  "sql:run": { level: "project", says: "Write SQL on telemetry", needs: ["personal-data:read"] },
  // These rows are the customers of the application themselves, by name.
  "app-data:read": { level: "project", says: "Read rows of the application's database", needs: ["personal-data:read"] },
  "app-data:sql": { level: "project", says: "Write read-only SQL on the application's database", needs: ["personal-data:read", "app-data:read"] },

  "issues:write": { level: "project", says: "Resolve, assign, mute and comment on issues" },
  "alerts:write": { level: "project", says: "Create, change, pause and test alerts, and check addresses" },
  "incidents:write": { level: "project", says: "Open incidents and post updates on the status page" },
  "dashboards:write": { level: "project", says: "Create, change and delete dashboards" },
  "releases:write": { level: "project", says: "Declare releases and markers" },
  "tasks:act": { level: "project", says: "Requeue, run, cancel and ignore the application's jobs" },

  "project:manage": { level: "project", says: "Change the project's name, environments, retention and redaction" },
  "channels:manage": { level: "project", says: "Choose where alerts are sent" },
  "status-page:manage": { level: "project", says: "Set up and publish the status page" },
  "project-access:manage": { level: "project", for: "people", says: "Give and remove access to the project" },
  "keys:manage": { level: "project", for: "people", says: "Create and revoke tokens and ingest keys" },
  "telemetry:send": { level: "project", for: "machines", says: "Send telemetry" },

  "projects:create": { level: "organisation", for: "people", says: "Create and archive projects, and say which repository is theirs" },
  "owners:manage": { level: "organisation", for: "people", says: "Choose who the owners are" },
  "people:manage": { level: "organisation", for: "people", says: "Invite and remove people, and manage teams" },
  "roles:manage": { level: "organisation", for: "people", says: "Create and change roles" },
  "sign-in:manage": { level: "organisation", for: "people", says: "Set up company sign-in and two-factor rules" },
  "agents:manage": { level: "organisation", for: "people", says: "See and disconnect everyone's agents" },
  "definitions:manage": { level: "organisation", for: "people", says: "Reload the definitions written in code" },
  "audit:read": { level: "organisation", says: "See who has access and what they did, and export it" },
  "system:read": { level: "organisation", says: "See Vigie's own storage and health" },
} as const satisfies Record<string, Entry>;

export type Permission = keyof typeof PERMISSIONS;
type AtLevel<L extends Level> = { [P in Permission]: (typeof PERMISSIONS)[P]["level"] extends L ? P : never }[Permission];
export type ProjectPermission = AtLevel<"project">;
export type OrganisationPermission = AtLevel<"organisation">;

const entry = (permission: Permission): Entry => PERMISSIONS[permission];
const names = Object.keys(PERMISSIONS) as Permission[];
export const projectPermissions = names.filter((name): name is ProjectPermission => entry(name).level === "project");
export const organisationPermissions = names.filter((name): name is OrganisationPermission => entry(name).level === "organisation");

export const isPermission = (name: unknown): name is Permission => typeof name === "string" && Object.hasOwn(PERMISSIONS, name);
export const isProjectPermission = (permission: Permission): permission is ProjectPermission => entry(permission).level === "project";
export const canBeHeldBy = (permission: Permission, holder: "person" | "machine") => entry(permission).for !== (holder === "person" ? "machines" : "people");
export const isForMachines = (permission: Permission) => entry(permission).for === "machines";
export const needsOf = (permission: Permission) => (entry(permission).needs ?? []) as readonly Permission[];
