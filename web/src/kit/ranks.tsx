import { useRender } from "@base-ui/react/use-render";
import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Hole, lastTime, useArrival, useLastTime } from "./arrive.tsx";
import { nameIn } from "./ident.tsx";
import blocks from "./blocks.module.css";
import { blocksOf } from "./blocks.ts";
import css from "./ranks.module.css";
import { useBlockAside } from "./sheet.tsx";
import { Amount } from "./unit.tsx";

export interface RankHead {
  label: string;
  /** In px. A list never sizes a column from what is in it: rows come and go. */
  width: number;
  /** It leaves where there is no room for all: on a phone, in a rail. */
  roomy?: boolean;
}
export interface Ranked {
  id: string;
  name: ReactNode;
  /** Its part of the whole, from 0 to 1: its bar, against the longest of the list. */
  share: number;
  figures: readonly string[];
  /** The figure that is far from what it was, by its place. */
  bad?: number;
  /** All that are not in the list, together: "26 others". */
  isRest?: boolean;
}

function Opens({ link, children }: { link: ReactElement; children: ReactNode }) {
  return useRender({ render: link, props: { "data-press": "", children } });
}

/**
 * A list from the most to the least, each row with the bar of its share, the first in white. A press keeps only that one, another gives the others back. With `linkOf` each has a page of its own, and a press opens it.
 * `onMore`: the others can be read too, so their row is pressed for them.
 * `whole`: small lists side by side share one scale, all of it, and none of them has a first in white.
 * `heads`: the first is what the figures count. With `title` they are a row of the list, without it they stand in the header of its block. One alone is only said: the name of the block tells what is counted.
 * `menu`: what else can be done with it, right after its name, for the row under the pointer and the one that is on.
 */
export function Ranks({ label, title, heads, rows, on, onPress, linkOf, onMore, menu, under, whole, awaits = 7, empty = "None in this period" }: { /** Said, not drawn. */ label: string; /** The head of the names. */ title?: string; heads: readonly RankHead[]; /** Undefined while loading. */ rows: readonly Ranked[] | undefined; on?: string; onPress?: (id: string) => void; /** `<Go to="/page" />` */ linkOf?: (id: string) => ReactElement; onMore?: () => void; menu?: (id: string) => ReactNode; /** One line more, of what is not in the list: "Bots, not counted". */ under?: { name: string; figure?: string }; /** The bars say a part of the whole, and not of the longest. */ whole?: boolean; /** How many are to come, the first time. */ awaits?: number; /** What to say when there is none. */ empty?: string }) {
  const aside = useBlockAside();
  const list = useRef<HTMLDivElement>(null);
  const waiting = rows === undefined;
  const most = whole ? 1 : Math.max(0, ...(rows ?? []).map(({ share }) => share)) || 1;
  useArrival(list, { waiting });
  useLastTime(`ranks ${label}`, rows && Math.max(1, rows.length) + (under ? 1 : 0));
  const tracks = { "--all": ["minmax(0, 1fr)", ...heads.map(({ width }) => `${width}px`)].join(" "), "--least": ["minmax(0, 1fr)", ...heads.filter(({ roomy }) => !roomy).map(({ width }) => `${width}px`)].join(" ") } as CSSProperties;
  const names = heads.map((head, i) => <span key={head.label} data-roomy={head.roomy || undefined} style={title === undefined ? { width: head.width } : undefined}>{title !== undefined && i === 0 ? "" : head.label}</span>);
  // One stop for Tab, then the arrows or j and k, as in any list.
  const pressed = () => [...list.current!.querySelectorAll<HTMLElement>("[data-press]")];
  useEffect(() => {
    const all = pressed();
    const stop = all.find((one) => one === document.activeElement) ?? all.find((one) => one.ariaPressed === "true") ?? all[0];
    for (const one of all) one.tabIndex = one === stop ? 0 : -1;
  });
  const onKeyDown = (event: KeyboardEvent) => {
    const all = pressed();
    const at = all.indexOf(event.target as HTMLElement);
    const to = { ArrowDown: at + 1, j: at + 1, ArrowUp: at - 1, k: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (at < 0 || to === undefined || !all[to] || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    all[at]!.tabIndex = -1;
    all[to].tabIndex = 0;
    all[to].focus();
  };
  const pressOf = ({ id, name, isRest }: Ranked) => {
    if (linkOf && !isRest) return <Opens link={linkOf(id)}>{nameIn(name)}</Opens>;
    if (isRest ? onMore : onPress) return <button type="button" data-press="" aria-pressed={isRest ? undefined : id === on} aria-expanded={isRest ? false : undefined} onClick={() => (isRest ? onMore!() : onPress!(id))}>{nameIn(name)}</button>;
    return <span>{nameIn(name)}</span>;
  };
  return (
    <div ref={list} data-piece="ranks" className={css.ranks} data-alone={heads.length === 1 || undefined} role="table" aria-label={label} aria-busy={waiting || undefined} style={tracks} onKeyDown={onKeyDown}>
      {title === undefined ? aside && heads.length > 1 && createPortal(<span className={css.heads} aria-hidden="true">{names}</span>, aside) : <div className={css.head} aria-hidden="true"><span className={css.name}><span>{title}</span><i>{heads[0]?.label}</i></span>{names}</div>}
      <div className={css.said} role="row"><span role="columnheader">{title ?? "Name"}</span>{heads.map((head) => <span key={head.label} role="columnheader">{head.label}</span>)}</div>
      {waiting ? Array.from({ length: Math.max(1, Math.min(12, lastTime(`ranks ${label}`) ?? awaits)) }, (_, i) => (
        <div key={i} className={css.row} data-wait="" aria-hidden="true"><span className={css.name}><Hole w={`${52 - ((i * 17) % 23)}%`} /><i className={`${css.bar} ${blocks.blocks}`} style={blocksOf([])} /></span>{heads.map((head) => <span key={head.label} className={css.figure} data-roomy={head.roomy || undefined}><Hole w={36} /></span>)}</div>
      )) : rows.map((row, nth) => (
        <div key={row.id} className={css.row} role="row" data-comes="" data-on={row.id === on || undefined} data-rest={row.isRest || undefined} style={{ "--turn": Math.min(nth, 10) } as CSSProperties}>
          <span className={css.name} role="cell">
            {pressOf(row)}
            {menu && !row.isRest && <span className={css.menu}>{menu(row.id)}</span>}
            {!(row.isRest && !row.share) && <i className={`${css.bar} ${blocks.blocks}`} style={blocksOf(row.share > 0 ? [{ to: row.share / most, hue: row.isRest ? "var(--k-data-7)" : nth === 0 && !(whole && title === undefined) ? "var(--k-lit)" : "var(--k-blue)" }] : [])} aria-hidden="true" />}
          </span>
          {heads.map((head, i) => <span key={head.label} className={css.figure} role="cell" data-roomy={head.roomy || undefined} data-bad={row.bad === i || undefined}><Amount>{row.figures[i] ?? ""}</Amount></span>)}
        </div>
      ))}
      {rows?.length === 0 && <div className={css.row} data-quiet=""><span className={css.name}><span>{empty}</span></span></div>}
      {under && !waiting && <div className={css.row} role="row" data-rest="" data-quiet=""><span className={css.name} role="cell"><span>{under.name}</span></span>{heads.map((head, i) => <span key={head.label} className={css.figure} role="cell" data-roomy={head.roomy || undefined}>{i ? "\u2013" : under.figure}</span>)}</div>}
    </div>
  );
}
