import { useState } from "react";
import type { StatusComponent, StatusDesk } from "@server/api/status.ts";
import { newId } from "@web/lib/id.ts";
import { times } from "@web/lib/say.ts";
import { Block, Button, Field, FormDialog, Hole, IconButton, Menu, MenuItem, MenuLine, Order, PixelIcon, Select } from "../kit/index.ts";
import { Days, DaysScale, How } from "./page.tsx";
import css from "./status.module.css";

/** Nothing checks it: only what people write says how it is. */
const NOTHING = "part:";
const fresh = () => NOTHING + newId().slice(0, 8);
const byHand = (key: string) => key.startsWith(NOTHING);
/** The desk shows a month, whatever customers see: a day is a cell of the same size on every one. */
const SHOWN = 30;
const MOST = 50;

const Heads = ({ now = true }: { now?: boolean }) => <div className={css.heads} aria-hidden="true"><span>Name</span><span>Late when it fires</span><span>{times(SHOWN, "day")}</span><span>{now && "Now"}</span></div>;
/** What says that it is wrong: an alert or a check by its name. */
const Source = ({ name, bad }: { name?: string; bad?: boolean }) => (name ? <span className={css.source}><PixelIcon kind="bell" bad={bad} head /><span>{name}</span></span> : <span className={css.source}>By hand</span>);

/** What the page is made of, each part tied to what says it is wrong. It is read here, and changed in a dialog. */
export function Parts({ desk, parts, save, waiting = 0 }: { desk: StatusDesk; parts: StatusComponent[]; save: (parts: StatusComponent[]) => void; waiting?: undefined } | { desk?: undefined; parts?: undefined; save?: undefined; /** How many are to come. */ waiting: number }) {
  const [asks, setAsks] = useState<StatusComponent | "new" | null>(null);
  if (!desk) return (
    <Block kind="service" title="Parts" actions={<Button disabled>Add a part</Button>}>
      <Heads />
      <Order quiet label="Parts" items={Array.from({ length: waiting }, (_, i) => i)} idOf={String} nameOf={String}>{(i) => <div className={css.row}><b><Hole w={96 - ((i * 29) % 40)} /></b><span className={css.source}><span><Hole w={136 - ((i * 37) % 50)} /></span></span><Days waiting={SHOWN} /><span><Hole w={64} /></span><IconButton kind="quiet" icon="more" label="More" disabled /></div>}</Order>
      <div className={css.heads} data-foot=""><DaysScale /></div>
    </Block>
  );
  const { model, offered, sources, may, code } = desk;
  const states = new Map(model.components.map((one) => [one.key, one]));
  const taken = new Set(parts.map(({ key }) => key));
  const move = (at: number, to: number) => { const next = parts.toSpliced(at, 1); next.splice(to, 0, parts[at]!); save(next); };
  const from = [...model.components, ...offered][0]?.days.at(-SHOWN)?.at;
  const add = may.set && parts.length < MOST && <Button onClick={() => setAsks("new")}>Add a part</Button>;
  return (
    <Block kind="service" title={parts.length ? "Parts" : "No part yet"} meta={parts.length ? (code ? `${parts.length}, set in ${code.file}` : parts.length) : sources.length > 0 && `${sources.length} in your alerts`} actions={add}>
      {(parts.length > 0 || offered.length > 0) && <Heads now={parts.length > 0} />}
      <Order quiet label="Parts" items={parts} idOf={({ key }) => key} nameOf={({ name }) => name} onOrder={may.set ? save : undefined}>
        {(one, at) => {
          const now = states.get(one.key);
          return (
            <div className={css.row}>
              <b>{one.name}</b>
              {byHand(one.key) ? <Source /> : <Source name={sources.find(({ key }) => key === one.key)?.name ?? "Deleted"} bad={Boolean(now?.trouble && now.trouble !== "maintenance")} />}
              {now ? <Days part={{ ...now, days: now.days.slice(-SHOWN) }} now={desk.now} /> : <span />}
              <How part={now ?? { trouble: null, checked: false }} />
              {may.set && (
                <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label={`More about ${one.name}`} />}>
                  <MenuItem onSelect={() => setAsks(one)}>Edit</MenuItem>
                  {at > 0 && <MenuItem onSelect={() => move(at, at - 1)}>Move up</MenuItem>}
                  {at < parts.length - 1 && <MenuItem onSelect={() => move(at, at + 1)}>Move down</MenuItem>}
                  <MenuLine />
                  <MenuItem onSelect={() => save(parts.filter(({ key }) => key !== one.key))}>Remove it</MenuItem>
                </Menu>
              )}
            </div>
          );
        }}
      </Order>
      {/* With no part yet, those that an alert or a check speaks of already. */}
      {offered.length > 0 && <ul className={css.rows}>{offered.map((one) => <li key={one.key} className={css.row}><b>{one.name}</b><Source name={one.name} bad={Boolean(one.trouble)} /><Days part={{ ...one, days: one.days.slice(-SHOWN) }} now={desk.now} />{may.set && <Button onClick={() => save([{ key: one.key, name: one.name }])}>Add</Button>}</li>)}</ul>}
      {from !== undefined && <div className={css.heads} data-foot=""><DaysScale from={from} /></div>}
      {asks && <Part part={asks === "new" ? undefined : asks} sources={sources.filter(({ key }) => !taken.has(key) || (asks !== "new" && key === asks.key))} onSave={(next) => { save(asks === "new" ? [...parts, next] : parts.map((one) => (one.key === asks.key ? next : one))); setAsks(null); }} onClose={() => setAsks(null)} />}
    </Block>
  );
}

function Part({ part, sources, onSave, onClose }: { part?: StatusComponent; sources: StatusDesk["sources"]; onSave: (part: StatusComponent) => void; onClose: () => void }) {
  const [name, setName] = useState(part?.name ?? "");
  const [key, setKey] = useState(part && !byHand(part.key) ? part.key : NOTHING);
  const [group, setGroup] = useState(part?.group ?? "");
  const [error, setError] = useState<string>();
  const save = () => {
    if (!name.trim()) return setError("Write what customers call it");
    onSave({ ...part, key: key !== NOTHING ? key : part && byHand(part.key) ? part.key : fresh(), name: name.trim(), group: group.trim() || undefined });
  };
  return (
    <FormDialog kind="service" title={part?.name ?? "Add a part"} save={part ? undefined : "Add"} onSave={save} onClose={onClose}>
      <Field label="Name" value={name} error={error} maxLength={60} autoFocus onValueChange={(next: string) => { setName(next); setError(undefined); }} />
      <Select
        label="Late when it fires"
        // What said it was deleted since: that is said, until something else is picked.
        options={[...(key === NOTHING || sources.some((one) => one.key === key) ? [] : [{ value: key, label: "Deleted" }]), { value: NOTHING, label: "By hand" }, ...sources.map((one) => ({ value: one.key, label: one.name }))]}
        value={key}
        onChange={(next) => { setKey(next); if (!name.trim() && next !== NOTHING) setName(sources.find((one) => one.key === next)?.name ?? ""); }}
      />
      <Field label="Group" value={group} maxLength={40} onValueChange={(next: string) => setGroup(next)} />
    </FormDialog>
  );
}
