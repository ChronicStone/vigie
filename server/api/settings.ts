import { config } from "../config.ts";
import { cancelInvitation, endOneSession, endSessions, forgetSecondFactor, invitations, mayForgetSecondFactor, removePerson, setDisabled } from "../access/people.ts";
import { FOR_THIS_MS, justSignedIn } from "../access/sessions.ts";
import { passwordLink } from "../auth.ts";
import { loadExtensions, registry } from "../extensions/index.ts";
import { checkAddress, mayUsePrivateAddress } from "../lib/checked-url.ts";
import { canSendMail, sendMail } from "../lib/mail.ts";
import { sealChannel } from "../lib/seal.ts";
import { authDb } from "../state/auth-db.ts";
import { audit, type Target } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { HttpError, type Actor } from "./http.ts";
import { toChange, toCreate } from "./place.ts";
import { Refused } from "../access/refused.ts";

/** Names only, for choosing one. Targets are secrets. */
export const channelNames = () => readable().query<{ name: string }, []>("SELECT name FROM channels WHERE kind NOT IN ('t3', 'claude', 'agent') ORDER BY name").all().map((channel) => channel.name);

type ChannelKind = "slack" | "discord" | "webhook" | "email";
/** Where a channel goes, once it is sure that something can be sent there. */
export function addressFor(kind: ChannelKind, target: string, allowPrivate = false) {
  if (kind === "email") {
    if (!config.smtpUrl) throw new HttpError(400, "E-mail needs VIGIE_SMTP_URL on the server.");
    if (!/^[^@\s<>,"';:]+@[^@\s<>,"';:]+$/.test(target)) throw new HttpError(400, "This is not an e-mail address.");
    return target;
  }
  checkAddress(target, { allowPrivate, requireHttps: config.mode === "server" });
  return target;
}

/** Signs what a webhook receives, so it can tell that Vigie sent it. */
export const newSigningSecret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");

export function addChannel(input: { kind: ChannelKind; name: string; target: string }, actor: Actor) {
  const allowPrivate = mayUsePrivateAddress(actor);
  addressFor(input.kind, input.target, allowPrivate);
  if (readable().query("SELECT 1 FROM channels WHERE name = ?").get(input.name || input.kind)) throw new HttpError(409, "Another channel has this name.");
  const project = toCreate(actor, "channels:manage", "channels");
  const id = crypto.randomUUID();
  const secret = input.kind === "webhook" ? newSigningSecret() : null;
  db.query("INSERT INTO channels (id, project_id, kind, name, target, secret, is_default, allow_private) VALUES (?, ?, ?, ?, ?, ?, 0, ?)").run(id, project, input.kind, input.name || input.kind, sealChannel(input.target), secret && sealChannel(secret), allowPrivate ? 1 : 0);
  audit(actor, "Added a channel", { target: { type: "channel", id, name: input.name || input.kind }, permission: "channels:manage", at: { project } });
  return { id, secret };
}

export function removeChannel(id: string, actor: Actor) {
  const { name, project_id: project } = toChange<{ project_id: string; name: string }>(actor, "channels:manage", "channels", id);
  db.query("DELETE FROM channels WHERE id = ?").run(id);
  audit(actor, "Removed a channel", { target: { type: "channel", id, name }, permission: "channels:manage", at: { project } });
  return { ok: true };
}

/** Read before the change: afterwards they may be gone. */
const personIn = (id: string): Target => ({ type: "person", id, name: authDb.query<{ email: string }, [string]>("SELECT email FROM user WHERE id = ?").get(id)?.email });

export function cancelInvite(id: string, actor: Actor) {
  const name = invitations(authDb).find((invitation) => invitation.id === id)?.email;
  cancelInvitation(authDb, actor, id);
  audit(actor, "Cancelled an invitation", { target: { type: "invitation", id, name }, permission: "people:manage" });
  return { ok: true };
}

export function dropMember(id: string, actor: Actor) {
  const target = personIn(id);
  removePerson(authDb, actor, id);
  audit(actor, "Removed a person", { target, permission: "people:manage" });
  return { ok: true };
}

export async function resetPassword(id: string, actor: Actor) {
  justSignedIn(actor);
  const url = await passwordLink(actor, id);
  audit(actor, "Made a link to choose a new password", { target: personIn(id), permission: "people:manage" });
  return { url };
}

/** Somebody lost their phone, or has another one. They hear of it, since from now on whoever has their password comes in. */
export async function dropTwoFactor(id: string, actor: Actor) {
  if (actor.id === id) throw new HttpError(400, "Turn off yours in your own account, with your password.");
  if (!mayForgetSecondFactor(actor, id)) throw new Refused("Only an owner turns off somebody's two-factor.", "owners:manage");
  const person = authDb.query<{ email: string; isOn: number | null }, [string]>("SELECT email, twoFactorEnabled AS isOn FROM user WHERE id = ?").get(id);
  if (!person) throw new HttpError(404, "This person does not exist.");
  if (!person.isOn) throw new HttpError(409, "Their two-factor is off already.");
  justSignedIn(actor, FOR_THIS_MS);
  forgetSecondFactor(authDb, id);
  audit(actor, "Turned off a person's two-factor", { target: personIn(id), permission: "owners:manage" });
  const text = `${actor.name} turned off two-factor for your account in Vigie. Until you set it up again, your password is enough to sign in:\n\n${config.publicUrl}/settings/account\n\nIf you did not ask for it, choose a new password there and tell another owner.`;
  const told = canSendMail() && (await sendMail({ to: person.email, subject: "Two-factor is off for your account in Vigie", text }, { silence: 5000 }).then(() => true, (error: Error) => { console.error("Could not e-mail them that their two-factor is off:", error.message); return false; }));
  return { told };
}

export function turnOff(input: { id: string; off: boolean }, actor: Actor) {
  setDisabled(authDb, actor, input.id, input.off);
  audit(actor, input.off ? "Turned off an account" : "Turned an account back on", { target: personIn(input.id), permission: "people:manage" });
  return { ok: true };
}

export function signOutEverywhere(id: string, actor: Actor) {
  endSessions(authDb, actor, id);
  audit(actor, "Signed a person out everywhere", { target: personIn(id), permission: "people:manage" });
  return { ok: true };
}

export function endSessionOf({ id, session }: { id: string; session: string }, actor: Actor) {
  endOneSession(authDb, actor, id, session);
  audit(actor, "Ended a person's session", { target: personIn(id), permission: "people:manage" });
  return { ok: true };
}

/** The definitions Vigie read from the folder, and what is wrong with those it could not. */
export const definitionFiles = () => ({ files: registry.loaded.length, /** What each holds: "14 alerts". */ read: registry.loaded.flatMap(({ file, ok, label }) => (ok ? [{ file, holds: label }] : [])), failed: registry.loaded.flatMap(({ file, ok, error }) => (ok ? [] : [{ file, error: error ?? "It did not load" }])) });

export async function readDefinitionsAgain(actor: Actor) {
  await loadExtensions();
  audit(actor, "Reloaded definitions", { permission: "definitions:manage" });
  return definitionFiles();
}
