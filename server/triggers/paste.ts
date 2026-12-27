import { config } from "../config.ts";
import { promptFor } from "./start.ts";

/**
 * What a person pastes into T3 Code, for its agent to make the task that Vigie starts. Its words are those of the tools it has.
 * The secrets come in private cards, never in the conversation, and the task lives on the machine that makes it.
 */
export const t3Text = (project: string) => `Set up Vigie for this project, so that it can start you when something breaks. Do it on the machine that stays on: what you make lives there.

1. Ask me for "Vigie signing secret" with request_secret. Never write it here.
2. Make a task with schedule_task, not bound to this thread. Its schedule is a webhook, signed in the header x-vigie-signature-256, encoding hex, prefix "sha256=", with that secretRef. Replay key {{body.id}}. Deliveries of 240 minutes at most. Filters: body.v equals 1, body.project equals ${project}, body.environment equals ${config.alertEnvironment}. Its prompt is the text under the line, word for word.
3. Ask me for "Vigie key" the same way. Add the MCP server vigie with t3_mcp_server_update: ${config.publicUrl}/mcp, header Authorization, prefix "Bearer ", with that secretRef.
4. Tell me to turn on Hold webhooks while offline, in Settings, Sharing & access.
5. Give me the address of the webhook, and nothing else.

---

${promptFor("t3")}`;
