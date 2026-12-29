import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { PersonRow } from "@server/api/people-page.ts";
import type { OwnSession } from "@server/access/sessions.ts";
import type { Agent } from "@server/access/agents.ts";
import { endSessionOfFn, signOutEverywhereFn, turnOffFn } from "../fns/admin.ts";
import { setTeamMemberFn } from "../fns/people.ts";
import { onePersonFn, peoplePageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, columnsOf, Hole, Menu, MenuCheck, NothingYet, Parts, Setting, Sheet, Table, type ThingProps, Things, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { Go, useGo } from "../lib/go.tsx";
import { AccessBlock, RoleBlock } from "../settings/access-block.tsx";
import { useDo } from "../settings/again.tsx";
import { AgentDialog, mayOf, nameOf } from "../settings/agent-dialog.tsx";
import form from "../settings/form.module.css";
import { Facts, ReadDialog } from "../settings/form.tsx";
import { PasswordDialog, RemoveDialog, SecondFactorDialog } from "../settings/people-dialogs.tsx";
import { secondFactorOf, type People } from "../settings/people.ts";
import { browserOf, dayOf, hour, isHandheld, isSoon, left, moment, seen, seenInWords } from "../settings/words.ts";
import { BarNew, BarTools, PageName } from "../shell/bar.tsx";
import { useShellData } from "../shell/data.ts";

export const Route = createFileRoute("/_app/settings/people/$id")({ component: PersonPage });

const PEOPLE = { label: "People", to: "/settings/people" };

function PersonPage() {
  const { id } = Route.useParams();
  const asked = useFn(peoplePageFn, undefined, { refetchInterval: false });
  return (
    <Answer of={asked} waiting={<Page key={id} id={id} />}>
      {(data) => {
        const person = data.people.find((one) => one.id === id);
        return person ? <Page key={id} id={id} person={person} data={data} /> : <Sheet><PageName up={PEOPLE}>Nobody</PageName><Block kind="people" title="People"><NothingYet icon="people" action={<ButtonLink render={<Go to="/settings/people" />}>All people</ButtonLink>}>Nobody has this account any more</NothingYet></Block></Sheet>;
      }}
    </Answer>
  );
}

type One = Awaited<ReturnType<typeof onePersonFn>>;
type Opened = { is: "password" | "second" | "remove" } | { is: "session"; session: OwnSession } | { is: "agent"; agent: Agent };

function Page({ id, person, data }: { id: string } & ({ person: PersonRow; data: People } | { person?: undefined; data?: undefined })) {
  const go = useGo();
  const now = useNow();
  const [opened, setOpened] = useState<Opened | null>(null);
  const turn = useDo(turnOffFn);
  const leave = useDo(signOutEverywhereFn);
  const asked = useFn(onePersonFn, { id }, { refetchInterval: false });
  const isMe = useShellData().data?.me.id === id;
  const { teams } = usePlan("teams of a person", data && { teams: data.teams.length > 0 }, { teams: true });
  const close = () => setOpened(null);
  const signedIn = (one?: One) => {
    const here = one && one.sessions.length + one.agents.length;
    return (
      <Block kind="browser" title="Signed in" meta={here || undefined} actions={here !== 0 && <Button working={leave.working} onClick={() => leave.run({ id })}>Sign out everywhere</Button>} footer={leave.wrong && <p className={form.refused} role="alert">{leave.wrong}</p>} ruled>
        <Things label="Signed in" icon="browser" height={70} rows={one && person && doorsOf(one, person, setOpened, now)} rowId={({ id: door }) => door} thing={({ id: _, ...thing }) => thing} />
      </Block>
    );
  };
  return (
    <Sheet beside>
      <PageName up={PEOPLE}>{person?.name}</PageName>
      {person?.isOff && !isMe && <BarTools><Button working={turn.working} onClick={() => turn.run({ id, off: false })}>Turn on</Button></BarTools>}
      {!isMe && <BarNew kind="secondary" whole onPress={() => setOpened({ is: "remove" })}>Remove</BarNew>}
      <Parts>
        <AccessBlock to={{ person: id }} held={person?.held} data={data} meta={person ? (person.isOff ? `${person.email}, turned off` : person.email) : <Hole w={184} />} wrong={turn.wrong}>
          {person ? <TeamsOf person={person} data={data} /> : teams && <Setting snug name="Team"><Hole w={176} as="control" /></Setting>}
        </AccessBlock>
        <Block kind="file" title="Last actions" actions={<ButtonLink render={<Go to="/settings/audit" search={{ who: id }} />}>Audit</ButtonLink>}>
          <Table label="Last actions" fit bare first={5} columns={DID} rows={asked.data?.did} rowId={({ id: line }) => String(line)} onOpen={(line) => go("/settings/audit", { who: id, line })} empty="Nothing yet" />
        </Block>
      </Parts>
      <Parts>
        <RoleBlock held={person?.held} roles={data?.roles} />
        <Answer of={person ? asked : { ...asked, error: null }} waiting={signedIn()}>{signedIn}</Answer>
      </Parts>
      {person && opened?.is === "remove" && <RemoveDialog person={person} onClose={close} onGone={() => go("/settings/people")} />}
      {person && opened?.is === "password" && <PasswordDialog person={person} onClose={close} />}
      {person && opened?.is === "second" && <SecondFactorDialog person={person} second={asked.data?.second} onClose={close} />}
      {person && opened?.is === "session" && <SessionDialog person={person} session={opened.session} onClose={close} />}
      {opened?.is === "agent" && <AgentDialog agent={opened.agent} onClose={close} />}
      {turn.again}{leave.again}
    </Sheet>
  );
}

const did = columnsOf<One["did"][number]>();
const DID = [
  did.accessor("at", { header: "Time", cell: ({ getValue }) => { const day = dayOf(getValue()); return day === "Today" ? hour(getValue()) : day; }, meta: { width: "108px", phone: "92px", quiet: true } }),
  did.accessor("action", { header: "What", cell: ({ getValue, row }) => <b>{row.original.agent ? `${getValue()}, by ${row.original.agent}` : getValue()}</b>, meta: { width: "250px", phone: "minmax(0, 1fr)" } }),
  did.accessor("target", { header: "To", cell: ({ getValue }) => getValue(), meta: { width: "minmax(0, 1fr)", quiet: true, phone: "below" } }),
];

/** Each way in, but the app of the second factor, which has its own row. Then where they are now, and who acts for them. */
function doorsOf({ ways, sessions, agents }: One, person: PersonRow, open: (what: Opened) => void, now: number): (ThingProps & { id: string })[] {
  const second = secondFactorOf(person, now);
  return [
    ...ways.filter(({ id }) => id !== "app").map(({ id, name, seen: last }): ThingProps & { id: string } => ({ id, icon: id === "credential" ? "key" : "lock", tone: "quiet", name, under: last === null ? "Never used" : `Used ${seenInWords(last)}`, open: id === "credential" ? () => open({ is: "password" }) : <Go to="/settings/security" search={{ company: id }} /> })),
    { id: "second", icon: "lock", tone: second.isLate ? "soon" : "quiet", name: "Two-factor", under: person.twoFactor ? "Authenticator app, on" : second.says, open: () => open({ is: "second" }) },
    ...sessions.map((session): ThingProps & { id: string } => {
      const [browser, system] = browserOf(session.userAgent).split(", ");
      return { id: session.id, icon: isHandheld(system) ? "device" : "browser", name: browser, under: system, end: seen(Date.parse(session.seen)), open: () => open({ is: "session", session }) };
    }),
    ...agents.map((agent): ThingProps & { id: string } => ({ id: agent.id, icon: "agent", tone: isSoon(agent.expires) ? "soon" : undefined, name: nameOf(agent), under: `${mayOf(agent)}, ${left(agent.expires)} left`, open: () => open({ is: "agent", agent }) })),
  ];
}

const and = new Intl.ListFormat("en-GB", { type: "conjunction" });
function TeamsOf({ person, data }: { person: PersonRow; data: People }) {
  const member = useDo(setTeamMemberFn);
  const mine = new Set(person.teams.map(({ id }) => id));
  if (!data.teams.length) return null;
  const words = and.format(person.teams.map(({ name }) => name)) || "None";
  return (
    <Setting snug name="Team">
      <Menu align="end" trigger={<Button caret disabled={member.working} aria-label={`Team: ${words}`}>{words}</Button>}>
        {data.teams.map(({ id, name }) => <MenuCheck key={id} on={mine.has(id)} onChange={(on) => member.run({ id, person: person.id, member: on })}>{name}</MenuCheck>)}
      </Menu>
      {member.again}
    </Setting>
  );
}

function SessionDialog({ person, session, onClose }: { person: PersonRow; session: OwnSession; onClose: () => void }) {
  const end = useDo(endSessionOfFn);
  return (
    <>
      <ReadDialog title={browserOf(session.userAgent)} onClose={onClose} wrong={end.wrong} actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={end.working} onClick={() => end.run({ id: person.id, session: session.id }, onClose)}>Sign out</Button></>}>
        <Facts rows={[["From", session.ip ?? "Unknown"], ["Seen", moment(Date.parse(session.seen))], ["Since", moment(Date.parse(session.began))]]} />
      </ReadDialog>
      {end.again}
    </>
  );
}
