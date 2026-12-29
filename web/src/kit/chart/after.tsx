import { lazy, Suspense, type ComponentProps } from "react";
import css from "./after.module.css";

const Drawn = lazy(async () => ({ default: (await import("./chart.tsx")).Chart }));

/** The chart of a page that opens on its figures: they do not wait for what draws it. Its place is kept to the pixel. It is `quiet`: a legend would come over it. What stands over a chart reads `data-axes`. */
export const ChartAfter = (chart: ComponentProps<typeof Drawn> & { quiet: true; height: number }) => (
  <Suspense fallback={<div data-piece="chart" data-axes={chart.axes !== false || undefined} className={css.place} style={{ minHeight: chart.height + (chart.axes === false ? 0 : 24) }} />}><Drawn {...chart} /></Suspense>
);
