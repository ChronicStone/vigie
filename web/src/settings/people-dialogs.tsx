import { useState } from "react";
import type { Reach } from "@server/access/reach.ts";
import type { InvitedRow, PersonRow } from "@server/api/people-page.ts";
import { isEmail } from "../access/ask-form.tsx";
import { cancelInviteFn, dropMemberFn, dropTwoFactorFn, resetPasswordFn, turnOffFn } from "../fns/admin.ts";
import { createTeamFn } from "../fns/people.ts";
import { changeReachFn, invitePersonFn } from "../fns/settings.ts";
import { Button, ButtonLink, CopyButton, Field, MenuItem } from "../kit/index.ts";
import { Go } from "../lib/go.tsx";
import { useDo } from "./again.tsx";
import { Facts, FormDialog, ReadDialog, Shown } from "./form.tsx";
import type { People } from "./people.ts";
import { ReachFields } from "./reach-fields.tsx";
import { date } from "./words.ts";

/** A link that opens one door, once. It is not kept anywhere, so it is only here now. */
export function LinkDialog({ title, lasts, url, onClose }: { title: string; lasts: string; url: string; onClose: () => void }) {
  return <ReadDialog title={title} onClose={onClose} actions={<CopyButton kind="primary" text={url}>Copy the link</CopyButton>}><Shown label={`Works once, ${lasts}`} code>{url}</Shown></ReadDialog>;
}

const leastOf = ({ roles }: People) => (roles.find(({ id }) => id === "viewer") ?? roles[0]!).id;
const firstReach = (data: People): Reach => ({ role: leastOf(data), project: data.projects.length === 1 ? data.projects[0]!.id : null, environments: null });

export function InviteDialog({ data, onClose }: { data: People; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [checked, setChecked] = useState(false);
  const [reach, setReach] = useState(() => firstReach(data));
  const [url, setUrl] = useState("");
  const make = useDo(invitePersonFn);
  if (url) return <LinkDialog title={email.trim()} lasts="7 days" url={url} onClose={onClose} />;
  const send = () => { setChecked(true); if (!isEmail(email.trim())) make.run({ email: email.trim(), reach }, (made) => setUrl(made.url)); };
  return (
    <>
      <FormDialog title="Invite" save="Create the link" working={make.working} wrong={make.wrong} onSave={send} onClose={onClose}>
        <Field label="E-mail" type="email" autoFocus autoComplete="off" value={email} onValueChange={(next: string) => setEmail(next)} error={checked ? isEmail(email.trim()) : undefined} />
        <ReachFields reach={reach} onChange={setReach} projects={data.projects} roles={data.roles} />
      </FormDialog>
      {make.again}
    </>
  );
}

export function InvitedDialog({ invite, data, onClose }: { invite: InvitedRow; data: People; onClose: () => void }) {
  const cancel = useDo(cancelInviteFn);
  const renew = useDo(invitePersonFn);
  const [url, setUrl] = useState("");
  if (url) return <LinkDialog title={invite.email} lasts="7 days" url={url} onClose={onClose} />;
  const { reach } = invite;
  const project = data.projects.find(({ id }) => id === reach?.project);
  const role = data.roles.find(({ id }) => id === reach?.role)?.name;
  return (
    <>
      <ReadDialog title={invite.email} onClose={onClose} wrong={cancel.wrong || renew.wrong} actions={<><Button working={cancel.working} onClick={() => cancel.run({ id: invite.id }, onClose)}>Cancel the invitation</Button>{reach && <Button kind="primary" working={renew.working} onClick={() => renew.run({ email: invite.email, reach }, (made) => setUrl(made.url))}>Create a new link</Button>}</>}>
        <Facts rows={[["Role", role ?? "None"], reach && ["In", `${project?.name ?? "Every project"}${reach.environments ? `, ${reach.environments.map((key) => project?.environments.find((one) => one.key === key)?.label ?? key).join(" and ")}` : ""}`], ["Invited by", `${invite.by}, ${date(invite.at)}`], ["Works until", date(invite.expires)]]} />
      </ReadDialog>
      {cancel.again}{renew.again}
    </>
  );
}

/** Somebody made an account and waits. Whoever answers says as what they come in. */
export function LetInDialog({ person, data, onClose }: { person: PersonRow; data: People; onClose: () => void }) {
  const [reach, setReach] = useState(() => firstReach(data));
  const [asking, setAsking] = useState(false);
  const give = useDo(changeReachFn);
  if (asking) return <RemoveDialog person={person} onClose={onClose} />;
  return (
    <>
      <FormDialog title={person.name} save="Let in" more={<MenuItem onSelect={() => setAsking(true)}>Remove the account</MenuItem>} working={give.working} wrong={give.wrong} onSave={() => give.run({ to: { person: person.id }, reaches: [reach] }, onClose)} onClose={onClose}>
        <Shown label="Asks to come in">{person.email}</Shown>
        <ReachFields reach={reach} onChange={setReach} projects={data.projects} roles={data.roles} />
      </FormDialog>
      {give.again}
    </>
  );
}

/** Two ways to keep somebody out: one can be undone. */
export function RemoveDialog({ person, onClose, onGone }: { person: PersonRow; onClose: () => void; onGone?: () => void }) {
  const turn = useDo(turnOffFn);
  const drop = useDo(dropMemberFn);
  return (
    <>
      <ReadDialog title={`Remove ${person.name}?`} side="Their account, sessions and access go. What they did stays in the audit log." onClose={onClose} wrong={turn.wrong || drop.wrong} actions={<><Button kind="quiet" onClick={onClose}>Keep</Button>{!person.isOff && <Button working={turn.working} onClick={() => turn.run({ id: person.id, off: true }, onClose)}>Turn off instead</Button>}<Button kind="primary" working={drop.working} onClick={() => drop.run({ id: person.id }, () => { onClose(); onGone?.(); })}>Remove</Button></>} />
      {turn.again}{drop.again}
    </>
  );
}

export function PasswordDialog({ person, onClose }: { person: PersonRow; onClose: () => void }) {
  const reset = useDo(resetPasswordFn);
  const [url, setUrl] = useState("");
  if (url) return <LinkDialog title="New password" lasts="1 day" url={url} onClose={onClose} />;
  return (
    <>
      <ReadDialog title="Password" onClose={onClose} wrong={reset.wrong} actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={reset.working} onClick={() => reset.run({ id: person.id }, (made) => setUrl(made.url))}>Create a link</Button></>}>
        <Shown label="A link to choose a new one">{person.email}</Shown>
      </ReadDialog>
      {reset.again}
    </>
  );
}

/** Theirs, and for an owner the way to turn it off when somebody lost their phone. `second` is left out while it is not known yet. */
export function SecondFactorDialog({ person, second, onClose }: { person: PersonRow; second?: { mayDrop: boolean; tells: boolean }; onClose: () => void }) {
  const drop = useDo(dropTwoFactorFn);
  const [untold, setUntold] = useState(false);
  const offers = person.twoFactor && second?.mayDrop;
  return (
    <>
      <ReadDialog title="Two-factor" onClose={onClose} wrong={drop.wrong} actions={offers ? <><Button kind="quiet" onClick={onClose}>Keep</Button><Button kind="primary" working={drop.working} onClick={() => drop.run({ id: person.id }, ({ told }) => (told ? onClose() : setUntold(true)))}>Turn off</Button></> : <ButtonLink render={<Go to="/settings/security" />}>Security</ButtonLink>}>
        <Facts rows={[
          ["Now", person.twoFactor ? "Authenticator app" : "Off"],
          offers && ["Then", "Password only"],
          offers && ["E-mail to", second.tells ? person.email : "Nobody, tell them yourself"],
          untold && ["E-mail", "Not sent, tell them yourself"],
          person.owes && ["Needed", person.owes.by === null ? "From their next visit" : `By ${date(person.owes.by)}`],
        ]} />
      </ReadDialog>
      {drop.again}
    </>
  );
}

export function NewTeam({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [name, setName] = useState("");
  const [checked, setChecked] = useState(false);
  const make = useDo(createTeamFn);
  return (
    <>
      <FormDialog title="Add a team" save="Create" working={make.working} wrong={make.wrong} onSave={() => { setChecked(true); if (name.trim()) make.run({ name: name.trim() }, ({ id }) => onMade(id)); }} onClose={onClose}>
        <Field label="Name" autoFocus autoComplete="off" value={name} onValueChange={(next: string) => setName(next)} error={checked && !name.trim() ? "Fill this in" : undefined} />
      </FormDialog>
      {make.again}
    </>
  );
}
