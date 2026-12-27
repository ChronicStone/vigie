import { organisationPermissions, projectPermissions, type OrganisationPermission, type Permission, type ProjectPermission } from "./permissions.ts";

/** An organisation role covers every project. A project role covers the projects and environments it is granted on. */
export type Role = { id: string; name: string; says: string } & ({ level: "org"; permissions: readonly Permission[] } | { level: "project"; permissions: readonly ProjectPermission[] });

const VIEWER = ["telemetry:read"] as const satisfies ProjectPermission[];
const SUPPORT = [...VIEWER, "personal-data:read"] as const satisfies ProjectPermission[];
export const RESPONDER = [...SUPPORT, "ask:use", "telemetry:share", "sql:run", "app-data:read", "issues:write", "alerts:write", "incidents:write", "dashboards:write", "releases:write"] as const satisfies ProjectPermission[];
/** All that the files of `vigie apply` can hold, and declaring the release they go with. */
export const APPLIES = ["dashboards:write", "issues:write", "alerts:write", "releases:write", "tasks:act", "project:manage", "channels:manage", "status-page:manage"] as const satisfies ProjectPermission[];
const MAINTAINER = [...RESPONDER, "tasks:act", "project:manage", "channels:manage", "status-page:manage", "project-access:manage", "keys:manage"] as const satisfies ProjectPermission[];
const AUDITOR = ["audit:read"] as const satisfies OrganisationPermission[];
const EVERYTHING: readonly Permission[] = [...organisationPermissions, ...projectPermissions];

export const OWNER = "owner";

/** Built-in roles never change on a server: a new version of Vigie updates them for everyone. */
export const BUILT_IN_ROLES: readonly Role[] = [
  { id: OWNER, level: "org", name: "Owner", says: "Everything, including who the owners are", permissions: EVERYTHING },
  { id: "admin", level: "org", name: "Admin", says: "Everything except choosing the owners", permissions: EVERYTHING.filter((permission) => permission !== "owners:manage") },
  { id: "auditor", level: "org", name: "Auditor", says: "Who has access and what they did. No telemetry", permissions: AUDITOR },
  { id: "maintainer", level: "project", name: "Maintainer", says: "Runs the project and acts on its jobs", permissions: MAINTAINER },
  { id: "responder", level: "project", name: "Responder", says: "Handles issues, alerts and incidents", permissions: RESPONDER },
  { id: "support", level: "project", name: "Support", says: "Reads everything and sees who people are", permissions: SUPPORT },
  { id: "viewer", level: "project", name: "Viewer", says: "Reads telemetry, with people shown as aliases", permissions: VIEWER },
  { id: "sender", level: "project", name: "Sender", says: "Sends telemetry. For machines", permissions: ["telemetry:send"] },
];
