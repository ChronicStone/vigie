import { Hole, Wire } from "./arrive.tsx";
import css from "./flow.module.css";

/** What is known of the map before it comes: its columns, from who calls to what is called. */
export interface FlowColumn { title?: string; rows: number }

/** The map while it waits: its columns on their rules, and the signal on its way from one to the next. */
export function FlowWaits({ columns, height = 320 }: { columns: readonly FlowColumn[]; height?: number }) {
  return (
    <div data-piece="flow" className={css.flow} style={{ minHeight: height }} aria-hidden="true">
      {columns.map(({ title, rows }, at) => (
        <div key={at} className={css.column}>
          <div className={css.band}>
            {title && <header>{title}</header>}
            {Array.from({ length: rows }, (_, i) => <div key={i} className={css.row} data-wait=""><Hole w={12} /><Hole w={`${34 + ((i * 23 + at * 31) % 29)}%`} /><span><Hole w={24} /></span></div>)}
          </div>
          {at < columns.length - 1 && <div className={css.way}><Wire /></div>}
        </div>
      ))}
    </div>
  );
}
