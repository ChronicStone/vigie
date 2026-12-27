import { certain } from "../../answers/answer.ts";
import { eventOf } from "../../triggers/start.ts";
import { session, standsAt } from "../../triggers/sessions.ts";
import { iso } from "../period.ts";
import { refuse } from "../refuse.ts";
import { type Call } from "../tool.ts";
import { type Opened } from "./shape.ts";

/** What Vigie started an agent for. The agent of a test opens this, and so shows that it works. */
export async function openSession(id: string, call: Call): Promise<Opened> {
  const found = session(id);
  if (!found || found.project_id !== call.project || found.environment !== call.environment) return refuse(`There is no session "${id}" here.`);
  const { about } = eventOf(found);
  const isTest = found.about_kind === "test";
  return {
    title: isTest ? "Test" : found.agent,
    state: standsAt(found).word,
    answers: [certain(isTest ? "Vigie heard you, so it can start you. Nothing is wrong" : `It was started for ${about.id}`)],
    when: { started: iso(found.created_at) },
    next: isTest ? 'Call report with state "no fix", and stop there: change nothing.' : `open ${about.id} says what it is about.`,
  };
}
