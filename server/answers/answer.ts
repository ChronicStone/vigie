/**
 * One sentence that a screen, an alert or an agent says about the data. Each one is a pure function in this folder: its
 * rule, its proof, and what it says when the rule does not hold. The same words everywhere, because they are written once.
 */
export type Answer = {
  says: string;
  /** "certain": read from the data. "unexplained": no rule held, and the sentence says so. */
  sure: "certain" | "unexplained";
  /** What it rests on, one fact each. */
  proof: string[];
};

export const certain = (says: string, ...proof: string[]): Answer => ({ says, sure: "certain", proof });
export const unexplained = (says: string, ...proof: string[]): Answer => ({ says, sure: "unexplained", proof });

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
/** The first sentence of a recorded message, without its full stop, so that something can follow it. */
export const firstSentence = (text: string) => (text.trim().split(/\.\s|\n/)[0] ?? "").replace(/[.\s]+$/, "").slice(0, 200);
/** Time of day in UTC, the zone the answer gives. A screen shows its own. */
export const clockOf = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`;
/** "3 min", "2 h 10 min", "4 days": a length as people say it. */
export function lasting(ms: number): string {
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${Math.round(ms / 100) / 10} s`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 48 * 60) return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
  return `${Math.round(minutes / 1440)} days`;
}
