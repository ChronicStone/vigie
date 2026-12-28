import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { deleteTeamFn, nameTeamFn, setTeamMemberFn } from "../fns/people.ts";
import { peoplePageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, Checkbox, Confirm, Dots, Empty, EmptyToCome, Face, Field, Head, Hole, MenuItem, Parts, Read, Rows, Sheet, usePlan, type Column } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { AccessCard } from "../settings/access-card.tsx";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { FormDialog, ReadDialog } from "../settings/form.tsx";
import type { People } from "../settings/people.ts";
import { counted } from "../settings/words.ts";
import { PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/settings/people/team/$id")({ component: TeamPage });

function TeamPage() {
  const { id } = Route.useParams();
  const asked = useFn(peoplePageFn, undefined, { refetchInterval: false });
  return (
    <Answer of={asked} waiting={<Page key={id} id={id} />}>
      {(data) => {
        const team = data.teams.find((one) => one.id === id);
        return team ? <Page key={id} id={id} team={team} data={data} /> : <Empty action={<ButtonLink render={<Go to="/settings/people" />}>People</ButtonLink>}>This team is gone</Empty>;
      }}
    </Answer>
  );
}

type Team = People["teams"][number];
type Member = Team["people"][number];

function Page({ id, team, data }: { id: string } & ({ team: Team; data: People } | { team?: undefined; data?: undefined })) {
  const [opened, setOpened] = useState<"name" | "delete" | "people" | null>(null);
  const go = useGo();
  const drop = useDo(deleteTeamFn);
  const member = useDo(setTeamMemberFn);
  const { n } = usePlan(`team ${id}`, team && { n: team.people.length }, { n: 1 });
  const close = () => setOpened(null);
  const members: Column<Member>[] = [
    { head: "Person", width: "minmax(0, 1fr)", cell: ({ name, email }) => <Face name={name} under={email} />, waits: <Face name={undefined} under={<Hole w={152} />} /> },
    { head: "More", isBare: true, width: "76px", align: "end", cell: ({ id: person, name }) => <Dots label={`More about ${name}`}><MenuItem onSelect={() => member.run({ id, person, member: false })}>Take out of the team</MenuItem></Dots>, waits: <Hole w={16} /> },
  ];
  return (
    <Sheet>
      {team && <PageName>{team.name}</PageName>}
      <Parts span={5}>
        <Head name={team?.name} under={team ? counted(team.people.length, "person", "people") : <Hole w={56} />} actions={<><Button onClick={() => setOpened("name")}>Rename</Button><Button onClick={() => setOpened("delete")}>Delete</Button></>} />
        <AccessCard to={{ team: id }} held={team?.access} data={data} />
      </Parts>
      <Parts span={7}>
        <Block kind="person" title="People" actions={<Button onClick={() => setOpened("people")}>Add people</Button>}>
          {n ? <Rows bare label="People of this team" columns={members} rows={team?.people} waiting={n} rowId={({ id: person }) => person} open={({ id: person }) => <Go to={`/settings/people/${person}`} />} /> : team ? <Empty>Nobody yet</Empty> : <EmptyToCome />}
          {member.wrong && <p className={form.refused} role="alert">{member.wrong}</p>}
        </Block>
      </Parts>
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
