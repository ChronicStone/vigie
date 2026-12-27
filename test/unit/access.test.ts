import { describe, expect, test } from "bun:test";
import { agentAccess, can, localAccess, personAccess, reach, refusal, serviceAccess } from "../../server/access/can.ts";
import { canBeHeldBy, needsOf, organisationPermissions, projectPermissions, type Permission } from "../../server/access/permissions.ts";
import { BUILT_IN_ROLES } from "../../server/access/roles.ts";
import { type Allowance } from "../../server/access/types.ts";

const role = (id: string) => BUILT_IN_ROLES.find((r) => r.id === id)!;
const grant = (roleId: string, project: string | null = null, environments: string[] | null = null): Allowance => allow(role(roleId).permissions, project, environments);
const allow = (permissions: readonly Permission[], project: string | null = null, environments: string[] | null = null): Allowance => ({ permissions: new Set(permissions), project, environments: environments && new Set(environments) });
const ada = (...granted: Allowance[]) => personAccess({ userId: "ada" }, granted);
const token = (granted: Allowance[], limit: Allowance) => serviceAccess({ accountId: "ci", tokenId: "t1" }, granted, limit);
const agent = (granted: Allowance[], ...limits: Allowance[]) => agentAccess({ userId: "ada", grantId: "g1", clientId: "https://agent.example/client.json" }, granted, limits);

const shop = { project: "shop", environment: "production" };
const staging = { project: "shop", environment: "staging" };
const billing = { project: "billing", environment: "production" };

describe("built-in roles", () => {
  // Written out on purpose: a change to who may do what must show in a review.
  const expected: Record<string, string[]> = {
    owner: ["owners:manage", "tasks:act", "app-data:sql", "telemetry:read"],
    admin: ["people:manage", "sign-in:manage", "tasks:act", "app-data:sql"],
    auditor: ["audit:read"],
    maintainer: ["tasks:act", "project-access:manage", "keys:manage", "sql:run"],
    responder: ["issues:write", "sql:run", "app-data:read", "personal-data:read"],
    support: ["personal-data:read", "telemetry:read"],
    viewer: ["telemetry:read"],
    sender: ["telemetry:send"],
  };
  const refused: Record<string, string[]> = {
    admin: ["owners:manage"],
    auditor: ["telemetry:read", "people:manage"],
    maintainer: ["app-data:sql", "people:manage"],
    responder: ["tasks:act", "channels:manage", "app-data:sql"],
    support: ["sql:run", "app-data:read", "issues:write"],
    viewer: ["personal-data:read", "sql:run", "ask:use"],
    sender: ["telemetry:read"],
  };
  test.each(BUILT_IN_ROLES.map((r) => [r.id, r] as const))("%s", (id, { permissions }) => {
    expect(permissions).toEqual(expect.arrayContaining(expected[id]!));
    for (const permission of refused[id] ?? []) expect(permissions).not.toContain(permission as never);
  });

  test("each holds what its rights need", () => {
    for (const { permissions } of BUILT_IN_ROLES) for (const permission of permissions) expect(permissions).toEqual(expect.arrayContaining([...needsOf(permission)]));
  });
});

describe("a person", () => {
  test("without a grant sees nothing", () => {
    expect(can(ada(), "telemetry:read", shop)).toBe(false);
    expect(reach(ada(), "telemetry:read")).toEqual([]);
    expect(refusal(ada(), shop)).toBe("hidden");
  });

  test("has a role only where it was granted", () => {
    const access = ada(grant("responder", "shop", ["staging"]), grant("viewer", "shop"));
    expect(can(access, "issues:write", staging)).toBe(true);
    expect(can(access, "issues:write", shop)).toBe(false);
    expect(can(access, "telemetry:read", shop)).toBe(true);
    expect(can(access, "telemetry:read", billing)).toBe(false);
    expect(refusal(access, shop)).toBe("missing");
    expect(refusal(access, billing)).toBe("hidden");
  });

  test("on some environments cannot change the project itself", () => {
    expect(can(ada(grant("maintainer", "shop", ["staging", "production"])), "project:manage", { project: "shop" })).toBe(false);
    expect(can(ada(grant("maintainer", "shop")), "project:manage", { project: "shop" })).toBe(true);
  });

  test("runs the organisation only with a grant on all of it", () => {
    expect(can(ada(grant("owner")), "people:manage")).toBe(true);
    expect(can(ada(grant("owner", "shop")), "people:manage")).toBe(false);
    expect(can(ada(grant("owner", null, ["production"])), "people:manage")).toBe(false);
  });

  test("never sends telemetry, even as an owner", () => {
    expect(can(ada(grant("owner")), "telemetry:send", shop)).toBe(false);
  });

  test("a right whose prerequisite is missing does not count", () => {
    expect(can(ada(allow(["sql:run"], "shop")), "sql:run", shop)).toBe(false);
    expect(can(ada(allow(["sql:run", "personal-data:read"], "shop")), "sql:run", shop)).toBe(true);
  });
});

describe("a token", () => {
  test("has what it was created with, while its account still has it", () => {
    const limit = allow(["telemetry:read", "releases:write"], "shop", ["production"]);
    expect(can(token([grant("responder", "shop")], limit), "releases:write", shop)).toBe(true);
    expect(can(token([grant("responder", "shop")], limit), "issues:write", shop)).toBe(false);
    expect(can(token([grant("responder", "shop")], limit), "releases:write", staging)).toBe(false);
    expect(can(token([grant("viewer", "shop")], limit), "releases:write", shop)).toBe(false);
    expect(can(token([], limit), "telemetry:read", shop)).toBe(false);
  });

  test("can send, and never gives access", () => {
    expect(can(token([grant("sender", "shop")], allow(["telemetry:send"], "shop")), "telemetry:send", shop)).toBe(true);
    const all = token([grant("owner")], allow([...projectPermissions, ...organisationPermissions]));
    for (const permission of ["keys:manage", "project-access:manage"] as const) expect(can(all, permission, shop)).toBe(false);
    for (const permission of ["people:manage", "roles:manage", "owners:manage", "sign-in:manage"] as const) expect(can(all, permission)).toBe(false);
    expect(can(all, "audit:read")).toBe(true);
  });
});

describe("an agent", () => {
  test("never has more than its person has now", () => {
    const agreed = allow(["telemetry:read", "issues:write"], "shop");
    expect(can(agent([grant("responder")], agreed), "issues:write", shop)).toBe(true);
    expect(can(agent([grant("viewer")], agreed), "issues:write", shop)).toBe(false);
    expect(can(agent([], agreed), "telemetry:read", shop)).toBe(false);
  });

  test("keeps to the projects and environments its person chose", () => {
    const access = agent([grant("owner")], allow(["telemetry:read"], "shop", ["staging"]), allow(["telemetry:read"], "billing"));
    expect(can(access, "telemetry:read", staging)).toBe(true);
    expect(can(access, "telemetry:read", shop)).toBe(false);
    expect(can(access, "telemetry:read", billing)).toBe(true);
    expect(reach(access, "telemetry:read")).toEqual([
      { project: "shop", environments: new Set(["staging"]) },
      { project: "billing", environments: null },
    ]);
  });

  test("without anything in common with its person has nothing", () => {
    const access = agent([grant("viewer", "shop", ["staging"])], allow(["telemetry:read"], "shop", ["production"]));
    expect(access.allowances).toEqual([]);
  });
});

describe("reach", () => {
  test("adds up the environments of a project", () => {
    expect(reach(ada(grant("viewer", "shop", ["staging"]), grant("support", "shop", ["production"])), "telemetry:read")).toEqual([{ project: "shop", environments: new Set(["staging", "production"]) }]);
  });

  test("is everywhere as soon as one grant is", () => {
    expect(reach(ada(grant("viewer", "shop", ["staging"]), grant("viewer")), "telemetry:read")).toEqual([{ project: null, environments: null }]);
  });

  test("leaves out a project that adds nothing to a right held in every project", () => {
    const access = ada(grant("viewer", null, ["staging"]), grant("viewer", "shop", ["staging"]), grant("viewer", "billing"));
    expect(reach(access, "telemetry:read")).toEqual([
      { project: null, environments: new Set(["staging"]) },
      { project: "billing", environments: null },
    ]);
  });

  test("agrees with can, for every right and place", () => {
    const access = ada(grant("responder", "shop", ["staging"]), grant("viewer", null, ["production"]), grant("maintainer", "billing"));
    for (const permission of projectPermissions)
      for (const at of [shop, staging, billing, { project: "other", environment: "staging" }]) {
        const reached = reach(access, permission).some(({ project, environments }) => (project === null || project === at.project) && (environments === null || environments.has(at.environment)));
        expect([permission, at, reached]).toEqual([permission, at, can(access, permission, at)]);
      }
  });
});

test("local mode: whoever opens Vigie may do everything a person can", () => {
  for (const permission of projectPermissions) expect(can(localAccess(), permission, shop)).toBe(canBeHeldBy(permission, "person"));
  for (const permission of organisationPermissions) expect(can(localAccess(), permission)).toBe(true);
});

/** Never run: the compiler refuses a question that names no place, or a place that means nothing. */
export const mistakes = () => [
  // @ts-expect-error A project right needs a place.
  can(ada(), "telemetry:read"),
  // @ts-expect-error An organisation right has none.
  can(ada(), "people:manage", shop),
  // @ts-expect-error Only names from the list.
  can(ada(), "telemetry:write", shop),
];
