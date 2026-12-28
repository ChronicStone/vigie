import { useState } from "react";
import type { StatusComponent, StatusDesk } from "@server/api/status.ts";
import { Block, Button, Empty, Field, FormDialog, Hole, IconButton, Menu, MenuItem, Order, Select } from "../kit/index.ts";
import { Days, DaysScale, How } from "./page.tsx";
import css from "./status.module.css";
import { newId } from "@web/lib/id.ts";
import { times } from "@web/lib/say.ts";

/** Nothing checks it: only what people write says how it is. */
const NOTHING = "part:";
const fresh = () => NOTHING + newId().slice(0, 8);

/** What the page is made of, each part tied to what says it is wrong. A change is saved as it is made. */
export function Parts({ desk, parts, save, waiting = 0 }: { desk: StatusDesk; parts: StatusComponent[]; save: (parts: StatusComponent[]) => void; waiting?: undefined } | { desk?: undefined; parts?: undefined; save?: undefined; /** How many are to come. */ waiting: number }) {
  const [grouped, setGrouped] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const heads = <div className={css.heads} aria-hidden="true"><span>Name</span><span>Late when it fires</span><span>{desk ? times(desk.model.daysShown, "day") : <Hole w={48} />}</span><span>Now</span></div>;
  if (!desk) return <Block kind="service" title="Parts" actions={<Button disabled>Add a part</Button>}>{heads}<Order label="Parts" items={Array.from({ length: waiting }, (_, i) => i)} idOf={String} nameOf={String} onOrder={() => {}}>{(i) => <div className={css.row}><Hole w={96 - ((i * 29) % 40)} /><Hole w="100%" as="control" /><Hole w="100%" as="bar" /><Hole w={56} /></div>}</Order></Block>;
  const { model, sources, may, code } = desk;
  const from = model.components[0]?.days[0]?.at;
  const states = new Map(model.components.map((one) => [one.key, one]));
  const change = (key: string, next: Partial<StatusComponent>) => save(parts.map((one) => (one.key === key ? { ...one, ...next } : one)));
  const taken = new Set(parts.map(({ key }) => key));
  const add = () => {
    const key = fresh();
    setAdded(key);
    save([...parts, { key, name: "New part" }]);
  };
  const row = (one: StatusComponent) => {
    const now = states.get(one.key);
    const source = sources.find(({ key }) => key === one.key);
    const byHand = one.key.startsWith(NOTHING);
    return (
      <div className={css.row}>
        <span className={css.name}><Name key={one.name} value={one.name} isNew={one.key === added} disabled={!may.set} onSave={(name) => change(one.key, { name })} /></span>
        {may.set ? (
          <Select
            label={`What says ${one.name} is wrong`}
            hideLabel
            // What said it was deleted since: that is said, until something else is picked.
            options={[...(byHand || source ? [] : [{ value: one.key, label: "Deleted" }]), { value: byHand ? one.key : NOTHING, label: "By hand" }, ...sources.filter(({ key }) => key === one.key || !taken.has(key)).map(({ key, kind, name }) => ({ value: key, label: name, icon: kind === "monitor" ? ("open" as const) : ("bell" as const) }))]}
            value={one.key}
            onChange={(key) => change(one.key, { key: key === NOTHING ? fresh() : key })}
          />
        ) : <span data-none={source ? undefined : ""}>{source?.name ?? (byHand ? "By hand" : "Deleted")}</span>}
        {now ? <Days part={now} now={desk.now} /> : <span />}
        <How part={now ?? { trouble: null, checked: false }} />
        {may.set && <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label={`More about ${one.name}`} />}><MenuItem onSelect={() => setGrouped(one.key)}>{one.group ? "Change its group" : "Put it in a group"}</MenuItem><MenuItem onSelect={() => save(parts.filter(({ key }) => key !== one.key))}>Remove it</MenuItem></Menu>}
      </div>
    );
  };
  return (
    <Block kind="service" title="Parts" meta={code ? `${parts.length}, set in ${code.file}` : parts.length} actions={may.set && parts.length < 50 && <Button onClick={add}>Add a part</Button>}>
      {!parts.length ? <Empty>Customers see an empty page</Empty> : <>{heads}<Order label="Parts" items={parts} idOf={({ key }) => key} nameOf={({ name }) => name} onOrder={may.set ? save : undefined}>{row}</Order>{from !== undefined && <div className={css.heads} data-foot=""><span /><span /><DaysScale from={from} /></div>}</>}
      {grouped && <Group part={parts.find(({ key }) => key === grouped)} onSave={(group) => { change(grouped, { group }); setGrouped(null); }} onClose={() => setGrouped(null)} />}
    </Block>
  );
}

/** Saved when it is left, or with Enter. */
function Name({ value, isNew, disabled, onSave }: { value: string; isNew: boolean; disabled: boolean; onSave: (name: string) => void }) {
  const [text, setText] = useState(value);
  const save = () => (text.trim() && text.trim() !== value ? onSave(text.trim()) : setText(value));
  return <Field label="Name customers read" hideLabel value={text} maxLength={60} disabled={disabled} autoFocus={isNew} onFocus={(event) => isNew && event.currentTarget.select()} onValueChange={(next: string) => setText(next)} onBlur={save} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />;
}

function Group({ part, onSave, onClose }: { part?: StatusComponent; onSave: (group: string | undefined) => void; onClose: () => void }) {
  const [name, setName] = useState(part?.group ?? "");
  return (
    <FormDialog kind="service" title={part?.name ?? "Group"} onSave={() => onSave(name.trim() || undefined)} onClose={onClose}>
      <Field label="Group" value={name} maxLength={40} onValueChange={(next: string) => setName(next)} />
    </FormDialog>
  );
}
