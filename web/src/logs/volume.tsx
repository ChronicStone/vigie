import type { ReactNode } from "react";
import type { LogVolume } from "@server/api/log-page.ts";
import { useZoom } from "@web/lib/go.tsx";
import { Block, Chart, ChartGroup } from "../kit/index.ts";

const [ALL, ERRORS] = [{ id: "all", label: "All", tone: 1 }, { id: "errors", label: "Errors", tone: "bad" }] as const;
const CHART = { title: "Lines over the period", kind: "bars", height: 104 } as const;

/** How many lines over time, what failed at the top of each bar. A part pulled out of it becomes the period of the page. */
export function Volume({ of, from, to, tag }: { of: LogVolume | undefined; from: number; to: number; tag?: ReactNode }) {
  const zoom = useZoom();
  return (
    <ChartGroup period={[from, to]} onZoom={zoom}>
      <Block kind="logs" title="Lines" tag={tag}>
        {of ? <Chart {...CHART} start={of.start} step={of.step} series={[{ ...ALL, values: of.calm.map((calm, i) => calm + of.errors[i]!) }, { ...ERRORS, values: of.errors }]} /> : <Chart {...CHART} series={[ALL, ERRORS]} waiting />}
      </Block>
    </ChartGroup>
  );
}
