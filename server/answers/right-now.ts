import { type Answer, certain, count, unexplained } from "./answer.ts";

export type RightNow = {
  /** Problems. */
  started: number;
  cameBack: number;
  growing: number;
  /** Expected, watched or with a ticket, and not worse than usual. */
  known: number;
  firing: number;
  /** Addresses that do not answer. */
  down: number;
  /** Work past its deadline, by what it is: "orders", "jobs". */
  late: readonly { n: number; what: string; is?: "stuck" | "late" | "waiting" | "put off" }[];
  /** Whether anything at all arrived in the period. */
  heard: boolean;
};

/**
 * "3 things need someone: 1 new issue, 1 alert firing and 14 orders late". Each part is counted by its own rule, and only
 * what needs someone is in the sentence. Otherwise "Nothing needs you", and never when Vigie received nothing.
 */
export function rightNow({ started, cameBack, growing, known, firing, down, late, heard }: RightNow): Answer {
  const proof = known ? [`${count(known, "known issue")} not counted, because someone already said what to do about ${known === 1 ? "it" : "them"}.`] : [];
  const parts = [
    started && count(started, "new issue"),
    cameBack && `${count(cameBack, "issue")} that came back`,
    growing && `${count(growing, "issue")} growing`,
    firing && `${count(firing, "alert")} firing`,
    down && `${count(down, "address", "addresses")} not answering`,
    ...late.filter(({ n }) => n).map(({ n, what, is = "late" }) => `${n.toLocaleString("en-GB")} ${what} ${is}`),
  ].filter((part) => typeof part === "string");
  if (parts.length) return certain(sentence(parts), ...proof);
  if (!heard) return unexplained("Vigie received nothing in this period, so it cannot say that all is well");
  return certain("Nothing needs you", ...proof);
}

function sentence(parts: string[]) {
  const last = parts.pop()!;
  const all = parts.length ? `${parts.join(", ")} and ${last}` : last;
  return all[0]!.toUpperCase() + all.slice(1);
}
