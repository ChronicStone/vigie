import { DEFAULT_PROJECT } from "./access/store.ts";
import { config } from "./config.ts";
import { appliedChannels } from "./definitions/channels.ts";
import { registry } from "./extensions/index.ts";
import { fetchChecked } from "./lib/checked-url.ts";
import { HttpError } from "./lib/http-error.ts";
import { sendMail } from "./lib/mail.ts";
import { openChannel } from "./lib/seal.ts";
import { discordMessage, emailMessage, noticeText, slackMessage, type Notice } from "./notify.ts";
import { db } from "./state/db.ts";
import { readable } from "./state/readable.ts";

/** A message is on disk before it leaves, and stays until each channel has it: Slack having a bad minute must not hide an outage. */
type Channel = { name: string; send: (notice: Notice, message?: Message) => Promise<unknown> };
/** The same each time it is tried again, so whoever gets it twice can tell. */
type Message = { id: string; at: number };
type Waiting = { id: number; project_id: string; alerts: string; only_to: string; notice: string; reached: string; refused: string; created: number; tries: number; next_try: number };
export type Sent = { sent: number; results: { name: string; ok: boolean; error?: string }[] };

const MINUTE = 60_000;
/** After a day it is no news any more. An alert that still fires starts again. */
const GIVE_UP = 24 * 60 * MINUTE;
const pause = (tries: number) => Math.min(15 * MINUTE, 25_000 * 2 ** (tries - 1));

/**
 * Signs a webhook twice. The way the Standard Webhooks spec says, so any of its verifier libraries accept it. And its body
 * alone, as GitHub does, for the programs that check nothing else. That one takes the secret as it is written, since a person pastes it there.
 */
export function webhookHeaders(secret: string, body: string, id: string, at = Math.floor(Date.now() / 1000)) {
  const key = secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret);
  const signature = new Bun.CryptoHasher("sha256", key).update(`${id}.${at}.${body}`).digest("base64");
  const ofBody = new Bun.CryptoHasher("sha256", secret).update(body).digest("hex");
  return { "webhook-id": id, "webhook-timestamp": String(at), "webhook-signature": `v1,${signature}`, "x-vigie-signature-256": `sha256=${ofBody}` };
}

type Row = { name: string; kind: string; target: string; secret?: string | null; allow_private: number };
const once = (): Message => ({ id: `msg_${crypto.randomUUID()}`, at: Date.now() });
async function send({ kind, target, secret, allow_private }: Row, notice: Notice, { id, at } = once()) {
  if (kind === "email") return sendMail({ id, to: target, ...emailMessage(notice) });
  const body = JSON.stringify(kind === "slack" ? slackMessage(notice) : kind === "discord" ? discordMessage(notice) : { ...notice, text: noticeText(notice), at: new Date(at).toISOString() });
  const response = await fetchChecked(target, { allowPrivate: allow_private === 1, method: "POST", headers: { "content-type": "application/json", ...(secret && webhookHeaders(secret, body, id)) }, body, signal: AbortSignal.timeout(8000) });
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw new Error(`Answered ${response.status}`);
}

/** Of a channel added in the app. */
function sendTo({ target, secret, ...row }: Row, notice: Notice, message?: Message) {
  const [address, key] = [openChannel(target), secret && openChannel(secret)];
  if (address === null) throw new Error("Its address was sealed with another secret of this server. Give it again.");
  if (key === null && secret) throw new Error("What signs it was sealed with another secret of this server. Give its address again to have another.");
  return send({ ...row, target: address, secret: key }, notice, message);
}

/** Those that tell people: an agent is started, by its trigger. An alert can name channels of its project. When none of them exists any more it tells all of them: an alert must never go silent. */
export function channelsFor(project: string, only: readonly string[] = []): Channel[] {
  const own = db.query<Row, [string]>("SELECT name, kind, target, secret, allow_private FROM channels WHERE project_id = ? AND kind NOT IN ('t3', 'claude', 'agent')").all(project);
  const all: Channel[] = [
    ...own.map((row) => ({ name: row.name, send: async (notice: Notice, message?: Message) => sendTo(row, notice, message) })),
    ...appliedChannels(project).map(({ name, kind, target, allowPrivate }) => ({ name, send: async (notice: Notice, message?: Message) => send({ name, kind, target: target(), allow_private: allowPrivate ? 1 : 0 }, notice, message) })),
    ...registry.channels.map((channel) => ({ name: channel.name, send: async (notice: Notice) => channel.send({ title: notice.title, text: noticeText(notice), notice }) })),
  ];
  const named = all.filter(({ name }) => only.includes(name));
  if (named.length) return named;
  // Operator environment variable: trusted to point at an internal proxy if needed.
  const slack: Row = { kind: "slack", target: config.slackWebhook, name: "Slack", allow_private: 1 };
  return config.slackWebhook && !own.length ? [{ name: slack.name, send: (notice, message) => send(slack, notice, message) }, ...all] : all;
}

/** Why it did not go, for a person. What a server answered stays as it is: "Answered 404". */
function wordsOf(error: unknown) {
  if (error instanceof HttpError) return error.text;
  if (!(error instanceof Error)) return String(error);
  if (error.name === "TimeoutError") return "No answer in 8 seconds";
  return "code" in error && /refused|notfound|failedtoopen|reset|closed|unreach|timedout/i.test(String(error.code)) ? "Does not answer" : error.message;
}

const WEEKS_KEPT = 5;
/** `alerts`: those it says fired, so that each can say whom it told and when. */
const deliver = async (channels: Channel[], notice: Notice, project: string, message?: Message, alerts?: string): Promise<Sent["results"]> => {
  const results = await reach(channels, notice, message);
  const now = Date.now();
  for (const { name, error } of results) db.query("INSERT INTO channel_message (at, project_id, channel, error, alerts) VALUES (?, ?, ?, ?, ?)").run(now, project, name, error ?? null, alerts ?? null);
  db.query("DELETE FROM channel_message WHERE at < ?").run(now - WEEKS_KEPT * 7 * 24 * 60 * MINUTE);
  return results;
};
/** To one channel, once: a test. */
export const tell = (project: string, name: string, notice: Notice) => deliver(channelsFor(project, [name]).filter((channel) => channel.name === name), notice, project);

const reach = (channels: Channel[], notice: Notice, message?: Message): Promise<{ name: string; ok: boolean; error?: string }[]> =>
  Promise.all(
    channels.map(({ name, send }) =>
      send(notice, message).then(
        () => ({ name, ok: true }),
        (error: unknown) => ({ name, ok: false, error: wordsOf(error) }),
      ),
    ),
  );

/** `alerts`: the ones it is about. Their incident says that people were told once a channel has it. A test (`info`) is never sent again: whoever asked for it sees the answer. */
export async function notifyChannels(notice: Notice, { project = DEFAULT_PROJECT, only = [], alerts = [] }: { project?: string; only?: string | readonly string[]; alerts?: readonly string[] } = {}): Promise<Sent> {
  const names = [only].flat();
  const channels = channelsFor(project, names);
  if (notice.tone === "info" || !channels.length) {
    const results = await deliver(channels, notice, project);
    return { sent: results.filter(({ ok }) => ok).length, results };
  }
  const now = Date.now();
  const row = db
    .query<Waiting, [string, string, string, string, number, number]>("INSERT INTO outbox (project_id, alerts, only_to, notice, created, next_try) VALUES (?, ?, ?, ?, ?, ?) RETURNING *")
    .get(project, JSON.stringify(alerts), JSON.stringify(names), JSON.stringify(notice), now, now + MINUTE)!;
  return attempt(row);
}

/** A slow mail server takes longer than the first pause: what is on its way is not sent beside itself. */
const onItsWay = new Set<number>();
async function attempt(row: Waiting): Promise<Sent> {
  onItsWay.add(row.id);
  try {
    return await tryNow(row);
  } finally {
    onItsWay.delete(row.id);
  }
}

async function tryNow(row: Waiting): Promise<Sent> {
  const before: string[] = JSON.parse(row.reached);
  const left = channelsFor(row.project_id, JSON.parse(row.only_to)).filter(({ name }) => !before.includes(name));
  const results = await deliver(left, JSON.parse(row.notice), row.project_id, { id: `msg_${row.id}_${row.created}`, at: row.created }, row.alerts === "[]" ? undefined : row.alerts);
  const reached = [...before, ...results.filter(({ ok }) => ok).map(({ name }) => name)];
  const failed = results.filter(({ ok }) => !ok);
  const now = Date.now();
  // The alert ended while this was on its way: its recovery says it all.
  const wanted = db.query("SELECT 1 FROM outbox WHERE id = ?").get(row.id);
  if (reached.length) for (const alert of JSON.parse(row.alerts)) db.query("UPDATE incidents SET notified = 1 WHERE alert_id = ? AND ended IS NULL").run(alert);
  if (wanted && (!failed.length || now - row.created > GIVE_UP)) db.query("DELETE FROM outbox WHERE id = ?").run(row.id);
  else if (wanted) {
    const refused = Object.fromEntries(failed.map(({ name, error }) => [name, error]));
    db.query("UPDATE outbox SET reached = ?, refused = ?, tries = tries + 1, next_try = ? WHERE id = ?").run(JSON.stringify(reached), JSON.stringify(refused), now + pause(row.tries + 1), row.id);
  }
  return { sent: results.length - failed.length, results };
}

/** Tries again what is due. */
export async function sendWaiting(now = Date.now()) {
  const due = db.query<Waiting, [number]>("SELECT * FROM outbox WHERE next_try <= ? ORDER BY id LIMIT 50").all(now);
  for (const row of due) if (!onItsWay.has(row.id)) await attempt(row);
}

const about = (alert: string) => db.query<{ id: number; alerts: string }, []>("SELECT id, alerts FROM outbox").all().filter(({ alerts }) => (JSON.parse(alerts) as string[]).includes(alert));
export const isWaiting = (alert: string) => about(alert).length > 0;

/** These alerts are over. A channel that never heard they fired only needs to hear that they did, and are over. */
export function forgetFiring(alerts: readonly string[]) {
  for (const { id, alerts: of } of alerts.flatMap(about)) {
    const still = (JSON.parse(of) as string[]).some((one) => db.query("SELECT 1 FROM incidents WHERE alert_id = ? AND ended IS NULL").get(one));
    if (!still) db.query("DELETE FROM outbox WHERE id = ?").run(id);
  }
}

export type Unreached = { channel: string; error: string; title: string; alerts: string[]; since: number; nextTry: number };
/** What people should know by now and do not, for whoever is asking: "Could not reach Slack", with why. */
export const unreached = (alert?: string): Unreached[] =>
  readable()
    .query<Waiting, []>("SELECT * FROM outbox WHERE tries > 0 ORDER BY id")
    .all()
    .map((row) => ({ row, alerts: JSON.parse(row.alerts) as string[], title: (JSON.parse(row.notice) as Notice).title }))
    .filter(({ alerts }) => !alert || alerts.includes(alert))
    .flatMap(({ row, alerts, title }) => Object.entries(JSON.parse(row.refused) as Record<string, string>).map(([channel, error]) => ({ channel, error, title, alerts, since: row.created, nextTry: row.next_try })));
