import { useMemo, useState } from "react";
import type { EventStory } from "@server/api/events.ts";
import * as say from "@web/lib/say.ts";
import { Block, columnsOf, Field, Line, Lines, Recorded, Table, Tag, type Columns } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { PairsToCome, RecordedPairs } from "../shell/recorded-fields.tsx";
import css from "./story.module.css";
import { oneOf } from "./words.ts";

type One = EventStory["groups"][number]["fields"][number];
export type Group = { name: string; fields: One[] };
/** What the next wait must know of them: each group with how many are in it, then the names of the first one. */
export type GroupsPlan = { groups: number; names: string[] };
export const groupsPlan = (groups: readonly Group[]): GroupsPlan => ({ groups: groups.length, names: groups[0]?.fields.filter((one) => !linesIn(one)).map(({ field }) => within(field, groups[0]!.name)) ?? [] });

/** The groups its app gave them, those of what is unusual first. One field alone, `ip`, is no group: it stands with those of the event itself. */
export function groupsOf({ odd, groups }: Pick<EventStory, "odd" | "groups">): Group[] {
  const [first] = odd.map(({ field }) => (field.includes(".") ? field.slice(0, field.indexOf(".")) : ""));
  // Its kind is the name of the page.
  const held = groups.map(({ name, fields }) => ({ name, fields: fields.filter(({ field }) => field !== "operation") })).filter(({ fields }) => fields.length);
  const alone = held.filter(({ name, fields }) => name === "" || (fields.length === 1 && !fields[0]!.field.includes(".")));
  const own = { name: "", fields: alone.flatMap(({ fields }) => fields) };
  return [...(own.fields.length ? [own] : []), ...held.filter((one) => !alone.includes(one))].toSorted((a, b) => Number(b.name === first) - Number(a.name === first));
}
const within = (field: string, group: string) => (group && field.startsWith(`${group}.`) ? field.slice(group.length + 1) : field);

/** All it holds, a group at a time. Pressed, a field keeps only the events that have it. On a phone there is one list of them all. */
export function Fields({ kind, dropped, groups, plan, onOnly }: { kind?: string; dropped: number; groups: readonly Group[] | undefined; plan: GroupsPlan; onOnly: (field: string, value: string) => void }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const phone = useNarrow();
  const wanted = text.trim().toLowerCase();
  const matching = useMemo(() => (wanted ? groups?.map(({ name, fields }) => ({ name, fields: fields.filter((one) => one.field.toLowerCase().includes(wanted) || one.text.toLowerCase().includes(wanted)) })).filter(({ fields }) => fields.length) : groups), [groups, wanted]);
  const shown = matching?.find(({ name }) => name === open) ?? matching?.[0];
  const all = groups?.reduce((sum, { fields }) => sum + fields.length, 0) ?? 0;
  const find = <Field label="Find a field" hideLabel icon="search" placeholder="Find" value={text} onValueChange={(next: string) => setText(next)} />;
  return (
    <Block kind="steps" title="Fields" meta={groups && say.count(all)} tag={dropped > 0 && <Tag tone="quiet">{`${say.count(dropped)} dropped`}</Tag>} actions={find}>
      <div className={css.fields}>
        {!phone && (matching ? <Lines label="Groups">{matching.map(({ name, fields }, nth) => <Line key={name} nth={nth} name={name || oneOf(kind ?? "")} figure={say.count(fields.length)} isOn={name === shown?.name} onPress={() => setOpen(name)} />)}</Lines> : <Lines label="Groups" waiting={plan.groups} />)}
        <div>
          {!matching ? <PairsToCome names={plan.names} /> : !shown ? <Block title={`No field has "${text.trim()}"`} /> : phone ? matching.map((one) => <Held key={one.name} fields={one.fields} group="" onOnly={onOnly} />) : <Held key={shown.name} fields={shown.fields} group={shown.name} onOnly={onOnly} />}
        </div>
      </div>
    </Block>
  );
}

const LONG = 400;
function Held({ fields, group, onOnly }: { fields: readonly One[]; group: string; onOnly: (field: string, value: string) => void }) {
  const plain = fields.filter((one) => !linesIn(one));
  return (
    <>
      {plain.length > 0 && <RecordedPairs of={plain.map(({ field, text, whole }) => [field, text.length > LONG ? `${text.slice(0, LONG)}…` : text, { short: within(field, group), after: whole !== null && whole > text.length ? <Tag tone="quiet">{`cut, ${say.count(whole)}`}</Tag> : undefined }])} onField={(name) => { const one = plain.find(({ field }) => field === name)!; onOnly(name, one.is === "null" ? "null" : one.text); }} />}
      {fields.flatMap((one) => { const rows = linesIn(one); return rows ? [<Several key={one.field} name={within(one.field, group)} rows={rows} />] : []; })}
    </>
  );
}

type Said = Record<string, unknown>;
/** `[{ sku, quantity }]`: a list of things alike reads down a table. */
function linesIn({ is, text }: One): Said[] | null {
  if (is === "null" || !text.startsWith("[{")) return null;
  try {
    const rows = JSON.parse(text) as unknown;
    return Array.isArray(rows) && rows.length > 0 && rows.every((row) => typeof row === "object" && row !== null && !Array.isArray(row)) ? (rows as Said[]) : null;
  } catch {
    return null;
  }
}
const of = columnsOf<Said & { nth: number }>();
const written = (value: unknown) => (value === undefined ? "" : typeof value === "object" && value !== null ? JSON.stringify(value) : String(value));
function Several({ name, rows }: { name: string; rows: readonly Said[] }) {
  const [heads, all] = useMemo(() => [[...new Set(rows.slice(0, MANY).flatMap((row) => Object.keys(row)))].slice(0, 8), rows.map((row, nth) => ({ ...row, nth }))], [rows]);
  const columns: Columns<Said & { nth: number }> = useMemo(() => heads.map((head, i) => {
    const isNumber = rows.every((row) => row[head] === undefined || typeof row[head] === "number");
    return of.accessor((row) => row[head], { id: head, header: head, enableSorting: false, meta: { width: isNumber ? "96px" : "minmax(120px, 1fr)", align: isNumber ? "end" : undefined, phone: i < 3 ? (isNumber ? "72px" : "minmax(0, 1fr)") : false }, cell: (cell) => <Recorded name={head}>{written(cell.getValue())}</Recorded> });
  }), [heads, rows]);
  return <div className={css.several}><h3><Recorded name="">{name}</Recorded> <small>{say.count(rows.length)}</small></h3><Table label={name} fit most={MANY} columns={columns} rows={all} rowId={({ nth }) => String(nth)} empty="None" /></div>;
}
const MANY = 50;
