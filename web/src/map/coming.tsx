import { useScope } from "@web/lib/scope.ts";
import { Hole, PixelIcon, usePlan, Wire, type Kind } from "../kit/index.ts";
import type { Sheet } from "./flow.ts";
import css from "./map.module.css";

/** Where the boxes of the map stood the last time, and how tall their rows were. Never what was in them. */
export interface Laid { width: number; height: number; /** It was wider than its room, and slid. */ slid?: boolean; bands: { title?: string; icon: Kind; x: number; y: number; w: number; rows: number[] }[] }
export const laidOf = ({ width, height, bands }: Sheet, room: number): Laid => ({ width, height, ...(width > room && { slid: true }), bands: bands.map(({ title, icon, x, y, w, rows }) => ({ title, icon, x, y, w, rows: rows.map(({ h }) => h) })) });

const FIRST: Laid = {
  width: 1208, height: 848,
  bands: [
    { icon: "browser", x: 24, y: 282, w: 160, rows: [260] }, { icon: "clock", x: 24, y: 742, w: 160, rows: [50] },
    { title: "Services", icon: "service", x: 222, y: 24, w: 206, rows: [52, 52, 52, 52, 52, 52, 52, 52] },
    { title: "Queues", icon: "queue", x: 488, y: 520, w: 228, rows: [44, 44, 44, 44, 44, 44] }, { icon: "worker", x: 751, y: 572, w: 168, rows: [192] },
    { title: "Postgres", icon: "database", x: 961, y: 24, w: 223, rows: [36, 36, 36, 36, 50] }, { icon: "cache", x: 961, y: 280, w: 223, rows: [44] }, { icon: "provider", x: 961, y: 340, w: 223, rows: [44] }, { icon: "provider", x: 961, y: 780, w: 223, rows: [44] },
  ],
};
const HEAD = 40;
type Placed = Laid["bands"][number];
const tall = ({ title, rows }: Placed) => (title === undefined ? 0 : HEAD) + rows.reduce((all, one) => all + one, 0);
/** From the nearest box on its left to each box: where the traffic will run. */
function waysOf(bands: readonly Placed[]) {
  return bands.flatMap((to) => {
    const y = to.y + tall(to) / 2;
    const from = bands.filter((one) => one.x + one.w < to.x && one.y < y && one.y + tall(one) > y).toSorted((a, b) => b.x - a.x)[0];
    return from ? [{ x: from.x + from.w, y, w: to.x - from.x - from.w }] : [];
  });
}

/** The map to come: its boxes where they were, and the signal on its way between them. `still`: nothing comes, it stands behind the words that say so. */
export function Coming({ still = false }: { still?: boolean }) {
  const laid = usePlan<Laid>(`map ${useScope().env}`, undefined, FIRST);
  const across = (px: number) => `${(px / laid.width) * 100}%`;
  const down = (px: number) => `${(px / laid.height) * 100}%`;
  return (
    <div className={css.sheet} style={laid.slid ? { minWidth: laid.width } : undefined} aria-hidden="true">
      {!still && waysOf(laid.bands).map(({ x, y, w }) => <span key={`${x} ${y}`} className={css.wire} style={{ left: across(x), top: down(y), width: across(w) }}><Wire /></span>)}
      {laid.bands.map((band, at) => (
        <div key={at} className={css.band} style={{ left: across(band.x), top: down(band.y), width: across(band.w) }}>
          {band.title !== undefined && <header><b><PixelIcon kind={band.icon} />{band.title}</b></header>}
          {band.rows.map((height, i) => <div key={i} className={css.row} style={{ height }}>{band.title === undefined && <PixelIcon kind={band.icon} />}<Hole w={`${30 + ((i * 23 + at * 31) % 27)}%`} /><i><Hole w={24} /></i></div>)}
        </div>
      ))}
    </div>
  );
}
