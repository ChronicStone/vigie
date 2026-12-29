import { useMemo, type ReactNode } from "react";
import type { LogVolume } from "@server/api/log-page.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { useZoom } from "@web/lib/go.tsx";
import { length } from "@web/lib/say.ts";
import { Answer, type Asked, Block, Chart, ChartGroup, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./logs.module.css";

const PARTS = [{ id: "warns", label: "Warn", tone: "warn" }, { id: "errors", label: "Error", tone: "bad" }] as const;
const ALL = { id: "all", label: "All", tone: 1 } as const;
const CHART = { title: "Lines over the period", kind: "count", low: true } as const;
const MINUTE = 60_000;

/** How many lines over time, and among them those to be seen and those that failed. A part pulled out of it becomes the period of the page. */
export function Volume({ of: asked, what = "Lines", facts, from, to, now, tag }: { of: Asked<LogVolume>; /** "Requests" */ what?: string; /** What is said of all of them. */ facts?: ReactNode; from: number; to: number; /** `to` is this moment. */ now: boolean; tag?: ReactNode }) {
  const of = asked.data;
  const zoom = useZoom();
  // On a phone a step of the drawing is longer than one that was counted.
  const narrow = useNarrow();
  const { every, parts } = usePlan("log volume", of && { every: of.step, parts: PARTS.filter(({ id }) => of[id].some(Boolean)).map(({ id }) => id as string) }, { every: MINUTE, parts: ["errors"] });
  const releases = useMemo(() => of?.releases.map(({ t, version }) => ({ at: t, label: shortRelease(version) })), [of]);
  const series = [ALL, ...PARTS.filter(({ id }) => parts.includes(id))];
  const drawn = { ...CHART, height: narrow ? 114 : 104 };
  return (
    <ChartGroup period={[from, to]} events={releases} now={now ? to : undefined} onZoom={zoom}>
      <Block kind="logs" title={`${what} per ${every === MINUTE ? "minute" : length(every)}`} tag={tag} meta={(!narrow && facts) || undefined}>
        {narrow && facts && <div className={css.facts}>{facts}</div>}
        <Answer of={asked} waiting={<Chart {...drawn} series={series} waiting />}>
          {({ start, step, ...lines }) => <Chart {...drawn} start={start} step={step} series={series.map((one) => ({ ...one, values: lines[one.id] }))} />}
        </Answer>
      </Block>
    </ChartGroup>
  );
}
