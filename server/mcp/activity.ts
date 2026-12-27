import { type Principal } from "../access/types.ts";
import { type Actor } from "../api/http.ts";
import { redactValue } from "../lib/redact.ts";
import { db } from "../state/db.ts";
import { DAY } from "./period.ts";

/** What agents did: which tool, where, how much came back. The answers themselves are never kept. */
type Did = { tool: string; permission: string; project?: string; environment?: string; arguments: unknown; result: "done" | "refused" | "failed"; characters: number; truncated: boolean; ms: number };

const KEPT = 90 * DAY;
let forgotAt = 0;

const callerOf = ({ principal }: Actor["access"]): { grant: string | null; token: string | null } => {
  const by: Principal = principal;
  return { grant: by.type === "agent" ? by.grantId : null, token: by.type === "service" ? by.tokenId : null };
};

export function noteCall(actor: Actor, did: Did, now = Date.now()) {
  const { grant, token } = callerOf(actor.access);
  db.query("INSERT INTO agent_call (at, agent_grant_id, token_id, tool, permission, project_id, environment, arguments, result, characters, truncated, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    now,
    grant,
    token,
    did.tool,
    did.permission,
    did.project ?? null,
    did.environment ?? null,
    masked(did.arguments),
    did.result,
    did.characters,
    did.truncated ? 1 : 0,
    Math.round(did.ms),
  );
  if (now - forgotAt < DAY / 24) return;
  forgotAt = now;
  db.query("DELETE FROM agent_call WHERE at < ?").run(now - KEPT);
}

/** An agent can paste a secret into a question. */
function masked(args: unknown) {
  try {
    return JSON.stringify(args ?? {}, (key, value: unknown) => (typeof value === "string" ? redactValue(key, value) : value)).slice(0, 2_000);
  } catch {
    // Nested so deeply that writing it down overflows. The call itself is still noted.
    return '"Nested too deeply to keep."';
  }
}

/** When this caller last asked what needs someone here. */
export function lastLook(actor: Actor, project: string, environment: string) {
  const { grant, token } = callerOf(actor.access);
  // Someone asking in the app is neither, and must not get the last look of somebody else.
  if (!grant && !token) return undefined;
  return db.query<{ at: number }, [string | null, string | null, string, string]>("SELECT at FROM agent_call WHERE tool = 'now' AND result = 'done' AND agent_grant_id IS ? AND token_id IS ? AND project_id = ? AND environment = ? ORDER BY at DESC LIMIT 1").get(grant, token, project, environment)?.at;
}
