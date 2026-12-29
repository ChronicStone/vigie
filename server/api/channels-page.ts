import type { AlertRule } from "../../sdk/v1.ts";
import { config } from "../config.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { appliedChannels } from "../definitions/channels.ts";
import { registry } from "../extensions/index.ts";
import { type Notice } from "../notify.ts";
import { tell, unreached } from "../sending.ts";
import { audit } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { HttpError, type Actor } from "./http.ts";
import { projectHere, toChange, toCreate } from "./place.ts";
import { byDay } from "../lib/by-day.ts";
import { mayUsePrivateAddress } from "../lib/checked-url.ts";
import { canSendMail } from "../lib/mail.ts";
import { openChannel, sealChannel } from "../lib/seal.ts";
import { updateAlert } from "./reliability.ts";
import { addressFor, newSigningSecret } from "./settings.ts";

const WEEK = 7 * 86_400_000;
export type ChannelKind = "slack" | "discord" | "webhook" | "email";
export type ChannelRow = {
  id: string; name: string;
  /** null: written in code, or set on the server. */
  kind: ChannelKind | null;
  /** Where it goes, without the part that is a secret. */
  to: string;
  /** Its address, or what signs its messages, was sealed with another secret of this server: nothing leaves through it. */
  unreadable: boolean;
  /** In the last 7 days. */
  sent: number; last: number | null;
  /** The same, day by day. */
  days: number[];
  /** It refuses now: since when, what it says, and how many messages wait for it, by the day each was written. */
  refused: { since: number; error: string; waiting: number; days: number[] } | null;
};

function addressOf(kind: ChannelKind, kept: string) {
  const target = openChannel(kept);
  if (target === null) return "Unreadable";
  return kind !== "email" && URL.canParse(target) ? new URL(target).host : target;
}

function recordOf(name: string, now: number) {
  const messages = readable().query<{ at: number; error: string | null }, [string, number]>("SELECT at, error FROM channel_message WHERE channel = ? AND at > ? ORDER BY at").all(name, now - WEEK);
  const taken = messages.filter(({ error }) => !error);
  const failing = messages.slice(messages.findLastIndex(({ error }) => !error) + 1);
  const waiting = failing.length ? unreached().filter(({ channel }) => channel === name).map(({ since }) => since) : [];
  return {
    sent: taken.length,
    last: taken.at(-1)?.at ?? null,
    days: byDay(taken.map(({ at }) => at), now),
    refused: failing.length ? { since: failing[0]!.at, error: failing.at(-1)!.error!, waiting: waiting.length, days: byDay(waiting, now) } : null,
  };
}

type AlertDb = { id: string; name: string; rule: string; managed_in: string };
/** Where alerts go, how each channel does, and which alert tells which. */
export function channelsPage(now = Date.now()) {
  const own = readable().query<{ id: string; name: string; kind: ChannelKind; target: string; secret: string | null }, []>("SELECT id, name, kind, target, secret FROM channels WHERE kind NOT IN ('t3', 'claude', 'agent') ORDER BY name").all();
  const channels: ChannelRow[] = [
    ...own.map(({ target, secret, ...row }) => ({ ...row, to: addressOf(row.kind, target), unreadable: isLost({ target, secret }), ...recordOf(row.name, now) })),
    ...appliedChannels(projectHere() ?? DEFAULT_PROJECT).map(({ name, to }) => ({ id: `code:${name}`, name, kind: null, to, unreadable: false, ...recordOf(name, now) })),
    ...registry.channels.map(({ name }) => ({ id: `code:${name}`, name, kind: null, to: "In code", unreadable: false, ...recordOf(name, now) })),
    ...(config.slackWebhook && !own.length ? [{ id: "server", name: "Slack", kind: null, to: "VIGIE_SLACK_WEBHOOK", unreadable: false, ...recordOf("Slack", now) }] : []),
  ];
  const names = channels.map(({ name }) => name);
  return {
    channels,
    /** Without it no address of an e-mail channel can work: it is set on the server, not here. */
    canMail: canSendMail(),
    alerts: readable().query<AlertDb, []>("SELECT id, name, rule, managed_in FROM alerts ORDER BY name").all().map(({ rule, managed_in, ...alert }) => {
      const only = [(JSON.parse(rule) as AlertRule).notify ?? []].flat().filter((name) => names.includes(name));
      // One that names nobody who still exists tells everybody.
      return { ...alert, inCode: managed_in === "code", tells: only.length ? only : names };
    }),
  };
}

const signsLost = (secret: string | null) => secret !== null && openChannel(secret) === null;
const isLost = ({ target, secret }: { target: string; secret: string | null }) => openChannel(target) === null || signsLost(secret);

/** Another address for the same channel: what names it goes on. What signs its messages is made again when it was lost, and shown once. */
export function changeChannel({ id, target }: { id: string; target: string }, actor: Actor) {
  const channel = toChange<{ project_id: string; name: string; kind: ChannelKind; secret: string | null }>(actor, "channels:manage", "channels", id);
  const allowPrivate = mayUsePrivateAddress(actor);
  const secret = signsLost(channel.secret) ? newSigningSecret() : null;
  db.query("UPDATE channels SET target = ?, secret = coalesce(?, secret), allow_private = ? WHERE id = ?").run(sealChannel(addressFor(channel.kind, target, allowPrivate)), secret && sealChannel(secret), allowPrivate ? 1 : 0, id);
  audit(actor, "Changed where a channel goes", { target: { type: "channel", id, name: channel.name }, permission: "channels:manage", at: { project: channel.project_id } });
  return { secret };
}

const TEST: Notice = {
  tone: "info",
  title: "Test: the payment provider refuses calls",
  summary: "This is what an alert looks like here. Nothing is wrong.",
  fields: [],
  links: [{ label: "Open Vigie", url: config.publicUrl }],
};
/** What it answered is on the page either way. */
export async function testChannel(name: string, actor: Actor) {
  const [result] = await tell(toCreate(actor, "alerts:write", "channels"), name, TEST);
  if (!result) throw new HttpError(404, "This channel does not exist.");
  return { ok: result.ok };
}

/** An alert that tells everybody goes on telling channels made later. */
export function tellWith({ alert, channels }: { alert: string; channels: string[] }, actor: Actor) {
  if (!channels.length) throw new HttpError(400, "An alert tells at least one channel. Pause it if nobody needs it.");
  const row = toChange<{ project_id: string; rule: string }>(actor, "alerts:write", "alerts", alert);
  const { notify: _, ...rule } = JSON.parse(row.rule) as AlertRule;
  const all = channelsPage().channels.every(({ name }) => channels.includes(name));
  return updateAlert({ id: alert, rule: all ? rule : { ...rule, notify: channels } }, actor);
}
