import { useScope } from "@web/lib/scope.ts";
import { Hole, usePlan } from "../kit/index.ts";
import { placed } from "./block.tsx";
import type { City } from "./city.ts";
import css from "./map.module.css";
import type { Box, Plan } from "./plan.ts";

/** Where the blocks stood the last time, and which of them are open. Never what was in them. */
export interface Laid { w: number; h: number; boxes: (Box & { open?: true })[] }
/** So many are more than a window holds. */
const MOST = 40;
export const laidOf = ({ blocks }: City, { boxes, width, height }: Plan): Laid => ({ w: width, h: height, boxes: [...boxes].slice(0, MOST).map(([id, box]) => ({ ...box, ...((blocks.get(id)?.facts.length ?? 0) > 0 && { open: true as const }) })) });

const column = (x: number, y: number, w: number, many: number): Box[] => Array.from({ length: many }, (_, i) => ({ x, y: y + i * 52, w, h: 42 }));
const FIRST: Laid = { w: 1208, h: 764, boxes: [...column(48, 48, 168, 4), { x: 280, y: 48, w: 330, h: 276, open: true }, { x: 280, y: 500, w: 330, h: 202 }, { x: 674, y: 500, w: 182, h: 96, open: true }, ...column(920, 48, 240, 4), { x: 920, y: 256, w: 240, h: 224, open: true }, ...column(920, 512, 240, 4)] };

/** The map to come: its ground, and its blocks where they were. `still`: nothing comes, it stands behind the words that say so. */
export function Coming({ still = false }: { still?: boolean }) {
  const { w, h, boxes } = usePlan<Laid>(`map ${useScope().env}`, undefined, FIRST);
  return (
    <div className={css.stage} data-waits="" aria-hidden="true">
      <div className={css.layer} style={{ width: w, height: h }}>
        {boxes.map((box, i) => <div key={i} className={css.block} style={placed(box)}><div className={css.head}>{still ? null : <Hole w={Math.min(96, box.w / 2) - ((i * 13) % 24)} />}</div>{box.open && !still && <div className={css.facts}><Hole w={48} /><Hole w={48} /></div>}</div>)}
      </div>
    </div>
  );
}
