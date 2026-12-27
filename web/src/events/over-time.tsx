import { shortRelease } from "../../../server/lib/short-release.ts";
import { useMemo } from "react";
import type { EventStrip } from "@server/api/events.ts";
import { useZoom } from "@web/lib/go.tsx";
import { Block, Chart, ChartGroup } from "../kit/index.ts";

const CHART = { title: "Over the period", kind: "bars", height: 104 } as const;
const ALL = { id: "all", label: "All", tone: 4 } as const;

/** How many at each moment, those that were asked for in each bar, and the releases that came. A part pulled out of it becomes the period of the page. */
export function OverTime({ of, from, to, narrowed, bad }: { of: EventStrip | undefined; from: number; to: number; /** Only some were asked for. */ narrowed: boolean; /** What was asked for is wrong: slow, or failed. */ bad: boolean }) {
  const zoom = useZoom();
  const releases = useMemo(() => of?.releases.map(({ t, version }) => ({ at: t, label: shortRelease(version) })), [of]);
  const found = { id: "found", label: "Found", tone: bad ? "bad" : 1 } as const;
  return (
    <ChartGroup period={[from, to]} events={releases} onZoom={zoom}>
      <Block kind="chart" title="Over the period">
        {of ? <Chart {...CHART} names quiet={!narrowed} start={of.start} step={of.step} series={[{ ...ALL, values: of.asked.map((asked, i) => asked + of.others[i]!) }, ...(narrowed ? [{ ...found, values: of.asked }] : [])]} /> : <Chart {...CHART} names quiet={!narrowed} series={narrowed ? [ALL, found] : [ALL]} waiting />}
      </Block>
    </ChartGroup>
  );
}
