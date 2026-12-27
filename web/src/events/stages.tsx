import type { EventStory } from "@server/api/events.ts";
import * as say from "@web/lib/say.ts";
import { Timeline, type TimelineStep } from "../kit/index.ts";
import { labelOf, shadeAt } from "./words.ts";

/** Each part where it began, one after the other, with what ran inside it, a mark where it usually ends, and the limit that was asked for. */
export function Stages({ of, over }: { of: NonNullable<EventStory["spent"]> | undefined; over: number | null }) {
  if (!of) return <Timeline waiting label="Its steps" />;
  let from = 0;
  const steps = of.parts.flatMap((part, nth): TimelineStep[] => {
    const start = from;
    from += part.took ?? 0;
    const lane = ({ took, usual, tries = 1 }: { took: number | null; usual: number | null; tries?: number }) => ({
      start, took: took ?? 0, usual: usual ?? undefined, as: shadeAt(nth),
      // It never got there: its lane is empty.
      ...(took === null && { marks: [] }), figure: took === null ? "none" : say.read(say.length(took)),
      ...(tries > 1 && { note: `${tries} ×`, bad: over !== null }),
    });
    // What ran inside it, unless it says the same again.
    const inside = part.inside.length > 1 || (part.inside[0]?.tries ?? 1) > 1 || (part.inside.length === 1 && part.inside[0]!.name !== part.name) ? part.inside : [];
    return [{ id: part.name, name: labelOf(part.name), ...lane(part) }, ...inside.map((one, i) => ({ id: `${part.name} ${one.name} ${i}`, name: one.name, depth: 1, ...lane(one) }))];
  });
  const whole = Math.max(from, over ?? 0, 1) * 1.04;
  return <Timeline label="Its steps" whole={whole} format={say.length} steps={over === null ? steps : steps.map((step, i) => ({ ...step, limit: { at: over - step.start, ...(i === steps.length - 1 && { label: say.length(over) }) } }))} />;
}
