import { createFileRoute } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { AskForm, isPassword } from "../access/ask-form.tsx";
import { NewCodes, SetSecondFactor } from "../access/second-factor.tsx";
import { signIn } from "../access/sign-in.ts";
import { changeMyNameFn, youPageFn } from "../fns/settings.ts";
import { connectMyselfFn, endMyOtherSessionsFn, endMySessionFn } from "../fns/sign-in.ts";
import { Answer, Block, Button, ButtonLink, Card, Dialog, Empty, EmptyToCome, Field, Head, Hole, Opens, Parts, PixelIcon, Rows, Segmented, Sheet, Value, usePlan, type Column, type Kind } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useDo } from "../settings/again.tsx";
import { AgentDialog, mayOf, nameOf } from "../settings/agent-dialog.tsx";
import form from "../settings/form.module.css";
import { Facts, FormDialog, ReadDialog } from "../settings/form.tsx";
import { GoogleMark } from "../settings/marks.tsx";
import { CardToCome, STILL, ToCome } from "../settings/to-come.tsx";
import { browserOf, counted, date, left, moment, seen } from "../settings/words.ts";
import { Go } from "../lib/go.tsx";
import { useShellData } from "../shell/data.ts";
import { setTheme, useThemeChoice, type Choice } from "../shell/theme.ts";

export const Route = createFileRoute("/_app/settings/account")({ component: AccountPage });

type You = Awaited<ReturnType<typeof youPageFn>>;
const icon = (kind: Kind) => <PixelIcon kind={kind} plain />;

/** How this person comes in, and how much of each there is. */
const planOf = ({ signedIn, hasPassword, twoFactor, companies, sessions, agents, reaches }: You) => ({ signedIn, hasPassword, codes: twoFactor, companies: companies.length, sessions: sessions.length, agents: agents.length, reaches: reaches.length });
type Plan = ReturnType<typeof planOf>;
const FIRST: Plan = { signedIn: true, hasPassword: true, codes: false, companies: 0, sessions: 1, agents: 0, reaches: 0 };

function AccountPage() {
  const asked = useFn(youPageFn, undefined, { refetchInterval: false });
  const plan = usePlan("my account", asked.data && planOf(asked.data), FIRST);
  const page = (you?: You) => (
    <Sheet>
      <Parts span={5}><Who you={you} plan={plan} />{plan.signedIn && <WayIn you={you} plan={plan} refetch={() => void asked.refetch()} />}</Parts>
      <Parts span={7}>{plan.signedIn && <><SignedIn sessions={you?.sessions} plan={plan} /><Agents agents={you?.agents} plan={plan} /></>}<Reaches channels={you?.reaches} plan={plan} /></Parts>
    </Sheet>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

const THEMES: { value: Choice; label: string }[] = [{ value: "system", label: "System" }, { value: "dark", label: "Dark" }, { value: "light", label: "Light" }];

function Who({ you, plan }: { you: You | undefined; plan: Plan }) {
  // The frame of the page knows this name before the page does.
  const known = useShellData().data?.me.name;
  const theme = useThemeChoice();
  const [name, setName] = useState<string | null>(null);
  const save = useDo(changeMyNameFn);
  const close = () => { setName(null); save.reset(); };
  return (
    <>
      <Head name={you?.name ?? known} under={!plan.signedIn ? "On this machine" : you ? [you.email, ...new Set(you.roles.map((role) => role.name))].join(", ") : <Hole w={184} />} actions={plan.signedIn && <Button onClick={() => you && setName(you.name)}>Rename</Button>}>
        <Card>
          <Value name="Theme"><Segmented label="Theme" options={THEMES} value={theme} onChange={setTheme} /></Value>
        </Card>
      </Head>
      {name !== null && (
        <FormDialog title="Rename" save="Save" working={save.working} wrong={save.wrong} onClose={close} onSave={() => name.trim() && save.run({ name: name.trim() }, close)}>
          <Field label="Name" autoFocus autoComplete="name" value={name} onValueChange={(next: string) => setName(next)} error={name.trim() ? undefined : "Fill this in"} />
        </FormDialog>
      )}
      {save.again}
    </>
  );
}

type Asks = "second" | "app" | "codes" | "password";
/** The password, the second factor and the companies, whichever this person has. */
function WayIn({ you, plan, refetch }: { you: You | undefined; plan: Plan; refetch: () => void }) {
  const [asks, setAsks] = useState<Asks | null>(null);
  const close = () => { setAsks(null); refetch(); };
  if (!plan.hasPassword && !plan.companies) return null;
  const { twoFactor = plan.codes, codesLeft, twoFactorBy = null, companies, byCompanyOnly } = you ?? {};
  return (
    <Block kind="lock" title="Sign-in">
      <Card>
        {!companies ? <ToCome n={plan.companies} state={72} /> : companies.map((company) => <Company key={company.id} company={company} />)}
        {plan.hasPassword && <Value mark={icon("key")} name="Password"><Button onClick={() => you && setAsks("password")}>Change it</Button></Value>}
        {plan.hasPassword && (twoFactor
          ? <Opens mark={icon("device")} name="Two-factor" side={you ? `${codesLeft} of 10 codes left` : <Hole w={136} />} state={you ? "On" : <Hole w={24} />} render={you ? undefined : STILL} onOpen={() => setAsks("second")} />
          : <Value mark={icon("device")} name="Two-factor">{twoFactorBy === null ? "Off" : <span className={form.late}>{`Needed by ${date(twoFactorBy)}`}</span>}<Button onClick={() => you && setAsks("app")}>Set it up</Button></Value>)}
      </Card>
      {asks === "second" && (
        <ReadDialog title="Two-factor" onClose={close} actions={<><Button onClick={() => setAsks("codes")}>New codes</Button><Button kind="primary" onClick={() => setAsks("app")}>Use another app</Button></>}>
          <Facts rows={[["Now", "Authenticator app"], ["Recovery codes", `${codesLeft} of 10 left`]]} />
        </ReadDialog>
      )}
      {asks === "app" && <Asked title={twoFactor ? "Another authenticator app" : "Authenticator app"} onClose={close}><SetSecondFactor replaces={twoFactor} onDone={close} /></Asked>}
      {asks === "codes" && <Asked title="New recovery codes" onClose={close}><NewCodes onDone={close} /></Asked>}
      {asks === "password" && (
        <Asked title="Password" onClose={close}>
          <AskForm
            fields={[{ name: "current", label: "Password now", type: "password", complete: "current-password" }, { name: "next", label: "New password", type: "password", complete: "new-password", hint: byCompanyOnly ? undefined : "10 characters at least. Your other screens are signed out.", check: isPassword }]}
            action="Change it"
            blame="current"
            onSend={async ({ current, next }) => { await signIn("/change-password", { currentPassword: current, newPassword: next, revokeOtherSessions: true }); close(); }}
          />
        </Asked>
      )}
    </Block>
  );
}

const Asked = ({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) => (
  <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} kind="lock" title={title}><div className={form.asked}>{children}</div></Dialog>
);

/** A way in through a company: joined to this account, or not yet. */
function Company({ company: { id, name, connected } }: { company: You["companies"][number] }) {
  const [going, setGoing] = useState(false);
  const [wrong, setWrong] = useState("");
  const connect = useDo(connectMyselfFn);
  const leave = () => connect.run({ id }, () => {
    setGoing(true);
    signIn("/sign-in/sso", { providerId: id, callbackURL: location.pathname, errorCallbackURL: location.pathname })
      .then(({ url }) => { if (url) location.assign(url); else throw new Error(`${name} gave no address to go to`); })
      .catch((error: Error) => { setGoing(false); setWrong(error.message); });
  });
  return (
    <>
      <Value mark={/google/i.test(name) ? <GoogleMark /> : icon("lock")} name={name}>{connected ? <span className={form.lit}>Connected</span> : <Button working={connect.working || going} onClick={leave}>Connect</Button>}</Value>
      {(wrong || connect.wrong) && <p className={form.refused} role="alert">{wrong || connect.wrong}</p>}
      {connect.again}
    </>
  );
}

type Session = You["sessions"][number];
const PHONES = /iPhone|iPad|Android/;
const partOf = ({ userAgent }: Session) => browserOf(userAgent).split(", ");
const DEVICE = <span className={form.who}>{icon("browser")}<Hole w={64} /></span>;
function SignedIn({ sessions, plan }: { sessions: You["sessions"] | undefined; plan: Plan }) {
  const [opened, setOpened] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const end = useDo(endMySessionFn);
  const others = useDo(endMyOtherSessionsFn);
  // This one first: it says which of the others are not you.
  const rows = sessions?.toSorted((a, b) => Number(b.isThis) - Number(a.isThis));
  const session = sessions?.find(({ id }) => id === opened);
  const close = () => { setOpened(null); end.reset(); };
  const columns: Column<Session>[] = [
    { head: "Browser", width: "148px", slim: "minmax(0, 1fr)", waits: DEVICE, cell: (one) => <span className={form.who} data-lit={one.isThis || undefined}>{icon(PHONES.test(one.userAgent ?? "") ? "device" : "browser")}<b className={form.strong}>{partOf(one)[0]}</b></span> },
    { head: "System", width: "minmax(0, 1fr)", slim: "under", cell: (one) => partOf(one)[1] },
    { head: "Seen", width: "188px", slim: "172px", align: "end", cell: ({ id, isThis, seen: last }) => (isThis ? <span className={form.lit}>This one</span> : <span className={form.ends}>{seen(Date.parse(last))}<Button working={end.working && leaving === id} onClick={() => { setLeaving(id); end.run({ id }); }}>Sign out</Button></span>) },
  ];
  return (
    <Block kind="browser" title="Signed in" actions={plan.sessions > 1 && <Button working={others.working} onClick={() => sessions && others.run(undefined as never)}>Sign out the others</Button>}>
      <Rows label="Where you are signed in" bare columns={columns} rows={rows} waiting={plan.sessions} rowId={({ id }) => id} open={({ id }) => () => setOpened(id)} />
      {(others.wrong || (!session && end.wrong)) && <p className={form.refused} role="alert">{others.wrong || end.wrong}</p>}
      {session && (
        <ReadDialog title={browserOf(session.userAgent)} onClose={close} wrong={end.wrong} actions={session.isThis ? <Button kind="primary" onClick={close}>Done</Button> : <><Button kind="quiet" onClick={close}>Cancel</Button><Button kind="primary" working={end.working} onClick={() => end.run({ id: session.id }, close)}>Sign out</Button></>}>
          <Facts rows={[["From", session.ip ?? "Unknown"], ["Seen", moment(Date.parse(session.seen))], ["Since", moment(Date.parse(session.began))]]} />
        </ReadDialog>
      )}
    </Block>
  );
}

/** The channels that write to this person, each with the alerts that it tells. */
function Reaches({ channels, plan }: { channels: You["reaches"] | undefined; plan: Plan }) {
  const mayChange = useShellData().data?.me.may.includes("channels:manage");
  return (
    <Block kind="message" title="Reaches you" actions={mayChange && <ButtonLink render={<Go to="/settings/channels" />}>Channels</ButtonLink>}>
      {!channels ? <CardToCome n={plan.reaches} mark={icon("message")} side={56} /> : channels.length ? <Card>{channels.map(({ id, name, alerts, last, isRefused }) => <Value key={id} mark={icon("message")} name={name} side={counted(alerts, "alert")}>{isRefused ? <span className={form.bad}>Refused</span> : last ? seen(last) : "Nothing this week"}</Value>)}</Card> : <Empty kind="message">No alert reaches you</Empty>}
    </Block>
  );
}

const AGENTS: Column<You["agents"][number]>[] = [
  { head: "Agent", width: "148px", slim: "minmax(0, 1fr)", waits: <span className={form.who}>{icon("agent")}<Hole w={80} /></span>, cell: (one) => <span className={form.who}>{icon("agent")}<b className={form.strong}>{nameOf(one)}</b></span> },
  { head: "May", width: "minmax(0, 1fr)", slim: "under", cell: mayOf },
  { head: "Left", width: "108px", align: "end", cell: ({ expires }) => <span className={form.lit}>{`${left(expires)} left`}</span> },
];
function Agents({ agents, plan }: { agents: You["agents"] | undefined; plan: Plan }) {
  const [opened, setOpened] = useState<string | null>(null);
  const agent = agents?.find(({ id }) => id === opened);
  return (
    <Block kind="agent" title="Agents" actions={<ButtonLink render={<Go to="/settings/agents" search={{ connect: true }} />}>Connect an agent</ButtonLink>}>
      {(agents?.length ?? plan.agents) ? <Rows label="Your agents" bare columns={AGENTS} rows={agents} waiting={plan.agents} rowId={({ id }) => id} open={({ id }) => () => setOpened(id)} /> : agents ? <Empty>No agent acts for you</Empty> : <EmptyToCome />}
      {agent && <AgentDialog agent={agent} onClose={() => setOpened(null)} />}
    </Block>
  );
}
