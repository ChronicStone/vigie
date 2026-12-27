import { type ProjectPermission } from "../access/permissions.ts";
import { Refused } from "../access/refused.ts";
import { type Place } from "../access/types.ts";

/** A call that cannot be answered, and what to do instead. It is said to the agent as it is, so it holds no internals. */
export class Refusal extends Error {
  constructor(
    readonly says: string,
    readonly fix?: string,
    readonly because?: "waiting for approval",
  ) {
    super([says, fix].filter(Boolean).join(" "));
    this.name = "Refusal";
  }
}

/** A right is missing. The audit log keeps it, as for every other door. */
export class Forbidden extends Refused {
  constructor(
    readonly says: string,
    readonly fix: string | undefined,
    permission: ProjectPermission,
    place: Partial<Place> = {},
  ) {
    super(says, permission, place);
  }
}

export const refuse = (says: string, fix?: string): never => {
  throw new Refusal(says, fix);
};
