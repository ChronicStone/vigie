import { createFileRoute, Navigate, redirect } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { InvitedRow, PersonRow } from "@server/api/people-page.ts";
import { turnOffFn } from "../fns/admin.ts";
import { changeReachFn, peoplePageFn } from "../fns/settings.ts";
import { Answer, Block, Button, Field, MenuChoice, MenuItem, MenuLine, NothingYet, Parts, PixelIcon, Select, Sheet, type ThingProps, Things, usePlan, Who } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { Go, useGo } from "../lib/go.tsx";
import { pieceOf } from "../settings/access.ts";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { InvitedDialog, InviteDialog, LetInDialog, NewTeam, RemoveDialog } from "../settings/people-dialogs.tsx";
import { isAsking, ownOf, secondFactorOf, type People } from "../settings/people.ts";
import { counted, seen } from "../settings/words.ts";
import { BarMenu, BarNew, BarTools } from "../shell/bar.tsx";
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
  const { data: shell, error } = useShellData();
  const may = shell?.me.may;
  const asked = useFn(peoplePageFn, undefined, { refetchInterval: false });
  if (may && !may.includes("people:manage") && may.includes("project-access:manage")) return <Navigate replace to="/settings/projects" />;
  const page = (data?: People) => <Page data={data} />;
  // Until it is known who asks, a refusal may be a page to go to. When nobody can say who, it is said.
  return <Answer of={may || error ? asked : { ...asked, error: null }} waiting={page()}>{page}</Answer>;
}

const EVERY = "";
const LANES = [236, 116, 88, 96, 86];
type Opened = { is: "invite" | "team" } | { is: "answer" | "remove"; person: PersonRow } | { is: "invited"; invite: InvitedRow };
type Change = ReturnType<typeof useDo<typeof changeReachFn>>;

function Page({ data }: { data: People | undefined }) {
  const { at: { only, role }, step } = useAddress(Route);
  const plan = usePlan("people", data && { teams: data.teams.length > 0, asks: data.people.some(isAsking), invited: data.invited.length > 0 }, { teams: false, asks: false, invited: false });
  const [go, narrow, now] = [useGo(), useNarrow(), useNow()];
  const [text, setText] = useState("");
  const [team, setTeam] = useState(EVERY);
  const [opened, setOpened] = useState<Opened | null>(null);
  const turn = useDo(turnOffFn);
  const change = useDo(changeReachFn);
  const wrong = turn.wrong || change.wrong;
  const wanted = useDeferredValue(text).trim().toLowerCase();
  const isNarrowed = team !== EVERY || only !== undefined || role !== undefined;
  const has = (...words: string[]) => !wanted || words.some((word) => word.toLowerCase().includes(wanted));
  const found = data?.people.filter((person) => has(person.name, person.email, ...person.teams.map(({ name }) => name)));
  const here = found?.filter((person) => !isAsking(person) && (team === EVERY || person.teams.some(({ id }) => id === team)) && (!only || secondFactorOf(person, now).isLate) && (!role || person.held.some((held) => held.role.id === role)));
  const asking = found?.filter(isAsking);
  const invited = data?.invited.filter(({ email }) => has(email));
  const nameOf = (id: string | undefined) => data?.roles.find((one) => one.id === id)?.name ?? id ?? "None";
  const close = () => setOpened(null);
  const clear = () => { setText(""); setTeam(EVERY); if (only || role) step({ only: undefined, role: undefined }); };
  const teams = [{ value: EVERY, label: "All teams" }, ...(data?.teams ?? []).map(({ id, name }) => ({ value: id, label: name }))];

  const thing = (person: PersonRow): ThingProps => {
    const [second, last] = [secondFactorOf(person, now), seen(person.seen)];
    const given = [...new Set(person.held.map((held) => held.role.name))][0] ?? "None";
    return {
      who: person.name, tone: person.isOff ? "quiet" : undefined, name: person.name, under: person.email, open: <Go to={`/settings/people/${person.id}`} />,
      lanes: [
        ["Role", <Role key="role" person={person} data={data!} change={change} />],
        ["Team", person.teams.map(({ name }) => name).join(", ")],
        ["Two-factor", second.isLate ? <span data-soon="">{second.says}</span> : <>{person.twoFactor && <PixelIcon kind="lock" head />}{second.says}</>],
        ["Seen", person.isOff ? <span data-soon="">Turned off</span> : last],
      ],
      phone: { under: person.isOff ? <>{given}, <span data-soon="">turned off</span></> : `${given}, ${second.isLate ? `two-factor ${second.says.toLowerCase().replace(/^(.*) left$/, "in $1")}` : last.replace(/^[A-Z](?=[a-z]+( off)?$)/, (first) => first.toLowerCase())}` },
      menu: <>
        <MenuItem onSelect={() => go(`/settings/people/${person.id}`)}>Open</MenuItem>
        {person.id !== data?.me && <><MenuLine /><MenuItem onSelect={() => turn.run({ id: person.id, off: !person.isOff })}>{person.isOff ? "Turn on" : "Turn off"}</MenuItem><MenuItem onSelect={() => setOpened({ is: "remove", person })}>Remove</MenuItem></>}
      </>,
    };
  };
  return (
    <Sheet beside>
      <BarTools>
        <Field label="Find a person" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
        {plan.teams && (narrow ? <BarMenu><MenuChoice label="Team" options={teams} value={team} onChange={setTeam} /></BarMenu> : <Select label="Team" hideLabel options={teams} value={team} onChange={setTeam} />)}
      </BarTools>
      <BarNew whole onPress={() => setOpened({ is: "invite" })}>Invite</BarNew>
      <Parts>
        <Block kind="people" title="People" meta={here?.length || undefined} actions={(only || role) && <Button icon="close" onClick={() => step({ only: undefined, role: undefined })}>{only ? "Two-factor missing" : nameOf(role)}</Button>} footer={wrong && <p className={form.refused} role="alert">{wrong}</p>} ruled>
          {!here || here.length ? <Things label="People" rows={here} rowId={({ id }) => id} lanes={LANES} thing={thing} /> : <NothingYet icon="people" action={(wanted || isNarrowed) && <Button onClick={clear}>Show all</Button>}>{wanted ? `Nobody matches "${text.trim()}"` : isNarrowed ? "Nobody" : "Nobody has an account yet"}</NothingYet>}
        </Block>
      </Parts>
      <Parts>
        {(asking ? asking.length > 0 : plan.asks) && <Block kind="person" title="Asks to come in" meta={asking?.length} first>
          <Things label="Asks to come in" rows={asking} rowId={({ id }) => id} thing={(person) => ({ who: person.name, name: person.name, under: person.email, open: () => setOpened({ is: "answer", person }), end: <Button onClick={() => setOpened({ is: "answer", person })}>Answer</Button> })} />
        </Block>}
        <Block kind="roles" title="Teams" meta={data?.teams.length || undefined} actions={<Button onClick={() => setOpened({ is: "team" })}>Add a team</Button>}>
          {(data ? data.teams.length > 0 : plan.teams) ? <Things label="Teams" icon="people" rows={data?.teams} rowId={({ id }) => id} thing={({ id, name, access, people }) => ({ icon: "people", name, under: `Gives ${[...new Set(access.map((one) => one.role.name))].join(", ") || "nothing"}`, open: <Go to={`/settings/people/team/${id}`} />, end: <Who names={people.map((one) => one.name)} /> })} /> : <NothingYet icon="people">No team yet</NothingYet>}
        </Block>
        {(invited ? invited.length > 0 : plan.invited) && <Block kind="mail" title="Invited" meta={invited?.length}>
          <Things label="Invited" icon="mail" rows={invited} rowId={({ id }) => id} thing={(invite) => ({ icon: "mail", tone: "quiet", name: invite.email, under: `${nameOf(invite.reach?.role)}, by ${invite.by}`, open: () => setOpened({ is: "invited", invite }) })} />
        </Block>}
      </Parts>
      {data && opened?.is === "invite" && <InviteDialog data={data} onClose={close} />}
      {opened?.is === "team" && <NewTeam onClose={close} onMade={(id) => go(`/settings/people/team/${id}`)} />}
      {data && opened?.is === "answer" && <LetInDialog person={opened.person} data={data} onClose={close} />}
      {opened?.is === "remove" && <RemoveDialog person={opened.person} onClose={close} />}
      {data && opened?.is === "invited" && <InvitedDialog invite={opened.invite} data={data} onClose={close} />}
      {turn.again}{change.again}
    </Sheet>
  );
}

/** Changed in place when it is one role, theirs. Anything else is on their page: a team gives it, it differs from place to place, or it is your own. */
function Role({ person, data, change }: { person: PersonRow; data: People; change: Change }) {
  const own = ownOf(person.held).map(pieceOf);
  const [role, ...others] = [...new Set(own.map((piece) => piece.role))];
  if (role === undefined || person.id === data.me) return <b>{person.held[0]?.role.name ?? "None"}</b>;
  if (others.length) return <b>{counted(others.length + 1, "role")}</b>;
  // A role of the organisation holds everywhere, so it is not one press away from someone who has a single project.
  const isEverywhere = own.some(({ project, environments }) => project === null && environments === null);
  const offered = data.roles.filter(({ id, level }) => id === role || level === "project" || isEverywhere);
  return <Select quiet label={`Role of ${person.name}`} hideLabel options={offered.map(({ id, name }) => ({ value: id, label: name }))} value={role} disabled={change.working} onChange={(next) => next !== role && change.run({ to: { person: person.id }, reaches: own.map((piece) => ({ ...piece, role: next })) })} />;
}
