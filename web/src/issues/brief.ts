import type { IssuePage } from "@server/api/issues.ts";
import { handed } from "@web/lib/handed.ts";
import { count } from "@web/lib/say.ts";

/** The release it began with, only when the one before ran the same work without it. */
export const beganWith = ({ since, releases }: Pick<IssuePage, "since" | "releases">) => {
  const at = releases.findIndex(({ version }) => version === since?.version);
  return since && releases.slice(at + 1).some(({ runs }) => runs > 20) ? since.version : null;
};

/** What an agent needs to start on an issue without asking, and where it finds the rest. */
export function briefOf(issue: Pick<IssuePage, "fp" | "title" | "name" | "work" | "service" | "releases" | "why" | "fix" | "stack" | "common">, began: string | null, address: string) {
  const mine = issue.stack.split("\n").filter((line, i) => i === 0 || !/node_modules|node:/.test(line)).slice(0, 12).join("\n");
  return handed({
    asks: "Find the cause of the error below in this repository, and fix it.",
    address,
    mcp: `call open with id issue:${issue.fp} for the rest, such as its last trace. When the fix is deployed, judge it as fixed.`,
    recorded: [
      `Error: ${issue.title}`,
      `Where: ${issue.work}, in ${issue.service}`,
      `Seen: ${count(issue.releases.reduce((sum, { errors }) => sum + errors, 0))} times in 30 days`,
      began && `Began with release: ${began}`,
      issue.why && `Why: ${issue.why}`,
      issue.fix && `Its advice: ${issue.fix}`,
      issue.common.length > 0 && `Shared by the errors: ${issue.common.map(({ field, value }) => `${field} = ${value}`).join(", ")}`,
      mine && `Stack:\n${mine}`,
    ],
  });
}
