import { shortRelease } from "../../../server/lib/short-release.ts";
import type { Step } from "@server/answers/trace-steps.ts";
// By its place: @server is only for what stays on the server, and this reads a text.
import { lastSaid } from "../../../server/lib/said.ts";
import { count, length, money, often } from "@web/lib/say.ts";
import { lanesOf, tookOf } from "@web/lib/steps.ts";
import { Pairs, Timeline, Wire, type TimelineStep } from "../kit/index.ts";
import { standing } from "./reading.ts";
import css from "./trace.module.css";

const MOST = 8;
/** What a step shows for itself, by its name: what a wait keeps of it. */
export type Shown = "talk" | "many" | "parts" | "standing" | null;
export function shownOf(step: Step, inside: readonly Step[]): Shown {
  if (step.kind === "model" || isTool(step.attrs)) return talkOf(step.attrs).length ? "talk" : null;
  if (step.calls.length > 0) return "many";
  if (inside.some((one) => !one.missing && !one.run)) return "parts";
  return step.usual ? "standing" : null;
}

/** A drawing of the fact, never a sentence about it. */
export function Proof({ step, inside, onSelect }: { step: Step; inside: readonly Step[]; onSelect: (id: string) => void }) {
  switch (shownOf(step, inside)) {
    case "talk": return <Pairs rows={talkOf(step.attrs)} />;
    case "many": return <Many step={step} />;
    case "parts": return <Timeline label="Inside it" steps={lanesOf(inside.filter((one) => !one.missing && !one.run).slice(0, MOST), step.start)} whole={Math.max(1, step.duration)} format={length} onPick={onSelect} />;
    case "standing": return <Standing spread={step.usual!.spread} mine={tookOf(step)} />;
    case null: return null;
  }
}
export function ProofToCome({ shown }: { shown: Shown }) {
  if (shown === "parts" || shown === "many") return <Timeline waiting label={shown === "parts" ? "Inside it" : "How many times"} />;
  if (shown === "talk") return <Pairs waiting={["Asked", "Said"]} />;
  return shown && <div className={css.standing}><Wire /></div>;
}

/** Each time the others took, in a column, and this one alone in white. */
function Standing({ spread, mine }: { spread: readonly number[]; mine: number }) {
  const { bars, mine: at } = standing(spread, mine);
  const [most, wide] = [Math.max(...bars, 1), 440 / bars.length];
  return (
    <svg className={css.standing} viewBox="0 0 440 84" preserveAspectRatio="none" role="img" aria-label={`This one took ${length(mine)}, among ${spread.length} others`}>
      {bars.map((n, i) => { const tall = i === at ? 56 : n ? Math.max(2, Math.sqrt(n / most) * 52) : 0; return tall > 0 && <rect key={i} x={i * wide} y={84 - tall} width={wide - 1} height={tall} fill={i === at ? "var(--k-lit)" : "var(--k-fill-many)"} />; })}
      <text x={(at + 0.5) * wide} y={20} textAnchor={at > bars.length * 0.82 ? "end" : at < bars.length * 0.14 ? "start" : "middle"}>this one</text>
    </svg>
  );
}

/** One call for each thing, against the one call that did it before: both on the time they took, without the pauses. */
function Many({ step: { calls, before, usual } }: { step: Step }) {
  const spent = calls.reduce((sum, [, took]) => sum + took, 0);
  const less = before ?? (usual && usual.times < calls.length / 2 ? { ...usual, version: "" } : undefined);
  let at = 0;
  const lanes: TimelineStep[] = [
    { id: "now", name: "This one", start: 0, took: spent, as: "database", marks: calls.map(([, took]) => { at += took; return [at - took, took] as const; }), note: often(calls.length), figure: length(spent) },
    ...(less ? [{ id: "before", name: less.version ? shortRelease(less.version) : "Usually", start: 0, took: less.ms, as: "database", note: often(less.times), figure: length(less.ms) } as const] : []),
  ];
  return <Timeline label="How many times" steps={lanes} whole={Math.max(spent, less?.ms ?? 0)} format={length} />;
}

/** Someone who may not read what people wrote gets an alias of it, which says nothing. */
const words = (recorded: string | undefined) => (recorded?.startsWith("hidden-") ? "" : lastSaid(recorded));
const isTool = (attrs: Record<string, string>) => attrs["vigie.ai.kind"] === "tool" && Boolean(attrs["gen_ai.tool.call.arguments"] ?? attrs["gen_ai.tool.call.result"]);
/** What a model was asked and what it said, or what a tool was given and what it found. */
function talkOf(attrs: Record<string, string>): (readonly [string, string])[] {
  const tool = isTool(attrs);
  const asked = words(attrs[tool ? "gen_ai.tool.call.arguments" : "gen_ai.input.messages"]);
  const answer = words(attrs[tool ? "gen_ai.tool.call.result" : "gen_ai.output.messages"]);
  return [asked && ([tool ? "Given" : "Asked", asked] as const), answer && ([tool ? "Found" : "Said", answer] as const)].filter((row) => typeof row !== "string");
}

/** What a call to a model used. A price that nobody knows is not a price of zero. */
export function tokensOf(attrs: Record<string, string>): (readonly [string, string])[] {
  const amount = (name: string) => { const held = attrs[`vigie.ai.${name}`]; return held === undefined ? undefined : Number(held); };
  const [read, cached, wrote, cost, first] = [amount("read"), amount("cached"), amount("wrote"), amount("cost"), amount("first")];
  return [
    read !== undefined && (["Read", cached ? `${count(read)}, ${count(cached)} from the cache` : count(read)] as const),
    wrote !== undefined && (["Wrote", count(wrote)] as const),
    read !== undefined && (["Cost", cost === undefined ? "No known price" : money(cost)] as const),
    first !== undefined && (["First word", length(first)] as const),
  ].filter((row) => row !== false);
}
