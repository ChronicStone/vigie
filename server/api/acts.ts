import { ownNames } from "../lib/own-names.ts";
import { nameOf } from "./switches.ts";

/** What a person can do to a task by hand. Each is a line of its own, and no try of the task. */
const DID: Record<string, string> = ownNames({ "task.cancelled": "Cancelled", "task.ignored": "Failure ignored", "task.requeued": "Queued again", "task.run_now": "Asked to run now" });
export const ACTS = Object.keys(DID);
export type Act = { did: string; who: string; why: string; at: number };
type Said = { at: number; attrs: Record<string, string> };

export const isAct = ({ attrs }: Pick<Said, "attrs">) => Object.hasOwn(DID, attrs.action ?? "");
/** When somebody put it back: what runs next is the same run. One that was ignored or cancelled is over. */
export const putBackIn = (said: readonly Said[]) => said.filter(({ attrs }) => attrs.action === "task.requeued" || attrs.action === "task.run_now");
/** Load the people first. */
export const actsIn = (said: readonly Said[]): Act[] => said.filter(isAct).map(({ at, attrs }) => ({ did: DID[attrs.action!]!, who: nameOf(attrs["user.id"] ?? ""), why: attrs["taskOutcome.reason"] ?? "", at }));
export const actWords = ({ did, who, why }: Act) => `${did}${who ? ` by ${who}` : ""}${why ? `: ${why}` : ""}`;
