import { z } from "zod";
import { githubSite } from "../../lib/github.ts";
import { githubOf } from "../../state/github.ts";
import { isSession, noteReport, session, STATES } from "../../triggers/sessions.ts";
import { refuse } from "../refuse.ts";
import { tool } from "../tool.ts";

const address = z.url({ protocol: /^https$/ }).max(500);

/** People open it from the issue, trusting it is theirs. Once Vigie knows whose repositories these are, one of someone else is refused. */
function isElsewhere(pull: string, project: string) {
  const owner = githubOf(project)?.repository.split("/")[0];
  if (!owner) return false;
  const { origin, pathname } = new URL(pull);
  return origin !== githubSite() || !pathname.toLowerCase().startsWith(`/${owner.toLowerCase()}/`);
}

/** Only for an agent that Vigie started. It says where that one stands and changes nothing else. */
export const reportTool = tool({
  name: "report",
  about: 'Vigie started you: say where you stand. state: "tested" (a test failed because of the error, then passed), "fix" (your pull request is open: give its address in pull), "no cause" (say what is missing), "no fix" (nothing to change in the code), "needs you" (a person must decide something). All but "working" and "tested" end your session, and your key with it.',
  input: z.strictObject({
    state: z.enum(STATES),
    says: z.string().max(200).optional().describe("A few words, never a sentence of the app."),
    pull: address.optional().describe("The address of the pull request."),
    thread: address.optional().describe("Where a person can read what you did."),
    file: z.string().max(300).optional().describe("The file you changed most, such as src/cart/total.ts."),
    diff: z.string().max(4000).optional().describe("The lines you changed there, as a unified diff."),
  }),
  run(said, { actor, project }) {
    if (!isSession(actor.access)) return refuse("Vigie did not start you, so there is no session to report on.", "judge says what an issue is.");
    if (said.state === "fix" && !said.pull) return refuse("A fix needs the address of its pull request.", "Give it in pull.");
    if (said.pull && isElsewhere(said.pull, project)) return refuse("This pull request is not in a repository of this project's owner.", "Give the address of the one you opened there.");
    if (session(actor.id)?.ended_at) return refuse("This session is over.");
    noteReport(actor.id, said);
    return { ours: true, data: { state: said.state }, next: said.state === "working" || said.state === "tested" ? undefined : "Your key works no longer." };
  },
});
