import type { ReactNode } from "react";
import { Card, EmptyToCome, Hole, Opens } from "../kit/index.ts";
import form from "./form.module.css";

type Rows = { n: number; /** Lines of what happened, each with its hour first. */ timed?: boolean; /** Null: these rows have none. */ mark?: ReactNode; /** About as wide as the words will be. */ side?: number; under?: number; state?: number };
/** So many rows of a card that have not come: what is known of them stands, and nothing opens. */
export function ToCome({ n, timed, mark = <Hole w={14} as="figure" />, side, under, state = 56 }: Rows) {
  return <>{Array.from({ length: n }, (_, i) => <Opens key={i} {...(mark === null ? {} : timed ? { time: <Hole w={36} /> } : { mark })} side={side && <Hole w={side + ((i * 23) % 19)} />} under={under && <Hole w={under} />} state={state && <Hole w={state} />} />)}</>;
}
/** A whole card of them. With none the last time, the line that says so. */
export const CardToCome = (rows: Rows) => (rows.n ? <Card><ToCome {...rows} /></Card> : <EmptyToCome />);

/** A choice that has not come, in the place of its Select. */
export const Choice = () => <Hole w="100%" as="control" />;

/** The same in a row, where a choice is words and a caret. */
export const Chosen = ({ w }: { w: number }) => <span className={form.chosen}><Hole w={w} /></span>;

/** For a row whose name is ours, not the answer's: it is read already, and opens nothing yet. */
export const STILL = <div data-wait="" aria-hidden="true" />;
