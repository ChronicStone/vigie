import { useState, type ReactNode } from "react";
import { AskForm } from "../access/ask-form.tsx";
import { CodeForm } from "../access/code-form.tsx";
import form from "../access/ask-form.module.css";
import { signIn } from "../access/sign-in.ts";
import { mySelfFn } from "../fns/settings.ts";
import { Answer, Button, Dialog, Hole, usePlan } from "../kit/index.ts";
import css from "./settings.module.css";
import { errorText, useAct, useFn } from "../lib/api.ts";

/** What the server answers when a sign-in is too old for something that opens doors. Written in server/access/sessions.ts. */
const AGAIN = "Sign in again to do this.";

type Act = Parameters<typeof useAct>[0];
type Data<F extends Act> = Parameters<ReturnType<typeof useAct<F>>["mutate"]>[0];
type Answered<F extends Act> = Awaited<ReturnType<F>>;

/** Does something on the server. When it takes a fresh sign-in, asks for it in place and then does it: draw `again` once in the page. */
export function useDo<F extends Act>(fn: F) {
  const act = useAct(fn);
  const [kept, setKept] = useState<{ data: Data<F>; done?: (answer: Answered<F>) => void } | null>(null);
  // The library cannot tell yet, for a function still unknown, whether it takes data.
  const mutate = act.mutate as unknown as (data: Data<F>, then: { onSuccess: (answer: Answered<F>) => void; onError: (error: Error) => void }) => void;
  const run = (data: Data<F>, done?: (answer: Answered<F>) => void) => mutate(data, { onSuccess: (answer) => done?.(answer), onError: (error) => { if (errorText(error) === AGAIN) setKept({ data, done }); } });
  const again: ReactNode = kept && <SignInAgain onClose={() => setKept(null)} onIn={() => { setKept(null); run(kept.data, kept.done); }} />;
  return { run, working: act.isPending, wrong: act.error && errorText(act.error) !== AGAIN ? errorText(act.error) : "", again, reset: act.reset };
}

function SignInAgain({ onIn, onClose }: { onIn: () => void; onClose: () => void }) {
  const asked = useFn(mySelfFn, undefined as never, { refetchInterval: false });
  const [step, setStep] = useState<"password" | "code">("password");
  const [going, setGoing] = useState(false);
  const leave = async (id: string) => {
    setGoing(true);
    const { url } = await signIn("/sign-in/sso", { providerId: id, callbackURL: location.pathname + location.search, errorCallbackURL: location.pathname }).catch(() => ({ url: undefined }));
    if (url) location.assign(url);
    else setGoing(false);
  };
  const plan = usePlan("signing in again", asked.data && { companies: asked.data.companies.length, password: asked.data.hasPassword }, { companies: 0, password: true });
  const page = (self?: Awaited<ReturnType<typeof mySelfFn>>) => (
    <div className={css.bleed}>
      {plan.companies > 0 && <div className={form.ways}>{!self ? Array.from({ length: plan.companies }, (_, i) => <Hole key={i} w="100%" as="control" />) : self.companies.map(({ id, name }) => <Button key={id} working={going} onClick={() => void leave(id)}>{`Continue with ${name}`}</Button>)}</div>}
      {plan.password && (step === "code" ? <CodeForm onSend={async (code) => { await signIn("/two-factor/verify-totp", { code, trustDevice: false }); onIn(); }} /> : (
        <AskForm
          fields={[{ name: "email", label: "E-mail", type: "email", complete: "username", fixed: self?.email ?? "" }, { name: "password", label: "Password", type: "password", complete: "current-password" }]}
          action="Go on"
          onSend={async ({ password }) => {
            if (!self) return;
            const { twoFactorRedirect } = await signIn("/sign-in/email", { email: self.email, password, rememberMe: true });
            if (twoFactorRedirect) return setStep("code");
            onIn();
          }}
        />
      ))}
    </div>
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} kind="lock" title="Sign in again">
      <Answer of={asked} waiting={page()}>{page}</Answer>
    </Dialog>
  );
}
