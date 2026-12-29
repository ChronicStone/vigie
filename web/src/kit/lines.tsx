import { isValidElement, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { Go } from "../lib/go.tsx";
import type { Reading } from "../lib/say.ts";
import { type Address, type Subject, toOf } from "../lib/subject.ts";
import { Hole, keepTime, lastTime, useArrival } from "./arrive.tsx";
import { GroupBand, type GroupHead } from "./group.tsx";
import { nameIn } from "./ident.tsx";
import css from "./lines.module.css";
import { useOneStop } from "./stop.ts";
import { withUnit } from "./unit.tsx";

/** A short list to read or to press, in a block, a card or a rail: twenty at most, beyond that it is a Table. One stop for Tab, then the arrows or j and k. `waiting`: as many as last time, or as many as are known to come. */
export function Lines({ label, headed, across, snug, drawn, waiting = false, children }: { label: string; /** Lines a little closer: beside others that must stay in sight. */ snug?: boolean; /** Each has a Meter under it, and waits with its room. */ drawn?: boolean; /** Two or three facts side by side with a line between them, where there is room. */ across?: boolean; /** One group of several: its label stands over it, stays in sight while its lines pass, and folds them. */ headed?: GroupHead; waiting?: boolean | number; children?: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const [isOpen, setOpen] = useState(!headed?.isFolded);
  useArrival(list, { waiting: waiting !== false });
  const known = `lines ${label}`;
  // For each line, whether it has a note, 1: where the list is narrow the note is a line of its own. No figure, 2. Its name took two lines, 4.
  useEffect(() => { if (waiting === false && list.current) keepTime(known, [...list.current.children].map((line) => (line.querySelector("[data-note]") ? 1 : 0) + (line.querySelector("[data-figure]") ? 0 : 2) + ((line.querySelector<HTMLElement>("[data-whole] > [data-line]")?.offsetHeight ?? 0) > 30 ? 4 : 0))); });
  const last = lastTime<number[] | number>(known);
  const noted = Array.isArray(last) ? last : Array.from({ length: last ?? 4 }, () => 0);
  const many = typeof waiting === "number" ? waiting : Math.max(1, Math.min(20, noted.length));
  const keys = useOneStop(list);
  return (
    <>
    {headed && <h3 className={css.headed}><GroupBand {...headed} name={label} isOpen={isOpen} onPress={() => setOpen(!isOpen)} /></h3>}
    {isOpen && <ul ref={list} data-piece="lines" className={css.lines} data-across={across || undefined} data-snug={snug || undefined} aria-label={label} aria-busy={waiting !== false || undefined} {...keys}>
      {waiting !== false ? Array.from({ length: many }, (_, i) => <li key={i} data-wait="" aria-hidden="true"><div className={css.line} data-two={Boolean(noted[i]! & 4) || undefined}><span className={css.name}><Hole w={96 + ((i * 47) % 83)} /></span>{Boolean(noted[i]! & 1) && <span className={css.note}><Hole w={64 + ((i * 29) % 41)} /></span>}{!(noted[i]! & 2) && <span className={css.figure}><Hole w={44} /></span>}</div>{drawn && <div className={css.under}><Hole w="100%" as="bar" /></div>}</li>) : children}
    </ul>}
    </>
  );
}

/** One thing said in several lines, in a list: its link, marked `data-press`, lies under all of it. What is pressed in it besides stands over that link. `waiting`: nothing to press yet. */
export const Case = ({ waiting, children }: { waiting?: boolean; children: ReactNode }) => <li className={css.case} data-wait={waiting ? "" : undefined} aria-hidden={waiting || undefined}>{children}</li>;

/** Words among other pieces of a line give way at their end. */
const cut = (shown: ReactNode) => (typeof shown === "string" ? <span className={css.said} title={shown}>{shown}</span> : shown);
/** What a narrow list says of one thing, in a cell or in a `Case`: its name and a figure, over a drawing and a few words, on either side. `bad`: the words are in the red. */
export const TwoLines = ({ name, figure, under, aside, bad }: { name: ReactNode; figure?: ReactNode; under: ReactNode; aside?: ReactNode; bad?: boolean }) => (
  <span className={css.two} data-bad={bad || undefined}><span>{cut(name)}{figure && <b>{figure}</b>}</span><span>{cut(under)}{aside}</span></span>
);

/** One thing of a narrow list over a drawing as wide as the list, `<Bars>`: its name, what is said of it, how many, and the figure they are compared by. */
export const OneLine = ({ name, note, bad, count, figure, children }: { name: ReactNode; note?: ReactNode; /** What is said of it is wrong now. */ bad?: boolean; count?: ReactNode; figure?: ReactNode; children: ReactNode }) => (
  <span className={css.drawn} data-bad={bad || undefined}><span><span>{name}</span>{note && <small>{note}</small>}<i>{count}</i><b>{figure}</b></span>{children}</span>
);

export type LineProps = {
  name: ReactNode;
  /** After it, quiet. Where the line is narrow it goes under the name. */
  note?: ReactNode;
  /** A Tag, a Meter, a word: what tells it from the others. */
  state?: ReactNode;
  /** How much, always on the last edge. Or one word that says what it holds, a `<Read>`. */
  figure?: string | Reading | ReactElement;
  bad?: boolean;
  /** Its name is what happened, in words: it goes on a second line rather than being cut. */
  whole?: boolean;
  /** It is the one shown beside. */
  isOn?: boolean;
  /** It can be taken in the hand, to be put elsewhere: told when it is pressed. `isHeld`: it is in the hand now. */
  onHold?: (event: PointerEvent<HTMLElement>) => void;
  isHeld?: boolean;
  /** All there is to say of it, under it. */
  under?: ReactNode;
  /** The line in the page: to bring it into view, or to know that it is. */
  place?: Ref<HTMLLIElement>;
  /** What a test finds it by. */
  id?: string;
  /** Where it stands among the first ones that arrive. */
  nth?: number;
} & ({ /** Its page, or an address out of Vigie: "https://…". */ to: Subject | Address | string; onPress?: undefined; control?: undefined } | { onPress: () => void; to?: undefined; control?: undefined } | { /** The one thing that is changed there: a Switch, a Select, a button. */ control?: ReactNode; to?: undefined; onPress?: undefined });

/** One of them: what it is, what tells it apart, how much. The whole line is pressed, or its control, never both. */
export function Line({ name, note, state, figure, bad, whole, isOn, onHold, isHeld, under, place, id, nth = 0, to, onPress, control }: LineProps) {
  const read = typeof figure === "string" || isValidElement(figure) ? { value: figure, unit: undefined } : (figure as Reading | undefined);
  const inside = (
    <>
      <span className={css.name} data-line="">{typeof name === "string" ? <span>{nameIn(name)}</span> : name}</span>
      {note !== undefined && note !== "" && <span className={css.note} data-note="">{nameIn(note)}</span>}
      {state !== undefined && state !== null && <span className={css.state}>{nameIn(state)}</span>}
      {read && <span className={css.figure} data-figure="">{withUnit(read.value, read.unit)}</span>}
      {control !== undefined && <span className={css.control}>{control}</span>}
    </>
  );
  const common = { className: css.line, "data-bad": bad || undefined, "data-whole": whole || undefined, "data-on": isOn || undefined, "data-held": isHeld || undefined, "data-takes": onHold && "", onPointerDown: onHold };
  const address = typeof to === "object" && ("is" in to ? toOf(to) : to);
  return (
    <li ref={place} data-comes="" data-line-of={id} style={{ "--turn": Math.min(nth, 10) } as CSSProperties}>
      {typeof to === "string" ? <a {...common} href={to} target="_blank" rel="noreferrer" data-press="">{inside}</a>
        : address ? <Go {...common} to={address.to} search={address.search} data-press="" aria-current={isOn || undefined}>{inside}</Go>
        : onPress ? <button {...common} type="button" data-press="" aria-pressed={isOn} onClick={onPress}>{inside}</button>
        : <div {...common}>{inside}</div>}
      {under && <div className={css.under}>{under}</div>}
    </li>
  );
}
