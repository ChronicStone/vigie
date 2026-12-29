import { useState } from "react";
import type { Reach } from "@server/access/reach.ts";
import { signIn } from "../access/sign-in.ts";
import { addCompanySignInFn, changeCompanySignInFn, connectMyselfFn, connectPersonFn, openCompanySignInFn, peopleOfCompanyFn, removeCompanySignInFn, signInWithGoogleFn } from "../fns/sign-in.ts";
import { Button, Chips, Confirm, Field, MenuItem, PixelIcon, Select, Things } from "../kit/index.ts";
import { errorText, useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { useDo } from "./again.tsx";
import { type Company, type Provider, providerOf, type Security, triedOf, UNREADABLE } from "./company.ts";
import css from "./form.module.css";
import { Divide, Facts, FormDialog, Give, ReadDialog, Shown } from "./form.tsx";
import { GoogleMark } from "./marks.tsx";
import { ReachFields } from "./reach-fields.tsx";
import { counted, date, inWords } from "./words.ts";

const markOf = (provider: Provider, size?: number) => (provider === "google" ? <GoogleMark size={size} /> : <PixelIcon kind="lock" size={18} plain />);

const COMPANIES: readonly (readonly [Provider, string, string])[] = [["google", "Google", "Workspace"], ["oidc", "OpenID Connect", "Okta, Entra, Keycloak"], ["saml", "SAML", "ADFS, PingFederate"]];
/** The first question, because it decides all the others. */
export function ChooseProvider({ onChoose, onClose }: { onChoose: (provider: Provider) => void; onClose: () => void }) {
  return (
    <ReadDialog title="Add a company" onClose={onClose}>
      <Things label="Companies" rows={COMPANIES} rowId={([provider]) => provider} thing={([provider, name, under]) => ({ sign: markOf(provider), name, under, open: () => onChoose(provider) })} />
    </ReadDialog>
  );
}

const EMPTY = "Fill this in";
const HOUR = 3_600_000;
/** How long a try counts. Written in server/access/company.ts. */
export const isProven = ({ provenAt }: Company, now: number) => provenAt !== null && now - provenAt < HOUR;

/** Goes to the company and comes back here. The account of whoever tries is connected on the way. */
function useTry() {
  const connect = useDo(connectMyselfFn);
  const [leaving, setLeaving] = useState(false);
  const [lost, setLost] = useState("");
  const start = (id: string, done?: () => void) => connect.run({ id }, async ({ try: asked }) => {
    setLeaving(true);
    done?.();
    const back = `/settings/security?company=${id}${asked ? `&try=${asked}` : ""}`;
    try {
      const { url } = await signIn("/sign-in/sso", { providerId: id, callbackURL: back, errorCallbackURL: back });
      if (!url) throw new Error("It gave no address to go to");
      location.assign(url);
    } catch (error) {
      setLeaving(false);
      setLost(errorText(error));
    }
  });
  return { start, working: connect.working || leaving, wrong: lost || connect.wrong, again: connect.again };
}

/** Google asks for the address before it gives a client ID, so all of it is one step. */
export function ConnectGoogle({ address, onClose, onSaved }: { address: string; onClose: () => void; /** It is saved, and was not left for. */ onSaved: (id: string) => void }) {
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [domains, setDomains] = useState<readonly string[]>([]);
  const [checked, setChecked] = useState(false);
  const save = useDo(signInWithGoogleFn);
  const go = useTry();
  const missing = (is: unknown) => (checked && !is ? EMPTY : undefined);
  const send = () => {
    setChecked(true);
    if (!clientId.trim() || !secret.trim() || !domains.length) return;
    save.run({ clientId: clientId.trim(), clientSecret: secret.trim(), domains: [...domains] }, ({ id }) => { onSaved(id); go.start(id); });
  };
  return (
    <>
      <FormDialog title="Connect Google" mark={<GoogleMark size={22} />} save="Save and try" working={save.working || go.working} wrong={save.wrong || go.wrong} onSave={send} onClose={onClose}>
        <Give label="Redirect address">{address}</Give>
        <Divide />
        <Field label="Client ID" mono autoFocus autoComplete="off" spellCheck={false} placeholder="123-abc.apps.googleusercontent.com" value={clientId} onValueChange={(next: string) => setClientId(next)} error={missing(clientId.trim())} />
        <Field label="Client secret" type="password" mono autoComplete="new-password" value={secret} onValueChange={(next: string) => setSecret(next)} error={missing(secret.trim())} />
        <Chips label="E-mails at" placeholder="comptoir-lune.example" values={domains} onChange={setDomains} error={missing(domains.length)} />
      </FormDialog>
      {save.again}{go.again}
    </>
  );
}

/** Its name comes first: the addresses to give the company are made from it. */
export function NewCompany({ kind, onClose, onMade }: { kind: "oidc" | "saml"; onClose: () => void; onMade: (id: string) => void }) {
  const [name, setName] = useState("");
  const [domains, setDomains] = useState<readonly string[]>([]);
  const [checked, setChecked] = useState(false);
  const make = useDo(addCompanySignInFn);
  const send = () => { setChecked(true); if (name.trim() && domains.length) make.run({ name: name.trim(), kind, domains: [...domains] }, ({ id }) => onMade(id)); };
  return (
    <>
      <FormDialog title={kind === "oidc" ? "Connect with OpenID Connect" : "Connect with SAML"} save="Go on" working={make.working} wrong={make.wrong} onSave={send} onClose={onClose}>
        <Field label="Name on the button" placeholder="Okta" autoFocus value={name} onValueChange={(next: string) => setName(next)} error={checked && !name.trim() ? EMPTY : undefined} />
        <Chips label="E-mails at" placeholder="comptoir-lune.example" values={domains} onChange={setDomains} error={checked && !domains.length ? EMPTY : undefined} />
      </FormDialog>
      {make.again}
    </>
  );
}

type New = "none" | "bare" | "role";

export function CompanyDialog({ company, data, failed, onClose }: { company: Company; data: Security; /** What the company said when it did not work. */ failed: string | undefined; onClose: () => void }) {
  const { id, kind, settings, addresses, unreadable, newcomers, side } = company;
  const enabled = company.enabled && !unreadable;
  const hasSecret = company.hasSecret && !unreadable;
  const provider = providerOf(company);
  const [name, setName] = useState(company.name);
  const [domains, setDomains] = useState<readonly string[]>(company.domains);
  const [issuer, setIssuer] = useState(settings?.kind === "oidc" ? settings.issuer : "");
  const [clientId, setClientId] = useState(settings?.kind === "oidc" ? settings.clientId : "");
  const [secret, setSecret] = useState("");
  const [metadata, setMetadata] = useState(settings?.kind === "saml" ? settings.metadata : "");
  const [emailField, setEmailField] = useState(settings?.emailField ?? "");
  const [nameField, setNameField] = useState(settings?.kind === "saml" ? (settings.nameField ?? "") : "");
  const [secondFactor, setSecondFactor] = useState(company.secondFactor);
  const [newOnes, setNewOnes] = useState<New>(newcomers.let === "none" ? "none" : newcomers.gift ? "role" : "bare");
  const [gift, setGift] = useState<Reach>((newcomers.let === "everyone" && newcomers.gift) || { role: "viewer", project: null, environments: null });
  const [checked, setChecked] = useState(false);
  const [asking, setAsking] = useState(false);
  const change = useDo(changeCompanySignInFn);
  const open = useDo(openCompanySignInFn);
  const drop = useDo(removeCompanySignInFn);
  const go = useTry();
  const now = useNow();

  const theirs = emailField.trim() || undefined;
  const side2 = kind === "oidc" ? { kind, issuer: issuer.trim(), clientId: clientId.trim(), emailField: theirs } : { kind, metadata, emailField: theirs, nameField: nameField.trim() || undefined };
  const mine = { name: name.trim(), secondFactor, newcomers: newOnes === "none" ? { let: "none" as const } : { let: "everyone" as const, ...(newOnes === "role" && { gift }) } };
  // The company's side is another one: it has to be tried, and until then nobody comes in through it.
  const isMoved = JSON.stringify([side2, domains]) !== JSON.stringify([settings, company.domains]);
  const isMended = unreadable && secret !== "" && !isMoved;
  const isOther = !isMended && (secret !== "" || isMoved);
  const isChanged = isOther || JSON.stringify(mine) !== JSON.stringify({ name: company.name, secondFactor: company.secondFactor, newcomers });
  const isFilled = kind === "oidc" ? issuer.trim() && clientId.trim() && (secret || hasSecret) : metadata.trim();
  const missing = (is: unknown) => (checked && !is ? EMPTY : undefined);

  const next = isOther ? "try" : isChanged || unreadable ? "save" : enabled ? "done" : isProven(company, now) ? "open" : "retry";
  const says = { try: enabled ? "Turn off, save and try" : "Save and try", save: "Save", done: "Save", open: "Turn on", retry: `Try ${company.name}` }[next];
  const send = () => {
    setChecked(true);
    if (next === "done") return onClose();
    if (next === "open") return open.run({ id, open: true }, onClose);
    if (next === "retry") return go.start(id);
    if (!isFilled || !name.trim() || !domains.length) return;
    change.run({ id, ...mine, domains: [...domains], settings: side2, clientSecret: secret || undefined }, () => { setSecret(""); if (next === "try") go.start(id); else onClose(); });
  };
  const working = change.working || open.working || go.working;
  return (
    <>
      <FormDialog
        title={company.name}
        mark={markOf(provider, 22)}
        save={says}
        more={<>{enabled && <MenuItem onSelect={() => open.run({ id, open: false })}>Turn off</MenuItem>}<MenuItem onSelect={() => setAsking(true)}>Remove</MenuItem></>}
        working={working}
        wrong={change.wrong || open.wrong || go.wrong}
        onSave={send}
        onClose={onClose}
      >
        {settings && <Last company={company} failed={failed} onTry={next === "retry" || unreadable ? undefined : () => go.start(id)} working={go.working} />}
        {Object.entries(addresses).filter(([key]) => key !== "metadata").map(([key, address]) => <Give key={key} label={key === "entity" ? "Entity ID and metadata" : kind === "oidc" ? "Redirect address" : "Reply address (ACS)"}>{address!}</Give>)}
        <Divide />
        {kind === "oidc" ? (
          <>
            {provider !== "google" && <Field label="Issuer" type="url" mono placeholder="https://login.comptoir-lune.example" value={issuer} onValueChange={(text: string) => setIssuer(text)} error={missing(issuer.trim())} />}
            <Field label="Client ID" mono autoComplete="off" spellCheck={false} value={clientId} onValueChange={(text: string) => setClientId(text)} error={missing(clientId.trim())} />
            <Field label="Client secret" type="password" mono autoFocus={unreadable} autoComplete="new-password" placeholder={hasSecret ? "Kept as it is" : undefined} value={secret} onValueChange={(text: string) => setSecret(text)} error={hasSecret ? undefined : (missing(secret) ?? (unreadable && !secret ? `${UNREADABLE}: enter it again` : undefined))} />
          </>
        ) : (
          <>
            <Field label="Metadata" mono lines={7} placeholder="<EntityDescriptor …" value={metadata} onValueChange={(text: string) => setMetadata(text)} error={missing(metadata.trim())} />
            {side?.certificates.map(({ expires }) => <Shown key={expires} label="Certificate">{`Works to ${date(expires)}`}</Shown>)}
            <Field label="Field of the e-mail, when it is another" mono placeholder="email" value={emailField} onValueChange={(text: string) => setEmailField(text)} />
            <Field label="Field of the name, when it is another" mono placeholder="displayName" value={nameField} onValueChange={(text: string) => setNameField(text)} />
          </>
        )}
        <Chips label="E-mails at" values={domains} onChange={setDomains} error={missing(domains.length)} />
        <Divide />
        <Field label="Name on the button" value={name} onValueChange={(text: string) => setName(text)} error={missing(name.trim())} />
        <Select label="Someone new" options={[{ value: "none", label: "Needs an invitation" }, { value: "bare", label: "Comes in with no access" }, { value: "role", label: "Comes in with a role" }]} value={newOnes} onChange={setNewOnes} />
        {newOnes === "role" && <ReachFields reach={gift} onChange={setGift} projects={data.projects} roles={data.roles.filter(({ id: role }) => role !== "owner")} />}
        <Select label="Two-factor" options={[{ value: "vigie", label: "Asked by Vigie" }, { value: "company", label: `Asked by ${company.name}` }]} value={secondFactor ? "company" : "vigie"} onChange={(by) => setSecondFactor(by === "company")} />
        {settings && <Accounts company={company} />}
      </FormDialog>
      <Confirm open={asking} onOpenChange={(is) => { setAsking(is); drop.reset(); }} title={`Remove ${company.name}?`} action="Remove" keep="Keep" working={drop.working} onConfirm={() => drop.run({ id }, onClose)}>{drop.wrong || "Whoever came through it keeps their account, and is signed out now."}</Confirm>
      {change.again}{open.again}{drop.again}{go.again}
    </>
  );
}

/** How the last try went: a word, who came, and why not. An owner who came in since then proves it too. */
function Last({ company: { tried, provenAt, today, enabled }, failed, onTry, working }: { company: Company; failed: string | undefined; onTry?: () => void; working: boolean }) {
  const again = onTry && <Button working={working} onClick={onTry}>Try again</Button>;
  if (tried?.code && tried.at > (provenAt ?? 0)) return <Shown label={`Tried ${inWords(tried.at)}`} tone="bad" action={again}>{[triedOf(tried.code), tried.cameAs].filter(Boolean).join(", ")}{tried.why && <><br />{tried.why}</>}</Shown>;
  if (failed) return <Shown label="Tried" tone="bad" action={again}>{failed}</Shown>;
  if (provenAt === null) return null;
  return <Shown label={`Tried ${inWords(provenAt)}`} action={again}>{["Works", tried?.cameAs, enabled && today > 0 && `${counted(today, "sign-in")} today`].filter(Boolean).join(", ")}</Shown>;
}

/** People who had an account here before. Nobody is matched by e-mail alone: someone who may do it says who is who. */
function Accounts({ company }: { company: Company }) {
  const { data } = useFn(peopleOfCompanyFn, { id: company.id }, { refetchInterval: false });
  const connect = useDo(connectPersonFn);
  if (!data?.length) return null;
  return (
    <div className={css.shown}>
      <span>Accounts</span>
      <ul className={css.people}>
        {data.map(({ id, name, email, matched, connected }) => <li key={id}><span>{name}<small>{matched ?? email}</small></span><span>{connected ? "Connected" : matched ? "Next visit" : <Button working={connect.working} onClick={() => connect.run({ id: company.id, person: id, email })}>Connect</Button>}</span></li>)}
      </ul>
      {connect.wrong && <p className={css.refused} role="alert">{connect.wrong}</p>}
      {connect.again}
    </div>
  );
}

/** The company that the server's own settings name. */
export function FixedCompany({ fixed, onClose }: { fixed: NonNullable<Security["fixed"]>; onClose: () => void }) {
  return <ReadDialog title={fixed.name} mark={markOf("oidc")} onClose={onClose} ><Facts rows={[["Provider", new URL(fixed.issuer).host], ["People", fixed.who.length], ["Set on the server", <code key="env">VIGIE_OIDC_ISSUER</code>]]} /></ReadDialog>;
}
