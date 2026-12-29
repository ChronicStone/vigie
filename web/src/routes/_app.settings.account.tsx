import { createFileRoute } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { AskForm, isPassword } from "../access/ask-form.tsx";
import { NewCodes, SetSecondFactor } from "../access/second-factor.tsx";
import { signIn } from "../access/sign-in.ts";
import { changeMyNameFn, youPageFn } from "../fns/settings.ts";
import { connectMyselfFn, endMyOtherSessionsFn, endMySessionFn } from "../fns/sign-in.ts";
import { Answer, Block, Button, ButtonLink, Dialog, Field, Hole, MenuItem, NothingYet, Portrait, Sheet, ThemeChoice, type ThingProps, Things, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { useDo } from "../settings/again.tsx";
import { AgentDialog, mayOf, nameOf } from "../settings/agent-dialog.tsx";
import form from "../settings/form.module.css";
import { Facts, FormDialog, ReadDialog } from "../settings/form.tsx";
import { browserOf, date, dayInWords, isHandheld, isSoon, left, moment, seenInWords } from "../settings/words.ts";
import { Go } from "../lib/go.tsx";
import { useShellData } from "../shell/data.ts";
import { setTheme, useThemeChoice, type Choice } from "../shell/theme.ts";

export const Route = createFileRoute("/_app/settings/account")({ component: AccountPage });

type You = Awaited<ReturnType<typeof youPageFn>>;

/** Which of its blocks the page has. */
const planOf = ({ signedIn, agents }: You) => ({ signedIn, agents: agents.length > 0 });

function AccountPage() {
  const asked = useFn(youPageFn, undefined, { refetchInterval: false });
  const { signedIn, agents } = usePlan("my account", asked.data && planOf(asked.data), { signedIn: true, agents: true });
  // The frame of the page knows this name before the page does.
  const name = useShellData().data?.me.name;
  const page = (you?: You) => (
    <Sheet>
      <Myself name={you?.name ?? name} email={signedIn ? you?.email : "On this machine"} canRename={signedIn} />
      {signedIn && <WayIn you={you} refetch={() => void asked.refetch()} />}
      <Look />
      {signedIn && <SignedIn sessions={you?.sessions} />}
      {signedIn && <Agents agents={you?.agents} some={agents} />}
    </Sheet>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

const THEMES: { value: Choice; label: string }[] = [{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "As the computer" }];
const Look = () => <Block span={4} kind="settings" title="Look"><ThemeChoice label="Theme" options={THEMES} value={useThemeChoice()} onChange={setTheme} /></Block>;

function Myself({ name: now, email, canRename }: { name: string | undefined; email: string | undefined; canRename: boolean }) {
  const [name, setName] = useState<string | null>(null);
  const save = useDo(changeMyNameFn);
  const close = () => { setName(null); save.reset(); };
  return (
    <Block span={4} kind="person" title="You" actions={canRename && <Button onClick={() => email && setName(now ?? "")}>Rename</Button>}>
      <Portrait name={now} under={email ?? <Hole w={184} />} />
      {name !== null && (
        <FormDialog title="Rename" save="Save" working={save.working} wrong={save.wrong} onClose={close} onSave={() => name.trim() && save.run({ name: name.trim() }, close)}>
          <Field label="Name" autoFocus autoComplete="name" value={name} onValueChange={(next: string) => setName(next)} error={name.trim() ? undefined : "Fill this in"} />
        </FormDialog>
      )}
      {save.again}
    </Block>
  );
}

type Asks = "second" | "app" | "codes" | "password" | { company: You["companies"][number] };
const lastUsed = (at: number | null) => (at === null ? "Never used" : `Last used ${dayInWords(at)}`);
/** The companies, the password and the second factor, whichever this person has. */
function WayIn({ you, refetch }: { you: You | undefined; refetch: () => void }) {
  const [asks, setAsks] = useState<Asks | null>(null);
  const now = useNow();
  const close = () => { setAsks(null); refetch(); };
  const { twoFactor, codesLeft, twoFactorBy, byCompanyOnly } = you ?? {};
  return (
    <Block span={8} kind="lock" title="Sign-in">
      <Things label="Your ways in" rows={you && waysOf(you, setAsks, now)} rowId={({ id }) => id} icon="key" large thing={({ id: _, ...thing }) => thing} />
      {asks === "second" && (
        <ReadDialog title="Two-factor" onClose={close} actions={<>{twoFactor && <Button onClick={() => setAsks("codes")}>New codes</Button>}<Button kind="primary" onClick={() => setAsks("app")}>{twoFactor ? "Use another app" : "Set it up"}</Button></>}>
          <Facts rows={[["Now", twoFactor ? "Authenticator app" : "Off"], twoFactor && ["Recovery codes", `${codesLeft} of 10 left`], !!twoFactorBy && ["Needed", `By ${date(twoFactorBy)}`]]} />
        </ReadDialog>
      )}
      {asks === "app" && <Asked title={twoFactor ? "Another authenticator app" : "Authenticator app"} onClose={close}><SetSecondFactor replaces={twoFactor === true} onDone={close} /></Asked>}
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
    </Block>
  );
}

/** With so few codes left, new ones are due: without any, a lost telephone is a lost account. */
const FEW = 3;
type Row = ThingProps & { id: string };
function waysOf({ companies, byServer, password, twoFactor, twoFactorBy, codesLeft }: You, ask: (what: Asks) => void, now: number): Row[] {
  const second: Pick<Row, "tone" | "under" | "end" | "menu"> = twoFactor
    ? { tone: codesLeft <= FEW ? "soon" : undefined, under: `On, ${codesLeft} of 10 codes left`, menu: <><MenuItem onSelect={() => ask("codes")}>New codes</MenuItem><MenuItem onSelect={() => ask("app")}>Use another app</MenuItem></> }
    : { tone: twoFactorBy ? "soon" : "quiet", under: !twoFactorBy ? "Off" : twoFactorBy > now ? `Off, ${left(twoFactorBy, now)} left` : "Off, needed now", end: <Button kind={twoFactorBy ? "primary" : "secondary"} onClick={() => ask("app")}>Set up</Button> };
  return [
    ...(byServer ? [{ id: "app", icon: "company" as const, name: byServer.name, under: "Set on the server", end: lastUsed(byServer.seen) }] : []),
    // Those that are theirs first.
    ...companies.toSorted((a, b) => Number(b.connected) - Number(a.connected)).map((company): Row => {
      const { id, name, domains, connected, seen: at } = company;
      const open = () => ask({ company });
      return { id, icon: "company", tone: connected ? undefined : "quiet", name, under: <span title={domains.join(", ")}>{domains.join(", ")}</span>, open, end: connected ? lastUsed(at) : <Button onClick={open}>Connect</Button> };
    }),
    ...(password ? [
      { id: "password", icon: "key" as const, name: "Password", under: `${password.isFirst ? "Set" : "Changed"} ${dayInWords(password.at)}`, end: <Button onClick={() => ask("password")}>Change</Button> },
      { id: "second", icon: "lock" as const, name: "Two-factor", open: () => ask("second"), ...second },
    ] : []),
  ];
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

function SignedIn({ sessions }: { sessions: You["sessions"] | undefined }) {
  const [opened, setOpened] = useState<string | null>(null);
  const end = useDo(endMySessionFn);
  const others = useDo(endMyOtherSessionsFn);
  const { several } = usePlan("my sessions", sessions && { several: sessions.length > 1 }, { several: false });
  const session = sessions?.find(({ id }) => id === opened);
  const close = () => { setOpened(null); end.reset(); };
  return (
    <Block span={4} kind="browser" title="Signed in" meta={sessions?.length} actions={several && <Button working={others.working} onClick={() => others.run(undefined as never)}>Sign out the others</Button>} footer={others.wrong && <p className={form.refused} role="alert">{others.wrong}</p>}>
      {/* This one first: it says which of the others are not you. */}
      <Things label="Where you are signed in" rows={sessions?.toSorted((a, b) => Number(b.isThis) - Number(a.isThis))} rowId={({ id }) => id} icon="browser" large most={5} thing={({ id, userAgent, isThis, seen: at }) => {
        const [browser, system] = browserOf(userAgent).split(", ");
        return { icon: isHandheld(system) ? "device" : "browser", tone: isThis ? undefined : "quiet", name: browser!, under: [system, isThis ? "this one" : seenInWords(Date.parse(at))].filter(Boolean).join(", "), open: () => setOpened(id) };
      }} />
      {session && (
        <ReadDialog title={browserOf(session.userAgent)} onClose={close} wrong={end.wrong} actions={session.isThis ? <Button kind="primary" onClick={close}>Done</Button> : <><Button kind="quiet" onClick={close}>Cancel</Button><Button kind="primary" working={end.working} onClick={() => end.run({ id: session.id }, close)}>Sign out</Button></>}>
          <Facts rows={[["From", session.ip ?? "Unknown"], ["Seen", moment(Date.parse(session.seen))], ["Since", moment(Date.parse(session.began))]]} />
        </ReadDialog>
      )}
    </Block>
  );
}

const DOES = { Nothing: "Does nothing", Read: "Reads", "Read and change": "Reads and changes" };
const DAY = 86_400_000;
function Agents({ agents, some }: { agents: You["agents"] | undefined; some: boolean }) {
  const [opened, setOpened] = useState<string | null>(null);
  const now = useNow();
  const agent = agents?.find(({ id }) => id === opened);
  const connect = <ButtonLink render={<Go to="/settings/agents" search={{ connect: true }} />}>Connect an agent</ButtonLink>;
  const thing = (one: You["agents"][number]): ThingProps => {
    const [soon, isIdle] = [isSoon(one.expires, now), one.lastUsed === null || now - one.lastUsed > DAY];
    return { icon: "agent", tone: soon ? "soon" : isIdle ? "quiet" : undefined, name: nameOf(one), under: `${DOES[mayOf(one)]}, ${soon ? `${left(one.expires, now)} left` : one.lastUsed === null ? "never used" : seenInWords(one.lastUsed)}`, open: () => setOpened(one.id) };
  };
  return (
    <Block span={4} kind="agent" title="Agents" meta={agents?.length || undefined} actions={some && connect}>
      {some ? <Things label="Your agents" rows={agents} rowId={({ id }) => id} icon="agent" large most={5} thing={thing} /> : <NothingYet icon="agent" action={connect}>No agent acts for you</NothingYet>}
      {agent && <AgentDialog agent={agent} onClose={() => setOpened(null)} />}
    </Block>
  );
}
