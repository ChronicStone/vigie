import { useRender } from "@base-ui/react/use-render";
import { Fragment, use, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Awaited } from "./answer.ts";
import { Hole, lastTime, Light, useArrival, useLastTime } from "./arrive.tsx";
import { Button } from "./button.tsx";
import { nameIn } from "./ident.tsx";
import { Icon } from "./icon.tsx";
import { Hidden } from "./kit.tsx";
import { Menu } from "./menu.tsx";
import { type Kind, PixelIcon, PixelMore } from "./pixel.tsx";
import { Checkbox } from "./switch.tsx";
import css from "./thing.module.css";

/** soon: it ends soon, or something is missing. wrong: it does not work now. quiet: it is not in use. */
export type ThingTone = "soon" | "wrong" | "quiet";
/** One fact of a thing: what it is, for who hears it, and what is shown. What stands out in it is in a <b>. */
export type Lane = readonly [called: string, says: ReactNode];

export interface ThingProps {
  /** What it is, by its shape. */
  icon?: Kind;
  /** The sign of a company, in place of an icon. */
  sign?: ReactNode;
  /** The name of a person, in place of an icon: two letters. */
  who?: string;
  /** Said by its mark and by the line under its name. */
  tone?: ThingTone;
  /** Undefined while it waits. */
  name?: string;
  /** A <Tag> beside its name: "Did not work". What is under the name then keeps its own colour. */
  tag?: ReactNode;
  under?: ReactNode;
  /** Its facts, in the lanes of its list. */
  lanes?: readonly Lane[];
  /** At its end: a button, <Who>, a short fact. */
  end?: ReactNode;
  /** MenuItems, behind its `…`. */
  menu?: ReactNode;
  /** The whole row is pressed: what that does, or a link. */
  open?: ReactElement | (() => void);
  /** What a phone says in place of its lanes: under its name, or at its end. */
  phone?: { under?: ReactNode; end?: ReactNode };
  /** It waits for an answer: a blue ground. */
  asks?: boolean;
  /** What its block is there for: larger. */
  main?: boolean;
  /** One of few in a block of its own: a little larger. */
  large?: boolean;
}

/** A key, a person, a session, a channel: its mark, its name over what it is, its facts in lanes, and what is done with it. In a <Block>, alone or in <Things>. */
export function Thing({ icon, sign, who, tone, name, tag, under, lanes, end, menu, open, phone, asks, main, large }: ThingProps) {
  const waits = name === undefined;
  return (
    <div role="listitem" className={css.thing} data-tone={tone} data-asks={asks || undefined} data-tagged={tag ? "" : undefined} data-main={main || undefined} data-large={large || undefined} data-comes="" data-wait={waits ? "" : undefined} aria-hidden={waits || undefined}>
      <span className={css.mark} data-who={who !== undefined || undefined} aria-hidden="true">{who === undefined ? sign ?? (icon && <PixelIcon kind={icon} size={main ? 22.5 : 18} plain />) : initials(who)}</span>
      <span className={css.name}>
        {waits ? <><b><Hole w={120} /></b><small><Hole w={160} /></small></> : <>{tag ? <span className={css.tagged}><Pressed open={open} name={name} />{tag}</span> : <Pressed open={open} name={name} />}{under !== undefined && <small data-wide={phone?.under !== undefined || undefined}>{nameIn(under)}</small>}{phone?.under !== undefined && <small data-phone="">{nameIn(phone.under)}</small>}</>}
      </span>
      {lanes?.map(([called, says]) => <span key={called} className={css.lane}>{says ? <><Hidden>{`${called}: `}</Hidden>{typeof says === "string" ? <span className={css.words} title={says}>{says}</span> : says}</> : null}</span>)}
      <span className={css.end}>
        {phone?.end !== undefined && <span data-phone="">{phone.end}</span>}
        {end}
        {menu ? <Menu align="end" trigger={<button type="button" className={css.dots} aria-label={`More about ${name}`}><PixelMore /></button>}>{menu}</Menu> : open && !end && <span className={css.more} aria-hidden="true"><PixelMore /></span>}
      </span>
    </div>
  );
}

/** Its name, whose button or link lies under the whole row. */
function Pressed({ open, name }: { open: ThingProps["open"]; name: string }) {
  return useRender({ render: typeof open === "function" ? <button type="button" onClick={open} /> : (open ?? <b />), props: { className: open ? css.open : undefined, title: name, children: nameIn(name) } });
}

/** Under this many, a list is shown whole. */
const PAGE = 50;

/** Things of one kind, their facts one under the other. `lanes`: the room of the name, then of each fact, in px of a block at its full width; they keep these shares when it is narrower. */
export function Things<T>({ label, rows, rowId, lanes, height, icon, main, large, most = PAGE, thing }: { /** Beside other blocks of its height: how many are shown before "Show all". */ most?: number; label: string; /** Undefined while it waits: as many as the last time. */ rows: readonly T[] | undefined; rowId: (row: T) => string; lanes?: readonly number[]; /** Of a row, when it is not the usual one. */ height?: number; /** Each is what the block is there for: larger. */ main?: boolean; /** They are few: a little larger. */ large?: boolean; /** What stands in the marks while they wait. Left out, they are people. */ icon?: Kind; thing: (row: T) => ThingProps }) {
  const list = useRef<HTMLDivElement>(null);
  const [whole, setWhole] = useState(false);
  useArrival(list, { waiting: !rows });
  useLastTime(`rows ${label}`, rows && Math.min(rows.length, most + 1));
  const last = Math.max(1, lastTime(`rows ${label}`) ?? 3);
  const style = { "--lanes": lanes?.map((wide) => `minmax(0, ${wide}fr)`).join(" "), "--tall": height && `${height}px` } as CSSProperties;
  const waiting = { icon, main, large, end: main && <Hole w={74} as="control" />, who: icon ? undefined : "", lanes: lanes?.slice(1).map((_, i): Lane => [String(i), <Hole key={i} w="56%" />]) };
  return (
    <div ref={list} role="list" aria-label={label} aria-busy={!rows || undefined} className={css.things} style={style}>
      {!rows && <Light rank={1} />}
      {!rows && Array.from({ length: Math.min(last, most) }, (_, i) => <Thing key={i} {...waiting} />)}
      {!rows && last > most && <div className={css.all} aria-hidden="true"><Hole w={96} as="control" /></div>}
      {rows?.slice(0, whole ? undefined : most).map((row) => <Fragment key={rowId(row)}><Thing {...thing(row)} main={main} large={large} /></Fragment>)}
      {rows && !whole && rows.length > most && <div className={css.all}><Button kind="quiet" onClick={() => setWhole(true)}>{`Show all ${rows.length.toLocaleString("en-GB")}`}</Button></div>}
    </div>
  );
}

const initials = (name: string) => name.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase();

/** Whose page it is: their two letters, and at the foot of the block their name and what is under it. */
export function Portrait({ name, under }: { /** Undefined while it waits. */ name: string | undefined; under: ReactNode }) {
  return <div className={css.portrait}><i aria-hidden="true">{name && initials(name)}</i><b>{name === undefined ? <Hole w={184} /> : nameIn(name)}</b><span>{under}</span></div>;
}

/** Who has it, who is in it: a tile for each, and how many more. */
export function Who({ names, most = 5 }: { names: readonly string[]; most?: number }) {
  return <span className={css.who} role="img" aria-label={names.join(", ")}>{names.slice(0, most).map((name) => <i key={name} title={name}>{initials(name)}</i>)}{names.length > most && <span title={names.slice(most).join(", ")}>{`+${names.length - most}`}</span>}</span>;
}

/** At the foot of a block: who has it, or in words that nobody does. */
export function HeldBy({ names, children }: { names?: readonly string[] | null; children: ReactNode }) {
  return <div className={css.holders}>{names?.length ? <Who names={names} most={7} /> : children}</div>;
}

/** People as tiles, in a line of six: those who lack something stand out, and the last ones. `more`: how many are not shown, and the way to them. */
export function Tiles({ label, people, more }: { label: string; /** Undefined while it waits: as many as the last time. */ people: readonly { id: string; name: string; /** late: it is asked of them. */ lacks?: "late" | "still"; open: ReactElement }[] | undefined; more?: ReactElement }) {
  const all = people && people.length + (more ? 1 : 0);
  useLastTime(`tiles ${label}`, all);
  return (
    <div role="list" aria-label={label} aria-busy={!people || undefined} className={css.tiles}>
      {!people && Array.from({ length: lastTime(`tiles ${label}`) ?? 6 }, (_, i) => <i key={i} data-wait="" aria-hidden="true" />)}
      {people?.map(({ id, name, lacks, open }) => <span key={id} role="listitem"><Tile open={open} name={name} lacks={lacks}>{initials(name)}</Tile></span>)}
      {more && <span role="listitem"><Tile open={more} /></span>}
    </div>
  );
}
function Tile({ open, name, lacks, children }: { open: ReactElement; name?: string; lacks?: "late" | "still"; children?: string }) {
  return useRender({ render: open, props: { title: name, "aria-label": name, "data-lacks": lacks, ...(children && { children }) } as Record<string, unknown> });
}

const cells = (many: number, [wide, tall]: readonly [number, number], is: (nth: number) => boolean) => Array.from({ length: many }, (_, i) => (is(i) ? `M${i * (wide + 2)} 0h${wide}v${tall}h-${wide}z` : "")).join("");

/** How much of a life is spent, in cells. Its words stand beside it: "78 days left". `spent`: from 0 to 1. */
export function LifeCells({ spent, tone, of = 24 }: { spent: number; /** first: the one that ends before the others. */ tone?: "soon" | "wrong" | "first"; /** How many cells. */ of?: number }) {
  const lit = Math.min(of, Math.max(1, Math.round(spent * of)));
  return <svg className={css.life} data-tone={tone} width={of * 7 - 2} height={8} viewBox={`0 0 ${of * 7 - 2} 8`} aria-hidden="true"><path d={cells(of, [5, 8], (i) => i >= lit)} data-off="" /><path d={cells(of, [5, 8], (i) => i < lit)} /></svg>;
}

/** What ends, the first one first: its name, how much of its life is spent, and its day. In a quarter of the page, with room for five lines. */
export function Endings({ label, rows, more, none }: { label: string; /** Undefined while it waits: as many as the last time. */ rows: readonly { id: string; name: string; /** null: it has no end. */ spent: number | null; ends: string }[] | undefined; /** "5 more". */ more?: ReactNode; /** Said when there is none: "No agent". */ none: string }) {
  // The line under them counts too: how many more, or that there is none.
  useLastTime(`ends ${label}`, rows && rows.length + (more || rows.length === 0 ? 1 : 0));
  return (
    <ul aria-label={label} aria-busy={!rows || undefined} className={css.endings}>
      {!rows && Array.from({ length: lastTime(`ends ${label}`) ?? 3 }, (_, i) => <li key={i} aria-hidden="true"><Hole w="70%" /><Hole w={96} as="bar" /><Hole w={36} /></li>)}
      {rows?.map(({ id, name, spent, ends }, i) => <li key={id}><b title={name}>{name}</b>{spent === null ? <span /> : <LifeCells spent={spent} tone={i === 0 ? "first" : undefined} of={14} />}<span>{ends}</span></li>)}
      {rows?.length === 0 && !more && <li data-all="">{none}</li>}
      {more && <li data-all="">{more}</li>}
    </ul>
  );
}

/** What a role may do: a line for each family of rights, a cell for each right. */
export function RightCells({ families, small }: { families: readonly { name: string; has: readonly boolean[] }[]; /** In a third or a quarter of the page. */ small?: boolean }) {
  const size = [small ? 15 : 20, 10] as const;
  const most = Math.max(...families.map(({ has }) => has.length));
  return (
    <dl className={css.rights} data-small={small || undefined}>
      {families.map(({ name, has }) => {
        const held = has.filter(Boolean).length;
        return <div key={name} data-none={held === 0 || undefined}><dt>{name}</dt><dd title={`${held} of ${has.length}`}><Hidden>{`${held} of ${has.length}`}</Hidden><svg width={most * (size[0] + 2) - 2} height={10} aria-hidden="true"><path d={cells(has.length, size, (i) => !has[i])} data-off="" /><path d={cells(has.length, size, (i) => has[i]!)} /></svg></dd></div>;
      })}
    </dl>
  );
}

export interface RightLine {
  id: string;
  says: string;
  /** For each role that is shown, whether it has it. Undefined while it waits. */
  has: readonly boolean[] | undefined;
  /** It can be given to the first one here, and taken back. */
  onChange?: (on: boolean) => void;
}
/** The rights of one family in words, each with a tick where it is held. `roles`: two that are compared, whose names are then over their ticks. */
export function RightLines({ label, roles, rows, working }: { label: string; roles?: readonly string[]; rows: readonly RightLine[]; working?: boolean }) {
  return (
    <ul className={css.lines} aria-label={label} style={{ "--ticks": roles && `repeat(${roles.length}, var(--k-tick))` } as CSSProperties}>
      {roles && <li className={css.heads} aria-hidden="true"><span />{roles.map((name) => <span key={name} title={name}>{name}</span>)}</li>}
      {rows.map(({ id, says, has, onChange }) => (
        <li key={id} data-held={has?.[0] || undefined}>
          {onChange && has ? <Checkbox on={has[0] === true} disabled={working} onChange={onChange}>{says}</Checkbox> : <span>{says}</span>}
          {(has ?? [undefined]).slice(onChange ? 1 : 0).map((held, i) => <span key={i} className={css.tick}>{held === undefined ? <Hole w={14} as="figure" /> : held ? <Icon name="check" size={18} /> : <i />}{held !== undefined && <Hidden>{`${roles ? `${roles.at(onChange ? i + 1 : i)}: ` : ""}${held ? "Yes" : "No"}`}</Hidden>}</span>)}
        </li>
      ))}
    </ul>
  );
}

/** One thing that is set: its name, a fact beside it when there is one, and at the end the <Select> that changes it. */
export function Setting({ name, side, snug, tall, quiet, beside, children }: { /** In the column beside a wide block: they share its height, and the choice is narrower. */ beside?: boolean; /** As tall as the things beside its block. */ tall?: boolean; /** Its block is named after it, so its own name only says what the choice is of: "Kept for". */ quiet?: boolean; /** A Hole while it waits. */ name: ReactNode; side?: ReactNode; /** Many of them in one block. */ snug?: boolean; children: ReactNode }) {
  return <div className={css.setting} data-snug={snug || undefined} data-tall={tall || undefined} data-quiet={quiet || undefined} data-beside={beside || undefined}><span>{name}</span><small>{side}</small><span className={css.value}>{children}</span></div>;
}

/** What is chosen of all that its block shows, at its foot: one or two <Setting quiet>. `beside`: <Select>s, each under its label, without a line over them. */
export function AtFoot({ beside, children }: { beside?: boolean; children: ReactNode }) {
  return <div className={css.foot} data-beside={beside || undefined}>{children}</div>;
}

/** The whole of a block that holds nothing yet: its mark, one line, and the way to have some. */
export function NothingYet({ icon, action, children }: { icon: Kind; action?: ReactNode; children: string }) {
  // Until the answer is here, or when it does not come, nobody knows that there is nothing.
  const waits = use(Awaited).isPage !== undefined;
  return <div className={css.nothing}><span aria-hidden="true"><PixelIcon kind={icon} size={22.5} plain /></span><b>{waits ? <Hole w={152} /> : children}</b>{waits && action ? <Hole w={120} as="control" /> : action}</div>;
}
