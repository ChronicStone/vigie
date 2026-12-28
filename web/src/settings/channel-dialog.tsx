import { useState } from "react";
import type { ChannelKind, ChannelRow } from "@server/api/channels-page.ts";
import { addChannelFn, removeChannelFn } from "../fns/admin.ts";
import { changeChannelFn, testChannelFn } from "../fns/settings.ts";
import { Button, Confirm, CopyButton, Field, MenuItem, PixelIcon, Select, type Kind } from "../kit/index.ts";
import { useGo } from "../lib/go.tsx";
import { useDo } from "./again.tsx";
import { UNREADABLE } from "./company.ts";
import { FormDialog, ReadDialog, Shown } from "./form.tsx";
import { counted, inWords, when } from "./words.ts";

export const KINDS: Record<ChannelKind, { label: string; address: string; like: string; mark: Kind }> = {
  slack: { label: "Slack", address: "Webhook address", like: "https://hooks.slack.com/services/…", mark: "message" },
  discord: { label: "Discord", address: "Webhook address", like: "https://discord.com/api/webhooks/…", mark: "message" },
  email: { label: "E-mail", address: "E-mail address", like: "on-call@company.example", mark: "mail" },
  webhook: { label: "Webhook", address: "Address", like: "https://pager.example/vigie", mark: "provider" },
};
const CHOICES = (Object.keys(KINDS) as ChannelKind[]).map((value) => ({ value, label: KINDS[value].label }));
export const iconOf = ({ kind }: Pick<ChannelRow, "kind">): Kind => (kind ? KINDS[kind].mark : "file");
const markOf = ({ kind, refused, unreadable }: ChannelRow) => <PixelIcon kind={iconOf({ kind })} size={18} plain={!refused && !unreadable} bad={refused !== null || unreadable} />;
export const kindOf = ({ kind }: Pick<ChannelRow, "kind">) => (kind ? KINDS[kind].label : "In code");

const AGENT = "agent";
const EMPTY = "Fill this in";

/** What signs the messages of a webhook. It is not shown again. */
const SigningSecret = ({ name, secret, onClose }: { name: string; secret: string; onClose: () => void }) => (
  <ReadDialog title={name} onClose={onClose} actions={<CopyButton kind="primary" text={secret}>Copy the secret</CopyButton>}><Shown label="Signs every message, shown once" code>{secret}</Shown></ReadDialog>
);

export function NewChannel({ canMail, onClose }: { canMail: boolean; onClose: () => void }) {
  const [goes, setGoes] = useState<ChannelKind | typeof AGENT>("slack");
  const kind = goes === AGENT ? "webhook" : goes;
  const go = useGo();
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [checked, setChecked] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const add = useDo(addChannelFn);
  const { address, like } = KINDS[kind];
  const missing = (text: string) => (checked && !text.trim() ? EMPTY : undefined);
  const send = () => {
    setChecked(true);
    if (name.trim() && target.trim()) add.run({ kind, name: name.trim(), target: target.trim() }, (made) => (made.secret ? setSecret(made.secret) : onClose()));
  };
  const choice = <Select label="Goes to" options={[...CHOICES.filter(({ value }) => value !== "email" || canMail), { value: AGENT, label: "An agent" }]} value={goes} onChange={setGoes} />;
  // It has a page of its own: the text to paste, its secrets, and a test it answers.
  if (goes === AGENT) return <FormDialog title="Add a channel" save="Go on" onSave={() => go("/alerts/triggers/connect")} onClose={onClose}>{choice}</FormDialog>;
  if (secret) return <SigningSecret name={name} secret={secret} onClose={onClose} />;
  return (
    <>
      <FormDialog title="Add a channel" save="Add" working={add.working} wrong={add.wrong} onSave={send} onClose={onClose}>
        {choice}
        <Field label="Name" placeholder="#shop-ops" autoFocus autoComplete="off" value={name} onValueChange={(next: string) => setName(next)} error={missing(name)} />
        <Field label={address} mono placeholder={like} autoComplete="off" spellCheck={false} value={target} onValueChange={(next: string) => setTarget(next)} error={missing(target)} />
      </FormDialog>
      {add.again}
    </>
  );
}

/** One channel: how it does, a message to try it, and another address. */
export function ChannelDialog({ channel, canMail, onClose }: { channel: ChannelRow; canMail: boolean; onClose: () => void }) {
  const { id, name, kind, to, sent, last, refused, unreadable } = channel;
  const [target, setTarget] = useState("");
  const [checked, setChecked] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [answered, setAnswered] = useState<boolean | null>(null);
  const test = useDo(testChannelFn);
  const change = useDo(changeChannelFn);
  const drop = useDo(removeChannelFn);
  // Another address can mend it, but not while the server itself has no way to send e-mail.
  const canMend = kind !== null && (kind !== "email" || canMail);
  const tryIt = <Button working={test.working} icon={answered ? "check" : undefined} onClick={() => { setAnswered(null); test.run({ name }, ({ ok }) => setAnswered(ok)); }}>{answered ? "Sent" : answered === false ? "Refused, send again" : "Send a test"}</Button>;
  const facts = (
    <>
      {unreadable ? <Shown label="Goes to" tone="bad">{UNREADABLE}</Shown> : <Shown label="Goes to" action={tryIt}>{to}</Shown>}
      {refused && !unreadable && <Shown label={`Refused since ${when(refused.since)}`} tone="bad">{refused.error}{refused.waiting > 0 && <><br />{`${counted(refused.waiting, "message")} not sent`}</>}</Shown>}
      <Shown label="In 7 days">{[`${counted(sent, "message")} sent`, last !== null && `the last ${inWords(last)}`].filter(Boolean).join(", ")}</Shown>
    </>
  );
  const save = () => {
    setChecked(true);
    if (target.trim()) change.run({ id, target: target.trim() }, (made) => (made.secret ? setSecret(made.secret) : onClose()));
    else if (!unreadable) onClose();
  };
  if (secret) return <SigningSecret name={name} secret={secret} onClose={onClose} />;
  const more = kind && <MenuItem onSelect={() => setAsking(true)}>Remove</MenuItem>;
  return (
    <>
      {canMend ? <FormDialog title={name} mark={markOf(channel)} save="Save" more={more} working={change.working} wrong={test.wrong || change.wrong} onSave={save} onClose={onClose}>
        {facts}
        <Field label={unreadable ? KINDS[kind].address : `Another ${KINDS[kind].address.replace(/^[A-Z](?!-)/, (first) => first.toLowerCase())}`} error={unreadable && checked && !target.trim() ? EMPTY : undefined} mono placeholder={KINDS[kind].like} autoComplete="off" spellCheck={false} value={target} onValueChange={(next: string) => setTarget(next)} />
      </FormDialog> : <ReadDialog title={name} mark={markOf(channel)} more={more} onClose={onClose} wrong={test.wrong} actions={<Button kind="primary" onClick={onClose}>Done</Button>}>{facts}</ReadDialog>}
      <Confirm open={asking} onOpenChange={(next) => { setAsking(next); drop.reset(); }} title={`Remove ${name}?`} action="Remove" keep="Keep" working={drop.working} onConfirm={() => drop.run({ id }, onClose)}>{drop.wrong || "Alerts that told only this channel tell all the others from now on."}</Confirm>
      {test.again}{change.again}{drop.again}
    </>
  );
}
