import { type Permission } from "./permissions.ts";

/** Projects and environments a right covers. `null` means all of them, those created later included. */
export type Scope = { readonly project: string | null; readonly environments: ReadonlySet<string> | null };
export const EVERYWHERE: Scope = { project: null, environments: null };

/** A project, and the name its telemetry carries. The first project's is empty, because telemetry from V1 has none. */
export type OfProject = { id: string; dataKey: string };

/** Rights, and where they hold. One grant gives one. */
export type Allowance = Scope & { readonly permissions: ReadonlySet<Permission> };

/** Where something happens. Without an environment it is the project itself, which a right on some environments does not cover. */
export type Place = { project: string; environment?: string };

export type Principal =
  | { type: "local" }
  | { type: "person"; userId: string }
  | { type: "service"; accountId: string; tokenId: string }
  | { type: "agent"; userId: string; grantId: string; clientId: string };

/** Who is asking and everything they may do now, limits already applied. Built in `can.ts` only. */
export type Access = { readonly principal: Principal; readonly allowances: readonly Allowance[] };

/** Someone who acts, with the name shown to others. */
export type Doer = { readonly name: string; readonly access: Access };
