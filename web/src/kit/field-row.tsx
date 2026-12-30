import { type CSSProperties, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { clock, count, day, size } from "@web/lib/say.ts";
import { Hole } from "./arrive.tsx";
import { Button, IconButton } from "./button.tsx";
import { breaking, breakingField, CodeLine } from "./code.tsx";
import css from "./field-row.module.css";
import { Icon } from "./icon.tsx";
import { Read } from "./ident.tsx";
import { methodInk, partsOfField } from "./names.ts";
import { Listed, type ListOf, type Written } from "./listed.tsx";
import { Passed, type PassedOf } from "./passed.tsx";
import { useOneStop } from "./stop.ts";

/** What can be done with one value. */
export interface FieldDeeds {
  /** Only what has it, or no longer only that. */
  onOnly: (name: string, value: string) => void;
  onWithout: (name: string, value: string) => void;
  onCopy: (value: string) => void;
  /** Opens the page of what it names. undefined: it has none. */
  pageOf: (name: string, value: string) => (() => void) | undefined;
  /** How a value is written, when the app says more of it than its text: `€84.50`, a list, what it was before. */
  written?: Readonly<Record<string, WrittenAs>>;
  /** When all this was: a date of the same day, in a list, says its time alone. */
  at?: number;
  /** What is shown has this value because it was pressed. */
  isOn: (name: string, value: string) => boolean;
}
export type WrittenAs = Written | { table: ListOf } | { steps: PassedOf } | { before: string; after: string };
export type RecordedValue = readonly [name: string, value: string, /** What it is on the others, where this one is not as usual. */ usually?: string];
export interface FieldGroup { name: string; of: readonly RecordedValue[]; /** What all of its names begin with, which its heading says already: `payment.` */ under?: string; /** What matters of it, on its one line when it is folded. `says`: how a value is written when its field does not say it. */ sum?: readonly { name: string; value: string; says?: string }[] }

/** How many letters the longest name has, and its longest part: the column of names is as wide as they need. */
const roomFor = (groups: readonly { under?: string; of: readonly (string | RecordedValue)[] }[]) => {
  const names = groups.flatMap(({ of, under = "" }) => of.map((one) => (typeof one === "string" ? one : one[0]).slice(under.length)));
  const most = (all: readonly string[]) => all.reduce((longest, { length }) => Math.max(longest, length), 0);
  return { "--letters": most(names), "--part": most(names.flatMap(partsOfField)) } as CSSProperties;
};
/** All that was recorded, in groups that fold. One stop for Tab, then the arrows or j and k: Enter keeps only what has the value. */
export function FieldRows({ groups, all = groups, folded, onFold, onCode, ...deeds }: { groups: readonly FieldGroup[]; /** With those that a search leaves out: the values do not move while one types. */ all?: readonly FieldGroup[]; /** The names of the groups that are shut. */ folded: ReadonlySet<string>; onFold: (name: string) => void; /** Copies how the fields of a group could be drawn, as code of the app. Undefined for a group that is not of one field. */ onCode?: (group: string) => (() => void) | undefined } & FieldDeeds) {
  const list = useRef<HTMLDivElement>(null);
  return (
    <div ref={list} data-piece="fields" className={css.fields} style={roomFor(all)} role="group" aria-label="Fields" {...useOneStop(list)}>
      {groups.map(({ name, of, under, sum }) => {
        const isOpen = !folded.has(name);
        const toCode = onCode?.(name);
        return (
          <section key={name} aria-label={name}>
            <Heading name={name} isOpen={isOpen} onPress={() => onFold(name)} act={isOpen && toCode && <span className={css.code}><Button kind="quiet" onClick={toCode}>Copy as code</Button></span>}>
              {sum?.map(({ name: field, value, says }) => <span key={field} data-sum={field}>{says ?? inLine(field, value, deeds.written)}</span>)}
            </Heading>
            {isOpen && <ul>{of.map(([field, value, usually]) => <FieldRow key={field} name={field} under={under} value={value} usually={usually} {...deeds} />)}</ul>}
          </section>
        );
      })}
    </div>
  );
}
/** In one line, only the method and how it went have a colour: a route, a release and a statement are words. */
function inLine(name: string, value: string, written: FieldDeeds["written"]): ReactNode {
  const isWord = !(written && Object.hasOwn(written, name)) && name !== "method" && (name === "reason" || SQL.test(name) || RELEASE.test(name) || NAME.test(value));
  return isWord ? <bdi dir="ltr">{value}</bdi> : drawnAs(name, value, written);
}
/** The heading of a group. Folded, its one line says what matters of it, in the column of the values. */
const Heading = ({ name, isOpen, onPress, act, children }: { name: string; isOpen: boolean; onPress?: () => void; act?: ReactNode; children?: ReactNode }) => (
  <div className={css.heading}>
    <button type="button" aria-expanded={isOpen} disabled={!onPress} onClick={onPress}><b>{name}</b>{!isOpen && <span>{children}</span>}<Icon name="arrowDown" size={9} /></button>{act}
  </div>
);
export const FieldRowsToCome = ({ groups }: { groups: readonly { name: string; isFolded?: boolean; of: readonly string[] }[] }) => (
  <div data-piece="fields" className={css.fields} style={roomFor(groups)} aria-busy="true">
    {groups.map(({ name, of, isFolded }) => <section key={name}><Heading name={name} isOpen={!isFolded}><Hole w={180} /></Heading>{!isFolded && <ul>{of.map((one, i) => <li key={one} className={css.row}><span className={css.name} data-field="">{breakingField(one)}</span><span className={css.value}><Hole w={64 + ((i * 37) % 90)} /></span></li>)}</ul>}</section>)}
  </div>
);

/** One field: its name, and right beside it the value. A press on the value keeps only what has it. What else can be done with it comes under the pointer or with the focus, over the end of the line, and under a finger once the line is pressed. */
function FieldRow({ name, under = "", value, usually, onOnly, onWithout, onCopy, pageOf, isOn, written, at }: { name: string; under?: string; value: string; usually?: string } & FieldDeeds) {
  const [isPointed, setPointed] = useState(false);
  const [isWhole, setWhole] = useState(false);
  const [isCut, setCut] = useState(false);
  const as = written && Object.hasOwn(written, name) ? written[name] : undefined;
  const list = as && "table" in as ? as.table : undefined;
  const passed = as && "steps" in as ? as.steps : undefined;
  const says = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { const shown = says.current!; if (value.length > SHORT) setCut(shown.scrollHeight > shown.clientHeight + 1); }, [value, as]);
  const open = isPointed ? pageOf(name, value) : undefined;
  return (
    <li className={css.row} data-piece="field" data-pointed={isPointed || undefined} data-list={list || passed ? "" : undefined}
      onPointerEnter={({ pointerType }) => pointerType === "mouse" && setPointed(true)} onPointerLeave={({ pointerType, currentTarget }) => pointerType === "mouse" && !currentTarget.contains(document.activeElement) && setPointed(false)}
      onFocus={() => setPointed(true)} onBlur={({ relatedTarget, currentTarget }: FocusEvent<HTMLLIElement>) => !currentTarget.contains(relatedTarget) && setPointed(false)}
      onClick={({ target, currentTarget }) => (target === currentTarget || (target as HTMLElement).className === css.name) && setPointed(true)}>
      <span className={css.name} data-field="" title={name}>{breakingField(name.slice(under.length))}</span>
      <span className={css.value}>
        <button ref={says} type="button" data-press="" data-whole={isWhole || undefined} aria-pressed={isOn(name, value)} onClick={() => onOnly(name, value)}>{drawnAs(name, value, written)}</button>
        {usually !== undefined && <small>usually {usually}</small>}
        {isCut && <button type="button" className={css.more} onClick={() => setWhole(!isWhole)}>{isWhole ? "Show less" : `Show all ${count(value.length)} characters`}</button>}
      </span>
      {list && <Listed label={name} list={list} draw={(field, text) => (WHEN.test(text) && at !== undefined && day(Date.parse(text)) === day(at) ? clock(Date.parse(text), "thousandth") : writtenAs(field, text))} />}
      {passed && !passed.isAbove && <div><Passed label={name} passed={passed} on={at} /></div>}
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
/** A value as it is read: how the app says it, and else by what it looks like. */
function drawnAs(name: string, value: string, written: FieldDeeds["written"]): ReactNode {
  const as = written && Object.hasOwn(written, name) ? written[name] : undefined;
  if (!as) return writtenAs(name, value);
  if ("table" in as) return count(as.table.of);
  if ("steps" in as) return count(as.steps.of);
  if ("before" in as) return <><del>{breaking(as.before)}</del> → {breaking(as.after)}</>;
  return <span data-wrong={as.bad && ""} data-good={as.good && ""}>{as.says === value ? writtenAs(name, value) : breaking(as.says)}</span>;
}
/** It has one line wherever it stands, and is not measured. */
const SHORT = 16;
const SQL = /(statement|sql|query)$/i;
const STATUS = /^(?:http\.)?(?:response\.)?status(?:_code|Code)?$/;
const THROWN = /^(?:error|exception)\.(?:name|type)$/;
const WHEN = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/;
/** An id, a code or a year is no amount, though it is made of figures. */
const NO_AMOUNT = /(?:id|code|status|port|pid|year|version|number|phone|zip|key|began|at)$/i;
/** A method, a route, a file and what ran in it, an address, and a release that says so itself. */
const NAME = /^(?:[A-Z]{3,7} )?\/[\w:./*-]*(?: \w+)?$|^https?:\/\/\S+$|^v?\d+\.\d+\.\d+(?:[-+]\S+)?$/;
/** The release of the app, and not that of a browser, `162.0`, which stays white. */
const RELEASE = /^(?:(?:service|app|deployment)\.)?(?:version|release)$/;
/** A statement, a payload and what is read at a glance keep their inks, a method, a route, an address, an answer, a release, and so does what went wrong. Any other value is white. */
function writtenAs(name: string, value: string): ReactNode {
  if (SQL.test(name) && /\s/.test(value)) return <Read as="sql" wraps>{value}</Read>;
  if (THROWN.test(name)) return <span data-wrong="">{breaking(value)}</span>;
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
