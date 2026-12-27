import { useState } from "react";
import type { HerePerson, Known } from "@server/api/project-people.ts";
import { placePersonFn, projectPeopleFn } from "../fns/people.ts";
import { Answer, Button, type Column, Confirm, Face, Field, Hole, Nothing, Part, Read, Rows, Select } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { whereOf, type Roles } from "./access.ts";
import { useDo } from "./again.tsx";
import form from "./form.module.css";
import { Facts, FormDialog, ReadDialog, Shown } from "./form.tsx";

type Data = Awaited<ReturnType<typeof projectPeopleFn>>;
type Held = HerePerson["held"][number];

const through = ({ holder, project }: Held) => (holder.type === "team" ? `Team ${holder.name}` : project ? "" : "Every project");
/** "prod and staging", when it is not the whole project. */
const placeOf = ({ environments }: Pick<Held, "environments">, { project }: Data) => (environments === null ? "Every environment" : whereOf(Object.fromEntries(environments.map((key) => [key, "held"])) satisfies Roles, project.environments));

/** Who can open this project and as what, for whoever runs it, and what they may give there. */
export function PeopleHere() {
  const asked = useFn(projectPeopleFn, undefined, { refetchInterval: false });
  const [opened, setOpened] = useState<string | null>(null);
  const data = asked.data;
  const person = data?.people.find(({ id }) => id === opened);
  const columns: Column<HerePerson>[] = [
    { head: "Person", width: "minmax(0, 1.4fr)", slim: "minmax(0, 1fr)", cell: ({ name, email }) => <Face name={name} under={email} />, waits: <Face name={undefined} under={<Hole w={152} />} /> },
    { head: "Role", width: "minmax(0, 0.8fr)", slim: "104px", cell: ({ held, isOff }) => <span className={form.lit}>{isOff ? "Turned off" : held[0]!.role.name}</span> },
    { head: "Where", width: "minmax(0, 1fr)", mid: false, cell: ({ held }) => placeOf(held[0]!, data!) },
    { head: "Through", width: "minmax(0, 0.8fr)", slim: false, cell: ({ held }) => through(held[0]!) },
  ];
  const page = (all?: Data) => (!all || all.people.length ? <Rows label="People of this project" size="face" most={12} columns={columns} rows={all?.people} rowId={({ id }) => id} open={({ id }) => <button type="button" onClick={() => setOpened(id)} />} /> : <Nothing>Nobody can open this project yet</Nothing>);
  return (
    <Part title="People" count={data ? data.people.length : <Hole w={8} />} act={(!data || data.places.length > 0) && <Button kind="act" onClick={() => setOpened("new")}>Add a person</Button>}>
      <Answer of={asked} waiting={page()}>{page}</Answer>
      {data && opened === "new" && <Add data={data} onClose={() => setOpened(null)} />}
      {data && person && <One key={person.id} person={person} data={data} onClose={() => setOpened(null)} />}
    </Part>
  );
}

const WHOLE = "*";
type Choice = { place: string; role: string };
const keysOf = (place: string) => (place === WHOLE ? null : [place]);
/** The least that may be given, on the whole project when that is theirs to give. */
const firstOf = ({ places }: Data): Choice => ({ place: places[0]!.environment ?? WHOLE, role: places[0]!.roles.at(-1)! });

/** Where, among the places this person may give, and which of the roles they may give there. */
function PlaceFields({ data, value, onChange }: { data: Data; value: Choice; onChange: (next: Choice) => void }) {
  const labelOf = (key: string | null) => (key === null ? "Every environment" : (data.project.environments.find((one) => one.key === key)?.label ?? key));
  const rolesAt = (place: string) => data.places.find(({ environment }) => (environment ?? WHOLE) === place)?.roles ?? [];
  const put = (place: string) => onChange({ place, role: rolesAt(place).includes(value.role) ? value.role : rolesAt(place).at(-1)! });
  const nameOf = (id: string) => data.roles.find((role) => role.id === id)?.name ?? id;
  return (
    <>
      {data.places.length > 1 ? <Select label="Environment" options={data.places.map(({ environment }) => ({ value: environment ?? WHOLE, label: labelOf(environment) }))} value={value.place} onChange={put} /> : <Shown label="Environment">{labelOf(data.places[0]!.environment)}</Shown>}
      <Select label="Role" options={rolesAt(value.place).map((id) => ({ value: id, label: nameOf(id) }))} value={value.role} onChange={(role) => onChange({ ...value, role })} />
    </>
  );
}

/** What someone holds here and through what, and the one place that whoever asks may change. */
function One({ person, data, onClose }: { person: HerePerson; data: Data; onClose: () => void }) {
  const save = useDo(placePersonFn);
  const [leaving, setLeaving] = useState<Held | null>(null);
  const { held } = person;
  // Nobody changes their own, and a role here adds nothing to who runs the company.
  const isFixed = person.id === data.me || !data.places.length || held.some(({ project, role }) => !project && data.roles.some(({ id, level, permissions }) => id === role.id && level === "org" && permissions.includes("project-access:manage")));
  const own = held.find((one) => one.mine && one.project !== null && (one.environments?.length ?? 1) === 1);
  const at = own ? (own.environments?.[0] ?? WHOLE) : undefined;
  const isKnown = own && data.places.find(({ environment }) => (environment ?? WHOLE) === at)?.roles.includes(own.role.id);
  const start = isFixed ? null : isKnown ? { place: at!, role: own.role.id } : firstOf(data);
  const [choice, setChoice] = useState(start);
  const facts = (
    <div className={form.shown}>
      <span><Read>{person.email}</Read></span>
      <ul className={form.people}>
        {held.map((one) => <li key={one.id}><span>{one.role.name}<small>{[placeOf(one, data), through(one)].filter(Boolean).join(", ")}</small></span>{one.mine && one.project && !isFixed && <Button onClick={() => { save.reset(); setLeaving(one); }}>Take away</Button>}</li>)}
      </ul>
    </div>
  );
  if (!choice) return <ReadDialog title={person.name} onClose={onClose} actions={<Button kind="primary" onClick={onClose}>Done</Button>}>{facts}</ReadDialog>;
  const isSame = isKnown && choice.place === at && choice.role === own.role.id;
  return (
    <>
      <FormDialog title={person.name} save="Save" working={save.working} wrong={leaving ? "" : save.wrong} onSave={() => (isSame ? onClose() : save.run({ person: person.id, role: choice.role, environments: keysOf(choice.place) }, onClose))} onClose={onClose}>
        {facts}
        <PlaceFields data={data} value={choice} onChange={setChoice} />
      </FormDialog>
      <Confirm open={leaving !== null} onOpenChange={(next) => { if (!next) setLeaving(null); }} title={`Take ${leaving?.role.name ?? "this role"} from ${person.name}?`} action="Take away" keep="Keep" working={save.working} onConfirm={() => save.run({ person: person.id, role: null, environments: leaving!.environments }, onClose)}>
        {save.wrong || (held.length > 1 ? "What they have through a team or everywhere stays." : `They can no longer open ${data.project.name}.`)}
      </Confirm>
      {save.again}
    </>
  );
}

/** As many as fit in the dialog with the fields still in view. */
const SHOWN = 6;

function Add({ data, onClose }: { data: Data; onClose: () => void }) {
  const [text, setText] = useState("");
  const [who, setWho] = useState<Known | null>(null);
  const [choice, setChoice] = useState<Choice>(() => firstOf(data));
  const [checked, setChecked] = useState(false);
  const give = useDo(placePersonFn);
  if (!data.others.length) return <ReadDialog title="Add a person" onClose={onClose} actions={<Button kind="primary" onClick={onClose}>Done</Button>}><Facts rows={[["Left to add", "Nobody"], ["Invites others", "Whoever manages people"]]} /></ReadDialog>;
  const wanted = text.trim().toLowerCase();
  const found = data.others.filter(({ name, email }) => !wanted || `${name} ${email}`.toLowerCase().includes(wanted));
  return (
    <>
      <FormDialog title="Add a person" save="Add" working={give.working} wrong={checked && !who ? "Choose a person" : give.wrong} onSave={() => { setChecked(true); if (who) give.run({ person: who.id, role: choice.role, environments: keysOf(choice.place) }, onClose); }} onClose={onClose}>
        {who ? <Shown label="Person" action={<Button onClick={() => setWho(null)}>Another</Button>}>{`${who.name}, ${who.email}`}</Shown> : (
          <div className={form.found}>
            <Field label="Person" icon="search" type="search" autoFocus autoComplete="off" placeholder="Name or e-mail" value={text} onValueChange={(next: string) => setText(next)} />
            {found.slice(0, SHOWN).map((one) => <button key={one.id} type="button" className={form.did} onClick={() => { setWho(one); setChecked(false); }}><span>{one.name}</span><small><Read>{one.email}</Read></small></button>)}
            {found.length > SHOWN && <p>{`${(found.length - SHOWN).toLocaleString("en-GB")} more`}</p>}
            {!found.length && <p>Nobody</p>}
          </div>
        )}
        <PlaceFields data={data} value={choice} onChange={setChoice} />
      </FormDialog>
      {give.again}
    </>
  );
}
