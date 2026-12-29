import { Go } from "../lib/go.tsx";
import { count } from "../lib/say.ts";
import { type Subject, toOf } from "../lib/subject.ts";
import { Hole } from "./arrive.tsx";
import { nameIn } from "./ident.tsx";
import css from "./jam.module.css";
import { Pips, Squares } from "./meter.tsx";
import { type Kind, PixelIcon } from "./pixel.tsx";

const TO_COME = Array.from({ length: 8 }, () => "off" as const);

/** A queue that does not move: who is in its way and why, then one square for each that waits. Without a name it is not known yet. */
export function Jam({ waiting, kind, name, why, opens }: { waiting: number; /** What it waits for. */ kind: Kind; name: string; /** "silent", "429, too fast" */ why: string; /** Who it is, where the page is not its own. */ opens?: Subject } | { waiting?: undefined; kind?: undefined; name?: undefined; why?: undefined; opens?: undefined }) {
  if (name === undefined) return <div data-piece="jam" className={css.jam} data-wait="" aria-hidden="true"><span><Hole w={156} /></span><Pips of={TO_COME} /></div>;
  const says = `${count(waiting)} waiting`;
  return (
    <div data-piece="jam" className={css.jam}>
      <span><PixelIcon kind={kind} bad />{opens ? <Go {...toOf(opens)}>{nameIn(name)}</Go> : <b>{nameIn(name)}</b>}<span title={why}>{why}</span><em>{says}</em></span>
      <Squares many={waiting} of={Array.from({ length: Math.min(waiting, 48) }, () => "stopped" as const)} says={`${says} for ${name}: ${why}`} />
    </div>
  );
}
