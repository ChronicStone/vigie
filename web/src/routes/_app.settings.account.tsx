import { createFileRoute } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { AskForm, isPassword } from "../access/ask-form.tsx";
import { NewCodes, SetSecondFactor } from "../access/second-factor.tsx";
import { signIn } from "../access/sign-in.ts";
import { changeMyNameFn, youPageFn } from "../fns/settings.ts";
import { connectMyselfFn, endMyOtherSessionsFn, endMySessionFn } from "../fns/sign-in.ts";
import { Answer, Button, ButtonLink, Card, Dialog, Field, Head, Hole, Nothing, Opens, CardPart, Cards, PixelIcon, Select, usePlan, Value, type Kind } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useDo } from "../settings/again.tsx";
import { AgentDialog, mayOf, nameOf } from "../settings/agent-dialog.tsx";
import form from "../settings/form.module.css";
import { Facts, FormDialog, ReadDialog } from "../settings/form.tsx";
import { GoogleMark } from "../settings/marks.tsx";
import { CardToCome, STILL, ToCome } from "../settings/to-come.tsx";
import { browserOf, date, isSoon, left, moment, seen } from "../settings/words.ts";
import { Go } from "../lib/go.tsx";
import { useShellData } from "../shell/data.ts";
import { setTheme, useThemeChoice, type Choice } from "../shell/theme.ts";

export const Route = createFileRoute("/_app/settings/account")({ component: AccountPage });

type You = Awaited<ReturnType<typeof youPageFn>>;
const icon = (kind: Kind) => <PixelIcon kind={kind} size={18} plain />;

/** How this person comes in, and how much of each there is. */
const planOf = ({ signedIn, hasPassword, twoFactor, companies, sessions, agents }: You) => ({ signedIn, hasPassword, codes: twoFactor, companies: companies.length, sessions: sessions.length, agents: agents.length });
type Plan = ReturnType<typeof planOf>;
const FIRST: Plan = { signedIn: true, hasPassword: true, codes: false, companies: 0, sessions: 1, agents: 0 };

function AccountPage() {
  const asked = useFn(youPageFn, undefined, { refetchInterval: false });
  const plan = usePlan("my account", asked.data && planOf(asked.data), FIRST);
  // The frame of the page knows this name before the page does.
  const name = useShellData().data?.me.name;
  const page = (you?: You) => (
    <Cards grows>
      {plan.signedIn ? <><Who you={you} name={you?.name ?? name} /><WayIn you={you} plan={plan} refetch={() => void asked.refetch()} /><SignedIn sessions={you?.sessions} plan={plan} /><Agents agents={you?.agents} plan={plan} /></> : <Head face name={you?.name ?? name} under="On this machine" />}
      <CardPart title="Look"><Card><Value name="Theme"><Theme /></Value></Card></CardPart>
    </Cards>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

const THEMES: { value: Choice; label: string }[] = [{ value: "system", label: "System" }, { value: "dark", label: "Dark" }, { value: "light", label: "Light" }];
const Theme = () => <Select quiet label="Theme" hideLabel options={THEMES} value={useThemeChoice()} onChange={setTheme} />;

function Who({ you, name: now }: { you: You | undefined; name: string | undefined }) {
  const [name, setName] = useState<string | null>(null);
  const save = useDo(changeMyNameFn);
  const close = () => { setName(null); save.reset(); };
  return (
    <>
      <Head face name={now} under={you ? you.email : <Hole w={184} />}><Button onClick={() => you && setName(you.name)}>Rename</Button></Head>
      {name !== null && (
        <FormDialog title="Rename" save="Save" working={save.working} wrong={save.wrong} onClose={close} onSave={() => name.trim() && save.run({ name: name.trim() }, close)}>
          <Field label="Name" autoFocus autoComplete="name" value={name} onValueChange={(next: string) => setName(next)} error={name.trim() ? undefined : "Fill this in"} />
        </FormDialog>
      )}
      {save.again}
    </>
  );
}

type Asks = "second" | "app" | "codes" | "password" | { company: You["companies"][number] };
/** The password, the second factor and the companies, whichever this person has. */
function WayIn({ you, plan, refetch }: { you: You | undefined; plan: Plan; refetch: () => void }) {
  const [asks, setAsks] = useState<Asks | null>(null);
  const close = () => { setAsks(null); refetch(); };
  if (!plan.hasPassword && !plan.companies) return null;
  if (!you) return (
    <CardPart title="Sign-in">
      <Card>
        {plan.companies > 0 && <ToCome n={plan.companies} state={72} />}
        {plan.hasPassword && <Opens mark={icon("key")} name="Password" render={STILL} />}
        {plan.hasPassword && <Opens mark={icon("lock")} name="Two-factor" side={plan.codes ? <Hole w={136} /> : undefined} state={<Hole w={24} />} render={STILL} />}
      </Card>
    </CardPart>
  );
  const { twoFactor, codesLeft, hasPassword, twoFactorBy, companies, byCompanyOnly } = you;
  const second = twoFactor ? { state: "On" } : twoFactorBy ? { state: `Needed by ${date(twoFactorBy)}`, tone: "bad" as const } : { state: "Off" };
  return (
    <CardPart title="Sign-in">
      <Card>
        {companies.map((company) => <Opens key={company.id} mark={/google/i.test(company.name) ? <GoogleMark /> : icon("lock")} name={company.name} state={company.connected ? "Connected" : "Not connected"} onOpen={() => setAsks({ company })} />)}
        {hasPassword && <Opens mark={icon("key")} name="Password" onOpen={() => setAsks("password")} />}
        {hasPassword && <Opens mark={icon("lock")} name="Two-factor" side={twoFactor ? `${codesLeft} of 10 codes left` : undefined} {...second} onOpen={() => setAsks("second")} />}
      </Card>
      {asks === "second" && (
        <ReadDialog title="Two-factor" onClose={close} actions={<>{twoFactor && <Button onClick={() => setAsks("codes")}>New codes</Button>}<Button kind="primary" onClick={() => setAsks("app")}>{twoFactor ? "Use another app" : "Set it up"}</Button></>}>
          <Facts rows={[["Now", twoFactor ? "Authenticator app" : "Off"], twoFactor && ["Recovery codes", `${codesLeft} of 10 left`], twoFactorBy !== null && ["Needed", `By ${date(twoFactorBy)}`]]} />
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
      {asks && typeof asks === "object" && <Company company={asks.company} onClose={close} />}
    </CardPart>
  );
}

const Asked = ({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) => (
  <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} kind="lock" title={title}><div className={form.asked}>{children}</div></Dialog>
);

function Company({ company: { id, name, connected }, onClose }: { company: You["companies"][number]; onClose: () => void }) {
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
      <ReadDialog title={name} onClose={onClose} wrong={wrong || connect.wrong} actions={connected ? <Button kind="primary" onClick={onClose}>Done</Button> : <Button kind="primary" working={connect.working || going} onClick={leave}>Connect</Button>}>
        <Facts rows={[["Now", connected ? "Connected to your account" : "Not connected"]]} />
      </ReadDialog>
      {connect.again}
    </>
  );
}

function SignedIn({ sessions, plan }: { sessions: You["sessions"] | undefined; plan: Plan }) {
  const [opened, setOpened] = useState<string | null>(null);
  const end = useDo(endMySessionFn);
  const others = useDo(endMyOtherSessionsFn);
  // This one first: it says which of the others are not you.
  const rows = sessions?.toSorted((a, b) => Number(b.isThis) - Number(a.isThis));
  const session = sessions?.find(({ id }) => id === opened);
  const close = () => { setOpened(null); end.reset(); };
  return (
    <CardPart title="Signed in" act={plan.sessions > 1 && <Button kind="act" working={others.working} onClick={() => sessions && others.run(undefined as never)}>Sign out the others</Button>}>
      <Card>{!rows ? <ToCome n={plan.sessions} mark={icon("browser")} side={48} /> : rows.map(({ id, userAgent, isThis, seen: at }) => { const [browser, system] = browserOf(userAgent).split(", "); return <Opens key={id} mark={icon("browser")} name={browser} side={system} state={isThis ? "This one" : seen(Date.parse(at))} onOpen={() => setOpened(id)} />; })}</Card>
      {others.wrong && <p className={form.refused} role="alert">{others.wrong}</p>}
      {session && (
        <ReadDialog title={browserOf(session.userAgent)} onClose={close} wrong={end.wrong} actions={session.isThis ? <Button kind="primary" onClick={close}>Done</Button> : <><Button kind="quiet" onClick={close}>Cancel</Button><Button kind="primary" working={end.working} onClick={() => end.run({ id: session.id }, close)}>Sign out</Button></>}>
          <Facts rows={[["From", session.ip ?? "Unknown"], ["Seen", moment(Date.parse(session.seen))], ["Since", moment(Date.parse(session.began))]]} />
        </ReadDialog>
      )}
    </CardPart>
  );
}

function Agents({ agents, plan }: { agents: You["agents"] | undefined; plan: Plan }) {
  const [opened, setOpened] = useState<string | null>(null);
  const agent = agents?.find(({ id }) => id === opened);
  return (
    <CardPart title="Agents" act={<ButtonLink kind="act" render={<Go to="/settings/agents" search={{ connect: true }} />}>Connect an agent</ButtonLink>}>
      {!agents ? <CardToCome n={plan.agents} mark={icon("agent")} side={40} state={72} /> : agents.length ? <Card>{agents.map((one) => <Opens key={one.id} mark={icon("agent")} name={nameOf(one)} side={mayOf(one)} state={`${left(one.expires)} left`} tone={isSoon(one.expires) ? "warn" : undefined} onOpen={() => setOpened(one.id)} />)}</Card> : <Nothing>No agent acts for you</Nothing>}
      {agent && <AgentDialog agent={agent} onClose={() => setOpened(null)} />}
    </CardPart>
  );
}
