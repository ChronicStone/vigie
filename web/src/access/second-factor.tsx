import { useState, type ReactNode } from "react";
import { renderSVG } from "uqr";
import { Button, CopyButton } from "../kit/index.ts";
import { AskForm } from "./ask-form.tsx";
import form from "./ask-form.module.css";
import { CodeForm } from "./code-form.tsx";
import css from "./second-factor.module.css";
import { signIn } from "./sign-in.ts";

const PASSWORD = { name: "password", label: "Password", type: "password", complete: "current-password" } as const;

/** An authenticator app, for the first time or in place of another: the password, the picture to scan and its first code, then the codes to keep. */
export function SetSecondFactor({ replaces, onCodes, onDone }: { replaces: boolean; /** The app is on, and the codes to keep are shown. */ onCodes?: () => void; onDone: () => void }) {
  const [made, setMade] = useState<{ uri: string; codes: readonly string[] } | null>(null);
  const [isOn, setOn] = useState(false);
  if (!made) return (
    <AskForm
      fields={[PASSWORD]}
      action="Go on"
      onSend={async ({ password }) => {
        if (replaces) await signIn("/two-factor/disable", { password });
        const { totpURI = "", backupCodes = [] } = await signIn("/two-factor/enable", { password });
        setMade({ uri: totpURI, codes: backupCodes });
      }}
    />
  );
  if (isOn) return <Codes codes={made.codes} onDone={onDone} />;
  const secret = new URL(made.uri).searchParams.get("secret") ?? "";
  return (
    <>
      <div className={css.scan}>
        <div role="img" aria-label="A code to scan with your authenticator app" dangerouslySetInnerHTML={{ __html: renderSVG(made.uri, { border: 2, whiteColor: "white", blackColor: "black" }) }} />
        <code title="To type when it cannot be scanned">{secret.match(/.{1,4}/g)?.join(" ")}</code>
      </div>
      <CodeForm onSend={async (code) => { await signIn("/two-factor/verify-totp", { code, trustDevice: false }); setOn(true); onCodes?.(); }} />
    </>
  );
}

/** Other recovery codes: those of before stop working. */
export function NewCodes({ onDone }: { onDone: () => void }) {
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  if (codes) return <Codes codes={codes} onDone={onDone} />;
  return <AskForm fields={[PASSWORD]} action="Make new codes" onSend={async ({ password }) => setCodes((await signIn("/two-factor/generate-backup-codes", { password })).backupCodes ?? [])} />;
}

function Codes({ codes, onDone }: { codes: readonly string[]; onDone: () => void }): ReactNode {
  return (
    <div className={form.said}>
      <p>Each one opens your account once. Shown only now.</p>
      <ul className={css.codes}>{codes.map((code) => <li key={code}>{code}</li>)}</ul>
      <div className={css.ends}>
        <CopyButton text={codes.join("\n")} />
        <Button kind="primary" onClick={onDone}>I kept them</Button>
      </div>
    </div>
  );
}
