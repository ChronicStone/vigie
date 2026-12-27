import { reach } from "../access/can.ts";
import { type ProjectPermission } from "../access/permissions.ts";
import { allowed } from "./offered.ts";
import { type Call } from "./tool.ts";

/** Saying what a problem is. It becomes a right of its own, `verdicts:write`, once the list of rights has it. */
export const JUDGE = "issues:write" satisfies ProjectPermission;
/** Nobody is sent to a tool that they are not offered. */
export const mayJudge = ({ actor }: Call) => allowed() === "all" && reach(actor.access, JUDGE).length > 0;
