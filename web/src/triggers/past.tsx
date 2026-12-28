import type { Past } from "@server/api/triggers.ts";
import { times } from "@web/lib/say.ts";
import type { heldInPast } from "../../../server/triggers/limits.ts";
import { Chart, ChartGroup } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";

export type Held = ReturnType<typeof heldInPast<Past>>[number];
const DAY = 86_400_000;
const DAYS = 30;
const HEIGHT = { slim: 240, wide: 300 };

export function PastWait() {
  return <ChartGroup period={[0, 1]}><Chart waiting quiet title="" kind="bars" height={HEIGHT[useSlim() ? "slim" : "wide"]} /></ChartGroup>;
}

/** A month of what could have started it: each day as high as the most customers one of them met, blue when that one starts it. Its line is pulled by hand. */
export function PastBars({ of, to, over, was, word, unit, onOver }: { of: readonly Held[]; to: number; over: number | undefined; /** Where the line still is, while it is moved. */ was?: number; word: string; unit: "customer" | "minute"; onOver?: (over: number | undefined) => void }) {
  const start = to - DAYS * DAY;
  const highest = (held: boolean) => {
    const days: number[] = Array.from({ length: DAYS }, () => 0);
    for (const one of of) if ((one.held !== null) === held) { const day = Math.min(DAYS - 1, Math.max(0, Math.floor((one.at - start) / DAY))); days[day] = Math.max(days[day]!, one.size); }
    return days;
  };
  const [starts, held] = [highest(false), highest(true)];
  const say = (value: number) => (unit === "minute" ? `${Math.round(value)} min` : value ? times(Math.round(value), unit) : "Any");
  return (
    <ChartGroup period={[start, to]} now={to}>
      <Chart
        title="What it would start on" quiet kind="bars" parts every={DAY} combine="max" start={start} step={DAY} height={HEIGHT[useSlim() ? "slim" : "wide"]}
        format={(value) => times(Math.round(value), unit)} formatTick={(value) => (unit === "minute" ? say(value) : String(value))}
        series={[{ id: "starts", label: word, tone: 1, values: starts }, { id: "held", label: "Left out", tone: 7, values: held.map((size, day) => (starts[day] ? 0 : size)) }]}
        limit={onOver && { value: over ?? 0, label: say(over ?? 0), was, onMove: (next) => onOver(next || undefined), round: Math.round }}
      />
    </ChartGroup>
  );
}
