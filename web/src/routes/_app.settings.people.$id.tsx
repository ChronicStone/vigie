import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { PersonRow } from "@server/api/people-page.ts";
import type { OwnSession } from "@server/access/sessions.ts";
import type { Agent } from "@server/access/agents.ts";
import { endSessionOfFn, signOutEverywhereFn, turnOffFn } from "../fns/admin.ts";
import { setTeamMemberFn } from "../fns/people.ts";
import { onePersonFn, peoplePageFn } from "../fns/settings.ts";
import { Answer, Button, ButtonLink, Card, Head, Hole, Menu, MenuCheck, Nothing, Opens, CardPart, Cards, PixelIcon, usePlan, Value } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { AccessCard } from "../settings/access-card.tsx";
import { useDo } from "../settings/again.tsx";
import { AgentDialog, mayOf, nameOf } from "../settings/agent-dialog.tsx";
import form from "../settings/form.module.css";
import { Facts, ReadDialog } from "../settings/form.tsx";
import { GoogleMark } from "../settings/marks.tsx";
import { PasswordDialog, RemoveDialog, SecondFactorDialog } from "../settings/people-dialogs.tsx";
import { secondFactorOf, type People } from "../settings/people.ts";
import { CardToCome, Chosen, STILL, ToCome } from "../settings/to-come.tsx";
import { browserOf, isSoon, left, moment, seen, when } from "../settings/words.ts";
import { PageName } from "../shell/bar.tsx";
import { useShellData } from "../shell/data.ts";

export const Route = createFileRoute("/_app/settings/people/$id")({ component: PersonPage });

function PersonPage() {
  const { id } = Route.useParams();
  const asked = useFn(peoplePageFn, undefined, { refetchInterval: false });
  return (
    <Answer of={asked} waiting={<Page key={id} id={id} />}>
      {(data) => {
        const person = data.people.find((one) => one.id === id);
        return person ? <Page key={id} id={id} person={person} data={data} /> : <Nothing action={<ButtonLink render={<Go to="/settings/people" />}>People</ButtonLink>}>Nobody has this account any more</Nothing>;
      }}
    </Answer>
  );
}

function Page({ id, person, data }: { id: string } & ({ person: PersonRow; data: People } | { person?: undefined; data?: undefined })) {
  const go = useGo();
  const [removing, setRemoving] = useState(false);
  const turn = useDo(turnOffFn);
  const isMe = useShellData().data?.me.id === id;
  const { teams } = usePlan("teams of a person", data && { teams: data.teams.length > 0 }, { teams: false });
  return (
    <Cards grows>
      <PageName>{person?.name}</PageName>
      <Head face name={person?.name} under={person ? (person.isOff ? `${person.email}, turned off` : person.email) : <Hole w={184} />}>
        {!isMe && <>{person?.isOff && <Button working={turn.working} onClick={() => turn.run({ id, off: false })}>Turn on</Button>}<Button onClick={() => setRemoving(true)}>Remove</Button></>}
      </Head>
      {turn.wrong && <p className={form.refused} role="alert">{turn.wrong}</p>}
      <AccessCard to={{ person: id }} held={person?.held} data={data}>{person ? <TeamsOf person={person} data={data} /> : teams && <Value name="Team"><Chosen w={56} /></Value>}</AccessCard>
      <SignedIn id={id} person={person} />
      {removing && person && <RemoveDialog person={person} onClose={() => setRemoving(false)} onGone={() => go("/settings/people")} />}
      {turn.again}
    </Cards>
  );
}

const and = new Intl.ListFormat("en-GB", { type: "conjunction" });
function TeamsOf({ person, data }: { person: PersonRow; data: People }) {
  const member = useDo(setTeamMemberFn);
  const mine = new Set(person.teams.map(({ id }) => id));
  if (!data.teams.length) return null;
  const words = and.format(person.teams.map(({ name }) => name)) || "None";
  return (
    <Value name="Team">
      <Menu align="end" trigger={<Button caret kind="quiet" disabled={member.working} aria-label={`Team: ${words}`}>{words}</Button>}>
        {data.teams.map(({ id, name }) => <MenuCheck key={id} on={mine.has(id)} onChange={(on) => member.run({ id, person: person.id, member: on })}>{name}</MenuCheck>)}
      </Menu>
      {member.again}
    </Value>
  );
}

type Opened = { is: "password" | "second" } | { is: "session"; session: OwnSession } | { is: "agent"; agent: Agent };
const icon = (kind: "key" | "lock" | "browser" | "agent") => <PixelIcon kind={kind} size={18} plain />;

type One = Awaited<ReturnType<typeof onePersonFn>>;
/** Each way to sign in, but the app of the second factor: it has its own row. */
const waysOf = ({ ways }: One) => ways.filter(({ id }) => id !== "app");

function SignedIn({ id, person }: { id: string; person: PersonRow | undefined }) {
  const asked = useFn(onePersonFn, { id }, { refetchInterval: false });
  const plan = usePlan("a person", asked.data && { ways: waysOf(asked.data).length, sessions: asked.data.sessions.length, agents: asked.data.agents.length, did: asked.data.did.length }, { ways: 1, sessions: 1, agents: 0, did: 5 });
  const leave = useDo(signOutEverywhereFn);
  const [opened, setOpened] = useState<Opened | null>(null);
  const second = person && secondFactorOf(person);
  const close = () => setOpened(null);
  const signedIn = (one?: One) => (
    <Card>
      {!one ? <ToCome n={plan.ways} /> : waysOf(one).map(({ id: way, name, seen: last }) => (way === "credential" ? <Opens key={way} mark={icon("key")} name={name} state={seen(last)} onOpen={() => setOpened({ is: "password" })} /> : <Opens key={way} mark={/google/i.test(name) ? <GoogleMark /> : icon("lock")} name={name} state={seen(last)} render={<Go to="/settings/security" search={{ company: way }} />} />))}
      <Opens mark={icon("lock")} name="Two-factor" side={person?.twoFactor ? "Authenticator app" : undefined} state={second ? second.says : <Hole w={24} />} tone={second?.isLate ? "warn" : "quiet"} render={second ? undefined : STILL} onOpen={() => setOpened({ is: "second" })} />
      {!one ? <ToCome n={plan.sessions} mark={icon("browser")} side={48} /> : one.sessions.map((session) => { const [browser, system] = browserOf(session.userAgent).split(", "); return <Opens key={session.id} mark={icon("browser")} name={browser} side={system} state={seen(Date.parse(session.seen))} onOpen={() => setOpened({ is: "session", session })} />; })}
      {!one ? <ToCome n={plan.agents} mark={icon("agent")} side={40} state={72} /> : one.agents.map((agent) => <Opens key={agent.id} mark={icon("agent")} name={nameOf(agent)} side={mayOf(agent)} state={`${left(agent.expires)} left`} tone={isSoon(agent.expires) ? "warn" : undefined} onOpen={() => setOpened({ is: "agent", agent })} />)}
    </Card>
  );
  return (
    <>
      <CardPart title="Signed in" act={plan.sessions > 0 && <Button kind="act" working={leave.working} onClick={() => leave.run({ id })}>Sign out everywhere</Button>}>
        <Answer of={asked} waiting={signedIn()}>{signedIn}</Answer>
        {leave.wrong && <p className={form.refused} role="alert">{leave.wrong}</p>}
      </CardPart>
      <CardPart title="Last actions" act={<ButtonLink kind="act" render={<Go to="/settings/audit" search={{ who: id }} />}>Audit</ButtonLink>}>
        <Answer of={asked} waiting={<CardToCome n={plan.did} timed state={104} />}>{({ did }) => (did.length ? <Card>{did.map(({ id: line, at, action, target, agent }) => <Opens key={line} time={when(at)} name={action} side={agent ? `by ${agent}` : undefined} state={target} render={<Go to="/settings/audit" search={{ who: id, line }} />} />)}</Card> : <Nothing>Nothing yet</Nothing>)}</Answer>
      </CardPart>
      {person && opened?.is === "password" && <PasswordDialog person={person} onClose={close} />}
      {person && opened?.is === "second" && <SecondFactorDialog person={person} second={asked.data?.second} onClose={close} />}
      {person && opened?.is === "session" && <SessionDialog person={person} session={opened.session} onClose={close} />}
      {opened?.is === "agent" && <AgentDialog agent={opened.agent} onClose={close} />}
      {leave.again}
    </>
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
