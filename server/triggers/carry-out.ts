import { allowedIn } from "../access/agents.ts";
import { twoFactorOf } from "../access/policy.ts";
import { type ProjectPermission } from "../access/permissions.ts";
import { asCaller } from "../api/caller.ts";
import { type Actor } from "../api/http.ts";
import { standing } from "../api/standing.ts";
import { config } from "../config.ts";
import { HttpError } from "../lib/http-error.ts";
import { allowed } from "../mcp/offered.ts";
import { catalogue } from "../mcp/tools/more.ts";
import { Refusal } from "../mcp/refuse.ts";
import { type Call } from "../mcp/tool.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { issueOf } from "../state/grouping.ts";
import { accessFor } from "./sessions.ts";

type Row = { id: string; tool: string; arguments: string; permission: ProjectPermission; project_id: string; environment: string; decided_by: string; decided_at: number; after_issue: string | null; tried: string | null };
const approved = db.query<Row, [number]>("SELECT * FROM approval WHERE session_id IS NOT NULL AND status = 'approved' AND expires_at > ? ORDER BY decided_at");
const isFixed = db.query("SELECT 1 FROM issues WHERE fingerprint = ? AND status = 'resolved'");
const DAY = 86_400_000;
/** The first of several says whether the others would pass. Without a word of it, they stay. */
const FIRST_TAKES = 60 * 60_000;

/** The one who said yes, with the rights they have now. */
function whoSaidYes(id: string): Actor {
  const person = authDb.query<{ name: string | null; email: string }, [string]>("SELECT name, email FROM user WHERE id = ?").get(id);
  return { id, name: person?.name || person?.email || (config.mode === "local" ? (process.env.USER ?? "You") : "Someone who left"), access: accessFor(id), through: "app", twoFactorBy: twoFactorOf(authDb, id) };
}
const over = (id: string, outcome: string, now: number) => void db.query("UPDATE approval SET status = 'used', used_at = ?, outcome = ? WHERE id = ? AND status = 'approved'").run(now, outcome, id);

let working = false;
/**
 * Makes the changes people said yes to, for agents that are gone. Hours may have passed: each is checked again as if it were
 * asked now, with the rights of the person now, and of several runs one goes first.
 */
export async function carryOut(now = Date.now()) {
  if (working) return;
  working = true;
  try {
    for (const row of approved.all(now)) {
      // Its issue may be a part of another one by now.
      if (row.after_issue && !isFixed.get(issueOf(row.after_issue))) continue;
      try {
        await one(row, now);
      } catch (error) {
        const why = error instanceof Refusal ? error.says : error instanceof HttpError ? error.text : null;
        if (why === null) console.error("Making an approved change failed:", error);
        over(row.id, why ?? "Something failed in Vigie", now);
      }
    }
  } finally {
    working = false;
  }
}

async function one(row: Row, now: number) {
  const tool = catalogue().find(({ name }) => name === row.tool);
  if (!tool) throw new Refusal("This Vigie can no longer do it");
  // Agents may have been turned off since the yes, on this server or in this project.
  if (allowed() !== "all" || !allowedIn(authDb, "")(row.project_id).includes(row.permission)) throw new Refusal("Agents may no longer do this here");
  const actor = whoSaidYes(row.decided_by);
  const call: Call = { actor, project: row.project_id, environment: row.environment, from: now - DAY, to: now, now, limit: tool.rows };
  const asked = JSON.parse(row.arguments) as Record<string, unknown>;
  const ids = row.permission === "tasks:act" && Array.isArray(asked.ids) ? asked.ids.map(String) : [];
  await asCaller(actor, row.project_id, async () => {
    const make = async (args: Record<string, unknown>) => {
      const input = tool.input.parse(args) as never;
      await tool.change?.(input, call);
      return tool.run(input, call);
    };
    if (ids.length < 2) {
      await make(asked);
      return over(row.id, "Done", now);
    }
    const first = ids[0]!;
    if (!row.tried) {
      await make({ ...asked, ids: [first] });
      return void db.query("UPDATE approval SET tried = ? WHERE id = ?").run(JSON.stringify([first, now]), row.id);
    }
    const [tried, at] = JSON.parse(row.tried) as [string, number];
    const bare = tried.replace(/^run:/, "");
    const stand = (await standing({ env: row.environment, to: now }, [bare])).get(bare)?.state;
    if (stand === "done") {
      await make({ ...asked, ids: ids.filter((id) => id !== tried) });
      return over(row.id, "Done", now);
    }
    // Its old failure is what is known until the new try is over: only time tells them apart.
    if (now - at > FIRST_TAKES) over(row.id, "The first one did not pass", now);
  });
}
