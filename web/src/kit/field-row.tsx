import { type CSSProperties, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { clock, count, day, size } from "@web/lib/say.ts";
import { Hole } from "./arrive.tsx";
import { IconButton } from "./button.tsx";
import { breaking, breakingField, CodeLine } from "./code.tsx";
import css from "./field-row.module.css";
import { GroupBand } from "./group.tsx";
import { Read } from "./ident.tsx";
import { methodInk, partsOfField } from "./names.ts";
import { useOneStop } from "./stop.ts";

/** What can be done with one value. */
export interface FieldDeeds {
  /** Only what has it, or no longer only that. */
  onOnly: (name: string, value: string) => void;
  onWithout: (name: string, value: string) => void;
  onCopy: (value: string) => void;
  /** Opens the page of what it names. undefined: it has none. */
  pageOf: (name: string, value: string) => (() => void) | undefined;
  /** What is shown has this value because it was pressed. */
  isOn: (name: string, value: string) => boolean;
}
export type RecordedValue = readonly [name: string, value: string, /** What it is on the others, where this one is not as usual. */ usually?: string];
export interface FieldGroup { name: string; of: readonly RecordedValue[]; /** Its fields say how it ran, not what it did: folded when there are many. */ isTechnical?: boolean }

/** How many letters the longest name has, and its longest part: the column of names is as wide as they need. */
const roomFor = (groups: readonly { of: readonly (string | RecordedValue)[] }[]) => {
  const names = groups.flatMap(({ of }) => of.map((one) => (typeof one === "string" ? one : one[0])));
  const most = (all: readonly string[]) => all.reduce((longest, { length }) => Math.max(longest, length), 0);
  return { "--letters": most(names), "--part": most(names.flatMap(partsOfField)) } as CSSProperties;
};
/** All that was recorded, in groups that fold. One stop for Tab, then the arrows or j and k: Enter keeps only what has the value. */
export function FieldRows({ groups, all = groups, folded, onFold, ...deeds }: { groups: readonly FieldGroup[]; /** With those that a search leaves out: the values do not move while one types. */ all?: readonly FieldGroup[]; /** The names of the groups that are shut. */ folded: ReadonlySet<string>; onFold: (name: string) => void } & FieldDeeds) {
  const list = useRef<HTMLDivElement>(null);
  return (
    <div ref={list} data-piece="fields" className={css.fields} style={roomFor(all)} role="group" aria-label="Fields" {...useOneStop(list)}>
      {groups.map(({ name, of }) => {
        const isOpen = !folded.has(name);
        return (
          <section key={name} aria-label={name}>
            <GroupBand name={name} isOpen={isOpen} count={isOpen ? undefined : of.length} note={isOpen ? undefined : of.slice(0, 3).map(([field]) => field.split(".").at(-1)!).join(", ")} onPress={() => onFold(name)} />
            {isOpen && <ul>{of.map(([field, value, usually]) => <FieldRow key={field} name={field} value={value} usually={usually} {...deeds} />)}</ul>}
          </section>
        );
      })}
    </div>
  );
}
export const FieldRowsToCome = ({ groups }: { groups: readonly { name: string; of: readonly string[] }[] }) => (
  <div data-piece="fields" className={css.fields} style={roomFor(groups)} aria-busy="true">
    {groups.map(({ name, of }) => <section key={name}><GroupBand name={name} isOpen onPress={() => {}} /><ul>{of.map((one, i) => <li key={one} className={css.row}><span className={css.name} data-field="">{breakingField(one)}</span><span className={css.value}><Hole w={64 + ((i * 37) % 90)} /></span></li>)}</ul></section>)}
  </div>
);

/** One field: its name, and right beside it the value. A press on the value keeps only what has it. What else can be done with it comes under the pointer or with the focus, over the end of the line, and under a finger once the line is pressed. */
function FieldRow({ name, value, usually, onOnly, onWithout, onCopy, pageOf, isOn }: { name: string; value: string; usually?: string } & FieldDeeds) {
  const [isPointed, setPointed] = useState(false);
  const [isWhole, setWhole] = useState(false);
  const [isCut, setCut] = useState(false);
  const says = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { const shown = says.current!; if (value.length > SHORT) setCut(shown.scrollHeight > shown.clientHeight + 1); }, [value]);
  const open = isPointed ? pageOf(name, value) : undefined;
  return (
    <li className={css.row} data-piece="field" data-pointed={isPointed || undefined}
      onPointerEnter={({ pointerType }) => pointerType === "mouse" && setPointed(true)} onPointerLeave={({ pointerType, currentTarget }) => pointerType === "mouse" && !currentTarget.contains(document.activeElement) && setPointed(false)}
      onFocus={() => setPointed(true)} onBlur={({ relatedTarget, currentTarget }: FocusEvent<HTMLLIElement>) => !currentTarget.contains(relatedTarget) && setPointed(false)}
      onClick={({ target, currentTarget }) => (target === currentTarget || (target as HTMLElement).className === css.name) && setPointed(true)}>
      <span className={css.name} data-field="" title={name}>{breakingField(name)}</span>
      <span className={css.value}>
        <button ref={says} type="button" data-press="" data-whole={isWhole || undefined} aria-pressed={isOn(name, value)} onClick={() => onOnly(name, value)}>{writtenAs(name, value)}</button>
        {usually !== undefined && <small>usually {usually}</small>}
        {isCut && <button type="button" className={css.more} onClick={() => setWhole(!isWhole)}>{isWhole ? "Show less" : `Show all ${count(value.length)} characters`}</button>}
      </span>
      {isPointed && (
        <span className={css.deeds}>
          <button type="button" onClick={() => onWithout(name, value)}>Without</button>
          {open && <button type="button" onClick={open}>Open</button>}
          <IconButton kind="quiet" icon="copy" label="Copy" onClick={() => onCopy(value)} />
        </span>
      )}
    </li>
  );
}
/** It has one line wherever it stands, and is not measured. */
const SHORT = 16;
const SQL = /(statement|sql|query)$/i;
const STATUS = /^(?:http\.)?(?:response\.)?status(?:_code|Code)?$/;
const WHEN = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/;
/** An id, a code or a year is no amount, though it is made of figures. */
const NO_AMOUNT = /(?:id|code|status|port|pid|year|version|number|phone|zip|key|began|at)$/i;
/** A method, a route, an address, and a release that says so itself. */
const NAME = /^(?:[A-Z]{3,7} )?\/[\w:./*-]*$|^https?:\/\/\S+$|^v?\d+\.\d+\.\d+(?:[-+]\S+)?$/;
/** The release of the app, and not that of a browser, `162.0`, which stays white. */
const RELEASE = /^(?:(?:service|app|deployment)\.)?(?:version|release)$/;
/** A statement, a payload and what is read at a glance keep their inks, a method, a route, an address, an answer, a release, and so does what went wrong. Any other value is white. */
function writtenAs(name: string, value: string): ReactNode {
  if (SQL.test(name) && /\s/.test(value)) return <Read as="sql" wraps>{value}</Read>;
  if (/^(?:error|exception)\.(?:name|type)$/.test(name)) return <span data-wrong="">{breaking(value)}</span>;
  if (STATUS.test(name)) return <Read as="status">{value}</Read>;
  if (name === "reason") return <span data-reason="">{breaking(value)}</span>;
  if (/^[[{]/.test(value)) return <CodeLine lang="json">{value}</CodeLine>;
  if (NAME.test(value) || methodInk(value)) return <Read wraps>{value}</Read>;
  if (RELEASE.test(name)) return <Read as="release" wraps>{value}</Read>;
  if (WHEN.test(value)) return `${day(Date.parse(value))} ${clock(Date.parse(value), "thousandth")}`;
  if (/^\d+$/.test(value) && /(?:\.size|bytes)$/i.test(name)) return size(Number(value));
  if (/^\d{4,7}$/.test(value) && !NO_AMOUNT.test(name)) return count(Number(value));
  return breaking(value);
}
