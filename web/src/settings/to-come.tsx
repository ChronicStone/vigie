import type { ReactNode } from "react";
import { Card, Hole, Nothing, Opens } from "../kit/index.ts";
import form from "./form.module.css";

type Rows = { n: number; /** Lines of what happened, each with its hour first. */ timed?: boolean; /** Null: these rows have none. */ mark?: ReactNode; /** About as wide as the words will be. */ side?: number; state?: number };
/** So many rows of a card that have not come: what is known of them stands, and nothing opens. */
export function ToCome({ n, timed, mark = <Hole w={14} as="figure" />, side, state = 56 }: Rows) {
  return <>{Array.from({ length: n }, (_, i) => <Opens key={i} {...(mark === null ? {} : timed ? { time: <Hole w={36} /> } : { mark })} side={side && <Hole w={side + ((i * 23) % 19)} />} state={state && <Hole w={state} />} />)}</>;
}
/** A whole card of them. With none the last time, the line that says so. */
export const CardToCome = (rows: Rows) => (rows.n ? <Card><ToCome {...rows} /></Card> : <Nothing><Hole w={152} /></Nothing>);

/** A choice that has not come: words, and a caret after them. */
export const Chosen = ({ w }: { w: number }) => <span className={form.chosen}><Hole w={w} /></span>;

/** Whether there is anything at all has not come either. It takes no room, and `Cards grows` waits for it. */
export const UNSAID = <i hidden data-wait="" />;

/** For a row whose name is ours, not the answer's: it is read already, and opens nothing yet. */
export const STILL = <div data-wait="" aria-hidden="true" />;
