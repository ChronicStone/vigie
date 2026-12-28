import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { deleteTeamFn, nameTeamFn, setTeamMemberFn } from "../fns/people.ts";
import { peoplePageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, Checkbox, Confirm, Field, MenuItem, NothingYet, Parts, Read, Sheet, Things, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { AccessBlock } from "../settings/access-block.tsx";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { FormDialog, ReadDialog } from "../settings/form.tsx";
import type { People } from "../settings/people.ts";
import { counted, seen } from "../settings/words.ts";
import { BarNew, BarTools, PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/settings/people/team/$id")({ component: TeamPage });

const PEOPLE = { label: "People", to: "/settings/people" };

function TeamPage() {
  const { id } = Route.useParams();
  const asked = useFn(peoplePageFn, undefined, { refetchInterval: false });
  return (
    <Answer of={asked} waiting={<Page key={id} id={id} />}>
      {(data) => {
        const team = data.teams.find((one) => one.id === id);
        return team ? <Page key={id} id={id} team={team} data={data} /> : <Sheet><PageName up={PEOPLE}>Team</PageName><Block kind="people" title="Team"><NothingYet icon="people" action={<ButtonLink render={<Go to="/settings/people" />}>All people</ButtonLink>}>This team is gone</NothingYet></Block></Sheet>;
      }}
    </Answer>
  );
}

type Team = People["teams"][number];

function Page({ id, team, data }: { id: string } & ({ team: Team; data: People } | { team?: undefined; data?: undefined })) {
  const [opened, setOpened] = useState<"name" | "delete" | "people" | null>(null);
  const go = useGo();
  const drop = useDo(deleteTeamFn);
  const member = useDo(setTeamMemberFn);
  const { n } = usePlan(`team ${id}`, team && { n: team.people.length }, { n: 1 });
  const close = () => setOpened(null);
  const known = new Map(data?.people.map((one) => [one.id, one]));
  const lastSeen = (id: string) => { const one = known.get(id); return one && (one.isOff ? <span data-soon="">Turned off</span> : seen(one.seen)); };
  return (
    <Sheet beside>
      <PageName up={PEOPLE}>{team?.name}</PageName>
      <BarTools><Button onClick={() => setOpened("name")}>Rename</Button></BarTools>
      <BarNew kind="secondary" whole onPress={() => setOpened("delete")}>Delete</BarNew>
      <Parts>
        <Block kind="people" title="People" meta={team?.people.length || undefined} actions={<Button onClick={() => setOpened("people")}>Add people</Button>} footer={member.wrong && <p className={form.refused} role="alert">{member.wrong}</p>} ruled>
          {n ? <Things label="People of this team" lanes={[536, 86]} rows={team?.people} rowId={({ id: person }) => person} thing={({ id: person, name, email }) => ({ who: name, tone: known.get(person)?.isOff ? "quiet" : undefined, name, under: email, lanes: [["Seen", lastSeen(person)]], phone: { end: lastSeen(person) }, open: <Go to={`/settings/people/${person}`} />, menu: <MenuItem onSelect={() => member.run({ id, person, member: false })}>Take out of the team</MenuItem> })} /> : <NothingYet icon="people">Nobody yet</NothingYet>}
        </Block>
      </Parts>
      <Parts><AccessBlock to={{ team: id }} held={team?.access} data={data} /></Parts>
      {team && opened === "name" && <Rename team={team} onClose={close} />}
      {team && opened === "people" && <Members team={team} people={data.people} onClose={close} />}
      {team && <Confirm open={opened === "delete"} onOpenChange={(open) => { if (!open) close(); drop.reset(); }} title={`Delete ${team.name}?`} action="Delete" keep="Keep" working={drop.working} onConfirm={() => drop.run({ id }, () => go("/settings/people"))}>{drop.wrong || `${counted(team.people.length, "person loses", "people lose")} what this team gives. Their own access stays.`}</Confirm>}
      {drop.again}{member.again}
    </Sheet>
  );
}

function Rename({ team, onClose }: { team: Team; onClose: () => void }) {
  const [name, setName] = useState(team.name);
  const save = useDo(nameTeamFn);
  return (
    <>
      <FormDialog title="Rename" save="Save" working={save.working} wrong={save.wrong} onClose={onClose} onSave={() => name.trim() && save.run({ id: team.id, name: name.trim() }, onClose)}>
        <Field label="Name" autoFocus autoComplete="off" value={name} onValueChange={(next: string) => setName(next)} error={name.trim() ? undefined : "Fill this in"} />
      </FormDialog>
      {save.again}
    </>
  );
}

/** Ticked in place: each one is in, or out, at once. */
function Members({ team, people, onClose }: { team: Team; people: People["people"]; onClose: () => void }) {
  const [text, setText] = useState("");
  const member = useDo(setTeamMemberFn);
  const inside = new Set(team.people.map(({ id }) => id));
  const wanted = text.trim().toLowerCase();
  const found = people.filter(({ isOff, name, email }) => !isOff && (!wanted || `${name} ${email}`.toLowerCase().includes(wanted)));
  return (
    <>
      <ReadDialog title={`People of ${team.name}`} onClose={onClose} wrong={member.wrong} actions={<Button kind="primary" onClick={onClose}>Done</Button>}>
        {people.length > 8 && <Field label="Find a person" hideLabel icon="search" type="search" placeholder="Find" value={text} onValueChange={(next: string) => setText(next)} />}
        <div className={form.checks}>{found.map(({ id, name, email }) => <Checkbox key={id} on={inside.has(id)} disabled={member.working} onChange={(on) => member.run({ id: team.id, person: id, member: on })}>{name}<small><Read>{email}</Read></small></Checkbox>)}</div>
      </ReadDialog>
      {member.again}
    </>
  );
}
