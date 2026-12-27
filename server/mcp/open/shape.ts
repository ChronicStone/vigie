import { type Answer } from "../../answers/answer.ts";
import { suggest } from "../../contract/suggest.ts";
import { filled } from "../envelope.ts";
import { idFor, type Kind, ref } from "../ids.ts";
import { refuse } from "../refuse.ts";
import { type Call, type Result } from "../tool.ts";

/** An object opened: what happened, why, who is hit, when, and what it leads to. */
export type Opened = {
  /** Its one id, when it was opened by another name. */
  id?: string;
  title: string;
  state?: string;
  /** What Vigie says about it, the same sentence as on its page. The first one is the answer. */
  answers: readonly Answer[];
  fix?: string | null;
  when?: Record<string, string | undefined>;
  who?: unknown;
  /** Facts worth a line that fit nowhere else. */
  facts?: Record<string, unknown>;
  connected?: readonly (Connected | undefined)[];
  parts?: Record<string, () => Result | Promise<Result>>;
  notes?: string[];
  next?: string;
};
export type Connected = { as: string; id: string; says?: string };
export type Opener = (value: string, call: Call) => Promise<Opened>;

export const link = (as: string, kind: Kind, value: string | undefined | null, says?: string): Connected | undefined => (value ? { as, id: idFor(kind, value), ...(says && { says }) } : undefined);

/** The long lists stay out until they are asked for by name. */
export async function show(kind: Kind, value: string, { id, title, state, answers, fix, when, who, facts, connected = [], parts = {}, notes, next }: Opened, part: string | undefined): Promise<Result> {
  if (part !== undefined) {
    const run = Object.hasOwn(parts, part) ? parts[part]! : refuse(`This ${kind} has no part "${part}".`, Object.keys(parts).length ? suggest(part, Object.keys(parts)) : "It has no parts: everything is in the answer.");
    return { understood: `${part} of ${kind}:${value}`, ...(await run()) };
  }
  const [first, ...others] = answers;
  return {
    data: {
      ...ref(kind, id ?? value),
      ...filled({ title, state, says: first?.says, sure: first?.sure, proof: first?.proof, also: others.map(({ says, proof }) => (proof.length ? { says, proof } : says)), fix, when: when && filled(when), who, ...facts, connected: connected.filter(Boolean), parts: Object.keys(parts) }),
    },
    notes,
    next,
  };
}
