import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "@web/lib/search.ts";
import { agentRequest, onwardWith } from "@web/access/arrived.ts";
import { Ashore } from "@web/access/ashore.tsx";
import { AskForm, isEmail, isPassword } from "@web/access/ask-form.tsx";
import css from "@web/access/ask-form.module.css";
import { CodeForm } from "@web/access/code-form.tsx";
import { SetSecondFactor } from "@web/access/second-factor.tsx";
import { beforeQuery, inside, isLate, readBefore, signIn, type Before } from "@web/access/sign-in.ts";
import { Button, ButtonLink, Hole, Pairs, Read, Things, usePlan } from "@web/kit/index.ts";
import { forgetWhoWasHere } from "../shell/kept.ts";

const search = z.object({ next: z.string().optional().catch(undefined), invite: z.string().optional().catch(undefined), reset: z.string().optional().catch(undefined), error: z.string().optional().catch(undefined), error_description: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/login")({ validateSearch: search, component: LoginPage });

type Step = "in" | "code" | "recovery" | "forgot" | "sent" | "changed";
const E_MAIL = { name: "email", label: "E-mail", type: "email", complete: "username", check: isEmail } as const;
const NAME = { name: "name", label: "Name", complete: "name" } as const;
const NEW_PASSWORD = { name: "password", label: "Password", type: "password", complete: "new-password", hint: "10 characters at least", check: isPassword } as const;

/** What the form was made of the last time, for the next wait: what is typed before the answer stays. */
type Door = Pick<Before, "companies" | "oidc" | "oidcName" | "signIn">;
const FIRST: Door = { companies: [], oidc: false, oidcName: "", signIn: "any" };
const NOBODY: Omit<Before, keyof Door> = { actor: null, ask: null, mode: "server", needsSetup: false, allowSignup: false };

const HOST = typeof location === "undefined" ? "" : location.host;

function LoginPage() {
  const { data: before, error, isFetching, refetch } = useQuery(beforeQuery);
  useEffect(() => { document.title = "Sign in · Vigie"; }, []);
  const isEmpty = before !== undefined && before.mode !== "local" && !before.actor;
  useEffect(() => { if (isEmpty) forgetWhoWasHere(); }, [isEmpty]);
  const door = usePlan<Door>("the door", before && { companies: before.companies, oidc: before.oidc, oidcName: before.oidcName, signIn: before.signIn }, FIRST);
  if (error && !before) return <Ashore title="Vigie does not answer" note={HOST} footer={<Button icon="retry" working={isFetching} onClick={() => void refetch()}>Try again</Button>} />;
  return <Asked before={before ?? { ...NOBODY, ...door }} refetch={refetch} />;
}

function Asked({ before, refetch }: { before: Before; refetch: () => unknown }) {
  const { next, invite, reset } = Route.useSearch();
  const request = agentRequest();
  const [step, setStep] = useState<Step>("in");
  const [isKeeping, setKeeping] = useState(false);
  // Never behind the app, which sent them here: the two would send them to each other.
  const [now] = useState(() => Date.now());
  const onward = request ? onwardWith(request) : inside(next);
  const isIn = before.mode === "local" || Boolean(before.actor && !before.ask && !isLate(before, now));
  // Someone who is in already has nothing to do here.
  useEffect(() => { if (isIn && !reset) location.replace(onward); }, [isIn, reset, onward]);
  const enter = async () => {
    const now = await readBefore();
    if (now.ask) return void refetch();
    location.assign(onward);
  };
  if (reset && step !== "changed") return <NewPassword token={reset} onDone={() => { history.replaceState(null, "", "/login"); setStep("changed"); }} />;
  const form = <SignIn before={before} onward={onward} title={request ? "Sign in to connect an agent" : "Sign in to Vigie"} note={step === "changed" ? "With your new password" : HOST} onCode={() => setStep("code")} onForgotten={() => setStep("forgot")} onIn={enter} />;
  if (isIn) return form;
  if (before.actor && !before.ask && step !== "code") return <Ashore title={isKeeping ? "Recovery codes" : "Set up two-factor"} note={isKeeping ? "For a day without your authenticator app" : "The owners of this Vigie ask for it"} footer={!isKeeping && <LeaveButton />}><SetSecondFactor replaces={false} onCodes={() => setKeeping(true)} onDone={() => location.assign(onward)} /></Ashore>;
  if (before.ask) return <NoAccess before={before} refetch={refetch} />;
  if (invite && step === "in") return <Join invite={invite} onIn={enter} />;
  if (before.needsSetup) return <FirstOwner onIn={enter} />;
  if (step === "code" || step === "recovery") return <SecondFactor recovery={step === "recovery"} onSwitch={() => setStep(step === "code" ? "recovery" : "code")} onIn={enter} />;
  if (step === "forgot" || step === "sent") return <Forgotten sent={step === "sent"} mail={before.mail ?? false} onSent={() => setStep("sent")} onBack={() => setStep("in")} />;
  return form;
}

function SignIn({ before, onward, title, note, onCode, onForgotten, onIn }: { before: Before; onward: string; title: string; note: string; onCode: () => void; onForgotten: () => void; onIn: () => Promise<void> }) {
  const { error, error_description: described } = Route.useSearch();
  const [refused, setRefused] = useState(error ? (described ?? "Sign-in did not go through. Try again.") : "");
  const [going, setGoing] = useState<string | null>(null);
  const [isOwner, setOwner] = useState(false);
  const withPassword = isOwner || before.signIn === "any";
  const leave = async (id: string, path: string, body: object) => {
    setGoing(id);
    try {
      const { url } = await signIn(path, { ...body, callbackURL: onward, errorCallbackURL: "/login" });
      if (url) return location.assign(url);
    } catch (failure) {
      setRefused(failure instanceof Error ? failure.message : String(failure));
    }
    setGoing(null);
  };
  const ways = [
    ...before.companies.map(({ id, name }) => ({ id, name, go: () => leave(id, "/sign-in/sso", { providerId: id }) })),
    ...(before.oidc && before.signIn === "any" ? [{ id: "app", name: before.oidcName, go: () => leave("app", "/sign-in/social", { provider: "app" }) }] : []),
  ];
  return (
    <Ashore title={title} note={ways.length || withPassword ? note : "Your company's sign-in is off"} footer={withPassword ? <Button kind="quiet" onClick={onForgotten}>Forgotten password</Button> : <Button kind="quiet" onClick={() => setOwner(true)}>Owner's password</Button>}>
      {refused && <div className={css.said}><p className={css.wrong} role="alert">{refused}</p></div>}
      {ways.length > 0 && <div className={css.ways}>{ways.map((way, index) => <Button key={way.id} kind={index === 0 ? "primary" : "secondary"} working={going === way.id} onClick={() => void way.go()}>{`Continue with ${way.name}`}</Button>)}</div>}
      {withPassword && (
        <AskForm
          fields={[E_MAIL, { name: "password", label: "Password", type: "password", complete: "current-password" }]}
          action="Sign in"
          primary={ways.length === 0}
          onSend={async ({ email, password }) => {
            const { twoFactorRedirect } = await signIn("/sign-in/email", { email, password, rememberMe: true });
            if (twoFactorRedirect) return onCode();
            await onIn();
          }}
        />
      )}
    </Ashore>
  );
}

function SecondFactor({ recovery, onSwitch, onIn }: { recovery: boolean; onSwitch: () => void; onIn: () => Promise<void> }) {
  return (
    <Ashore title="Two-factor code" note={recovery ? "One of the codes you kept" : "From your authenticator app"} footer={<Button kind="quiet" onClick={onSwitch}>{recovery ? "Use the app" : "Use a recovery code"}</Button>}>
      {recovery ? (
        <AskForm key="recovery" fields={[{ name: "code", label: "Recovery code", complete: "off", mono: true }]} action="Confirm" onSend={async ({ code }) => { await signIn("/two-factor/verify-backup-code", { code: code!.trim() }); await onIn(); }} />
      ) : (
        <CodeForm key="app" onSend={async (code) => { await signIn("/two-factor/verify-totp", { code, trustDevice: false }); await onIn(); }} />
      )}
    </Ashore>
  );
}

function FirstOwner({ onIn }: { onIn: () => Promise<void> }) {
  return (
    <Ashore title="Create the first account" note="It owns this Vigie">
      <AskForm fields={[{ name: "setup", label: "Setup code", complete: "off", mono: true, hint: "Printed by the installer, and in the server's logs" }, NAME, E_MAIL, NEW_PASSWORD]} action="Create the account" blame="setup" onSend={async ({ setup, ...account }) => { await signIn("/sign-up/email", account, { "x-vigie-setup-code": setup!.trim() }); await onIn(); }} />
    </Ashore>
  );
}

function Join({ invite, onIn }: { invite: string; onIn: () => Promise<void> }) {
  const invited = useQuery({ queryKey: ["invite", invite], retry: false, staleTime: Infinity, queryFn: async () => {
    const response = await fetch(`/api/invite?token=${encodeURIComponent(invite)}`);
    return response.ok ? ((await response.json()) as { email: string; by?: string; to: string }) : null;
  } });
  if (!invited.isPending && !invited.data) return <Ashore title="This invitation has ended" note="It was used, or it is more than 7 days old" footer={<ButtonLink kind="quiet" render={<a href="/login" />}>Sign in</ButtonLink>} />;
  const { email = "", by, to } = invited.data ?? {};
  return (
    <Ashore title={to ? `Join ${to}` : <Hole w={132} as="figure" />} note={to ? by && `${by} invited you` : <Hole w={160} />}>
      <AskForm fields={[{ ...E_MAIL, fixed: email }, NAME, NEW_PASSWORD]} action="Join" onSend={async (account) => { await signIn("/sign-up/email", account, { "x-vigie-invite": invite }); await onIn(); }} />
    </Ashore>
  );
}

function Forgotten({ sent, mail, onSent, onBack }: { sent: boolean; mail: boolean; onSent: () => void; onBack: () => void }) {
  const [asked, setAsked] = useState("");
  return (
    <Ashore title="New password" note={sent ? "In your mailbox, if the account exists" : mail ? "We send you a link" : "Ask an owner for a link"} footer={<Button kind="quiet" icon="back" onClick={onBack}>Sign in</Button>}>
      {sent ? <div className={css.facts}><Pairs rows={[["Asked for", asked], ["The link works", "1 hour"]]} /></div>
        : mail && <AskForm fields={[E_MAIL]} action="Send a link" onSend={async ({ email = "" }) => { await signIn("/request-password-reset", { email }); setAsked(email); onSent(); }} />}
    </Ashore>
  );
}

function NewPassword({ token, onDone }: { token: string; onDone: () => void }) {
  return (
    <Ashore title="Your new password" footer={<ButtonLink kind="quiet" icon="back" render={<a href="/login" />}>Sign in</ButtonLink>}>
      <AskForm fields={[NEW_PASSWORD]} action="Save" onSend={async ({ password }) => { await signIn("/reset-password", { newPassword: password, token }); onDone(); }} />
    </Ashore>
  );
}

function NoAccess({ before, refetch }: { before: Before; refetch: () => unknown }) {
  return (
    <Ashore title="No access yet" note={<>Signed in as <b>{before.actor!.name}</b></>} isAway footer={<><Button kind="primary" onClick={() => void refetch()}>Look again</Button><LeaveButton kind="secondary" /></>}>
      <div className={css.people}><h2>Ask</h2><Things label="Ask" rows={before.ask!} rowId={({ email }) => email} thing={({ name, email }) => ({ who: name, name, under: <a href={`mailto:${email}`}><Read>{email}</Read></a> })} /></div>
    </Ashore>
  );
}

function LeaveButton({ kind = "quiet" }: { kind?: "quiet" | "secondary" }) {
  const [leaving, setLeaving] = useState(false);
  const leave = async () => {
    setLeaving(true);
    await signIn("/sign-out", {}).catch(() => {});
    location.assign("/login");
  };
  return <Button kind={kind} working={leaving} onClick={() => void leave()}>Sign out</Button>;
}
