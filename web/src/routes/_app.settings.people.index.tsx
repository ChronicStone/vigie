import { createFileRoute, Navigate, redirect } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { InvitedRow, PersonRow } from "@server/api/people-page.ts";
import { turnOffFn } from "../fns/admin.ts";
import { changeReachFn, peoplePageFn } from "../fns/settings.ts";
import { Answer, Button, type Column, Dots, Face, Field, Hole, MenuItem, MenuLine, Nothing, Part, Parts, Read, Rows, Select, Tools, usePlan } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { pieceOf } from "../settings/access.ts";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { InvitedDialog, InviteDialog, LetInDialog, NewTeam, RemoveDialog } from "../settings/people-dialogs.tsx";
import { isAsking, ownOf, secondFactorOf, type People } from "../settings/people.ts";
import { Chosen } from "../settings/to-come.tsx";
import { counted, seen } from "../settings/words.ts";
import { useShellData } from "../shell/data.ts";

const search = z.object({
  /** Links made before a person had a page: a person's id, "team:…" or "invite:…". */
  at: z.string().optional().catch(undefined),
  person: z.string().optional().catch(undefined),
  /** Only those who still need a second factor. */
  only: z.enum(["no-two-factor"]).optional().catch(undefined),
  /** Only those who have this role, one way or another. */
  role: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/settings/people/")({
  validateSearch: search,
  beforeLoad: ({ search: { at, person = at } }) => {
    if (person?.startsWith("team:")) throw redirect({ to: "/settings/people/team/$id", params: { id: person.slice(5) } });
    if (person && !/^(invite:|new)/.test(person)) throw redirect({ to: "/settings/people/$id", params: { id: person } });
  },
  component: PeoplePage,
});

/** Whoever runs one project, and not the company, sees the people of that project on its page. */
function PeoplePage() {
  const may = useShellData().data?.me.may;
  const asked = useFn(peoplePageFn, undefined, { refetchInterval: false });
  if (may && !may.includes("people:manage") && may.includes("project-access:manage")) return <Navigate replace to="/settings/projects" />;
  const page = (data?: People) => <Page data={data} />;
  // Until it is known who asks, a refusal may be a page to go to.
  return <Answer of={may ? asked : { ...asked, error: null }} waiting={page()}>{page}</Answer>;
}

type Row = { person: PersonRow; invite?: never } | { invite: InvitedRow; person?: never };
const EVERY = "";
type Opened = { is: "invite" | "team" } | { is: "answer" | "remove"; person: PersonRow } | { is: "invited"; invite: InvitedRow };

function Page({ data }: { data: People | undefined }) {
  const { at: { only, role }, step } = useAddress(Route);
  const plan = usePlan("people", data && { teams: data.teams.length > 0 }, { teams: false });
  const go = useGo();
  const [text, setText] = useState("");
  const [team, setTeam] = useState(EVERY);
  const [opened, setOpened] = useState<Opened | null>(null);
  const turn = useDo(turnOffFn);
  const wanted = useDeferredValue(text).trim().toLowerCase();
  const has = (...words: string[]) => !wanted || words.some((word) => word.toLowerCase().includes(wanted));
  const found = data?.people.filter((person) => has(person.name, person.email, ...person.teams.map(({ name }) => name)) && (team === EVERY || person.teams.some(({ id }) => id === team)) && (!only || secondFactorOf(person).isLate) && (!role || person.held.some((held) => held.role.id === role)));
  const rows: Row[] | undefined = found && [
    ...found.filter(isAsking).map((person) => ({ person })),
    ...found.filter((person) => !isAsking(person)).map((person) => ({ person })),
    ...(team || only || role ? [] : data!.invited.filter(({ email }) => has(email)).map((invite) => ({ invite }))),
  ];
  const close = () => setOpened(null);
  const clear = () => { setText(""); setTeam(EVERY); if (only || role) step({ only: undefined, role: undefined }); };

  const columns: Column<Row>[] = [
    { head: "Person", width: "minmax(0, 316fr)", slim: "minmax(0, 1fr)", cell: ({ person, invite }) => {
      const late = person && secondFactorOf(person).isLate ? secondFactorOf(person).says : undefined;
      return <Face name={person?.name ?? invite!.email} under={person ? <><Read>{person.email}</Read>{late && <em className={form.onPhone}>{`Two-factor: ${late}`}</em>}</> : `by ${invite!.by}`} asks={person && isAsking(person)} />;
    }, waits: <Face name={undefined} under={<Hole w={152} />} /> },
    { head: "Role", width: "minmax(0, 164fr)", slim: "under", cell: (row) => <RoleCell row={row} data={data!} />, waits: <Chosen w={56} /> },
    { head: "Team", width: "minmax(0, 140fr)", mid: false, cell: ({ person }) => person?.teams.map(({ name }) => name).join(", ") },
    { head: "Two-factor", width: "minmax(0, 136fr)", mid: "minmax(92px, 100fr)", slim: false, cell: ({ person }) => person && !isAsking(person) && <Second person={person} /> },
    { head: "Seen", width: "minmax(0, 120fr)", mid: "minmax(84px, 96fr)", slim: false, cell: ({ person }) => (person ? (isAsking(person) ? null : person.isOff ? "Turned off" : seen(person.seen)) : "Invited") },
    { head: "More", isBare: true, width: "76px", align: "end", cell: ({ person, invite }) => (invite ? null : isAsking(person) ? <Button onClick={() => setOpened({ is: "answer", person })}>Answer</Button> : (
      <Dots label={`More about ${person.name}`}>
        <MenuItem onSelect={() => go(`/settings/people/${person.id}`)}>Open</MenuItem>
        {person.id !== data?.me && <><MenuLine />{person.isOff ? <MenuItem onSelect={() => turn.run({ id: person.id, off: false })}>Turn on</MenuItem> : <MenuItem onSelect={() => turn.run({ id: person.id, off: true })}>Turn off</MenuItem>}<MenuItem onSelect={() => setOpened({ is: "remove", person })}>Remove</MenuItem></>}
      </Dots>
    )), waits: <Hole w={16} /> },
  ];
  return (
    <Parts>
      <Part title="People" tools={
        <Tools end={<Button kind="primary" onClick={() => setOpened({ is: "invite" })}>Invite</Button>}>
          <span className={form.find}><Field label="Find a person" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} /></span>
          {plan.teams && <span className={form.team}><Select label="Team" hideLabel options={[{ value: EVERY, label: "All teams" }, ...(data?.teams ?? []).map(({ id, name }) => ({ value: id, label: name }))]} value={team} onChange={setTeam} /></span>}
          {only && <Button icon="close" onClick={() => step({ only: undefined })}>Two-factor missing</Button>}
          {role && <Button icon="close" onClick={() => step({ role: undefined })}>{data?.roles.find(({ id }) => id === role)?.name ?? "One role"}</Button>}
        </Tools>
      }>
        {!rows || rows.length ? (
          <Rows label="People" size="face" columns={columns} rows={rows} rowId={({ person, invite }) => person?.id ?? invite!.id} asks={({ person }) => Boolean(person && isAsking(person))}
            open={({ person, invite }) => (invite ? <button type="button" onClick={() => setOpened({ is: "invited", invite })} /> : isAsking(person) ? <button type="button" onClick={() => setOpened({ is: "answer", person })} /> : <Go to={`/settings/people/${person.id}`} />)} />
        ) : wanted || team || only || role ? <Nothing action={<Button onClick={clear}>Show all</Button>}>{wanted ? `Nobody matches "${text.trim()}"` : "Nobody"}</Nothing> : <Nothing>Nobody has an account yet</Nothing>}
      </Part>
      {turn.wrong && <p className={form.refused} role="alert">{turn.wrong}</p>}
      <Teams teams={data?.teams} isNone={!plan.teams} onAdd={() => setOpened({ is: "team" })} />
      {data && opened?.is === "invite" && <InviteDialog data={data} onClose={close} />}
      {opened?.is === "team" && <NewTeam onClose={close} onMade={(id) => go(`/settings/people/team/${id}`)} />}
      {data && opened?.is === "answer" && <LetInDialog person={opened.person} data={data} onClose={close} />}
      {opened?.is === "remove" && <RemoveDialog person={opened.person} onClose={close} />}
      {data && opened?.is === "invited" && <InvitedDialog invite={opened.invite} data={data} onClose={close} />}
      {turn.again}
    </Parts>
  );
}

function Second({ person }: { person: PersonRow }) {
  const { says, isLate } = secondFactorOf(person);
  return <span className={isLate ? form.bad : undefined}>{says}</span>;
}

/** Changed in place when it is one role, theirs. Anything else is on their page: a team gives it, or it differs from place to place. */
function RoleCell({ row: { person, invite }, data }: { row: Row; data: People }) {
  const change = useDo(changeReachFn);
  const nameOf = (id: string | undefined) => data.roles.find((role) => role.id === id)?.name ?? id;
  if (invite) return nameOf(invite.reach?.role) ?? "None";
  if (isAsking(person)) return <span className={form.asks}>Asks to come in</span>;
  const own = ownOf(person.held).map(pieceOf);
  const [role, ...others] = [...new Set(own.map((piece) => piece.role))];
  if (role === undefined) return <span className={form.lit}>{person.held[0]?.role.name ?? "None"}</span>;
  if (others.length) return <span className={form.lit}>{counted(others.length + 1, "role")}</span>;
  // A role of the organisation holds everywhere, so it is not one press away from someone who has a single project.
  const isEverywhere = own.some(({ project, environments }) => project === null && environments === null);
  const offered = data.roles.filter(({ id, level }) => id === role || level === "project" || isEverywhere);
  return (
    <>
      <Select quiet label={`Role of ${person.name}`} hideLabel options={offered.map(({ id, name }) => ({ value: id, label: name }))} value={role} disabled={change.working} onChange={(next) => next !== role && change.run({ to: { person: person.id }, reaches: own.map((piece) => ({ ...piece, role: next })) })} />
      {change.wrong && <span className={form.refused} role="alert">{change.wrong}</span>}
      {change.again}
    </>
  );
}

type Team = People["teams"][number];
const TEAMS: Column<Team>[] = [
  { head: "Team", width: "minmax(0, 316fr)", slim: "minmax(0, 1fr)", cell: ({ name }) => <b className={form.strong}>{name}</b> },
  { head: "Gives", width: "minmax(0, 304fr)", slim: "112px", cell: ({ access }) => <span className={form.lit}>{[...new Set(access.map(({ role }) => role.name))].join(", ") || "Nothing"}</span> },
  { head: "People", width: "minmax(0, 300fr)", mid: "72px", slim: "56px", cell: ({ people }) => people.length.toLocaleString("en-GB") },
];

function Teams({ teams, isNone, onAdd }: { teams: People["teams"] | undefined; isNone: boolean; onAdd: () => void }) {
  return (
    <Part title="Teams" act={<Button onClick={onAdd}>Add a team</Button>}>
      {!teams && isNone ? <Nothing><Hole w={96} /></Nothing> : !teams || teams.length ? <Rows label="Teams" columns={TEAMS} rows={teams} rowId={({ id }) => id} open={({ id }) => <Go to={`/settings/people/team/${id}`} />} /> : <Nothing>No team yet</Nothing>}
    </Part>
  );
}
